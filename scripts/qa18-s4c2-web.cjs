'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { root, read, hash } = require('./test-fixtures/qa18-s4-delta-clone.cjs');
const { protectPrivateState } = require('./test-fixtures/private-state.cjs');

const origin = 'http://127.0.0.1:54418';
const [command, batchArg, outArg, id] = process.argv.slice(2);
const uuid = /^[a-f0-9-]{36}$/;
const roles = {
  intake: 'producer', supplement: 'producer', quote: 'producer',
  'reintake-quote': 'producer', 'review-quote': 'reviewer',
  'production-create': 'producer', 'project-review': 'reviewer',
  'production-start': 'producer', 'publish-version': 'producer', 'review-version': 'reviewer',
  'audition-safety': 'first_auditions_reviewer', 'audition-offer': 'first_auditions_reviewer',
  'audition-delivery': 'first_auditions_reviewer',
  'notice-publish': 'notices_buyer', 'notice-review': 'notices_reviewer', 'notice-close': 'notices_buyer',
  'commercial-review': 'notices_reviewer', 'commercial-quote': 'notices_seller',
  'commercial-accept': 'notices_buyer',
  'commercial-review-quote': 'notices_reviewer', 'notice-link': 'notices_reviewer',
  'commercial-reply': 'notices_seller',
  'cocreation-room': 'buyer', 'cocreation-invite': 'buyer',
  'cocreation-join': 'participant', 'cocreation-close': 'buyer',
  'cocreation-link': 'buyer', 'cocreation-claim': 'participant',
  'snippet-submit': 'producer', 'snippet-review': 'reviewer',
};

async function main() {
  assert(roles[command]);
  assert.match(id, uuid);
  const [batch, out] = await Promise.all([fs.realpath(batchArg), fs.realpath(outArg)]);
  assert.equal(path.dirname(batch), path.join(root, '.local/stock-sandbox'));
  assert.match(path.basename(batch), /^jx_test_stock_pm03_[a-f0-9]{24}$/);
  assert(out.startsWith(path.join(root, '.local/qa18') + path.sep));
  const [access, gateway] = await Promise.all([
    read(path.join(batch, 'access.json')), read(path.join(out, 'GATEWAY.json')),
  ]);
  assert(access.synthetic_only && gateway.synthetic_only && access.mode === 'BATCH');
  assert.equal(gateway.database, path.basename(batch));
  assert.equal(gateway.origin, origin);
  assert(Date.parse(gateway.expires_at) > Date.now());
  const role = access.accounts[roles[command]];
  const sessions = path.basename(out) === 'window2' ? path.dirname(out) : out;
  const sessionFile = path.join(sessions, 'vue-session-' + roles[command] + '.private.json');
  const stage = process.argv[6];
  if (['publish-version', 'review-version'].includes(command)) {
    assert(['SCRIPT', 'SAMPLE', 'ROUGH_CUT', 'FINAL'].includes(stage));
  }
  const prefix = path.join(out, 'vue-' + command + '-' + Date.now());
  const data = { command, id, source: access.revision, account: role.account_id, checks: [] };
  const persist = () => fs.writeFile(prefix + '.json', JSON.stringify(data, null, 2));
  const playwright = path.join(root, '晶晶日上工程交接包/01_源码/frontend_ops_workspace/node_modules/playwright-core');
  const browser = await require(playwright).chromium.launch({executablePath: process.env.CHROME_PATH});
  const page = await browser.newPage({viewport: {width: 1440, height: 1000}, locale: 'zh-CN', timezoneId: 'Asia/Shanghai'});
  page.setDefaultTimeout(12000);
  page.on('dialog', dialog => void dialog.accept());

  function observe(suffix, method) {
    const pending = page.waitForResponse(response => {
      return new URL(response.url()).pathname === '/api/v1' + suffix && response.request().method() === method;
    });
    void pending.catch(() => {});
    return pending;
  }
  async function perform(suffix, action, method = 'POST') {
    const pending = observe(suffix, method).then(async response => ({response, bytes:await response.body()}));
    const [{response, bytes}] = await Promise.all([pending, action()]);
    const result = JSON.parse(bytes);
    data.checks.push({
      path: suffix, method, status: response.status(), request_id: response.headers()['x-request-id'],
      id: result.data?.id, state: result.data?.current_status, error: result.error?.code,
      response_sha256: hash(bytes),
    });
    await persist();
    if (!response.ok()) throw Error(suffix + ' ' + response.status() + ' ' + result.error?.code);
    return result.data;
  }
  async function login(route) {
    const cached = await read(sessionFile).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (cached) {
      assert.equal(cached.database, gateway.database);
      assert.equal(cached.account, role.account_id);
      await page.addInitScript(({token, party, origin}) => {
        if (location.origin !== origin || sessionStorage.getItem('ops.session.token')) return;
        sessionStorage.setItem('ops.session.token', token);
        if (party) sessionStorage.setItem('ops.session.selected', party);
      }, {...cached, origin});
      await page.goto(origin + route);
      assert(new URL(page.url()).pathname !== '/login', 'original Vue session expired');
      data.reused_normal_vue_login = true;
      return;
    }
    await page.goto(origin + route);
    await page.getByTestId('phone-input').fill(role.phone);
    const sending = observe('/auth/sms-challenges', 'POST');
    await page.getByTestId('send-code').click();
    const response = await sending;
    assert.equal(response.status(), 200, 'normal Vue SMS challenge; retry after ' + response.headers()['retry-after']);
    const challenge = (await response.json()).data.challenge_id;
    assert.match(challenge, uuid);
    const sms = await read(path.join(batch, 'sms', challenge + '.json'));
    assert(sms.synthetic_only && sms.phone === role.phone);
    await page.getByTestId('code-input').fill(sms.code);
    const receiving = observe('/auth/sessions', 'POST');
    await page.getByTestId('submit-login').click();
    const session = await receiving;
    assert.equal(session.status(), 200, 'normal Vue login');
    const authenticated = (await session.json()).data;
    assert.equal(authenticated.account.id, role.account_id);
    await page.waitForURL(url => url.pathname !== '/login');
    data.normal_vue_login = true;
    await fs.writeFile(sessionFile, '', {flag: 'wx'});
    await protectPrivateState(sessionFile);
    await fs.writeFile(sessionFile, JSON.stringify({
      database: gateway.database, account: role.account_id, token: authenticated.access_token,
      party: await page.evaluate(() => sessionStorage.getItem('ops.session.selected')),
    }));
  }
  const businessAction = name =>
    page.locator('.business-actions').getByRole('button', {name, exact: true}).click();
  async function businessSubmit(suffix, key) {
    for (const checkbox of await page.locator('.business-form').last().getByRole('checkbox').all()) {
      await checkbox.check();
    }
    return perform(suffix, () => page.getByTestId('business-' + key).click());
  }

  try {
    if (['intake', 'supplement', 'reintake-quote'].includes(command)) {
      await login('/operations/customization/' + id);
      const tid = name => page.getByTestId('customization-' + name);
      const route = '/operations/customization-requests/' + id;
      if (command !== 'supplement') {
        await perform(route + '/intake', () => tid('intake').click());
      }
      if (command !== 'reintake-quote') {
        const form = tid('supplement-form');
        await form.waitFor();
        const field = tid('supplement-field-0');
        if (!await field.count()) await tid('supplement-add').click();
        await field.selectOption({index: 1});
        await tid('supplement-reason-0').fill('确认样片使用范围。');
        await tid('supplement-instruction-0').fill('请说明这段合成短片只供谁观看。');
        await perform(route + '/supplements', () => tid('supplement-submit').click());
      }
    }
    if (command === 'quote' || command === 'reintake-quote') {
      const prepared = await read(path.join(out, 'manual', 'prepared.json'));
      assert(prepared.complete && prepared.environment === gateway.database);
      const route = '/trade/quotes/new?customizationRequest=' + id;
      if (command === 'reintake-quote') await page.goto(origin + route);
      else await login(route);
      const party = page.getByTestId('trade-party');
      await party.selectOption(prepared.spec.merchant_party_id);
      assert.equal(await party.inputValue(), prepared.spec.merchant_party_id);
      const tid = name => page.getByTestId('trade-quote-' + name);
      await tid('spec-0').selectOption(prepared.spec.id);
      const expiry = await page.evaluate(() => {
        const date = new Date(Date.now() + 2 * 3600000);
        return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      });
      const fields = {rule: prepared.rule_id, 'line-0': 'film', 'quantity-0': '1', expires: expiry, window: '30'};
      for (const [key, value] of Object.entries(fields)) await tid(key).fill(value);
      await tid('channel').selectOption('ALIPAY');
      for (const [index, key] of ['first', 'interim', 'last'].entries()) {
        await tid('installment-key-' + index).fill(key);
        await tid('allocation-line-' + index + '-0').selectOption('film');
        await tid('allocation-amount-' + index + '-0').fill(['30.00', '40.00', '30.01'][index]);
      }
      const quote = await perform('/trade/quotes', () => tid('submit').click());
      assert.equal(quote.data.customization.request_id, id);
      assert.deepEqual(quote.data.installments.map(item => item.allocations[0].amount_minor), [3000, 4000, 3001]);
      data.quote = {id: quote.id, installments_minor: [3000, 4000, 3001]};
    } else if (command === 'review-quote' || command === 'commercial-review-quote') {
      await login('/trade/reviews/quotes/' + id);
      await page.getByTestId('trade-review-decision').selectOption('APPROVED');
      await page.getByTestId('trade-review-reason').fill(command === 'review-quote'
        ? '独立核对合成故事、30/40/30 分期及版权约定。'
        : '独立核对本次通告转单、原商用许可和正式合成报价。');
      await perform('/trade/records/' + id + '/reviews', () => page.getByTestId('trade-review-submit').click());
    } else if (command === 'production-create') {
      const prepared = await read(path.join(out, 'manual', 'prepared.json'));
      assert.equal(prepared.environment, gateway.database);
      const ref = prepared.production_references;
      await login('/production/orders/' + id + '/fulfillment-new');
      await page.locator('#delivery-party').selectOption(prepared.spec.merchant_party_id);
      await page.getByTestId('delivery-line').selectOption('film');
      await page.getByRole('button', {name: '读取本方可用已审剧本', exact: true}).click();
      await page.getByTestId('delivery-script').fill(ref.script_version_id);
      await page.getByTestId('delivery-assignee').fill(ref.assignee_account_id);
      await page.getByLabel('本次用途 *', {exact: true}).fill('PRIVATE');
      await page.getByLabel('实际使用地域 *', {exact: true}).fill('CN');
      await page.getByLabel('已上传依据编号 *', {exact: true}).fill(ref.evidence_asset_id);
      const project = await perform('/production/projects', () => page.getByTestId('delivery-create').click());
      data.project = {id: project.id, contract_sha256: project.data.contract_sha256};
      await fs.writeFile(path.join(out, 'manual', 'active-project.json'), JSON.stringify(data.project));
    } else if (command === 'project-review') {
      const project = await read(path.join(out, 'manual', 'active-project.json'));
      assert.equal(project.id, id);
      await login('/production/reviews/projects/' + id);
      await page.getByTestId('production-read-evidence').click();
      await page.getByTestId('production-contract-hash').fill(project.contract_sha256);
      for (const key of ['identity', 'signatures', 'rights']) {
        await page.getByTestId('production-check-' + key).check();
      }
      await page.getByTestId('production-review-decision').selectOption('APPROVED');
      await page.getByTestId('production-review-reason').fill('独立核对隔离合成项目的合同和授权材料。');
      await perform('/production/records/' + id + '/reviews', () => page.getByTestId('production-review-submit').click());
    } else if (command === 'production-start' || command === 'publish-version') {
      const prepared = await read(path.join(out, 'manual', 'prepared.json'));
      const route = '/production/projects/' + id;
      const view = command === 'production-start' ? '/fulfillment' : '/versions';
      await login(route + view);
      await page.locator(command === 'production-start' ? '#delivery-party' : '#production-party')
        .selectOption(prepared.spec.merchant_party_id);
      if (command === 'production-start') {
        await perform(route + '/start', () => page.getByTestId('delivery-start').click());
      } else {
        await page.getByTestId('production-stage').selectOption(stage);
        const media = ['full.mp4', 'preview.mp4'];
        const uploaded = [];
        for (const [index, name] of media.entries()) {
          const script = stage === 'SCRIPT';
          const buffer = script
            ? Buffer.from('隔离合成剧本 ' + (index + 1) + '。虚构家庭故事，供买方个人观看。')
            : await fs.readFile(path.join(root, '.local/v5-r05-r12-media', name));
          await page.getByTestId('production-file').setInputFiles({
            name: stage + '-' + index + (script ? '.txt' : '.mp4'),
            mimeType: script ? 'text/plain' : 'video/mp4', buffer,
          });
          const upload = await perform(route + '/files', () => page.getByRole('button', {
            name: '上传私有制作文件', exact: true,
          }).click());
          uploaded.push({id: upload.id, bytes: buffer.length, sha256: hash(buffer)});
        }
        await page.getByTestId('production-version-file').selectOption(uploaded[0].id);
        await page.getByTestId('production-version-preview').selectOption(uploaded[1].id);
        await page.getByTestId('production-version-note').fill('同一订单合成 ' + stage + '，用于 Android 与 Vue 联合测试。');
        const version = await perform(route + '/versions', () => page.getByTestId('production-version-submit').click());
        assert.equal(version.data.stage, stage);
        data.version = {id: version.id, stage, files: uploaded};
        await fs.writeFile(path.join(out, 'manual', stage + '-version.json'), JSON.stringify(data.version));
      }
    } else if (command === 'review-version') {
      await login('/production/reviews/versions/' + id);
      await page.getByTestId('production-read-preview').click();
      if (stage === 'SCRIPT') await page.locator('.production-text-preview').waitFor();
      else await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
      const checks = stage === 'SCRIPT' ? ['script'] : ['script', 'specification', 'audio', 'branding', 'watermark', 'ai'];
      for (const check of checks) await page.getByTestId('production-check-' + check).check();
      await page.getByTestId('production-review-decision').selectOption('APPROVED');
      await page.getByTestId('production-review-reason').fill('独立核对同单隔离合成制作材料。');
      await perform('/production/records/' + id + '/reviews', () => page.getByTestId('production-review-submit').click());
    } else if (command === 'audition-safety' || command === 'audition-offer') {
      const offer = command === 'audition-offer';
      const action = offer ? 'review-offer' : 'review-booking';
      await login('/auditions/reviews/' + id);
      await businessAction(offer ? '独立核验试镜方案' : '独立核验预约安全');
      await page.locator('#' + action + '-decision').selectOption('APPROVE');
      await page.locator('#' + action + '-reason').fill('独立核对成年合成身份、虚构场地和试镜用途。');
      await businessSubmit('/auditions/' + (offer ? 'offers' : 'bookings') + '/' + id + '/reviews', action);
    } else if (command === 'audition-delivery') {
      const assetIds = process.argv.slice(6);
      assert.equal(new Set(assetIds).size, 7);
      await login('/auditions/reviews/' + id);
      const route = '/auditions/bookings/' + id;
      data.files = [];
      for (const [index, asset] of assetIds.entries()) {
        assert.match(asset, uuid);
        await page.locator('#business-asset').selectOption(asset);
        const reading = observe(route + '/materials/' + asset, 'GET');
        await page.getByRole('button', {name:'核对实际取样材料', exact:true}).click();
        const reply = await reading;
        assert(reply.ok());
        const bytes = await reply.body();
        if (index === 6) {
          await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
          await page.locator('video').evaluate(video => video.play());
        } else {
          await page.waitForFunction(() => document.querySelector('img.business-private-image')?.naturalWidth > 0);
        }
        data.files.push({id:asset,bytes:bytes.length,sha256:hash(bytes)});
        await persist();
      }
      await businessAction('独立核验实际取样');
      await page.locator('#review-delivery-decision').selectOption('APPROVE');
      await page.locator('#review-delivery-reason').fill('逐份核对同一预约的六张合成照片和一段合成视频。');
      await businessSubmit(route + '/delivery-review', 'review-delivery');
    } else if (command === 'notice-publish') {
      assert.equal(id, access.scenarios.ordinary_notice.rule_id);
      await login('/notices/announcements');
      await businessAction('填写并提交通告');
      await page.getByRole('button', {name:'读取可选已审发布规则', exact:true}).click();
      await page.locator('#announcement-rule_id').selectOption(id);
      await page.locator('#announcement-notice-type').selectOption('RECRUITMENT');
      const [starts, ends] = await page.evaluate(() => {
        const now = Date.now() - new Date().getTimezoneOffset() * 60000;
        return [now - 3600000, now + 3 * 3600000].map(time => new Date(time).toISOString().slice(0, 16));
      });
      const fields = {
        title:'S4C2 Synthetic Recruitment', description:'隔离联测用合成招募，无真实活动或站外联系。',
        city:'郑州', valid_from:starts, valid_until:ends, 'details-roles':'合成成年角色',
        'details-requirements':'成年合成身份，另行核对权利和正式约定。',
      };
      for (const [name, value] of Object.entries(fields)) {
        await page.locator('#announcement-notice-' + name).fill(value);
      }
      await businessSubmit('/notices/announcements', 'announcement');
    } else if (command === 'notice-review') {
      await login('/notices/reviews/' + id);
      await businessAction('独立核对通告或投稿');
      await page.locator('#review-content-decision').selectOption('APPROVE');
      await page.locator('#review-content-reason').fill('核对合成正文和角色范围，仅同一通告隔离联测。');
      await businessSubmit('/notices/records/' + id + '/reviews', 'review-content');
    } else if (command === 'notice-close') {
      await login('/notices/announcements/' + id);
      await businessAction('撤回本人发布或投稿');
      await page.locator('#close-reason').fill('结束本轮合成招募，核对原入口关停与已付款订单保留。');
      await businessSubmit('/notices/records/' + id + '/close', 'close');
    } else if (command === 'commercial-review') {
      assert(['requests','offers'].includes(stage));
      await login('/gigs/reviews/' + stage + '/' + id);
      for (const file of await page.locator('.gigs-private-list button').all()) {
        const pending = page.waitForEvent('download');
        void pending.catch(() => {});
        await file.click();
        const download = await pending;
        const local = await download.path();
        data.reviewed_evidence_sha256 = [
          ...(data.reviewed_evidence_sha256 ?? []), hash(await fs.readFile(local)),
        ];
      }
      await page.getByTestId('gigs-review-decision').selectOption('APPROVED');
      for (const check of ['identity_verified','authority_verified','materials_reviewed','content_reviewed','marking_reviewed']) {
        await page.getByTestId('gigs-check-' + check).check();
      }
      await page.getByTestId('gigs-review-reason').fill('独立核对当前合成当事人、商用授权及使用范围。');
      await perform('/gigs/records/' + id + '/reviews', () => page.getByTestId('gigs-review-submit').click());
    } else if (command === 'commercial-accept') {
      await login('/gigs/offers/' + id);
      await page.getByTestId('gigs-accept-confirm').check();
      await perform('/gigs/offers/' + id + '/acceptance', () => page.getByTestId('gigs-accept').click());
    } else if (command === 'commercial-quote') {
      const prepared = await read(path.join(out, 'manual', 'c4-prerequisites.json'));
      assert(prepared.database === gateway.database && prepared.offer === id);
      await login('/trade/offers/' + id + '/quote');
      const tid = name => page.getByTestId('trade-quote-' + name);
      const expiry = await page.evaluate(() => {
        const date = new Date(Date.now() + 2 * 3600000);
        return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      });
      const fields = {rule:access.scenarios.commercial.rule_id, 'line-0':'commercial',
        'quantity-0':'1', 'installment-key-0':'full', expires:expiry, window:'30'};
      for (const [name, value] of Object.entries(fields)) await tid(name).fill(value);
      await page.getByRole('combobox', {name:/付款触发条件/}).selectOption('ORDER_ACCEPTED');
      await page.getByRole('combobox', {name:/交易责任方式/}).selectOption('DIRECT_SUPPLIER');
      await tid('allocation-line-0-0').selectOption('commercial');
      await tid('allocation-amount-0-0').fill('100.01');
      await tid('channel').selectOption('ALIPAY');
      await perform('/trade/quotes', () => tid('submit').click());
    } else if (command === 'notice-link') {
      assert.match(stage, uuid);
      await login('/notices/support/' + id);
      await businessAction('客服关联原正式报价');
      await page.getByRole('button', {name:'读取可选已审原商单报价', exact:true}).click();
      await page.locator('#quote-quote_id').selectOption(stage);
      assert.match(await page.locator('#quote-quote_sha256').inputValue(), /^[0-9a-f]{64}$/);
      await page.locator('#quote-reason').fill('同一通告、投稿人与负责主体的已审报价，保留当前工单原依据。');
      await businessSubmit('/notices/cases/' + id + '/quote', 'quote');
    } else if (command === 'commercial-reply') {
      await login('/conversations/messages/' + id);
      await businessAction('发送本商单消息');
      await page.locator('#message-kind').selectOption('TEXT');
      await page.locator('#message-body').fill('合成供给方已读取同一订单消息，按原商业约定办理。');
      await businessSubmit('/gigs/orders/' + id + '/conversation/messages', 'message');
    } else if (command === 'cocreation-room') {
      const prepared = await read(path.join(out, 'manual', 'c5-prerequisites.json'));
      assert(prepared.database === gateway.database && prepared.story === id);
      await login('/cocreation/rooms');
      await businessAction('为原故事建立共创房间');
      const choices = [
        ['request_id', '本人已提交的原故事', id],
        ['producer_party_id', '本故事的平台承制方', prepared.producer],
        ['rule_id', '本故事的生效参加规则', prepared.rule],
      ];
      for (const [key, label, value] of choices) {
        await page.getByRole('button', {name:'读取可选' + label, exact:true}).click();
        await page.locator('#room-' + key).selectOption(value);
      }
      const deadline = await page.evaluate(() => {
        const date = new Date(Date.now() + 18 * 60000);
        return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      });
      for (const [name, value] of Object.entries({
        title:'S4C2 Same-room collaboration', deadline, purpose:'PRIVATE', territory:'CN',
      })) await page.locator('#room-' + name).fill(value);
      const room = await businessSubmit('/cocreation/rooms', 'room');
      assert.equal(room.current_status, 'OPEN');
      data.room = {id:room.id, deadline:room.deadline, request_id:id};
    } else if (command === 'snippet-submit') {
      const [project, final, basis, prepared] = await Promise.all([
        read(path.join(out, 'manual', 'active-project.json')),
        read(path.join(out, 'manual', 'FINAL-version.json')),
        read(path.join(out, 'manual', 'c5-snippet-basis.json')),
        read(path.join(out, 'manual', 'prepared.json')),
      ]);
      assert.equal(basis.room,id);
      await login('/production/projects/' + project.id + '/fulfillment');
      await page.locator('#delivery-party').selectOption(prepared.spec.merchant_party_id);
      await page.getByRole('link', {name:'读取原共创材料与提交本人片段',exact:true}).click();
      await businessAction('制作方提交本人成片片段');
      const localFile = path.join(sessions, 'personal-synthetic.mp4');
      const bytes = await fs.readFile(localFile);
      const sha256 = hash(bytes);
      assert(final.files.every(file => file.sha256 !== sha256));
      const original = await read(path.join(out,'manual','c5-upload-resolved.json')).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
      let file;
      if (original) {
        assert.equal(original.status,'READY');
        assert.equal(original.project,project.id);
        assert.equal(original.sha256,sha256);
        assert.equal(original.bytes,bytes.length);
        file = {id:original.file};
        data.recovered_original_upload = original;
      } else {
        await page.locator('.business-upload summary').click();
        await page.locator('#business-purpose').selectOption('PRODUCTION_FILE');
        await page.locator('#business-upload-file').setInputFiles(localFile);
        file = await perform('/production/projects/' + project.id + '/files', () =>
          page.getByRole('button', {name:'上传私有材料',exact:true}).click());
      }
      for (const [key, label, value] of [
        ['member_id','片段明确对应的参与人',basis.member],
        ['file_id','实际已上传片段',file.id],
        ['final_version_id','对应已审正式成片版本',final.id],
      ]) {
        await page.getByRole('button', {name:'读取可选'+label,exact:true}).click();
        await page.locator('#snippet-' + key).selectOption(value);
      }
      await page.locator('#snippet-note').fill('此房间单独生成的合成本人片段，保留 AI 标识，仅对应明确授权人。');
      const snippet = await businessSubmit('/cocreation/rooms/' + id + '/snippets','snippet');
      assert.equal(snippet.data.member_id,basis.member);
      assert.equal(snippet.data.file_sha256,sha256);
      data.snippet = {id:snippet.id,member:basis.member,final:final.id,file:file.id,bytes:bytes.length,sha256};
      await fs.writeFile(path.join(out,'manual','c5-snippet.json'),JSON.stringify(data.snippet));
    } else if (command === 'snippet-review') {
      const snippet = await read(path.join(out,'manual','c5-snippet.json'));
      assert.equal(snippet.id,id);
      await login('/cocreation/reviews');
      await page.locator('#filter-kind').selectOption('SNIPPET');
      await page.getByRole('button', {name:'读取当前列表',exact:true}).click();
      await page.locator('.business-records article').filter({hasText:id}).getByRole('button',{name:'查看与办理',exact:true}).click();
      const reading = observe('/cocreation/snippets/' + id + '/review-file','GET');
      await page.getByRole('button', {name:'查看待审实际片段',exact:true}).click();
      const response = await reading;
      assert.equal(response.status(),200);
      assert.equal(hash(await response.body()),snippet.sha256);
      await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
      await page.locator('video').evaluate(async video => { video.muted = true; await video.play(); });
      await page.waitForFunction(() => document.querySelector('video')?.ended === true);
      data.played_bytes = snippet.bytes;
      await businessAction('独立审核本人片段');
      await page.locator('#snippet-review-decision').selectOption('APPROVE');
      await page.locator('#snippet-review-reason').fill('完整播放并核对同一房间的合成本人片段及独立授权、AI 标记。');
      await businessSubmit('/cocreation/snippets/' + id + '/review','snippet-review');
    } else if (command === 'cocreation-link' || command === 'cocreation-claim') {
      const route = '/cocreation/rooms/' + id;
      const secretPath = path.join(out, 'invite-' + id + '.private.json');
      if (command === 'cocreation-link') {
        await login(route);
        const link = await perform(route + '/invite-links', () => page.getByRole('button', {name:'生成一次邀请'}).click());
        await fs.writeFile(secretPath, '', {flag:'wx'});
        await protectPrivateState(secretPath);
        await fs.writeFile(secretPath, JSON.stringify({room:id, token:link.token}));
      } else {
        const [basis, secret] = await Promise.all([
          read(path.join(out, 'manual', 'c5-participant-basis.json')), read(secretPath),
        ]);
        assert.equal(secret.room,id);
        await login('/cocreation/invitations');
        const invitations = page.getByTestId('cocreation-invite');
        await invitations.getByRole('button', {name:'刷新本人档案'}).click();
        await invitations.locator('select').selectOption(basis.person);
        await invitations.locator('input[type="password"]').fill(secret.token);
        const accepted = await perform('/cocreation/invite-links/claim', () => invitations.getByRole('button', {name:'确认领取邀请'}).click());
        assert.equal(accepted.room_id,id);
        data.invitation = {id:accepted.invitation_id, room:id, person:accepted.person_id, status:accepted.current_status};
      }
    } else if (['cocreation-invite', 'cocreation-join', 'cocreation-close'].includes(command)) {
      const basis = await read(path.join(out, 'manual', 'c5-participant-basis.json'));
      const route = '/cocreation/rooms/' + id;
      const pick = async (field, label, value) => {
        await page.getByRole('button', {name:'读取可选' + label, exact:true}).click();
        await page.locator('#' + field).selectOption(value);
      };
      const checkAsset = async (field, label, value) => {
        const group = page.locator('#' + field + '-field');
        await group.getByRole('button', {name:'读取可选' + label, exact:true}).click();
        await group.locator('label').filter({hasText:value}).getByRole('checkbox').check();
      };
      await login(route);
      if (command === 'cocreation-invite') {
        await businessAction('邀请明确真人本人参加');
        await pick('invite-person_id', '明确被邀请真人', basis.person);
        await businessSubmit(route + '/invitations', 'invite');
      } else if (command === 'cocreation-close') {
        await businessAction('截止后核定实际有效人数');
        const room = await businessSubmit(route + '/close', 'close');
        data.room = {id:room.id, state:room.current_status, counts:room.counts};
      } else {
        await businessAction('本人填写授权并确认参加');
        await pick('join-person_id', '本人真人档案', basis.person);
        const cast = basis.cast[0];
        await page.getByRole('button', {name:'添加本人出演形象与授权', exact:true}).click();
        const row = 'join-cast-0-';
        for (const [key, label] of Object.entries({
          person_id:'具体真人', avatar_id:'具体数字人', supply_consent_id:'原素材同意', look_version_id:'已审造型版本',
        })) {
          await pick(row + key, label, cast[key]);
        }
        await checkAsset(row + 'artist_consent_ids', '已审本次用途授权', cast.artist_consent_ids[0]);
        await page.locator('#' + row + 'usage').selectOption(cast.usage);
        await page.locator('#join-private_story').fill('合成本人授权的私有参演记录，仅在本房间及制作目的内使用。');
        await checkAsset('join-material_asset_ids', '本次本人材料', basis.materials[0]);
        await page.locator('#join-agreed').check();
        assert.equal(await page.locator('#join-sharing_allowed').isChecked(), false);
        await page.locator('.business-form').last().locator('input[type="checkbox"]:not([id])').last().check();
        const member = await perform(route + '/members', () => page.getByTestId('business-join').click());
        data.member = {id:member.id, state:member.current_status, person:basis.person};
      }
    }
    data.result = 'PASS';
    await page.screenshot({path: prefix + '.png', fullPage: true});
  } catch (error) {
    data.result = 'FAIL';
    data.error = error.message;
    if (data.normal_vue_login || data.reused_normal_vue_login) {
      await page.screenshot({path: prefix + '-failure.png', fullPage: true}).catch(() => {});
    }
    process.exitCode = 1;
  } finally {
    await browser.close();
    await persist();
  }
  console.log(JSON.stringify({command, id, result: data.result, checks: data.checks, quote: data.quote, error: data.error}));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
