/**
 * Run from a current Next production build with PG17 + pgvector, PostgREST, Chrome and
 * playwright-core installed (or set PERF_PLAYWRIGHT_MODULE). Use a build
 * without public Supabase variables; its example.supabase.co fallback is
 * routed to the fixture gateway. COLLIERS_AI_V2_E2E_REPORT is repository-local.
 * COLLIERS_AI_V2_LIVE_MODEL=1 with DEEPSEEK_API_KEY sends checked synthetic
 * requests to DeepSeek. The default provider endpoint is entirely local.
 * In CI, --operations --skip-promptfoo runs local delivery and rollout regressions.
 */
import assert from 'node:assert/strict';
import { installCoreAuditFixture } from './core-audit-fixture.mjs';
import { spawn, execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, link, mkdtemp, mkdir, open, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { createDecipheriv, createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { OWNER, OTHER, ADMIN, VIEWER } from '../../supabase/tests/lease-change-history/database.mjs';
import { installNonPitchDrafts, installPitchArchive } from '../../supabase/tests/workspace-audit/auth-fixture.mjs';
import { installScopedBrowserAuthority, section } from '../../supabase/tests/ai-query-authority/unified-fixture.mjs';
import { createAiQueryTestDatabase, grantQuery, SESSION } from '../../supabase/tests/ai-query-authority/database.mjs';
import { addSnapshotFixture, BUILDINGS } from '../../supabase/tests/ai-query-authority/snapshot-fixture.mjs';
import { installAi5QuarterlyFixture } from '../../supabase/tests/ai-query-authority/ai5-fixture.mjs';
import { loadAuditPrerequisites } from '../../supabase/tests/ai-admin-only/database.mjs';
import { installLeaseResearchFixture, seedLeaseResearch } from '../../supabase/tests/ai-lease-research/fixture.mjs';
import { installBusinessFixture, seedBusiness } from '../../supabase/tests/ai-business-research/fixture.mjs';
import { installKnowledgeFixture, seedDocument } from '../../supabase/tests/ai-knowledge-retrieval/fixture.mjs';

import { installCurrentPitchPermissions, installPitchHandoffFixture, verifyPitchHandoff } from './colliers-ai-pitch-scenarios.mjs';

const homeMode = process.argv.includes('--home');
const opsMode = process.argv.includes('--operations');
const skipPromptfoo = process.argv.includes('--skip-promptfoo');
const pitchMode = process.argv.includes('--pitch');
const usePitchFixture = pitchMode || homeMode;
const root = fileURLToPath(new URL('../../', import.meta.url));
const host = '127.0.0.1';
const password = 'synthetic_ci_only';
const require = createRequire(import.meta.url);
const run = promisify(execFile);
const api = '/api/v2/ai';
const bucket = 'pitch-studio-private';
const exampleOrigin = 'https://example.supabase.co';
const deepSeekOrigin = 'https://api.deepseek.com';
const secret = randomBytes(32).toString('hex');
const encryption = randomBytes(32);
const fixtureDigestKey = randomBytes(32).toString('hex');
const serviceKey = 'sb_secret_' + randomBytes(32).toString('base64url');
const liveRequested = process.env.COLLIERS_AI_V2_LIVE_MODEL === '1';
const liveKey = liveRequested ? process.env.DEEPSEEK_API_KEY?.trim() : '';
if (liveRequested && !/^sk-[A-Za-z0-9_-]{24,}$/.test(liveKey ?? '')) {
  throw new Error('COLLIERS_AI_V2_LIVE_MODEL=1 需要有效的 DEEPSEEK_API_KEY');
}
const useCiPg = process.env.COLLIERS_AI_V2_USE_CI_PG === '1';
const modelId = liveKey ? 'deepseek-v4-flash' : 'deepseek-flash';
const migrations = file => readFile(join(root, 'supabase/migrations', file), 'utf8');
if (opsMode && (pitchMode || liveRequested)) throw new Error('运维验收仅使用本地夹具');
if (skipPromptfoo && !opsMode) throw new Error('--skip-promptfoo 仅用于 --operations');
if (homeMode && (opsMode || pitchMode || liveRequested)) throw new Error('首页迁移验收只使用独立本机夹具');
const protection = '默认仅管理员、角色开通与紧急停用';
const names = homeMode ? [protection, '首页新会话、地图选区与暂停服务'] : opsMode ? [
  protection, '日报任务与投递', '角色开通与逐级回退',
  ...(skipPromptfoo ? [] : ['Promptfoo 真实接口回归']),
] : pitchMode ? [protection, '研究转交 PPT Studio 与撤权'] : [
  protection, '真实数据库权限与越权拦截', '桌面楼宇排名与基础问答',
  '市场对比、空置率图表、Q3 覆盖与全租期成本', '模型最小披露与业务限制', 'Evidence 与 Excel 导出',
  '三层记忆、历史恢复与实时撤权', '模型暂停与预算拒绝', '取消、断线重试与幂等', '手机端完整业务能力',
];
const report = {
  model: liveKey ? 'deepseek-live' : 'local-sse',
  scenarios: names.map((name, index) => ({ number: index + 1, name, status: 'not_run', durationMs: 0 })),
  sensitive: { status: 'not_run', mode: 'strict', requestsScanned: 0, readableTools: [], redactedTools: [], violations: 0 },
  errors: { scenarios: 0, setup: 0, cleanup: 0, gateway: 0, model: 0, console: 0, page: 0, simulatedDisconnects: 0 },
  tools: [],
};
const cleanup = [];
const calls = [];
const storageCalls = [];
const modelRequests = [];
const replayConflictPages = new WeakSet();
const coveredTools = new Set();
const observedRedactions = new Set();
const readableTools = new Set();
const secretValues = [
  '合成保密客户_禁止模型日志', '合成租户_不得传播', '合成保密备注',
  'E2E-PRIVATE-1002', '713.29', '合成资料_仅界面可见',
];
const protectedReply = '该项缺少可引用的公开信息。依据本轮其他数据作答，不推断明细。';

const q = quarter => ({ year: 2026, quarter });
const floors = ['find_buildings_and_vacancies', { buildingNames: ['A座'], floors: true, period: q(2) }];
const market = { submarkets: ['CBD', '金融街'], metric: 'vacancy' };
const trendQuery = ['market_trends_and_supply', { ...market, focus: 'trend', start: q(1), end: q(3), mode: 'per_period' }];
const lease = { source: 'live', from: '2026-01-01', to: '2026-03-31', submarkets: ['CBD'] };
const prompts = {
  rank: ['请识别 CBD 子市场，筛选该区楼宇，再按 2026Q2 净有效租金从高到低列出前三栋。', [
    ['find_buildings_and_vacancies', { submarkets: ['CBD'], focus: 'buildings', period: q(2) }],
    ['building_profile_and_compare', { submarkets: ['CBD'], field: 'netEffectiveRent', period: q(2), direction: 'desc', limit: 3 }],
  ], '建议以同季度净有效租金作初筛，楼宇排名和可比较样本见下表。'],
  mapRank: ['按 2026Q2 净有效租金给我选的楼宇排名。', [['building_profile_and_compare', { field: 'netEffectiveRent', period: q(2), buildingIds: [BUILDINGS[1]] }]], '请查看所选楼宇的租金排名。'],
  mapProfile: ['介绍选中的楼宇', [['find_buildings_and_vacancies', {}]], '请查看地图所选楼宇的获权数据。'],
  basic: ['请用一句话解释空置率的基本含义，无需查询数据库。', [], '空置率是空置面积占纳入统计的总面积的比例。'],
  market: ['比较 CBD 和金融街 2026Q3 空置率，画 2026Q1 至 Q3 空置率折线，并单独核查 Q3 正式覆盖。', [
    trendQuery,
  ], 'Q3 覆盖不完整，比较仅反映正式样本，缺失值不可视作零。'],
  marketAndCost: ['比较 CBD 和金融街 2026Q3 空置率及 Q1 至 Q3 趋势，核查 Q3 覆盖。另算方案甲 1000 平方米租 36 个月，月租每平 300 元，物业费每平每月 30 元，免租 3 个月，装补 18 万元的总成本。', [
    trendQuery,
    ['calculate_lease_economics', { areaSqm: 1000, termMonths: 36, options: [
      { label: '方案甲', monthlyRentPerSqm: 300, managementFeePerSqmMonth: 30, rentFreeMonths: 3, fitoutAllowanceTotal: 180000 },
    ] }],
  ], 'Q3 正式样本覆盖不完整。方案甲全租期成本为 1080 万元。'],
  restrictedRecord: ['列出 CBD 2026Q1 面积最大的五笔单笔租赁成交。', [
    ['lease_deals_and_expiry', { ...lease, sort: 'area', direction: 'desc', limit: 5 }],
  ], '请查看当前账号的成交明细权限提示。'],
  restrictedHistory: ['列出 CBD 2026Q1 历史单笔租赁成交。', [
    ['lease_deals_and_expiry', { ...lease, source: 'history' }],
  ], '当前账号无权查看历史成交。'],
  details: ['查询 CBD 2026Q1 当前单笔成交前五条，并综合 A 座的楼层单元和可租销控。', [
    ['lease_deals_and_expiry', { ...lease, sort: 'area', direction: 'desc', limit: 5 }],
    floors,
  ], '请查看界面中的获权表格。楼层面积不可按单元行相加。'],
  summary: ['汇总 CBD 2026Q1 当前成交的笔数和面积，按季度分组。', [
    ['lease_deals_and_expiry', { ...lease, groupBy: 'quarter' }],
  ], '请查看获权汇总表及其中的披露限制。'],
  assets: ['查询 A 座楼书建筑面积和获权项目资料目录。', [
    ['building_profile_and_compare', { buildingIds: [BUILDINGS[0]], fields: ['gfaTotal'], assets: true, period: q(2) }],
  ], '请查看界面直接交付的档案和资料目录，并通过正式入口核对原件。'],
  followup: ['沿用上一轮的楼宇排名条件，只把期别改为 2026Q1。', [
    ['building_profile_and_compare', { inherit: true, period: q(1) }],
  ], '沿用同一地区、指标与排名口径，已改用 2026Q1。'],
  budget: ['请解释办公楼净吸纳量的含义，无需工具。', [], '净吸纳量度量一段期间内已占用面积的净变化。'],
  cancel: ['请解释办公楼租金与空置率的关系，无需工具。本轮会中途停止。', [], '租金和空置率应结合供需与统计口径观察。'],
  retry: ['请解释净有效租金的基本含义，无需调用工具。', [], '净有效租金将免租等租赁优惠计入比较。'],
  floor: ['仅查 A 座的楼层与单元分布，列出资料限制。', [floors], '请查看楼层与单元分布表。'],
};

const bytes = n => randomBytes(n).toString('hex');
const exists = async file => access(file).then(() => true, error => {
  if (error.code === 'ENOENT') return false;
  throw error;
});
const originFor = port => 'http://' + host + ':' + port;
const json = (res, status, value) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(value));
};
const bearer = req => (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const signature = body => createHmac('sha256', secret).update(body).digest('base64url');
function jwt(claims) {
  const body = encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode(claims);
  return body + '.' + signature(body);
}
function actor(id, sessionId, label) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const user = { id, aud: 'authenticated', role: 'authenticated', email: label + '@example.test',
    app_metadata: { provider: 'email' }, user_metadata: {}, created_at: new Date().toISOString() };
  const token = jwt({ sub: id, session_id: sessionId, exp, aud: 'authenticated', role: 'authenticated' });
  return { id, sessionId, token, session: { user, access_token: token, token_type: 'bearer',
    refresh_token: 'synthetic', expires_in: 3600, expires_at: exp } };
}
const owner = actor(OWNER, SESSION, 'owner');
const denied = actor(OTHER, randomUUID(), 'ungranted');
const aggregateOnly = actor(ADMIN, randomUUID(), 'aggregate');
const viewer = actor(VIEWER, randomUUID(), 'viewer');
const actors = [owner, denied, aggregateOnly, viewer];

function insideRoot(file) {
  const rel = relative(root, file);
  assert.ok(rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('../'), '报告必须写在仓库内');
}
async function reportPath() {
  if (!process.env.COLLIERS_AI_V2_E2E_REPORT) return;
  const file = resolve(root, process.env.COLLIERS_AI_V2_E2E_REPORT);
  insideRoot(file);
  insideRoot(join(await realpath(dirname(file)), 'report-parent-check'));
  return file;
}

async function binary(name, override, paths = []) {
  const candidates = override ? [resolve(root, override)] : [...paths,
    ...(process.env.PATH ?? '').split(':').filter(Boolean).map(dir => resolve(dir, name))];
  for (const file of candidates) {
    try { await access(file, constants.X_OK); return file; } catch (error) {
      if (!['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) throw error;
    }
  }
  throw new Error('缺少可执行文件 ' + name);
}

function managedServer(handler, errorKey) {
  const server = createServer((req, res) => {
    void handler(req, res).catch(() => {
      if (res.destroyed) return;
      report.errors[errorKey]++;
      if (res.headersSent) res.destroy();
      else json(res, 500, { message: 'E2E transport failure' });
    });
  });
  cleanup.push({ name: errorKey, close: async () => {
    if (!server.listening) return;
    await new Promise((done, reject) => {
      server.close(error => error ? reject(error) : done());
      server.closeAllConnections();
    });
  } });
  return server;
}
async function listen(server) {
  await new Promise((done, reject) => {
    server.once('error', reject);
    server.listen(0, host, done);
  });
  return originFor(server.address().port);
}
async function randomPort() {
  const server = createServer();
  await listen(server);
  const { port } = server.address();
  await new Promise((done, reject) => server.close(error => error ? reject(error) : done()));
  return port;
}

function child(label, executable, args, env) {
  const proc = spawn(executable, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stopped = false;
  let failure;
  const done = new Promise(resolveExit => {
    proc.once('error', error => { failure = error.code; stopped = true; resolveExit(); });
    proc.once('close', code => { failure ??= code; stopped = true; resolveExit(); });
  });
  // Preserve bounded startup diagnostics without writing keys or model bodies.
  let logs = '';
  for (const stream of [proc.stdout, proc.stderr]) stream.on('data', chunk => { logs = (logs + chunk).slice(-4000); });
  const close = async () => {
    if (stopped) return;
    proc.kill('SIGTERM');
    await Promise.race([done, delay(1800, undefined, { ref: false })]);
    if (!stopped) {
      proc.kill('SIGKILL');
      await Promise.race([done, delay(2500, undefined, { ref: false })]);
    }
    assert.ok(stopped, label + ' 子进程未退出');
  };
  cleanup.push({ name: label, close });
  return { close, verify() {
    if (stopped) {
      const hint = logs.match(/EADDRINUSE|PGRST\d+|EACCES|ECONNREFUSED|Could not find a production build/)?.[0];
      throw new Error(label + ' 提前退出 (' + failure + (hint ? ', ' + hint : '') + ')');
    }
  } };
}

async function until(check, label, timeout = 15000) {
  const deadline = Date.now() + timeout;
  do {
    if (interrupted) throw new Error(interrupted);
    const result = await check();
    if (result) return result;
    await delay(150);
  } while (Date.now() < deadline);
  throw new Error(label + ' 超时');
}

async function ready(url, proc) {
  await until(async () => {
    proc.verify();
    let response;
    try { response = await fetch(url, { signal: AbortSignal.timeout(1200), redirect: 'error' }); }
    catch { return false; }
    await response.body?.cancel();
    return response.ok;
  }, '服务启动 ' + url, 25000);
}

async function startPostgres(directory, env) {
  const init = await binary('initdb', undefined, ['/opt/homebrew/opt/postgresql@17/bin/initdb', '/opt/homebrew/bin/initdb']);
  const ctl = await binary('pg_ctl', undefined, [join(dirname(init), 'pg_ctl')]);
  const options = { cwd: root, env, timeout: 60000 };
  for (const tool of [init, ctl]) assert.match((await run(tool, ['--version'], options)).stdout, /\b17\./, '需要 PostgreSQL 17');
  const database = join(directory, 'pg');
  const pwfile = join(directory, 'pg-password');
  await writeFile(pwfile, password + '\n', { mode: 0o600 });
  await run(init, ['-D', database, '-U', 'postgres', '--pwfile=' + pwfile, '--auth=scram-sha-256', '--locale=C', '--encoding=UTF8'], options);
  await rm(pwfile);
  cleanup.push({ name: 'PG17', async close() {
    if (!await exists(join(database, 'postmaster.pid'))) return;
    await run(ctl, ['stop', '-w', '-t', '8', '-m', 'immediate', '-D', database], options);
  } });
  const port = await randomPort();
  await run(ctl, ['start', '-w', '-t', '15', '-D', database, '-l', join(directory, 'pg.log'),
    '-o', '-h ' + host + ' -p ' + port + ' -c unix_socket_directories='], options);
  process.env.LEASE_TEST_ALLOW_LOCAL = 'disposable';
  process.env.LEASE_TEST_PG_PORT = String(port);
  return port;
}

const queryGrant = { capabilities: ['query:catalog', 'query:brochure', 'query:quarter', 'export:internal'],
  fields: ['height', 'floors', 'parking', 'totalArea', 'vacantArea', 'netEffectiveRent'] };
async function seed(db) {
  const sql = db.setup;
  const apply = async file => sql.query(await migrations(file));
  await sql.query(`alter table public.user_roles add column full_name text, add column email text,
    add column session_id uuid, add column phone text;
    grant select on public.user_roles to service_role;`);
  for (const { id, sessionId, session } of actors) {
    const role = id === ADMIN ? 'editor' : id === VIEWER ? 'viewer' : 'admin';
    await sql.query('update public.user_roles set role=$4,full_name=chinese_name,email=$2,session_id=$3 where user_id=$1',
      [id, session.user.email, sessionId, role]);
  }
  for (const { id, sessionId } of [denied, aggregateOnly, viewer]) {
    await sql.query('insert into auth.sessions(id,user_id) values($1,$2)', [sessionId, id]);
  }
  await installCoreAuditFixture(sql);
  await loadAuditPrerequisites(db);
  // Keep the scoped grant resolver beneath unified authority. The historical admin-only resolver vetoes even explicitly enabled editors.
  await addSnapshotFixture(db);
  for (const migration of ['20261026095401_fix_lease_transaction_audit_change_count.sql', '20261113042352_ai_query_result_recovery.sql', '20261113063257_ai_query_internal_export_grant.sql',
    '20261113145743_ai_query_group_dimensions.sql', '20261115103701_ai_query_available_periods.sql']) await apply(migration);
  await installAi5QuarterlyFixture(sql, migrations);
  // Apply the actual alias table DDL before installing the scoped lease view.
  // Entity resolution selects the verification fields these migrations define.
  for (const [file, table] of [
    ['20260915053000_create_historical_lease_read_layer_v1.sql', 'lease_building_name_map'],
    ['20260915060530_expand_historical_building_identity_governance_v2.sql', 'lease_building_project_map'],
  ]) {
    const source = await migrations(file);
    const start = source.indexOf('create table if not exists public.' + table + ' (');
    const end = source.indexOf('\n);', start);
    assert.ok(start >= 0 && end > start, 'Missing alias table DDL: ' + table);
    await sql.query(source.slice(start, end + 3));
  }
  await installLeaseResearchFixture(sql);
  await installBusinessFixture(sql);
  await installKnowledgeFixture(sql);
  for (const migration of ['20261105153236_building_photos.sql', '20261125152942_ai_control_center.sql',
    '20261201182000_ai_phase_one_operations.sql', '20261202190000_ai_hybrid_knowledge_base.sql',
    '20261203143500_ai_knowledge_pending_sync.sql']) await apply(migration);
  await sql.query('alter table public.building_photos add column if not exists is_cover boolean not null default false');

  await sql.query("update public.buildings set submarket='金融街' where id=$1", [BUILDINGS[1]]);
  await sql.query(`insert into public.building_metrics
    (building_id,record_year,record_quarter,total_area,net_effective_rent,vacant_area,is_draft,is_locked,locked_at,locked_by)
    select building_id,2026,1,total_area,net_effective_rent-5,vacant_area,false,true,now(),locked_by
    from public.building_metrics where record_year=2026 and record_quarter=2`);
  await sql.query(`insert into public.quarterly_submissions(building_id,user_id,record_year,record_quarter,total_area,vacant_area)
    values($1,$2,2026,3,20000,3600)`, [BUILDINGS[2], OWNER]);
  await sql.query('update private.ai_query_control set enabled=true');
  await grantQuery(db, OWNER, queryGrant);
  await grantQuery(db, ADMIN, queryGrant);
  await grantQuery(db, VIEWER, queryGrant);
  await seedLeaseResearch(sql, BUILDINGS);
  // Three same-quarter rows, one with a valid area. An aggregate-only reader
  // can see the row count but cannot read the area due to the real threshold.
  await sql.query("update public.lease_transactions set area_sqm=null where id='eeeeeeee-eeee-4eee-8eee-000000000002'");
  const business = await seedBusiness(sql, BUILDINGS, OWNER);
  await sql.query(`update public.stacking_plan_sources set
    source_as_of='2026-01-01',as_of_kind='source_data_as_of',review_state='verified' where id='synthetic-business-source';
    update public.stacking_plan_spaces set verification_status='verified' where unit_code='1001'`);
  await sql.query(`insert into public.stacking_plan_spaces(id,floor_id,unit_code,occupancy_status,area_sqm,source_id)
    values(gen_random_uuid(),$1,'E2E-PRIVATE-1002','occupied',713.29,'synthetic-business-source')`, [business.floor]);

  // The repository's reduced PG fixtures omit Supabase's table grants and
  // service_role BYPASSRLS attribute; authority and tool filters remain in the app/RPC.
  await sql.query('alter role service_role bypassrls; grant select on public.lease_transactions,public.buildings,public.building_brochure_data to service_role');
  // The compatibility gateway keeps opaque objects on disk; its admission is
  // service-key-only, matching the existing service-only private bucket.
  if (!usePitchFixture) await sql.query('insert into storage.buckets(id,name,public) values($1,$1,false)', [bucket]);
}

async function installCurrentReaders(sql) {
  const unified = await migrations('20261215060000_unified_system_config_and_role_permissions.sql');
  const visibility = await migrations('20261216010000_rls_unify_and_kb_default.sql');
  await sql.query([
    section(unified, '-- Exclude authorization and Markdown', '-- Never accept a role'),
    section(unified, 'create or replace function private.ai_control_runtime', '-- Lease review RPCs'),
    section(unified, 'create or replace function private.ai_hybrid_authority', 'create or replace function private.ai_lease_expiry_leads'),
    section(visibility, 'alter table public.building_sales_materials alter column ai_visibility', ';') + ';',
  ].join('\n'));
  const { id } = await seedDocument(sql, { buildingId: BUILDINGS[0], title: '合成资料_仅界面可见' });
  const { rows } = await sql.query('update public.building_sales_materials set ai_enabled=true where id=$1 returning ai_visibility', [id]);
  assert.deepEqual(rows, [{ ai_visibility: 'admin_only' }]);
}

async function setAiAccess(sql, mode, editorEnabled) {
  const changed = await sql.query(`update public.site_system_config set value=case key
    when 'module_flags' then jsonb_set(value,'{ai_entry}',to_jsonb($1::text))
    else jsonb_set(value,'{editor,ai_chat}',to_jsonb($2::boolean)) end
    where key in ('module_flags','role_ai_policy')`, [mode, editorEnabled]);
  assert.equal(changed.rowCount, 2);
}

async function controlVersion(sql, budget) {
  const model = { id: 'stage-1-deepseek', provider: 'deepseek', model: modelId, name: 'Stage 1 synthetic',
    enabled: true, verification: 'verified', verifiedAt: new Date().toISOString(), tools: true, structured: true,
    streaming: true, reasoning: null, continuation: false, contextLimit: null, outputLimit: null,
    inputRate: 0.3, cachedInputRate: null, outputRate: 1.2, currency: 'USD', priceSource: 'synthetic fixture', priceDate: '2026-11-25' };
  const limits = { tokens: 60000, usd: 0.25, outputTokens: 1800, timeoutMs: 18000, attempts: 6, tools: 10 };
  const config = { protocol: 'ai-control-config/1', modes: Object.fromEntries(['quick', 'professional', 'deep']
    .map(mode => [mode, { model: model.id, fallback: null,
      limits: mode === 'quick' ? { ...limits, attempts: 4, tools: 4 } : limits }])), purposes: { semantic_intent: null, synthesis: null },
  budget: { kind: 'observe', dailyUsd: 1, monthlyUsd: 10, testDailyUsd: 0, warningPercent: [85],
    providerLimits: { deepseek: null, openai: null }, modelLimits: {}, ...budget }, disabledTools: [] };
  const { rows: [{ version }] } = await sql.query(`insert into private.ai_control_versions(config,models,actor_id,session_id,reason)
    values($1,$2,$3,$4,'disposable verification') returning version`, [config, JSON.stringify([model]), OWNER, SESSION]);
  await sql.query('update private.ai_control_state set version=$1,revision=gen_random_uuid() where singleton', [version]);
  return version;
}

async function startPostgrest(db, pgPort, executable, env) {
  const pass = bytes(24);
  const role = 'colliers_v2_' + bytes(12);
  // Fixed SQL identifiers and freshly generated hex. No caller-supplied connection string.
  await db.setup.query(`create role ${role} login noinherit password '${pass}';
    grant anon,authenticated,service_role to ${role}`);
  // Registered after the database, so this runs after the REST process stops and before the DB client closes.
  cleanup.push({ name: 'PostgREST 登录角色', close: () => db.setup.query(`drop role ${role}`) });
  const port = await randomPort();
  const target = originFor(port);
  const proc = child('PostgREST', executable, [], { ...env,
    PGRST_DB_URI: 'postgresql://' + role + ':' + pass + '@' + host + ':' + pgPort + '/' + db.database,
    PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: secret,
    PGRST_SERVER_HOST: host, PGRST_SERVER_PORT: String(port),
  });
  await ready(target, proc);
  return target;
}

async function readBody(req, limit = 9 * 1024 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    assert.ok(size <= limit, 'Fixture HTTP body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function currentActor(token) {
  const account = actors.find(candidate => candidate.token === token);
  return account && account.session.expires_at * 1000 > Date.now() ? account : undefined;
}

let authQueryQueue = Promise.resolve();
async function authenticate(sql, token) {
  const account = currentActor(token);
  if (!account) return;
  const runQuery = () => sql.query(`select 1 from auth.sessions s join auth.users u on u.id=s.user_id
    where s.id=$1 and u.id=$2 and (s.not_after is null or s.not_after>now()) and u.deleted_at is null
    and (u.banned_until is null or u.banned_until<=now())`, [account.sessionId, account.id]);
  const validPromise = authQueryQueue.then(runQuery, runQuery);
  authQueryQueue = validPromise.then(() => undefined, () => undefined);
  const valid = await validPromise;
  return valid.rowCount === 1 ? account : undefined;
}

function proxyRest(req, res, url, token, data, event) {
  return new Promise((done, reject) => {
    const headers = { ...req.headers, host: url.host, authorization: 'Bearer ' + token };
    for (const name of ['connection', 'apikey', 'origin', 'transfer-encoding', 'content-length', 'accept-encoding']) delete headers[name];
    if (data.length) headers['content-length'] = data.length;
    const upstream = httpRequest(url, { method: req.method, headers, signal: AbortSignal.timeout(10000) }, response => {
      const observed = ['/rpc/ai_query_authority', '/rpc/ai_model_budget'].includes(url.pathname);
      event.status = response.statusCode;
      const chunks = [];
      if (observed) response.on('data', chunk => chunks.push(chunk));
      response.once('end', () => {
        if (observed && event.status === 200) {
          try {
            const result = JSON.parse(Buffer.concat(chunks).toString());
            event.allowed = result.allowed;
            event.reason = result.reason;
          } catch (error) { reject(error); }
        }
      });
      res.writeHead(response.statusCode, response.headers);
      pipeline(response, res).then(done, reject);
    });
    res.once('close', () => { if (!res.writableFinished) upstream.destroy(); });
    upstream.once('error', reject);
    upstream.end(data);
  });
}

const indexPattern = /^colliers-ai-v2\/current\/[a-f0-9-]{36}\/[a-f0-9-]{36}\/index\.json$/;
const objectPattern = /^colliers-ai-v2\/current\/[a-f0-9-]{36}\/[a-f0-9-]{36}\/(?:index|deleted-[a-f0-9-]{36}|title-[a-f0-9-]{36}-\d{13}-[a-f0-9-]{36}|[a-f0-9-]{36}\/(?:conversation|title|deleted|turn-\d{2}|unwritten-[a-f0-9-]{36}))\.json$/;
const prefixPattern = /^colliers-ai-v2\/current\/[a-f0-9-]{36}\/[a-f0-9-]{36}(?:\/[a-f0-9-]{36})?$/;
async function storage(req, res, path, directory) {
  const missing = () => json(res, 404, { statusCode: '404', message: 'Object not found' });
  if (req.method === 'POST' && path === 'list/' + bucket) {
    const { prefix, limit, offset, search } = JSON.parse(await readBody(req));
    assert.match(prefix, prefixPattern);
    assert.ok(Number.isInteger(limit) && limit > 0 && limit <= 100 && Number.isInteger(offset) && offset >= 0);
    const items = await readdir(join(directory, prefix), { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    return json(res, 200, items.filter(item => !search || item.name.includes(search))
      .sort((a, b) => a.name.localeCompare(b.name)).slice(offset, offset + limit)
      .map(item => ({ name: item.name, id: item.isDirectory() ? null : item.name, metadata: null })));
  }
  if (req.method === 'DELETE' && path === bucket) {
    const { prefixes } = JSON.parse(await readBody(req));
    for (const key of prefixes) assert.match(key, objectPattern);
    for (const key of prefixes) await rm(join(directory, key), { force: true });
    return json(res, 200, prefixes.map(name => ({ name })));
  }
  if (!path.startsWith(bucket + '/')) return missing();
  const key = decodeURIComponent(path.slice(bucket.length + 1));
  const pitchExport = usePitchFixture && /^exports\/[a-f0-9-]{36}\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.pptx$/.test(key);
  if (!pitchExport) assert.match(key, objectPattern);
  const file = join(directory, key);
  if (req.method === 'GET') {
    if (!await exists(file)) return missing();
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    return res.end(await readFile(file));
  }
  if (req.method !== 'POST') return missing();
  const data = await readBody(req);
  assert.ok(data.length >= 29, 'Expected ciphertext with nonce and tag');
  await mkdir(dirname(file), { recursive: true });
  const staging = join(directory, '.upload-' + randomUUID());
  try {
    await writeFile(staging, data, { flag: 'wx', mode: 0o600 });
    if (indexPattern.test(key) && req.headers['x-upsert'] === 'true') await rename(staging, file);
    else await link(staging, file);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    return json(res, 409, { statusCode: '409', error: 'Duplicate', message: 'Already exists' });
  } finally {
    await rm(staging, { force: true });
  }
  return json(res, 200, { Key: bucket + '/' + key, Id: randomUUID() });
}

async function startGateway(db, postgrest, directory) {
  const claims = () => jwt({ role: 'service_role', exp: Math.floor(Date.now() / 1000) + 60 });
  const server = managedServer(async (req, res) => {
    const url = new URL(req.url, originFor(80));
    const path = url.pathname;
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', '*');
    res.setHeader('access-control-allow-methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    const token = bearer(req);
    if (path === '/auth/v1/user' && req.method === 'GET') {
      const identity = await authenticate(db.setup, token);
      return identity ? json(res, 200, identity.session.user) : json(res, 401, { code: 'bad_jwt', message: 'Invalid session' });
    }
    const service = req.headers.apikey === serviceKey && (!token || token === serviceKey);
    if (path.startsWith('/storage/v1/object/')) {
      if (!service) return json(res, 403, { statusCode: '403', message: 'Private bucket' });
      storageCalls.push({ method: req.method, path });
      return storage(req, res, path.slice('/storage/v1/object/'.length), directory);
    }
    if (!path.startsWith('/rest/v1/')) return json(res, 404, { message: 'Unknown fixture endpoint' });
    const target = new URL(postgrest);
    target.pathname = path.slice('/rest/v1'.length);
    target.search = url.search;
    // Let the real login probe distinguish a revoked DB session from an expired JWT.
    const probe = req.method === 'GET' && target.pathname === '/rpc/impersonation_target_v1';
    const identity = service ? undefined : probe ? currentActor(token) : await authenticate(db.setup, token);
    if (!service && !identity) return json(res, 401, { message: 'Invalid session' });
    const data = await readBody(req);
    const event = { path: target.pathname, method: req.method };
    if (['/rpc/ai_query_authority', '/rpc/ai_model_budget'].includes(event.path)) {
      const input = JSON.parse(data);
      Object.assign(event, { actor: input.p_actor, action: input.p_action, requestId: input.p_request_id });
    }
    calls.push(event);
    return proxyRest(req, res, target, service ? claims() : token, data, event);
  }, 'gateway');
  return listen(server);
}

const completionPath = path => ['/chat/completions', '/v1/chat/completions'].includes(path);
const textOf = value => Array.isArray(value) ? value.map(part => part.text ?? '').join('') : value;
const userText = body => textOf(body.messages.findLast(message => message.role === 'user')?.content);
function inspectModelRequest(raw, body, record) {
  report.sensitive.requestsScanned++;
  // Grouped SDK replies contain projections, not the UI's per-reader receipts.
  const replies = body.messages.slice(body.messages.findLastIndex(message => message.role === 'user') + 1)
    .filter(message => message.role === 'tool');
  for (const reply of replies) {
    const group = JSON.parse(textOf(reply.content));
    assert.ok(Array.isArray(group.sections));
    for (const { source, data } of group.sections) record.replies.set(source, data);
  }
  const leaseReply = record.replies.get('租赁成交台账');
  const failed = secretValues.some(value => raw.includes(value) || JSON.stringify(body).includes(value))
    || (leaseReply !== undefined && (record.text === prompts.restrictedHistory[0]
      ? leaseReply !== '当前账号无权执行此操作。'
      : !leaseReply?.summary || Object.keys(leaseReply).some(key => !['period', 'summary'].includes(key))));
  if (failed) report.sensitive.violations++;
  return !failed;
}

function modelSection(prompt, source) {
  const entry = modelRequests.findLast(item => item.text === prompt[0] && item.replies.has(source));
  assert.ok(entry, '缺少发给模型的投影 · ' + source);
  return entry.replies.get(source);
}

function assertModelRedacted(prompt, name, output) {
  const source = { query_map_selection: '地图选区资料', rank_buildings: '楼宇排名资料',
    compare_buildings: '楼宇对比资料', get_building_assets: '项目资料目录' }[name];
  assert.ok(source);
  assert.equal(output.modelAllowed, false);
  assert.equal(modelSection(prompt, source), protectedReply);
  observedRedactions.add(name);
}

function assertLeaseProjection(prompt, output, expectedArea) {
  assert.equal(output.modelAllowed, false);
  assert.equal(output.transactionSummary.count, 3);
  assert.equal(output.transactionSummary.areaSqm, expectedArea);
  assert.deepEqual(modelSection(prompt, '租赁成交台账'), {
    period: { from: lease.from, to: lease.to }, summary: output.transactionSummary,
  });
  observedRedactions.add('租赁成交台账');
}

function mockCompletion(res, body, text, holdForCancel) {
  const plan = Object.values(prompts).find(([question]) => question === text);
  assert.ok(plan, 'Unexpected synthetic prompt');
  const step = body.messages.slice(body.messages.findLastIndex(message => message.role === 'user') + 1)
    .filter(message => message.role === 'tool').length;
  const call = plan[1][step];
  const base = { id: 'chatcmpl-' + randomUUID(), object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000), model: body.model };
  const write = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({
    ...base, choices: [{ index: 0, delta, finish_reason }],
  }) + '\n\n');
  const end = () => {
    write({}, call ? 'tool_calls' : 'stop');
    res.write('data: ' + JSON.stringify({ ...base, choices: [],
      usage: { prompt_tokens: 800, completion_tokens: 40, total_tokens: 840 } }) + '\n\n');
    res.end('data: [DONE]\n\n');
  };
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  write({ role: 'assistant' });
  if (call) {
    const [name, args] = call;
    const input = JSON.stringify(args);
    const split = Math.max(1, Math.floor(input.length / 2));
    assert.ok(body.tools.some(tool => tool.function.name === name), 'SDK did not register ' + name);
    write({ tool_calls: [{ index: 0, id: 'call_' + randomUUID().replaceAll('-', ''), type: 'function',
      function: { name, arguments: input.slice(0, split) } }] });
    write({ tool_calls: [{ index: 0, function: { arguments: input.slice(split) } }] });
  } else {
    const answer = plan[2];
    write({ content: answer.slice(0, 8) });
    if (holdForCancel) return; // Only the first invocation is stopped by the browser.
    write({ content: answer.slice(8) });
  }
  end();
}

async function startModel() {
  return listen(managedServer(async (req, res) => {
    assert.ok(req.method === 'POST' && completionPath(req.url));
    const raw = (await readBody(req)).toString('utf8');
    const body = JSON.parse(raw);
    const text = userText(body);
    const holdForCancel = text === prompts.cancel[0] && !modelRequests.some(entry => entry.text === text);
    let closed = false;
    const controller = new AbortController();
    res.once('close', () => { if (!res.writableFinished) { closed = true; controller.abort(); } });
    const record = { text, replies: new Map(), get cancelled() { return closed; } };
    modelRequests.push(record);
    if (!inspectModelRequest(raw, body, record)) return json(res, 422, { error: { message: 'Synthetic sensitive egress blocked' } });
    assert.equal(body.stream, true);
    if (!liveKey) return mockCompletion(res, body, text, holdForCancel);
    const upstream = await fetch(deepSeekOrigin + '/chat/completions', {
      method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + liveKey },
      body: raw, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
    });
    res.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/json' });
    res.flushHeaders();
    if (holdForCancel) await delay(4500, undefined, { signal: controller.signal });
    if (upstream.body) await pipeline(Readable.fromWeb(upstream.body), res);
    else res.end();
  }, 'model'));
}

// The production registry accepts only the canonical DeepSeek address. This
// child-scoped network transport preserves the real SDK, admission and SSE.
const preload = `
const original = globalThis.fetch.bind(globalThis);
const gateway = new URL(process.env.E2E_GATEWAY);
const model = new URL(process.env.E2E_MODEL);
const app = new URL(process.env.E2E_APP);
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  let target = url;
  if (url.origin === '${deepSeekOrigin}' && ['/chat/completions', '/v1/chat/completions'].includes(url.pathname)) {
    target = new URL(url.pathname, model);
  } else if (url.origin === '${exampleOrigin}' && /^\\/(auth|rest|storage)\\/v1\\//.test(url.pathname)) {
    target = new URL(url.pathname + url.search, gateway);
  } else if (url.origin !== gateway.origin && url.origin !== app.origin) {
    throw new Error('Unexpected network destination in Colliers AI E2E');
  }
  return original(input instanceof Request ? new Request(target, input) : target, { ...init, redirect: 'error' });
};
`;

async function startNext(gateway, model, env, preloadPath, flags = {}, port = undefined) {
  port ??= await randomPort();
  const app = originFor(port);
  const proc = child('Next.js', process.execPath, ['--require', preloadPath, require.resolve('next/dist/bin/next'),
    'start', '-H', host, '-p', String(port)], {
    ...env, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1',
    NEXT_PUBLIC_SUPABASE_URL: gateway, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic',
    SUPABASE_SECRET_KEY: serviceKey, E2E_GATEWAY: gateway, E2E_MODEL: model, E2E_APP: app,
    AI_QUERY_AUDIT_KEY_ID: 'colliers-ai-v2-e2e', AI_QUERY_AUDIT_ENCRYPTION_KEY: encryption.toString('hex'),
    AI_QUERY_AUDIT_DIGEST_KEY: fixtureDigestKey,
    COLLIERS_AI_V2_PAUSED: '', COLLIERS_AI_DISCLOSURE_MODE: 'strict', ...flags,
    AI_AGENT_MAX_TOKENS: '60000', AI_AGENT_MAX_ESTIMATED_USD: '0.25',
    AI_AGENT_MAX_OUTPUT_TOKENS: '1800', AI_AGENT_PROVIDER_TIMEOUT_MS: '18000',
    DEEPSEEK_API_KEY: 'synthetic-model-transport', DEEPSEEK_API_BASE_URL: deepSeekOrigin, OPENAI_API_KEY: '',
  });
  await ready(app + '/ai', proc);
  return { app, close: proc.close };
}

function apiRequest(app, account, path, method = 'GET', body) {
  return fetch(app + api + path, { method, redirect: 'error', signal: AbortSignal.timeout(45000),
    headers: { ...(account && { authorization: 'Bearer ' + account.token }), 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body) });
}

async function getJson(response, status = 200) {
  const reply = await response;
  const data = await reply.json();
  assert.equal(reply.status, status, 'Unexpected API result: ' + (data.error?.code ?? reply.status));
  return data;
}

async function rejected(response, status, code) {
  const data = await getJson(response, status);
  assert.equal(data.error?.code, code);
  assert.equal(data.messages, undefined);
  assert.equal(data.conversations, undefined);
}

const payload = (conversationId, text, id = randomUUID()) => ({
  conversationId, message: { id, role: 'user', parts: [{ type: 'text', text }] },
});
const chatPath = url => new URL(url).pathname === api + '/chat';
const promptInput = page => page.getByRole('textbox', { name: '输入问题' });
const composerButton = (page, name) => page.getByRole('form', { name: '提问' }).getByRole('button', { name, exact: true });
const answers = page => page.getByRole('article', { name: 'Colliers AI 回答' });
const question = (page, text) => page.getByRole('article', { name: '你的提问' }).filter({ hasText: text });
const table = (answer, name) => answer.getByRole('region', { name: name + '数据表' });
async function openDataDrawer(answer) {
  const trigger = answer.getByRole('button', { name: /^支撑数据/ });
  if (await trigger.count()) {
    const expanded = await trigger.first().getAttribute('aria-expanded');
    if (expanded !== 'true') await trigger.first().click();
  }
}
const cell = (region, name) => region.getByRole('cell', { name, exact: true }).first();
const historyToggle = page => page.getByRole('button', { name: '会话历史', exact: true });

async function openPage(browser, app, gateway, account, mobile = false, path = '/ai') {
  const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block', locale: 'zh-CN', timezoneId: 'Asia/Shanghai', acceptDownloads: true });
  cleanup.push({ name: 'Chrome context', close: () => context.close() });
  await context.addInitScript(({ appOrigin, session }) => {
    if (location.origin !== appOrigin) return;
    localStorage.setItem('colliers_trusted_device_until', String(Date.now() + 86_400_000));
    for (const key of ['sb-example-auth-token', 'sb-127-auth-token']) localStorage.setItem(key, JSON.stringify(session));
    // Capture actual Canvas-rendered axis labels, including charts rendered by ECharts.
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    const labels = new WeakMap();
    window.colliersE2eCanvasText = labels;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      if (typeof text === 'string' && /^\d+(?:\.\d+)?%$/.test(text)) {
        const ticks = labels.get(this.canvas) ?? new Set();
        ticks.add(text);
        labels.set(this.canvas, ticks);
      }
      return fillText.call(this, text, ...args);
    };
    const sseMap = new Map();
    window.colliersE2eChatSse = sseMap;
    const rawFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const response = await rawFetch(input, init);
      try {
        const reqUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (new URL(reqUrl, location.href).pathname === '/api/v2/ai/chat' && typeof init?.body === 'string') {
          const parsed = JSON.parse(init.body);
          const msgId = parsed?.message?.id;
          if (window.colliersE2eCaptureSse && msgId && response.ok && response.body) {
            const clone = response.clone();
            sseMap.set(msgId, clone.text().catch(() => ''));
          }
        }
      } catch {}
      return response;
    };
  }, { appOrigin: app, session: account.session });
  await context.routeWebSocket('**/*', socket => socket.close());
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === app || url.origin === gateway) return route.continue();
    if (url.origin === exampleOrigin && /^\/(auth|rest|storage)\/v1\//.test(url.pathname)) {
      // Browser fallback host is baked into an env-free production build.
      // Forward its real HTTP operations to the same fixture gateway.
      return route.fulfill({ response: await route.fetch({
        url: gateway + url.pathname + url.search, maxRedirects: 0, timeout: 10000,
      }) });
    }
    return route.abort('blockedbyclient');
  });
  const page = await context.newPage();
  page.setDefaultTimeout(35000);
  page.on('pageerror', error => {
    report.errors.page++;
    if (homeMode) console.error('页面异常', new URL(page.url()).pathname, error.name, error.message.slice(0,220));
  });
  page.on('console', message => {
    if (message.type() !== 'error') return;
    if (replayConflictPages.has(page) && message.location().url === app + api + '/chat' && /\b409\b/.test(message.text())) return;
    if (report.errors.simulatedDisconnects && message.location().url === app + api + '/chat'
      && /ERR_CONNECTION_RESET/.test(message.text())) return;
    report.errors.console++;
  });
  await page.goto(app + path, { waitUntil: 'domcontentloaded' });
  if (path === '/ai') {
    await promptInput(page).waitFor();
    assert.equal(await page.getByLabel('思考深度').count(), 0);
  }
  assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight]), mobile ? [390, 844] : [1280, 800]);
  return page;
}

async function send(page, text) {
  await promptInput(page).fill(text);
  const [request] = await Promise.all([
    page.waitForRequest(request => chatPath(request.url()) && request.method() === 'POST'),
    composerButton(page, '发送').click(),
  ]);
  const submitted = request.postDataJSON();
  assert.equal(submitted.dataClassification, 'internal');
  assert.equal(Object.hasOwn(submitted, 'reasoningMode'), false);
  return submitted;
}

function frames(sse) {
  return sse.split(/\r?\n/).filter(line => line.startsWith('data: ') && line !== 'data: [DONE]')
    .map(line => JSON.parse(line.slice(6)));
}

function receipt(chunks, submitted) {
  const errChunk = chunks.find(chunk => chunk.type === 'error');
  assert.ok(!errChunk, 'Streaming chat returned an error: ' + JSON.stringify(errChunk));
  assert.ok(chunks.some(chunk => chunk.type === 'text-delta'), 'No streamed answer');
  assert.ok(chunks.some(chunk => chunk.type === 'data-turn-persisted' && chunk.data.messageId === submitted.message.id
    && chunk.data.conversationId === submitted.conversationId), 'Missing durable SDK turn receipt');
}

async function ask(page, prompt) {
  await page.evaluate(() => { window.colliersE2eCaptureSse = true; });
  try {
    const [response, submitted] = await Promise.all([
      page.waitForResponse(response => chatPath(response.url()) && response.request().method() === 'POST'),
      send(page, prompt[0]),
    ]);
    assert.equal(response.status(), 200);
    assert.match(response.headers()['content-type'], /text\/event-stream/);
    let sseText;
    try {
      sseText = await Promise.race([
        response.text(),
        delay(20000, undefined, { ref: false }).then(() => { throw new Error('SSE_RESPONSE_TEXT_TIMEOUT'); }),
      ]);
    } catch (error) {
      if (!/No data found for resource with given identifier|SSE_RESPONSE_TEXT_TIMEOUT/.test(String(error))) throw error;
      sseText = await page.evaluate(async msgId => await (window.colliersE2eChatSse?.get(msgId) ?? ''), submitted.message.id);
    }
    receipt(frames(sseText), submitted);
    await until(async () => await promptInput(page).inputValue() === '', '浏览器确认本轮持久化');
    await answers(page).last().waitFor();
    const answer = answers(page).nth(await answers(page).count() - 1);
    if (!liveKey) await answer.getByText(prompt[2], { exact: true }).waitFor();
    return { answer, submitted };
  } finally {
    await page.evaluate(() => { window.colliersE2eCaptureSse = false; });
  }
}

function toolOutput(detail, name) {
  const output = detail.messages.at(-1)?.parts.find(part => part.type === 'tool-' + name && part.state === 'output-available')?.output;
  assert.equal(output?.status, 'ok', name + ' failed: ' + (output?.code ?? output?.status ?? 'missing'));
  assert.ok(output.evidence.length, name + ' missing evidence');
  coveredTools.add(name);
  return output;
}

function loadTurn(app, account, submitted) {
  return getJson(apiRequest(app, account, '/conversations/' + submitted.conversationId));
}

async function selectHistory(page, conversation, mobile = false) {
  const list = mobile ? page.getByRole('dialog', { name: '会话历史' }) : page.getByRole('complementary');
  if (mobile) await historyToggle(page).click();
  assert.ok(conversation.title, '已保存的首轮问题应生成标题');
  await list.locator(`li[data-conversation-id="${conversation.id}"]`)
    .getByRole('button', { name: conversation.title, exact: true }).click();
  if (mobile) await list.waitFor({ state: 'hidden' });
}
async function newChat(page) {
  await page.getByRole('complementary').getByRole('button', { name: '新建对话', exact: true }).click();
}

async function methodologyFor(answer) {
  const summary = answer.getByText('口径与数据来源', { exact: true });
  const panel = answer.getByRole('region', { name: '统计口径' });
  if (!await panel.isVisible()) await summary.click();
  await panel.waitFor();
  return panel;
}

async function download(page, answer, toolLabel, expectedRow, directory) {
  const panel = await methodologyFor(answer);
  // Each evidence disclosure owns its own export controls, even when a different chart is primary.
  const evidence = panel.locator('section[aria-label="' + toolLabel + '依据"]');
  const controls = evidence.locator('..');
  await controls.getByRole('button', { name: '查看依据' }).click();
  await evidence.getByText(/\d+ 条来源，涉及 \d+ 条结果/).waitFor();
  await evidence.getByText('条目依据', { exact: true }).click();
  await evidence.getByRole('listitem').first().locator('summary').click();
  await evidence.getByRole('listitem').first().locator('dd').first().waitFor();
  assert.doesNotMatch(await evidence.innerText(), /完整性摘要|[a-f0-9]{64}/i);
  assert.equal(await controls.getByRole('button', { name: '客户版 Excel' }).count(), 0);
  const data = await workbookDownload(page, controls.getByRole('button', { name: '内部版 Excel', exact: true }),
    expectedRow, directory);
  assert.equal(data.variant, 'internal');
  return data;
}

async function workbookDownload(page, button, expectedRow, directory) {
  const [file, response] = await Promise.all([
    page.waitForEvent('download'),
    page.waitForResponse(reply => new URL(reply.url()).pathname === api + '/export' && reply.request().method() === 'POST'),
    button.click(),
  ]);
  assert.equal(response.status(), 200);
  assert.match(response.headers()['content-type'], /spreadsheetml/);
  assert.match(file.suggestedFilename(), /\.xlsx$/i);
  const path = join(directory, 'download-' + randomUUID() + '.xlsx');
  await file.saveAs(path);
  const xlsx = require('xlsx');
  const workbook = xlsx.read(await readFile(path), { type: 'buffer' });
  assert.deepEqual(workbook.SheetNames, ['数据', '口径说明']);
  const rows = xlsx.utils.sheet_to_json(workbook.Sheets['数据'], { header: 1 });
  assert.ok(rows.slice(2).some(row => expectedRow.every(value => row.includes(value))), 'Excel 缺少预期业务数据');
  const request = response.request().postDataJSON();
  if (request.variant === 'client') {
    const content = JSON.stringify(workbook.Sheets);
    assert.ok(secretValues.every(value => !content.includes(value)));
    assert.doesNotMatch(content, /[a-f0-9]{64}|stacking_plan|lease_transactions/i);
  }
  return request;
}

async function decryptedTurn(directory, actorId, conversation, turnNumber) {
  const key = createHash('sha256').update('colliers-ai-v2/conversations/1\0').update(encryption).digest();
  const name = 'colliers-ai-v2/current/' + actorId + '/' + actorId + '/' + conversation + '/turn-'
    + String(turnNumber).padStart(2, '0') + '.json';
  const ciphertext = await readFile(join(directory, name));
  const decrypt = createDecipheriv('aes-256-gcm', key, ciphertext.subarray(0, 12));
  decrypt.setAAD(Buffer.from(name));
  decrypt.setAuthTag(ciphertext.subarray(12, 28));
  const plain = Buffer.concat([decrypt.update(ciphertext.subarray(28)), decrypt.final()]);
  assert.ok(!ciphertext.includes(Buffer.from('businessState')));
  const payload = plain[0] === 0x1f && plain[1] === 0x8b ? gunzipSync(plain) : plain;
  return JSON.parse(payload.toString('utf8'));
}

function turnId(submitted, actorId = OWNER) {
  const hash = createHash('sha256').update(JSON.stringify(['colliers-ai-v2-turn/1', actorId,
    submitted.conversationId, submitted.message.id])).digest().subarray(0, 16);
  hash[6] = (hash[6] & 15) | 128;
  hash[8] = (hash[8] & 63) | 128;
  const value = hash.toString('hex');
  return [value.slice(0, 8), value.slice(8, 12), value.slice(12, 16), value.slice(16, 20), value.slice(20)].join('-');
}

async function auditState(sql, submitted) {
  const { rows } = await sql.query('select state from private.ai_query_audit_streams where request_id=$1', [turnId(submitted)]);
  return rows[0]?.state;
}

async function attempts(sql, submitted) {
  return (await sql.query(`select attempt,state,held_nanos from private.ai_model_budget_attempts
    where request_id=$1 order by attempt`, [turnId(submitted)])).rows;
}

async function scenario(number, fn) {
  const item = report.scenarios[number - 1];
  const start = performance.now();
  try {
    if (interrupted) throw new Error(interrupted);
    await fn();
    if (interrupted) throw new Error(interrupted);
    item.status = 'passed';
    console.log('PASS [' + number + '/' + names.length + '] ' + item.name);
  } catch (error) {
    item.status = 'failed';
    report.errors.scenarios++;
    throw error;
  } finally {
    item.durationMs = Math.round(performance.now() - start);
  }
}

async function verify(db, app, gateway, browser, directory, storageDir) {
  const sql = db.setup;
  let rank, floor, recovery;
  await scenario(2, async () => {
    const before = { model: modelRequests.length, storage: storageCalls.length };
    const auditBefore = await sql.query('select count(*) as n from private.ai_query_audit_streams where actor_id=$1', [OTHER]);
    const requestStart = calls.length;
    for (const [method, path, body] of [['GET', '/conversations'], ['POST', '/conversations'],
      ['POST', '/chat', payload(undefined, prompts.basic[0])]]) {
      await rejected(apiRequest(app, null, path, method, body), 401, 'UNAUTHENTICATED');
      await rejected(apiRequest(app, denied, path, method, body), 403, 'FORBIDDEN');
    }
    // Each authenticated, refused POST records a server outcome after the response.
    // Wait for delivery before checking that no other data or tools were accessed.
    await until(() => calls.slice(requestStart).filter(event =>
      event.path === '/audit_logs' && event.method === 'POST' && event.status === 201).length >= 2,
      '拒绝访问审计');
    const requests = calls.slice(requestStart);
    const outcomes = requests.filter(event => event.path === '/audit_logs');
    assert.equal(outcomes.length, 2);
    const { rows } = await sql.query(`select target_name, details from public.audit_logs
      where user_id=$1 and request_source='server' and action_type='BUSINESS_ACCESS_DENIED'
      order by target_name`, [OTHER]);
    assert.deepEqual(rows, ['v2/ai/chat', 'v2/ai/conversations'].map(target_name => ({
      target_name, details: { operation: 'POST', outcome: 'denied', http_status: 403 },
    })));
    const probes = requests.filter(event => event.path === '/rpc/impersonation_target_v1');
    assert.equal(probes.length, 3);
    assert.ok(probes.every(event => event.method === 'GET' && event.status === 200));
    const rpcs = requests.filter(event => !probes.includes(event) && !outcomes.includes(event));
    assert.equal(rpcs.filter(event => event.path === '/rpc/ai_query_authority' && event.actor === OTHER
      && event.status === 200 && event.allowed === false).length, 3);
    assert.ok(rpcs.every(event => ['/user_roles', '/rpc/ai_query_authority'].includes(event.path)));
    assert.deepEqual(await sql.query('select count(*) as n from private.ai_query_audit_streams where actor_id=$1', [OTHER])
      .then(result => result.rows), auditBefore.rows);
    assert.deepEqual({ model: modelRequests.length, storage: storageCalls.length }, before);

    // Exercise the browser's audit upsert even when its background flush hasn't fired yet.
    const event = { event_id: randomUUID(), action_type: 'PAGE_VIEW', module: 'ai',
      origin_schema_version: 2, origin_user_id: owner.id, origin_auth_session_id: owner.sessionId };
    for (let attempt = 0; attempt < 2; attempt++) {
      const batch = await getJson(fetch(app + '/api/audit-events', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: { authorization: 'Bearer ' + owner.token, 'content-type': 'application/json' },
        body: JSON.stringify({ events: [event] }),
      }));
      assert.deepEqual(batch.accepted_event_ids, [event.event_id]);
    }
    assert.equal((await sql.query('select 1 from public.audit_logs where event_id=$1 and user_id=$2',
      [event.event_id, owner.id])).rowCount, 1);
  });

  let page;
  await scenario(3, async () => {
    page = await openPage(browser, app, gateway, owner);
    const start = modelRequests.length;
    rank = await ask(page, prompts.rank);
    const detail = await loadTurn(app, owner, rank.submitted);
    toolOutput(detail, 'search_buildings');
    toolOutput(detail, 'building_delivery');
    const result = toolOutput(detail, 'rank_buildings');
    assert.deepEqual(result.table.rows.map(row => row.entityId), [BUILDINGS[2], BUILDINGS[3], BUILDINGS[0]]);
    const ranked = modelSection(prompts.rank, '楼宇排名资料');
    assert.equal(result.modelAllowed, true);
    assert.deepEqual(ranked.table.rows.map(row => row.entityId), result.table.rows.map(row => row.entityId));
    readableTools.add('rank_buildings');
    await openDataDrawer(rank.answer);
    await cell(table(rank.answer, '楼宇排名'), 'C座').waitFor();
    assert.match(await rank.answer.innerText(), /净有效租金/);
    const client = await workbookDownload(page, rank.answer.getByRole('button', { name: '导出商业 Excel', exact: true }),
      ['C座', 160], directory);
    assert.equal(client.variant, 'client');
    assert.equal(client.evidence.digest, result.evidence[0].digest);
    assert.ok(modelRequests.length - start >= 2, 'Expected SDK tool continuation');
    const basic = await ask(page, prompts.basic);
    assert.match(await basic.answer.innerText(), /空置面积/);
    assert.ok((await loadTurn(app, owner, basic.submitted)).messages.at(-1).parts.every(part => !part.type.startsWith('tool-')));
    assert.deepEqual([report.errors.console, report.errors.page], [0, 0], 'Desktop console error or unhandled exception');
  });

  await scenario(4, async () => {
    await newChat(page);
    const trend = await ask(page, prompts.marketAndCost);
    const detail = await loadTurn(app, owner, trend.submitted);
    const metrics = toolOutput(detail, 'query_market_metrics');
    assert.ok(['CBD', '金融街'].every(name => metrics.table.rows.some(row => Object.values(row.cells)
      .some(value => value.kind === 'text' && value.value === name))));
    const chart = toolOutput(detail, 'query_market_trend').chart;
    assert.equal(chart.yUnit, 'ratio');
    const coverage = metrics.coverage;
    assert.ok(metrics.evidence.length >= 2, '季度行情应附正式覆盖依据');
    assert.deepEqual(coverage.period, q(3));
    assert.equal(coverage.formalStatus, 'insufficient_coverage');
    assert.ok(coverage.formalBuildings > 0 && coverage.formalBuildings < coverage.catalogBuildings);
    assert.equal(coverage.reference.buildings, 1);
    const cost = toolOutput(detail, 'calculate_lease_economics');
    assert.equal(cost.table.rows[0].cells.totalTermCost.value.numeric, 10800000);
    await openDataDrawer(trend.answer);
    const tabs = trend.answer.getByRole('tablist', { name: '本轮数据视图' });
    await tabs.getByRole('tab', { name: '全租期成本（1）', exact: true }).click();
    await cell(table(trend.answer, '全租期成本'), '方案甲').waitFor();
    await tabs.getByRole('tab', { name: '季度行情（2）', exact: true }).click();
    await cell(table(trend.answer, '季度行情'), '金融街').waitFor();
    await tabs.getByRole('tab', { name: '市场趋势（6）', exact: true }).click();
    const methodology = await methodologyFor(trend.answer);
    await methodology.getByText(/2026Q3 正式样本 .*覆盖不完整/).first().waitFor();
    await trend.answer.getByRole('img', { name: /空置率趋势图/ }).locator('canvas').first().waitFor();
    await page.waitForFunction(() => {
      const canvases = document.querySelectorAll('[role="img"][aria-label*="空置率趋势图"] canvas');
      return [...canvases].some(canvas => {
        const ticks = window.colliersE2eCanvasText.get(canvas);
        return ticks?.has('0%') && [...ticks].some(tick => /^[1-9]\d*%$/.test(tick)) && canvas.width > 0 && canvas.height > 0 &&
          canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data
            .some((channel, index) => index % 4 === 3 && channel > 0);
      });
    });
  });

  await scenario(5, async () => {
    await newChat(page);
    floor = await ask(page, prompts.details);
    const detail = await loadTurn(app, owner, floor.submitted);
    const leaseDetails = toolOutput(detail, 'query_transaction_records');
    const layout = toolOutput(detail, 'query_floor_info');
    const inventory = toolOutput(detail, 'search_vacant_units');
    const resolved = toolOutput(detail, 'resolve_entities');
    assert.deepEqual(resolved.table.rows.map(row => row.entityId), [BUILDINGS[0]]);
    assertLeaseProjection(prompts.details, leaseDetails, 100.25);
    assert.equal(layout.modelAllowed, false);
    assert.deepEqual(modelSection(prompts.details, '楼层资料'), { status: 'ok', floorCount: 1, registeredUnits: 2 });
    assert.equal(inventory.modelAllowed, false);
    assert.deepEqual(modelSection(prompts.details, '楼层销控'), {
      matchingBuildings: 1, displayedUnits: 1, basis: '来源快照，具体单元与连续可租待与业主确认',
    });
    observedRedactions.add('query_floor_info');
    observedRedactions.add('search_vacant_units');
    assert.equal(layout.table.rows.length, 2);
    assert.deepEqual(layout.table.rows.map(row => row.cells.floorArea.value.numeric), [1200, 1200]);
    assert.equal(inventory.table.rows.length, 1);
    assert.equal(inventory.table.rows[0].cells.unit.value, '1001');
    await cell(table(floor.answer, '单笔租赁成交'), secretValues[0]).waitFor();
    await cell(table(floor.answer, '楼层与单元分布'), '来源未核验').waitFor();
    await cell(table(floor.answer, '楼层与单元分布'), 'E2E-PRIVATE-1002').waitFor();
    await (await methodologyFor(floor.answer)).getByText('同一楼层的面积会在多个单元中重复显示，请勿逐行相加。', { exact: true }).waitFor();
    const assets = await ask(page, prompts.assets);
    const assetDetail = await loadTurn(app, owner, assets.submitted);
    const profile = toolOutput(assetDetail, 'compare_buildings');
    assert.equal(profile.table.rows[0].cells.gfaTotal.value.numeric, 12345.67);
    assert.equal(profile.modelAllowed, true);
    assertModelRedacted(prompts.assets, 'get_building_assets', toolOutput(assetDetail, 'get_building_assets'));
    await cell(table(assets.answer, '楼宇项目资料'), '合成资料_仅界面可见').waitFor();
    await setAiAccess(sql, 'role_based', true);
    try {
      const aggregatePage = await openPage(browser, app, gateway, aggregateOnly);
      for (const prompt of [prompts.summary, prompts.restrictedRecord]) {
        const summary = await ask(aggregatePage, prompt);
        const history = await loadTurn(app, aggregateOnly, summary.submitted);
        const aggregate = toolOutput(history, 'query_transaction_summary');
        assertLeaseProjection(prompt, aggregate, null);
        assert.equal(aggregate.table.rows[0].cells.area.reason, 'disclosure_threshold');
        assert.ok(!JSON.stringify(history.messages).includes(secretValues[0]));
        assert.ok(history.messages.at(-1).parts.every(part => part.type !== 'tool-query_transaction_records'));
        await openDataDrawer(summary.answer);
        await cell(table(summary.answer, '租赁成交汇总'), '—').waitFor();
        await (await methodologyFor(summary.answer)).getByText(/少于 3 条的分组不交付/).waitFor();
        await newChat(aggregatePage);
      }
      const refused = await ask(aggregatePage, prompts.restrictedHistory);
      const refusedOutput = (await loadTurn(app, aggregateOnly, refused.submitted)).messages.at(-1).parts
        .find(part => part.type === 'tool-query_transaction_summary')?.output;
      assert.equal(refusedOutput?.code, 'FORBIDDEN');
      assert.equal(modelSection(prompts.restrictedHistory, '租赁成交台账'), '当前账号无权执行此操作。');
      await aggregatePage.close();
    } finally { await setAiAccess(sql, 'admin_only', false); }
    assert.equal(report.sensitive.violations, 0);
  });

  await scenario(6, async () => {
    const data = await download(page, floor.answer, '楼层与单元分布', ['E2E-PRIVATE-1002', 713.29], directory);
    assert.equal(data.conversationId, floor.submitted.conversationId);
    await rejected(apiRequest(app, owner, '/export', 'POST', { ...data, variant: 'client' }), 403, 'FORBIDDEN');
    const { rows: [audit] } = await sql.query(`select exists(select from public.audit_logs
      where user_id=$1 and action_type='AI_ARTIFACT_DOWNLOAD' and request_source='server'
      and auth_session_id is not null and module='ai' and target_name='AI 产物文件'
      and details @> '{"operation":"export","format":"xlsx","outcome":"success"}'::jsonb) as recorded`, [OWNER]);
    assert.ok(audit.recorded, 'The Excel download must leave a server audit record');
    assert.match(data.evidence.digest, /^[0-9a-f]{64}$/);
    const digest = (data.evidence.digest[0] === '0' ? '1' : '0') + data.evidence.digest.slice(1);
    await rejected(apiRequest(app, owner, '/export', 'POST', { ...data, evidence: { ...data.evidence, digest } }),
      400, 'INVALID_EVIDENCE');
    await sql.query("update private.ai_query_grants set capabilities=array_remove(capabilities,'export:internal') where user_id=$1", [OWNER]);
    try {
      assert.equal((await loadTurn(app, owner, floor.submitted)).conversation.id, data.conversationId);
      await rejected(apiRequest(app, owner, '/export', 'POST', data), 403, 'FORBIDDEN');
    } finally { await grantQuery(db, OWNER, queryGrant); }
  });

  await scenario(7, async () => {
    const id = rank.submitted.conversationId;
    const original = await loadTurn(app, owner, rank.submitted);
    const saved = await decryptedTurn(storageDir, OWNER, id, 0);
    assert.equal(saved.user.id, rank.submitted.message.id);
    assert.equal(saved.assistant.id, original.messages[1].id);
    assert.equal(saved.businessState.tool, 'rank_buildings');
    assert.ok(saved.evidence.length >= 1 && saved.evidence.some(value => value.evidence.length));
    const start = storageCalls.length;
    await page.reload({ waitUntil: 'domcontentloaded' });
    await selectHistory(page, original.conversation);
    await question(page, prompts.rank[0]).waitFor();
    const restoredRank = answers(page).first();
    await openDataDrawer(restoredRank);
    await cell(table(restoredRank, '楼宇排名'), 'C座').waitFor();
    assert.ok(storageCalls.slice(start).some(event => event.method === 'GET' && event.path.endsWith('/' + id + '/turn-00.json')));
    const follow = await ask(page, prompts.followup);
    assert.equal(follow.submitted.conversationId, id);
    const changed = await loadTurn(app, owner, follow.submitted);
    assert.deepEqual(changed.businessState.input.period, q(1));
    assert.deepEqual(changed.businessState.input.submarkets, ['CBD']);
    assert.equal(changed.businessState.input.field, 'netEffectiveRent');
    await openDataDrawer(follow.answer);
    await cell(table(follow.answer, '楼宇排名'), 'C座').waitFor();

    const historyPath = '/conversations/' + id;
    const checkHistory = async () => {
      const { conversations } = await getJson(apiRequest(app, owner, '/conversations'));
      assert.ok(conversations.some(item => item.id === id && item.title === original.conversation.title));
      const restored = await getJson(apiRequest(app, owner, historyPath));
      assert.deepEqual(restored.messages, changed.messages);
      assert.deepEqual(restored.businessState, changed.businessState);
    };
    await setAiAccess(sql, 'role_based', true);
    try {
      assert.ok(!(await getJson(apiRequest(app, aggregateOnly, '/conversations'))).conversations.some(item => item.id === id));
      await rejected(apiRequest(app, aggregateOnly, historyPath), 404, 'NOT_FOUND');
    } finally { await setAiAccess(sql, 'admin_only', false); }
    await rejected(apiRequest(app, null, historyPath), 401, 'UNAUTHENTICATED');

    const revision = async () => (await sql.query(
      "select public.ai_query_authority($1,$1,$2)->>'permission_revision' as revision", [OWNER, owner.sessionId])).rows[0].revision;
    const previousRevision = await revision();
    await grantQuery(db, OWNER, queryGrant);
    assert.ok(previousRevision);
    assert.notEqual(await revision(), previousRevision);
    await checkHistory();

    const metricsScope = 'where building_id=$1 and record_year=2026 and record_quarter=2 and net_effective_rent is not null';
    const updated = await sql.query('update public.building_metrics set net_effective_rent=net_effective_rent+1 ' + metricsScope, [BUILDINGS[0]]);
    try {
      assert.equal(updated.rowCount, 1);
      await checkHistory();
    } finally {
      await sql.query('update public.building_metrics set net_effective_rent=net_effective_rent-1 ' + metricsScope, [BUILDINGS[0]]);
    }

    await sql.query("update auth.sessions set not_after=now() where id=$1", [owner.sessionId]);
    try {
      for (const path of [historyPath, '/conversations']) {
        const before = calls.length;
        const stored = storageCalls.length;
        await rejected(apiRequest(app, owner, path), 401, 'UNAUTHENTICATED');
        assert.deepEqual(calls.slice(before), [{ path: '/rpc/impersonation_target_v1', method: 'GET', status: 403 }]);
        assert.equal(storageCalls.length, stored, 'Expired login reached private storage');
      }
    } finally { await sql.query('update auth.sessions set not_after=null where id=$1', [owner.sessionId]); }

    await sql.query("update private.ai_query_grants set capabilities=array_remove(capabilities,'query:catalog') where user_id=$1", [OWNER]);
    const count = storageCalls.length;
    try {
      await rejected(apiRequest(app, owner, historyPath), 403, 'FORBIDDEN');
      await rejected(apiRequest(app, owner, '/conversations'), 403, 'FORBIDDEN');
      assert.equal(storageCalls.length, count, 'Revoked account reached private storage');
    } finally {
      await grantQuery(db, OWNER, queryGrant);
    }
    await checkHistory();
  });

  await scenario(8, async () => {
    await newChat(page);
    recovery = await ask(page, prompts.basic);
    await promptInput(page).fill(prompts.budget[0]);
    // A provider outage preserves access to the workspace. A global pause rejects the entire request (scenario 1).
    await sql.query("update private.ai_control_state set disabled_providers=array['deepseek'],revision=gen_random_uuid() where singleton");
    try {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.getByText('AI 助手暂时无法回答。', { exact: true }).waitFor();
      await question(page, prompts.basic[0]).waitFor();
      assert.equal(await promptInput(page).inputValue(), prompts.budget[0]);
      assert.ok(await composerButton(page, '发送').isDisabled());
      assert.equal((await getJson(apiRequest(app, owner, '/status'))).model.available, false);
    } finally {
      await sql.query("update private.ai_control_state set disabled_providers='{}',revision=gen_random_uuid() where singleton");
    }
    // Leave a positive remainder below one request's reservation. An already exhausted budget fails at admission.
    const { rows: [today] } = await sql.query(`select coalesce(max(held_nanos), 0) as held_nanos from private.ai_model_budget_totals
      where scope='global' and period='day' and starts_on=(now() at time zone 'Asia/Shanghai')::date`);
    await controlVersion(sql, { kind: 'hard', dailyUsd: (Number(today.held_nanos) + 100) / 1e9 });
    try {
      await page.getByRole('button', { name: '重新检查', exact: true }).click();
      await page.getByText('AI 助手暂时无法回答。', { exact: true }).waitFor({ state: 'hidden' });
      const before = modelRequests.length;
      const deniedTurn = await send(page, prompts.budget[0]);
      await page.getByRole('alert').getByText('暂时无法继续查询，请稍后重试或缩小范围。', { exact: true }).waitFor();
      const reservation = calls.find(event => event.requestId === turnId(deniedTurn) && event.action === 'reserve');
      assert.deepEqual([reservation?.status, reservation?.allowed, reservation?.reason], [200, false, 'global_daily']);
      assert.equal(modelRequests.length, before);
      assert.deepEqual(await attempts(sql, deniedTurn), []);
      assert.equal((await loadTurn(app, owner, deniedTurn)).messages.length, 2);
    } finally {
      await controlVersion(sql);
    }
  });

  await scenario(9, async () => {
    const cancelled = await send(page, prompts.cancel[0]);
    const request = await until(() => modelRequests.find(entry => entry.text === prompts.cancel[0]), '模型开始生成');
    if (!liveKey) await answers(page).last().getByText(prompts.cancel[2].slice(0, 8), { exact: true }).waitFor();
    const runningReplay = await apiRequest(app, owner, '/chat', 'POST', cancelled);
    assert.equal(runningReplay.status, 409);
    assert.deepEqual([(await runningReplay.json()).error.retryNewAttempt, (await attempts(sql, cancelled)).length], [undefined, 1]);
    await composerButton(page, '停止').click();
    await page.getByText('已停止生成。', { exact: true }).waitFor();
    await until(() => request.cancelled, '模型 HTTP 连接已取消');
    await until(async () => await auditState(sql, cancelled) === 'cancelled', '数据库取消终态');
    assert.ok((await loadTurn(app, owner, cancelled)).messages.every(message => message.id !== cancelled.message.id));
    assert.equal((await attempts(sql, cancelled)).length, 1, 'cancelled attempts count');

    // One click probes the original ID, then submits the unchanged question under a new ID only with a terminal receipt.
    replayConflictPages.add(page);
    let replacement;
    try {
      const [confirmation, newResponse] = await Promise.all([
        page.waitForResponse(response => chatPath(response.url()) && response.status() === 409
          && response.request().postDataJSON()?.message?.id === cancelled.message.id)
          .then(async response => (await response.json()).error),
        page.waitForResponse(response => chatPath(response.url()) && response.status() === 200
          && response.request().postDataJSON()?.message?.id !== cancelled.message.id),
        composerButton(page, '重试').click(),
      ]);
      assert.equal(confirmation.retryNewAttempt, true);
      replacement = newResponse.request().postDataJSON();
      assert.equal(replacement.message.id, confirmation.retryMessageId);
      assert.deepEqual(replacement.message.parts, cancelled.message.parts);
      assert.equal(replacement.conversationId, cancelled.conversationId);
      await until(async () => await promptInput(page).inputValue() === '', '取消后原样重试落盘');
    } finally { replayConflictPages.delete(page); }
    const afterCancel = await loadTurn(app, owner, replacement);
    assert.equal(afterCancel.messages.filter(message => message.id === cancelled.message.id).length, 0);
    assert.equal(afterCancel.messages.filter(message => message.id === replacement.message.id).length, 1);
    assert.equal(await auditState(sql, replacement), 'succeeded');
    assert.equal((await attempts(sql, cancelled)).length, 1, 'original cancellation executed once');
    assert.equal((await attempts(sql, replacement)).length, 1, 'confirmed retry executed once');


    // Real Next.js completes the request and saves it. Only client delivery
    // drops, so the browser automatically recovers exactly the original turn.
    let disconnectError;
    await page.route('**' + api + '/chat', async route => {
      try {
        const response = await route.fetch({ maxRedirects: 0, timeout: 45000 });
        receipt(frames(await response.text()), route.request().postDataJSON());
        report.errors.simulatedDisconnects++;
      } catch (error) { disconnectError = error; }
      await route.abort('connectionreset');
    }, { times: 1 });
    const retried = await send(page, prompts.retry[0]);
    await until(async () => await promptInput(page).inputValue() === '', '断线后自动回读成功');
    await question(page, prompts.retry[0]).waitFor();
    await answers(page).last().waitFor();
    if (disconnectError) throw disconnectError;
    assert.equal(report.errors.simulatedDisconnects, 1, 'simulatedDisconnects count');
    assert.equal(await page.locator('main').getByRole('alert').count(), 0, '断线自动恢复后不应显示报错');
    assert.equal(modelRequests.filter(entry => entry.text === prompts.retry[0]).length, 1);
    const duplicate = () => apiRequest(app, owner, '/chat', 'POST', retried);
    await Promise.all([rejected(duplicate(), 409, 'CONFLICT'), rejected(duplicate(), 409, 'CONFLICT')]);
    assert.equal(modelRequests.filter(entry => entry.text === prompts.retry[0]).length, 1);
    assert.equal(await auditState(sql, retried), 'succeeded');
    const billed = await attempts(sql, retried);
    assert.equal(billed.length, 1);
    assert.equal(billed[0].state, 'provider_reported');
    assert.ok(Number(billed[0].held_nanos) > 0);
    const detail = await loadTurn(app, owner, retried);
    assert.equal(detail.messages.filter(message => message.id === retried.message.id).length, 1);
    assert.equal(detail.messages.length, 6);
  });

  await scenario(10, async () => {
    await newChat(page);
    const target = await ask(page, prompts.floor);
    const destination = (await loadTurn(app, owner, target.submitted)).conversation;
    const previous = (await loadTurn(app, owner, recovery.submitted)).conversation;
    const mobile = await openPage(browser, app, gateway, owner, true);
    await selectHistory(mobile, previous, true);
    await question(mobile, prompts.retry[0]).waitFor();
    await selectHistory(mobile, destination, true);
    const answer = answers(mobile).last();
    const region = table(answer, '楼层与单元分布');
    await region.waitFor();
    const threadTitle = mobile.locator('h1').filter({ hasText: destination.title });
    await threadTitle.waitFor({ state: 'attached' });
    await threadTitle.waitFor({ state: 'hidden' });
    await question(mobile, prompts.floor[0]).waitFor();
    assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth
      && document.querySelector('main').scrollWidth <= innerWidth));
    assert.ok(await region.evaluate(element => {
      element.scrollLeft = 80;
      const scrolls = element.scrollLeft > 0 && element.scrollWidth > element.clientWidth;
      element.scrollLeft = 0;
      return scrolls;
    }));
    await download(mobile, answer, '楼层与单元分布', ['E2E-PRIVATE-1002', 713.29], directory);
    assert.deepEqual([...coveredTools].sort(), ['building_delivery', 'calculate_lease_economics', 'compare_buildings', 'get_building_assets',
      'query_floor_info', 'query_market_metrics', 'query_market_trend', 'query_transaction_records',
      'query_transaction_summary', 'rank_buildings', 'resolve_entities', 'search_buildings', 'search_vacant_units']);
    assert.equal(report.sensitive.violations, 0);
    assert.deepEqual([report.errors.console, report.errors.page, report.errors.gateway, report.errors.model], [0, 0, 0, 0]);
  });
}

let interrupted;
const stop = signal => { interrupted ??= signal; };
const onInt = () => stop('SIGINT');
const onTerm = () => stop('SIGTERM');
process.on('SIGINT', onInt);
process.on('SIGTERM', onTerm);
let output;
let step = '前置检查';
try {
  output = await reportPath();
  const build = JSON.parse(await readFile(join(root, '.next/app-path-routes-manifest.json'), 'utf8'));
  for (const path of ['/ai', ...['/status', '/chat', '/conversations', '/conversations/[id]', '/export'].map(route => api + route)]) {
    assert.ok(Object.values(build).includes(path), '.next 缺少 ' + path + '，需提供包含阶段 1 的生产构建');
  }
  report.buildId = (await readFile(join(root, '.next/BUILD_ID'), 'utf8')).trim();
  const postgrest = await binary('postgrest', process.env.POSTGREST_PATH, ['/opt/homebrew/bin/postgrest']);
  if (useCiPg) {
    assert.equal(process.env.GITHUB_ACTIONS, 'true', '仅可在 GitHub Actions 使用分配的 PG17 服务');
    const port = Number(process.env.LEASE_TEST_PG_PORT);
    assert.ok(Number.isInteger(port) && port > 0 && port <= 65535, 'CI 缺少 PG17 服务端口');
  } else await binary('initdb', undefined, ['/opt/homebrew/opt/postgresql@17/bin/initdb', '/opt/homebrew/bin/initdb']);
  const chromePath = process.env.PERF_BROWSER_EXECUTABLE
    ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const executablePath = !opsMode && (process.env.PERF_BROWSER_EXECUTABLE || !process.env.PERF_BROWSER_CHANNEL)
    ? await binary('Chrome', chromePath) : undefined;
  const directory = await mkdtemp(join(root, '.colliers-ai-v2-e2e-'));
  cleanup.push({ name: '临时目录', close: () => rm(directory, { recursive: true, force: true }) });
  const storageDir = join(directory, 'objects');
  const preloadPath = join(directory, 'transport.cjs');
  await writeFile(preloadPath, preload, { mode: 0o600 });

  // Playwright's own profile and artifact directories also belong to the run.
  const oldTemp = process.env.TMPDIR;
  process.env.TMPDIR = directory;
  cleanup.push({ name: 'TMPDIR', close: () => {
    if (oldTemp === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = oldTemp;
  } });
  const env = { PATH: process.env.PATH ?? '/usr/bin:/bin', TMPDIR: directory, LANG: 'C',
    LC_ALL: 'C', NODE_USE_ENV_PROXY: '0' };

  step = 'PG17 和阶段 1 夹具';
  const pgPort = useCiPg ? Number(process.env.LEASE_TEST_PG_PORT) : await startPostgres(directory, env);
  const db = await createAiQueryTestDatabase();
  cleanup.push({ name: '测试数据库', close: () => db.close() });
  report.postgres = db.version;
  await seed(db);
  if (homeMode) {
    await db.setup.query(await migrations('20261115173338_ai_query_own_history.sql'));
    await db.setup.query(`create table public.messages(id uuid primary key,created_at timestamptz);
      create table public.message_notifications(message_id uuid,read_at timestamptz,created_at timestamptz);
      create table public.notices(id uuid primary key,updated_at timestamptz,updated_by text,content text,is_active boolean);
      grant select on public.messages,public.message_notifications,public.notices to authenticated`);
    await db.setup.query("update public.user_roles set full_name='林岚',chinese_name='林岚' where user_id=$1", [OWNER]);
  }
  if (opsMode) await db.setup.query(await migrations('20261203010000_ai_operations_rollup.sql'));
  if (usePitchFixture) await installPitchHandoffFixture(db.setup);
  await installScopedBrowserAuthority(db.setup, { pitch: usePitchFixture });
  if (usePitchFixture) {
    await installCurrentPitchPermissions(db.setup);
    await installPitchArchive(db.setup);
  } else await installNonPitchDrafts(db.setup);
  // NotificationBell only reads the empty synthetic inbox. Keep writes unavailable.
  if (homeMode) await db.setup.query(`create function public.user_inbox_v1(p_id uuid,p_all boolean)
    returns jsonb language plpgsql security invoker set search_path='' as $$
    begin
      if p_id is not null or p_all is distinct from false or private.has_unified_permission('business_read') is not true
        then raise exception 'INBOX_DENIED' using errcode='42501'; end if;
      return '{"unreadCount":0,"notifications":[]}';
    end $$;
    revoke all on function public.user_inbox_v1(uuid,boolean) from public,anon,service_role;
    grant execute on function public.user_inbox_v1(uuid,boolean) to authenticated`);
  await installCurrentReaders(db.setup);
  await controlVersion(db.setup);

  step = 'PostgREST、兼容网关与模型端';
  const rest = await startPostgrest(db, pgPort, postgrest, env);
  const gateway = await startGateway(db, rest, storageDir);
  const model = await startModel();
  assert.ok(!interrupted, interrupted);

  step = '统一角色与模块权限';
  const boot = flags => startNext(gateway, model, env, preloadPath, flags);
  const configure = (mode, editorEnabled) => setAiAccess(db.setup, mode, editorEnabled);
  const standard = await boot();
  await scenario(1, async () => {
    async function checkEnabled(account) {
      const status = await getJson(apiRequest(standard.app, account, '/status'));
      assert.deepEqual([status.enabled, status.rollout, status.model.available], [true, 'global', true]);
    }
    async function checkBlocked(app, account) {
      await rejected(apiRequest(app, account, '/status'), 403, 'FORBIDDEN');
      await rejected(apiRequest(app, account, '/conversations'), 403, 'FORBIDDEN');
      await rejected(apiRequest(app, account, '/chat', 'POST', payload(undefined, prompts.basic[0])), 403, 'FORBIDDEN');
    }
    const config = (account, editorAi) => fetch(standard.app + '/api/system-config', {
      method: editorAi === undefined ? 'GET' : 'PATCH', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { authorization: 'Bearer ' + account.token, 'content-type': 'application/json', origin: standard.app },
      body: editorAi === undefined ? undefined : JSON.stringify({ editorAi }),
    });
    const { config: defaults } = await getJson(config(owner));
    assert.equal(defaults.module_flags.ai_entry, 'admin_only');
    assert.deepEqual(['admin', 'editor', 'viewer'].map(role => defaults.role_ai_policy[role].ai_chat), [true, false, false]);
    await checkEnabled(owner);
    await checkBlocked(standard.app, aggregateOnly);
    await checkBlocked(standard.app, viewer);
    assert.equal((await config(aggregateOnly, true)).status, 403);
    try {
      assert.equal((await getJson(config(owner, true))).success, true);
      const { config: opened } = await getJson(config(aggregateOnly));
      assert.deepEqual([opened.module_flags.ai_entry, opened.role_ai_policy.editor.ai_chat], ['role_based', true]);
      await checkEnabled(aggregateOnly);
      await checkBlocked(standard.app, viewer);
      assert.equal((await getJson(config(owner, false))).success, true);
      await checkBlocked(standard.app, aggregateOnly);
      await configure('off', true);
      await checkBlocked(standard.app, owner);
      await checkBlocked(standard.app, aggregateOnly);
      assert.equal((await config(owner, true)).status, 409);
    } finally { await configure('admin_only', false); }
    await db.setup.query('update private.ai_control_state set paused=true where singleton');
    try { await checkBlocked(standard.app, owner); }
    finally { await db.setup.query('update private.ai_control_state set paused=false where singleton'); }
    const emergency = await boot({ COLLIERS_AI_V2_PAUSED: 'true' });
    try { await checkBlocked(emergency.app, owner); }
    finally { await emergency.close(); }
    await checkEnabled(owner);
    assert.equal(modelRequests.length + storageCalls.length, 0);
  });
  if (homeMode || opsMode) await standard.close();

  if (homeMode) {
    const { verifyHomeMigration } = await import('./colliers-ai-home-scenarios.mjs');
    const { chromium } = require(process.env.PERF_PLAYWRIGHT_MODULE || 'playwright-core');
    const browser = await chromium.launch({ headless: true, env, downloadsPath: directory,
      ...(executablePath ? { executablePath } : { channel: process.env.PERF_BROWSER_CHANNEL === 'chromium'
        ? undefined : process.env.PERF_BROWSER_CHANNEL }) });
    cleanup.push({ name: 'Chrome', close: () => browser.close() });
    report.chrome = browser.version();
    const port = await randomPort();
    await scenario(2, () => verifyHomeMigration({
      boot: flags => startNext(gateway, model, env, preloadPath, flags, port),
      pageFor: (app, account) => openPage(browser, app, gateway, account, false, '/'),
      owner, other: aggregateOnly, building: BUILDINGS[0], ask, basic: prompts.basic,
      mapProfile: prompts.mapProfile, mapRank: prompts.mapRank, assertModelRedacted, sql: db.setup,
    }));
    assert.equal(report.sensitive.violations, 0);
    assert.equal(report.errors.page, 0);
  } else if (opsMode) {
    const { verifyDelivery, verifyRollout, verifyPrompts, promptDisclosure } = await import('./operations/scenarios.mjs');
    await scenario(2, () => verifyDelivery(db.setup, gateway, serviceKey, owner.id));
    await scenario(3, () => verifyRollout(boot, owner, aggregateOnly, denied, apiRequest, db.setup, configure));
    if (!skipPromptfoo) {
      await scenario(4, async () => {
        const { app } = await boot(promptDisclosure);
        await configure('role_based', true);
        try { await verifyPrompts(app, directory, owner, aggregateOnly, denied); }
        finally { await configure('admin_only', false); }
        assert.equal(report.sensitive.violations + report.errors.gateway + report.errors.model, 0);
      });
    } else {
      assert.equal(report.sensitive.violations + report.errors.gateway + report.errors.model, 0);
    }
  } else {
    step = 'Next.js 与 Chrome';
    const { app } = standard;
    const { chromium } = require(process.env.PERF_PLAYWRIGHT_MODULE || 'playwright-core');
    const browser = await chromium.launch({ headless: true, env, downloadsPath: directory,
      ...(executablePath ? { executablePath } : { channel: process.env.PERF_BROWSER_CHANNEL === 'chromium'
        ? undefined : process.env.PERF_BROWSER_CHANNEL }) });
    cleanup.push({ name: 'Chrome', close: () => browser.close() });
    report.chrome = browser.version();
    if (pitchMode) {
      await scenario(2, async () => {
        const page = await openPage(browser, app, gateway, owner);
        const rankTurn = await ask(page, prompts.rank);
        await verifyPitchHandoff({ sql: db.setup, page, rankTurn, app, owner,
          marketTurn: () => ask(page, prompts.market), leaseTurn: async () => {
            const turn = await ask(page, prompts.summary);
            const output = toolOutput(await loadTurn(app, owner, turn.submitted), 'query_transaction_summary');
            assertLeaseProjection(prompts.summary, output, 100.25);
            return turn;
          } });
        assert.equal(report.errors.page + report.errors.gateway + report.errors.model + report.sensitive.violations, 0);
      });
    } else await verify(db, app, gateway, browser, directory, storageDir);
  }
} catch (error) {
  if (!report.errors.scenarios) report.errors.setup++;
  const failed = report.scenarios.find(item => item.status === 'failed');
  console.error('FAIL ' + (failed ? '[' + failed.number + '/' + names.length + '] ' + failed.name : step) + ' · ' + error.message);
  process.exitCode = 1;
} finally {
  for (const resource of cleanup.reverse()) {
    try { await resource.close(); }
    catch (error) {
      report.errors.cleanup++;
      console.error('FAIL 清理 ' + resource.name + ' · ' + (error.code ?? error.name));
      process.exitCode = 1;
    }
  }
  report.tools = [...coveredTools].sort();
  report.sensitive.readableTools = [...readableTools].sort();
  report.sensitive.redactedTools = [...observedRedactions].sort();
  report.sensitive.status = report.sensitive.violations ? 'failed'
    : report.scenarios[opsMode ? names.length - 1 : (pitchMode || homeMode) ? 1 : 4]?.status === 'passed' ? 'passed'
      : report.sensitive.requestsScanned ? 'incomplete' : 'not_run';
  if (interrupted) process.exitCode = interrupted === 'SIGINT' ? 130 : 143;
  report.status = process.exitCode ? 'failed' : 'passed';
  process.off('SIGINT', onInt);
  process.off('SIGTERM', onTerm);
  if (output) {
    try {
      const file = await open(output, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o600);
      try { await file.writeFile(JSON.stringify(report, null, 2) + '\n'); }
      finally { await file.close(); }
    } catch (error) {
      console.error('FAIL 写入验收 JSON · ' + (error.code ?? error.name));
      process.exitCode = 1;
    }
  }
}
