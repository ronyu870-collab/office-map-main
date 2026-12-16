import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { assertLeaseActionTargets } from './assert-lease-action-targets.mjs';

const base = new URL(process.argv[2]);
const baseline = process.argv.includes('--baseline');
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname), 'isolated loopback builds only');
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PERF_PLAYWRIGHT_MODULE || 'playwright-core');
const browser = await chromium.launch({
  ...(process.env.PERF_BROWSER_CHANNEL === 'chromium' ? {} : { channel: 'chrome' }), headless: true,
});
const user = { id: '12345678-1111-4111-8111-111111111111', email: 'lease@example.test', app_metadata: {}, user_metadata: {} };
const expires_at = Math.floor(Date.now() / 1000) + 3600;
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: user.id, exp: expires_at, aud: 'authenticated', session_id: user.id })}.fixture`;
const session = { user, expires_at, expires_in: 3600, token_type: 'bearer', refresh_token: 'synthetic', access_token: token };
const company = '合成成交公司';
const observations = [];

try {
  for (const { width, delayed, role, hasTouch } of [
    { width: 1280, delayed: 'progress', role: 'editor', hasTouch: false },
    { width: 390, delayed: 'history', role: 'viewer', hasTouch: true },
    { width: 390, delayed: 'progress', role: 'editor', hasTouch: true },
    { width: 320, delayed: 'progress', role: 'editor', hasTouch: false },
    { width: 920, delayed: 'progress', role: 'editor', hasTouch: true },
  ]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width < 640 && hasTouch, hasTouch, serviceWorkers: 'block' });
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    let releaseDraft;
    const draftGate = new Promise(resolve => { releaseDraft = resolve; });
    try {
      const requests = { progress: 0, history: 0, team: 0 };
      let savedDraft;
      const violations = [];
      await context.routeWebSocket(/.*/, ws => ws.close());
      await context.route('**/*', async route => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin === base.origin) {
          if (url.pathname === '/api/lease-submission/team-submissions') {
            requests.team++;
            if (req.headers().authorization !== `Bearer ${token}`) violations.push('team read without scoped credentials');
            return route.fulfill({ json: { submissions: [] } });
          }
          if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 204 });
          return route.continue();
        }
        if (url.origin !== 'https://example.supabase.co') return route.abort();
        const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, HEAD, OPTIONS', 'access-control-allow-headers': '*', 'access-control-expose-headers': 'content-range' };
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        if (url.pathname === '/rest/v1/user_roles') return route.fulfill({ headers, json: [{ role, session_id: user.id, full_name: '合成账号' }] });
        if (url.pathname === '/rest/v1/lease_transaction_drafts') {
          if (req.method() === 'POST') {
            const { user_id, draft_data, updated_at } = req.postDataJSON();
            assert.equal(user_id, user.id);
            assert.equal(req.headers().authorization, `Bearer ${token}`);
            savedDraft = { draft_data, updated_at };
            return route.fulfill({ headers, json: { updated_at } });
          }
          await draftGate;
          assert.equal(url.searchParams.get('user_id'), `eq.${user.id}`);
          return route.fulfill({ headers, json: savedDraft ? [savedDraft] : [] });
        }
        if (url.pathname === '/rest/v1/lease_transactions' && req.method() !== 'POST') violations.push('inactive rows accessible');
        if (url.pathname !== '/rest/v1/lease_transactions_active_v1' && url.pathname !== '/rest/v1/lease_transactions') return route.fulfill({ headers, json: [] });
        if (req.method() === 'POST') {
          violations.push('invalid form submitted a record');
          return route.fulfill({ status: 400, headers, json: { message: 'Unexpected record submission' } });
        }
        const resource = req.method() === 'HEAD' ? 'progress' : 'history';
        requests[resource]++;
        if (req.headers().authorization !== `Bearer ${token}` || url.searchParams.get('submitter_id') !== `eq.${user.id}`) violations.push(`${resource} read without current account scope`);
        if (resource === delayed) await gate;
        return resource === 'progress' ? route.fulfill({ status: 200, headers: { ...headers, 'content-range': '0-1/2' } })
          : route.fulfill({ headers, json: [{ id: user.id, company, new_building: '合成大楼', area_sqm: 175 }] });
      });
      await context.addInitScript(({ origin, session }) => {
        if (location.origin !== origin || localStorage.getItem('sb-example-auth-token')) return;
        localStorage.setItem('colliers_trusted_device_until', String(Date.now() + 86_400_000));
        localStorage.setItem('sb-example-auth-token', JSON.stringify(session));
      }, { origin: base.origin, session });
      const page = await context.newPage();
      const independentResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/rest/v1/lease_transactions_active_v1'
        && response.request().method() === (delayed === 'progress' ? 'GET' : 'HEAD'));
      const teamResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/lease-submission/team-submissions');
      await page.goto(new URL('/lease-submission', base).href, { waitUntil: 'domcontentloaded' });
      const history = page.getByRole('region', { name: '我的提交记录' });
      const record = history.getByRole('row').filter({ has: page.getByRole('cell', { name: company, exact: true }) });
      const progress = page.getByText('本周已完成', { exact: true });
      const create = page.getByRole('button', { name: '新增成交', exact: true });
      const edit = record.getByRole('button', { name: '编辑', exact: true });
      await independentResponse;
      if (baseline) {
        await history.getByText('暂无提交记录').waitFor();
        assert.equal(await record.count(), 0, 'old build still holds a returned history');
        assert.equal(await progress.count(), 0, 'old build still holds returned progress');
      } else if (delayed === 'progress') {
        await record.waitFor({ timeout: 7000 });
        assert.equal(await progress.count(), 0, 'progress response is still held');
        assert.equal(await history.getByRole('button', { name: '编辑' }).count(), 1);
      } else {
        await progress.waitFor({ timeout: 7000 });
        await history.and(page.locator('[aria-busy="true"]')).waitFor();
        assert.equal(await record.count(), 0, 'history response is still held');
      }
      release();
      await record.getByRole('cell', { name: '合成大楼', exact: true }).waitFor();
      await progress.waitFor();
      assert.equal((await teamResponse).ok(), true);
      assert.equal(await page.getByRole('main').getByRole('alert').count(), 0);
      assert.deepEqual(requests, { progress: 1, history: 1, team: 1 });
      if (role === 'editor') {
        await create.and(page.locator(':enabled')).waitFor();
        await edit.and(page.locator(':enabled')).waitFor();
      }
      let createActions;
      let editActions;
      if (role === 'viewer') {
        assert.equal(await history.getByRole('button', { name: '编辑', exact: true }).count(), 0);
        assert.equal(await create.count(), 0);
      } else if (!baseline) {
        const activate = (scope, name) => {
          const action = scope.getByRole('button', { name, exact: true });
          return hasTouch ? action.tap() : action.click();
        };
        const touchTargetsRequired = width < 640 || hasTouch;
        const suffix = `${width}${hasTouch && width >= 640 ? '-touch' : ''}`;
        assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), hasTouch);
        await activate(history, '编辑');
        const editDrawer = page.getByRole('dialog', { name: '编辑成交记录' });
        editActions = await assertLeaseActionTargets(page, editDrawer, ['取消', '更新记录'],
          touchTargetsRequired, `edit form ${suffix}px`);
        await activate(editDrawer, '取消');
        await editDrawer.waitFor({ state: 'hidden' });
        await activate(page, '新增成交');
        const drawer = page.getByRole('dialog', { name: '新增成交记录' });
        const draftField = drawer.getByRole('textbox', { name: /疑似企业全称/ });
        const submit = drawer.getByRole('button', { name: '提交记录', exact: true });
        const save = drawer.getByRole('button', { name: '保存草稿', exact: true });
        const draftResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/rest/v1/lease_transaction_drafts'
          && response.request().method() === 'GET');
        await draftField.waitFor();
        assert.equal(await draftField.isDisabled(), true, 'non-company fields must wait for cloud draft hydration');
        assert.equal(await submit.isDisabled(), true);
        assert.equal(await save.isDisabled(), true);
        if (process.env.PERF_DRAFT_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.PERF_DRAFT_SCREENSHOT_DIR}/draft-${suffix}.png` });
        releaseDraft();
        assert.equal((await draftResponse).ok(), true);
        await submit.and(page.locator(':enabled')).waitFor();
        assert.equal(await draftField.isEditable(), true);
        assert.equal(await save.isEnabled(), true);
        assert.equal(await drawer.getByRole('alert').count(), 0);
        createActions = await assertLeaseActionTargets(page, drawer, ['取消', '保存草稿', '提交记录'],
          touchTargetsRequired, `create form ${suffix}px`);
        if (process.env.PERF_DRAFT_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.PERF_DRAFT_SCREENSHOT_DIR}/footer-${suffix}.png` });
        await activate(drawer, '提交记录');
        await drawer.locator('#area_sqm[aria-invalid="true"][aria-describedby="area_sqm-error"]').waitFor();
        await drawer.getByRole('alert').and(page.locator('#area_sqm-error')).waitFor();
        await draftField.click();
        await draftField.pressSequentially('Draft');
        await draftField.press('ArrowLeft');
        await draftField.press('x');
        assert.deepEqual(await draftField.evaluate(input => [input.value, input.selectionStart, input === document.activeElement]), ['Drafxt', 5, true]);
        await activate(drawer, '取消');
        await page.getByRole('dialog', { name: '未保存的修改' }).getByRole('button', { name: '继续编辑' }).click();
        assert.equal(await draftField.inputValue(), 'Drafxt');
        const saved = page.waitForResponse(response => new URL(response.url()).pathname === '/rest/v1/lease_transaction_drafts' && response.request().method() === 'POST');
        await activate(drawer, '保存草稿');
        assert.equal((await saved).ok(), true);
        await drawer.getByRole('button', { name: '保存草稿', exact: true }).waitFor();
        await page.waitForFunction(() => document.querySelector('[data-save-state]')?.getAttribute('data-save-state') === 'saved');
        assert.equal(savedDraft?.draft_data?.values?.suspected_company_fullname, 'Drafxt');
        await page.reload();
        await page.getByRole('button', { name: '新增成交' }).click();
        await page.waitForFunction(() => document.querySelector('#suspected_company_fullname')?.value === 'Drafxt');
      }
      assert.deepEqual(violations, []);
      observations.push({ width, hasTouch, delayed, role, requests, independentDisplay: !baseline, createActions, editActions });
    } finally { release(); releaseDraft(); await context.close(); }
  }
  console.log(JSON.stringify({ status: 'pass', baseline, browser: await browser.version(), environment: 'local production build with isolated data', observations }));
} finally { await browser.close(); }
