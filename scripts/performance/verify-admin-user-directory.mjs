import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const base = new URL(process.argv[2]);
const baseline = process.argv.includes('--baseline');
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname), 'isolated loopback builds only');
const { chromium } = createRequire(import.meta.url)(process.env.PERF_PLAYWRIGHT_MODULE || 'playwright-core');
const browser = await chromium.launch({ ...(process.env.PERF_BROWSER_CHANNEL === 'chromium' ? {} : { channel: 'chrome' }), headless: true });
const user = { id: '23456789-1111-4111-8111-111111111111', email: 'directory@example.test', app_metadata: {}, user_metadata: {} };
const expires_at = Math.floor(Date.now() / 1000) + 3600;
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = `${encode({ alg: 'HS256' })}.${encode({ sub: user.id, exp: expires_at, aud: 'authenticated', session_id: user.id })}.fixture`;
const session = { user, expires_at, expires_in: 3600, token_type: 'bearer', refresh_token: 'synthetic', access_token: token };
const alpha = '34567890-1111-4111-8111-111111111111';
const beta = '45678901-1111-4111-8111-111111111111';
const users = [
  { user_id: alpha, chinese_name: 'Alpha 用户', email: 'alpha@example.test', phone: '13000000000', role: 'editor', disabled: true },
  { user_id: beta, chinese_name: 'Beta 用户', email: 'beta-long-name@example.test', phone: '13000000001', role: 'user', disabled: false,
    last_sign_in_at: '2026-12-11T03:10:00Z' },
];
const assignments = [{ user_id: alpha, stock_assignment_count: 3, future_assignment_count: 4 }];
const profileActivity = {
  id: 28, user_id: beta, action_type: 'PITCH_EXPORT', target_name: '北京选址建议', module: 'pitch', outcome: 'success',
  occurred_at: '2026-12-11T03:15:00Z', created_at: '2026-12-11T03:15:00Z', request_source: 'server',
};
const grant = {
  id: beta, name: 'Beta 用户', role: 'user', management: null, query: { enabled: true, valid_until: '2099-01-01T12:00:00Z' },
  audit_read: null, audit_export: null, lease: null, business: null, knowledge: null,
};
const observations = [];
const screenshotDir = process.env.ADMIN_PROFILE_SCREEN_DIR;
if (screenshotDir) await mkdir(screenshotDir, { recursive: true });
try {
  for (const width of baseline ? [1280, 390] : [2560, 1920, 1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width === 390, hasTouch: width === 390, serviceWorkers: 'block' });
    let releaseCounts;
    const heldCounts = new Promise(resolve => { releaseCounts = resolve; });
    try {
      const calls = { directory: 0, assignments: 0, combined: 0, dryRuns: 0, writes: 0, simulations: [], grants: [], audit: [] };
      await context.routeWebSocket(/.*/, ws => ws.close());
      await context.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === base.origin && url.pathname === '/api/admin/users') {
          if (request.method() === 'PATCH' && request.postDataJSON()?.dryRun === true) {
            assert.deepEqual(request.postDataJSON(), {
              action: 'transfer_assignments', userId: alpha, targetUserId: beta,
              includeStock: true, includeFuture: true, dryRun: true,
            });
            calls.dryRuns++;
            return route.fulfill({ json: { stockCount: 3, futureCount: 4, totalCount: 7 } });
          }
          if (request.method() !== 'GET') { calls.writes++; return route.fulfill({ status: 500 }); }
          const view = url.searchParams.get('view');
          if (view === 'directory') { calls.directory++; return route.fulfill({ json: { users } }); }
          if (view === 'assignments') { calls.assignments++; await heldCounts; return route.fulfill({ json: { assignments } }); }
          calls.combined++;
          await heldCounts;
          return route.fulfill({ json: { users: users.map(userRow => ({ ...userRow, stock_assignment_count: 0, future_assignment_count: 0,
            ...assignments.find(entry => entry.user_id === userRow.user_id) })) } });
        }
        if (url.origin === base.origin && url.pathname === '/api/admin/impersonate') {
          assert.equal(request.headers().authorization, `Bearer ${token}`);
          if (request.method() === 'GET') {
            assert.equal(url.searchParams.get('user_id'), beta);
            calls.simulations.push('profile');
            return route.fulfill({ json: { ...users[1], displayName: 'Beta 用户' } });
          }
          assert.equal(request.postDataJSON().target_user_id, beta);
          calls.simulations.push(request.postDataJSON().action);
          return route.fulfill({ json: { success: true } });
        }
        if (url.origin === base.origin && url.pathname === '/api/intelligence/management') {
          const input = request.postDataJSON();
          assert.equal(request.headers().authorization, `Bearer ${token}`);
          const data = input.action === 'grants'
            ? { allowed: true, users: input.search === beta ? [grant] : [] }
            : { allowed: true, capabilities: ['grants:write'],
              state: { version: null, revision: user.id, paused: false, disabled_providers: [], disabled_models: [], changed_at: '2026-12-11T03:15:00Z' },
              models: [], config: null, drafts: [], environment: { models: [], limits: null,
                providers: { deepseek: { credentials: false, enabled: false }, openai: { credentials: false, enabled: false } }, fallback: false } };
          calls.grants.push(input);
          return route.fulfill({ json: { status: 'ready', data, asOf: '2026-12-11T03:15:00Z' } });
        }
        if (url.origin === base.origin) return url.pathname.startsWith('/api/') ? route.fulfill({ status: 204 }) : route.continue();
        if (url.origin !== 'https://example.supabase.co') return route.abort();
        const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, HEAD, OPTIONS', 'access-control-allow-headers': '*' };
        if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        if (url.pathname === '/auth/v1/user') return route.fulfill({ headers, json: user });
        if (url.pathname === '/rest/v1/user_roles') {
          const operator = { role: 'admin', user_id: user.id, session_id: user.id, full_name: '合成用户' };
          const data = url.searchParams.get('user_id') ? [operator] : [operator, ...users];
          return route.fulfill({ headers, json: request.headers().accept?.includes('vnd.pgrst.object') ? operator : data });
        }
        if (url.pathname === '/rest/v1/audit_logs') {
          const filter = url.searchParams.get('user_id');
          calls.audit.push(filter);
          return route.fulfill({ headers, json: filter?.includes(beta) ? [profileActivity] : [] }).catch(() => {});
        }
        if (url.pathname === '/rest/v1/rpc/admin_get_auth_audit_logs') {
          const args = request.postDataJSON();
          return route.fulfill({ headers, json: args.p_user_id === beta && args.p_action === 'login' ? [{
            id: 'fixture-login', action: 'login', result: 'success', created_at: '2026-12-11T03:10:00Z',
          }] : [] }).catch(() => {});
        }
        return route.fulfill({ headers, json: [] });
      });
      await context.addInitScript(({ origin, session }) => {
        if (location.origin !== origin) return;
        localStorage.setItem('colliers_trusted_device_until', String(Date.now() + 86_400_000));
        localStorage.setItem('sb-example-auth-token', JSON.stringify(session));
      }, { origin: base.origin, session });
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      const requestStarted = page.waitForRequest(request => new URL(request.url()).pathname === '/api/admin/users');
      await page.goto(new URL('/admin?section=users', base).href);
      await requestStarted;
      const first = page.getByText('Alpha 用户', { exact: true });
      if (baseline) {
        await page.waitForTimeout(250);
        assert.equal(await first.count(), 0, 'baseline directory waits for the assignment counts');
      } else {
        await first.waitFor();
        await page.getByText('已停用', { exact: true }).waitFor();
        assert.equal(await page.getByText('0 个存量', { exact: true }).count(), 0);
        const row = page.getByRole('row').filter({ hasText: 'Alpha 用户' });
        if (width === 390) {
          await row.locator('summary').click();
          await row.getByText('负责楼宇 · 统计加载中…', { exact: true }).waitFor();
        } else await row.getByText('统计加载中…', { exact: true }).waitFor();
        await row.getByRole('button', { name: '管理', exact: true }).click();
        const profile = page.getByRole('article', { name: 'Alpha 用户' });
        await profile.getByText('转移当前及未来任务', { exact: true }).click();
        await profile.getByLabel('接收人').selectOption(beta);
        await profile.getByRole('button', { name: '核对任务', exact: true }).click();
        await profile.getByText('存量 3 · 未来供应 4').waitFor();
        assert.equal(await profile.getByRole('button', { name: '模拟该用户' }).count(), 0);
        await profile.getByRole('button', { name: '返回用户列表' }).click();
        await profile.waitFor({ state: 'hidden' });
      }
      const directoryBeforeCounts = await first.count() > 0;
      const input = page.getByPlaceholder('搜索姓名、邮箱、电话或角色');
      await input.pressSequentially('Alpa');
      if (!baseline) await page.getByText('没有找到匹配的用户').waitFor();
      await input.evaluate(element => element.setSelectionRange(3, 3));
      await page.keyboard.type('h');
      releaseCounts();
      await first.waitFor();
      assert.deepEqual(await input.evaluate(element => [element === document.activeElement, element.value, element.selectionStart]), [true, 'Alpha', 4]);
      if (width === 390) {
        const row = page.getByRole('row').filter({ hasText: 'Alpha 用户' });
        await row.locator('summary').click();
        await row.getByText('负责楼宇 · 3 个存量 · 4 个未来', { exact: true }).waitFor();
      } else {
        await page.getByText('3 个存量', { exact: true }).waitFor();
        await page.getByText('· 4 个未来', { exact: true }).waitFor();
      }
      await page.getByText('已停用', { exact: true }).waitFor();
      await page.getByRole('button', { name: '管理', exact: true }).click();
      if (baseline) await page.getByRole('dialog').waitFor();
      else await page.getByRole('article', { name: 'Alpha 用户' }).waitFor();
      assert.equal(calls.writes, 0);
      assert.equal(calls.dryRuns, baseline ? 0 : 1);
      assert.equal(calls.combined, baseline ? 1 : 0);
      assert.equal(calls.directory, baseline ? 0 : 1);
      assert.equal(calls.assignments, baseline ? 0 : 1);
      if (!baseline) {
        if (width === 390) await page.getByRole('button', { name: '返回用户列表' }).click();
        await input.fill('Beta');
        if (width === 390) await page.getByRole('button', { name: '管理', exact: true }).click();
        else await page.getByRole('button', { name: /^Beta 用户/ }).click();
        const profile = page.getByRole('article', { name: 'Beta 用户' });
        await profile.getByText('登录了系统', { exact: true }).waitFor();
        await profile.getByText(/北京选址建议/).waitFor();
        await profile.getByText(/有效 · 2099/).waitFor();
        const geometry = await profile.evaluate(region => ({
          fits: region.scrollWidth <= region.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1,
          innerScrollers: [...region.querySelectorAll('*')].filter(node =>
            node.clientHeight > 0 && node.scrollHeight > node.clientHeight + 1 && ['auto', 'scroll'].includes(getComputedStyle(node).overflowY)).length,
          controls: [...region.querySelectorAll('button, summary, a')].filter(node => node.getClientRects().length).every(node => node.getBoundingClientRect().height >= 44),
        }));
        assert.deepEqual(geometry, { fits: true, innerScrollers: 0, controls: true }, `profile geometry at ${width}px`);
        if (screenshotDir) await page.screenshot({ path: join(screenshotDir, `user-profile-${width}.png`) });
        const audit = profile.getByRole('link', { name: '查看全部审计' });
        if ([390, 1440].includes(width)) {
          if (width === 390) await profile.getByText('基本资料与角色', { exact: true }).click();
          const field = profile.getByLabel('英文名');
          await field.fill('Beta West');
          let discardMessage;
          page.once('dialog', async dialog => { discardMessage = dialog.message(); await dialog.dismiss(); });
          await audit.click();
          assert.match(discardMessage, /资料尚未保存/);
          assert.equal(await field.inputValue(), 'Beta West');
          assert.equal(new URL(page.url()).searchParams.get('section'), 'users');
          await field.fill('');
        }
        const previousAuditCalls = calls.audit.length;
        await audit.click();
        await page.waitForURL(`**/admin?section=logs&userId=${beta}`);
        await page.getByRole('combobox', { name: '操作人' }).waitFor();
        assert.equal(await page.getByRole('combobox', { name: '操作人' }).inputValue(), beta);
        await page.waitForFunction(() => !!document.querySelector('[data-audit-scroll] article'));
        assert.ok(calls.audit.slice(previousAuditCalls).every(filter => filter?.includes(beta)), 'audit center keeps the selected actor filter');
        await page.goBack();
        await page.getByRole('row').filter({ hasText: 'Beta 用户' }).getByRole('button', { name: '管理', exact: true }).click();
        await profile.getByRole('link', { name: '去 AI 管理调整细项权限' }).click();
        await page.waitForURL(`**/admin?section=ai-management&tab=grants&q=${beta}`);
        await page.getByText('Beta 用户 的独立资格', { exact: true }).waitFor().catch(async error => {
          const statuses = await page.getByRole('status').allTextContents();
          const state = await page.evaluate(() => ({
            visibility: document.visibilityState,
            tab: document.querySelector('.cc-tabs [aria-current]')?.textContent,
            call: document.querySelector('.cc-status')?.textContent,
          }));
          throw new Error(`Grant deep link did not resolve. ${JSON.stringify({ statuses, state, actions: calls.grants.map(item => item.action) })}.`, { cause: error });
        });
        assert.equal(await page.getByLabel('姓名或完整用户 ID').inputValue(), beta);

        if ([390, 1440].includes(width)) {
          await page.goBack();
          await page.getByRole('row').filter({ hasText: 'Beta 用户' }).getByRole('button', { name: '管理', exact: true }).click();
          const simulate = profile.getByRole('button', { name: '模拟该用户' });
          let confirmation;
          page.once('dialog', async dialog => { confirmation = dialog.message(); await dialog.dismiss(); });
          await simulate.click();
          assert.match(confirmation, /Beta 用户[\s\S]*只读/);
          assert.deepEqual(calls.simulations, []);
          page.once('dialog', dialog => dialog.accept());
          await simulate.click();
          await page.waitForURL(`**/?impersonate=${beta}`);
          await page.getByText('只读模式', { exact: false }).first().waitFor();
          assert.deepEqual(calls.simulations, ['profile', 'impersonate_start']);
          await page.getByRole('button', { name: '退出模拟' }).click();
          await page.waitForURL(new URL('/admin', base).href);
          assert.deepEqual(calls.simulations, ['profile', 'impersonate_start', 'impersonate_end']);
        }
        observations.push({ width, directoryBeforeCounts, geometry, ...calls });
      } else observations.push({ width, directoryBeforeCounts, ...calls });
    } finally { releaseCounts(); await context.close(); }
  }
  console.log(JSON.stringify({ status: 'pass', baseline, browser: browser.version(), observations }, null, 2));
} finally { await browser.close(); }
