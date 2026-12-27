import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fixture, installAdminSession, systemConfig } from './admin-browser-fixture.mjs';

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
  { user_id: alpha, chinese_name: 'Alpha 用户', email: 'alpha@example.test', phone: '13000000000', role: 'editor', disabled: true, is_offboarded: false },
  { user_id: beta, chinese_name: 'Beta 用户', email: 'beta-long-name@example.test', phone: '13000000001', role: 'viewer', disabled: false, is_offboarded: false,
    last_sign_in_at: '2026-12-11T03:10:00Z' },
];
const period = { year: 2026, quarter: 4 };
const assignments = [
  { user_id: alpha, stock_assignment_count: 3, future_assignment_count: 4, review_version: 'a'.repeat(32) },
  { user_id: beta, stock_assignment_count: 0, future_assignment_count: 0, review_version: 'b'.repeat(32) },
];
const profileActivity = {
  id: 28, user_id: beta, action_type: 'PITCH_EXPORT', target_name: '北京选址建议', module: 'pitch', outcome: 'success',
  occurred_at: '2026-12-11T03:15:00Z', created_at: '2026-12-11T03:15:00Z', request_source: 'server',
};
const simulationId = '56789012-1111-4111-8111-111111111111';
const alternate = {
  user_id: '67890123-1111-4111-8111-111111111111', email: 'gamma@example.test', displayName: 'Gamma 编辑', role: 'editor',
};
const switchedId = '78901234-1111-4111-8111-111111111111';
const observations = [];
const screenshotDir = process.env.ADMIN_PROFILE_SCREEN_DIR;
if (screenshotDir) await mkdir(screenshotDir, { recursive: true });
try {
  for (const width of baseline ? [1280, 390] : [2560, 1920, 1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width === 390, hasTouch: width === 390, serviceWorkers: 'block' });
    let releaseCounts;
    const heldCounts = new Promise(resolve => { releaseCounts = resolve; });
    try {
      let active = null;
      let sequence = 0;
      let failStart = false;
      let failDirectory = false;
      const calls = { directory: 0, assignments: 0, combined: 0, writes: 0, simulations: [], grants: [], audit: [] };
      await context.routeWebSocket(/.*/, ws => ws.close());
      await context.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === base.origin && url.pathname === '/api/admin/users') {
          if (request.method() !== 'GET') { calls.writes++; return route.fulfill({ status: 500 }); }
          const view = url.searchParams.get('view');
          if (view === 'directory') { calls.directory++; return route.fulfill({ json: { users } }); }
          if (view === 'assignments') { calls.assignments++; await heldCounts; return route.fulfill({ json: { period, assignments } }); }
          if (view === 'user_assignments') return route.fulfill({ json: { period, stockBuildings: [], futureSupplies: [] } });
          calls.combined++;
          await heldCounts;
          return route.fulfill({ json: { users: users.map(userRow => ({ ...userRow, stock_assignment_count: 0, future_assignment_count: 0,
            ...assignments.find(entry => entry.user_id === userRow.user_id) })) } });
        }
        if (url.origin === base.origin && url.pathname === '/api/system-config') {
          return route.fulfill({ json: systemConfig });
        }
        if (url.origin === base.origin && url.pathname === '/api/admin/impersonate') {
          assert.equal(request.headers().authorization, `Bearer ${token}`);
          if (request.method() === 'GET') {
            if (url.searchParams.get('view') === 'binding') {
              return route.fulfill({ json: { session_id: active?.session_id ?? null, user_id: active?.user_id ?? null, operation_seq: sequence } });
            }
            if (url.searchParams.get('view') === 'directory') {
              assert.equal(request.headers()['x-colliers-impersonate-session'], active.session_id);
              if (failDirectory) {
                failDirectory = false;
                return route.abort('internetdisconnected');
              }
              return route.fulfill({ json: { session_id: active.session_id, users: [alternate] } });
            }
            assert.equal(url.searchParams.get('view'), 'current');
            return route.fulfill({ json: active ?? { active: false } });
          }
          const { action, target_user_id, session_id, operation_seq, operation_id } = request.postDataJSON();
          if (action !== 'impersonate_end') {
            assert.equal(operation_seq, sequence + 1);
            assert.match(operation_id, /^[0-9a-f-]{36}$/);
          }
          calls.simulations.push(action);
          if (action === 'impersonate_start') {
            assert.equal(target_user_id, beta);
            assert.equal(active, null);
            if (failStart) {
              failStart = false;
              return route.fulfill({ status: 403, json: { error: '该账号当前不可模拟，请刷新重试。' } });
            }
            assert.equal(session_id, null);
            active = { ...users[1], active: true, operation_seq: ++sequence, admin_user_id: user.id, session_id: simulationId,
              displayName: 'Beta 用户', started_at: new Date().toISOString(), expires_at: new Date(Date.now() + 1800000).toISOString() };
            return route.fulfill({ json: active });
          }
          assert.equal(session_id, active.session_id);
          assert.equal(request.headers()['x-colliers-impersonate-session'], active.session_id);
          assert.equal(request.headers()['x-colliers-impersonate-user'], active.user_id);
          if (action === 'impersonate_switch') {
            assert.equal(target_user_id, alternate.user_id);
            active = { ...active, ...alternate, session_id: switchedId, operation_seq: ++sequence };
            return route.fulfill({ json: active });
          }
          assert.equal(action, 'impersonate_end');
          assert.equal(target_user_id, active.user_id);
          active = null;
          return route.fulfill({ json: { ended: true, session_id } });
        }
        if (url.origin === base.origin && url.pathname === '/api/intelligence/management') {
          calls.grants.push(request.postDataJSON().action);
          return route.fulfill({ status: 403 });
        }
        if (url.origin === base.origin) return url.pathname.startsWith('/api/') ? route.fulfill({ status: 204 }) : route.continue();
        if (url.origin !== fixture.origin) return route.abort();
        const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, HEAD, OPTIONS', 'access-control-allow-headers': '*' };
        if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        if (url.pathname === '/auth/v1/user') return route.fulfill({ headers, json: user });
        if (url.pathname === '/rest/v1/user_roles') {
          const operator = { role: 'admin', user_id: user.id, session_id: user.id, full_name: '合成用户', is_offboarded: false };
          const data = url.searchParams.get('user_id') ? [operator] : [operator, ...users];
          return route.fulfill({ headers, json: request.headers().accept?.includes('vnd.pgrst.object') ? operator : data });
        }
        if (url.pathname === '/rest/v1/audit_logs') {
          const filter = url.searchParams.get('user_id') ?? url.searchParams.get('or');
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
      await installAdminSession(context, base, session);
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
        await page.getByRole('row').filter({ hasText: 'Alpha 用户' }).getByText('临时停用', { exact: true }).first().waitFor();
        assert.equal(await page.getByText('0 个存量', { exact: true }).count(), 0);
        const row = page.getByRole('row').filter({ hasText: 'Alpha 用户' });
        if (width === 390) {
          await row.locator('summary').click();
          await row.getByText('负责楼宇 · 统计加载中…', { exact: true }).waitFor();
        } else await row.getByText('统计加载中…', { exact: true }).waitFor();
        await row.getByRole('button', { name: '管理', exact: true }).click();
        const profile = page.getByRole('article', { name: 'Alpha 用户' });
        await profile.getByRole('button', { name: '标记已离职' }).waitFor();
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
        await row.getByText(baseline ? '负责楼宇 · 3 个存量 · 4 个未来' : '负责楼宇 · 3 存量 · 4 未来', { exact: true }).waitFor();
      } else {
        await page.getByText('3 个存量', { exact: true }).waitFor();
        await page.getByText(baseline ? '· 4 个未来' : '/ 4 未来', { exact: true }).waitFor();
      }
      await page.getByText(baseline ? '已离职' : '临时停用', { exact: true }).first().waitFor();
      await page.getByRole('button', { name: '管理', exact: true }).click();
      if (baseline) await page.getByRole('dialog').waitFor();
      else await page.getByRole('article', { name: 'Alpha 用户' }).waitFor();
      assert.equal(calls.writes, 0);
      assert.equal(calls.combined, baseline ? 1 : 0);
      assert.equal(calls.directory, baseline ? 0 : 1);
      assert.equal(calls.assignments, baseline ? 0 : 1);
      if (!baseline) {
        await page.getByRole('button', { name: '返回用户列表' }).click();
        await input.fill('Beta');
        await page.getByLabel('按角色筛选').selectOption('viewer');
        if (width === 390) await page.getByLabel('目录排序').selectOption('name:asc');
        else await page.getByRole('button', { name: '姓名', exact: true }).click();
        await page.waitForURL(url => url.searchParams.get('sort') === 'name' && url.searchParams.get('direction') === 'asc');
        if (width === 390) assert.equal(await page.getByLabel('目录排序').inputValue(), 'name:asc');
        if (screenshotDir) await page.screenshot({ path: join(screenshotDir, `user-directory-${width}.png`) });
        await page.getByRole('button', { name: '管理', exact: true }).click();
        const profile = page.getByRole('article', { name: 'Beta 用户' });
        await profile.getByText('登录了系统', { exact: true }).waitFor();
        await profile.getByText(/北京选址建议/).waitFor();
        await profile.getByText('功能权限一览', { exact: true }).waitFor();
        assert.equal(await profile.getByRole('link', { name: /调整细项权限/ }).count(), 0);
        assert.deepEqual(calls.grants, [], 'directory reports role capabilities without querying individual AI grants');
        const geometry = await profile.evaluate(region => ({
          fits: region.scrollWidth <= region.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1,
          headerFits: [...region.querySelectorAll('header button, header a')].every(node => {
            const { left, right } = node.getBoundingClientRect();
            const header = node.closest('header').getBoundingClientRect();
            return left >= header.left && right <= header.right;
          }),
          profilePanes: region.querySelectorAll(':scope > [data-user-profile-scroll]').length,
          innerScrollers: [...region.querySelectorAll('*:not([data-user-profile-scroll])')].filter(node =>
            node.clientHeight > 0 && node.scrollHeight > node.clientHeight + 1 && ['auto', 'scroll'].includes(getComputedStyle(node).overflowY)).length,
          controls: [...region.querySelectorAll('button, summary, a')].filter(node => node.getClientRects().length).every(node => node.getBoundingClientRect().height >= 44),
        }));
        if (!geometry.controls) console.error('Short profile controls', await profile.evaluate(region =>
          [...region.querySelectorAll('button, summary, a')].filter(node => node.getClientRects().length && node.getBoundingClientRect().height < 44)
            .map(node => [node.getAttribute('aria-label') ?? node.textContent, node.getBoundingClientRect().height])));
        assert.deepEqual(geometry, { fits: true, headerFits: true, profilePanes: 1, innerScrollers: 0, controls: true }, `profile geometry at ${width}px`);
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
        if (width === 390) await page.getByRole('button', { name: '展开筛选' }).click();
        await page.getByRole('combobox', { name: '操作人' }).waitFor();
        assert.equal(await page.getByRole('combobox', { name: '操作人' }).inputValue(), beta);
        await page.waitForFunction(() => !!document.querySelector('[data-audit-scroll] article'));
        assert.ok(calls.audit.slice(previousAuditCalls).every(filter => filter?.includes(beta)), 'audit center keeps the selected actor filter');
        await page.goBack();
        await profile.waitFor();
        const expectedReturn = page.url();
        const returnParams = new URL(expectedReturn).searchParams;
        assert.equal(returnParams.get('userId'), beta);
        assert.equal(returnParams.get('search'), 'local');
        assert.equal(returnParams.get('role'), 'viewer');
        assert.equal(returnParams.get('sort'), 'name');
        assert.ok(!expectedReturn.includes('Beta'));

        if ([390, 1440].includes(width)) {
          const simulate = profile.getByRole('button', { name: '模拟该用户' });
          let confirmation;
          page.once('dialog', async dialog => { confirmation = dialog.message(); await dialog.dismiss(); });
          await simulate.click();
          assert.match(confirmation, /Beta 用户[\s\S]*只读/);
          assert.deepEqual(calls.simulations, []);
          page.once('dialog', dialog => dialog.accept());
          await simulate.click();
          await page.waitForURL(`**/?impersonate=${beta}`);
          await page.getByRole('complementary', { name: '只读用户模拟' }).waitFor();
          assert.deepEqual(calls.simulations, ['impersonate_start']);
          await page.getByRole('button', { name: '退出模拟' }).click();
          await page.waitForURL(expectedReturn);
          await profile.waitFor();
          assert.deepEqual(calls.simulations, ['impersonate_start', 'impersonate_end']);
          await profile.getByRole('button', { name: '返回用户列表' }).click();
          assert.equal(await input.inputValue(), 'Beta');
          assert.equal(await page.getByLabel('按角色筛选').inputValue(), 'viewer');
          assert.equal(new URL(page.url()).searchParams.get('userId'), null);
          const directoryURL = page.url();
          const quick = page.getByRole('button', { name: '模拟 Beta 用户' });
          failStart = true;
          page.once('dialog', dialog => dialog.accept());
          await quick.click();
          await page.getByRole('alert').filter({ hasText: '该账号当前不可模拟' }).waitFor();
          await page.getByRole('button', { name: '关闭模拟错误' }).click();
          assert.equal(await quick.isEnabled(), true);
          // Two tabs, one synthetic login. Both must switch identities together.
          const sibling = await context.newPage();
          sibling.setDefaultTimeout(10000);
          await sibling.goto(new URL('/admin?section=users', base).href);
          await sibling.getByRole('row').filter({ hasText: 'Alpha 用户' }).waitFor();
          const banner = tab => tab.getByRole('complementary', { name: '只读用户模拟' });
          await page.bringToFront();
          page.once('dialog', dialog => dialog.accept());
          await quick.click();
          await page.waitForURL(`**/?impersonate=${beta}`);
          await banner(page).filter({ hasText: 'Beta 用户' }).waitFor();
          await banner(sibling).filter({ hasText: 'Beta 用户' }).waitFor();
          assert.equal(await sibling.getByRole('row').filter({ hasText: 'Alpha 用户' }).count(), 0);
          failDirectory = true;
          await banner(page).getByRole('button', { name: '切换员工' }).click();
          const picker = page.getByRole('dialog', { name: '切换模拟员工' });
          await picker.getByRole('button', { name: '重试' }).click();
          await picker.getByRole('button', { name: /Gamma 编辑/ }).waitFor();
          await page.keyboard.press('Escape');
          await picker.waitFor({ state: 'hidden' });
          assert.equal(await banner(page).isVisible(), true);
          await banner(page).getByRole('button', { name: '切换员工' }).click();
          await picker.getByRole('button', { name: /Gamma 编辑/ }).click();
          await page.waitForURL(`**/?impersonate=${alternate.user_id}`);
          for (const tab of [page, sibling]) {
            await banner(tab).filter({ hasText: 'Gamma 编辑' }).waitFor();
            assert.ok(!(await banner(tab).textContent()).includes('Beta 用户'));
          }
          await banner(page).getByRole('button', { name: '退出模拟' }).click();
          await page.waitForURL(directoryURL);
          await quick.waitFor();
          await sibling.getByRole('row').filter({ hasText: 'Alpha 用户' }).waitFor();
          await sibling.close();
          assert.equal(await input.inputValue(), 'Beta');
          if (width === 390) assert.equal(await page.getByLabel('目录排序').inputValue(), 'name:asc');
          assert.deepEqual(calls.simulations.slice(2), [
            'impersonate_start', 'impersonate_start', 'impersonate_switch', 'impersonate_end',
          ]);
          assert.equal(calls.writes, 0);
        }
        observations.push({ width, directoryBeforeCounts, geometry, ...calls });
      } else observations.push({ width, directoryBeforeCounts, ...calls });
    } catch (error) {
      const [page] = context.pages();
      if (page && screenshotDir) await page.screenshot({ path: join(screenshotDir, `failure-${width}.png`) });
      throw error;
    } finally { releaseCounts(); await context.close(); }
  }
  console.log(JSON.stringify({ status: 'pass', baseline, browser: browser.version(), observations }, null, 2));
} finally { await browser.close(); }
