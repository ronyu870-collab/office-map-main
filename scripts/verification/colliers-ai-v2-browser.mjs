import { DEFAULT_SYSTEM_CONFIG } from '../../src/lib/system-config/defaults.ts';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const base = new URL(process.argv[2] ?? 'http://127.0.0.1:3210');
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname));
const { chromium } = createRequire(import.meta.url)(process.env.PERF_PLAYWRIGHT_MODULE || 'playwright-core');
const out = process.env.COLLIERS_AI_V2_PREVIEW_DIR;
if (out) await mkdir(out, { recursive: true });
const id = 'd1f4d1e0-a662-4fc5-9555-0f08354dffaf';
const conversation = { id, title: '查看 CBD 空置率趋势与示例楼宇单元', createdAt: '2026-12-02T02:04:05.000Z' };
const other = { id: '90d717ff-e6b2-462e-99f4-89d600916acd', title: '比较季度租金', createdAt: '2026-12-01T02:04:05.000Z' };
const ecosystem = { id: '452328c1-df1e-412c-9fe0-c448162bda79', title: '楼书与到期跟进',
  createdAt: '2026-12-01T03:04:05.000Z' };
const evidence = [{ evidenceId: `ev1-${'a'.repeat(64)}`, digest: 'b'.repeat(64), sourceVersion: 'synthetic-quarter-2026Q3', period: { year: 2026, quarter: 3 }, quality: {} }];
const limitation = '楼层面积在各单元行重复，不可逐行相加。';
const text = value => ({ kind: 'text', value, sourceIds: ['synthetic/source'] });
const number = n => ({ kind: 'number', value: { exact: { numerator: String(n), denominator: '1' }, numeric: n }, sourceIds: ['synthetic/source'] });
const unknown = (state, reason = state) => ({ kind: 'unknown', state, reason, sourceIds: [] });
const table = {
  id: 'synthetic-floor',
  columns: [
    { key: 'building', label: '楼宇', unit: null }, { key: 'floor', label: '楼层', unit: null },
    { key: 'floorArea', label: '楼层面积', unit: 'm2' }, { key: 'unitArea', label: '单元面积', unit: 'm2' },
    { key: 'rent', label: '参考租金', unit: 'CNY/m2/month' }, { key: 'date', label: '来源日期', unit: null },
  ],
  rows: [{ entityId: 'example-1201', cells: { building: text('示例国贸广场'), floor: text('12F / 1201'), floorArea: number(1680),
    unitArea: unknown('conflict'), rent: unknown('unverified', 'disclosure_threshold'), date: unknown('unverified') } }],
};
const chart = {
  version: 'result-chart/1', resultId: id, tableId: 'synthetic-vacancy', request: { kind: 'time_series' }, kind: 'line',
  title: 'CBD 办公楼空置率趋势', xLabel: '季度', xUnit: null, yLabel: '空置率', yUnit: 'ratio',
  points: [8, 12, 10].map((y, i) => ({ label: `2026Q${i + 1}`, x: `2026Q${i + 1}`, xText: `2026Q${i + 1}`, y, yText: String(y),
    xCell: null, yCell: { entityId: `q-${i + 1}`, key: 'vacancy', sourceIds: [] }, state: 'valid' })),
  summary: [], limitations: [], renderedCount: 3, unknownCount: 0, connectNulls: false, zeroBaseline: true,
};
const part = (toolName, output) => ({ type: `tool-${toolName}`, state: 'output-available', toolCallId: toolName, input: {}, output });
const originalTitle = '合成办公楼技术说明-' + 'LongTitle'.repeat(14);
const citation = { documentId: id, title: originalTitle, buildingName: '合成大厦', submarket: 'CBD', sourceSha256: 'a'.repeat(64),
  sourceVersion: 'b'.repeat(64), passages: [{ chunkId: other.id, locator: '正文第 4 段', excerpt: '合成摘录 ' + 'Specification'.repeat(22), modelAllowed: true }] };
const messages = [
  { id: 'prompt', role: 'user', parts: [{ type: 'text', text: '查看 CBD 空置率趋势与示例楼宇单元。' }] },
  { id: 'reply', role: 'assistant', parts: [
    { type: 'text', text: '以下为合成的市场及楼宇样本。' },
    part('query_floor_info', { status: 'ok', table, evidence, exportableRows: ['example-1201'], limitations: [limitation], modelAllowed: true }),
    part('search_knowledge_base', { status: 'ok', citations: [citation], evidence: [], modelAllowed: true }),
    part('query_market_trend', { status: 'ok', chart, evidence: [], modelAllowed: true }),
  ] },
];
const comparison = {
  topics: [{ id: 'height', label: '净高' }],
  buildings: [{ buildingId: id, buildingName: '合成对比楼', clauses: [
    { topic: 'height', status: 'disclosed', summary: '办公净高 2.8 米', sources: [] },
  ] }],
};
const bar = (title, label, unit, pairs) => ({
  ...chart, title, xLabel: '分类', yLabel: label, yUnit: unit, kind: 'bar', request: { kind: 'bar', field: 'count' },
  points: pairs.map(([name, y]) => ({ label: name, x: name, xText: name, y, yText: String(y), xCell: null,
    yCell: { entityId: name, key: 'count', sourceIds: [] }, state: 'valid' })),
  renderedCount: pairs.length,
});
const costCharts = [
  bar('净总成本对比', '净总成本', 'CNY', [['方案甲', 380000], ['方案乙', 420000]]),
  bar('折算净有效租金对比', '折算净有效租金', 'CNY/m2/month', [['方案甲', 250], ['方案乙', 280]]),
];
const expiryCharts = [
  bar('按到期月份查看线索', '到期月份', '条', [['2026-12', 2], ['2027-01', 1]]),
  bar('按片区查看线索', '片区', '条', [['CBD', 2], ['金融街', 1]]),
  bar('按行业查看线索', '行业', '条', [['软件', 2], ['金融', 1]]),
  bar('按面积段查看线索', '面积段', '条', [['<500㎡', 1], ['1,000–3,000㎡', 2]]),
];
const followUp = '请筛选 CBD 未来 6 个月的获权备选空置，面积不少于 1,000 ㎡。请省略租户和逐条线索。';
const ecosystemMessages = [
  { id: 'ecosystem-prompt', role: 'user', parts: [{ type: 'text', text: '查看楼宇筛选、楼书条款和成本试算。' }] },
  { id: 'ecosystem-reply', role: 'assistant', parts: [
    { type: 'text', text: '合成楼宇、楼书和报价样本。' },
    part('search_buildings', { status: 'ok', evidence: [], table, modelAllowed: true }),
    part('compare_brochure_clauses', { status: 'ok', evidence: [], matrix: comparison, modelAllowed: true }),
    part('calculate_lease_economics', { status: 'ok', evidence, chart: costCharts[0], charts: costCharts,
      table, exportableRows: ['example-1201'], modelAllowed: true }),
  ] },
  { id: 'expiry-prompt', role: 'user', parts: [{ type: 'text', text: '查看 CBD 未来 6 个月、至少 1,000 ㎡的到期聚合。' }] },
  { id: 'expiry-reply', role: 'assistant', parts: [
    { type: 'text', text: '以下是获权的合成到期样本。' },
    part('query_lease_expiry_leads', { status: 'ok', evidence, chart: expiryCharts[0], charts: expiryCharts, modelAllowed: false,
      leaseExpirySummary: { total: 3, disclosedAreaSqm: 3100, priorityCount: 2, peakMonth: { label: '2026-12', count: 2 },
        submarkets: [{ label: 'CBD', count: 2 }], industries: [{ label: '软件', count: 2 }],
        followUps: [{ label: '筛选备选空置', question: followUp }] } }),
  ] },
];
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const expiry = Math.floor(Date.now() / 1000) + 3600;
const session = { user: { id, email: 'preview@example.test', aud: 'authenticated', app_metadata: {}, user_metadata: {} },
  expires_at: expiry, expires_in: 3600, token_type: 'bearer', refresh_token: 'synthetic',
  access_token: `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: id, exp: expiry, session_id: id, aud: 'authenticated' })}.fixture` };
const channel = process.env.PERF_BROWSER_CHANNEL;
const browser = await chromium.launch({ headless: true, ...(process.env.PERF_BROWSER_EXECUTABLE
  ? { executablePath: process.env.PERF_BROWSER_EXECUTABLE } : channel && channel !== 'chromium' ? { channel } : {}) });

try {
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    const mobile = width === 390;
    const context = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile,
      serviceWorkers: 'block', locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
    try {
      let otherConversation = { ...other };
      await context.routeWebSocket(/^wss:\/\/example\.supabase\.co/, ws => ws.close());
      await context.addInitScript(({ origin, session }) => {
        if (location.origin !== origin) return;
        localStorage.setItem('colliers_trusted_device_until', String(Date.now() + 86_400_000));
        localStorage.setItem('sb-example-auth-token', JSON.stringify(session));
      }, { origin: base.origin, session });
      await context.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === base.origin) {
          const api = '/api/v2/ai';
          if (url.pathname === `${api}/status`) return route.fulfill({ json: { enabled: true, rollout: 'actor', model: { role: 'chat.agent', available: true, provider: 'deepseek' } } });
          if (url.pathname === `${api}/conversations`) return route.fulfill({ json: { conversations: [conversation, otherConversation, ecosystem] } });
          if (url.pathname === `${api}/conversations/${id}`) return route.fulfill({ json: { conversation, messages, evidence } });
          if (url.pathname === `${api}/conversations/${ecosystem.id}`) {
            return route.fulfill({ json: { conversation: ecosystem, messages: ecosystemMessages, evidence,
              confirmedMessageIds: ['ecosystem-prompt', 'expiry-prompt'] } });
          }
          if (url.pathname === `${api}/conversations/${other.id}`) {
            if (request.method() === 'PATCH') {
              otherConversation = { ...otherConversation, title: request.postDataJSON().title };
              return route.fulfill({ json: { conversation: otherConversation } });
            }
            return route.fulfill({ json: { conversation: otherConversation, messages: [
              { id: 'other', role: 'assistant', parts: [{ type: 'text', text: '这是另一条历史会话。' }] },
            ], evidence: [] } });
          }
          if (url.pathname === '/api/admin/impersonate' && url.search === '?view=binding' && route.request().method() === 'GET') {
            return route.fulfill({ json: { session_id: null, user_id: null, operation_seq: 0 } });
          }
          if (url.pathname === '/api/system-config') return route.fulfill({ json: { config: DEFAULT_SYSTEM_CONFIG, aiPaused: false, budgetExhausted: false } });
          if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { issues: [] } });
          return route.continue();
        }
        if (url.origin !== 'https://example.supabase.co') return route.abort();
        const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
        if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        if (url.pathname === '/rest/v1/user_roles') return route.fulfill({ headers, json: [{ role: 'admin', full_name: 'Preview User', session_id: id, is_offboarded: false }] });
        if (url.pathname === '/auth/v1/user') return route.fulfill({ headers, json: session.user });
        return route.fulfill({ headers, json: [] });
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.setDefaultTimeout(12000);
      await page.goto(new URL('/ai', base).href);
      const composer = page.getByRole('form', { name: '提问' });
      await composer.getByRole('textbox', { name: '输入问题' }).waitFor();
      assert.equal(await composer.getByRole('combobox').count(), 0);
      assert.equal(await page.getByLabel('提问数据分级').count(), 0);
      const historyToggle = page.getByRole('button', { name: '会话历史', exact: true });
      const history = mobile ? page.getByRole('dialog', { name: '会话历史' }) : page.getByRole('complementary');
      if (mobile) await historyToggle.click();
      await history.getByRole('button', { name: other.title, exact: true }).click();
      await page.getByText('这是另一条历史会话。').waitFor();
      if (mobile) { await history.waitFor({ state: 'hidden' }); await historyToggle.click(); }
      const search = history.getByRole('searchbox', { name: '搜索历史会话' });
      await search.click();
      await page.keyboard.type('没有匹配');
      await history.getByText('未找到匹配会话', { exact: true }).waitFor();
      assert.ok(await search.evaluate(input => document.activeElement === input && input.value === '没有匹配'));
      await search.fill('租金');
      const otherRow = history.locator(`[data-conversation-id="${other.id}"]`);
      if (!mobile) await otherRow.hover();
      const rename = otherRow.getByRole('button', { name: /重命名/ });
      const remove = otherRow.getByRole('button', { name: /删除/ });
      for (const control of [search, rename, remove]) assert.ok((await control.boundingBox()).height >= 44);
      if (mobile) assert.ok(await rename.evaluate(button => getComputedStyle(button.parentElement).opacity === '1'));
      await rename.click();
      const editor = history.getByRole('textbox', { name: '会话标题' });
      assert.ok(await editor.evaluate(input => document.activeElement === input && input.selectionEnd === input.value.length));
      await editor.pressSequentially('季度租金回顾');
      assert.ok(await editor.evaluate(input => document.activeElement === input));
      await history.getByRole('button', { name: '保存标题' }).click();
      await history.getByRole('button', { name: '季度租金回顾', exact: true }).waitFor();
      if (!mobile) await page.getByRole('heading', { name: '季度租金回顾' }).waitFor();
      await search.clear();
      await history.getByRole('button', { name: conversation.title, exact: true }).click();
      if (mobile) await history.waitFor({ state: 'hidden' });

      const original = page.getByRole('region', { name: originalTitle, exact: true });
      await original.getByRole('button', { name: '查看原件' }).waitFor();
      await original.getByText(citation.passages[0].locator, { exact: true }).waitFor();
      assert.doesNotMatch(await original.innerText(), /SHA-256|源版本|[a-f0-9]{12}/i);
      assert.ok(await original.evaluate(element => element.scrollWidth <= element.clientWidth &&
        element.getBoundingClientRect().right <= innerWidth));
      const tableRegion = page.getByRole('region', { name: '楼层与单元分布数据表' });
      await tableRegion.getByRole('cell', { name: '—', exact: true }).first().waitFor();
      for (const state of ['来源冲突', '未核验']) await tableRegion.getByRole('cell', { name: state, exact: true }).waitFor();
      const methodology = page.getByRole('region', { name: '统计口径' });
      assert.equal(await methodology.isVisible(), false);
      await page.getByText('口径与数据来源', { exact: true }).click();
      await methodology.getByText(limitation, { exact: true }).waitFor();
      const canvas = page.getByRole('img', { name: '季度与空置率趋势图' }).locator('canvas');
      await canvas.waitFor();
      await page.waitForFunction(() => Array.from(document.querySelectorAll('canvas')).some(canvas => {
        if (!canvas.width || !canvas.height) return false;
        const rgba = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data;
        return rgba?.some((byte, index) => index % 4 === 3 && byte > 0);
      }));
      const figureWidth = await canvas.evaluate(element => element.getBoundingClientRect().width);
      assert.ok(figureWidth > width / (mobile ? 2 : 3) && figureWidth <= width);
      assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight]), [width, height]);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
        document.querySelector('main').scrollWidth <= innerWidth));
      if (mobile) {
        assert.ok(await tableRegion.evaluate(element => {
          element.scrollLeft = 80;
          const moved = element.scrollLeft > 0;
          element.scrollLeft = 0;
          return moved && element.scrollWidth > element.clientWidth;
        }));
        await tableRegion.scrollIntoViewIfNeeded();
      } else {
        await page.getByRole('button', { name: '查看依据', exact: true }).click();
        await page.getByRole('region', { name: '楼层与单元分布依据' }).getByText('2026Q3', { exact: true }).waitFor();
        await page.getByText('条目依据', { exact: true }).click();
        await page.getByText('1. 示例国贸广场', { exact: true }).waitFor();
        assert.equal(await page.getByText(evidence[0].digest, { exact: true }).count(), 0);
        await page.getByRole('button', { name: '导出商业 Excel' }).scrollIntoViewIfNeeded();
      }
      await page.evaluate(() => document.fonts.ready);
      if (out) await page.screenshot({ path: join(out, mobile ? 'mobile-390.png' : 'desktop-1280.png') });
      if (mobile) {
        await historyToggle.click();
        await history.getByRole('button', { name: conversation.title, exact: true }).waitFor();
        if (out) await page.screenshot({ path: join(out, 'mobile-390-drawer.png') });
      }
      if (!mobile) await history.getByRole('button', { name: ecosystem.title, exact: true }).waitFor();
      await history.getByRole('button', { name: ecosystem.title, exact: true }).click();
      if (mobile) await history.waitFor({ state: 'hidden' });

      assert.equal(await composer.getByRole('group', { name: '思考深度' }).count(), 0);
      const question = composer.getByRole('textbox', { name: '输入问题' });
      await composer.getByRole('button', { name: '引用', exact: true }).click();
      const mentions = composer.getByRole('listbox', { name: '快捷引用商圈或楼宇' });
      assert.equal(await composer.getByRole('combobox').count(), 0);
      await mentions.getByRole('option', { name: /金融街/ }).click();
      assert.match(await question.inputValue(), /金融街/);
      await mentions.waitFor({ state: 'hidden' });
      assert.equal(await composer.getByRole('combobox').count(), 0);
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'), composer.getByRole('button', { name: '导入需求', exact: true }).click(),
      ]);
      await chooser.setFiles({ name: '合成选址需求.txt', mimeType: 'text/plain',
        buffer: Buffer.from('目标区域：CBD\n需求面积：2000平米\n【内部备注】客户底价勿外传') });
      await page.waitForFunction(() => document.querySelector('textarea[aria-label="输入问题"]').value.includes('2,000 ㎡'));
      assert.doesNotMatch(await question.inputValue(), /客户底价/);

      const resultTabs = page.getByRole('tablist', { name: '本轮数据视图' });
      assert.equal(await resultTabs.isVisible(), false);
      await page.getByRole('button', { name: /支撑数据\s*3/ }).click();
      assert.equal(await resultTabs.getByRole('tab').count(), 3);
      const matrixTab = resultTabs.getByRole('tab', { name: /楼书条款对比/ });
      assert.equal(await matrixTab.getAttribute('aria-selected'), 'true');
      const matrix = page.getByRole('table', { name: '楼书条款对比', exact: true });
      await matrix.getByText('办公净高 2.8 米', { exact: true }).waitFor();
      const searchBuildings = resultTabs.getByRole('tab', { name: /楼宇筛选/ });
      await searchBuildings.click();
      await page.getByRole('table', { name: '楼宇筛选', exact: true }).waitFor();
      assert.equal(await searchBuildings.getAttribute('aria-selected'), 'true');
      const economics = resultTabs.getByRole('tab', { name: /全租期成本/ });
      await economics.click();
      const costTabs = page.getByRole('tabpanel').getByRole('tablist', { name: '切换图表指标' });
      const effectiveRent = costTabs.getByRole('tab', { name: '折算净有效租金', exact: true });
      await effectiveRent.click();
      await page.getByRole('img', { name: '折算净有效租金对比柱状图' }).locator('canvas').waitFor();
      assert.equal(await effectiveRent.getAttribute('aria-selected'), 'true');

      const expiryResult = page.getByRole('region', { name: '租约到期线索', exact: true });
      const aggregate = expiryResult.getByRole('region', { name: '租约到期聚合' });
      await aggregate.getByText('3,100 ㎡', { exact: true }).waitFor();
      assert.equal(await resultTabs.count(), 1);
      assert.equal(await expiryResult.getByRole('button', { name: /导出(?:商业)? Excel|客户版 Excel|下载图片/ }).count(), 0);
      const expiryTabs = expiryResult.getByRole('tablist', { name: '切换图表指标' });
      assert.equal(await expiryTabs.getByRole('tab').count(), 4);
      for (const dimension of ['到期月份', '片区', '行业', '面积段']) {
        const tab = expiryTabs.getByRole('tab', { name: dimension, exact: true });
        await tab.click();
        assert.equal(await tab.getAttribute('aria-selected'), 'true');
        await expiryResult.getByRole('img', { name: `按${dimension}查看线索柱状图` }).locator('canvas').waitFor();
      }
      const originalDraft = await question.inputValue();
      assert.match(originalDraft, /2,000 ㎡/);
      await aggregate.getByRole('button', { name: '筛选备选空置' }).click();
      assert.equal(await question.inputValue(), `${originalDraft}\n\n${followUp}`);
      await page.getByText('已保留原草稿，并在末尾追加追问。', { exact: true }).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
        document.querySelector('main').scrollWidth <= innerWidth));
      if (out) await page.screenshot({ path: join(out, mobile ? 'p3-mobile-390.png' : 'p3-desktop-1280.png') });
      assert.deepEqual(errors, []);
      console.log(`Colliers AI V2 ${width}×${height} passed`);
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
