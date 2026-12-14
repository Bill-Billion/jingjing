'use strict';
// Isolated test input only. Issue historical transactions under the pinned
// predecessor, stop the issuer, then exercise the migrated data using HEAD.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const revision = 'cb0cf0a9d6ae070fb1bbbc1b803591f32c1f3db3';
const backend = path.resolve(__dirname, '../..');
const relative = '晶晶日上工程交接包/01_源码/backend_server';
function historicalBackend(env, schema) {
  assert.equal(env.NODE_ENV,'test');
  assert.equal(env.MYSQL_HOST,'127.0.0.1');
  assert.equal(Number(env.MYSQL_PORT),33316);
  assert.match(schema,/^jx_test_\d+_[a-f0-9]{12}$/);
  const cache = path.join(backend,'.local');
  const pinned = path.join(cache,'pm04-235');
  let root;
  if (fs.existsSync(path.join(pinned,'.git'))) {
    const git = (...args) => execFileSync('git',args,{cwd:pinned,encoding:'utf8'}).trim();
    assert.equal(git('rev-parse','HEAD'),revision);
    assert.equal(git('status','--porcelain','--',relative+'/src',relative+'/migrations'),'');
    root=path.join(pinned,relative);
  } else {
    // A full local clone can supply the same immutable inputs without a network request.
    fs.mkdirSync(cache,{recursive:true});
    root=fs.mkdtempSync(path.join(cache,'history235-'));
    process.once('exit',()=>{
      if(path.dirname(root)===cache && /^history235-[a-zA-Z0-9]+$/.test(path.basename(root)) &&
        !fs.lstatSync(root).isSymbolicLink()) fs.rmSync(root,{recursive:true,force:true});
    });
    const data=execFileSync('git',['archive','--format=tar',revision+':'+relative,'src','migrations'],{cwd:path.resolve(backend,'../../..'),maxBuffer:64*1024*1024});
    execFileSync('tar',['-xf','-'],{cwd:root,input:data});

  }
  return createRequire(path.join(root,'package.json'));
}
// Use the real 235 writer solely to create pre-cutover inputs. Never let a
// historical writer touch the application DB or issue a transaction after 236.
async function beginHistory(db, env, initialSchema) {
  const old = historicalBackend(env, db.database);
  const [[active]] = await db.execute('SELECT DATABASE() AS name');
  assert.equal(active.name, db.database);
  const [before] = await db.execute("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()");
  assert.equal(before.length, 0);
  if(initialSchema)await initialSchema();
  await old('./src/infrastructure/database/migrator').migrate(db);
  let closed = false;
  function writer(moduleName, factory, options) {
    const obj = old('./src/modules/'+moduleName)[factory](db,options);
    return new Proxy({...obj},{get(target,prop) {
      const value = target[prop];
      if(typeof value !== 'function')return value;
      return (...args)=>{assert.equal(closed,false,'pre-cutover fixture is closed');return value.apply(target,args);};
    }});
  }
  const servers = [];
  async function openApi(options) {
    assert.equal(closed,false);
    const server=old('./src/http/account-api').createAccountApi({...options,db}).listen(0,'127.0.0.1');
    servers.push(server);
    await new Promise((resolve,reject)=>server.once('error',reject).once('listening',resolve));
    return server;
  }
  async function stopApis() {
    for (const server of servers.splice(0)) {
      if(server.listening)await new Promise(resolve=>{server.close(resolve);server.closeAllConnections?.();});
    }
  }
  async function upgrade() {
    assert.equal(closed,false);
    closed=true;
    await stopApis();
    const [prior]=await db.execute("SELECT id,data_sha256 FROM trade_records WHERE kind='ORDER' ORDER BY id");
    await require('../../src/infrastructure/database/migrator').migrate(db);
    const [snapshot]=await db.execute("SELECT t.id,t.data_sha256 FROM trade_records t JOIN v3_legacy_orders v ON v.order_id=t.id ORDER BY t.id");
    assert.deepEqual(snapshot,prior);
    return prior.length;
  }
  async function verifyArchivedOrders() {
    const [rows]=await db.execute("SELECT id,current_status,data_json FROM trade_records WHERE kind='ORDER' ORDER BY id");
    assert.ok(rows.length>0);
    assert.equal(await upgrade(),rows.length);
    const [now]=await db.execute("SELECT id,current_status,data_json FROM trade_records WHERE kind='ORDER' ORDER BY id");
    assert.deepEqual(now,rows);
    const commerce=require('../../src/modules/trade/commerce');
    for(const row of now) {
      const data=require('../../src/modules/artists/context').parse(row.data_json);
      assert.ok(await commerce.legacy(db,row.id));
      assert.equal(data.quote.commerce,undefined);
      await assert.rejects(commerce.payment(db,db,{id:row.id,data},null),{code:'LEGACY_PAYMENT_CLOSED'});
    }
  }
  function oldService(repository,providers) {
    assert.equal(closed,false);
    return old('./src/modules/trade/service').createTradeService(repository,providers);
  }
  function oldLotteryPolicy() {
    assert.equal(closed,false);
    return old('./src/modules/redemption/lottery-policy');
  }
  function referral(name) {
    assert.ok(['capture','settlementReady'].includes(name));
    return (...args)=>{
      assert.equal(closed,false);
      return old('./src/modules/engagement/referrals')[name](...args);
    };
  }
  return { writer, openApi, stopApis, upgrade, referral, verifyArchivedOrders, oldService, oldLotteryPolicy };
}
module.exports={historicalBackend,beginHistory};
