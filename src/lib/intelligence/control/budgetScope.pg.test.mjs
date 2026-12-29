// @vitest-environment node
// Opt in only with the socket of a new, local-only PostgreSQL 17 cluster.
// The original function runs first, then the upgrade is applied twice.
// Reproduce from the repository root with PostgreSQL 17 bin on PATH (no external DSN):
// (set -eu
//   export AI_CONTROL_TEST_PG_SOCKET="$(mktemp -d /private/tmp/ai-control-pg17.XXXXXX)"
//   dir="$AI_CONTROL_TEST_PG_SOCKET"
//   initdb -D "$dir/data" --username=postgres --auth-local=trust --auth-host=reject --no-locale -E UTF8
//   pg_ctl -D "$dir/data" -l "$dir/server.log" -o "-c listen_addresses='' -p 5432 -k $dir" -w start
//   trap 'pg_ctl -D "$dir/data" -m fast -w stop' EXIT
//   npx vitest run src/lib/intelligence/control/budgetScope.pg.test.mjs
// )
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { expect, it } from 'vitest';

const socket = process.env.AI_CONTROL_TEST_PG_SOCKET;
const migration = name => readFile(new URL('../../../../supabase/migrations/' + name, import.meta.url), 'utf8');

it.runIf(socket)('keeps routing and budget drafts independent and guards their publication inside PostgreSQL', async () => {
  expect(socket).toMatch(/^\/(?:private\/)?tmp\/ai-control-pg17\.[a-zA-Z0-9]+$/);
  const connection = { host: socket, port: 5432, user: 'postgres', password: 'synthetic-only', ssl: false };
  const admin = new pg.Client({ ...connection, database: 'postgres' });
  await admin.connect();
  const database = 'control_synthetic_' + randomUUID().replaceAll('-', '');
  const setup = new pg.Client({ ...connection, database });
  const service = new pg.Client({ ...connection, database });
  const actor = randomUUID(), session = randomUUID();
  const manage = async (action, input = {}) => (await service.query(
    'select public.ai_control_manage($1,$2,$3,$4) as r', [actor, session, action, input],
  )).rows[0].r;
  try {
    const server = (await admin.query(`select current_setting('server_version_num')::int as version,
      current_setting('listen_addresses') as addresses, current_setting('data_directory') as directory`)).rows[0];
    expect(server.directory).toBe(socket + '/data');
    expect(server.addresses).toBe('');
    expect(Math.floor(server.version / 10000)).toBe(17);
    for (const role of ['anon', 'authenticated', 'service_role']) {
      if (!(await admin.query('select 1 from pg_roles where rolname=$1', [role])).rowCount) {
        await admin.query('create role ' + role);
      }
    }
    await admin.query('create database ' + database);
    await setup.connect();
    await service.connect();
    await service.query('set role service_role');
    await setup.query(`create schema auth; create schema private;
      grant usage on schema private to service_role;
      create table auth.users(id uuid primary key, banned_until timestamptz, deleted_at timestamptz);
      create table auth.sessions(id uuid primary key, user_id uuid, not_after timestamptz);
      create table public.user_roles(user_id uuid, role text);
      create table private.ai_query_control(singleton bool, enabled bool, revision uuid);
      insert into private.ai_query_control values(true,true,gen_random_uuid());`);
    const original = await migration('20261125152942_ai_control_center.sql');
    await setup.query(original.slice(0, original.indexOf('-- Non-text operational projection')) + 'commit;');
    await setup.query(await migration('20261215080100_ai_model_commercial_limits.sql'));
    await setup.query('insert into auth.users(id) values($1)', [actor]);
    await setup.query("insert into public.user_roles values($1,'admin')", [actor]);
    await setup.query('insert into auth.sessions values($1,$2,null)', [session, actor]);
    const rights = ['models:write', 'budgets:write', 'emergency:write'];
    await setup.query(`insert into private.ai_management_grants(user_id,capabilities,valid_until,reason)
      values($1,$2,now()+interval '1 hour','synthetic')`, [actor, rights]);
    const setCaps = caps => setup.query('update private.ai_management_grants set capabilities=$1', [caps]);
    const model = { id: 'model', tools: true, enabled: true, verification: 'verified', model: 'synthetic' };
    await setup.query('insert into private.ai_model_catalog(id,definition) values($1,$2)', [model.id, model]);
    const limits = { tokens: 32000, usd: 1, outputTokens: 1000, timeoutMs: 5000, attempts: 2, tools: 2 };
    const policy = { model: model.id, fallback: null, limits };
    const config = {
      protocol: 'ai-control-config/1', disabledTools: [], purposes: { semantic_intent: null, synthesis: null },
      modes: { quick: policy, professional: policy, deep: policy },
      budget: { kind: 'soft', dailyUsd: 2, monthlyUsd: 18, testDailyUsd: 0, warningPercent: [85],
        providerLimits: { deepseek: null, openai: null }, modelLimits: {} },
    };
    const initial = (await manage('read')).state.revision;
    const first = await manage('draft', { expectedRevision: initial, config });
    const published = await manage('publish', { draftId: first.draft.id, expectedRevision: initial, reason: 'baseline' });
    const expectedRevision = published.state.revision;
    const guarded = { scope: 'budget', expectedRevision };
    const malicious = { ...config, disabledTools: ['search_buildings'] };
    const legacy = await manage('draft', { ...guarded, config: malicious });
    expect(legacy.draft.config).toEqual(malicious);
    const upgrade = await migration('20261227010300_p0_ai_budget_scope_guard.sql');
    await setup.query(upgrade);
    await setup.query(upgrade);
    const before = await manage('read');
    expect(before.drafts[0]).toMatchObject({ id: legacy.draft.id, scope: 'full', config: malicious });
    expect(before.budgetDraft).toBeNull();
    expect((await manage('draft', { ...guarded, config: malicious })).allowed).toBe(false);
    const budget = { ...config.budget, dailyUsd: 4 };
    const modes = { quick: { limits: { ...limits, usd: 2 } }, professional: { limits }, deep: { limits } };
    const patch = { budget, modes };
    const draft = { ...guarded, config: patch, expectedDraftId: null };
    for (const payload of [
      { ...patch, disabledTools: [] }, { ...patch, purposes: config.purposes },
      { ...patch, modes: { ...modes, quick: { ...modes.quick, model: model.id } } },
      { ...patch, modes: { ...modes, deep: { ...modes.deep, fallback: 'other' } } },
    ]) {
      expect((await manage('draft', { ...draft, config: payload })).allowed).toBe(false);
    }
    await setCaps(['models:write']);
    expect((await manage('draft', draft)).allowed).toBe(false);
    await setCaps(['budgets:write']);
    expect((await manage('draft', { expectedRevision, config: malicious })).allowed).toBe(false);
    // A valid budget-only difference cannot be used to replace the legacy full draft.
    expect((await manage('draft', { expectedRevision, config: { ...config, budget } })).allowed).toBe(false);
    expect((await manage('rollback', { expectedRevision, version: published.state.version, reason: 'synthetic' })).allowed).toBe(false);
    expect((await manage('publish', { expectedRevision, draftId: legacy.draft.id, reason: 'synthetic' })).allowed).toBe(false);
    const saved = (await manage('draft', draft)).draft;
    expect(saved.scope).toBe('budget');
    expect((await manage('draft', draft)).conflict).toBe(true);
    const both = await manage('read');
    expect(both.drafts[0].id).toBe(legacy.draft.id);
    expect(both.budgetDraft.id).toBe(saved.id);
    expect(both.config).toEqual(config);
    const publish = { ...guarded, draftId: saved.id, reason: 'budget only' };
    await setCaps(['models:write']);
    expect((await manage('publish', publish)).allowed).toBe(false);
    await setCaps(rights);
    expect((await manage('publish', { ...publish, draftId: legacy.draft.id })).conflict).toBe(true);
    for (const body of [
      { expectedRevision, config: malicious }, { scope:'full', expectedRevision, config: malicious },
      { ...guarded, config: patch }, { expectedRevision, config: malicious, expectedDraftId: legacy.draft.id },
    ]) expect((await manage('draft',body)).allowed).toBe(false);
    for (const draftId of [legacy.draft.id,saved.id]) {
      expect((await manage('publish',{ expectedRevision,draftId,reason:'legacy' })).allowed).toBe(false);
    }
    expect((await manage('publish', { scope:'full', expectedRevision, draftId: saved.id, reason: 'wrong scope' })).conflict).toBe(true);
    expect((await manage('read')).budgetDraft.id).toBe(saved.id);
    expect((await manage('publish', { ...publish, disabledTools: [] })).allowed).toBe(false);
    await setup.query('update private.ai_control_drafts set config=$1 where id=$2', [malicious, saved.id]);
    expect((await manage('publish', publish)).allowed).toBe(false);
    await setup.query('update private.ai_control_drafts set config=$1 where id=$2', [saved.config, saved.id]);
    await setup.query('update private.ai_model_catalog set definition=$1', [{ ...model, model: 'changed' }]);
    const result = await manage('publish', publish);
    expect(result.state.revision).not.toBe(expectedRevision);
    const after = await manage('read');
    expect(after.config).toEqual({ ...config, budget,
      modes: { ...config.modes, quick: { ...policy, limits: modes.quick.limits } } });
    expect(after.budgetDraft).toBeNull();
    expect(after.drafts[0].id).toBe(legacy.draft.id);
    expect((await manage('publish', publish)).conflict).toBe(true);
    expect((await manage('publish', { scope:'full', expectedRevision: result.state.revision,
      draftId: legacy.draft.id, reason: 'stale' })).conflict).toBe(true);
    const snapshot = await setup.query('select models from private.ai_control_versions where version=$1', [result.state.version]);
    expect(snapshot.rows[0].models).toEqual([model]);
    const audit = await setup.query("select actor_id,session_id,reason from private.ai_management_events where action='publish' order by id");
    expect(audit.rows).toHaveLength(2);
    expect(audit.rows[1]).toEqual({ actor_id: actor, session_id: session, reason: publish.reason });
    await service.query('set role authenticated');
    await expect(manage('read')).rejects.toThrow(/permission denied/);
  } finally {
    await Promise.all([service.end(), setup.end(), admin.end()]);
  }
});
