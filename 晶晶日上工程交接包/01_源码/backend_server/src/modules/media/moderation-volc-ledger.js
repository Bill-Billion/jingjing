'use strict';

const { failure } = require('../providers/readiness');
const { modes } = require('./moderation-volc-contract');

const json = value=>typeof value==='string'?JSON.parse(value):value;
const historicTrialId = 'PM04-T2B-1094477-20261207';

function createTrialLedger(db,approval,revision) {
  const trialId=approval.environment==='PRODUCTION'?approval.id:historicTrialId;
  async function trial(tx) {
    const [[location]]=await tx.execute('SELECT DATABASE() AS db_name,@@server_uuid AS server_uuid');
    if(location.db_name!==approval.database.name||location.server_uuid!==approval.database.server_uuid)
      throw failure('VOLC_CONTENT_TRIAL_DATABASE_MISMATCH');
    await tx.execute('INSERT IGNORE INTO volc_content_trials(approval_id,config_revision,totals) VALUES(?,?,?)',
      [trialId,revision,JSON.stringify({total:0,modalities:{},units:{}})]);
    const [[row]]=await tx.execute('SELECT config_revision,totals FROM volc_content_trials WHERE approval_id=? FOR UPDATE',[trialId]);
    if(row?.config_revision!==revision)throw failure('VOLC_CONTENT_APPROVAL_CHANGED');
    const [[now]]=await tx.execute('SELECT CAST(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000 AS UNSIGNED) AS ms');
    if(Number(now.ms)>=approval.stop_at)throw failure('VOLC_CONTENT_TRIAL_ENDED');
    return json(row.totals);
  }
  function match(row,input) {
    if(row.approval_id!==trialId||row.source_sha!==input.source_sha256||row.modality!==input.modality)
      throw failure('VOLC_CONTENT_REQUEST_CHANGED');
  }
  return {
    async start(input,sample,inspection) {
      return db.withTransaction(async tx=>{
        const totals=await trial(tx);
        const [[prior]]=await tx.execute('SELECT data_id FROM volc_content_attempts WHERE data_id=? FOR UPDATE',[input.data_id]);
        if(prior)throw failure('VOLC_CONTENT_ALREADY_SUBMITTED');
        const mode=modes[input.modality];
        if(approval.limits.once_per_sample){
          const [[previousSample]]=await tx.execute(
            'SELECT data_id FROM volc_content_attempts WHERE approval_id=? AND modality=? AND source_sha=? LIMIT 1',
            [trialId,input.modality,input.source_sha256]);
          if(previousSample)throw failure('VOLC_CONTENT_SAMPLE_ALREADY_SUBMITTED');
        }
        const modalityCap=approval.limits.modality_caps?.[input.modality]??mode.cap;
        if(totals.total>=approval.limits.submissions||(totals.modalities[input.modality]||0)>=modalityCap)throw failure('VOLC_CONTENT_TRIAL_BUDGET');
        for(const unit of mode.units){
          const debit=sample.debits[unit], left=approval.quota[unit]-(totals.units[unit]||0);
          if(debit>left)throw failure('VOLC_CONTENT_TRIAL_BUDGET');
          totals.units[unit]=(totals.units[unit]||0)+debit;
        }
        if(approval.billing?.mode==='POSTPAID'){
          // Reserve the approved upper estimate (including queries) under
          // the same row lock. Unknown outcomes must not release this hold.
          const used=totals.total===0?0:totals.reserved_cost_fen;
          if(!Number.isSafeInteger(used)||used<0||sample.max_cost_fen>approval.billing.budget_fen-used)
            throw failure('VOLC_CONTENT_TRIAL_BUDGET');
          totals.reserved_cost_fen=used+sample.max_cost_fen;
        }
        totals.total++;
        totals.modalities[input.modality]=(totals.modalities[input.modality]||0)+1;
        const firstQueryDelay=mode.query?Math.max(15,Math.ceil(inspection.duration_ms/1000)):15;
        await tx.execute('INSERT INTO volc_content_attempts(data_id,approval_id,source_sha,modality,inspection,next_query_at) VALUES(?,?,?,?,?,TIMESTAMPADD(SECOND,?,CURRENT_TIMESTAMP(6)))',
          [input.data_id,trialId,input.source_sha256,input.modality,JSON.stringify(inspection),firstQueryDelay]);
        await tx.execute('UPDATE volc_content_trials SET totals=? WHERE approval_id=?',[JSON.stringify(totals),trialId]);
      });
    },
    async resume(input) {
      return db.withTransaction(async tx=>{
        await trial(tx);
        const [[row]]=await tx.execute('SELECT *,next_query_at<=CURRENT_TIMESTAMP(6) AS due FROM volc_content_attempts WHERE data_id=? FOR UPDATE',[input.data_id]);
        if(!row)return null;
        match(row,input);
        if(row.result)return {receipt:json(row.result)};
        if(!modes[input.modality].query)throw failure('VOLC_CONTENT_SUBMISSION_UNKNOWN');
        if(row.queries>=approval.limits.queries_per_item)throw failure('VOLC_CONTENT_QUERY_LIMIT');
        if(!Number(row.due))return {waiting:true};
        await tx.execute('UPDATE volc_content_attempts SET queries=queries+1,next_query_at=TIMESTAMPADD(SECOND,15,CURRENT_TIMESTAMP(6)) WHERE data_id=?',[input.data_id]);
        return {inspection:json(row.inspection)};
      });
    },
    async finish(input,receipt) {
      await db.execute('UPDATE volc_content_attempts SET result=? WHERE data_id=? AND approval_id=? AND source_sha=? AND result IS NULL',
        [JSON.stringify(receipt),input.data_id,trialId,input.source_sha256]);
    },
  };
}
module.exports={createTrialLedger};
