'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {root,load,read,hash} = require('./test-fixtures/qa18-s4-delta-clone.cjs');
const {protectPrivateState} = require('./test-fixtures/private-state.cjs');
const origin = 'http://127.0.0.1:54418';
const command = process.argv[2];
const uuid = /^[a-f0-9-]{36}$/;
const requestTimeout = 17000;
let browser, page, save;

async function main() {
  const [batch,out] = await Promise.all(process.argv.slice(3,5).map(x => fs.realpath(path.resolve(x))));
  assert.equal(path.dirname(batch),path.join(root,'.local/stock-sandbox'));
  assert.match(path.basename(batch),/^jx_test_stock_pm03_[a-f0-9]{24}$/);
  assert(out.startsWith(path.join(root,'.local/qa18')+path.sep));
  const access=await read(path.join(batch,'access.json'));
  assert(access.synthetic_only&&access.mode==='BATCH'&&access.payment_simulation);
  const gateway=await read(path.join(out,'GATEWAY.json'));
  assert(gateway.database===path.basename(batch)&&gateway.origin===origin&&Date.parse(gateway.expires_at)>Date.now());
  const id=process.argv[5];
  assert.match(id,uuid);
  const evidence={command,id,source:access.revision,started_at:new Date().toISOString(),checks:[],result:'FAIL'};
  const record=path.join(out,command+'-'+Date.now()+'.json');
  save=()=>fs.writeFile(record,JSON.stringify(evidence,null,2)+'\n');
  try{
    const {chromium}=require(path.join(root,'晶晶日上工程交接包/01_源码/frontend_ops_workspace/node_modules/playwright-core'));
    browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
    const role=access.accounts[['listing-review','refund-ops','refund-review'].includes(command)?'stock_reviewer':command==='foreign'?'stock_outsider':'stock_buyer'];
    page=await browser.newPage({viewport:{width:1440,height:1200},locale:'zh-CN',timezoneId:'Asia/Shanghai',
      userAgent:'Mozilla/5.0 AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',acceptDownloads:true});
    page.setDefaultTimeout(requestTimeout);
    await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    async function open(route) {await page.goto(origin+route); }
    function wait(route,method='GET') {
      const result=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1'+route&&r.request().method()===method,{timeout:requestTimeout});
      void result.catch(()=>{});
      return result;
    }
    async function action(route, fn, accepted=[200]) {
      const response=wait(route,'POST');
      await fn();
      const r=await response;
      const j=await r.json();
      evidence.checks.push({route,status:r.status(),id:j.data?.id,state:j.data?.current_status,error:j.error?.code,
        key_sha256:hash(r.request().headers()['idempotency-key']||'')});
      await save();
      assert(accepted.includes(r.status()),route+' '+r.status()+' '+j.error?.code);
      return j.data;
    }
    async function login(route) {
      await open(route);
      await page.getByTestId('phone-input').fill(role.phone);
      const waiting=wait('/auth/sms-challenges','POST');
      await page.getByTestId('send-code').click();
      const challenge=await waiting;
      assert.equal(challenge.status(),200);
      const challengeId=(await challenge.json()).data.challenge_id;
      assert.match(challengeId,uuid);
      const otp=await read(path.join(batch,'sms',challengeId+'.json'));
      assert(otp.synthetic_only&&otp.phone===role.phone);
      await page.getByTestId('code-input').fill(otp.code);
      const received=wait('/auth/sessions','POST');
      await page.getByTestId('submit-login').click();
      const response=await received;
      assert.equal(response.status(),200);
      const live=(await response.json()).data;
      assert.equal(live.account.id,role.account_id);
      await page.waitForURL(u=>u.pathname!=='/login');
      evidence.checks.push({normal_vue_login:true,account:role.account_id});
      return live.access_token;
    }
    async function confirm() {await page.getByLabel('已阅读当前记录与本次约定，明确提交上述办理事项。',{exact:true}).check();}
    async function shot(name){await page.screenshot({path:path.join(out,'vue-'+name+'.png'),fullPage:true});}
    if(command==='listing-review'){
      const route='/stock/reviews/'+id;
      await login(route);
      const checks=await Promise.all(['s4c1-full.mp4','s4c1-preview.mp4'].map(n=>fs.readFile(path.join(out,n))));
      for(const [i,name] of ['正式','预览'].entries()){
        const wanted=wait('/stock/listings/'+id+'/files/'+(i===0?'full':'preview'));
        await page.getByRole('button',{name:'检查'+name+'文件',exact:true}).click();
        const r=await wanted;
        assert.equal(r.status(),200);
        const bytes=await r.body();
        assert(bytes.equals(checks[i]));
        evidence.checks.push({reviewed_asset:name,sha256:hash(bytes),bytes:bytes.length});
      }
      for(const [op,fields] of [['rights',['rights_verified','all_people_authorized','seller_qualified']],
        ['content',['content_verified','preview_watermark_verified','ai_labels_verified']]]){
        await open(route+'?action='+op);
        await page.locator('#'+op+'-decision').selectOption('APPROVED');
        await page.locator('#'+op+'-reason').fill('S4-C1 independent review of synthetic watermarked colour bars; no personal material.');
        for(const field of fields)await page.locator('#'+op+'-verification-'+field).check();
        const input=page.locator('#'+op+'-verification-source_sha256');
        if(!(await input.inputValue()))await input.fill(hash(checks[0]));
        await confirm();
        const listing=await action('/stock/listings/'+id+'/reviews',()=>page.getByTestId('business-'+op).click());
        assert.equal(listing.id,id);
        if(op==='content')assert.equal(listing.current_status,'LISTED');
        await shot(op);
      }
    } else if(command==='refund-ops'){
      const route='/stock/aftercare/'+id+'?action=resolve';
      await login(route);
      await page.getByRole('button',{name:'读取可选当前待处理售后',exact:true}).click();
      const select=page.locator('#resolve-case_id');
      const cases=await select.locator('option').evaluateAll(options=>options.map(x=>x.value).filter(Boolean));
      assert.equal(cases.length,1);
      await select.selectOption(cases[0]);
      await page.locator('#resolve-decision').selectOption('REFUND');
      await page.locator('#resolve-refund_minor').fill('1.00');
      await page.locator('#resolve-license_action').selectOption('REVOKE');
      await page.locator('#resolve-reason').fill('S4-C1 synthetic full refund and independent withdrawal of the original licence.');
      await confirm();
      await action('/stock/purchases/'+id+'/case-resolution',()=>page.getByTestId('business-resolve').click());
      await shot('case-resolution');
    } else if(command==='refund-review'){
      const route='/trade/reviews/refunds/'+id;
      await login(route);
      await page.getByTestId('trade-review-decision').selectOption('APPROVED');
      await page.getByTestId('trade-review-reason').fill('S4-C1 independent verification of the approved case and original 100-fen payment.');
      const refund=await action('/trade/records/'+id+'/reviews',()=>page.getByRole('button',{name:'提交独立审核',exact:true}).click());
      assert.equal(refund.current_status,'APPROVED');
      await open(route);
      await page.getByLabel('我已核对已批准的原退款明细，确认执行。',{exact:true}).check();
      await action('/trade/refunds/'+id+'/execution',()=>page.getByRole('button',{name:'执行已审退款',exact:true}).click());
      await shot('refund-execution');
    } else if(command==='mock'){
      const outcome=process.argv[6];
      const original=process.argv[7];
      assert.match(original,uuid);
      assert(['UNKNOWN','SUCCEEDED'].includes(outcome));
      const file=path.join(out,'mock-buyer.private.json');
      let saved;
      try{saved=await read(file);}catch(error){if(error.code!=='ENOENT')throw error;}
      let token=saved?.token;
      if(!token){
        token=await login('/trade/orders/'+original);
        await fs.writeFile(file,'',{flag:'wx'});
        await protectPrivateState(file);
        await fs.writeFile(file,JSON.stringify({token,database:gateway.database}));
      }else assert.equal(saved.database,gateway.database);
      const simulated=await fetch(access.base_url+'/testing/payments/outcome',{method:'POST',
        headers:{Authorization:'Bearer '+token,'X-Acting-Party':role.party_id,'Content-Type':'application/json'},
        body:JSON.stringify({record_id:id,state:outcome}),signal:AbortSignal.timeout(10000)});
      assert.equal(simulated.status,200);
      const receipt=await simulated.json();
      assert(receipt.simulation===true&&receipt.real_money===false);
      evidence.checks.push({isolated_provider_response:outcome,record:id,real_money:false,business_ui_action:false});
    } else if(command==='owner-revoked'){
      const saved=await read(path.join(out,'mock-buyer.private.json'));
      assert.equal(saved.database,gateway.database);
      const headers={Authorization:'Bearer '+saved.token,'X-Acting-Party':role.party_id};
      const route='/stock/purchases/'+id;
      const get=suffix=>fetch(access.base_url+route+suffix,{headers,signal:AbortSignal.timeout(10000)});
      const purchase=await get('');
      assert.equal(purchase.status,200);
      assert.equal((await purchase.json()).data.data.status,'REVOKED');
      const file=await get('/content');
      assert.equal(file.status,409);
      const error=(await file.json()).error.code;
      assert.equal(error,'STOCK_LICENSE_NOT_ACTIVE');
      evidence.checks.push({after_refund_original_link:true,record:id,status:409,error});
    } else if(command==='foreign'){
      const token=await login('/stock/purchases/'+id);
      for(const suffix of ['','/content']){
        const r=await fetch(access.base_url+'/stock/purchases/'+id+suffix,{headers:{Authorization:'Bearer '+token,'X-Acting-Party':role.party_id},signal:AbortSignal.timeout(10000)});
        assert([403,404].includes(r.status));
        evidence.checks.push({ordinary_unrelated_account:true,url_suffix:suffix,status:r.status});
      }
      await shot('foreign-denied');
    } else throw Error('Unsupported stock phase');
    evidence.result='PASS';
  }catch(error){
    evidence.failure=error.message.replace(/(?<!\d)\d{6,11}(?!\d)/g,'[NUMBER]');
    if(page&&!page.url().includes('/login')){
      await page.screenshot({path:path.join(out,command+'-failure.png'),fullPage:true}).catch(()=>{});
      const aria=await page.locator('body').ariaSnapshot({timeout:2000}).catch(()=>'');
      await fs.writeFile(path.join(out,command+'-failure.txt'),aria.replace(/(?<!\d)\d{6,11}(?!\d)/g,'[NUMBER]'));
    }
    throw error;
  }finally{
    evidence.ended_at=new Date().toISOString();
    await save();
    await browser?.close();
  }
}
main().catch(error=>{console.error(error.message.replace(/(?<!\d)\d{6,11}(?!\d)/g,'[NUMBER]'));process.exitCode=1;});
