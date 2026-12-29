/**
 * Host: node scripts/verification/colliers-ai-v2-knowledge-e2e.mjs
 * Needs PG17 with pgvector 0.8+, PostgREST, Chrome/Playwright and the current
 * env-free (example.supabase.co) Next production build. No live service keys.
 * PERF_PLAYWRIGHT_MODULE, PERF_BROWSER_EXECUTABLE and POSTGREST_PATH work as in stage 1.
 * Optional COLLIERS_AI_V2_KNOWLEDGE_{REPORT,PREVIEW_DIR} retain measured evidence.
 */
import assert from 'node:assert/strict';
import { installCoreAuditFixture } from './core-audit-fixture.mjs';
import { spawn, execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, link, mkdtemp, mkdir, open, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { OWNER, OTHER, ADMIN, VIEWER } from '../../supabase/tests/lease-change-history/database.mjs';
import { installNonPitchDrafts } from '../../supabase/tests/workspace-audit/auth-fixture.mjs';
import { installScopedBrowserAuthority, section } from '../../supabase/tests/ai-query-authority/unified-fixture.mjs';
import { createAiQueryTestDatabase, grantQuery, SESSION } from '../../supabase/tests/ai-query-authority/database.mjs';
import { addSnapshotFixture, BUILDINGS } from '../../supabase/tests/ai-query-authority/snapshot-fixture.mjs';
import { installAi5QuarterlyFixture } from '../../supabase/tests/ai-query-authority/ai5-fixture.mjs';
import { loadAuditPrerequisites } from '../../supabase/tests/ai-admin-only/database.mjs';
import { installLeaseResearchFixture } from '../../supabase/tests/ai-lease-research/fixture.mjs';
import { installBusinessFixture } from '../../supabase/tests/ai-business-research/fixture.mjs';
import { installKnowledgeFixture, seedDocument, sha } from '../../supabase/tests/ai-knowledge-retrieval/fixture.mjs';

import { loadKnowledgeIndexer } from '../sales-materials/sync-knowledge-index.mjs';
import { PDFDocument } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { Document, Packer, Paragraph } from 'docx';
import * as XLSX from 'xlsx';
import { createClient } from '@supabase/supabase-js';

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
const serviceKey = 'sb_secret_' + randomBytes(32).toString('base64url');
const modelId = 'deepseek-flash';
const embeddingOrigin = process.env.COLLIERS_KNOWLEDGE_E2E_BGE_URL ?? '';
if (embeddingOrigin) {
  const endpoint = new URL(embeddingOrigin);
  assert.ok(endpoint.protocol === 'https:' && endpoint.hostname === host && endpoint.port &&
    endpoint.origin === embeddingOrigin, 'BGE 验收只允许本机 HTTPS 端口');
}
const materialBucket = 'building-sales-materials';
const migrations = file => readFile(join(root, 'supabase/migrations', file), 'utf8');
const cleanup = [];
const writesByDocument = new Map();
const originalReadsByDocument = new Map();
const report = { model: 'local-sse', gates: [], samples: [], citations: { checked: 0, originals: 0 },
  privacy: { requests: 0, authorizedReplies: 0, violations: 0 }, browsers: [],
  errors: { console: 0, page: 0, gateway: 0, model: 0, cleanup: 0 } };
let interrupted;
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
const denied = actor(OTHER, randomUUID(), 'editor');
const limited = actor(ADMIN, randomUUID(), 'limited');
const indexer = actor(VIEWER, randomUUID(), 'indexer');
const actors = [owner, denied, limited, indexer];

function insideRoot(file) {
  const rel = relative(root, file);
  assert.ok(rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('../') && !rel.split('/').includes('.git'),
    '报告必须写在仓库工作区内');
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

async function seed(db) {
  const sql = db.setup;
  const apply = async file => sql.query(await migrations(file));
  await sql.query(`alter table public.user_roles add column full_name text, add column email text,
    add column session_id uuid, add column phone text;
    grant select on public.user_roles to service_role;`);
  for (const { id, sessionId, session } of actors) {
    await sql.query('update public.user_roles set role=$4,full_name=chinese_name,email=$2,session_id=$3 where user_id=$1',
      [id, session.user.email, sessionId, id === denied.id ? 'editor' : 'admin']);
  }
  for (const { id, sessionId } of [denied, limited, indexer]) {
    await sql.query('insert into auth.sessions(id,user_id) values($1,$2)', [sessionId, id]);
  }
  await installCoreAuditFixture(sql);
  await loadAuditPrerequisites(db);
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
    '20261202200000_ai_knowledge_citations.sql', '20261203143500_ai_knowledge_pending_sync.sql']) await apply(migration);

  await sql.query("alter role service_role bypassrls; update private.ai_query_control set enabled=true");
  await sql.query("insert into storage.buckets(id,name,public) values($1,$1,false)", [bucket]);
  const buckets = await sql.query("select id from storage.buckets where id=any($1) and public=false", [[bucket, materialBucket]]);
  assert.equal(buckets.rowCount, 2);
  for (const account of [owner, denied, indexer]) await grantQuery(db, account.id);
  await grantQuery(db, ADMIN, { allSubmarkets: false, submarkets: ['CBD'], allBuildings: false, buildingIds: [BUILDINGS[0]] });
  for (const [i, [name, market, aliases]] of buildings.entries()) {
    assert.equal((await sql.query('update public.buildings set name=$2,submarket=$3,former_names=$4 where id=$1',
      [BUILDINGS[i], name, market, JSON.stringify(aliases)])).rowCount, 1);
  }
  const extensions = (await sql.query("select extname,extversion from pg_extension where extname in ('vector','pg_trgm')")).rows;
  report.extensions = Object.fromEntries(extensions.map(row => [row.extname, row.extversion]));
  const [major, minor] = report.extensions.vector.split('.').map(Number);
  assert.ok(major > 0 || major === 0 && minor >= 8, 'pgvector 0.8+ required for iterative HNSW scans');
  assert.ok(report.extensions.pg_trgm);
  for (const schema of ['private', 'public']) {
    const signature = schema + '.ai_knowledge_pending_sync_documents(uuid,uuid,uuid,text,text,jsonb,int)';
    const { rows } = await sql.query(`select role,has_function_privilege(role,$1,'EXECUTE') allowed
      from unnest(array['anon','authenticated','service_role']) as roles(role)`, [signature]);
    assert.deepEqual(rows.map(row => row.allowed), [false, false, true]);
  }
  const indexes = await sql.query(`select am.amname, pg_get_indexdef(i.indexrelid) ddl from pg_index i
    join pg_class c on c.oid=i.indexrelid join pg_am am on am.oid=c.relam
    where i.indrelid='private.ai_knowledge_chunk_embeddings'::regclass and i.indisvalid and i.indisready`);
  for (const [method, op] of [['hnsw', 'vector_cosine_ops'], ['gin', 'gin_trgm_ops']]) {
    assert.ok(indexes.rows.some(row => row.amname === method && row.ddl.includes(op)), '缺少有效索引 ' + method);
  }
}
async function installKnowledgeAuthority(sql) {
  await installScopedBrowserAuthority(sql);
  const unified = await migrations('20261215060000_unified_system_config_and_role_permissions.sql');
  const ledger = await migrations('20261215123000_phase2_buildings_media_and_kb_ledger.sql');
  const formal = await migrations('20261215160000_colliers_ai_formal_knowledge.sql');
  const defaults = await migrations('20261216010000_rls_unify_and_kb_default.sql');
  await sql.query(section(unified, 'create or replace function private.ai_control_runtime', '-- Lease review RPCs'));
  await sql.query(section(unified, '-- Exclude authorization and Markdown sidecar metadata', '-- Never accept a role'));
  await sql.query(section(unified, '-- document_ids is now derived', 'create or replace function private.ai_business_research_snapshot'));
  await sql.query(await migrations('20261215080000_knowledge_markdown_priority.sql'));
  await sql.query(section(ledger, 'alter table public.building_sales_materials', 'create or replace function public.admin_ledger_read_v1'));
  await sql.query(section(defaults, 'alter table public.building_sales_materials alter column ai_visibility', '-- Service-only readers'));
  await sql.query(section(formal, '-- The existing private classification ACL', '-- Retain the existing RPC ACL'));
  await sql.query(`do $migration$
    declare definition text; prior text;
    begin
    ${section(formal, "definition := pg_get_functiondef('private.ai_knowledge_pending_sync_documents", '-- Explicit admin requests')}
    end $migration$;`);
}

async function controlVersion(sql) {
  const model = { id: 'stage-2-deepseek', provider: 'deepseek', model: modelId, name: 'Stage 2 synthetic',
    enabled: true, verification: 'verified', verifiedAt: new Date().toISOString(), tools: true, structured: true,
    streaming: true, reasoning: null, continuation: false, contextLimit: null, outputLimit: null,
    inputRate: 0.3, cachedInputRate: null, outputRate: 1.2, currency: 'USD', priceSource: 'synthetic fixture', priceDate: '2026-11-25' };
  const limits = { tokens: 60000, usd: 0.25, outputTokens: 1800, timeoutMs: 18000, attempts: 6, tools: 10 };
  const config = { protocol: 'ai-control-config/1', modes: Object.fromEntries(['quick', 'professional', 'deep']
    .map(mode => [mode, { model: model.id, fallback: null,
      limits: mode === 'quick' ? { ...limits, attempts: 4, tools: 4 } : limits }])), purposes: { semantic_intent: null, synthesis: null },
  budget: { kind: 'observe', dailyUsd: 1, monthlyUsd: 10, testDailyUsd: 0, warningPercent: [85],
    providerLimits: { deepseek: null, openai: null }, modelLimits: {} }, disabledTools: [] };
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
    PGRST_DB_SCHEMAS: 'public', PGRST_DB_EXTRA_SEARCH_PATH: 'public,extensions',
    PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: secret,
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

async function authenticate(sql, token) {
  const account = actors.find(candidate => candidate.token === token);
  if (!account || account.session.expires_at * 1000 <= Date.now()) return;
  const valid = await sql.query(`select 1 from auth.sessions s join auth.users u on u.id=s.user_id
    where s.id=$1 and u.id=$2 and (s.not_after is null or s.not_after>now()) and u.deleted_at is null
    and (u.banned_until is null or u.banned_until<=now())`, [account.sessionId, account.id]);
  return valid.rowCount === 1 ? account : undefined;
}

async function proxyRest(req, res, url, token, data) {
  const headers = { ...req.headers, host: url.host, authorization: 'Bearer ' + token };
  for (const name of ['connection', 'apikey', 'origin', 'transfer-encoding', 'content-length', 'accept-encoding']) delete headers[name];
  if (data.length) headers['content-length'] = data.length;
  await new Promise((done, reject) => {
    const upstream = httpRequest(url, { method: req.method, headers, signal: AbortSignal.timeout(10000) }, response => {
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
  if (path.startsWith(materialBucket + '/')) {
    const key = path.slice(materialBucket.length + 1);
    const doc = docs.find(doc => doc.path === key || doc.markdownPath === key);
    if (!doc) return missing();
    const original = doc.path === key;
    const file = join(directory, materialBucket, key);
    if (req.method === 'POST') {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, await readBody(req), { flag: 'wx', mode: 0o600 });
      return json(res, 200, { Key: path, Id: doc.id });
    }
    if (req.method !== 'GET' || !await exists(file)) return missing();
    if (original) originalReadsByDocument.set(doc.id, (originalReadsByDocument.get(doc.id) ?? 0) + 1);
    res.writeHead(200, { 'content-type': original ? doc.mime : 'text/markdown' });
    return res.end(await readFile(file));
  }
  if (!path.startsWith(bucket + '/')) return missing();
  const key = decodeURIComponent(path.slice(bucket.length + 1));
  assert.match(key, objectPattern);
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

      return storage(req, res, path.slice('/storage/v1/object/'.length), directory);
    }
    if (!path.startsWith('/rest/v1/')) return json(res, 404, { message: 'Unknown fixture endpoint' });
    const target = new URL(postgrest);
    target.pathname = path.slice('/rest/v1'.length);
    target.search = url.search;
    const identity = service ? undefined : await authenticate(db.setup, token);
    if (!service && !identity) return json(res, 401, { message: 'Invalid session' });
    const data = await readBody(req);
    if (target.pathname === '/rpc/ai_knowledge_upsert_chunk_embeddings') {
      const { p_document_id: id, p_chunks: chunks } = JSON.parse(data);
      if (Array.isArray(chunks)) writesByDocument.set(id, (writesByDocument.get(id) ?? 0) + 1);
    }
    return proxyRest(req, res, target, service ? claims() : token, data);
  }, 'gateway');
  return listen(server);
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
  } else if (process.env.KNOWLEDGE_EMBEDDING_API_URL && url.origin === process.env.KNOWLEDGE_EMBEDDING_API_URL && url.pathname === '/embeddings') {
    target = url;
  } else if (url.origin !== gateway.origin && url.origin !== app.origin) {
    throw new Error('Unexpected network destination in Colliers AI E2E');
  }
  return original(input instanceof Request ? new Request(target, input) : target, { ...init, redirect: 'error' });
};
`;

async function startNext(gateway, model, env, preloadPath) {
  const port = await randomPort();
  const app = originFor(port);
  const proc = child('Next.js', process.execPath, ['--require', preloadPath, require.resolve('next/dist/bin/next'),
    'start', '-H', host, '-p', String(port)], {
    ...env, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1',
    NEXT_PUBLIC_SUPABASE_URL: gateway, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic',
    SUPABASE_SECRET_KEY: serviceKey, E2E_GATEWAY: gateway, E2E_MODEL: model, E2E_APP: app,
    AI_QUERY_AUDIT_KEY_ID: 'colliers-ai-v2-e2e', AI_QUERY_AUDIT_ENCRYPTION_KEY: encryption.toString('hex'),
    AI_QUERY_AUDIT_DIGEST_KEY: bytes(32),
    DEEPSEEK_API_KEY: 'synthetic-model-transport', DEEPSEEK_API_BASE_URL: deepSeekOrigin, OPENAI_API_KEY: '',
    KNOWLEDGE_EMBEDDING_API_URL: embeddingOrigin, KNOWLEDGE_EMBEDDING_API_KEY: '',
    ...(embeddingOrigin ? { NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS } : {}),
  });
  await ready(app + '/ai', proc);
  return { app, close: proc.close };
}

function apiRequest(app, account, path, method = 'GET', body) {
  return fetch(app + api + path, { method, redirect: 'error', signal: AbortSignal.timeout(45000),
    headers: { authorization: 'Bearer ' + account.token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body) });
}

async function getJson(response, status = 200) {
  const reply = await response;
  const data = await reply.json();
  assert.equal(reply.status, status, 'Unexpected API result: ' + (data.error?.code ?? reply.status));
  return data;
}

// Fixed ground truth. Every page, paragraph or sheet row contains a private canary.
const buildings = [
  ['辰光中心', 'CBD', ['晨曦大厦', 'Dawn Tower', 'DTC']],
  ['汇泽大厦', '金融街', ['汇银中心', 'HZC']],
  ['望京澄园', '望京', ['澄园商务中心', 'CY Park']],
  ['北岸科创楼', '上地', ['北岸园区']],
];
const mimeTypes = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
const docs = [
  ['spec', 0, '辰光中心楼书与垂直交通参数', 'pdf', [
    ['低区客梯六部，分早高峰与平峰两种调度。', '消防梯独立运行，货运预约不占用客梯。'],
    ['标准层结构层高四米二，吊顶完成后的室内净高二米九。', '净高测量取架空地板完成面到吊顶完成面的垂直距离。']]],
  ['delivery', 1, '汇泽大厦交付标准与装修补贴', 'docx', [
    ['交付标准为精装修，灯盘、架空地板与会议室隔断一并移交。', '交付验收逐间核实照明回路，施工方签字后归档。'],
    ['装修补贴按承租面积每平方米六百元，上限以合同附件为准。', '承租人提交发票和竣工验收单后分两笔报销。']]],
  ['parking', 2, '澄园物业费及停车配套明细', 'xlsx', [
    ['物业费每月每平方米三十二元，费用按合同面积计收。', '物业管理费含公共区域保洁和设备维保，专属能耗另计。'],
    ['车位配比为每一百五十平方米一个，地下二层优先分配月租泊位。', '访客停车按小时计费，夜间充电须登记车牌。']]],
  ['terms', 1, '汇泽大厦租赁商务条款', 'pdf', [
    ['三年租约的免租期为六十日，自交房次日起算。', '免租期间承租人仍负担水电，续约另行议定。'],
    ['押金按三个月基础租金计算，签约后五日内到账。', '退租验收完毕并结清应付款后十个工作日返还保证金。']]],
  ['metro', 2, '望京澄园轨交区位与生活配套', 'docx', [
    ['地铁十四号线与十五号线在望京站换乘，出口到主门步行约六分钟。', '通勤接驳车按十五分钟间隔发车，雨天改停北门。'],
    ['周边配套包括社区食堂、健身房和门诊，均可步行到达。', '午餐高峰园区东侧商业街增加外摆餐位。']]],
  ['market', 0, 'CBD与金融街季度办公楼市场研究', 'pdf', [
    ['样本记录显示，CBD办公楼空置率由百分之十七回落至百分之十五。', '新增供应放缓，头部企业续租，使去化速度提升。'],
    ['金融街空置比例基本持平，业主倾向保持挂牌价格。', '研究判断未来一个季度租金承压，不能将意向成交当作实际吸纳。']]],
  ['secret', 3, '北岸科创楼保密设备楼书', 'pdf', [
    ['机房定制供电仅供园区签约客户核对。', '主供线路分两路进入机柜区。'],
    ['实验楼夜间负荷单独计量。', '维保通行须提前登记。']]],
  ['offline', 0, '辰光中心已撤回的扩建说明', 'docx', [
    ['拟建连廊的审查稿已经撤回。', '扩建图纸尚待复测。'],
    ['临时占用停车区域的建议已取消。', '后续公示以正式批文为准。']]],
].map(([key, b, title, extension, pages], i) => {
  const id = 'dddddddd-dddd-4ddd-8ddd-' + String(i + 1).padStart(12, '0');
  const prefix = BUILDINGS[b] + '/' + id + '/';
  const markdownPath = key === 'terms' ? prefix + 'rendition.md' : null;
  const indexSource = markdownPath ? 'offline_converted_markdown' : extension === 'pdf' && key !== 'secret' ? 'markdown_direct' : 'raw_document';
  return { key, id, buildingId: BUILDINGS[b], buildingName: buildings[b][0], submarket: buildings[b][1],
    title, extension, mime: mimeTypes[extension], pages, path: prefix + 'original.' + extension, markdownPath, indexSource };
});
const samples = [
  ['spec', '辰光中心低区客梯共有几部？'], ['spec', '晨曦大厦的标准层结构层高是多少？'],
  ['spec', 'DTC 吊顶高度是多少？', 'fused'], ['spec', 'Ceiling height?', 'rescue'],
  ['delivery', '汇泽大厦的交付标准包含哪些设施？'], ['delivery', '装修补贴每平方米能报销多少？'],
  ['delivery', 'HZC 承租人申领装修补贴需提交哪些凭证？'],
  ['parking', '澄园的车位配比是多少？'], ['parking', '物业费每月每平方米多少钱？'],
  ['parking', '物业管理费是否包含专属能耗？'], ['parking', '访客停车及夜间充电如何办理？'],
  ['terms', '汇泽大厦押金要付几个月？'], ['terms', 'Rent-free period?', 'rescue'],
  ['terms', 'HZC 三年租约 rent-free period 有多少天？', 'fused'],
  ['metro', '望京站可以换乘哪些地铁线路？'], ['metro', 'CY Park 的通勤接驳车雨天停在哪个门？'],
  ['metro', '澄园商务中心周边有哪些午餐配套？'],
  ['market', 'CBD办公楼空置率较上季有什么变化？'], ['market', '研究报告怎样判断金融街下季度的租金走势？'],
  ['market', '新增供应和头部企业续租对去化速度有何影响？'],
];
const canaries = new Set();
const canaryFor = (doc, page, line) => 'KBP' + (docs.indexOf(doc) + 1) + 'P' + (page + 1) + 'L' + (line + 1) + 'Z';
function markedPages(doc) {
  return doc.pages.map((lines, i) => lines.map((text, j) => {
    const marker = canaryFor(doc, i, j);
    canaries.add(marker);
    return text + ' ' + marker;
  }));
}
async function makeOriginal(doc, fontBytes) {
  const pages = markedPages(doc);
  if (doc.extension === 'pdf') {
    const pdf = await PDFDocument.create();
    pdf.registerFontkit(fontkit);
    const font = await pdf.embedFont(fontBytes, { subset: true });
    for (const lines of pages) {
      const page = pdf.addPage([595, 842]);
      [doc.title, ...lines].forEach((line, i) => page.drawText(line, { font, size: 11, x: 36, y: 760 - i * 40 }));
    }
    return Buffer.from(await pdf.save());
  }
  if (doc.extension === 'docx') {
    const children = pages.flatMap((lines, i) => lines.map((text, j) =>
      new Paragraph({ text, pageBreakBefore: i > 0 && j === 0 })));
    return Packer.toBuffer(new Document({ sections: [{ children }] }));
  }
  const book = XLSX.utils.book_new();
  for (const [i, lines] of pages.entries()) {
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(lines.map(line => [line])), ['费用', '停车'][i]);
  }
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
}

function indexContext(ctx, identity = { actorId: indexer.id, effectiveUserId: indexer.id, sessionId: indexer.sessionId,
  expiresAt: indexer.session.expires_at * 1000 }) {
  return { client: ctx.client, identity, signal: AbortSignal.timeout(30000) };
}
async function sourceBinding(ctx, doc) {
  const version = (await ctx.sql.query('select private.ai_document_version(m) v from public.building_sales_materials m where id=$1',
    [doc.id])).rows[0].v;
  return { documentId: doc.id, expectedSourceSha256: doc.digest, expectedSourceVersion: version };
}
async function indexDocument(ctx, doc, { binding, alreadyIndexed = false,
  model = doc.key === 'secret' ? ctx.localProvider.modelId : ctx.provider.modelId } = {}) {
  binding ??= await sourceBinding(ctx, doc);
  const version = binding.expectedSourceVersion;
  const result = alreadyIndexed ? undefined : await ctx.lib.synchronizeKnowledgeDocument(indexContext(ctx), binding, ctx.provider);
  if (result) assert.equal(result.allowed, true);
  const rows = (await ctx.sql.query(`select c.id,c.ordinal,c.text,c.page,c.location,e.chunk_sha256,e.source_sha256,i.source_version
    from private.ai_document_chunks c join private.ai_document_indexes i using(document_id)
    join private.ai_knowledge_chunk_embeddings e on e.chunk_id=c.id and e.document_id=c.document_id
    where c.document_id=$1 and e.embedding_model=$2 order by c.ordinal`, [doc.id, model])).rows;
  if (result) assert.equal(rows.length, result.count);
  assert.equal(rows.length, doc.extension === 'pdf' ? doc.pages.length : doc.pages.flat().length);
  for (const [i, row] of rows.entries()) {
    assert.equal(row.ordinal, i);
    assert.equal(row.source_version, version);
    assert.equal(row.source_sha256, doc.digest);
    assert.equal(row.chunk_sha256, sha(row.text));
    const p = doc.extension === 'pdf' ? i : Math.floor(i / 2);
    const markdown = doc.indexSource !== 'raw_document';
    const locator = { pdf: markdown ? '第 ' + (p + 1) + ' 页 · 行 ' + (p * 4 + 2) : '第 ' + (p + 1) + ' 页',
      docx: '正文第 ' + (i + 1) + ' 段',
      xlsx: '工作表 ' + ['费用', '停车'][p] + ' · 第 ' + (i % 2 + 1) + ' 行' }[doc.extension];
    assert.equal(row.location, locator);
    assert.equal(row.page, doc.extension === 'pdf' && !markdown ? p + 1 : null);
    const lines = doc.extension === 'pdf' ? [0, 1] : [i % 2];
    for (const j of lines) {
      assert.ok(row.text.replace(/\s/g, '').includes(doc.pages[p][j].replace(/\s/g, '')), '原件定位不匹配 ' + doc.key + ' ' + locator);
      assert.ok(row.text.includes(canaryFor(doc, p, j)), '切片缺失对应的私有标记');
    }
  }
  const { rows: [ledger] } = await ctx.sql.query(
    'select ai_index_status,ai_index_source,ai_chunk_count from public.building_sales_materials where id=$1', [doc.id]);
  assert.deepEqual(ledger, { ai_index_status: 'indexed', ai_index_source: doc.indexSource, ai_chunk_count: rows.length });
  Object.assign(doc, { version, chunks: rows });
}

async function indexCorpus(ctx) {
  const font = await readFile(join(root, 'private/chart-fonts/NotoSansSC-PdfRegular.ttf'));
  for (const [i, doc] of docs.entries()) {
    const bytes = await makeOriginal(doc, font);
    const { digest } = await seedDocument(ctx.sql, { ...doc, bytes });
    doc.digest = digest;
    const upload = async (path, contentType, body) => {
      const response = await fetch(ctx.gateway + '/storage/v1/object/' + materialBucket + '/' + path, {
        method: 'POST', headers: { apikey: serviceKey, 'content-type': contentType }, body });
      assert.equal(response.status, 200, '私有资料上传失败');
      await response.body.cancel();
    };
    await upload(doc.path, doc.mime, bytes);
    const { rows: [access] } = await ctx.sql.query('select ai_enabled,ai_visibility from public.building_sales_materials where id=$1', [doc.id]);
    assert.deepEqual(access, { ai_enabled: false, ai_visibility: 'admin_only' });
    assert.deepEqual(uniqueDocs(await search(ctx, indexer, doc.title, { documentIds: [doc.id] })), []);
    await setDocumentAvailability(ctx, [doc.id], true);
    if (doc.key === 'secret') await ctx.sql.query(
      "insert into private.ai_knowledge_document_classifications(document_id,source_sha256,classification) values($1,$2,'confidential')", [doc.id, digest]);
    const pending = await search(ctx, indexer, doc.title, { documentIds: [doc.id] });
    assert.equal(pending.unindexedAuthorizedCount, 1);
    assert.deepEqual(pending.candidates, []);
    const scope = { p_parser_version: 'local-text/1', p_embedding_model: ctx.provider.modelId,
      p_filters: { documentIds: [doc.id], documentTypes: [doc.mime] }, p_limit: 1 };
    const list = (account, overrides) => rpc(ctx, account, 'ai_knowledge_pending_sync_documents', { ...scope, ...overrides });
    assert.deepEqual(await list(denied), { allowed: false });
    const empty = { allowed: true, documents: [] };
    let offlineCount;
    if (doc.extension === 'pdf') {
      assert.deepEqual(await list(indexer), empty);
      const beforeReads = originalReadsByDocument.get(doc.id);
      await assert.rejects(ctx.lib.synchronizeKnowledgeDocument(indexContext(ctx), await sourceBinding(ctx, doc), ctx.provider),
        /KNOWLEDGE_OFFLINE_INDEX_REQUIRED/);
      assert.equal(originalReadsByDocument.get(doc.id), beforeReads, '缺少 Markdown 时线上读取了原件');
      assert.equal(writesByDocument.has(doc.id), false);
      if (doc.indexSource === 'raw_document') {
        offlineCount = await ctx.lib.synchronizeAuthorizedKnowledge(indexContext(ctx), ctx.provider);
        assert.equal(offlineCount, i + 1, '仅离线同步可解析无 Markdown 的 PDF');
        assert.equal(originalReadsByDocument.get(doc.id), 1);
      } else {
        const markdown = markedPages(doc).map((lines, page) => '# 第 ' + (page + 1) + ' 页\n' + lines.join('\n')).join('\n\n');
        if (doc.markdownPath) await upload(doc.markdownPath, 'text/markdown', markdown);
        await ctx.sql.query('update public.building_sales_materials set markdown_body=$2,markdown_storage_path=$3,markdown_synced_at=now() where id=$1',
          [doc.id, doc.markdownPath ? null : markdown, doc.markdownPath]);
      }
    }
    const binding = await sourceBinding(ctx, doc);
    const expected = { allowed: true, documents: [binding] };
    assert.deepEqual(await list(indexer), offlineCount === undefined ? expected : empty);
    assert.deepEqual(await list(indexer, { p_filters: { documentIds: [doc.id], documentTypes: ['text/plain'] } }), { allowed: true, documents: [] });
    await indexDocument(ctx, doc, { binding, alreadyIndexed: offlineCount !== undefined });
    assert.deepEqual(await list(indexer), empty);
    assert.deepEqual(await list(indexer, { p_embedding_model: 'other-test-model' }), doc.key === 'secret' ? empty : expected);
    if (doc.indexSource !== 'raw_document') assert.equal(originalReadsByDocument.has(doc.id), false);
    assert.equal((await search(ctx, indexer, doc.title, { documentIds: [doc.id] })).unindexedAuthorizedCount, 0);
  }
  const state = async () => (await ctx.sql.query(`select c.id,c.document_id,c.ordinal,e.embedding_model,e.chunk_sha256,
    e.source_sha256,e.embedding_dim,extensions.vector_norm(e.embedding) norm,e.updated_at::text from private.ai_document_chunks c
    full join private.ai_knowledge_chunk_embeddings e on c.id=e.chunk_id order by c.document_id,c.ordinal`)).rows;
  const before = await state();
  assert.equal(before.length, docs.reduce((n, doc) => n + doc.chunks.length, 0));
  assert.ok(before.every(row => row.embedding_dim === 1024 && Math.abs(row.norm - 1) < 1e-5));
  const identity = await ctx.lib.verifyQueryIdentity(new Request(ctx.gateway, {
    headers: { Authorization: 'Bearer ' + indexer.token },
  }), ctx.client);
  const synced = await ctx.lib.synchronizeAuthorizedKnowledge({ client: ctx.client, identity, signal: AbortSignal.timeout(90000) }, ctx.provider);
  assert.equal(synced, docs.length);
  assert.deepEqual(await state(), before, '重复写入改变了切片、向量行数或时间戳');
  assert.ok(docs.every(doc => writesByDocument.get(doc.id) === 1), '复用已验证索引时不应再次写入向量');
  // Change a live grant or review after embedding but before the transaction publishes a new model.
  const doc = docs[0];
  for (const boundary of ['grant', 'classification']) {
    const provider = { modelId: 'stale-' + boundary, async embed(input) {
      const vectors = await ctx.provider.embed(input);
      if (boundary === 'grant') await setDocumentAvailability(ctx, [docs[1].id], false);
      else await ctx.sql.query("insert into private.ai_knowledge_document_classifications values($1,$2,'confidential')", [doc.id, doc.digest]);
      return vectors;
    } };
    await assert.rejects(ctx.lib.synchronizeKnowledgeDocument({ client: ctx.client, identity, signal: AbortSignal.timeout(30000) },
      { documentId: doc.id, expectedSourceSha256: doc.digest, expectedSourceVersion: doc.version }, provider), /KNOWLEDGE_INDEX_AUTHORITY_CHANGED/);
    assert.deepEqual(await state(), before, '过期任务发布了部分索引');
    if (boundary === 'grant') await setDocumentAvailability(ctx, [docs[1].id], true);
  }
  await ctx.sql.query('delete from private.ai_knowledge_document_classifications where document_id=$1', [doc.id]);
  report.corpus = docs.map(doc => ({ documentId: doc.id, title: doc.title, sha256: doc.digest, chunks: doc.chunks.length }));
  // Keep its formerly valid ID for the stale passage tests after the trigger fires.
  await ctx.sql.query("update public.building_sales_materials set status='archived',archived_at=now() where id=$1", [docs.at(-1).id]);
  await setDocumentAvailability(ctx, [docs.find(doc => doc.key === 'secret').id], false);
}

async function rpc(ctx, account, name, args) {
  const { data, error } = await ctx.client.rpc(name, { p_actor: account.id, p_effective: account.id,
    p_session: account.sessionId, ...args }).abortSignal(AbortSignal.timeout(10000));
  assert.ok(!error, name + ' HTTP/RPC 失败 ' + (error?.message ?? ''));
  return data;
}
async function search(ctx, account, query, filters = {}, lexicalOnly = false, limit = 50) {
  const vector = lexicalOnly ? null : (await ctx.provider.embed({ texts: [query], classification: 'internal' }))[0];
  return searchVector(ctx, account, query, filters, vector, limit);
}
async function searchVector(ctx, account, query, filters, vector, limit = 50) {
  const result = await rpc(ctx, account, 'ai_knowledge_hybrid_search', {
    p_query: query, p_embedding: vector && JSON.stringify(vector), p_embedding_model: vector && ctx.provider.modelId,
    p_filters: filters, p_limit: limit,
  });
  if (result.allowed) {
    assert.equal(result.version, 'knowledge-hybrid/1');
    assert.ok(Array.isArray(result.candidates) && result.candidates.length <= limit);
  } else assert.deepEqual(result, { allowed: false });
  return result;
}
function uniqueDocs(result) {
  assert.equal(result.allowed, true);
  return [...new Set(result.candidates.map(c => c.documentId))];
}
async function verifyNoMatch(ctx) {
  const query = '火星孢子如何进行无氧繁殖？';
  const doc = docs[0];
  const filters = { documentIds: [doc.id] };
  assert.deepEqual(uniqueDocs(await search(ctx, owner, query, filters, true)), [], '无关问题意外命中关键词');
  // Build a weak positive match with the real indexed data, independent of model choice.
  const { rows } = await ctx.sql.query('select embedding::text from private.ai_knowledge_chunk_embeddings where document_id=$1 and embedding_model=$2',
    [doc.id, ctx.provider.modelId]);
  const indexed = rows.map(row => JSON.parse(row.embedding));
  const noiseAxis = indexed[0].findIndex((_, i) => indexed.every(vector => Math.abs(vector[i]) < 0.02));
  assert.notEqual(noiseAxis, -1, '测试原件缺少可构造低相似度向量的维度');
  const vector = indexed[0].map((value, i) => 0.05 * value + Number(i === noiseAxis));
  const norm = Math.hypot(...vector);
  const cosine = original => original.reduce((sum, value, i) => sum + value * vector[i], 0) / (norm * Math.hypot(...original));
  assert.ok(cosine(indexed[0]) > 0 && indexed.every(original => cosine(original) < 0.10));
  const result = await searchVector(ctx, owner, query, filters, vector);
  assert.deepEqual(uniqueDocs(result), [], '低相似度的向量候选被误作引用');
  assert.equal(result.unindexedAuthorizedCount, 0);
}
async function rankings(ctx) {
  assert.equal(samples.length, 20);
  assert.equal(new Set(samples.map(([, q]) => q)).size, 20);
  for (const [key, query, semantic] of samples) {
    const result = await search(ctx, owner, query);
    const ids = uniqueDocs(result);
    const eligible = new Set(docs.slice(0, 6).map(doc => doc.id));
    assert.ok(ids.every(id => eligible.has(id)), '召回包含越权文档');
    const expected = docs.find(doc => doc.key === key);
    const top5 = ids.slice(0, 5);
    const rank = ids.indexOf(expected.id) + 1;
    const record = { query, expectedDocumentId: expected.id, top5, rank, hit: top5.includes(expected.id) };
    if (semantic && rank > 0) {
      const keyword = uniqueDocs(await search(ctx, owner, query, {}, true));
      const c = result.candidates.find(row => row.documentId === expected.id);
      Object.assign(record, { semantic, keywordOnlyTop5: keyword.slice(0, 5),
        keywordOnlyRank: keyword.includes(expected.id) ? keyword.indexOf(expected.id) + 1 : null,
        vectorScore: c.vectorScore, keywordScore: c.keywordScore, rrfScore: c.rrfScore });
    }
    report.samples.push(record);
  }
  report.hits = report.samples.filter(s => s.hit).length;
  report.hitRate = report.hits / samples.length;
  assert.equal(report.hits, 20, 'Top-5 仅命中 ' + report.hits + '/20');
  const gains = report.samples.filter(s => s.semantic === 'rescue' && s.hit && !s.keywordOnlyTop5.includes(s.expectedDocumentId)
    && s.vectorScore > 0 && s.rrfScore > 0);
  assert.ok(gains.length >= 2, '同义改写未观察到两次相对纯关键词的 Top-5 增益');
  const fused = report.samples.filter(s => s.semantic === 'fused' && s.hit && s.vectorScore > 0
    && s.keywordScore > 0 && s.rrfScore > 1 / 61);
  assert.equal(fused.length, 2, '双语改写必须由两路共同贡献 RRF 分数');
  const top1 = report.samples.filter(sample => sample.rank === 1).length;
  const top3 = report.samples.filter(sample => sample.rank >= 1 && sample.rank <= 3).length;
  await verifyNoMatch(ctx);
  console.log('检索模型 ' + ctx.provider.modelId + ' · Top-1 ' + top1 + '/20 · Top-3 ' + top3 + '/20 · 纯关键词漏召回后找回 ' + gains.length + ' 题 · 无关问题无引用');
}

const knowledgeReader = 'search_knowledge_base';
const knowledgeTool = 'brochure_and_research_kb';
const toolNames = [knowledgeReader];
const answerText = '已找到对应原文，引用中附有片段位置。';
const plans = new Map();
const hasCanary = value => [...canaries].some(marker => value.includes(marker));
const hasDocumentText = (value, doc) => doc.pages.some((lines, i) => lines.some((line, j) =>
  value.includes(line) || value.includes(canaryFor(doc, i, j))));
const hasPrivateText = value => docs.some(doc => hasDocumentText(value, doc));
const textOf = value => Array.isArray(value) ? value.map(part => part.text ?? '').join('') : value;

async function startModel() {
  return listen(managedServer(async (req, res) => {
    const raw = (await readBody(req)).toString('utf8');
    report.privacy.requests++;
    const body = JSON.parse(raw);
    assert.ok(req.method === 'POST' && ['/chat/completions', '/v1/chat/completions'].includes(req.url));
    assert.equal(body.stream, true);
    const user = body.messages.findLastIndex(m => m.role === 'user');
    const plan = plans.get(textOf(body.messages[user]?.content));
    assert.ok(plan, '模型收到未知提问');
    const allowedDoc = plan.denied ? undefined : plan.doc;
    if (docs.some(doc => doc !== allowedDoc && (hasDocumentText(raw, doc) || hasDocumentText(JSON.stringify(body), doc)))) {
      report.privacy.violations++;
      throw new Error('模型请求含本轮未授权摘录');
    }
    if (plan.priorAnswer) {
      assert.ok(body.messages.slice(0, user).some(m => m.role === 'assistant' && textOf(m.content) === plan.businessAnswer),
        '楼书追问缺少前序业务对话');
      assert.ok(body.messages.slice(0, user).every(m => m.role !== 'assistant' || textOf(m.content) !== plan.priorAnswer),
        '楼书追问重新向模型发送了上一轮知识库回答');
    }
    const namesById = new Map(body.messages.flatMap(m => (m.tool_calls ?? []).map(c => [c.id, c.function.name])));
    assert.ok(body.messages.slice(0, user).every(m => m.role !== 'tool'), '历史原始工具结果应按引用重新核验');
    const replies = body.messages.slice(user + 1).filter(m => m.role === 'tool');
    const [toolName, toolInput] = plan.tool ?? [knowledgeTool, plan.searchInput];
    const step = replies.length;
    assert.deepEqual(replies.map(m => namesById.get(m.tool_call_id)), step ? [toolName] : []);
    if (step && toolName === knowledgeTool) {
      const { status, sections } = JSON.parse(textOf(replies[0].content));
      assert.equal(sections.length, 1);
      const [{ data }] = sections;
      if (plan.denied) {
        assert.equal(status, 'error');
        assert.equal(data, '当前账号无权执行此操作。');
      }
      else {
        assert.equal(status, 'ok');
        const { citations } = data;
        assert.equal(citations.length, 1);
        const [citation] = citations;
        const passage = plan.doc.chunks.find(row => row.id === citation.chunkId);
        assert.ok(passage, '模型收到错误片段');
        assert.deepEqual([citation.documentId, citation.expectedSourceSha256, citation.locator, citation.excerpt],
          [plan.doc.id, plan.doc.digest, passage.location, passage.text]);
        assert.deepEqual(Object.keys(citation).sort(),
          ['buildingName', 'chunkId', 'documentId', 'excerpt', 'expectedSourceSha256', 'locator', 'sectionLabel', 'submarket', 'title']);
        plan.modelCitation = citation;
        report.privacy.authorizedReplies++;
      }
    }
    const base = { id: 'chatcmpl-' + randomUUID(), object: 'chat.completion.chunk',
      model: body.model, created: Math.floor(Date.now() / 1000) };
    const send = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({
      ...base, choices: [{ index: 0, delta, finish_reason }],
    }) + '\n\n');
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    send({ role: 'assistant' });
    if (!step) {
      assert.ok(body.tools.some(t => t.function.name === toolName));
      send({ tool_calls: [{ index: 0, id: 'call_' + randomUUID().replaceAll('-', ''), type: 'function',
        function: { name: toolName, arguments: JSON.stringify(toolInput) } }] });
    } else send({ content: plan.answer ?? answerText });
    send({}, step ? 'stop' : 'tool_calls');
    res.write('data: ' + JSON.stringify({ ...base, choices: [],
      usage: { prompt_tokens: 800, completion_tokens: 40, total_tokens: 840 } }) + '\n\n');
    res.end('data: [DONE]\n\n');
  }, 'model'));
}

const reference = (doc, chunkId = doc.chunks[0].id) => ({
  documentId: doc.id, chunkId, expectedSourceSha256: doc.digest,
});
const readPassage = (ctx, account, ref) => rpc(ctx, account, 'ai_knowledge_read_passage', {
  p_document_id: ref.documentId, p_chunk_id: ref.chunkId, p_expected_source_sha256: ref.expectedSourceSha256,
});
const original = (ctx, account, ref) => apiRequest(ctx.app, account, '/knowledge/document', 'POST', ref);

async function verifyOriginal(ctx, account, ref) {
  const response = await original(ctx, account, ref);
  assert.equal(response.status, 200, '原件代理拒绝有效引用');
  const audit = await ctx.sql.query(`select s.actor_id,s.state,e.kind from private.ai_query_audit_streams s
    join private.ai_query_audit_events e using(request_id) where request_id=$1 order by e.sequence`,
    [response.headers.get('x-colliers-request-id')]);
  assert.deepEqual(audit.rows.map(r => r.kind), ['received', 'running', 'succeeded']);
  assert.ok(audit.rows.every(r => r.actor_id === account.id && r.state === 'succeeded'));
  const directives = key => (response.headers.get(key) ?? '').toLowerCase().split(',').map(v => v.trim());
  assert.ok(['private', 'no-store'].every(value => directives('cache-control').includes(value)));
  assert.ok(directives('vary').includes('authorization'));
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(sha(Buffer.from(await response.arrayBuffer())), ref.expectedSourceSha256, '代理原件 SHA-256 不符');
}

async function verifyCitation(ctx, citation) {
  const doc = docs.slice(0, 6).find(doc => doc.id === citation.documentId);
  assert.ok(doc, '引用了未授权文档');
  assert.deepEqual(Object.keys(citation).sort(),
    ['buildingId', 'buildingName', 'documentId', 'documentType', 'parserVersion', 'passages', 'sourceSha256', 'sourceVersion', 'submarket', 'title']);
  assert.deepEqual([citation.title, citation.buildingId, citation.buildingName, citation.submarket, citation.documentType,
    citation.sourceVersion, citation.sourceSha256, citation.parserVersion],
  [doc.title, doc.buildingId, doc.buildingName, doc.submarket, doc.mime, doc.version, doc.digest, 'local-text/1']);
  assert.ok(citation.passages.length > 0);
  for (const p of citation.passages) {
    assert.deepEqual(Object.keys(p).sort(), ['chunkId', 'chunkSha256', 'excerpt', 'lineEnd', 'lineStart', 'locator',
      'modelAllowed', 'pageNumber', 'sectionLabel']);
    const row = doc.chunks.find(c => c.id === p.chunkId);
    assert.ok(row, '切片并非来自当前原件');
    const ref = reference(doc, p.chunkId);
    const { allowed, passage } = await readPassage(ctx, owner, ref);
    assert.equal(allowed, true);
    const line = doc.extension === 'xlsx' ? row.ordinal % 2 + 1 : null;
    const section = doc.extension === 'xlsx' ? row.location.split(' · ')[0] : row.page === null ? row.location : null;
    const expected = [doc.id, doc.version, doc.digest, row.id, row.chunk_sha256, row.text, row.page, row.location, section, line, line];
    for (const source of [{ ...citation, ...p }, passage]) {
      assert.deepEqual([source.documentId, source.sourceVersion, source.sourceSha256, source.chunkId, source.chunkSha256,
        source.excerpt, source.pageNumber, source.locator, source.sectionLabel, source.lineStart, source.lineEnd], expected);
    }
    assert.equal(p.modelAllowed, true);
    await verifyOriginal(ctx, owner, ref);
    report.citations.checked++;
    report.citations.originals++;
  }
}

function planQuestion(doc, query) {
  const plan = { prompt: query + ' 请查阅原件并给出出处。', doc,
    searchInput: { query, buildingIds: [doc.buildingId], documentTypes: [doc.mime], limit: 1 } };
  plans.set(plan.prompt, plan);
  return plan;
}

async function submitTurn(ctx, account, conversationId, plan) {
  const submitted = { conversationId, message: { id: randomUUID(), role: 'user',
    parts: [{ type: 'text', text: plan.prompt }] } };
  const response = await apiRequest(ctx.app, account, '/chat', 'POST', submitted);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  return { submitted, sse: await response.text() };
}

async function verifyTurn(ctx, plan, sse, submitted) {
  const chunks = sse.split(/\r?\n/).filter(l => l.startsWith('data: ') && l !== 'data: [DONE]')
    .map(l => JSON.parse(l.slice(6)));
  const errors = chunks.filter(c => c.type === 'error' || c.type === 'tool-output-error');
  assert.equal(errors.length, 0, 'SSE 工具调用出错 ' + (errors[0]?.errorText ?? ''));
  assert.ok(chunks.some(c => c.type === 'data-turn-persisted' && c.data.messageId === submitted.message.id
    && c.data.conversationId === submitted.conversationId), '会话未落盘');
  const calls = chunks.filter(c => c.type === 'tool-input-available');
  assert.deepEqual(calls.map(c => c.toolName), [knowledgeTool, knowledgeReader]);
  const [progress, receipt] = calls;
  assert.deepEqual(progress.input, {});
  assert.equal(receipt.toolCallId, progress.toolCallId);
  assert.deepEqual(receipt.input, plan.searchInput);
  const outputs = chunks.filter(c => c.type === 'tool-output-available');
  assert.deepEqual(outputs.map(c => c.toolCallId), [receipt.toolCallId]);
  const history = await getJson(apiRequest(ctx.app, owner, '/conversations/' + submitted.conversationId));
  assert.ok(history.confirmedMessageIds.includes(submitted.message.id));
  const restored = history.messages.at(-1)?.parts.filter(p => p.type.startsWith('tool-'));
  assert.deepEqual(restored?.map(p => [p.type, p.toolCallId, p.state]),
    [['tool-' + knowledgeReader, receipt.toolCallId, 'output-available']]);
  for (const [i, { output }] of outputs.entries()) {
    assert.equal(output.status, 'ok', toolNames[i] + ' ' + (output.code ?? output.status));
    assert.equal(output.modelAllowed, true);
    assert.ok(output.evidence?.length);
    const historical = restored[i].output;
    assert.equal(historical.modelAllowed, false, '历史引用不应重新授权发送给模型');
    assert.deepEqual(historical.citations, output.citations.map(citation => ({ ...citation,
      passages: citation.passages.map(passage => ({ ...passage, modelAllowed: false })) })), '历史引用内容与实时交付不一致');
    for (const summary of [...output.evidence, ...historical.evidence]) {
      assert.deepEqual(Object.keys(summary).sort(), ['digest', 'evidenceId', 'period', 'quality', 'sourceVersion']);
    }
    assert.deepEqual(output.citations.map(c => c.documentId), [plan.doc.id]);
    assert.equal(output.citations[0].passages.length, 1);
    assert.equal(plan.modelCitation?.chunkId, output.citations[0].passages[0].chunkId);
    for (const citation of output.citations) await verifyCitation(ctx, citation);
  }
  return outputs.map(c => c.output.citations[0]);
}

async function deliveredCitations(ctx) {
  const questions = ['辰光中心低区客梯如何调度？', '汇泽大厦装修补贴如何报销？', '澄园的车位配比是多少？',
    '汇泽大厦租赁押金要付几个月？', '望京站地铁换乘和通勤接驳如何安排？', '研究报告如何判断CBD和金融街的空置率走势？'];
  const create = async () => (await getJson(apiRequest(ctx.app, owner, '/conversations', 'POST'), 201)).conversation.id;
  ctx.historyId = await create();
  const history = () => getJson(apiRequest(ctx.app, owner, '/conversations/' + ctx.historyId));
  const seedPlan = { prompt: '先按 2026Q2 净有效租金给辰光中心排名。', answer: '已按指定季度对辰光中心排名。',
    tool: ['building_profile_and_compare', { buildingIds: [docs[0].buildingId], period: { year: 2026, quarter: 2 }, field: 'netEffectiveRent' }] };
  plans.set(seedPlan.prompt, seedPlan);
  const seedTurn = await submitTurn(ctx, owner, ctx.historyId, seedPlan);
  const seeded = await history();
  assert.ok(seeded.confirmedMessageIds.includes(seedTurn.submitted.message.id));
  assert.equal(seeded.businessState?.tool, 'rank_buildings');
  assert.deepEqual(seeded.businessState.input.buildingIds, [docs[0].buildingId]);

  const firstAnswer = '已找到辰光中心低区客梯的原文。';
  for (const [i, query] of questions.entries()) {
    const plan = planQuestion(docs[i], query);
    if (i === 0) plan.answer = firstAnswer;
    if (i === 1) Object.assign(plan, { priorAnswer: firstAnswer, businessAnswer: seedPlan.answer });
    const { submitted, sse } = await submitTurn(ctx, owner, i < 2 ? ctx.historyId : await create(), plan);
    await verifyTurn(ctx, plan, sse, submitted);
    if (i === 0) assert.deepEqual((await history()).businessState, seeded.businessState);
    if (i === 1) assert.equal((await history()).businessState, undefined, '连续知识追问不应继承先前的业务筛选');
  }
  assert.equal(report.citations.checked, questions.length);
  assert.equal(report.citations.checked, report.citations.originals);
  await ctx.sql.query(`create function private.test_deny_delivery_audit() returns trigger language plpgsql as $$
    begin raise exception 'fixture audit unavailable'; end $$;
    create trigger test_deny_delivery_audit before insert on private.ai_query_audit_events
      for each row when (new.kind='succeeded') execute function private.test_deny_delivery_audit()`);
  try {
    const blocked = await original(ctx, owner, reference(docs[0]));
    assert.equal(blocked.status, 503);
    assert.equal(blocked.headers.get('content-disposition'), null);
    assert.equal((await blocked.json()).error.code, 'SERVICE_UNAVAILABLE');
  } finally {
    await ctx.sql.query('drop trigger test_deny_delivery_audit on private.ai_query_audit_events; drop function private.test_deny_delivery_audit()');
  }
}

async function deniedOriginal(ctx, account, ref) {
  const response = await original(ctx, account, ref);
  assert.equal(response.status, 404);
  const body = await response.json();
  assert.equal(body.error?.code, 'DOCUMENT_UNAVAILABLE');
  assert.equal(hasCanary(JSON.stringify(body)), false);
}
async function deniedReference(ctx, account, ref) {
  assert.deepEqual(await readPassage(ctx, account, ref), { allowed: false });
  await deniedOriginal(ctx, account, ref);
}
async function isolation(ctx) {
  const doc = docs[0];
  const visibleToLimited = [doc, docs[5]];
  assert.equal((await getJson(apiRequest(ctx.app, denied, '/status'), 403)).error?.code, 'FORBIDDEN');
  assert.equal((await getJson(original(ctx, denied, reference(doc)), 403)).error?.code, 'FORBIDDEN');
  assert.equal((await getJson(apiRequest(ctx.app, limited, '/status'))).enabled, true);
  assert.deepEqual(await search(ctx, denied, '楼宇'), { allowed: false });
  assert.deepEqual(await rpc(ctx, denied, 'ai_knowledge_access_check', {}), { allowed: false });
  assert.deepEqual(await rpc(ctx, denied, 'ai_knowledge_sync_documents', {}), { allowed: false });
  const foreign = await getJson(apiRequest(ctx.app, limited, '/conversations/' + ctx.historyId), 404);
  assert.equal(foreign.error?.code, 'NOT_FOUND');
  assert.equal(foreign.messages, undefined);
  assert.equal(hasPrivateText(JSON.stringify(foreign)), false);
  await ctx.sql.query(`update public.site_system_config set value=jsonb_set(value,'{ai_entry}','"role_based"') where key='module_flags';
    update public.site_system_config set value=jsonb_set(value,'{editor,ai_chat}','true') where key='role_ai_policy'`);
  try {
    assert.equal((await getJson(apiRequest(ctx.app, denied, '/status'))).enabled, true);
    assert.deepEqual(await rpc(ctx, denied, 'ai_knowledge_sync_documents', {}), { allowed: true, documents: [] });
    assert.deepEqual(uniqueDocs(await search(ctx, denied, doc.title)), []);
    for (const target of docs) {
      await deniedReference(ctx, denied, reference(target));
      await deniedOriginal(ctx, denied, { documentId: target.id, expectedSourceSha256: target.digest });
    }
    await ctx.sql.query("update public.building_sales_materials set ai_visibility='all' where id=$1", [doc.id]);
    try {
      assert.deepEqual(uniqueDocs(await search(ctx, denied, doc.title)), [doc.id]);
      await verifyOriginal(ctx, denied, reference(doc));
      await deniedReference(ctx, denied, reference(doc, docs[5].chunks[0].id));
      await setEditorKnowledge(ctx, false);
      const deniedPlan = planQuestion(doc, '查询辰光中心低区电梯的调度依据。');
      deniedPlan.denied = true;
      deniedPlan.answer = '当前账号无权查询知识库。';
      const { conversation } = await getJson(apiRequest(ctx.app, denied, '/conversations', 'POST'), 201);
      const deniedTurn = await submitTurn(ctx, denied, conversation.id, deniedPlan);
      assert.equal(hasPrivateText(deniedTurn.sse), false);
      const deniedHistory = await getJson(apiRequest(ctx.app, denied, '/conversations/' + conversation.id));
      assert.ok(deniedHistory.confirmedMessageIds.includes(deniedTurn.submitted.message.id));
      assert.equal(deniedHistory.messages.at(-1).parts.find(p => p.type === 'tool-' + knowledgeReader)?.output.code, 'FORBIDDEN');
      assert.equal(hasPrivateText(JSON.stringify(deniedHistory)), false);
      await deniedReference(ctx, denied, reference(doc));
    } finally {
      await setEditorKnowledge(ctx, true);
      await ctx.sql.query("update public.building_sales_materials set ai_visibility='admin_only' where id=$1", [doc.id]);
    }
  } finally {
    await ctx.sql.query(`update public.site_system_config set value=jsonb_set(value,'{editor,ai_chat}','false') where key='role_ai_policy';
      update public.site_system_config set value=jsonb_set(value,'{ai_entry}','"admin_only"') where key='module_flags'`);
  }
  assert.deepEqual(await rpc(ctx, limited, 'ai_knowledge_access_check', {}), { allowed: true });
  assert.deepEqual(await rpc(ctx, limited, 'ai_knowledge_sync_documents', {}), { allowed: true,
    documents: visibleToLimited.map(item => ({ documentId: item.id, expectedSourceSha256: item.digest, expectedSourceVersion: item.version })) });
  assert.deepEqual(uniqueDocs(await search(ctx, limited, doc.title, { documentIds: [doc.id] })), [doc.id]);
  assert.equal((await readPassage(ctx, limited, reference(doc))).allowed, true);
  await verifyOriginal(ctx, limited, reference(doc));
  for (const target of docs) {
    if (target !== doc) await deniedReference(ctx, limited, reference(doc, target.chunks[0].id));
    if (visibleToLimited.includes(target)) continue;
    const result = await search(ctx, limited, target.title, { documentIds: [target.id] });
    assert.deepEqual(uniqueDocs(result), []);
    await deniedReference(ctx, limited, reference(target));
    await deniedOriginal(ctx, limited, { documentId: target.id, expectedSourceSha256: target.digest });
  }
  for (const filters of [{ buildingIds: [BUILDINGS[1]] }, { submarkets: ['望京'] }]) {
    assert.deepEqual(uniqueDocs(await search(ctx, limited, '租赁', filters)), []);
  }
  // Keep the document grant valid and vary one geographic predicate at a time.
  // Otherwise a broken building/market predicate could hide behind document_ids.
  const narrow = (building, market) => grantQuery({ setup: ctx.sql }, ADMIN,
    { allBuildings: false, buildingIds: [building], allSubmarkets: false, submarkets: [market] });
  try {
    for (const [building, market] of [[BUILDINGS[1], 'CBD'], [doc.buildingId, '金融街']]) {
      await narrow(building, market);
      assert.deepEqual(uniqueDocs(await search(ctx, limited, doc.title)), []);
      await deniedReference(ctx, limited, reference(doc));
    }
  } finally { await narrow(doc.buildingId, doc.submarket); }
  await verifyOriginal(ctx, limited, reference(doc));
  for (const target of docs.slice(6)) {
    assert.deepEqual(uniqueDocs(await search(ctx, owner, target.title, { documentIds: [target.id] })), []);
    await deniedReference(ctx, owner, reference(target));
  }
  const raw = await fetch(ctx.gateway + '/storage/v1/object/' + materialBucket + '/' + doc.path,
    { headers: { authorization: 'Bearer ' + owner.token } });
  assert.equal(raw.status, 403);
  await raw.body.cancel();
}

async function setEditorKnowledge(ctx, enabled) {
  const changed = await ctx.sql.query("update public.site_system_config set value=jsonb_set(value,'{editor,knowledge}',to_jsonb($1::boolean)) where key='role_ai_policy'", [enabled]);
  assert.equal(changed.rowCount, 1);
}
async function setDocumentAvailability(ctx, ids, enabled) {
  const changed = await ctx.sql.query('update public.building_sales_materials set ai_enabled=$2 where id=any($1) and ai_enabled<>$2',
    [ids, enabled]);
  assert.equal(changed.rowCount, ids.length);
}
async function positive(ctx, doc) {
  assert.deepEqual(uniqueDocs(await search(ctx, owner, doc.title, { documentIds: [doc.id] })), [doc.id]);
  assert.equal((await readPassage(ctx, owner, reference(doc))).allowed, true);
  await verifyOriginal(ctx, owner, reference(doc));
}
async function revoked(ctx, doc, ref) {
  const result = await search(ctx, owner, doc.title, { documentIds: [doc.id] });
  if (result.allowed) assert.deepEqual(result.candidates, []);
  await deniedReference(ctx, owner, ref);
  await deniedOriginal(ctx, owner, { documentId: doc.id, expectedSourceSha256: ref.expectedSourceSha256 });
}

function unavailableCitation(message) {
  const output = message.parts.find(part => part.type === 'tool-' + knowledgeReader)?.output;
  assert.deepEqual([output?.status, output?.unavailableCitationCount, output?.modelAllowed], ['no_data', 1, false]);
  assert.deepEqual(output.citations, []);
  assert.deepEqual(output.evidence, []);
  assert.ok(message.parts.every(part => part.type !== 'text'), '已失效引用的旧回复正文仍可见');
}

async function revocations(ctx) {
  const doc = docs[0];
  await positive(ctx, doc);
  const history = () => getJson(apiRequest(ctx.app, owner, '/conversations/' + ctx.historyId));
  const before = await history();
  assert.ok(hasDocumentText(JSON.stringify(before), doc) && hasDocumentText(JSON.stringify(before), docs[1]));
  const checkUnavailable = async (all = false) => {
    const body = await history();
    const { conversations } = await getJson(apiRequest(ctx.app, owner, '/conversations'));
    assert.ok(conversations.some(item => item.id === ctx.historyId));
    assert.deepEqual(body.businessState, before.businessState);
    assert.equal(body.messages.length, before.messages.length);
    assert.equal(hasDocumentText(JSON.stringify(body), doc), false);
    const [business, first, second] = body.messages.filter(message => message.role === 'assistant');
    assert.deepEqual(business, before.messages[1]);
    unavailableCitation(first);
    if (all) {
      unavailableCitation(second);
      assert.equal(hasPrivateText(JSON.stringify(body)), false);
    } else assert.deepEqual(second, before.messages.at(-1));
  };
  const ref = reference(doc);
  await setDocumentAvailability(ctx, [doc.id], false);
  try {
    await revoked(ctx, doc, ref);
    await checkUnavailable();
  } finally { await setDocumentAvailability(ctx, [doc.id], true); }
  assert.deepEqual((await history()).messages, before.messages);

  const liveIds = docs.slice(0, 6).map(item => item.id);
  await setDocumentAvailability(ctx, liveIds, false);
  try {
    assert.deepEqual(uniqueDocs(await search(ctx, owner, doc.title)), []);
    assert.deepEqual(await rpc(ctx, owner, 'ai_knowledge_access_check', {}), { allowed: false });
    await revoked(ctx, doc, reference(doc));
    await checkUnavailable(true);
  } finally { await setDocumentAvailability(ctx, liveIds, true); }
  await positive(ctx, doc);

  // ready => confirmed is a real CHECK constraint. The legal unconfirmation
  // transition therefore also returns the material to pending publication.
  for (const [name, disable, restore] of [
    ['下线', "status='archived',archived_at=now()", "status='ready',archived_at=null"],
    ['取消关联', "association_status='unconfirmed',status='pending'", "association_status='confirmed',status='ready'"],
  ]) {
    const ref = reference(doc);
    assert.equal((await ctx.sql.query('update public.building_sales_materials set ' + disable + ' where id=$1', [doc.id])).rowCount, 1);
    try {
      await revoked(ctx, doc, ref);
      await checkUnavailable();
    }
    finally {
      await ctx.sql.query('update public.building_sales_materials set ' + restore + ' where id=$1', [doc.id]);
      await indexDocument(ctx, doc);
    }
    assert.notEqual(doc.chunks[0].id, ref.chunkId, name + '恢复后未重新建索引');
    await positive(ctx, doc);
  }
  // Replace the bytes AND metadata, including the database-enforced extraction
  // provenance. Reindex the new source and try its live chunk with the OLD hash.
  const oldRef = reference(doc), oldVersion = doc.version;
  const file = join(ctx.storageDir, materialBucket, doc.path);
  const oldBytes = await readFile(file);
  const newPdf = await PDFDocument.load(oldBytes);
  newPdf.setSubject('修订交付记录 R2');
  const changedBytes = Buffer.from(await newPdf.save());
  async function replace(bytes) {
    const digest = sha(bytes);
    await writeFile(file, bytes);
    const updated = await ctx.sql.query(`update public.building_sales_materials set source_sha256=$2,
      extraction_sha256=$2,file_size=$3,extraction=jsonb_set(extraction,'{extraction,source_sha256}',to_jsonb($2::text))
      where id=$1`, [doc.id, digest, bytes.length]);
    assert.equal(updated.rowCount, 1);
    doc.digest = digest;
  }
  try {
    await ctx.sql.query("insert into private.ai_knowledge_document_classifications values($1,$2,'public')", [doc.id, doc.digest]);
    assert.equal((await readPassage(ctx, owner, oldRef)).passage.classification, 'public');
    await replace(changedBytes);
    assert.notEqual(doc.digest, oldRef.expectedSourceSha256);
    await revoked(ctx, doc, oldRef);
    await checkUnavailable();
    await indexDocument(ctx, doc);
    assert.notEqual(doc.version, oldVersion);
    assert.equal((await readPassage(ctx, owner, reference(doc))).passage.classification, 'internal');
    await positive(ctx, doc);
    const candidates = (await search(ctx, owner, doc.title, { documentIds: [doc.id] })).candidates;
    assert.ok(candidates.length && candidates.every(c => c.sourceSha256 === doc.digest && c.sourceVersion === doc.version));
    await deniedReference(ctx, owner, { ...oldRef, chunkId: doc.chunks[0].id });
    await deniedOriginal(ctx, owner, { documentId: doc.id, expectedSourceSha256: oldRef.expectedSourceSha256 });

    const restrictedRef = reference(doc);
    await ctx.sql.query("insert into private.ai_knowledge_document_classifications values($1,$2,'restricted')", [doc.id, doc.digest]);
    assert.equal((await readPassage(ctx, owner, restrictedRef)).passage.classification, 'restricted');
    await replace(oldBytes);
    await revoked(ctx, doc, restrictedRef);
    const version = (await ctx.sql.query('select private.ai_document_version(m) v from public.building_sales_materials m where id=$1', [doc.id])).rows[0].v;
    let externalRequests = 0;
    const bge = ctx.lib.createBgeM3EmbeddingProvider({ baseUrl: 'https://bge.example.test', endpointTrust: 'compliant-internal',
      async fetcher() { externalRequests++; throw new Error('受限原件不得发送给 BGE-M3'); } });
    const identity = await ctx.lib.verifyQueryIdentity(new Request(ctx.gateway, { headers: { Authorization: 'Bearer ' + indexer.token } }), ctx.client);
    const replacement = await ctx.lib.synchronizeKnowledgeDocument({ client: ctx.client, identity, signal: AbortSignal.timeout(30000) },
      { documentId: doc.id, expectedSourceSha256: doc.digest, expectedSourceVersion: version }, bge);
    assert.equal(replacement.allowed, true);
    assert.equal(replacement.count, doc.pages.length);
    assert.equal(externalRequests, 0);
    await indexDocument(ctx, doc, { alreadyIndexed: true, model: ctx.localProvider.modelId });
    assert.equal((await readPassage(ctx, owner, reference(doc))).passage.classification, 'restricted');
    const review = await ctx.sql.query("update private.ai_knowledge_document_classifications set source_sha256=$2,classification='public' where document_id=$1",
      [doc.id, doc.digest]);
    assert.equal(review.rowCount, 1);
    assert.equal((await readPassage(ctx, owner, reference(doc))).passage.classification, 'public');
  } finally {
    await ctx.sql.query('delete from private.ai_knowledge_document_classifications where document_id=$1', [doc.id]);
    await replace(oldBytes);
    await indexDocument(ctx, doc);
  }
  await positive(ctx, doc);
}

async function browserTurn(ctx, browser, mobile) {
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 };
  const device = mobile ? 'mobile-390' : 'desktop-1280';
  const plan = mobile ? planQuestion(docs[2], '望京澄园的物业费每月如何计收？')
    : planQuestion(docs[0], '辰光中心的标准层结构层高和吊顶净高是多少？');
  const before = { ...report.privacy };
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, acceptDownloads: true,
    serviceWorkers: 'block', locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
  try {
    await context.addInitScript(({ origin, session }) => {
      if (location.origin !== origin) return;
      localStorage.setItem('colliers_trusted_device_until', String(Date.now() + 86_400_000));
      for (const key of ['sb-example-auth-token', 'sb-127-auth-token']) localStorage.setItem(key, JSON.stringify(session));
      // Chrome may evict streamed response bodies from CDP. Tee the actual browser
      // response, leaving the original stream, auth, requests and UI untouched.
      const fetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const response = await fetch(input, init);
        if (new URL(response.url).pathname === '/api/v2/ai/chat' && response.ok) {
          void response.clone().text().then(text => { window.knowledgeE2eTurn = text; },
            () => { window.knowledgeE2eTurn = ''; });
        }
        return response;
      };
    }, { origin: ctx.app, session: owner.session });
    await context.routeWebSocket('**/*', socket => socket.close());
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin === ctx.app || url.origin === ctx.gateway) return route.continue();
      if (url.origin === exampleOrigin && /^\/(auth|rest|storage)\/v1\//.test(url.pathname)) {
        return route.fulfill({ response: await route.fetch({ url: ctx.gateway + url.pathname + url.search,
          maxRedirects: 0, timeout: 10000 }) });
      }
      return route.abort('blockedbyclient');
    });
    const page = await context.newPage();
    const proxyUrl = ctx.app + api + '/knowledge/document';
    const errors = [], exceptions = [];
    let checkingRevocation = false, network404Diagnostics = 0;
    page.on('pageerror', e => { exceptions.push(e.name); report.errors.page++; });
    page.on('console', message => {
      if (message.type() !== 'error') return;
      // Chrome also emits a native network log entry for the required 404.
      // Account separately only for this exact request, without masking console.error().
      if (checkingRevocation && message.location().url === proxyUrl && message.args().length === 0
        && /^Failed to load resource: the server responded with a status of 404\b/.test(message.text())) {
        network404Diagnostics++;
      } else { errors.push(message.location().url); report.errors.console++; }
    });
    page.setDefaultTimeout(35000);
    // Both devices use the same owner. The second device must observe the
    // archived desktop draft before it can start a fresh edit at that version.
    const initialDraft = page.waitForResponse(r => r.url() === ctx.app + '/api/drafts/get');
    await page.goto(ctx.app + '/ai', { waitUntil: 'domcontentloaded' });
    const input = page.getByRole('textbox', { name: '输入问题' });
    await input.focus();
    const draftResponse = await initialDraft;
    assert.equal(draftResponse.status(), 200);
    const { draft } = await draftResponse.json();
    if (mobile) assert.equal(draft.status, 'archived');
    else assert.equal(draft, null);
    assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight]), [viewport.width, viewport.height]);
    await input.fill(plan.prompt);
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url() === ctx.app + api + '/chat' && r.request().method() === 'POST'),
      page.getByRole('form', { name: '提问' }).getByRole('button', { name: '发送', exact: true }).click(),
    ]);
    assert.equal(response.status(), 200);
    assert.equal(response.request().postDataJSON().dataClassification, 'internal');
    assert.match(response.headers()['content-type'], /text\/event-stream/);
    await page.waitForFunction(() => typeof window.knowledgeE2eTurn === 'string', undefined, { timeout: 45000 });
    const sse = await page.evaluate(() => window.knowledgeE2eTurn);
    const citations = await verifyTurn(ctx, plan, sse, response.request().postDataJSON());
    const answer = page.getByRole('article', { name: 'Colliers AI 回答' }).last();
    await answer.getByText(answerText, { exact: true }).waitFor();
    const cards = answer.getByRole('region', { name: plan.doc.title, exact: true });
    assert.equal(await cards.count(), citations.length);
    for (const [i, c] of citations.entries()) {
      const card = cards.nth(i);
      await card.getByRole('heading', { name: c.title, exact: true }).waitFor();
      assert.doesNotMatch(await card.innerText(), /源版本|SHA-256/i);
      assert.ok(!(await card.innerText()).includes(c.sourceSha256.slice(0, 12)));
      assert.ok(!(await card.innerText()).includes(c.sourceVersion.slice(0, 12)));
      for (const [j, passage] of c.passages.entries()) {
        const quote = card.locator('blockquote').nth(j);
        await quote.waitFor();
        await quote.locator('..').locator('p').filter({ hasText: passage.locator }).waitFor();
        assert.equal(await quote.textContent(), passage.excerpt);
      }
      await card.getByRole('button', { name: '查看原件', exact: true }).waitFor();
    }
    const noOverflow = async () => {
      const sizes = await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth, document.body.scrollWidth]);
      assert.ok(Math.max(...sizes) <= viewport.width, device + ' 横向溢出 ' + sizes.join('/'));
    };
    await noOverflow();
    // Restore through the browser's conversation list before downloading the delivered citation.
    const conversationId = response.request().postDataJSON().conversationId;
    if (mobile) await page.getByRole('button', { name: '会话历史', exact: true }).click();
    const historyLoaded = page.waitForResponse(r => r.url() === ctx.app + api + '/conversations/' + conversationId);
    await page.locator('#ai-history button[aria-current="true"]').click();
    const restoredHistory = await historyLoaded;
    assert.equal(restoredHistory.status(), 200);
    const { conversation: { title } } = await restoredHistory.json();
    assert.ok(title);
    const threadTitle = page.locator('h1').filter({ hasText: title });
    await threadTitle.waitFor({ state: 'attached' });
    await threadTitle.waitFor({ state: mobile ? 'hidden' : 'visible' });
    await cards.last().locator('blockquote').filter({ hasText: citations[0].passages[0].excerpt }).waitFor();
    const button = cards.last().getByRole('button', { name: '查看原件', exact: true });
    await button.scrollIntoViewIfNeeded();
    if (ctx.preview) await page.screenshot({ path: join(ctx.preview, device + '-knowledge.png') });
    const [download, ok] = await Promise.all([
      page.waitForEvent('download'), page.waitForResponse(r => r.url() === proxyUrl), button.click(),
    ]);
    assert.deepEqual(ok.request().postDataJSON(), reference(plan.doc, citations[0].passages[0].chunkId));
    assert.equal(ok.status(), 200);
    assert.equal(await download.failure(), null);
    assert.equal(sha(await readFile(await download.path())), plan.doc.digest);
    await setDocumentAvailability(ctx, [plan.doc.id], false);
    try {
      checkingRevocation = true;
      const [denial] = await Promise.all([page.waitForResponse(r => r.url() === proxyUrl), button.click()]);
      assert.deepEqual(denial.request().postDataJSON(), reference(plan.doc, citations[0].passages[0].chunkId));
      assert.equal(denial.status(), 404);
      assert.equal((await denial.json()).error?.code, 'DOCUMENT_UNAVAILABLE');
      await answer.getByRole('alert').filter({ hasText: '权限已变更或原件已下线' }).first().waitFor();
      assert.equal(await page.locator('blockquote').count(), 0);
      assert.equal(await answer.getByRole('button', { name: '查看原件' }).count(), 0);
      assert.equal(hasCanary(await page.locator('body').textContent()), false);
      if (mobile) await page.getByRole('button', { name: '会话历史', exact: true }).click();
      const [restored] = await Promise.all([
        page.waitForResponse(r => r.url() === ctx.app + api + '/conversations/' + conversationId),
        page.locator('#ai-history button[aria-current="true"]').click(),
      ]);
      assert.equal(restored.status(), 200);
      unavailableCitation((await restored.json()).messages.at(-1));
      await answer.getByRole('status').filter({ hasText: '权限已变更或原件已下线' }).waitFor();
      assert.equal(await page.locator('blockquote').count(), 0);
      await noOverflow();
      assert.ok(network404Diagnostics <= 1, '重复的下载失权诊断');
    } finally { await setDocumentAvailability(ctx, [plan.doc.id], true); }
    assert.deepEqual(errors, []);
    assert.deepEqual(exceptions, []);
    assert.equal(report.privacy.requests - before.requests, 2, '缺少搜索及获权摘录的模型 HTTP 往返');
    assert.equal(report.privacy.authorizedReplies - before.authorizedReplies, 1);
    report.browsers.push({ viewport, consoleErrors: errors.length, pageErrors: exceptions.length,
      expectedHttp404Diagnostics: network404Diagnostics, downloadedSha256: plan.doc.digest,
      toolNames, modelRequests: report.privacy.requests - before.requests });
  } finally { await context.close(); }
}

async function gate(name, verify, summary) {
  if (interrupted) throw new Error(interrupted);
  const n = report.gates.length + 1;
  const item = { number: n, name, status: 'running' };
  report.gates.push(item);
  try {
    await verify();
    if (interrupted) throw new Error(interrupted);
    item.status = 'passed';
    console.log('PASS [' + n + '/5] ' + name + (summary ? ' · ' + summary() : ''));
  } catch (error) { item.status = 'failed'; throw error; }
}

async function reportPath() {
  if (!process.env.COLLIERS_AI_V2_KNOWLEDGE_REPORT) return;
  const file = resolve(root, process.env.COLLIERS_AI_V2_KNOWLEDGE_REPORT);
  insideRoot(file);
  assert.ok(file.endsWith('.json'), '报告须为 JSON 文件');
  const parent = dirname(file);
  let existing = parent;
  while (!await exists(existing)) existing = dirname(existing);
  insideRoot(join(await realpath(existing), 'parent-check'));
  await mkdir(parent, { recursive: true });
  insideRoot(join(await realpath(parent), 'parent-check'));
  return file;
}

const onInt = () => { interrupted = 'SIGINT'; };
const onTerm = () => { interrupted = 'SIGTERM'; };
process.on('SIGINT', onInt);
process.on('SIGTERM', onTerm);
let output;
try {
  output = await reportPath();
  const build = Object.values(JSON.parse(await readFile(join(root, '.next/app-path-routes-manifest.json'), 'utf8')));
  for (const path of ['/ai', ...['/status', '/chat', '/conversations', '/conversations/[id]', '/knowledge/document'].map(p => api + p)]) {
    assert.ok(build.includes(path), '需要包含阶段 2 路由的本地生产构建 ' + path);
  }
  report.buildId = (await readFile(join(root, '.next/BUILD_ID'), 'utf8')).trim();
  const postgrest = await binary('postgrest', process.env.POSTGREST_PATH, ['/opt/homebrew/bin/postgrest']);
  const { chromium } = require(process.env.PERF_PLAYWRIGHT_MODULE || 'playwright-core');
  const chromePath = process.env.PERF_BROWSER_EXECUTABLE
    ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined);
  const channel = process.env.PERF_BROWSER_CHANNEL || 'chrome';
  const executablePath = chromePath && (!process.env.PERF_BROWSER_CHANNEL || process.env.PERF_BROWSER_EXECUTABLE)
    ? await binary('Chrome', chromePath) : undefined;
  const directory = await mkdtemp(join(root, '.colliers-ai-v2-knowledge-'));
  cleanup.push({ name: '临时目录', close: () => rm(directory, { recursive: true, force: true }) });
  const previousTemp = process.env.TMPDIR;
  process.env.TMPDIR = directory;
  cleanup.push({ name: 'TMPDIR', close() {
    if (previousTemp === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previousTemp;
  } });
  const storageDir = join(directory, 'objects');
  const env = { PATH: process.env.PATH ?? '/usr/bin:/bin', TMPDIR: directory, LANG: 'C', LC_ALL: 'C', NODE_USE_ENV_PROXY: '0' };
  const lib = await loadKnowledgeIndexer(directory);
  const useCiPg = process.env.COLLIERS_AI_V2_USE_CI_PG === '1';
  if (useCiPg) assert.equal(process.env.GITHUB_ACTIONS, 'true');
  const pgPort = useCiPg ? Number(process.env.LEASE_TEST_PG_PORT) : await startPostgres(directory, env);
  assert.ok(Number.isInteger(pgPort) && pgPort > 0 && pgPort <= 65535, '缺少隔离 PG17 服务端口');
  const db = await createAiQueryTestDatabase();
  cleanup.push({ name: '测试数据库', close: () => db.close() });
  report.postgres = db.version;
  await seed(db);
  await installKnowledgeAuthority(db.setup);
  await installNonPitchDrafts(db.setup);
  await controlVersion(db.setup);
  const rest = await startPostgrest(db, pgPort, postgrest, env);
  const gateway = await startGateway(db, rest, storageDir);
  const client = createClient(gateway, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const localProvider = lib.createDeterministicLocalEmbeddingProvider();
  const provider = embeddingOrigin ? lib.createBgeM3EmbeddingProvider({ baseUrl: embeddingOrigin, endpointTrust: 'compliant-internal' })
    : localProvider;
  report.embeddingModel = provider.modelId;
  const ctx = { sql: db.setup, storageDir, gateway, client, lib, provider, localProvider };
  await indexCorpus(ctx);
  await gate('固定 20 题原件 Top-5 命中率', () => rankings(ctx), () => report.hits + '/20');
  const model = await startModel();
  const preloadPath = join(directory, 'transport.cjs');
  await writeFile(preloadPath, preload, { mode: 0o600 });
  ctx.app = (await startNext(gateway, model, env, preloadPath)).app;
  const status = await getJson(apiRequest(ctx.app, owner, '/status'));
  assert.ok(status.enabled && status.model.available);
  await gate('交付引用版本、定位与代理原件回查', () => deliveredCitations(ctx),
    () => report.citations.originals + '/' + report.citations.checked);
  await gate('跨账号、楼宇、子市场及文档隔离', () => isolation(ctx));
  await gate('实时撤权、版本漂移与历史降级', () => revocations(ctx));
  await gate('获权摘录供模型阅读与桌面、手机 Chrome 闭环', async () => {
    const browser = await chromium.launch({ headless: true, env, downloadsPath: directory,
      handleSIGINT: false, handleSIGTERM: false,
      ...(executablePath ? { executablePath } : { channel: channel === 'chromium' ? undefined : channel }) });
    cleanup.push({ name: 'Chrome', close: () => browser.close() });
    report.chrome = browser.version();
    if (process.env.COLLIERS_AI_V2_KNOWLEDGE_PREVIEW_DIR) {
      ctx.preview = resolve(root, process.env.COLLIERS_AI_V2_KNOWLEDGE_PREVIEW_DIR);
      await mkdir(ctx.preview, { recursive: true });
    }
    await browserTurn(ctx, browser, false);
    await browserTurn(ctx, browser, true);
    assert.equal(report.privacy.violations, 0);
    assert.deepEqual(report.errors, { console: 0, page: 0, gateway: 0, model: 0, cleanup: 0 });
  });
} catch (error) {
  const failed = report.gates.find(item => item.status === 'failed');
  const label = failed ? '[' + failed.number + '/5] ' + failed.name : '前置环境或夹具';
  console.error('FAIL ' + label + ' · ' + error.message);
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
  process.off('SIGINT', onInt);
  process.off('SIGTERM', onTerm);
  if (interrupted) process.exitCode = interrupted === 'SIGINT' ? 130 : 143;
  report.status = process.exitCode ? 'failed' : 'passed';
  if (output) {
    const file = await open(output, constants.O_CREAT | constants.O_WRONLY | constants.O_TRUNC | constants.O_NOFOLLOW, 0o600);
    try { await file.writeFile(JSON.stringify(report, null, 2) + '\n'); }
    finally { await file.close(); }
  }
}
