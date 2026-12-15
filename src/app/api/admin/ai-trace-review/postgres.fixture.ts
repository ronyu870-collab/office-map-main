import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { expect, vi, type Mock } from 'vitest';
import { buildingId, viewerId, cbdBuildingId, fixture, requestFor } from '@/src/features/colliers-ai/server/testFixture';
import { permissionFixture } from '@/src/lib/permissions/testing';
import { GET, PATCH } from './route';
import { flushAiTraces } from '@/src/lib/intelligence/aiTrace';

const read = (name: string) => readFileSync(join('supabase/migrations', name + '.sql'), 'utf8');
const migration = read('20261215173000_phase4c_ai_trace_and_feedback_review');
const policy = read('20261215060000_unified_system_config_and_role_permissions');
const admin = read('20261215100000_phase1_user_offboarding_and_assignments');
const setup = `
  create schema private; create schema auth;
  create role authenticated; create role service_role; create role anon;
  create table auth.users(id uuid primary key);
  create table public.user_roles(user_id uuid primary key, role text, full_name text, is_offboarded boolean default false);
  create table public.audit_logs(user_id text,action_type text,module text,request_source text,target_table text,target_id text,details jsonb);
  insert into public.user_roles(user_id,role,full_name) values
    ('${buildingId}','editor','林悦'),('${viewerId}','viewer','陆宁'),('${cbdBuildingId}','admin','陈晨');
  insert into auth.users select user_id from public.user_roles;
  create function auth.uid() returns uuid language sql as $$ select current_setting('test.actor')::uuid $$;
  create function public.unified_permission_context() returns jsonb language sql security definer as $$
    select '${JSON.stringify(permissionFixture('admin', true))}'::jsonb || jsonb_build_object('role',role)
    from public.user_roles where user_id=auth.uid()
  $$;
  ${policy.slice(policy.indexOf('create or replace function private.unified_allowed'), policy.indexOf('create or replace function public.unified_permission_context'))}
  ${policy.slice(policy.indexOf('create or replace function private.resolve_unified_role_permission'), policy.indexOf('revoke all on function private.unified_context'))}
  ${admin.slice(admin.indexOf('create or replace function private.require_assignment_admin_v1'), admin.indexOf('-- Status changes'))}
`;

// Use local PostgreSQL binaries or the same PG17 WASM module as the migration replay.
export async function verifyTraceReview(db: ReturnType<typeof fixture>, create: Mock, vote: () => Promise<Response>) {
  const bin = process.env.AI_TRACE_PG_BIN!;
  const wasmEntry = process.env.PGLITE_MODULE;
  const dir = mkdtempSync(join(process.env.AI_TRACE_PG_TMP || tmpdir(), 'trace-'));
  const dataDir = join(dir, 'db');
  const pg = createRequire(import.meta.url)('pg');
  const client = wasmEntry
    ? new (await import(/* @vite-ignore */ pathToFileURL(wasmEntry).href)).PGlite()
    : new pg.Client({ host: dir, port: 54594, database: 'postgres', user: 'postgres' });
  const run = (tool: string, ...args: string[]) => execFileSync(join(bin, tool), ['-D', dataDir, ...args], { stdio: 'pipe' });
  const sql = async (text: string, args: unknown[] = []) => {
    if (wasmEntry && !args.length) return (await client.exec(text)).at(-1)?.rows[0];
    return (await client.query(text, args)).rows?.[0];
  };
  let started = false;
  try {
    if (wasmEntry) {
      await client.waitReady;
    } else {
      run('initdb', '-U', 'postgres', '-A', 'trust', '--no-locale', '-E', 'UTF8');
      run('pg_ctl', '-l', join(dir, 'server.log'), '-o', "-h '' -k " + dir + " -p 54594", '-w', 'start');
      started = true;
      await client.connect();
    }
    console.info((await sql('select version() as version')).version);
    await sql(setup);
    await sql(read('20261207042500_ai_feedback_loop'));
    await sql(migration);
    await sql(migration);
    const jobMigration = read('20261216030000_ai_trace_job_aggregation');
    await sql(jobMigration);
    await sql(jobMigration);
    const rpc = async (name: string, args: Record<string, unknown> = {}) => {
      const params = Object.keys(args).map((key, i) => key + ' => $' + (i+1)).join(',');
      try {
        const row = await sql('select public.' + name + '(' + params + ') as result', Object.values(args));
        return { data: row.result, error: null };
      } catch (error) { return { data: null, error }; }
    };
    const original = db.client.rpc.bind(db.client);
    create.mockReturnValue({ ...db.client, rpc: (name: string, args: Record<string, unknown>) =>
      ['record_ai_trace_v1', 'save_ai_turn_feedback'].includes(name) ? { abortSignal: () => rpc(name, args) } : original(name, args) });
    await sql('set role service_role');
    expect((await vote()).status).toBe(200);
    await flushAiTraces();
    await sql('reset role');
    const trace = await sql("select id,request_kind,actor_name from private.ai_trace_runs where request_kind='qa'");
    expect(trace).toMatchObject({ request_kind: 'qa', actor_name: '林悦' });
    const ppt = { request_kind: 'ppt_generate', actor_id: buildingId, status: 'partial', latency_ms: 4300,
      slide_count: 4, failed_slide_count: 1, retry_count: 2, selected_model: 'deepseek-v4-pro',
      retry_reasons: ['retry','retry','failed'].map(event => ({ event, page_id: 'p2', page_number: 2, reason: 'timeout' })) };
    await sql('select public.record_ai_trace_v1($1)', [{ ...ppt, id: crypto.randomUUID() }]);
    await sql("insert into private.ai_trace_runs(id,actor_id,request_kind,latency_ms,status,created_at) values(gen_random_uuid(),$1,'qa',10,'failed',now()-interval '10 days')", [buildingId]);
    create.mockReturnValue({ rpc });
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'fixture');
    const url = '/api/admin/ai-trace-review';
    const get = (query = '') => GET(requestFor(url+query));
    const patch = (body: object) => PATCH(requestFor(url, body, { method: 'PATCH' }));
    await sql('set role authenticated');
    await expect(sql('select * from private.ai_trace_runs')).rejects.toMatchObject({ code: '42501' });
    await expect(sql('select * from private.ai_turn_feedback')).rejects.toMatchObject({ code: '42501' });
    for (const actor of [buildingId, viewerId]) {
      await sql("select set_config('test.actor',$1,false)", [actor]);
      expect((await get()).status).toBe(403);
      expect((await patch({})).status).toBe(403);
      await expect(sql('select public.admin_ai_trace_review_v1()')).rejects.toMatchObject({ code: '42501' });
      await expect(sql("select public.admin_update_ai_feedback_v1(gen_random_uuid(),'closed','{}',null)")).rejects.toMatchObject({ code: '42501' });
    }
    await sql("select set_config('test.actor',$1,false)", [cbdBuildingId]);
    await sql("select set_config('request.headers',$1,false)", [JSON.stringify({ 'x-colliers-impersonate-user': buildingId })]);
    await expect(sql('select public.admin_ai_trace_review_v1()')).rejects.toMatchObject({ code: '42501' });
    await sql("select set_config('request.headers','{}',false)");
    const board = await (await get('?status=pending')).json();
    expect(board.summary).toMatchObject({ total: 3, retry_rate: 0.4, failure_rate: 0.33333, ppt_ms: expect.any(Number) });
    expect(board.runs).toContainEqual(expect.objectContaining({ request_kind: 'ppt_generate', status: 'failed',
      retry_count: 1, failed_slide_count: 1, selected_model: 'fixture',
      retry_reasons: ['retry','failed'].map(event => ({ event, page_id: 'page3', page_number: 3, reason: 'schema_invalid' })),
    }));
    expect((await (await get('?days=30')).json()).summary).toMatchObject({ total: 4, failure_rate: 0.5 });
    expect(board.feedback).toHaveLength(1);
    const [entry] = board.feedback;
    expect(entry).toMatchObject({ question: '金融街最高的楼多高？', answer_summary: '合成金融大厦高 210 米。',
      actor_name: '林悦', trace_id: trace.id, selected_model: 'fixture', latency_ms: expect.any(Number), review_status: 'pending' });
    const body = { id: entry.id, error_tags: ['数据口径偏差'], review_notes: '已核对楼宇资料' };
    for (const review_status of ['kb_added','data_fixed','closed']) {
      expect((await patch({ ...body, review_status })).status).toBe(200);
      const result = await (await get('?status=' + review_status + '&tag=数据口径偏差')).json();
      expect(result.feedback[0]).toMatchObject({ ...body, review_status, reviewed_by_name: '陈晨' });
      expect((await (await get('?tag=知识库缺漏')).json()).feedback).toEqual([]);
    }
    expect((await patch({ ...body, review_status: 'pending', reviewed_at: null })).status).toBe(409);
    await sql('reset role');
    expect(await sql("select count(*)::int as n from public.audit_logs where action_type='AI_FEEDBACK_REVIEW_UPDATE' and user_id=$1", [cbdBuildingId])).toEqual({ n: 3 });
    await sql('alter table public.audit_logs add constraint block_audit check (false) not valid');
    await sql('set role authenticated');
    expect((await patch({ ...body, review_status: 'pending' })).status).toBe(503);
    expect((await (await get()).json()).feedback[0].review_status).toBe('closed');
  } finally {
    if (wasmEntry) await client.close();
    else await client.end();
    if (started) run('pg_ctl', '-w', '-m', 'fast', 'stop');
    rmSync(dir, { recursive: true, force: true });
  }
}
