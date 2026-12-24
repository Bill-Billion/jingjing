'use strict';

const {createHash}=require('node:crypto');
const {createReadinessRepository,assertUsable,descriptor}=require('./readiness');

const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const approvalId=value=>typeof value==='string'&&/^prod-[a-z0-9_-]{1,91}$/.test(value);
const validationDatabase='jx_volc_validation';

// A dedicated local listener and schema for limited verification on the deployed host.
function controlled(env,db) {
  return env.NODE_ENV==='production'&&env.PM04_VOLC_CONTROLLED==='true'
    &&env.HOST==='127.0.0.1'&&env.PORT==='3106'
    &&env.MYSQL_DATABASE===validationDatabase&&db?.database===validationDatabase
    &&!env.DEBUG&&!env.NODE_DEBUG&&!process.env.DEBUG&&!process.env.NODE_DEBUG;
}

function identityConfig(env,db,kind,consent) {
  const native=kind==='NATIVE';
  if(!controlled(env,db)||(!native&&kind!=='ORDINARY'))return null;
  const prefix='PM04_'+kind+'_IDENTITY_';
  const get=key=>env[prefix+'PRODUCTION_'+key];
  if(get('ENABLED')!=='true'||env[prefix+'ENABLED']==='true'||env[prefix+'TRIAL_ID'])return null;
  const id=get('APPROVAL_ID'),ends=Date.parse(get('ENDS_AT')||''),limit=Number(get('MAX_ATTEMPTS'));
  const accounts=(get('ACCOUNT_IDS')||'').split(',').map(v=>v.trim()).sort();
  const role=native?env[prefix+'ROLE']:undefined;
  const credentials={accessKeyId:env.VOLC_ACCESS_KEY_ID?.trim(),secretKey:env.VOLC_SECRET_ACCESS_KEY?.trim()};
  const max=native?3:6;
  if(!approvalId(id)||!Number.isFinite(ends)||!/(Z|[+-]\d\d:\d\d)$/.test(get('ENDS_AT'))
    ||!Number.isSafeInteger(limit)||limit<1||limit>max||accounts.length>max
    ||!accounts.every(v=>uuid.test(v))||new Set(accounts).size!==accounts.length
    ||!credentials.accessKeyId||!credentials.secretKey
    ||!uuid.test(env.PM04_VOLC_SERVER_UUID||'')
    ||(native&&!/^trn:iam::\d+:role\/jingjing-identity$/.test(role||'')))return null;
  const provider=descriptor({provider_kind:'IdentityProvider',provider_code:'volcengine',
    capability_code:native?'artist_native_active':'ordinary_two_factor',environment:'PRODUCTION'});
  const server=env.PM04_VOLC_SERVER_UUID;
  const revision=createHash('sha256').update(JSON.stringify(['controlled-v1',provider,validationDatabase,
    server,consent,id,ends,limit,accounts,role,credentials])).digest('hex');
  return {id,batch:id,ends,limit,allowed:new Set(accounts),role,credentials,provider,revision,server};
}

// Called before reserving an attempt and again before dispatch. No implicit
// promotion from a configured provider or from an earlier test deployment.
async function ready(connection,cfg) {
  if(!cfg)return false;
  if(!cfg.provider)return true; // legacy test-only configuration
  const [[location]]=await connection.execute('SELECT DATABASE() AS db_name,@@server_uuid AS server_uuid');
  if(location?.db_name!==validationDatabase||location.server_uuid!==cfg.server)return false;
  try {
    await assertUsable(createReadinessRepository(connection),cfg.provider,
      {implemented:true,configured:true,config_revision:cfg.revision});
    return true;
  } catch(err) {
    if(['PROVIDER_NOT_VERIFIED','PROVIDER_CONFIGURATION_CHANGED','VERIFICATION_EVIDENCE_REQUIRED'].includes(err.code))return false;
    throw err;
  }
}
module.exports={controlled,approvalId,validationDatabase,identityConfig,ready};
