'use strict';
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');

// Only the retired issuer is pinned. Reads, prize remediation, withdrawal,
// fulfilment and refunds use the application under test, never its predecessor.
async function issuance(history,S,current) {
 const api=await history.openApi({secret:S.secret,supplyStorageFactory:S.storageFactory,
    supplyEnv:{CUSTOMIZATION_MERCHANT_PARTY_ID:S.org.party_id}});
 const base='http://127.0.0.1:'+api.address().port+'/api/v1';
 const draws=new Map();
 let pool;
 async function issue(route,u,{body,party=true,version=null,operation=randomUUID()}={}) {
  assert.ok(body);
  assert.match(route,/^\/(?:redemption\/(?:draws|pools(?:\/[a-f0-9-]+\/review)?)|trade\/quotes)$/);
  const response=await fetch(base+route,{method:'POST',headers:{Authorization:'Bearer '+u.token,
    ...party?{'X-Acting-Party':u.acting_party_id}:{},'Content-Type':'application/json','Idempotency-Key':operation,
    ...version?{'If-Match':'"'+version+'"'}:{}},body:JSON.stringify(body)});
  const json=await response.json();
  if(!response.ok)throw Object.assign(new Error(json.error?.code || 'Historical fixture failed'),{code:json.error?.code});
  if(route==='/redemption/draws') draws.set(json.data.id,{route,u,body,operation,draw:json.data});
  if(route==='/redemption/pools')pool={route,u,body};
  return json.data;
 }
 async function verify() {
  await history.upgrade();
  if(pool)await assert.rejects(current(pool.route,pool.u,{body:pool.body}),{code:'NEW_LOTTERY_DISABLED'});
  for(const {route,u,body,operation,draw} of draws.values()) {
   const snapshot=await current(route+'/'+draw.id,u);
   assert.deepEqual(snapshot.data.results,draw.data.results);
   assert.deepEqual(await current(route,u,{body,operation}),draw);
   await assert.rejects(current(route,u,{body}),{code:'NEW_LOTTERY_DISABLED'});
  }
  return draws.size;
 }
 return {issue,verify};
}
module.exports={issuance};
