import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { trackRouteCallbacks } from './route-callback-drain.mjs';

const base = new URL(process.argv[2]);
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname), 'isolated loopback app only');
const { chromium } = createRequire(import.meta.url)(process.env.PERF_PLAYWRIGHT_MODULE || 'playwright-core');
const browser = await chromium.launch({ ...(process.env.PERF_BROWSER_CHANNEL === 'chromium' ? {} : { channel: 'chrome' }), headless: true });

const operator = { id: '23456789-1111-4111-8111-111111111111', email: 'admin@example.test', app_metadata: {}, user_metadata: {} };
const expires_at = Math.floor(Date.now() / 1000) + 3600;
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const access_token = encode({ alg: 'HS256' }) + '.' + encode({ sub: operator.id, exp: expires_at, aud: 'authenticated', session_id: operator.id }) + '.fixture';
const session = { user: operator, expires_at, expires_in: 3600, token_type: 'bearer', refresh_token: 'synthetic', access_token };

const aliases = [
  ['/admin?section=impersonate', '/admin?section=users&tab=impersonate', '用户模拟'],
  ['/admin?section=schema', '/admin?section=database&tab=schema', '表结构说明'],
  ['/admin?section=debug', '/admin?section=database&tab=debug', '口径核查'],
  ['/admin?section=issues', '/admin?section=operations&tab=feedback', '用户反馈'],
  ['/admin?section=notice', '/admin?section=operations&tab=notice', '首页公告'],
  ['/admin?section=memo', '/admin?section=database', '数据表管理'],
  ['/admin?section=changelog', '/admin?section=database', '数据表管理'],
  ['/admin/display-overrides', '/admin?section=database&tab=display-overrides', '显示覆盖'],
];

try {
  for (const width of [1440, 390]) {
    const mobile = width === 390;
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: mobile, serviceWorkers: 'block' });
    const routes = trackRouteCallbacks(async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === base.origin) return route.fulfill({ status: 204 });
      if (url.origin !== 'https://example.supabase.co') return route.abort();
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, HEAD, POST, OPTIONS', 'access-control-allow-headers': '*', 'access-control-expose-headers': 'Content-Range' };
      const reply = json => route.fulfill({ headers, json });
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (url.pathname === '/rest/v1/rpc/get_all_tables' && request.method() === 'POST') return reply([]);
      assert.ok(['GET', 'HEAD'].includes(request.method()));
      if (url.pathname === '/auth/v1/user') return reply(operator);
      if (url.pathname === '/rest/v1/user_roles') {
        if (url.searchParams.has('offset') || url.searchParams.has('user_id') && url.searchParams.get('user_id').startsWith('neq.')) return reply([]);
        const role = { user_id: operator.id, role: 'admin', session_id: operator.id, full_name: '隔离管理员' };
        return reply(request.headers().accept?.includes('vnd.pgrst.object') ? role : [role]);
      }
      return reply([]);
    });
    try {
      await context.routeWebSocket(url => url.host !== base.host, ws => ws.close());
      await context.route(url => url.origin !== base.origin || url.pathname.startsWith('/api/'), routes.handle);
      await context.addInitScript(({ origin, session }) => {
        if (location.origin !== origin) return;
        localStorage.setItem('colliers_trusted_device_until', String(Date.now() + 86_400_000));
        localStorage.setItem('sb-example-auth-token', JSON.stringify(session));
      }, { origin: base.origin, session });

      const page = await context.newPage();
      page.setDefaultTimeout(15_000);
      page.setDefaultNavigationTimeout(55_000);
      const opener = page.getByRole('button', { name: '打开管理导航' });
      const nav = page.getByRole('navigation', { name: '管理后台导航' });
      const tab = name => page.getByRole('tab', { name, exact: true });
      const showNavigation = async () => { if (mobile) await opener.click(); };
      const waitForPath = path => page.waitForURL(new URL(path, base).href);

      await page.goto(new URL('/admin', base).href, { waitUntil: 'domcontentloaded' });
      await tab('数据表管理').waitFor();
      await showNavigation();
      assert.deepEqual(await nav.getByRole('heading').allTextContents(), ['日常管理', '安全与治理', '产品与运营']);
      assert.deepEqual(await nav.getByRole('button').allTextContents(), ['用户管理', '数据库管理', '填报管理', '资料库管理', '审计中心', 'AI 管理', '项目管理', '运营与反馈']);
      if (mobile) {
        assert.ok((await nav.getByRole('button').first().boundingBox()).height >= 44);
        if (process.env.ADMIN_NAV_SCREENSHOT_DIR) await page.screenshot({ path: join(process.env.ADMIN_NAV_SCREENSHOT_DIR, 'admin-drawer-390.png') });
        await page.keyboard.press('Escape');
        await nav.waitFor({ state: 'hidden' });
        assert.ok(await opener.evaluate(node => document.activeElement === node));
      }
      assert.deepEqual(await page.getByRole('tab').allTextContents(), ['数据表管理', '口径核查', '显示覆盖', '表结构说明']);
      for (const entry of await page.getByRole('tab').all()) {
        await entry.scrollIntoViewIfNeeded();
        const box = await entry.boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1 && box.height >= 44);
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.ADMIN_NAV_SCREENSHOT_DIR) await page.screenshot({ path: join(process.env.ADMIN_NAV_SCREENSHOT_DIR, 'admin-database-' + width + '.png') });

      await tab('口径核查').click();
      await waitForPath('/admin?section=database&tab=debug');
      await tab('显示覆盖').click();
      await waitForPath('/admin?section=database&tab=display-overrides');
      await page.getByRole('button', { name: '新增规则' }).waitFor();
      await tab('表结构说明').click();
      await page.getByRole('textbox', { name: '搜索表名或字段' }).waitFor();
      await showNavigation();
      await nav.getByRole('button', { name: '用户管理' }).click();
      await tab('用户模拟').click();
      await page.getByPlaceholder('搜索姓名或邮箱...').waitFor();

      for (const [oldPath, destination, selection] of aliases) {
        const response = await page.goto(new URL(oldPath, base).href, { waitUntil: 'domcontentloaded' });
        assert.ok(response?.ok());
        await waitForPath(destination);
        await page.getByRole('tabpanel', { name: selection, exact: true }).waitFor();
      }

      await showNavigation();
      await nav.getByRole('button', { name: '运营与反馈' }).click();
      await page.getByRole('tabpanel', { name: '用户反馈' }).waitFor();
      await tab('首页公告').click();
      const notice = page.getByRole('textbox', { name: '公告草稿 1', exact: true });
      await notice.fill('隔离验证草稿');
      const cancel = page.waitForEvent('dialog').then(async dialog => {
        assert.match(dialog.message(), /未发布的公告草稿/);
        await dialog.dismiss();
      });
      await tab('用户反馈').click();
      await cancel;
      assert.equal(await notice.inputValue(), '隔离验证草稿');
      await showNavigation();
      const accept = page.waitForEvent('dialog').then(async dialog => {
        assert.match(dialog.message(), /未发布的公告草稿/);
        await dialog.accept();
      });
      await nav.getByRole('button', { name: '数据库管理' }).click();
      await accept;
      await page.getByRole('tabpanel', { name: '数据表管理' }).waitFor();
      assert.equal(await page.evaluate(() => Object.keys(sessionStorage).some(key => sessionStorage.getItem(key)?.includes('隔离验证草稿'))), false);
      console.log(width + 'px: three groups, eight entries, eight legacy URLs, tab switches and draft protection passed');
    } finally {
      try {
        await routes.drain({ unregister: () => context.unrouteAll({ behavior: 'wait' }) });
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}
