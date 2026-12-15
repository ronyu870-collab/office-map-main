import { seedAliasesV20to30 } from './replay-aliases-v20-30.mjs';
import { referenceGaps, rowProjectFixture, seedLaterAliases } from './replay-history-fixtures.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { seedCleanupContract, verifyDatabaseContracts } from './unified-replay-pg17-contracts.mjs';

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
    env: { PATH: process.env.PATH, LANG: 'C', PGCONNECT_TIMEOUT: '5' },
  });
  if (output.error) throw output.error;
  assert.equal(output.status, 0, `${name} ${args.join(' ')}\n${output.stderr}\n${output.stdout}`);
  return output.stdout.trim();
}

test('PostgreSQL 17 replays the complete December 15 migration batch twice', () => {
  const version = run('postgres', ['--version']);
  assert.match(version, /PostgreSQL\) 17\./);
  const socket = mkdtempSync('/tmp/colliers-replay-pg17-');
  const data = join(socket, 'db');
  const psql = ['-XAtq', '-h', socket, '-p', '5432', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'];
  const sql = input => run('psql', psql, input);
  const all = readdirSync(migrations).filter(name => /^\d{14}_.+\.sql$/.test(name)).sort();
  const baseline = all.filter(name => name < '20261215');
  const batch = all.filter(name => name.startsWith('20261215'));
  assert.equal(batch.length, 20);
  let started = false;
  try {
    run('initdb', ['-D', data, '--no-locale', '-E', 'UTF8', '-U', 'postgres', '-A', 'trust']);
    run('pg_ctl', ['-D', data, '-o', `-c listen_addresses='' -c wal_level=logical -c unix_socket_permissions=0700 -k ${socket}`,
      '-l', join(socket, 'postgres.log'), '-w', 'start']);
    started = true;
    sql(platform);
    const apply = rows => run('psql', psql.concat(rows.flatMap(name => ['-f', join(migrations, name)])));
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
               insert into future_supplies(id,name,location_lng,location_lat) values ('${ids[i]}','fixture-${i}',116,40)`);
        } else sql(`insert into buildings(id,name) values ('${ids[i]}','fixture-${ids[i]}')`);
      }
    }
    apply(baseline.slice(afterImport));
    console.log(`${version}: schema baseline ${baseline.length}/${baseline.length} migrations (synthetic import fixtures)`);
    const archivedFixture = seedCleanupContract(sql);
    for (let round = 1; round <= 2; round++) {
      apply(batch);
      console.log(`December 15 batch: round ${round} ${batch.length}/${batch.length}`);
    }
    verifyDatabaseContracts(sql, archivedFixture);
  } finally {
    if (started) run('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']);
    rmSync(socket, { recursive: true, force: true });
  }
});
