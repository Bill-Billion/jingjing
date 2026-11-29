'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {root,load,read} = require('./test-fixtures/qa18-s4-delta-clone.cjs');

// Prepare the public search corpus only. All observed searches and pages are
// opened through the installed Android app.
async function main() {
  const [batch,out] = await Promise.all(process.argv.slice(2,4).map(p=>fs.realpath(path.resolve(p))));
  const database=path.basename(batch);
  assert.equal(path.dirname(batch),path.join(root,'.local/stock-sandbox'));
  assert.match(database,/^jx_test_stock_pm03_[a-f0-9]{24}$/);
  assert(out.startsWith(path.join(root,'.local/qa18')+path.sep));
  const access=await read(path.join(batch,'access.json'));
  assert(access.synthetic_only&&access.mode==='BATCH'&&Date.parse(access.expires_at)>Date.now());
  const gateway=await read(path.join(out,'GATEWAY.json'));
  assert(gateway.database===database&&Date.parse(gateway.expires_at)>Date.now());
  const cfg=await read(process.env.JX_MYSQL_TEST_ENV_FILE);
  for(const [k,v] of Object.entries({NODE_ENV:'test', DB_CLIENT:'mysql', MYSQL_HOST:'127.0.0.1',
    MYSQL_PORT:'33316', MYSQL_USER:'jx_local', MYSQL_DATABASE:'jx_dev'}))assert.equal(cfg[k],v);
  const db=await load('src/infrastructure/database').openDatabase({...cfg,MYSQL_DATABASE:database});
  const previous=access.scenarios.ordinary_notice;
  try{
    const [[sample]]=await db.execute("SELECT * FROM notice_records WHERE id=? AND kind='NOTICE' AND current_status='PUBLISHED'",[previous.notice_id]);
    assert(sample);
    assert.equal(sample.created_by,access.accounts.notices_buyer.account_id);
    const body=typeof sample.data_json==='string'?JSON.parse(sample.data_json):sample.data_json;
    assert.equal(body.rule_id,previous.rule_id);
    const publisher=access.accounts.notices_buyer.account_id;
    const reviewer=access.accounts.notices_reviewer.account_id;
    assert(sample.created_by!==reviewer);
    const [roles]=await db.execute('SELECT id,subject_ref FROM identity_accounts WHERE id IN (?,?)',[publisher,reviewer]);
    const allowed=new Map(roles.map(r=>[r.id,r.subject_ref]));
    const repo=load('src/modules/notices/repository').createNoticesRepository(db,{resolvePrincipal:async id=>{
      assert(allowed.has(id));return {subject_ref:allowed.get(id)};
    }});
    const published=[];
    const prefix='S4C1Directory';
    const validFrom=new Date(Date.parse(access.expires_at)-8*3600000-60000).toISOString();
    for(let i=1;i<=21;i++){
      const offer={...body.notice,title:prefix+' '+String(i).padStart(2,'0'),
        description:'Synthetic search pagination fixture; no actual recruitment.',city:'Zhengzhou',
        valid_from:validFrom,valid_until:access.expires_at,project_id:null,accept_submissions:false};
      const draft=await repo.createNotice(publisher,{party_id:sample.owner_party_id,rule_id:body.rule_id,notice:offer,operation_key:'s4c1-search-create-'+i});
      const review=await repo.review(reviewer,{record_id:draft.id,expected_version:draft.object_version,decision:'APPROVE',
        reason:'Independent scope check of a synthetic directory fixture.',checks:{content_reviewed:true,materials_reviewed:true,no_private_contact:true},
        operation_key:'s4c1-search-review-'+i});
      assert.equal(review.current_status,'PUBLISHED');
      published.push({id:review.id,title:offer.title});
    }
    assert.equal(new Set(published.map(x=>x.id)).size,21);
    await fs.writeFile(path.join(out,'SEARCH_PREREQUISITES.json'),JSON.stringify({database,prefix,city:'Zhengzhou',published},null,2)+'\n');
    console.log('Prepared 21 reviewed synthetic notices for native search pagination.');
  }finally{await db.close();}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
