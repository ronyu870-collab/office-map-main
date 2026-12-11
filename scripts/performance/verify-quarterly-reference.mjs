import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const base = new URL(process.argv[2]);
const baseline = process.argv.includes('--baseline');
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname), 'isolated loopback builds only');
const { chromium } = createRequire(import.meta.url)(process.env.PERF_PLAYWRIGHT_MODULE || 'playwright-core');
const browser = await chromium.launch({ ...(process.env.PERF_BROWSER_CHANNEL === 'chromium' ? {} : { channel: 'chrome' }), headless: true });
const user = { id: '12345678-1111-4111-8111-111111111111', email: 'quarterly@example.test', app_metadata: {}, user_metadata: { full_name: '合成编辑者' } };
const building = { id: '23456789-1111-4111-8111-111111111111', name: '合成季度楼宇', grade: 'A', submarket: 'CBD', leasable_area: 1000 };
const fallbackBuilding = { ...building, id: '23456789-1111-4111-8111-111111111112', name: '合成季度楼宇二期', sort_order: 1 };
const expires_at = Math.floor(Date.now() / 1000) + 3600;
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: user.id, exp: expires_at, aud: 'authenticated', session_id: user.id })}.fixture`;
const session = { user, expires_at, expires_in: 3600, token_type: 'bearer', refresh_token: 'synthetic', access_token: token };
const observations = [];

try {
  for (const width of [1280, 390]) {
    const mixedReferencePeriods = !baseline && width !== 390;
    const buildings = mixedReferencePeriods ? [building, fallbackBuilding] : [building];
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width === 390, hasTouch: width === 390, serviceWorkers: 'block' });
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    try {
      let draftReads = 0;
      let writes = 0;
      let savedDraft;
      let revision = 1;
      const violations = [];
      await context.routeWebSocket(/.*/, ws => ws.close());
      await context.route('**/*', async route => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin === base.origin) return url.pathname.startsWith('/api/') ? route.fulfill({ status: 204 }) : route.continue();
        if (url.origin !== 'https://example.supabase.co') return route.abort();
        const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, HEAD, OPTIONS, POST', 'access-control-allow-headers': '*' };
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        if (url.pathname === '/auth/v1/user') return route.fulfill({ headers, json: user });
        const table = url.pathname.replace('/rest/v1/', '');
        if (table === 'rpc/save_quarterly_draft_v2') {
          writes++;
          const payload = req.postDataJSON();
          savedDraft = payload.p_draft_data;
          return route.fulfill({ headers, json: [{ revision: ++revision, updated_at: '2026-11-11T00:00:00Z' }] });
        }
        if (table.startsWith('rpc/')) { writes++; return route.fulfill({ status: 403, headers, json: { error: 'unexpected write' } }); }
        if (req.headers().authorization !== `Bearer ${token}`) violations.push(table);
        const offset = Number(url.searchParams.get('offset') ?? req.headers().range?.split('-')[0] ?? 0);
        let data = [];
        if (table === 'user_roles') {
          const row = { role: 'editor', user_id: user.id, session_id: user.id, full_name: '合成编辑者' };
          data = url.searchParams.get('select') === 'role' ? row : [row];
        } else if (table === 'app_settings') {
          data = [{ key: 'current_submission_year', value: '2026' }, { key: 'current_submission_quarter', value: '4' }];
        } else if (table === 'building_assignments' && offset === 0) {
          data = buildings.map(({ id }) => ({ building_id: id }));
        } else if (table === 'buildings') {
          data = buildings;
        } else if (table === 'building_metrics' && offset === 0) {
          await gate;
          data = [{ building_id: building.id, record_year: 2026, record_quarter: 3, asking_rent: 444, total_area: 1100, is_locked: true, is_draft: false }];
          if (mixedReferencePeriods) data.push(
            { building_id: fallbackBuilding.id, record_year: 2026, record_quarter: 3, asking_rent: 222, total_area: 1100, is_locked: false, is_draft: true },
            { building_id: fallbackBuilding.id, record_year: 2026, record_quarter: 2, asking_rent: 333, total_area: 1000, is_locked: true, is_draft: false },
          );
        } else if (table === 'update_drafts') {
          draftReads++;
          if (url.searchParams.get('user_id') !== `eq.${user.id}`) violations.push('draft owner');
          data = [{ draft_data: { [building.id]: { qQuote: '321' }, __quarterly_meta__: { version: 2, year: 2026, quarter: 4, revision: 1 } },
            record_year: 2026, record_quarter: 4, revision: 1, updated_at: '2026-11-10T00:00:00Z' }];
        }
        return route.fulfill({ headers, json: data });
      });
      await context.addInitScript(({ origin, session }) => {
        if (location.origin !== origin) return;
        localStorage.setItem('colliers_trusted_device_until', String(Date.now() + 86_400_000));
        localStorage.setItem('sb-example-auth-token', JSON.stringify(session));
        localStorage.setItem(`quarterly-client-ack:20261008-v2:${session.user.id}`, 'saved-closed-legacy-pages');
      }, { origin: base.origin, session });
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      const metricPending = page.waitForRequest(req => new URL(req.url()).pathname === '/rest/v1/building_metrics' && req.method() === 'GET');
      await page.goto(new URL('/update', base).href, { waitUntil: 'domcontentloaded' });
      await metricPending;
      const buildingRow = name => page.getByRole('row').filter({ has: page.getByText(name, { exact: true }) });
      const quote = (mixedReferencePeriods ? buildingRow(building.name) : page).locator('input[data-quarterly-field="qQuote"]:visible');
      const save = page.getByRole('button', { name: '保存草稿', exact: true });
      if (baseline) {
        await page.getByText('正在加载季度填报任务').first().waitFor();
        assert.equal(draftReads, 0);
        assert.equal(await quote.count(), 0);
      } else {
        await quote.waitFor();
        await page.waitForFunction(() => Array.from(document.querySelectorAll('input[data-quarterly-field="qQuote"]')).some(input => input.value === '321'));
        assert.equal(await quote.inputValue(), '321');
        assert.equal(await quote.evaluate(input => input.readOnly), true);
        assert.equal(await save.count(), 0);
        assert.equal(await page.getByRole('button', { name: '提交当前分类' }).count(), 0);
      }
      const draftReadsWhileMetricsHeld = draftReads;
      release();
      await save.waitFor();
      await page.waitForFunction(() => Array.from(document.querySelectorAll('input[data-quarterly-field="qQuote"]')).some(input => input.value === '321'));
      assert.equal(await quote.inputValue(), '321');
      assert.equal(await quote.isEditable(), true);
      const historicalPeriod = baseline && width !== 390
        ? page.getByText('参考期 2026 Q3').filter({ visible: true })
        : page.getByRole('columnheader', { name: mixedReferencePeriods ? /^历史参考$/ : /^历史参考\s*(?:·\s*)?2026 Q3$/ });
      await historicalPeriod.waitFor();
      assert.equal(writes, 0);
      if (!baseline) {
        const quoteRow = quote.locator('xpath=ancestor::tr[1]');
        const historicalQuote = width === 390
          ? quoteRow.getByLabel('报价历史参考：444', { exact: true })
          : quoteRow.getByRole('cell', { name: '444', exact: true });
        await historicalQuote.waitFor();
        if (mixedReferencePeriods) {
          await quoteRow.getByText('参考 2026 Q3', { exact: true }).waitFor();
          const fallbackRow = buildingRow(fallbackBuilding.name);
          await fallbackRow.getByText('无上季数据', { exact: true }).waitFor();
          assert.equal(await fallbackRow.getByRole('cell', { name: /^(222|333)$/ }).count(), 0);
        }
        await page.getByText('填写工具', { exact: true }).click();
        await page.getByRole('button', { name: '批量填写 / 复制' }).click();
        const pasted = page.getByLabel('粘贴表格内容');
        await pasted.fill('120\t30\t110\t2\t0\t合成行备注');
        await page.getByRole('button', { name: '预览填写' }).click();
        assert.equal(await quote.inputValue(), '321');
        if (process.env.BROKER_EVIDENCE_DIR) await page.screenshot({ path: join(process.env.BROKER_EVIDENCE_DIR, `quarterly-${width}.png`) });
        await page.getByRole('button', { name: '写入草稿' }).click();
        assert.equal(await quote.inputValue(), '120');
        await page.getByText('填写工具', { exact: true }).click();
        await page.getByRole('button', { name: '单元格备注' }).click();
        await page.getByLabel('备注内容').fill('合成单元格备注');
        await page.getByRole('button', { name: '完成' }).click();
        if (await save.isEnabled()) {
          await Promise.all([
            page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/save_quarterly_draft_v2') && response.ok()),
            save.click(),
          ]);
        }
        assert.ok(writes >= 1);
        assert.equal(savedDraft[building.id].qVacArea, '0');
        assert.equal(savedDraft[building.id]['cellNote:qQuote'], '合成单元格备注');
      }
      assert.deepEqual(violations, []);
      observations.push({ width, draftReadsWhileMetricsHeld, draftVisibleBeforeHistoricalReference: !baseline, protectedWrites: writes });
    } finally { release(); await context.close(); }
  }
  console.log(JSON.stringify({ status: 'pass', baseline, browser: await browser.version(), environment: 'local production build with isolated data', observations }));
} finally { await browser.close(); }
