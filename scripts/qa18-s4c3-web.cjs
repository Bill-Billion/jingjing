'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {root, read, hash} = require('./test-fixtures/qa18-s4-delta-clone.cjs');
const {protectPrivateState} = require('./test-fixtures/private-state.cjs');

async function main() {
  const [batchArg, outArg, actor, route, expectation, action, record, related] = process.argv.slice(2);
  const batch = await fs.realpath(batchArg);
  const out = await fs.realpath(outArg);
  assert.equal(path.dirname(batch), path.join(root, '.local/stock-sandbox'));
  assert.match(path.basename(batch), /^jx_test_stock_pm03_[a-f0-9]{24}$/);
  assert(out.startsWith(path.join(root, '.local/qa18') + path.sep));
  assert.match(actor, /^[a-z_0-9]+$/);
  const [access, gateway] = await Promise.all([
    read(path.join(batch, 'access.json')), read(path.join(out, 'GATEWAY.json')),
  ]);
  const origin = 'http://127.0.0.1:54418';
  assert(access.synthetic_only && gateway.synthetic_only && access.mode === 'BATCH');
  assert.equal(gateway.database, path.basename(batch));
  assert.equal(gateway.origin, origin);
  assert(Date.parse(gateway.expires_at) > Date.now());
  const destination = new URL(route, origin);
  assert.equal(destination.origin, origin);
  const role = access.accounts[actor];
  assert(role);
  const proof = {actor, route, source:gateway.source, database:gateway.database, responses:[]};
  const output = path.join(out, 'vue-' + actor + '-' + Date.now());
  const sessions = path.basename(out) === 'recovery' ? path.dirname(out) : out;
  const sessionFile = path.join(sessions, 'vue-' + actor + '.private.json');
  const playwright = path.join(root, '晶晶日上工程交接包/01_源码/frontend_ops_workspace/node_modules/playwright-core');
  const browser = await require(playwright).chromium.launch({executablePath:process.env.CHROME_PATH});
  const page = await browser.newPage({viewport:{width:1440,height:1050},locale:'zh-CN',timezoneId:'Asia/Shanghai'});
  page.setDefaultTimeout(12000);
  page.on('dialog', dialog => void dialog.accept());
  const jobs = [];
  page.on('response', response => {
    const endpoint = new URL(response.url()).pathname;
    if (!endpoint.startsWith('/api/v1/') || endpoint.includes('/auth/')) return;
    const event = {path:endpoint,method:response.request().method(),status:response.status(),
      request_id:response.headers()['x-request-id']};
    proof.responses.push(event);
    jobs.push(response.body().then(bytes=>{event.sha256=hash(bytes);}).catch(()=>{}));
  });
  const watch = (suffix, method) => {
    const pending = page.waitForResponse(resp => new URL(resp.url()).pathname === '/api/v1' + suffix
      && resp.request().method() === method);
    pending.catch(()=>{});
    return pending;
  };
  const exact = (name, type='button') => page.getByRole(type, {name, exact:true});
  async function post(suffix, run) {
    const pending=watch(suffix,'POST').then(async res=>({http:res.status(),value:await res.json()}));
    const [{http,value}]=await Promise.all([pending,run()]);
    assert.equal(http,200,suffix+' '+value.error?.code);
    const row=value.data;
    proof.write={path:suffix,id:row.id,state:row.current_status,version:row.object_version};
    return row;
  }

  try {
    const cache = await read(sessionFile).catch(e=>{if(e.code!=='ENOENT')throw e; return null;});
    if (cache) {
      assert.equal(cache.database, gateway.database);
      assert.equal(cache.account, role.account_id);
      await page.addInitScript(({server, token, party})=>{
        if(location.origin===server&&!sessionStorage.getItem('ops.session.token')){
          sessionStorage.setItem('ops.session.token',token);
          if(party)sessionStorage.setItem('ops.session.selected',party);
        }
      }, {server:origin,token:cache.token,party:cache.party});
    }
    await page.goto(destination.href);
    await page.waitForLoadState('networkidle');
    if (new URL(page.url()).pathname === '/login') {
      await page.getByTestId('phone-input').fill(role.phone);
      const challenge = watch('/auth/sms-challenges','POST');
      await page.getByTestId('send-code').click();
      const sent = await challenge;
      assert.equal(sent.status(),200);
      const id = (await sent.json()).data.challenge_id;
      assert.match(id,/^[a-f0-9-]{36}$/);
      const sms = await read(path.join(batch,'sms',id+'.json'));
      assert(sms.synthetic_only && sms.phone===role.phone && sms.challenge_id===id && /^\d{6}$/.test(sms.code));
      await page.getByTestId('code-input').fill(sms.code);
      const signedIn = watch('/auth/sessions','POST').then(async r=>({http:r.status(),data:(await r.json()).data}));
      await page.getByTestId('submit-login').click();
      const {data, http} = await signedIn;
      assert.equal(http,200);
      assert.equal(data.account.id,role.account_id);
      await page.waitForURL(url=>url.pathname!=='/login');
      if (!cache) {
        await fs.writeFile(sessionFile,'',{flag:'wx'});
        await protectPrivateState(sessionFile);
      }
      const party=await page.evaluate(()=>sessionStorage.getItem('ops.session.selected'));
      await fs.writeFile(sessionFile,JSON.stringify({account:role.account_id,database:gateway.database,token:data.access_token,party}));
      proof.normal_login=true;
    } else proof.reused_normal_login=true;
    assert.equal(new URL(page.url()).pathname,destination.pathname);
    if (actor === 'mcn_owner' || actor === 'mcn_staff' || ['championship-award','exposure-evidence','select-agency','participation-confirm'].includes(action)) {
      const actingParty = action === 'select-agency' ? record : role.party_id;
      assert.match(actingParty, /^[a-f0-9-]{36}$/);
      const choice = page.locator('select').filter({has:page.locator('option[value="'+actingParty+'"]')}).first();
      await choice.selectOption(actingParty);
    }
    if (['retry-quote','resume-retry-quote'].includes(action)) {
      assert.equal(actor,'producer');
      const prepared=await read(path.join(out,'manual','e06-retry-prerequisite.json'));
      assert(prepared.prepared_only && destination.pathname==='/operations/customization/'+prepared.story);
      if(action==='retry-quote')await post('/operations/customization-requests/'+prepared.story+'/intake',
        ()=>page.getByTestId('customization-intake').click());
      await page.goto(origin+'/trade/quotes/new?customizationRequest='+prepared.story);
      await page.getByTestId('trade-party').selectOption(prepared.merchant);
      const field=name=>page.getByTestId('trade-quote-'+name);
      await field('spec-0').selectOption(prepared.spec);
      const expiry=await page.evaluate(()=>{
        const date=new Date(Date.now()+2*3600000);
        return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
      });
      for(const [key,value] of Object.entries({rule:prepared.rule,'line-0':'film','quantity-0':'1',expires:expiry,window:'30'}))
        await field(key).fill(value);
      await field('channel').selectOption('ALIPAY');
      for(const [n,phase] of ['first','interim','last'].entries()){
        await field('installment-key-'+n).fill(phase);
        await field('allocation-line-'+n+'-0').selectOption('film');
        await field('allocation-amount-'+n+'-0').fill((prepared.installments[n]/100).toFixed(2));
      }
      const quote=await post('/trade/quotes',()=>field('submit').click());
      assert.equal(quote.data.customization.request_id,prepared.story);
      assert.equal(quote.data.total_minor,50000);
      assert.deepEqual(quote.data.installments.map(step=>step.allocations[0].amount_minor),prepared.installments);
      await fs.writeFile(path.join(out,'manual','e06-retry-quote.json'),JSON.stringify(proof.write));
    } else if (action === 'approve-quote') {
      assert.equal(actor,'reviewer');
      assert.match(record,/^[a-f0-9-]{36}$/);
      await page.getByTestId('trade-review-decision').selectOption('APPROVED');
      await page.getByTestId('trade-review-reason').fill('独立核对同一单合成故事、原规格及其冻结的付款节点。');
      const quote=await post('/trade/records/'+record+'/reviews',()=>page.getByTestId('trade-review-submit').click());
      assert.equal(quote.current_status,'APPROVED');
    } else if (action === 'trade-refund') {
      assert.equal(actor,'reviewer');
      assert.match(record,/^[a-f0-9-]{36}$/);
      await page.getByTestId('trade-review-decision').selectOption('APPROVED');
      await page.getByTestId('trade-review-reason').fill('独立核对原合成付款、原订单约定及本次申请金额。');
      const reviewed=await post('/trade/records/'+record+'/reviews',()=>page.getByTestId('trade-review-submit').click());
      assert.equal(reviewed.current_status,'APPROVED');
      await page.getByLabel('我已核对已批准的原退款明细，确认执行。',{exact:true}).check();
      await post('/trade/refunds/'+record+'/execution',()=>exact('执行已审退款').click());
    } else if (action === 'recharge-refund') {
      assert.equal(actor, 'reviewer');
      assert.match(record, /^[a-f0-9-]{36}$/);
      const form = page.locator('form').filter({ hasText: '办理本项原退款' });
      const evidence = page.getByRole('button', { name: '取得本项依据', exact: true });
      assert.equal(await evidence.count(), 1);
      await evidence.click();
      await page.getByText('保存刚取得的私有依据', { exact: true }).waitFor();
      const operation = value => form.locator('select').filter({
        has: page.locator('option[value="' + value + '"]'),
      });
      await operation('review').selectOption('review');
      await operation('APPROVE').selectOption('APPROVE');
      await form.getByLabel('核定金额（元，退回填0）', { exact: true }).fill('300.00');
      for (const label of ['已实际核验申请人身份', '已核验原充值来源', '已核验退款依据']) {
        await form.getByLabel(label, { exact: true }).check();
      }
      await form.getByLabel('本次理由', { exact: true }).fill('独立核对本批模拟充值原记录、本人身份、申请金额及已读取的合成证据。');
      const confirm = form.getByLabel('已核对本记录版本与上述操作，明确提交。', { exact: true });
      const submit = form.getByRole('button', { name: '提交本次办理', exact: true });
      await confirm.check();
      const refund = await post('/wallet/operations/recharge-refunds/' + record + '/review', () => submit.click());
      assert.equal(refund.id, record);
      await operation('scheduling').selectOption('scheduling');
      await confirm.check();
      await post('/wallet/operations/recharge-refunds/' + record + '/scheduling', () => submit.click());
    } else if (['candidate-review', 'championship-judge', 'championship-finalize'].includes(action)) {
      assert.equal(actor, 'reviewer');
      assert.match(record, /^[a-f0-9-]{36}$/);
      if (action === 'championship-judge') {
        await exact('独立记录真实评判').click();
        const candidateField = page.locator('#judge-candidate_id-field');
        if (!(await candidateField.locator('option[value="' + record + '"]').count())) {
          await candidateField.getByRole('button').click();
        }
        await candidateField.locator('select').selectOption(record);
        for (const [metric, value] of Object.entries({realism:'90',fit:'89',completeness:'91'})) {
          await page.locator('#judge-' + metric).fill(value);
        }
        await page.locator('#judge-reason').fill('独立核对本批合成候选样片与对应公开资料，经指定维度评分。');
      } else if (action === 'candidate-review') {
        await exact('独立核验本次候选资格').click();
        await page.locator('#candidate-review-decision').selectOption('APPROVE');
        await page.locator('#candidate-review-reason').fill('独立核对本批合成候选资格及与原公开榜单的一致性。');
      } else {
        await exact('在申诉与平票处理后正式决议').click();
      }
      await page.locator('form.business-form').getByRole('checkbox', {
        name: '已阅读当前记录与本次约定，明确提交上述办理事项。', exact:true,
      }).check();
      if (action === 'championship-judge') {
        await post('/engagement/judgments', () => page.getByTestId('business-judge').click());
      } else if (action === 'candidate-review') {
        const result = await post('/engagement/candidates/' + record + '/review',
          () => page.getByTestId('business-candidate-review').click());
        assert.equal(result.id, record);
        assert.equal(result.current_status, 'APPROVED');
      } else {
        const result = await post('/engagement/competitions/' + record + '/finalize',
          () => page.getByTestId('business-finalize').click());
        assert.equal(result.id, record);
        assert.equal(result.current_status, 'FINALIZED');
      }
    } else if (action === 'championship-award') {
      assert.equal(actor, 'producer');
      assert.match(record, /^[a-f0-9-]{36}$/);
      await exact('登记实际奖励交付').click();
      await page.locator('details.business-upload summary').click();
      await page.locator('#business-purpose').selectOption('REVIEW_EVIDENCE');
      const bytes = Buffer.from('S4C3 SYNTHETIC CERTIFICATE FOR ' + record + '. Not an official certificate or grant of rights.');
      await page.locator('#business-upload-file').setInputFiles({
        name:'s4c3-synthetic-certificate.txt',mimeType:'text/plain',buffer:bytes,
      });
      const file = await post('/supply/assets', () => exact('上传私有材料').click());
      assert.equal(file.owner_party_id, role.party_id);
      await exact('读取可选证书或履约证据').click();
      await page.locator('#redeem-reward-delivery-evidence_asset_id').selectOption(file.id);
      await page.locator('#redeem-reward-delivery-reference').fill('本批合成证书，由另一独立岗位实际上传并办理交付。');
      const date = await page.evaluate(() => {
        const now = new Date();
        return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      });
      await page.locator('#redeem-reward-delivery-starts_at').fill(date);
      await page.locator('form.business-form').getByRole('checkbox', {
        name:'已阅读当前记录与本次约定，明确提交上述办理事项。',exact:true,
      }).check();
      const result = await post('/engagement/rewards/' + record + '/redeem',
        () => page.getByTestId('business-redeem-reward').click());
      assert.equal(result.id, record);
      assert.equal(result.current_status, 'REDEEMED');
      assert.equal(result.data.performance_rights_granted, false);
      proof.certificate = {id:file.id,sha256:hash(bytes),byte_size:bytes.length};
    } else if (['exposure-evidence', 'exposure-schedule', 'exposure-review'].includes(action)) {
      assert.match(record, /^[a-f0-9-]{36}$/);
      const agree = () => page.locator('form.business-form').getByRole('checkbox', {
        name:'已阅读当前记录与本次约定，明确提交上述办理事项。',exact:true,
      }).check();
      if (action === 'exposure-evidence') {
        assert.equal(actor, 'producer');
        const row = page.locator('.business-records article').filter({hasText:record});
        await row.getByRole('button',{name:'查看与办理',exact:true}).click();
        await exact('为本项权益提交履约依据').click();
        await page.locator('#submit-delivery-evidence-purpose').selectOption('SCHEDULE');
        await page.locator('details.business-upload summary').click();
        await page.locator('#business-purpose').selectOption('REVIEW_EVIDENCE');
        const bytes = Buffer.from('S4C3 synthetic schedule for original isolated exposure grant ' + record + '. No public advertising.');
        await page.locator('#business-upload-file').setInputFiles({
          name:'s4c3-exposure-schedule.txt',mimeType:'text/plain',buffer:bytes,
        });
        const asset = await post('/supply/assets', () => exact('上传私有材料').click());
        assert.equal(asset.owner_party_id, role.party_id);
        await exact('读取可选本次实际履约依据').click();
        await page.locator('#submit-delivery-evidence-asset_id').selectOption(asset.id);
        await agree();
        await post('/redemption/grants/' + record + '/evidence-submissions',
          () => page.getByTestId('business-submit-delivery-evidence').click());
        proof.evidence = {grant:record,asset:asset.id,sha256:hash(bytes)};
        await fs.writeFile(path.join(out,'manual','e09-original-exposure-proof.json'),JSON.stringify(proof.evidence));
      } else {
        await page.locator('#filter-kind').selectOption(action === 'exposure-schedule' ? 'GRANT' : 'SCHEDULE');
        await exact('读取当前列表').click();
        await page.locator('.business-records article').filter({hasText:record})
          .getByRole('button',{name:'查看与办理',exact:true}).click();
        if (action === 'exposure-schedule') {
          assert.equal(actor, 'outsider');
          const original = await read(path.join(out,'manual','e09-original-exposure-proof.json'));
          assert.equal(original.grant,record);
          await exact('提出真实面试或曝光排期').click();
          const times = await page.evaluate(() => {
            const start = Math.ceil((Date.now() + 15 * 60000) / 60000) * 60000;
            const local = ms => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0,16);
            const end = start + 7 * 86400000;
            return {start:local(start),end:local(end),first:new Date(start).toISOString(),last:new Date(end).toISOString()};
          });
          await page.locator('#delivery-starts_at').fill(times.start);
          await page.locator('#delivery-ends_at').fill(times.end);
          await page.locator('#delivery-reference').fill('仅七天本机合成排期，无公网投流，原权益与授权保持。');
          await exact('读取可选实际排期依据').click();
          await page.locator('#delivery-evidence_asset_id').selectOption(original.asset);
          await page.locator('#business-asset').selectOption(original.asset);
          const expected = watch('/redemption/records/' + record + '/evidence/' + original.asset,'GET');
          await exact('读取本项实际履约依据').click();
          const downloaded = await expected;
          assert.equal(downloaded.status(),200);
          assert.equal(hash(await downloaded.body()),original.sha256);
          await agree();
          const schedule = await post('/redemption/grants/' + record + '/deliveries',
            () => page.getByTestId('business-delivery').click());
          assert.equal(schedule.data.starts_at,times.first);
          assert.equal(schedule.data.ends_at,times.last);
          proof.schedule = {grant:record,id:schedule.id,starts_at:times.first,ends_at:times.last};
        } else {
          assert.equal(actor, 'reviewer');
          await exact('另一岗位独立核验排期').click();
          await page.locator('#delivery-review-decision').selectOption('APPROVE');
          await page.locator('#delivery-review-reason').fill('独立核对本地合成原券、对应依据和七天截止。');
          await agree();
          const result = await post('/redemption/deliveries/' + record + '/review',
            () => page.getByTestId('business-delivery-review').click());
          assert.equal(result.current_status,'APPROVED');
        }
      }
    } else if (action === 'end-relation') {
      assert.equal(actor, 'mcn_owner');
      assert.match(record, /^[a-f0-9-]{36}$/);
      await page.getByTestId('gigs-relation-decision').selectOption('END');
      await page.getByTestId('gigs-relation-reason').fill('结束合成原合作，保留既有订单的份额、历史退款及交接责任。');
      const row = await post('/gigs/relations/' + record + '/decision',
        () => page.getByTestId('gigs-relation-submit').click());
      assert.equal(row.id, record);
      assert.equal(row.current_status, 'ENDED');
    } else if (action === 'select-agency') {
      assert(['mcn_owner','stock_seller'].includes(actor));
      assert.match(related, /^[a-f0-9-]{36}$/);
      await page.getByRole('heading',{name:'MCN经营看板',exact:true}).first().waitFor();
      assert.equal(await page.locator('select').filter({
        has:page.locator('option[value="'+record+'"]'),
      }).first().inputValue(), record);
      const reply = watch('/engagement/mcn/dashboard','GET');
      await exact('刷新当前记录').click();
      const response = await reply;
      assert.equal(response.status(),200);
      await response.finished();
      const original = page.locator('.business-records article').filter({hasText:related});
      if (actor === 'mcn_owner') await original.waitFor();
      const visible = (await original.count()) > 0;
      assert.equal(visible, actor === 'mcn_owner');
      if (visible) await original.getByRole('button',{name:'查看与办理',exact:true}).click();
      proof.history = {party:record,order:related,visible};
    } else if (action === 'revoke-staff') {
      assert.equal(actor,'mcn_owner');
      assert.match(record,/^[a-f0-9-]{36}$/);
      const original = page.locator('.business-records article').filter({hasText:record});
      await original.getByRole('button',{name:'查看与办理',exact:true}).click();
      await page.locator('.business-actions').getByRole('button',{name:'撤回本项成员委托',exact:true}).click();
      await page.locator('#revoke-reason').fill('在新隔离批次撤回对原预约的合成员工权限。');
      await page.locator('.business-form').last().getByRole('checkbox').check();
      const response = watch('/engagement/mcn/staff/'+record+'/revoke','POST');
      await page.getByTestId('business-revoke').click();
      assert.equal((await response).status(),200);
    } else if (action === 'participation-confirm') {
      assert(['artist','producer'].includes(actor));
      assert.match(record,/^[a-f0-9-]{36}$/);
      assert.match(related,/^[a-f0-9]{64}$/);
      await page.waitForFunction(expected => document.querySelector('#confirm-content_sha256')?.value === expected, related);
      assert.equal(await page.locator('#confirm-content_sha256').inputValue(),related);
      await page.locator('#confirm-decision').selectOption('APPROVED');
      await page.locator('#confirm-reason').fill('本人核对本版合成片酬、分期、实际渠道净收入分成及授权范围，确认本次保存原文。');
      await page.getByLabel('已阅读当前记录与本次约定，明确提交上述办理事项。',{exact:true}).check();
      const row = await post('/projects/participations/'+record+'/confirmation',
        () => page.getByTestId('business-confirm').click());
      assert.equal(row.id,record);
      assert.equal(row.content_sha256,related);
    } else if (action === 'participation-income-review') {
      assert.equal(actor,'reviewer');
      assert.match(record,/^[a-f0-9-]{36}$/);
      const files = page.locator('#business-asset');
      const asset = await files.locator('option').nth(1).getAttribute('value');
      assert.match(asset,/^[a-f0-9-]{36}$/);
      await files.selectOption(asset);
      const received = watch('/projects/records/'+record+'/evidence/'+asset,'GET');
      await exact('核对真实权利与合同依据').click();
      const evidence = await received;
      assert.equal(evidence.status(),200);
      const bytes = await evidence.body();
      assert(bytes.length > 0);
      proof.income_evidence = {id:asset,bytes:bytes.length,sha256:hash(bytes)};
      await page.locator('#income-review-decision').selectOption('APPROVED');
      await page.locator('#income-review-reason').fill('独立核对合成项目的实际渠道净收入依据及本方比例。保存的片酬及制作订单单独核对。');
      for (const name of ['rights_verified','terms_verified','evidence_verified']) {
        await page.locator('#income-review-verification-'+name).check();
      }
      await page.getByLabel('已阅读当前记录与本次约定，明确提交上述办理事项。',{exact:true}).check();
      const row = await post('/projects/income-agreements/'+record+'/review',
        () => page.getByTestId('business-income-review').click());
      assert.equal(row.current_status,'APPROVED');
      assert.equal(row.id,record);
    } else if (['privacy-start', 'privacy-answer', 'privacy-review'].includes(action)) {
      assert.match(record, /^[a-f0-9-]{36}$/);
      const suffix = '/privacy/operations/requests/' + record;
      const agree = () => page.getByLabel('已阅读当前记录与本次约定，明确提交上述办理事项。',{exact:true}).check();
      if (action === 'privacy-start') {
        assert.equal(actor,'producer');
        const row = await post(suffix + '/start', async () => {
          await agree(); await page.getByTestId('business-start').click();
        });
        assert.equal(row.current_status,'PROCESSING');
      } else if (action === 'privacy-answer') {
        assert.equal(actor,'producer');
        const receipt = Buffer.from(JSON.stringify({
          synthetic_only:true, request_id:record, scope:'PROFILE',
          status:'DELETION_REQUESTED', execution:'PENDING',
          note:'The original application was received. No retention judgement or supplier receipt was issued.',
        },null,2));
        const upload = page.locator('.business-upload');
        if (await upload.getAttribute('open') === null) await upload.locator('summary').click();
        await page.locator('#business-purpose').selectOption('REVIEW_EVIDENCE');
        await page.locator('#business-upload-file').setInputFiles({
          name:'s4c4-synthetic-privacy-receipt.txt',mimeType:'text/plain',buffer:receipt,
        });
        const asset = await post('/supply/assets', () => upload.getByRole('button',{name:'上传私有材料',exact:true}).click());
        await exact('读取可选已脱敏实际答复文件').click();
        await page.locator('#response-result-evidence_asset_ids-field').getByRole('checkbox',{name:new RegExp(asset.id+'$')}).check();
        await page.locator('#response-result-response').fill('已受理本次合成删除申请，核对本人的资料类别。具体范围仍待独审和执行，附件记录本次申请及当前状态。');
        await page.locator('#response-result-outcome').selectOption('DELETION_REQUESTED');
        await page.locator('#response-result-remaining_actions').fill('原资料范围须进一步核对。\n实际删除、正式留存及供应商执行尚待分别处理。');
        await agree();
        const row = await post(suffix + '/response', () => page.getByTestId('business-response').click());
        assert.equal(row.current_status,'AWAITING_REVIEW');
        proof.privacy_attachment = {id:asset.id,sha256:hash(receipt),bytes:receipt.length};
        await fs.writeFile(path.join(out,'privacy-attachment-'+record+'.json'),JSON.stringify(proof.privacy_attachment,null,2));
      } else {
        assert.equal(actor,'reviewer');
        const asset=await read(path.join(out,'privacy-attachment-'+record+'.json'));
        await page.locator('#response-review-decision').selectOption('APPROVED');
        await page.locator('#response-review-reason').fill('已从同案实际读取附件。独立核对合成资料处理进度、脱敏和未办事项，保留执行及留存待核。');
        for (const key of ['evidence_verified','third_party_data_redacted','remaining_actions_checked']) {
          await page.locator('#response-review-'+key).check();
        }
        await agree();
        assert(await page.getByTestId('business-response-review').isDisabled());
        const reading=watch(suffix+'/evidence/'+asset.id+'/content','GET');
        await page.getByTestId('privacy-evidence-review').getByRole('button',{name:'读取本版实际文件',exact:true}).click();
        const attachment=await reading;
        assert.equal(attachment.status(),200);
        assert.equal(hash(await attachment.body()),asset.sha256);
        await agree();
        const row = await post(suffix+'/review', () => page.getByTestId('business-response-review').click());
        assert.equal(row.current_status,'FOLLOW_UP');
        proof.privacy_attachment=asset;
      }
    } else assert(!action,'Unknown action');
    if (expectation && expectation !== '-') await page.getByText(expectation,{exact:false}).first().waitFor();
    await page.waitForLoadState('networkidle');
    proof.status='PASS';
    await page.screenshot({path:output+'.png',fullPage:true});
  } catch(error) {
    proof.status='FAIL';
    proof.error=error.message;
    if(proof.normal_login || proof.reused_normal_login)
      await page.screenshot({path:output+'-failure.png',fullPage:true}).catch(()=>{});
    process.exitCode=1;
  } finally {
    await Promise.allSettled(jobs);
    await browser.close();
    await fs.writeFile(output+'.json',JSON.stringify(proof,null,2));
  }
  console.log(JSON.stringify(proof));
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
