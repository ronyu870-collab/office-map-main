import pg from 'pg';
import { mainMigrationCount, mainMigrationTip, workspaceMigrations } from '../../supabase/tests/workspace-audit/migrations.mjs';
import { verifyBackupIdentity } from '../backup/permissions.mjs';
import { seedAliasesV20to30 } from './replay-aliases-v20-30.mjs';
import { referenceGaps, rowProjectFixture, seedLaterAliases } from './replay-history-fixtures.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { seedCleanupContract, seedLegacyTrace, seedVisibilityUpgrade, verifyDatabaseContracts } from './unified-replay-pg17-contracts.mjs';

const migrations = 'supabase/migrations';
const bin = process.env.PG17_BIN ??
  (process.platform === 'darwin' ? '/opt/homebrew/opt/postgresql@17/bin' : '/usr/lib/postgresql/17/bin');

// Standalone PostgreSQL has no Supabase Auth, Storage or Realtime service.
// Supply only their schemas and request helpers. All app objects come from migrations.
const platform = `
  create role authenticator nologin;
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create schema storage;
  create schema extensions;
  create publication supabase_realtime;
  grant usage on schema auth,storage,extensions to anon,authenticated,service_role;
  alter default privileges in schema public grant select,insert,update,delete on tables to anon,authenticated,service_role;
  alter default privileges in schema public grant usage,select on sequences to anon,authenticated,service_role;
  create table auth.users(id uuid primary key, email text, raw_app_meta_data jsonb default '{}',
    raw_user_meta_data jsonb default '{}', created_at timestamptz default now(), updated_at timestamptz,
    deleted_at timestamptz, banned_until timestamptz, last_sign_in_at timestamptz);
  create table auth.sessions(id uuid primary key, user_id uuid references auth.users(id), not_after timestamptz,
    created_at timestamptz default now(), updated_at timestamptz, refreshed_at timestamp, user_agent text, ip inet);
  create table auth.audit_log_entries(id uuid primary key, payload jsonb, created_at timestamptz, ip_address text);
  create function auth.jwt() returns jsonb language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
  $$;
  create function auth.uid() returns uuid language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claim.sub',true), ''), auth.jwt()->>'sub')::uuid
  $$;
  create table storage.buckets(id text primary key, name text unique not null, public boolean default false,
    file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id),
    name text, owner uuid, owner_id text, metadata jsonb, created_at timestamptz default now());
  alter table storage.objects enable row level security;
`;

function run(name, args, input) {
  const output = spawnSync(join(bin, name), args, {
    encoding: 'utf8', input, maxBuffer: 16 * 1024 * 1024,
    env: { PATH: process.env.PATH, LANG: 'C', PGCONNECT_TIMEOUT: '5', PGPASSFILE: process.env.PGPASSFILE ?? '/dev/null' },
  });
  if (output.error) throw output.error;
  assert.equal(output.status, 0, `${name} ${args.join(' ')}\n${output.stderr}\n${output.stdout}`);
  return output.stdout.trim();
}

for (const round of [1, 2]) {
  test(`PostgreSQL 17 clean replay ${round}: baseline and repeatable December 15–16 upgrades`, () => replay());
}

test('T15 admin integration: T13 impersonation permissions, receipts and read-only projections', () => replay(true));

async function preflight(socket, wasm) {
  if (wasm) return wasm.verifyBackup(verifyBackupIdentity);
  assert.match(socket, /^\/tmp\/colliers-replay-pg17-[a-zA-Z0-9]+$/);
  const reader = new pg.Client({ host: socket, port: 5432, database: 'postgres', user: 'colliers_backup',
    ssl: false, password: 'synthetic-only', statement_timeout: 10000 });
  try {
    await reader.connect();
    await verifyBackupIdentity(reader);
  } finally {
    await reader.end();
  }
}

async function replay(impersonation = false) {
  const wasm = process.env.PGLITE_MODULE
    ? await (await import('./unified-replay-pg17-wasm.mjs')).openWasmDatabase(process.env.PGLITE_MODULE) : null;
  const version = wasm ? wasm.sql('select version()') : run('postgres', ['--version']);
  assert.match(version, /PostgreSQL\)? 17\./);
  const socket = wasm ? '' : mkdtempSync('/tmp/colliers-replay-pg17-');
  const data = join(socket, 'db');
  const cron = impersonation && !wasm && process.env.T15_PG_CRON === '1';
  const preload = cron ? ' -c shared_preload_libraries=pg_cron -c cron.use_background_workers=on' : '';
  const psql = ['-XAtqw', '-h', socket, '-p', '5432', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'];
  const sql = wasm?.sql ?? (input => run('psql', psql, input));
  const all = readdirSync(migrations).filter(name => /^\d{14}_.+\.sql$/.test(name)).sort();
  const baseline = all.filter(name => name < '20261215');
  const batch = all.filter(name => /^2026121[56]/.test(name));
  assert.equal(batch.filter(name => name.startsWith('20261215')).length, 20);
  for (const id of ['20261216010000', '20261216020000', '20261216030000', '20261216040000', '20261216050000']) {
    assert.equal(batch.filter(name => name.startsWith(id)).length, 1, 'Expected exactly one upgrade for ' + id);
  }
  let started = false;
  try {
    if (!wasm) {
      run('initdb', ['-D', data, '--no-locale', '-E', 'UTF8', '-U', 'postgres', '-A', 'trust']);
      run('pg_ctl', ['-D', data, '-o', `-c listen_addresses='' -c wal_level=logical -c unix_socket_permissions=0700 -k ${socket}${preload}`,
        '-l', join(socket, 'postgres.log'), '-w', 'start']);
      started = true;
    } else console.log('WASM PG17: no pgcrypto package, omitting only the unused extension installation in the baseline');
    sql(platform);
    const apply = rows => {
      if (!wasm) return run('psql', psql.concat(rows.flatMap(name => ['-f', join(migrations, name)])));
      for (const name of rows) {
        const source = readFileSync(join(migrations, name), 'utf8');
        try {
          sql(name.startsWith('20260730043721') ? source.replace('create extension if not exists pgcrypto;', '') : source);
        } catch (error) {
          throw new Error(name, { cause: error });
        }
      }
    };
    // The historical import table was provisioned before the first history migration.
    // Its established test fixture represents that pre-existing table without any imported data.
    const historyFixture = readFileSync('supabase/tests/lease-expiry/fixture.sql', 'utf8');
    const history = historyFixture.slice(historyFixture.indexOf('create table public.lease_transactions_history('),
      historyFixture.indexOf('create table public.lease_building_name_map('))
      .replace('source_uid text,', 'source_uid text unique,').replace('submitter_id uuid,', 'submitter_id varchar,');
    const historyStart = baseline.findIndex(name => name.startsWith('20260915053000'));
    assert.ok(historyStart > 0);
    apply(baseline.slice(0, historyStart));
    sql(history);
    const boundary = baseline.findIndex(name => name.startsWith('20260921020006'));
    const afterImport = baseline.findIndex(name => name.startsWith('20260923054611'));
    assert.ok(boundary > historyStart && afterImport > boundary);
    apply(baseline.slice(historyStart, boundary));

    // Recreate only the external import dependencies. Run every historical
    // repair as checked in, including its before/after assertions.
    sql(referenceGaps);
    apply([baseline[boundary]]);
    for (const name of baseline.slice(boundary + 1, afterImport)) {
      const text = readFileSync(join(migrations,name), 'utf8');
      if (name.startsWith('20260921072010')) sql(rowProjectFixture(readFileSync(join(migrations, baseline[boundary]), 'utf8')));
      const fixtures = name < '20260921051415' ? seedAliasesV20to30(name, text) : seedLaterAliases(name, text);
      if (fixtures) sql(fixtures);
      apply([name]);
    }
    // The draft identity/period upgrade predates the checked-in migration chain.
    // Reuse its captured definitions so the later owner/body-hash ACL guard is real.
    const legacy = JSON.parse(readFileSync('supabase/tests/backup-permissions/function-baseline.json', 'utf8'));
    const helpers = legacy.filter(row => /^private\.(?:current_submission_year|current_submission_quarter|is_current_submission_period|fill_update_draft_identity_period)\(/.test(row.signature));
    assert.equal(helpers.length, 4);
    sql(`
      alter table public.update_drafts
        add column user_id uuid not null references auth.users(id) on delete cascade,
        add column record_year integer not null,
        add column record_quarter integer not null check (record_quarter between 1 and 4),
        add column revision bigint not null default 0;
      ${helpers.map(row => row.definition).join(';\n')};
      create trigger update_drafts_fill_identity_period before insert or update on public.update_drafts
        for each row execute function private.fill_update_draft_identity_period();
    `);
    // Seed only the FK identities referenced by the three fixed Q3 assignment migrations.
    for (const prefix of ['20260928020236','20260928021021','20260928021235']) {
      const name = baseline.find(n => n.startsWith(prefix));
      const text = readFileSync(join(migrations, name), 'utf8');
      const ids = [...text.matchAll(/'([a-f0-9-]{36})'::uuid/g)].map(match => match[1]);
      const step = prefix === '20260928021021' ? 2 : 1;
      assert.ok(ids.length && ids.length % step === 0);
      for (let i = 0; i < ids.length; i += step) {
        if (prefix === '20260928021021') {
          sql(`insert into auth.users(id,email) values ('${ids[i+1]}','${i}@example.invalid');
               insert into public.future_supplies(id,name,location_lng,location_lat) values ('${ids[i]}','fixture-${i}',116,40)`);
        } else sql(`insert into public.buildings(id,name) values ('${ids[i]}','fixture-${ids[i]}')`);
      }
    }
    apply(baseline.slice(afterImport));
    console.log(`${version}: schema baseline ${baseline.length}/${baseline.length} migrations (synthetic import fixtures)`);
    if (impersonation) {
      const upgrades = all.filter(name => name >= '20261215' && name < '20261227');
      apply(upgrades);
      sql(`create role colliers_backup login inherit bypassrls;
        grant pg_read_all_data to colliers_backup;
        alter role colliers_backup set default_transaction_read_only=on;
        alter role colliers_backup set search_path=pg_catalog;`);
      // First reproduce the actual inherited privilege on the as-committed
      // historical schema. Do not seed the unrelated drift until it fails.
      await assert.rejects(preflight(socket, wasm), /BACKUP_CALLABLE_DEFINER_REJECTED/);
      console.log('Rejected historical backup privileges before the ACL upgrade');
      if (cron) {
        sql('create extension pg_cron');
        if (sql("select has_table_privilege('colliers_backup','cron.job_run_details','DELETE')") === 't') {
          await assert.rejects(preflight(socket, wasm), /BACKUP_ROLE_PRIVILEGES_REJECTED/);
          console.log('Rejected inherited pg_cron DELETE before the ACL upgrade');
        }
      }
      sql(`grant execute on function private.ledger_source_v1(), private.pitch_personal_org(uuid,uuid) to colliers_backup;
        grant execute on function public.unified_permission_context(),
          private.resolve_unified_role_permission(text),
          private.lease_expiry_list_v2(uuid,date,integer,text,text,text,boolean,text),
          private.lease_expiry_context_list(uuid,date,integer,text,boolean,text) to public;`);
      sql(readFileSync('supabase/tests/impersonation/legacy_feedback.sql','utf8'));
      sql(readFileSync('supabase/tests/impersonation/legacy_assignments.sql','utf8'));
      const changes = all.filter(name => name >= '20261227' && name < mainMigrationTip);
      assert.equal(baseline.length + upgrades.length + changes.length + 1, mainMigrationCount);
      assert.deepEqual([...baseline, ...upgrades, ...changes, mainMigrationTip, ...workspaceMigrations], all);
      assert.equal(new Set(all.map(file => file.slice(0,14))).size, all.length);
      assert.deepEqual(changes.map(name => name.slice(0, 14)),
        ['20261227010100', '20261227010200', '20261227010300', '20261227020100', '20261227020200',
          '20261227020300', '20261227030100', '20261227040100', '20261227040200', '20261228001000', '20261228002000', '20261228020000']);
      for (const round of [1, 2]) {
        apply(changes.slice(0, -1));
        const policies = () => sql(`select tablename, policyname, roles, permissive, cmd, qual, with_check
          from pg_policies where schemaname = 'public' order by tablename, policyname`);
        const before = policies();
        apply(changes.slice(-1));
        const first = policies();
        // Reparsing the legacy draft IN list flattens its first two OR terms.
        const unwrap = (text) => text
          .replace('((update_drafts.user_name = r.full_name) OR (update_drafts.user_name = r.chinese_name))',
            '(update_drafts.user_name = r.full_name) OR (update_drafts.user_name = r.chinese_name)')
          .replaceAll('( SELECT auth.uid() AS uid)::text', '(auth.uid())::text')
          .replace(/\( SELECT (private\.is_admin|auth\.uid)\(\) AS (?:is_admin|uid)\)/g, '$1()');
        assert.equal(unwrap(first), unwrap(before), 'Only statement-level wrappers may change');
        assert.deepEqual(first.split('\n').filter(line => /(?<!SELECT )(private\.is_admin|auth\.uid)\(\)/i.test(line)), []);
        apply(changes.slice(-1));
        assert.equal(policies(), first, 'RLS optimization must be idempotent');
        // The second session migration would silently install protection on
        // tables created later in round one. Verify the first deployment too.
        sql(readFileSync('supabase/tests/impersonation/admin_integration.sql', 'utf8'));
        if (cron) assert.equal(sql("select has_table_privilege('colliers_backup','cron.job_run_details','DELETE')"), 'f');
        await preflight(socket, wasm);
        console.log('Backup identity preflight passed, round ' + round);
        console.log('Admin migration round ' + round + ': ' + changes.length + '/12');
      }
      // Mainline adds columns and two CHECK constraints exactly once.
      // Its original admin upgrade must still be tested twice before this step.
      apply([mainMigrationTip]);
      console.log(`Historical baseline: ${mainMigrationCount}/${mainMigrationCount} migrations`);
      const verifyReadOnlyRules = () => {
        for (const name of ['accounts', 'session', 'inbox', 'business', 'ai_pitch']) {
          const fixture = join('supabase/tests/impersonation', name + '.sql');
          try {
            sql(readFileSync(fixture, 'utf8'));
            console.log('Validated ' + fixture);
          } catch (error) {
            throw new Error(fixture, { cause: error });
          }
        }
      };
      verifyReadOnlyRules();
      if (!wasm) {
        const { verifyAdminTransactions } = await import('./admin-integration-pg17.mjs');
        await verifyAdminTransactions(socket, cron, () => preflight(socket, wasm));
        // Use psql -f without -1: each CONCURRENTLY and each transaction
        // boundary (including the backfill DO block) must reach PG intact.
        for (const round of [1,2]) {
          apply(workspaceMigrations);
          assert.equal(sql(`select count(*) from pg_index where indisvalid and indisready and indexrelid::regclass::text in
            ('audit_logs_module_time','audit_logs_action_time','audit_logs_object_time','audit_logs_batch_time','audit_logs_operation_time',
            'pitch_v2_drafts_audit_id','pitch_v2_drafts_archived')`), '7');
          sql(readFileSync('supabase/tests/workspace-audit/merged-baseline.sql', 'utf8'));
          // Exercise the original guards again with audit normalization, the
          // new statement triggers and both Pitch writer paths installed.
          verifyReadOnlyRules();
          await preflight(socket, wasm);
          console.log(`Native workspace upgrade ${round}: ${workspaceMigrations.length}/10, ${all.length} total, 7 valid concurrent indexes`);
        }
      }
      return;
    }
    const archivedFixture = seedCleanupContract(sql);
    for (let round = 1; round <= 2; round++) {
      apply(batch.filter(name => name.startsWith('20261215')));
      if (round === 1) seedVisibilityUpgrade(sql);
      seedLegacyTrace(sql, round);
      apply(batch.filter(name => name.startsWith('20261216')));
      console.log(`December 15–16 batch: round ${round} ${batch.length}/${batch.length}`);
    }
    if (wasm) await wasm.reconnect();
    await verifyDatabaseContracts(sql, archivedFixture, wasm?.reconnect);
  } finally {
    if (wasm) await wasm.close();
    if (started) run('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']);
    if (socket) rmSync(socket, { recursive: true, force: true });
  }
}
