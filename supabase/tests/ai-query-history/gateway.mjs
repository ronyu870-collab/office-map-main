// Historical index RPC and current audit adapters through Supabase JS, PostgREST and disposable PostgreSQL 17.
// SQL session fixtures verify current ownership; not a real GoTrue sign-in claim.
import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdtemp, writeFile, readFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { rolldown } from 'rolldown';
import { createClient } from '@supabase/supabase-js';
import { OWNER, ADMIN } from '../lease-change-history/database.mjs';
import { createAiQueryTestDatabase, SESSION } from '../ai-query-authority/database.mjs';
import { loadAuditPrerequisites, applyAdminOnly } from '../ai-admin-only/database.mjs';
import { addSnapshotFixture, BUILDINGS } from '../ai-query-authority/snapshot-fixture.mjs';
import { installAi5QuarterlyFixture } from '../ai-query-authority/ai5-fixture.mjs';
import { installUnifiedQueryAuthority } from '../ai-query-authority/unified-fixture.mjs';

const db = await createAiQueryTestDatabase(), results = [], root = process.cwd();
const temporary = await mkdtemp(path.join(tmpdir(), 'colliers-history-rpc-'));
const role = `history_gateway_${randomBytes(8).toString('hex')}`, password = randomBytes(32).toString('hex'), secret = randomBytes(48).toString('hex');
let server;
const check = async (scenario, fn) => { await fn(); results.push({ scenario, status: 'passed' }); console.log('PASS ' + scenario); };
const migration = file => readFile(new URL('../../migrations/' + file, import.meta.url), 'utf8');
const adminSession = randomUUID();
try {
  await loadAuditPrerequisites(db); await applyAdminOnly(db); await addSnapshotFixture(db);
  for (const file of ['20261113042352_ai_query_result_recovery.sql', '20261113145743_ai_query_group_dimensions.sql', '20261115103701_ai_query_available_periods.sql', '20261115173338_ai_query_own_history.sql']) await db.setup.query(await migration(file));
  await installAi5QuarterlyFixture(db.setup, migration);
  await db.setup.query('insert into auth.sessions(id,user_id) values($1,$2)', [adminSession, ADMIN]);
  await installUnifiedQueryAuthority(db.setup);
  await db.setup.query("update public.user_roles set role='admin' where user_id=$1", [OWNER]);
  await db.setup.query('update private.ai_query_control set enabled=true');
  const exports = { auditStore: ['createRpcAuditPort'], serverAuthority: ['loadDataAuthority'], admission: ['runAuditedSubmission'],
    conversationStore: ['readConversation'], semanticExecution: ['prepareSemanticExecution', 'attachSemanticExecution'],
    snapshotReader: ['readQuerySnapshots'], executePlan: ['executeQueryPlan'], recovery: ['readOwnResult','recoverOwnResult'],
    historyToken: ['sealHistoryToken','unsealHistoryToken'], auditCrypto: ['encryptAuditContent','decryptAuditContent'] };
  const bundle = await rolldown({ input: '\0history-adapters', platform: 'node', resolve: { alias: {
    '@': root, 'server-only': path.join(root, 'node_modules/next/dist/compiled/server-only/empty.js'),
  } }, plugins: [{
    name: 'actual-history-adapters', resolveId(id) { if (id === '\0history-adapters') return id; },
    load(id) { if (id === '\0history-adapters') return Object.entries(exports).map(([file, names]) =>
      `export {${names.join(',')}} from ${JSON.stringify(root + '/src/lib/intelligence/query/' + file + '.ts')};`).join('\n'); },
  }] });
  let compiled;
  try { compiled = (await bundle.generate({ format: 'cjs', codeSplitting: false })).output.find(file => file.type === 'chunk').code; }
  finally { await bundle.close(); }
  const modulePath = path.join(temporary, 'actual-history.cjs'); await writeFile(modulePath, compiled);
  const api = createRequire(import.meta.url)(modulePath);
  const socket = createServer(); socket.listen(0, '127.0.0.1'); await once(socket, 'listening');
  const port = socket.address().port; await new Promise(resolve => socket.close(resolve)); const url = `http://127.0.0.1:${port}`;
  await db.setup.query(`create role ${role} login noinherit password '${password}'; grant anon,authenticated,service_role to ${role}`);
  server = spawn(process.env.POSTGREST_PATH || 'postgrest', [], { env: { PATH: process.env.PATH,
    PGRST_DB_URI: `postgresql://${role}:${password}@127.0.0.1:${process.env.LEASE_TEST_PG_PORT}/${db.database}`,
    PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: secret, PGRST_SERVER_HOST: '127.0.0.1', PGRST_SERVER_PORT: String(port) }, stdio: ['ignore', 'ignore', 'pipe'] });
  server.stderr.resume(); let startError; server.on('error', error => { startError = error; }); let ready = false;
  for (let i = 0; i < 100; i++) {
    if (startError || server.exitCode !== null) throw new Error('POSTGREST_START_FAILED');
    try { if ((await fetch(url, { signal: AbortSignal.timeout(1000) })).ok) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'Actual PostgREST required');
  const token = roleName => {
    const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const body = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ role: roleName, sub: OWNER, exp: Math.floor(Date.now() / 1000) + 300 })}`;
    return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
  };
  const client = roleName => createClient(url, 'synthetic-publishable', { accessToken: async () => token(roleName), global: { fetch: (input, options) => {
    const target = new URL(input); assert.equal(target.origin, url); assert.ok(target.pathname.startsWith('/rest/v1/'));
    target.pathname = target.pathname.slice('/rest/v1'.length); return fetch(target, options);
  } } });
  const service = client('service_role'), signal = () => new AbortController().signal;
  const identity = { actorId: OWNER, effectiveUserId: OWNER, sessionId: SESSION, expiresAt: Date.now() + 300000 };
  const keys = { keyId: 'history-isolated-v1', encryptionKey: randomBytes(32), digestKey: randomBytes(32) };
  const audit = api.createRpcAuditPort(service, identity, keys), conversationId = randomUUID();
  const authorityFor = (who = identity) => api.loadDataAuthority(service, who, signal());
  const raw = async (input, who = identity, revision) => service.rpc('ai_query_history', { p_actor: who.actorId, p_effective: who.effectiveUserId,
    p_session: who.sessionId, p_revision: revision ?? (await authorityFor(who)).permissionRevision, p_input: input });
  async function history(input, who = identity) {
    const revision = (await authorityFor(who)).permissionRevision;
    const { data, error } = await raw(input, who, revision);
    if (error) throw new Error('QUERY_HISTORY_UNAVAILABLE', { cause: error });
    if (data?.allowed !== true || data.permissionRevision !== revision) throw new Error('QUERY_DENIED');
    return data;
  }
  const record = (requestId, id = requestId) => history({ action: 'record', requestId, conversationId: id });
  const list = (archived = false, who = identity, before = {}) => history({ action: 'list', archived, ...before }, who);
  const archive = (id, archived) => history({ action: 'archive', conversationId: id, archived });
  const currentResult = (requestId, who = identity) => api.readOwnResult(service, who, requestId, 'archive', signal());
  async function restore(requestId, who = identity) {
    return api.recoverOwnResult(service, who, keys, requestId, await currentResult(requestId, who), signal(), { reauthorizedHistory: true });
  }
  const decrypt = (cipher, requestId, eventId) => JSON.parse(api.decryptAuditContent(cipher,
    { requestId, eventId, actorId: OWNER, effectiveUserId: OWNER }, new Map([[keys.keyId, keys.encryptionKey]])));
  async function setModuleFlag(module, state) {
    await db.setup.query("update public.site_system_config set value=jsonb_set(value,array[$1],to_jsonb($2::text)) where key='module_flags'", [module, state]);
  }
  let executionCount = 0;
  async function submit(question, parentRequestId, id = conversationId) {
    const requestId = randomUUID(), turn = { id, ...(parentRequestId ? { parentRequestId } : {}) }; let prepared;
    const outcome = await api.runAuditedSubmission({ requestId, submittedText: question, plan: { resolution: 'server_semantic/1' },
      authority: await authorityFor(), signal: signal(), metadata: { protocol: 'research-conversation/1', conversation: turn } }, audit, {
      freshAuthority: authorityFor,
      prepare: async authority => {
        prepared = await api.prepareSemanticExecution({ client: service, keys, identity, authority, audit, requestId,
          conversation: turn, question, receivedAt: new Date('2026-11-15T00:00:00Z'), signal: signal(), allowStandaloneModel: false });
        return { plan: prepared.resolution.kind === 'plan' ? prepared.resolution.plan : null,
          ...(prepared.resolution.kind === 'clarification' ? { clarification: prepared.resolution.clarification } : {}), metadata: prepared.metadata };
      },
      execute: async (plan, authority) => { executionCount++; return api.attachSemanticExecution(api.executeQueryPlan(plan,
        await api.readQuerySnapshots(service, identity, authority, plan, signal())), prepared); },
    });
    assert.equal(outcome.status, 'ready', JSON.stringify(outcome)); return { requestId, outcome, turn };
  }
  const first = await submit('CBD最新季度的净有效租金是多少');
  const second = await submit('看看最近两个季度的变化', first.requestId);
  await check('T10: 从真实加密审计回填索引，归档恢复不重复保存或执行', async () => {
    const candidates = await history({ action: 'candidates' });
    assert.deepEqual(candidates.records.map(row => row.requestId), [second.requestId, first.requestId]);
    const records = candidates.records.map(({ requestId, event }) => {
      assert.equal(event.request_id, requestId);
      assert.equal(event.kind, 'received');
      const receipt = decrypt(event.cipher, requestId, event.event_id).content;
      assert.equal(receipt.metadata.protocol, 'research-conversation/1');
      assert.equal(receipt.metadata.conversation.id, conversationId);
      return { requestId, conversationId: receipt.metadata.conversation.id };
    });
    await history({ action: 'index', records });
    const page = await list();
    assert.equal(page.records.length, 1);
    assert.equal(page.records[0].last_request_id, second.requestId);
    assert.equal(page.records[0].conversation_id, conversationId);
    assert.deepEqual((await history({ action: 'turns', conversationId })).records.map(row => row.request_id), [second.requestId, first.requestId]);
    const columns = (await db.setup.query("select column_name from information_schema.columns where table_schema='private' and table_name in ('ai_query_history_threads','ai_query_history_index')")).rows.map(row => row.column_name);
    assert.ok(!columns.some(name => /answer|result|question|body/.test(name)));
    const restored = await restore(second.requestId);
    assert.deepEqual(restored.result, second.outcome.result);
    assert.equal(executionCount, 2);
    await restored.recheck();
  });
  await check('T10/T17: 修改当前数值后仍恢复原季度、来源和数据版本', async () => {
    await db.setup.query('update public.building_metrics set net_effective_rent=999 where building_id=$1 and record_year=2026 and record_quarter=3', [BUILDINGS[0]]);
    assert.equal((await history({ action: 'locate', requestId: first.requestId })).conversationId, conversationId);
    const restored = await restore(first.requestId);
    assert.deepEqual(restored.result, first.outcome.result);
    assert.equal(executionCount, 2);
    await restored.recheck();
  });
  await check('重查沿用原审计中的绝对计划、季度和楼宇范围', async () => {
    const authority = await authorityFor();
    const stored = await api.readConversation(service, identity, keys, authority, first.turn, first.requestId, signal());
    const restored = await restore(first.requestId);
    const plan = restored.result.parameters.executedPlan;
    assert.deepEqual(plan, first.outcome.result.parameters.executedPlan);
    assert.deepEqual(stored.plan, plan);
    const fresh = api.executeQueryPlan(plan, await api.readQuerySnapshots(service, identity, authority, plan, signal()));
    assert.notDeepEqual(fresh.table, first.outcome.result.table);
    assert.deepEqual(plan.period, { year: 2026, quarter: 3 });
  });
  await check('原澄清消息和选项可恢复，未执行的查询没有结果事件', async () => {
    const id = randomUUID(), cid = randomUUID(), authority = await authorityFor();
    const clarification = { code: 'conditions_required', reason: 'metric_required', message: '请选择需要分析的指标。',
      options: [{ id: 'rent', label: '净有效租金', question: 'CBD净有效租金是多少' }] };
    await audit.receive({ requestId: id, submittedText: '分析一下', plan: { resolution: 'server_semantic/1' }, authority,
      metadata: { protocol: 'research-conversation/1', conversation: { id: cid } } });
    await audit.append(id, 'running', { permissionRevision: authority.permissionRevision });
    await audit.append(id, 'denied', { reason: 'clarification_required', response: clarification,
      resolution: { protocol: 'research-conversation/1', turn: 1, semanticContext: { version: 'colliers-semantic-context/1',
        comparisonSubmarkets: [], pending: { question: '分析一下', clarification } } } });
    await record(id, cid);
    assert.equal((await history({ action: 'locate', requestId: id })).conversationId, cid);
    const selected = await api.readConversation(service, identity, keys, authority, { id: cid }, id, signal());
    assert.equal(selected.state, 'denied');
    assert.deepEqual(selected.clarification, clarification);
    assert.equal(selected.plan, undefined);
    const result = await currentResult(id);
    assert.equal(result.state, 'denied');
    assert.deepEqual(result.events, []);
    await archive(cid, true);
  });
  await check('T11: 标题加密、索引只返回本人数据、归档和恢复保留原审计', async () => {
    const beforeEvents = (await db.setup.query('select count(*)::int n from private.ai_query_audit_events')).rows[0].n;
    const title = 'CBD季度工作记录', titleEventId = randomUUID();
    const titleCipher = api.encryptAuditContent(JSON.stringify({ kind: 'history-title/1', title }),
      { requestId: conversationId, eventId: titleEventId, actorId: OWNER, effectiveUserId: OWNER }, keys.keyId, keys.encryptionKey);
    await history({ action: 'rename', conversationId, titleEventId, titleCipher });
    const stored = (await db.setup.query('select * from private.ai_query_history_threads where conversation_id=$1', [conversationId])).rows[0];
    assert.ok(!JSON.stringify(stored).includes(title));
    const page = await list();
    assert.equal(page.records.length, 1);
    const [thread] = page.records;
    assert.equal(thread.actor_id, OWNER);
    assert.deepEqual(decrypt(thread.title_cipher, conversationId, thread.title_event_id), { kind: 'history-title/1', title });
    await archive(conversationId, true);
    assert.equal((await list()).records.length, 0);
    assert.ok((await list(true)).records.some(entry => entry.conversation_id === conversationId));
    await archive(conversationId, false);
    assert.ok((await list()).records.some(entry => entry.conversation_id === conversationId));
    assert.equal((await db.setup.query('select count(*)::int n from private.ai_query_audit_events')).rows[0].n, beforeEvents);
    assert.ok((await db.setup.query("select count(*)::int n from private.ai_query_history_access where action in ('rename','archive') and outcome='allowed'")).rows[0].n >= 3);
  });
  const newSession = randomUUID();
  await db.setup.query('insert into auth.sessions(id,user_id) values($1,$2)', [newSession, OWNER]);
  const currentIdentity = { ...identity, sessionId: newSession };
  await check('T12: 新会话必须打开本人归档，签名继续上下文仍复核原来源', async () => {
    const authority = await authorityFor(currentIdentity);
    await assert.rejects(api.readConversation(service, currentIdentity, keys, authority, { id: conversationId }, first.requestId, signal()), /QUERY_DENIED/);
    assert.equal((await history({ action: 'locate', requestId: first.requestId }, currentIdentity)).conversationId, conversationId);
    const restored = await restore(first.requestId, currentIdentity);
    await restored.recheck();
    const resumeToken = api.sealHistoryToken(currentIdentity, authority.permissionRevision, 'history-resume',
      { conversationId, requestId: first.requestId }, keys);
    const conversation = { id: conversationId, parentRequestId: first.requestId, resumeToken };
    const inherited = await api.readConversation(service, currentIdentity, keys, authority, conversation, first.requestId, signal());
    assert.equal(inherited.plan.metric, 'rent');
    const tampered = { ...conversation, resumeToken: (resumeToken[0] === 'x' ? 'y' : 'x') + resumeToken.slice(1) };
    await assert.rejects(api.readConversation(service, currentIdentity, keys, authority, tampered, first.requestId, signal()), /QUERY_DENIED/);
  });
  const another = { ...identity, actorId: ADMIN, effectiveUserId: ADMIN, sessionId: adminSession };
  await check('T11/T12: 其他有资格管理员不能列表、定位、打开或修改本人的记录', async () => {
    assert.equal((await list(false, another)).records.length, 0);
    for (const input of [{ action: 'locate', requestId: first.requestId }, { action: 'turns', conversationId },
      { action: 'archive', conversationId, archived: true }, { action: 'rename', conversationId }]) {
      await assert.rejects(history(input, another), /QUERY_DENIED/);
    }
    await assert.rejects(restore(first.requestId, another), /QUERY_DENIED/);
    const missing = await raw({ action: 'locate', requestId: randomUUID() }, another);
    assert.deepEqual(missing.data, (await raw({ action: 'locate', requestId: first.requestId }, another)).data);
  });
  await check('T12/T18: 撤销来源、模块、会话或角色后不交付历史结果', async () => {
    await db.setup.query('update public.buildings set merged_into_id=$2 where id=$1', [BUILDINGS[0], BUILDINGS[1]]);
    await assert.rejects(restore(first.requestId), /QUERY_DENIED/);
    await db.setup.query('update public.buildings set merged_into_id=null where id=$1', [BUILDINGS[0]]);
    const restored = await restore(first.requestId);
    const revision = (await authorityFor()).permissionRevision;
    const failed = randomUUID();
    await audit.receive({ requestId: failed, submittedText: '再看一次', plan: { resolution: 'server_semantic/1' },
      authority: await authorityFor(), metadata: { protocol: 'research-conversation/1',
        conversation: { id: conversationId, parentRequestId: first.requestId } } });
    await audit.append(failed, 'failed', { reason: 'synthetic_context_expiry' });
    await record(failed, conversationId);
    await setModuleFlag('ai_entry', 'off');
    await assert.rejects(restored.recheck(), /QUERY_DENIED/);
    await assert.rejects(list(), /QUERY_DENIED/);
    assert.deepEqual((await raw({ action: 'rename', conversationId }, identity, revision)).data, { allowed: false });
    await setModuleFlag('ai_entry', 'admin_only');
    await db.setup.query("update auth.sessions set not_after=now()-interval '1 second' where id=$1", [SESSION]);
    assert.deepEqual((await raw({ action: 'list' }, identity, revision)).data, { allowed: false });
    await assert.rejects(restore(first.requestId), /QUERY_DENIED/);
    await db.setup.query('update auth.sessions set not_after=null where id=$1', [SESSION]);
    await db.setup.query("update public.user_roles set role='viewer' where user_id=$1", [OWNER]);
    assert.deepEqual((await raw({ action: 'list' }, identity, revision)).data, { allowed: false });
    await assert.rejects(restore(first.requestId), /QUERY_DENIED/);
    await db.setup.query("update public.user_roles set role='admin' where user_id=$1", [OWNER]);
    assert.deepEqual((await raw({ action: 'list' }, { ...identity, effectiveUserId: ADMIN }, revision)).data, { allowed: false });
  });
  async function submitFailed(requestId, text, conversationId) {
    await audit.receive({ requestId, submittedText: text, plan: { operation: 'list', fields: [], period: null, scope: { inventory: 'tracked' } },
      authority: await authorityFor(), metadata: conversationId
        ? { protocol: 'research-conversation/1', conversation: { id: conversationId } }
        : { relation: 'initial_structured_submission' } });
    await audit.append(requestId, 'failed', { reason: 'synthetic_terminal' });
    await record(requestId, conversationId);
  }
  await check('T15: 15个对话的分页无重复，游标绑定会话、权限与页面条件', async () => {
    for (let i = 0; i < 17; i++) await submitFailed(randomUUID(), `分页合成问题${i}`);
    const page = await list();
    assert.equal(page.records.length, 15);
    assert.equal(page.hasMore, true);
    const last = page.records.at(-1);
    const before = { beforeTime: last.updated_at, beforeId: last.conversation_id };
    const secondPage = await list(false, identity, before);
    assert.equal(new Set([...page.records, ...secondPage.records].map(row => row.conversation_id)).size, 18);
    assert.equal(secondPage.hasMore, false);
    const revision = (await authorityFor()).permissionRevision;
    const binding = { action: 'list', search: 'cbd', archived: false };
    const cursor = api.sealHistoryToken(identity, revision, 'history-page', { binding, before }, keys);
    assert.deepEqual(api.unsealHistoryToken(cursor, identity, revision, 'history-page', keys), { binding, before });
    assert.throws(() => api.unsealHistoryToken(cursor, currentIdentity, revision, 'history-page', keys), /QUERY_DENIED/);
    await setModuleFlag('company_lookup', 'off');
    const newRevision = (await authorityFor()).permissionRevision;
    assert.notEqual(newRevision, revision);
    assert.throws(() => api.unsealHistoryToken(cursor, identity, newRevision, 'history-page', keys), /QUERY_DENIED/);
    assert.deepEqual((await raw({ action: 'list', ...before }, identity, revision)).data, { allowed: false });
    await setModuleFlag('company_lookup', 'admin_only');
  });
  await check('长对话每页只返回十轮摘要，指定轮次只恢复本轮', async () => {
    const cid = randomUUID(), ids = [];
    for (let i = 0; i < 12; i++) {
      const id = randomUUID(); ids.push(id);
      await submitFailed(id, `长对话合成问题${i}`, cid);
    }
    const page = await history({ action: 'turns', conversationId: cid });
    assert.equal(page.records.length, 10);
    assert.equal(page.hasMore, true);
    assert.equal(page.selected.request_id, ids.at(-1));
    const last = page.records.at(-1);
    const previous = await history({ action: 'turns', conversationId: cid, beforeTime: last.submitted_at, beforeId: last.request_id });
    assert.equal(previous.records.length, 2);
    assert.equal(previous.hasMore, false);
    assert.equal(new Set([...page.records, ...previous.records].map(turn => turn.request_id)).size, 12);
    const exact = await history({ action: 'turns', conversationId: cid, requestId: ids[0] });
    assert.equal(exact.selected.request_id, ids[0]);
    assert.ok(new Date(exact.selected.submitted_at).getFullYear() > 2020);
    const selected = await service.rpc('ai_query_context_read', { p_actor: OWNER, p_effective: OWNER,
      p_session: SESSION, p_request_id: exact.selected.request_id });
    assert.equal(selected.error, null);
    assert.equal(selected.data.allowed, true);
    const event = selected.data.events[0];
    assert.equal(event.request_id, ids[0]);
    assert.equal(decrypt(event.cipher, ids[0], event.event_id).content.submittedText, '长对话合成问题0');
    const result = await currentResult(ids[0]);
    assert.equal(result.state, 'failed');
    assert.deepEqual(result.events, []);
  });
  await check('T18: 历史RPC仅服务端可执行，所有历史表RLS开启且服务角色不能直读', async () => {
    for (const name of ['ai_query_history_threads','ai_query_history_index','ai_query_history_access']) {
      assert.equal((await db.setup.query('select relrowsecurity from pg_class where oid=$1::regclass', [`private.${name}`])).rows[0].relrowsecurity, true);
      for (const actor of ['anon','authenticated','service_role']) assert.equal((await db.setup.query('select has_table_privilege($1,$2,$3) allowed', [actor, `private.${name}`, 'select'])).rows[0].allowed, false);
    }
    for (const actor of ['anon','authenticated']) {
      const response = await client(actor).rpc('ai_query_history', { p_actor: OWNER, p_effective: OWNER, p_session: SESSION,
        p_revision: (await authorityFor()).permissionRevision, p_input: { action: 'list' } });
      assert.equal(response.error.code, '42501');
    }
  });
  await check('索引批次失败回滚，不将部分保存宣称完整成功', async () => {
    const id = randomUUID();
    await audit.receive({ requestId: id, submittedText: '回滚合成', plan: null, authority: await authorityFor() });
    const result = await raw({ action: 'index', records: [{ requestId: id, conversationId: id }, { requestId: randomUUID(), conversationId: randomUUID() }] });
    assert.equal(result.error.code, '42501');
    assert.equal((await db.setup.query('select count(*)::int n from private.ai_query_history_index where request_id=$1', [id])).rows[0].n, 0);
  });
  await check('历史索引不可用时阻断保存及列表，仍可恢复原归档和原计划', async () => {
    await db.setup.query('revoke execute on function public.ai_query_history(uuid,uuid,uuid,text,jsonb) from service_role');
    await assert.rejects(record(first.requestId, conversationId), /QUERY_HISTORY_UNAVAILABLE/);
    await assert.rejects(list(), /QUERY_HISTORY_UNAVAILABLE/);
    const restored = await restore(first.requestId);
    assert.deepEqual(restored.result.parameters.executedPlan, first.outcome.result.parameters.executedPlan);
    await restored.recheck();
  });
  await mkdir('verification/ai-query-history', { recursive: true });
  await writeFile('verification/ai-query-history/gateway.json', JSON.stringify({ database: db.version, scenarios: results, production: false, realAuth: false }, null, 2) + '\n');
  console.log(`PASS ${results.length} own history SDK/PostgREST/PostgreSQL scenarios`);
} finally {
  if (server && server.exitCode === null) { server.kill('SIGTERM'); await once(server, 'exit').catch(() => {}); }
  await db.close();
  // The gateway role exists only in this isolated cluster and owns no business data.
  const pg = (await import('pg')).default;
  const admin = new pg.Client({ host: '127.0.0.1', port: Number(process.env.LEASE_TEST_PG_PORT), user: 'postgres', password: 'synthetic_ci_only', database: 'postgres' });
  await admin.connect(); try { await admin.query(`drop role if exists ${role}`); } finally { await admin.end(); }
  await rm(temporary, { recursive: true, force: true });
}
