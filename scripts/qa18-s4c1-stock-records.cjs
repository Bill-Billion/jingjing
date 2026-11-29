'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {root,load,read,hash} = require('./test-fixtures/qa18-s4-delta-clone.cjs');

async function main() {
  const [batch,out] = await Promise.all(process.argv.slice(2,4).map(p=>fs.realpath(path.resolve(p))));
  const id = process.argv[4];
  const step = process.argv[5];
  assert.equal(path.dirname(batch),path.join(root,'.local/stock-sandbox'));
  assert(out.startsWith(path.join(root,'.local/qa18')+path.sep));
  assert.match(path.basename(batch),/^jx_test_stock_pm03_[a-f0-9]{24}$/);
  assert.match(id,/^[a-f0-9-]{36}$/);
  assert(['ordered','awaiting','paid','aftercare','refunded','final'].includes(step));
  const access=await read(path.join(batch,'access.json'));
  assert(access.synthetic_only&&access.mode==='BATCH'&&access.payment_simulation);
  const cfg=await read(process.env.JX_MYSQL_TEST_ENV_FILE);
  for(const [k,v] of Object.entries({NODE_ENV:'test',DB_CLIENT:'mysql',MYSQL_HOST:'127.0.0.1',MYSQL_PORT:'33316',
    MYSQL_DATABASE:'jx_dev',MYSQL_USER:'jx_local'}))assert.equal(cfg[k],v);
  const db=await load('src/infrastructure/database').openDatabase({...cfg,MYSQL_DATABASE:path.basename(batch)});
  const json=v=>typeof v==='string'?JSON.parse(v):v;
  try {
    const [[order]]=await db.execute("SELECT id,buyer_party_id,merchant_party_id,current_status,object_version,data_json FROM trade_records WHERE id=? AND kind='ORDER'",[id]);
    assert(order&&order.buyer_party_id===access.accounts.stock_buyer.party_id&&order.merchant_party_id===access.accounts.stock_seller.party_id);
    const data=json(order.data_json);
    const [purchases]=await db.execute('SELECT listing_id,object_version,data_json FROM stock_purchases WHERE order_id=?',[id]);
    assert.equal(purchases.length,1);
    const [item]=purchases;
    const purchase=json(item.data_json);
    const [[listing]]=await db.execute('SELECT current_status,data_json FROM stock_listings WHERE id=?',[item.listing_id]);
    assert.equal(listing.current_status,'LISTED');
    const files=json(listing.data_json).files;
    const original=await fs.readFile(path.join(out,'s4c1-full.mp4'));
    assert.equal(files.full_sha256,hash(original));
    const [records]=await db.execute("SELECT id,kind,parent_id,current_status,data_json FROM trade_records WHERE order_id=? AND kind IN ('PAYMENT','REFUND') ORDER BY kind,id",[id]);
    const summaries=records.map(r=>{
      const d=json(r.data_json);
      return {id:r.id,kind:r.kind,parent:r.parent_id,status:r.current_status,amount_minor:d.amount_minor,
        environment:d.environment,channel:d.provider};
    });
    const [journal]=await db.execute('SELECT source_id,direction,amount_minor FROM trade_journal WHERE order_id=? ORDER BY direction,source_id',[id]);
    for(const r of journal)r.amount_minor=Number(r.amount_minor);
    const result={stage:step,recorded_at:new Date().toISOString(),order:id,listing:item.listing_id,order_status:order.current_status,
      version:order.object_version,contract:data.contract.id,contract_sha256:hash(JSON.stringify(data.contract)),
      published_contract_sha256:data.contract.content_sha256,
      money:data.financial,licence:{status:purchase.status,granted_at:purchase.granted_at,count:purchases.length,
        current_case_id:purchase.current_case_id,refund_plan:purchase.refund_plan,cases:purchase.cases.map(c=>({id:c.id,kind:c.kind}))},
      full_file:{sha256:files.full_sha256,bytes:original.length},summaries,journal};
    if(step==='ordered'){
      assert.equal(order.current_status,'OPEN');
      assert.equal(purchase.status,'AWAITING_PAYMENT');
      assert.equal(summaries.length,0);
    }else {
      const first=await read(path.join(out,'sql-ordered.json'));
      assert.equal(result.contract_sha256,first.contract_sha256,'Saved contract changed');
      assert.equal(summaries.filter(r=>r.kind==='PAYMENT').length,1);
    }
    if(step==='paid'){
      assert.deepEqual([order.current_status,purchase.status,data.financial.received_minor],['PAID','ACTIVE',100]);
      assert(purchase.granted_at);
      assert.deepEqual(journal.map(r=>[r.direction,r.amount_minor]),[['RECEIPT',100]]);
    }
    if(step==='refunded'){
      assert.deepEqual([order.current_status,purchase.status,data.financial.received_minor,data.financial.refunded_minor,data.financial.net_minor],
        ['REFUNDED','REVOKED',100,100,0]);
      assert.equal(summaries.filter(r=>r.kind==='REFUND').length,1);
      assert.deepEqual(journal.map(r=>[r.direction,r.amount_minor]),[['RECEIPT',100],['REFUND',100]]);
      const downloaded=await fs.readFile(path.join(out,'android-stock-download.mp4'));
      assert(downloaded.equals(original));
      assert.equal(purchase.granted_at,(await read(path.join(out,'sql-paid.json'))).licence.granted_at);
    }
    await fs.writeFile(path.join(out,'sql-'+step+'.json'),JSON.stringify(result,null,2)+'\n');
    console.log(JSON.stringify(result));
  }finally{await db.close();}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
