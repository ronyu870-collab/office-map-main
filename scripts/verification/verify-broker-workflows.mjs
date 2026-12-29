import { openMapDrawingTools } from './workspace-actions.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { installSyntheticMap } from '../performance/fixtures/map-adapter.mjs';

const base = new URL(process.argv[2]);
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname), 'isolated loopback builds only');
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PERF_PLAYWRIGHT_MODULE || 'playwright-core');
const XLSX = require('xlsx');
const browser = await chromium.launch({ ...(process.env.PERF_BROWSER_CHANNEL === 'chromium' ? {} : { channel: 'chrome' }), headless: true });
const user = { id: '12345678-1111-4111-8111-111111111111', email: 'broker@example.test', app_metadata: {}, user_metadata: {} };
const expires_at = Math.floor(Date.now() / 1000) + 3600;
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: user.id, exp: expires_at, aud: 'authenticated', session_id: user.id })}.fixture`;
const session = { user, expires_at, expires_in: 3600, token_type: 'bearer', refresh_token: 'synthetic', access_token: token };
const tower = { id: '23456789-1111-4111-8111-111111111111', name: '合成中心东座', former_names: ['合成旧楼东座'], grade: 'A',
  submarket: 'CBD', district: '朝阳区', location_lng: 116.46, location_lat: 39.91, leasable_area: 1100, building_metrics: [] };
const future = { id: '23456789-2222-4222-8222-222222222222', name: '待入市演示项目',
  location_lng: 116.47, location_lat: 39.915, district: '朝阳区', submarket: 'CBD', building_grade: 'A' };
const company = '合成精确企业';
const industry = '合成行业';
const rows = [
  { read_id: 'live:1', company, record_source: 'live', new_building: tower.name, building_id: tower.id, building_match_scope: 'exact', quality_status: 'OPERATIONAL', industry, sub_market: 'CBD', effective_rent: 123.456789, area_sqm: 200, transaction_year: 2026, transaction_quarter: 'Q3', transaction_period: '2026 Q3' },
  { read_id: 'live:2', company, record_source: 'live', new_building: tower.name, building_id: tower.id, building_match_scope: 'exact', quality_status: 'OPERATIONAL', industry, sub_market: 'CBD', effective_rent: 0, area_sqm: 201, transaction_year: 2025, transaction_quarter: 'Q2', transaction_period: '2025 Q2' },
  { read_id: 'live:3', company: company + '分公司', record_source: 'live', new_building: tower.name, building_id: null, building_match_scope: 'project', transaction_year: 2026, transaction_quarter: 'Q2', transaction_period: '2026 Q2' },
];
const layoutOnly = process.argv.includes('--narrow-layout-only');
const layoutFailures = [];
const layoutWidths = [[1280, 'admin'], [390, 'editor'], [320, 'editor']];

async function checkWorkspaceLayout(page, width) {
  const check = async (name, run) => {
    try { await run(); }
    catch (error) { layoutFailures.push(`${width}px ${name}: ${error.message.split('\n')[0]}`); }
  };
  const goto = path => page.goto(new URL(path, base).href);
  const unobscured = locator => locator.evaluate(node => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  });

  await check('map title', async () => {
    await goto('/map');
    const title = page.getByRole('heading', { name: '北京办公楼市场地图' });
    await title.waitFor();
    assert.equal(await title.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true, 'map title is clipped');
  });

  await check('map modes beside a stock popup', async () => {
    await openMapDrawingTools(page);
    const modes = page.getByRole('group', { name: '地图显示模式', exact: true });
    await page.locator(`#map-container [data-building-id="${tower.id}"]`).first().click();
    const popup = page.locator('.building-popup');
    await popup.waitFor();
    const select = page.getByRole('combobox', { name: '地图显示模式', exact: true });
    if (await select.isVisible()) {
      assert.equal(await unobscured(select), true, 'map mode selector is covered by the stock detail');
      assert.deepEqual(await select.locator('option').allTextContents(), ['项目', '租金', '空置', 'LEED']);
      await select.selectOption('rent');
      assert.equal(await select.inputValue(), 'rent');
      await select.selectOption('default');
      return;
    }
    for (const name of ['项目', '租金', '空置', 'LEED']) {
      const mode = modes.getByRole('button', { name, exact: true });
      assert.equal(await unobscured(mode), true, `map mode ${name} is covered by the stock popup`);
    }
    const mode = modes.getByRole('button', { name: '租金', exact: true });
    await mode.click();
    assert.equal(await mode.getAttribute('aria-pressed'), 'true');
    await page.getByRole('button', { name: '项目', exact: true }).filter({ visible: true }).click();
  });

  await check('lease header', async () => {
    await goto('/lease-submission');
    if (!layoutOnly) {
      // The full journey left a local draft before visiting the map.
      const restored = page.getByPlaceholder('请输入企业名称');
      await restored.waitFor();
      await page.waitForFunction(expected => document.querySelector('#lease_start_month')?.value === expected, '2027-03');
      assert.equal(await restored.inputValue(), company, 'the previous entry must be restored');
      await page.getByRole('button', { name: '取消', exact: true }).click();
      await page.getByRole('button', { name: '放弃修改并关闭', exact: true }).click();
      await restored.waitFor({ state: 'hidden' });
    }
    const title = page.getByRole('heading', { name: /^租赁成交填报/ });
    const progress = title.getByText('本周进行中', { exact: true });
    await progress.waitFor();
    assert.equal(await progress.evaluate(node => {
      const outer = node.closest('h1').getBoundingClientRect();
      const status = node.getBoundingClientRect();
      return status.left >= outer.left - 1 && status.right <= outer.right + 1 &&
        status.top >= outer.top - 1 && status.bottom <= outer.bottom + 1;
    }), true, 'weekly status is clipped');
    await page.getByRole('link', { name: '统一搜索' }).click({ trial: true });
    await page.getByRole('button', { name: '新增成交' }).click({ trial: true });
  });

  await check('lease tower options and footer', async () => {
    await page.getByRole('button', { name: '新增成交' }).click();
    const companyInput = page.getByPlaceholder('请输入企业名称');
    await companyInput.fill(company);
    await page.getByRole('button', { name: '查看近期成交' }).click();
    await page.getByText(/2026 Q3/).filter({ visible: true }).first().waitFor();
    await page.getByRole('button', { name: '收起近期成交' }).click();
    const field = page.locator('#new_building');
    await field.waitFor();
    await field.evaluate(node => node.scrollIntoView({ block: 'end' }));
    await field.fill('合成旧楼');
    const option = page.getByRole('option', { name: tower.name, exact: true });
    await option.waitFor();
    await option.evaluate(node => node.scrollIntoView({ block: 'nearest' }));
    const submit = page.getByRole('button', { name: '提交记录', exact: true });
    const [candidate, action] = await Promise.all([option.boundingBox(), submit.boundingBox()]);
    assert.ok(candidate && action && candidate.y + candidate.height <= action.y + 1, 'tower option overlaps the fixed actions');
    assert.equal(await unobscured(option), true, 'tower option is covered');
    for (const name of ['取消', '保存草稿', '提交记录']) {
      assert.equal(await unobscured(page.getByRole('button', { name, exact: true })), true, `footer action ${name} is covered`);
    }
    await option.click();
    assert.equal(await page.locator('#sub_market').inputValue(), 'CBD');
  });
}

const results = [];
try {
  for (const [width, role] of layoutWidths) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width < 640, hasTouch: width < 640, serviceWorkers: 'block', acceptDownloads: true });
    const calls = [];
    const authorizations = [];
    const errors = [];
    try {
      await context.addInitScript(({ origin, session }) => {
        if (location.origin !== origin || localStorage.getItem('sb-example-auth-token')) return;
        localStorage.setItem('colliers_trusted_device_until', String(Date.now() + 86_400_000));
        localStorage.setItem('sb-example-auth-token', JSON.stringify(session));
      }, { origin: base.origin, session });
      await context.routeWebSocket(/.*/, ws => ws.close());
      await context.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        const params = url.searchParams;
        if (url.origin === base.origin) {
          if (url.pathname === '/api/audit-events/critical') {
            assert.equal(role, 'admin');
            assert.equal(request.headers().authorization, `Bearer ${token}`);
            const input = request.postDataJSON();
            assert.deepEqual(input, { action: 'EXPORT_LEASE_TRANSACTIONS', scope: 'lease_history', count: 2, format: 'xlsx' });
            authorizations.push(input);
            return route.fulfill({ json: { authorized: true } });
          }
          if (url.pathname === '/api/lease-transactions/read' || url.pathname === '/api/map/data' || url.pathname === '/api/map/sales-materials' || url.pathname === '/api/lease-submission/export') {
            assert.equal(request.headers().authorization, `Bearer ${token}`);
          }
          if (url.pathname === '/api/lease-transactions/read') {
            calls.push(Object.fromEntries(params));
            if (params.get('company_lookup') === 'suggestions') {
              const query = params.get('company');
              return route.fulfill({ json: { suggestions: company.includes(query) ? [{ company }] : [], hasRecentDeals: company === query } });
            }
            if (params.get('company_lookup') === 'recent') {
              return route.fulfill({ json: { records: rows.filter(row => row.company === params.get('company')) } });
            }
            const subset = rows.filter(row => {
              if (params.has('company_exact')) return row.company === params.get('company_exact');
              if (params.has('company')) return row.company.includes(params.get('company'));
              return !params.has('building_id') || params.get('building_id') === tower.id;
            });
            const offset = Number(params.get('offset') ?? 0);
            return route.fulfill({ json: {
              records: params.has('count_only') ? [] : subset.slice(offset, offset + Number(params.get('limit') || 50)),
              count: subset.length,
              access: { canReadHistory: role === 'admin', effectiveRole: role, effectiveSource: role === 'admin' ? 'all' : 'live', impersonating: false },
            } });
          }
          if (url.pathname === '/api/map/data') return route.fulfill({ json: { display_overrides: [], buildings: [tower], future_supplies: [future] } });
          if (url.pathname === '/api/lease-submission/export') {
            assert.equal(role, 'admin');
            return route.fulfill({ json: { records: rows, count: rows.length } });
          }
          if (url.pathname === '/api/map/sales-materials') {
            assert.equal(params.get('building_id'), tower.id);
            return route.fulfill({ json: { records: [], count: 0, total: 0, page: 1 } });
          }
          return url.pathname.startsWith('/api/') ? route.fulfill({ status: 204 }) : route.continue();
        }
        if (url.origin === 'https://webapi.amap.com' && url.pathname === '/maps') {
          return route.fulfill({ contentType: 'application/javascript', body: `(${installSyntheticMap.toString()})();` });
        }
        if (url.origin !== 'https://example.supabase.co') return route.abort();
        const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, HEAD, OPTIONS, POST', 'access-control-allow-headers': '*' };
        if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        if (url.pathname === '/auth/v1/user') return route.fulfill({ headers, json: user });
        if (url.pathname === '/rest/v1/user_roles') return route.fulfill({ headers, json: [{ role, session_id: user.id, full_name: '合成账号' }] });
        if (url.pathname === '/rest/v1/industry_classification') return route.fulfill({ headers, json: [{ industry_level1: industry, sub_industry: '合成子行业' }] });
        if (url.pathname === '/rest/v1/buildings') return route.fulfill({ headers, json: Number(params.get('offset') ?? 0) === 0 ? [tower] : [] });
        return route.fulfill({ headers, json: [] });
      });
      const page = await context.newPage();
      try {
        page.setDefaultTimeout(12000);
        page.on('pageerror', error => errors.push(error.message));
        if (layoutOnly) {
          await checkWorkspaceLayout(page, width);
          assert.deepEqual(errors, []);
          continue;
        }
        await page.goto(base.href);
        await page.getByRole('link', { name: '统一搜索' }).click();
        const input = page.getByRole('textbox', { name: '楼宇、项目或企业' });
        await input.fill('待入市');
        const futureLink = page.getByRole('link', { name: '地图详情' });
        await futureLink.waitFor();
        assert.ok((await futureLink.getAttribute('href'))?.includes('future=' + future.id));
        await futureLink.click();
        await page.getByRole('region', { name: `${future.name}楼宇详情`, exact: true }).waitFor();
        await page.getByRole('link', { name: '返回来源' }).click();
        await input.waitFor();
        assert.equal(await input.inputValue(), '待入市');
        await input.fill('');
        await input.click();
        const cdp = await context.newCDPSession(page);
        await cdp.send('Input.imeSetComposition', { text: 'he', selectionStart: 2, selectionEnd: 2 });
        await cdp.send('Input.insertText', { text: '合' });
        await page.getByRole('link', { name: '地图详情' }).waitFor();
        await page.getByRole('link', { name: `${company} · 查看成交` }).waitFor();
        assert.equal(await input.evaluate(node => node === document.activeElement && node.selectionStart === 1), true);
        if (process.env.BROKER_EVIDENCE_DIR) await page.screenshot({ path: join(process.env.BROKER_EVIDENCE_DIR, `search-${width}.png`) });
        await cdp.send('Input.insertText', { text: '旧楼' });
        await input.press('Home');
        await input.press('ArrowRight');
        await cdp.send('Input.insertText', { text: '成' });
        await page.getByRole('link', { name: '地图详情' }).waitFor();
        assert.equal(await input.inputValue(), '合成旧楼');
        assert.equal(await input.evaluate(node => node === document.activeElement && node.selectionStart === 2), true);
        await page.getByRole('link', { name: '楼书与资料' }).click();
        await page.getByText('暂无项目资料').waitFor();
        await page.getByRole('button', { name: '关闭销控' }).click();
        await page.getByRole('tab', { name: '行情', exact: true }).click();
        await page.getByRole('button', { name: '季度趋势' }).waitFor();
        await page.getByRole('tab', { name: '成交与资料', exact: true }).click();
        await page.getByRole('button', { name: '关联成交', exact: true }).click();
        await page.getByRole('link', { name: '在成交库查看' }).click();
        await page.getByRole('textbox', { name: '搜索楼宇名称' }).waitFor();
        const openRecord = () => page.getByText(company, { exact: true }).filter({ visible: true }).first().click();
        await openRecord();
        const detail = page.getByRole('dialog', { name: '成交详情' });
        await detail.getByRole('link', { name: '查看同名企业成交' }).click();
        await page.getByText('同名企业 ' + company, { exact: false }).first().waitFor();
        await page.getByText(company, { exact: true }).filter({ visible: true }).first().waitFor();
        assert.equal(await page.getByText(company + '分公司', { exact: true }).count(), 0);
        if (role === 'admin') {
          const exportButton = page.getByRole('button', { name: '导出筛选结果' });
          await exportButton.click();
          const review = page.getByRole('dialog', { name: '核对成交导出' });
          await review.getByText(/共 2 笔/).waitFor();
          const downloadPromise = page.waitForEvent('download');
          await review.getByRole('button', { name: '下载 Excel' }).click();
          const download = await downloadPromise;
          assert.equal(authorizations.length, 1, 'filtered Excel requires explicit export authorization');
          const path = await download.path();
          const book = XLSX.readFile(path);
          assert.equal(book.Sheets['筛选成交'].P2.v, 123.456789);
          assert.equal(book.Sheets['筛选成交'].P3.v, 0);
          assert.equal(book.Sheets['导出范围'].B2.v, 2);
          if (process.env.BROKER_EVIDENCE_DIR) await download.saveAs(join(process.env.BROKER_EVIDENCE_DIR, 'filtered-deals.xlsx'));
        } else {
          assert.equal(await page.getByRole('button', { name: '导出筛选结果' }).count(), 0);
        }
        await page.getByRole('link', { name: '返回来源' }).click();
        await detail.getByRole('link', { name: '打开地图楼宇' }).click();
        await page.getByRole('tab', { name: '行情', exact: true }).click();
        await page.getByRole('button', { name: '季度趋势' }).waitFor();
        await page.getByRole('link', { name: '返回来源' }).click();
        await detail.waitFor();
        if (process.env.BROKER_EVIDENCE_DIR) await page.screenshot({ path: join(process.env.BROKER_EVIDENCE_DIR, `deal-${width}.png`) });
        await detail.getByRole('button', { name: '关闭', exact: true }).click();
        await page.getByText('常用视图', { exact: true }).click();
        await page.getByRole('button', { name: '保存到 1' }).click();
        await page.getByText('已保存到常用视图 1').waitFor();
        const companyFilter = page.getByRole('textbox', { name: '搜索公司名称' });
        await companyFilter.fill('分公司');
        await page.getByRole('button', { name: '查询', exact: true }).click();
        await page.getByText(company + '分公司', { exact: true }).filter({ visible: true }).first().waitFor();
        await page.goto(new URL('/lease-submission/history', base).href);
        await companyFilter.waitFor();
        await page.waitForFunction(() => document.querySelector('[aria-label="搜索公司名称"]')?.value === '分公司');
        await page.getByText('常用视图', { exact: true }).click();
        await page.getByRole('button', { name: '视图 1' }).click();
        await page.getByText('楼宇 ' + tower.name, { exact: true }).waitFor();
        assert.equal(await companyFilter.inputValue(), '');
        await page.goto(new URL('/lease-submission', base).href);
        if (role === 'admin') {
          await page.getByRole('button', { name: '导出数据', exact: true }).click();
          const allReview = page.getByRole('dialog', { name: '核对成交导出' });
          await allReview.getByText(/全部系统成交/).waitFor();
          const downloadPromise = page.waitForEvent('download');
          await allReview.getByRole('button', { name: '下载 Excel' }).click();
          const download = await downloadPromise;
          const allBook = XLSX.readFile(await download.path(), { cellStyles: true });
          assert.equal(allBook.Sheets['租赁成交'].X2.v, 123.456789);
          assert.equal(allBook.Sheets['租赁成交'].X3.v, 0);
          assert.equal(allBook.Sheets['租赁成交']['!ref'], 'A1:AL4');
          assert.equal(allBook.Sheets['租赁成交']['!cols'].length, 38);
          if (process.env.BROKER_EVIDENCE_DIR) await download.saveAs(join(process.env.BROKER_EVIDENCE_DIR, 'all-deals.xlsx'));
        }
        await page.getByRole('button', { name: '新增成交' }).click();
        await page.getByPlaceholder('请输入企业名称').fill(company);
        await page.getByRole('button', { name: '查看近期成交' }).click();
        const suggestion = page.getByRole('button', { name: /采用子市场：CBD/ });
        await suggestion.waitFor();
        assert.equal(await page.getByRole('button', { name: /采用行业/ }).count(), 0);
        assert.equal(await page.locator('#industry, #sub_industry').count(), 0);
        await suggestion.click();
        await suggestion.waitFor({ state: 'hidden' });
        await page.locator('#lease_start_month').fill('2027-03');
        const towerInput = page.locator('#new_building');
        await towerInput.fill('合成旧楼');
        const match = page.getByRole('option', { name: tower.name });
        assert.match(await match.getAttribute('aria-describedby') ?? '', /detail/);
        await match.click();
        const lockedTower = page.getByText('交易楼宇 *', { exact: true }).locator('..').getByText(tower.name, { exact: true });
        await lockedTower.waitFor();
        assert.equal(await page.locator('#sub_market').inputValue(), 'CBD');
        assert.equal(await page.getByRole('button', { name: /采用子市场/ }).count(), 0);
        await page.goto(new URL('/map', base).href);
        const mapSearch = page.getByRole('searchbox', { name: '搜索楼宇、子市场、业主或物业' });
        await mapSearch.fill('合成中心');
        await page.waitForFunction(() => Object.entries(sessionStorage).some(([key, value]) => key.startsWith('broker-map:v1:') && JSON.parse(value).input === '合成中心'));
        await page.goto(base.href);
        await page.goto(new URL('/map', base).href);
        await mapSearch.waitFor();
        assert.equal(await mapSearch.inputValue(), '合成中心');
        assert.ok(calls.some(item => item.building_id === tower.id));
        assert.ok(calls.some(item => item.company_exact === company && item.count_only === '1'));
        assert.deepEqual(errors, []);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await checkWorkspaceLayout(page, width);
        assert.deepEqual(errors, []);
        results.push({ width, role, workspaceLayout: true, searchCompositionAndCaret: true, futureProject: true, brochure: true, mapHistoryRoundTrip: true, exactCompany: true, commonViews: true, mapRecentSearch: true, confirmedSuggestionAndAlias: true, excel: role === 'admin' });
      } catch (error) {
        console.error(JSON.stringify({ width, url: page.url(), visible: (await page.locator('body').innerText()).slice(0, 3000), errors, calls }));
        throw error;
      }
    } finally { await context.close(); }
  }
  assert.deepEqual(layoutFailures, [], 'workspace layout regressions');
  console.log(JSON.stringify({ status: 'pass', browser: await browser.version(), layoutWidths, layoutOnly, fixtures: 'isolated Auth, map adapter and synthetic rows', results }));
} finally { await browser.close(); }
