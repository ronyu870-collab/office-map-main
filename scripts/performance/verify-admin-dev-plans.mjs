import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import JSZip from 'jszip';
import { trackRouteCallbacks } from './route-callback-drain.mjs';

const base = new URL(process.argv[2]);
assert.ok(['localhost', '127.0.0.1'].includes(base.hostname), 'isolated loopback app only');
const { chromium } = createRequire(import.meta.url)(process.env.PERF_PLAYWRIGHT_MODULE || 'playwright-core');
const browser = await chromium.launch({ ...(process.env.PERF_BROWSER_CHANNEL === 'chromium' ? {} : { channel: 'chrome' }), headless: true });
const user = { id: '22222222-2222-4222-8222-222222222222', email: 'admin@example.test', app_metadata: {}, user_metadata: {} };
const expires_at = Math.floor(Date.now()/1000) + 3600;
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const access_token = encode({ alg: 'HS256' }) + '.' + encode({ sub: user.id, aud: 'authenticated', exp: expires_at, session_id: user.id }) + '.fixture';
const session = { user, access_token, expires_at, expires_in: 3600, refresh_token: 'fixture', token_type: 'bearer' };
const path = '/admin?section=pm&tab=plans';
const screenshotDir = process.env.DEV_PLAN_SCREENSHOT_DIR;
const fixtureTitle = '调整地图楼宇详情';

try {
  for (const width of [2560, 1920, 1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390, serviceWorkers: 'block', acceptDownloads: true });
    const pending = new Map();
    const uploaded = new Set();
    let planned;
    let png;
    let revision = 0;
    const nextRevision = () => new Date(Date.UTC(2026, 11, 11, 3, 0, ++revision)).toISOString();
    const routes = trackRouteCallbacks(async route => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      if (url.origin === base.origin) {
        if (!url.pathname.startsWith('/api/admin/dev-plans')) return route.fulfill({ status: 204 });
        assert.equal(request.headers().authorization, 'Bearer ' + session.access_token);
        const [, sub, imageId] = url.pathname.split('/').slice(4);
        if (method === 'GET' && url.pathname === '/api/admin/dev-plans') return route.fulfill({ json: planned ? [planned] : [] });
        if (method === 'POST' && url.pathname === '/api/admin/dev-plans') {
          const data = request.postDataJSON();
          planned = { ...data, plan_code: 'DEV-001', source_issue_id: null, updated_at: nextRevision(), created_at: '2026-12-11T03:00:00+00:00', images: [] };
          return route.fulfill({ status: 201, json: planned });
        }
        if (method === 'POST' && sub === 'export') {
          const zip = new JSZip();
          zip.file('DEV-001-' + planned.title + '.md', planned.prompt_body + '\n![参考](./images/01-screen.png)');
          zip.file('images/01-screen.png', png);
          return route.fulfill({ contentType: 'application/zip', body: await zip.generateAsync({ type: 'nodebuffer' }) });
        }
        if (sub === 'images') {
          if (method === 'GET') {
            assert.ok(uploaded.has(imageId));
            return route.fulfill({ contentType: 'image/png', body: png });
          }
          if (method === 'POST' && !imageId) {
            const key = randomUUID();
            pending.set(key, { ...request.postDataJSON(), id: key, caption: '', sort_order: pending.size + 1 });
            return route.fulfill({ status: 201, json: { id: key, bucket: 'admin-dev-plan-images', path: 'dev-plans/' + planned.id + '/' + key, token: 'fixture' } });
          }
          if (method === 'POST') {
            assert.ok(uploaded.has(imageId));
            if (!planned.images.some(image => image.id === imageId)) planned.images.push(pending.get(imageId));
          }
          if (method === 'PATCH') planned.images = request.postDataJSON().images.map((image, index) => ({ ...pending.get(image.id), ...image, sort_order: index + 1 }));
          if (method === 'DELETE') planned.images = planned.images.filter(image => image.id !== imageId);
        } else if (method === 'PATCH') {
          planned = { ...planned, ...request.postDataJSON() };
        }
        if (method !== 'GET') planned.updated_at = nextRevision();
        return route.fulfill({ json: planned });
      }
      if (url.origin !== 'https://example.supabase.co') return route.abort();
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, PUT, OPTIONS', 'access-control-allow-headers': '*' };
      const reply = json => route.fulfill({ headers, json });
      if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (url.pathname === '/auth/v1/user') return reply(user);
      if (url.pathname === '/rest/v1/user_roles') {
        const role = { user_id: user.id, role: 'admin', full_name: '隔离管理员' };
        return reply(request.headers().accept?.includes('vnd.pgrst.object') ? role : [role]);
      }
      if (url.pathname.startsWith('/storage/v1/object/upload/sign/')) {
        const key = url.pathname.split('/').at(-1);
        assert.ok(pending.has(key));
        assert.equal(method, 'PUT');
        assert.ok(request.postDataBuffer()?.includes(png));
        uploaded.add(key);
        return reply({ Key: key });
      }
      return reply([]);
    });

    try {
      await context.route(url => url.origin !== base.origin || url.pathname.startsWith('/api/'), routes.handle);
      await context.routeWebSocket(url => url.host !== base.host, ws => ws.close());
      await context.addInitScript(({ origin, session }) => {
        if (location.origin !== origin) return;
        localStorage.setItem('colliers_trusted_device_until', String(Date.now() + 86_400_000));
        localStorage.setItem('sb-example-auth-token', JSON.stringify(session));
        Object.defineProperty(navigator, 'clipboard', { value: {
          writeText: async text => { sessionStorage.setItem('development-plan-copied-text', text); },
        } });
      }, { origin: base.origin, session });
      const page = await context.newPage();
      page.setDefaultTimeout(15_000);
      await page.goto(new URL(path, base).href);
      const createButton = page.getByRole('button', { name: '新建计划' });
      await createButton.waitFor();
      png = await page.screenshot({ animations: 'disabled' });
      await createButton.click();
      await page.getByRole('textbox', { name: '计划标题' }).fill(fixtureTitle);
      const instructions = page.getByRole('textbox', { name: '开发指令' });
      await instructions.fill('保留原图，并调整详情侧栏。');
      await instructions.evaluate((element, bytes) => {
        const data = new DataTransfer();
        data.items.add(new File([new Uint8Array(bytes)], '粘贴截图.png', { type: 'image/png' }));
        element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
      }, [...png]);
      await page.getByRole('button', { name: /查看原图/ }).waitFor();
      await page.getByRole('button', { name: '保存计划' }).click();
      await page.waitForURL(url => url.searchParams.get('plan') === planned?.id);
      await page.getByRole('button', { name: /查看原图/ }).first().waitFor();
      assert.equal(uploaded.size, 1);
      await page.getByRole('button', { name: /查看原图/ }).first().click();
      const fullImage = page.getByRole('dialog').getByRole('img');
      await fullImage.waitFor();
      await fullImage.evaluate(image => image.decode());
      assert.equal(await fullImage.evaluate(image => image.naturalWidth), width);
      await page.getByRole('dialog').getByRole('button', { name: '关闭' }).click();

      if (width === 390) {
        await page.locator('input[type=file]').setInputFiles({ name: '选取截图.png', mimeType: 'image/png', buffer: png });
      } else {
        await page.getByRole('heading', { name: /参考截图/ }).evaluate((element, bytes) => {
          const data = new DataTransfer();
          data.items.add(new File([new Uint8Array(bytes)], '拖入截图.png', { type: 'image/png' }));
          element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
        }, [...png]);
      }
      await page.getByRole('textbox', { name: '图 2 图注' }).waitFor();
      await page.getByText('参考截图已上传').waitFor();
      await page.getByRole('textbox', { name: '图 2 图注' }).fill('新顺序第一张图');
      await page.getByRole('button', { name: '上移图 2' }).click();
      await instructions.focus();
      await page.keyboard.press('Control+s');
      await page.getByText('已保存', { exact: true }).waitFor();
      assert.equal(planned.images[0].caption, '新顺序第一张图');
      await page.getByRole('button', { name: '预览 Markdown' }).click();
      await page.getByText('保留原图，并调整详情侧栏。', { exact: true }).waitFor();
      await page.getByRole('button', { name: '返回编辑' }).click();

      const editor = page.getByRole('region', { name: '计划详情' });
      await editor.getByRole('button', { name: '复制指令' }).click();
      await page.getByText('已复制开发指令。要将计划标记为进行中吗？').waitFor();
      const copied = await page.evaluate(() => sessionStorage.getItem('development-plan-copied-text'));
      assert.match(copied, /本任务附带 2 张截图/);

      const titleInput = editor.getByRole('textbox', { name: '计划标题' });
      await titleInput.fill('尚未保存的标题');
      const cancel = page.waitForEvent('dialog').then(async dialog => {
        assert.match(dialog.message(), /未保存的修改/);
        await dialog.dismiss();
      });
      await page.getByRole('tab', { name: '项目总览' }).click();
      await cancel;
      assert.equal(await titleInput.inputValue(), '尚未保存的标题');
      await titleInput.fill(fixtureTitle);

      const downloadEvent = page.waitForEvent('download');
      await page.getByRole('button', { name: '导出 Markdown 包' }).click();
      const download = await downloadEvent;
      assert.equal(download.suggestedFilename(), 'DEV-001-' + fixtureTitle + '.zip');
      const downloaded = await JSZip.loadAsync(await readFile(await download.path()));
      assert.deepEqual(await downloaded.file('images/01-screen.png').async('nodebuffer'), png);
      assert.match(await downloaded.file('DEV-001-' + fixtureTitle + '.md').async('string'), /\(\.\/images\/01-screen\.png\)/);
      await page.getByRole('button', { name: '标记为进行中' }).click();
      await page.waitForFunction(() => document.querySelector('[aria-label="计划状态"]')?.value === 'in_progress');
      assert.equal(planned.status, 'in_progress');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'development-plans-' + width + '.png') });
      console.log(width + 'px: paste, upload, original preview, ordering, Markdown preview, export and status passed');
    } finally {
      try { await routes.drain({ unregister: () => context.unrouteAll({ behavior: 'wait' }) }); }
      finally { await context.close(); }
    }
  }
} finally { await browser.close(); }
