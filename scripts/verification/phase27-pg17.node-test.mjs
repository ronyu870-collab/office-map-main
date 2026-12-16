import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

test('PG17 only: fresh install, partial schema, repeat, historical and sharing boundaries', () => {
  const out = '/tmp/colliers-overhaul-state/phase26-benchmarks';
  mkdirSync(out, { recursive: true });
  const bin = process.env.PG17_BIN || (process.platform === 'darwin' ? '/opt/homebrew/opt/postgresql@17/bin' : '/usr/lib/postgresql/17/bin');
  const run = (name, args, input) => execFileSync(join(bin, name), args, { encoding: 'utf8', input, stdio: 'pipe' });
  assert.match(run('postgres', ['--version']), /PostgreSQL\) 17\./);
  const socket = mkdtempSync(join(out, 'pg-'));
  const data = join(socket, 'db');
  const sql = query => run('psql', ['-XAtq', '-h', socket, '-U', 'phase27', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'], query).trim();
  const migration = readFileSync('supabase/migrations/20261215133000_phase2_clear_legacy_ai_and_share_contracts.sql', 'utf8');
  let started = false;
  try {
    run('initdb', ['-D', data, '--no-locale', '-E', 'UTF8', '-U', 'phase27', '-A', 'trust']);
    run('pg_ctl', ['-D', data, '-o', "-c listen_addresses='' -k " + socket, '-l', join(out,'pg17.log'), '-w','start']);
    started = true;
    sql(migration);
    sql('drop table public.pitch_v2_share_tour_requests, public.pitch_v2_client_shares;');
    sql("create schema if not exists private; create table private.ai_query_history_threads(actor_id int,effective_user_id int,conversation_id int primary key,updated_at timestamptz);" +
      "create table private.ai_query_history_index(actor_id int,effective_user_id int,conversation_id int primary key,submitted_at timestamptz);" +
      "insert into private.ai_query_history_threads values(1,1,1,'2026-10-01'),(1,1,2,'2026-12-16');" +
      "insert into private.ai_query_history_index select * from private.ai_query_history_threads;" +
      "create table private.ai_query_audit_streams as select 1 as id; create table private.ai_control_state as select 1 as id;" +
      "create table public.pitch_v2_client_shares(id uuid primary key default gen_random_uuid(),draft_id text);" +
      "insert into public.pitch_v2_client_shares(draft_id) values ('linked');" +
      "create table private.pitch_workspace_v2_shares(project_id uuid); insert into private.pitch_workspace_v2_shares values ('3106da1c-f251-4a4a-931c-75e7282c6ed0');" +
      "create table public.pitch_v2_drafts(draft_id text primary key,updated_at timestamptz,payload jsonb);" +
      "insert into public.pitch_v2_drafts values ('old','2026-10-01','{}'),('linked','2026-10-01','{}'),('new','2026-12-16','{}')," +
      "('shared','2026-10-01','{\"projectId\":\"3106da1c-f251-4a4a-931c-75e7282c6ed0\"}'),('flag','2026-12-01','{\"shared\":true}');");
    sql(migration);
    sql('alter table public.pitch_v2_share_tour_requests drop constraint pitch_v2_tour_link, drop constraint pitch_v2_tour_link_required;');
    sql(migration);
    assert.throws(() => sql("insert into public.pitch_v2_share_tour_requests(share_id) values(gen_random_uuid())"), /foreign key constraint/);
    sql(migration);
    assert.equal(sql('select draft_id from public.pitch_v2_drafts order by 1'), 'flag\nlinked\nnew\nshared');
    assert.equal(sql("select edition,expires_at < now(),view_count from public.pitch_v2_client_shares"),'internal|t|0');
    for (const table of ['ai_query_history_threads','ai_query_history_index','ai_query_audit_streams','ai_control_state'])
      assert.equal(sql('select count(*) from private.' + table), '1');
    assert.equal(sql('select count(*) from private.legacy_ai_cleanup_archive_20261215'), '3');
    const restore = () => JSON.parse(sql('select private.restore_legacy_ai_cleanup_20261215()'));
    assert.deepEqual(Object.values(restore()), [1,1,1]);
    assert.deepEqual(Object.values(restore()), [0,0,0]);
    assert.equal(sql('select draft_id from public.pitch_v2_drafts order by 1'), 'flag\nlinked\nnew\nold\nshared');
    sql(migration);
    assert.equal(sql('select count(*) from private.legacy_ai_cleanup_archive_20261215'), '3');
    const id = sql("insert into public.pitch_v2_client_shares(expires_at) values(now()+interval '1 day') returning id");
    assert.equal(sql("insert into public.pitch_v2_share_tour_requests(share_id) values('" + id + "') returning follow_up_status"), 'pending');
    for (const command of ["update public.pitch_v2_client_shares set edition='unknown'", "update public.pitch_v2_client_shares set view_count=-1",
      "update public.pitch_v2_client_shares set revoke_reason='why'", "update public.pitch_v2_share_tour_requests set follow_up_status='invalid'",
      'insert into public.pitch_v2_share_tour_requests default values']) assert.throws(() => sql(command), /check constraint/);
  } finally {
    if (started) run('pg_ctl', ['-D',data,'-m','fast','-w','stop']);
    rmSync(socket,{ recursive:true,force:true });
  }
});
