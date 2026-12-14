import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseServerTiming } from './server-timing.mjs';

const baseline = process.argv.includes('--baseline');
const scoped = !baseline && !process.argv.includes('--uncached-catalog') && !process.argv.includes('--legacy-versioned-catalog');
const versioned = !scoped && !baseline && !process.argv.includes('--uncached-catalog');
const require = createRequire(import.meta.url);
const admin = '22222222-2222-4222-8222-222222222222';
const viewer = '33333333-3333-4333-8333-333333333333';
const peer = '44444444-4444-4444-8444-444444444444';
const expires_at = Math.floor(Date.now() / 1000) + 3600;
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const browserToken = id => `${encode({ alg: 'HS256' })}.${encode({ sub: id, exp: expires_at, aud: 'authenticated', session_id: id })}.fixture`;
const project = '11111111-1111-4111-8111-111111111111';
const text = '隔离客户需要北京望京写字楼，交通便利';
const buildings = [{ id: project, name: '隔离望京中心', grade: 'A', district: '朝阳区', submarket: '望京' },
  { id: '11111111-1111-4111-8111-111111111112', name: '隔离海淀大厦', grade: 'B', district: '海淀区', submarket: '中关村' }];
for (let i = 0; i < 620; i++) buildings.push({
  id: `11111111-1111-4111-8112-${String(i + 1).padStart(12, '0')}`,
  name: `隔离海淀项目 ${i + 1}`, grade: 'B', district: '海淀区', submarket: '中关村',
});
const metric = { building_id: project, record_year: 2026, record_quarter: 3, asking_rent: 180, net_effective_rent: 155, vacancy_rate: 0.08 };
const brochure = { building_id: project, address: '隔离示例地址', metro_access: '距地铁300米', standard_floor_area: 2000 };
const metricRows = buildings.map(({ id }, index) => ({
  ...metric, id: index + 1, building_id: id, is_locked: true, is_draft: false,
  total_area: 20_000, vacant_area: 1_600,
  updated_at: '2026-10-01T00:00:00Z', locked_at: '2026-10-01T00:00:00Z',
}));
const brochureRows = buildings.slice(0, 370).map(({ id }) => ({ ...brochure, id, building_id: id }));
const parsed = {
  city: '北京', locations: [{ raw: '望京', kind: 'submarket', normalizedDistrict: null, normalizedSubmarket: '望京' }],
  area: { minSqm: null, maxSqm: null }, rent: { minDailyRmbSqm: null, maxDailyRmbSqm: null, basis: 'unspecified' },
  moveInMonth: null, grades: [], metro: { preferred: true, maxDistanceMeters: null },
  greenCertifications: [], otherPreferences: [], unresolved: [],
};
const modelResult = { status: 'completed', model: 'fixture-model', usage: { input_tokens: 400, output_tokens: 160 },
  output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(parsed) }] }] };
const probes = [];
let probe;
let options = {};
let closedModel = 0;
const streams = new Map();
const revision = 'f'.repeat(64);
const fixture = createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://127.0.0.1');
  const send = (status, payload) => {
    if (res.destroyed) return;
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
  };
  async function body() {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    return JSON.parse(Buffer.concat(chunks).toString());
  }
  if (pathname === '/auth/v1/user') {
    const id = [admin, viewer, peer].find(id => req.headers.authorization === `Bearer ${browserToken(id)}`) ??
      ({ 'Bearer synthetic-admin': admin, 'Bearer synthetic-admin-refresh': admin,
        'Bearer synthetic-peer': peer, 'Bearer synthetic-viewer': viewer })[req.headers.authorization];
    return id ? send(200, { id, email: 'fixture@example.test', aud: 'authenticated' }) : send(401, {});
  }
  if (pathname === '/rest/v1/user_roles') {
    const user = [admin, peer, viewer].find(id => searchParams.get('user_id') === `eq.${id}`);
    return send(200, user ? [{ user_id: user, role: user === viewer ? 'viewer' : 'admin', email: 'fixture@example.test' }] : []);
  }
  const current = probe;
  const runOptions = options;
  if (scoped && pathname.startsWith('/rest/v1/rpc/')) {
    const name = pathname.split('/').at(-1), input = await body();
    if (name === 'ai_query_authority') {
      const { p_actor, p_effective, p_session } = input;
      if (p_actor !== p_effective || p_actor !== p_session || ![admin, peer].includes(p_actor)) return send(200, { allowed: false });
      return send(200, { allowed: true, access_policy: 'admin-only/1', actor_id: p_actor, effective_user_id: p_effective,
        session_id: p_session, policy_version: 'fixture', permission_revision: revision,
        capabilities: ['query:catalog', 'query:brochure', 'query:quarter'], fields: ['netEffectiveRent', 'totalArea', 'vacantArea'],
        all_submarkets: true, submarkets: [], all_buildings: true, building_ids: [] });
    }
    if (name === 'ai_control_runtime') return send(200, { allowed: true, version: null, revision: admin,
      paused: runOptions.paused === true, disabledProviders: [], disabledModels: [], config: null, models: null });
    if (name === 'ai_query_model_budget' || name === 'ai_model_budget') {
      assert.equal(streams.get(input.p_request_id)?.state, 'running');
      if (name === 'ai_model_budget') current.budget.push(input.p_action);
      return send(200, { allowed: !runOptions.rejectBudget });
    }
    if (['ai_query_audit_receive_operational', 'ai_query_audit_append_operational', 'ai_query_audit_append_operational_v2'].includes(name)) {
      const event = { request_id: input.p_request_id, event_id: input.p_event_id, kind: input.p_kind ?? 'received',
        payload_digest: input.p_payload_digest, cipher: input.p_cipher };
      const stream = streams.get(event.request_id) ?? { actor: input.p_actor, events: [], state: 'received' };
      event.sequence = stream.events.length + 1;
      stream.events.push(event);
      if (['running', 'succeeded', 'failed', 'denied', 'cancelled'].includes(event.kind)) stream.state = event.kind;
      streams.set(event.request_id, stream);
      if (event.kind === 'succeeded') current.audits.push({ user_id: stream.actor });
      return send(200, { event_id: event.event_id, sequence: event.sequence, event_hash: revision, replayed: false });
    }
    if (name === 'ai_query_result_read') {
      const stream = streams.get(input.p_request_id);
      if (!stream || input.p_actor !== stream.actor) return send(200, { allowed: false });
      return send(200, { allowed: true, state: stream.state, permission_revision: revision,
        head_sequence: stream.events.length, head_hash: revision, events: stream.events });
    }
    return send(404, { message: `Unexpected fixture RPC: ${name}` });
  }
  if (scoped && ['/rest/v1/buildings', '/rest/v1/building_metrics', '/rest/v1/building_brochure_data'].includes(pathname)) {
    const offset = Number(searchParams.get('offset') ?? 0);
    const limit = Number(searchParams.get('limit') ?? 1000);
    const select = searchParams.get('select');
    const filter = (field, rows) => {
      const ids = searchParams.get(field)?.slice(4, -1).split(',');
      return ids ? rows.filter(row => ids.includes(row[field])) : rows;
    };
    let rows;
    if (pathname.endsWith('/buildings')) {
      current.buildings.push({ offset, select });
      if (runOptions.failBuildings) return send(500, { message: 'fixture catalog unavailable' });
      rows = filter('id', runOptions.rename ? [{ ...buildings[0], name: runOptions.rename }, ...buildings.slice(1)] : buildings);
    } else if (pathname.endsWith('/building_metrics')) {
      assert.equal(searchParams.get('is_locked'), 'eq.true');
      assert.equal(searchParams.get('is_draft'), 'not.is.true');
      const period = select === 'record_year,record_quarter';
      current.metrics.push(period ? 'period' : 'evidence');
      rows = filter('building_id', metricRows).map(row => ({ ...row, record_quarter: runOptions.quarter ?? row.record_quarter }));
      if (!period) {
        rows = rows.filter(row => searchParams.get('record_quarter') === `eq.${row.record_quarter}`);
        current.evidenceReady++;
      }
    } else {
      current.brochure++;
      rows = filter('building_id', brochureRows);
      current.evidenceReady++;
    }
    const result = rows.slice(offset, offset + Math.min(limit, runOptions.cap ?? 1000));
    res.setHeader('Content-Range', result.length ? `${offset}-${offset + result.length - 1}/${rows.length}` : `*/${rows.length}`);
    const columns = select.split(',');
    return send(200, result.map(row => Object.fromEntries(columns.map(column => [column, row[column]]))));
  }
  if (scoped && pathname === '/chat/completions') {
    const input = await body();
    assert.equal(input.response_format?.type, 'json_object');
    current.models.push({ model: input.model, vocabularyOk: input.messages[0]?.content.includes('["望京","中关村"]'),
      requirementMatched: input.messages.at(-1)?.content === (runOptions.text ?? text), evidenceReady: current.evidenceReady });
    res.once('close', () => { if (!res.writableFinished) closedModel++; });
    if (runOptions.rejectModels) return send(403, { error: { message: runOptions.text ?? text } });
    await delay(runOptions.modelMs ?? 560);
    const output = runOptions.parseBudget ? { ...parsed, rent: { minDailyRmbSqm: 5, maxDailyRmbSqm: null, basis: 'net_effective' } } : parsed;
    return send(200, { id: 'synthetic', model: input.model, usage: { prompt_tokens: 400, completion_tokens: 160 },
      choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(output) } }] });
  }
  if (pathname === '/rest/v1/rpc/intelligence_recommendation_catalog') {
    const input = await body();
    assert.deepEqual(Object.keys(input), ['p_known_version']);
    const known = input.p_known_version;
    current.catalogs.push(known);
    if (runOptions.missingCatalog) return send(404, { code: 'PGRST202', message: 'fixture migration not applied' });
    if (runOptions.failBuildings) return send(500, { message: 'fixture catalog unavailable' });
    if (runOptions.invalidCatalog) return send(200, { version: '0'.repeat(64), rows: null });
    const rows = runOptions.rename ? [{ ...buildings[0], name: runOptions.rename }, ...buildings.slice(1)] : buildings;
    const version = createHash('sha256').update(JSON.stringify(rows)).digest('hex');
    const response = { version, rows: known === version ? null : rows };
    current.catalogBytes += Buffer.byteLength(JSON.stringify(response));
    return send(200, response);
  }
  if (pathname === '/rest/v1/buildings') {
    const offset = Number(searchParams.get('offset') ?? 0);
    const select = searchParams.get('select');
    current.buildings.push({ offset, select });
    if (runOptions.failBuildings) return send(500, { message: 'fixture catalog unavailable' });
    const rows = buildings.slice(offset, offset + (runOptions.cap ?? 1000));
    if (req.headers.prefer?.includes('count=exact')) res.setHeader('Content-Range', `${offset}-${offset + rows.length - 1}/${buildings.length}`);
    const payload = select === 'district,submarket,grade' ? rows.map(({ district, submarket, grade }) => ({ district, submarket, grade })) : rows;
    current.catalogBytes += Buffer.byteLength(JSON.stringify(payload));
    return send(200, payload);
  }
  if (pathname === '/rest/v1/building_metrics') {
    const period = searchParams.get('select') === 'record_year,record_quarter';
    current.metrics.push(period ? 'period' : 'evidence');
    if (period) return send(200, [{ record_year: metric.record_year, record_quarter: runOptions.quarter ?? metric.record_quarter }]);
    await delay(430);
    current.evidenceReady++;
    return send(200, runOptions.quarter ? metricRows.map(row => ({ ...row, record_quarter: runOptions.quarter })) : metricRows);
  }
  if (pathname === '/rest/v1/building_brochure_data') {
    current.brochure++;
    await delay(370);
    current.evidenceReady++;
    return send(200, brochureRows);
  }
  if (pathname === '/responses') {
    const input = await body();
    current.models.push({ model: input.model, vocabularyOk: input.input.includes('Allowed submarkets: ["望京","中关村"]'),
      requirementMatched: input.input.endsWith(runOptions.text ?? text), evidenceReady: current.evidenceReady });
    res.once('close', () => { if (!res.writableFinished) closedModel++; });
    if (runOptions.rejectModels) return send(403, { error: { message: runOptions.text ?? text } });
    if (runOptions.tryFallback && current.models.length === 1) return send(502, { error: { message: 'fixture transient' } });
    await delay(runOptions.modelMs ?? 560);
    if (runOptions.parseBudget) {
      return send(200, { ...modelResult, output: [{ type: 'message', content: [{ type: 'output_text',
        text: JSON.stringify({ ...parsed, rent: { minDailyRmbSqm: 5, maxDailyRmbSqm: null, basis: 'net_effective' } }),
      }] }] });
    }
    return send(200, modelResult);
  }
  if (pathname === '/rest/v1/audit_logs' && req.method === 'POST') {
    const row = await body();
    current.audits.push(row);
    return send(201, {});
  }
  return send(404, {});
});
async function waitForManagedAudit(observation) {
  for(let i=0;i<100&&observation.audits.length===0;i++)await delay(10);
  assert.equal(observation.audits.length,1,'managed ordinary audit must finish within the isolated request lifecycle');
}
function reset(next = {}) {
  options = next;
  probe = { buildings: [], catalogs: [], catalogBytes: 0, metrics: [], brochure: 0, evidenceReady: 0, models: [], audits: [], budget: [] };
  return probe;
}
async function portFor(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}
function close(server) { return new Promise(resolve => server.close(resolve)); }

async function verifyBrowser(origin, path) {
  const { chromium } = require(process.env.PERF_PLAYWRIGHT_MODULE || 'playwright-core');
  const browser = await chromium.launch({ ...(process.env.PERF_BROWSER_CHANNEL === 'chromium' ? {} : { channel: 'chrome' }), headless: true });
  const observations = [];
  try {
    for (const [width, id] of [[1280, admin], [390, admin], ...baseline ? [] : [[390, viewer]]]) {
      const role = id === admin ? 'admin' : 'viewer';
      const user = { id, email: 'fixture@example.test', app_metadata: {}, user_metadata: {} };
      const session = { user, expires_at, expires_in: 3600, token_type: 'bearer', refresh_token: 'synthetic', access_token: browserToken(id) };
      const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width === 390, serviceWorkers: 'block' });
      const first = reset();
      try {
        await context.routeWebSocket(/.*/, socket => socket.close());
        await context.route('**/*', async route => {
          const request = route.request();
          const url = new URL(request.url());
          if (url.origin === origin) return url.pathname !== path && (!scoped || url.pathname !== '/api/intelligence/proposal-candidates') && url.pathname.startsWith('/api/') ? route.fulfill({ status: 204 }) : route.continue();
          if (url.origin !== 'https://example.supabase.co') return route.abort();
          const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': '*' };
          if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
          if (url.pathname === '/auth/v1/user') return route.fulfill({ headers, json: user });
          if (url.pathname === '/rest/v1/user_roles') return route.fulfill({ headers, json: [{ user_id: id, role, session_id: id }] });
          if (url.pathname === '/rest/v1/buildings') return route.fulfill({ headers, json: buildings });
          if (url.pathname === '/rest/v1/building_metrics') return route.fulfill({ headers, json: [metric] });
          if (url.pathname === '/rest/v1/building_brochure_data') return route.fulfill({ headers, json: [brochure] });
          return route.fulfill({ headers, json: [] });
        });
        await context.addInitScript(({ origin, session }) => {
          if (location.origin !== origin) return;
          localStorage.setItem('colliers_trusted_device_until', String(Date.now() + 86_400_000));
          localStorage.setItem('sb-example-auth-token', JSON.stringify(session));
        }, { origin, session });
        const page = await context.newPage();
        page.setDefaultTimeout(8500);
        // Current builds retire only the standalone selector. Keep historical builds comparable.
        if (scoped) {
          await page.goto(origin + '/intelligence?proposal=legacy', { waitUntil: 'domcontentloaded' });
          await page.waitForURL(origin + '/ai');
          assert.equal(await page.getByRole('button', { name: '开始推荐' }).count(), 0);
          assert.equal(first.models.length + first.buildings.length + first.catalogs.length, 0);
          observations.push({ width, role, redirected: true, protectedReads: 0 });
          continue;
        }
        await page.goto(origin + '/intelligence', { waitUntil: 'domcontentloaded' });
        const input = page.locator('textarea');
        const leaseExpiry = page.getByRole('link', { name: '预计到期线索（管理员试点）' });
        if (id === viewer) {
          await page.getByRole('heading', { name: scoped ? '选址顾问暂未开放' : '业务智能正在内部验证' }).waitFor();
          assert.equal(await leaseExpiry.count(), 0, 'viewers never see the F6 pilot entry');
          assert.equal(await input.count() + first.models.length + first.buildings.length + first.catalogs.length, 0);
          observations.push({ width, role, protectedReads: 0 });
          continue;
        }
        await input.waitFor();
        if (baseline && process.env.PERF_EXPECT_F6_ENTRY === '1') {
          await leaseExpiry.waitFor();
          assert.equal(await leaseExpiry.getAttribute('href'), '/intelligence/lease-expiry');
        } else if (!baseline) {
          assert.equal(await leaseExpiry.count(), 0, 'expiry has moved out of business intelligence');
          assert.equal(await page.locator('a[href="/lease-submission/expiry"]').count(), 0, 'the new leasing entry is not duplicated in AI');
        }
        await input.fill(text);
        assert.equal(first.models.length + first.buildings.length + first.catalogs.length, 0, 'editing alone never starts the recommendation');
        await page.getByRole('button', { name: '开始推荐' }).click();
        const cancel = page.getByRole('button', { name: '取消推荐' });
        if (baseline) assert.equal(await cancel.count(), 0);
        else {
          await cancel.waitFor();
          if (width === 390) assert.ok((await cancel.boundingBox()).height >= 44);
        }
        const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: buildings[0].name }) });
        await card.waitFor();
        await card.getByText(scoped ? /空置率 8\.0%/ : '8.0%', { exact: !scoped }).waitFor();
        await waitForManagedAudit(first);
        await card.getByRole('button', { name: '展开分析' }).click();
        await card.getByText('评分构成').waitFor();
        const preselected = card.getByRole('button', { name: 'AI 预选' });
        await preselected.click();
        await card.getByRole('button', { name: '加入方案' }).click();
        await card.getByRole('button', { name: '已确认' }).waitFor();
        if (process.env.PERF_INTELLIGENCE_SCREENSHOT_DIR) await page.screenshot({
          path: join(process.env.PERF_INTELLIGENCE_SCREENSHOT_DIR, `intelligence-result-${baseline ? 'before' : 'after'}-${width}.png`),
        });
        if (!baseline) {
          const updated = `${text}，客户补充意见`;
          const slow = reset({ modelMs: 5000, text: updated });
          await input.fill(updated);
          await page.getByRole('button', { name: '重新推荐' }).click();
          await page.getByText('正在生成新推荐，下方仍是上一轮结果。').waitFor();
          for (let i = 0; i < 80 && !slow.models.length; i++) await delay(25);
          assert.equal(slow.models.length, 1);
          const before = closedModel;
          await cancel.click();
          await page.getByText('已取消推荐，需求文字已保留。').waitFor();
          for (let i = 0; i < 80 && closedModel === before; i++) await delay(25);
          assert.ok(closedModel > before);
          assert.equal(slow.audits.length, 0);
          assert.equal(await input.inputValue(), updated);
          await card.getByRole('button', { name: '已确认' }).waitFor();
          const failed = reset({ rejectModels: true, text: updated });
          await page.getByRole('button', { name: '重新推荐' }).click();
          await page.getByRole('alert').filter({ hasText: scoped ? '操作暂不可用' : 'DeepSeek 请求失败' }).waitFor();
          assert.equal(failed.audits.length, 0);
          await card.getByRole('button', { name: '已确认' }).waitFor();
          if (scoped) {
            const generate = page.getByRole('button', { name: '生成方案（1个）' });
            assert.equal(await generate.isEnabled(), false, 'a failed rerun must not make old candidates eligible for a changed requirement');
            await input.fill(text);
          }
        }
        await page.evaluate(() => {
          window.__fixtureProposalWrites = 0;
          window.addEventListener('intelligence-proposal-draft-changed', () => window.__fixtureProposalWrites++);
        });
        await page.getByRole('button', { name: '生成方案（1个）' }).click();
        await page.waitForURL(origin + '/intelligence/proposal');
        // The synthetic login uses the same UUID for real user, effective user and session.
        const scope = JSON.stringify([id, id, role, id]);
        const { record, legacy } = await page.evaluate(({ baseline, scoped, scope }) => {
          const prefix = 'colliers:intelligence-proposal-draft:';
          const key = baseline ? 'v1' : scoped ? 'v3:' + encodeURIComponent(scope) : 'v2';
          return { record: JSON.parse(sessionStorage.getItem(prefix + key)), legacy: sessionStorage.getItem(prefix + 'v2') };
        }, { baseline, scoped, scope });
        if (scoped) {
          assert.equal(record?.scope, scope, 'the draft must belong to this account, role and login');
          assert.equal(legacy, null, 'the old single-slot draft must be cleared');
        }
        const draft = baseline ? record : record.draft;
        if (scoped) assert.match(draft.proposalReference, /^[a-f0-9-]{36}$/);
        assert.deepEqual(draft.items.map(row => row.buildingId), [project]);
        assert.equal(draft.requirement.parsed.locations[0].normalizedSubmarket, '望京');
        await page.getByRole('heading', { name: buildings[0].name }).waitFor();
        assert.equal(await page.evaluate(() => window.__fixtureProposalWrites), baseline ? 2 : 1);
        observations.push({ width, role, cancelAvailable: !baseline, priorSelectionKept: true, proposalSelection: draft.items.length });
      } finally { await context.close(); }
    }
    return { browser: browser.version(), observations };
  } finally { await browser.close(); }
}
let child;
try {
  const fixturePort = await portFor(fixture);
  const reserve = createServer();
  const port = await portFor(reserve);
  await close(reserve);
  const upstream = `http://127.0.0.1:${fixturePort}`;
  const origin = `http://127.0.0.1:${port}`;
  const env = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: upstream, SUPABASE_SECRET_KEY: 'synthetic',
    DEEPSEEK_API_BASE_URL: upstream, DEEPSEEK_API_KEY: 'synthetic', DEEPSEEK_MODEL: 'fixture-primary',
    DEEPSEEK_FALLBACK_MODEL: 'fixture-fallback', PERF_ISOLATED_SERVER_TIMING: 'local' };
  delete env.VERCEL;
  delete env.VERCEL_ENV;
  const fixtureImport = scoped ? ['--import', 'data:text/javascript,' + encodeURIComponent(`
    const fetchOriginal = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      const address = new URL(input instanceof Request ? input.url : String(input));
      if (address.origin === 'https://api.deepseek.com') return fetchOriginal(${JSON.stringify(upstream)} + address.pathname, init);
      if (address.hostname !== '127.0.0.1') throw new Error('Isolated fixture rejected outbound fetch');
      return fetchOriginal(input, init);
    };`)] : [];
  if (scoped) Object.assign(env, { DEEPSEEK_API_BASE_URL: 'https://api.deepseek.com', DEEPSEEK_MODEL: 'deepseek-v4-flash',
    AI_QUERY_HTTP_ENABLED: 'true', AI_QUERY_AUDIT_KEY_ID: 'fixture',
    AI_QUERY_AUDIT_ENCRYPTION_KEY: '1'.repeat(64), AI_QUERY_AUDIT_DIGEST_KEY: '2'.repeat(64) });
  child = spawn(process.execPath, [...fixtureImport, require.resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(port)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { logs = (logs + data).slice(-3000); });
  const path = '/api/intelligence/recommend';
  const parsePath = '/api/intelligence/parse-requirement';
  const submit = (route = path, token = 'synthetic-admin', requirement = text, signal = AbortSignal.timeout(7000), extra = {}) => fetch(origin + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${scoped ? browserToken(token === 'synthetic-viewer' ? viewer : token === 'synthetic-peer' ? peer : admin) : token}` } : {}), ...extra },
    body: JSON.stringify({ requirement }), signal,
  });
  reset();
  let denied;
  for (let i = 0; i < 40 && child.exitCode === null; i++) {
    denied = await submit(path, '').catch(() => null);
    if (denied) break;
    await delay(150);
  }
  assert.equal(denied?.status, 401, logs);
  assert.equal((await submit(path, 'synthetic-viewer')).status, 403, 'preview off must deny viewers');
  assert.equal((await submit(path, 'synthetic-admin', text, undefined, { 'x-colliers-impersonate-user': viewer })).status, 403);
  assert.equal((await submit(path, 'synthetic-admin', 'x')).status, 400);
  assert.equal(probe.buildings.length + probe.catalogs.length + probe.models.length + probe.audits.length, 0);
  for (let round = 0; round < 5; round++) {
    const measured = reset();
    const before = performance.now();
    const response = await submit();
    assert.equal(response.status, 200, response.ok ? undefined : `${logs}\n${await response.clone().text()}`);
    assert.match(response.headers.get('cache-control'), /no-store/);
    const result = await response.json();
    const responseMs=performance.now()-before;
    const stages = parseServerTiming(path, response.headers.get('server-timing'));
    assert.ok(stages && stages.model > 0 && stages.candidates > 0 && (scoped || stages.audit >= 0));
    assert.equal(result.meta.latestMetricPeriod, '2026 Q3');
    assert.equal(result.meta.universeCount, buildings.length);
    assert.equal(result.plan.candidateCount, 1);
    assert.deepEqual(result.plan.recommendations.map(row => [row.id, row.metricPeriod, row.brochure?.address ?? null]),
      [[project, '2026 Q3', scoped ? null : brochure.address]]);
    if (scoped) assert.equal(result.plan.recommendations[0].metrics.vacancyRate, 0.08);
    assert.equal(measured.buildings.length, scoped || baseline ? 2 : versioned ? 0 : 1);
    assert.equal(measured.catalogs.length, versioned ? 1 : 0);
    if (versioned) {
      if (round === 0) assert.equal(measured.catalogs[0], null);
      else {
        assert.match(measured.catalogs[0], /^[a-f0-9]{64}$/);
        assert.ok(measured.catalogBytes < probes[0].catalogBytes / 100);
      }
    }
    if (scoped) {
      assert.ok(measured.metrics.includes('period') && measured.metrics.filter(kind => kind === 'evidence').length >= 2);
      assert.equal(measured.brochure, 0, 'fields outside the query authority must not be read');
    }
    else assert.deepEqual(measured.metrics.sort(), baseline ? ['evidence', 'period'] : ['evidence']);
    assert.equal(measured.models.length, 1);
    assert.equal(measured.models[0].vocabularyOk, true);
    assert.equal(measured.models[0].requirementMatched, true);
    if (scoped) {
      assert.ok(measured.models[0].evidenceReady > 0);
      assert.deepEqual(measured.budget, ['reserve', 'settle']);
    } else assert.equal(measured.models[0].evidenceReady, baseline ? 2 : 0);
    await waitForManagedAudit(measured);
    assert.equal(measured.audits.length, 1);
    assert.equal(measured.audits[0].user_id, admin);
    if (!scoped) assert.equal(measured.audits[0].action_type, 'AI_RECOMMENDATION');
    assert.ok(!JSON.stringify(measured.audits).includes(text));
    const buildingReads = measured.buildings.length + measured.catalogs.length;
    probes.push({ totalMs: Math.round(responseMs), stages, buildingReads, catalogBytes: measured.catalogBytes,
      totalSourceReads: buildingReads + measured.metrics.length + measured.brochure, modelStartedBeforeEvidence: measured.models[0].evidenceReady === 0 });
  }
  if (versioned) {
    const previous = reset({ rename: '隔离望京中心新版', quarter: 4, modelMs: 10 });
    const response = await submit();
    assert.equal(response.status, 200, logs);
    const result = await response.json();
    assert.match(previous.catalogs[0], /^[a-f0-9]{64}$/);
    assert.equal(result.plan.recommendations[0].name, options.rename);
    await waitForManagedAudit(previous);
    assert.equal(result.meta.latestMetricPeriod, '2026 Q4');
    const latest = reset({ rename: '隔离望京中心新版', quarter: 3, modelMs: 10 });
    const newer = await submit();
    assert.equal(newer.status, 200, logs);
    assert.equal((await newer.json()).meta.latestMetricPeriod, '2026 Q3', 'the catalog hit must never cache evidence or periods');
    await waitForManagedAudit(latest);
    assert.notEqual(latest.catalogs[0], previous.catalogs[0]);
    assert.ok(latest.catalogBytes < 120);
    for (const token of ['synthetic-peer', 'synthetic-admin-refresh']) {
      const isolated = reset({ modelMs: 10 });
      const response = await submit(path, token, text);
      assert.equal(response.status, 200, logs);
      assert.deepEqual(isolated.catalogs, [null], 'separate accounts and credentials must start cold');
      assert.equal(isolated.models.length, 1);
      await waitForManagedAudit(isolated);
      assert.equal(isolated.audits[0].user_id, token === 'synthetic-peer' ? peer : admin);
    }
    const simulated = reset();
    const attempted = await submit(path, 'synthetic-admin', text, undefined, { 'x-colliers-impersonate-user': peer });
    assert.equal(attempted.status, 403, 'even simulation as another admin cannot invoke AI');
    assert.equal(simulated.catalogs.length + simulated.buildings.length + simulated.models.length + simulated.audits.length, 0);
    const invalid = reset({ invalidCatalog: true });
    assert.equal((await submit()).status, 500);
    assert.equal(invalid.models.length + invalid.audits.length, 0);
  }
  const failure = reset({ failBuildings: true });
  assert.equal((await submit()).status, scoped ? 503 : 500);
  assert.equal(failure.models.length + failure.audits.length, 0, 'catalog failure must not send the private text to the model');
  if (scoped) {
    const capped = reset({ cap: 400, modelMs: 10 });
    const response = await submit();
    assert.equal(response.status, 200, logs);
    const { plan } = await response.json();
    assert.deepEqual(capped.buildings.map(row => row.offset), [0, 400]);
    const readProposal = (actorId = admin) => fetch(origin + '/api/intelligence/proposal-candidates', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${browserToken(actorId)}` },
      body: JSON.stringify({ reference: plan.effectiveResult.proposalReference, buildingIds: [project] }),
    });
    reset({ quarter: 4 });
    const proposal = await readProposal();
    // Disappearance of the original period is a conflict, never a fallback to the new quarter.
    assert.equal(proposal.status, 409, logs);
    reset();
    const restored = await readProposal();
    assert.equal(restored.status, 200, logs);
    assert.deepEqual((await restored.json()).period, { year: 2026, quarter: 3 });
    assert.equal((await readProposal(peer)).status, 403);
    const paused = reset({ paused: true });
    assert.equal((await submit()).status, 503);
    assert.equal(paused.models.length, 0);
    const deniedBudget = reset({ rejectBudget: true });
    assert.equal((await submit()).status, 503);
    assert.equal(deniedBudget.models.length, 0);
  }
  if (!baseline && !scoped) {
    const capped = reset({ cap: 400, missingCatalog: true, tryFallback: true, text: `${text}；只用于隔离回归` });
    const capResponse = await submit(path, 'synthetic-admin', options.text);
    assert.equal(capResponse.status, 200, logs);
    assert.equal((await capResponse.json()).meta.universeCount, buildings.length);
    assert.deepEqual(capped.buildings.map(row => row.offset), [0, 400]);
    assert.deepEqual(capped.models.map(row => [row.model, row.requirementMatched]), [['fixture-primary', true], ['fixture-fallback', true]]);
    await waitForManagedAudit(capped);
    assert.equal(capped.audits.length, 1);
    const rejected = reset({ rejectModels: true, text: `${text}；不应回显` });
    const rejectedResponse = await submit(path, 'synthetic-admin', options.text);
    assert.equal(rejectedResponse.status, 503);
    assert.ok(!(await rejectedResponse.text()).includes(options.text));
    assert.equal(rejected.models.length, 1);
    assert.equal(rejected.audits.length, 0);
    const cancel = reset({ modelMs: 5000 });
    const controller = new AbortController();
    const canceled = submit(path, 'synthetic-admin', text, controller.signal);
    const outcome = assert.rejects(canceled, { name: 'AbortError' });
    for (let i = 0; i < 80 && !cancel.models.length; i++) await delay(25);
    assert.equal(cancel.models.length, 1, logs);
    controller.abort();
    await outcome;
    for (let i = 0; i < 80 && !closedModel; i++) await delay(25);
    assert.ok(closedModel > 0, 'client cancellation reaches the active model request');
    assert.equal(cancel.audits.length, 0);
  }
  const parse = reset({ modelMs: 10, quarter: 4, parseBudget: true });
  const parseResponse = await submit(parsePath);
  assert.equal(parseResponse.status, 200, logs);
  const parseResult = await parseResponse.json();
  assert.deepEqual(parseResult.parsed.locations, parsed.locations);
  if (scoped) assert.ok(parse.metrics.length > 0 && parse.metrics.every(item => item === 'period'));
  else assert.deepEqual(parse.metrics, ['period']);
  if (versioned) {
    assert.match(parse.catalogs[0], /^[a-f0-9]{64}$/);
    assert.ok(parse.catalogBytes < 120);
    assert.equal(parseResult.capabilities.find(row => row.key === 'rent')?.dataBasis, 'building_metrics.net_effective_rent · 2026 Q4');
  }
  await waitForManagedAudit(parse);
  if (!scoped) assert.equal(parse.audits[0].action_type, 'AI_REQUIREMENT_PARSE');
  const sorted = probes.map(row => row.totalMs).sort((a, b) => a - b);
  const browser = process.argv.includes('--http-only') ? null : await verifyBrowser(origin, path);
  console.log(JSON.stringify({ status: 'pass', baseline, versioned, scoped, scenario: 'isolated production Next route, held evidence and synthetic model',
    fixtureRows: { buildings: buildings.length, metrics: metricRows.length, brochures: brochureRows.length },
    medianMs: sorted[Math.floor(sorted.length / 2)], probes, browser, rejectionProtected: true, modelCancelReachedProvider: !baseline && (!scoped || browser !== null) }, null, 2));
} finally {
  if (child && child.exitCode === null) {
    const done = once(child, 'exit');
    child.kill('SIGTERM');
    await done;
  }
  fixture.closeAllConnections();
  await close(fixture);
}
