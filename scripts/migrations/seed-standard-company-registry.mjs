#!/usr/bin/env node
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--help') {
  console.log([
    'node scripts/migrations/seed-standard-company-registry.mjs [--dry-run | --apply]',
    'Set DATABASE_URL or configure the standard PostgreSQL connection environment.',
    'Default: --dry-run. Use --apply to insert new names into the target registry.',
  ].join('\n'));
  process.exit(0);
}
if (args.length > 1 || (args.length && !['--dry-run', '--apply'].includes(args[0]))) {
  console.error('Expected --dry-run or --apply. Run with --help for usage.');
  process.exit(2);
}

const env = { ...process.env };
if (env.DATABASE_URL) {
  // libpq treats PGDATABASE as a literal database name. Parse a URL here
  // instead of putting credentials in the psql command line.
  try {
    const url = new URL(env.DATABASE_URL);
    if (!['postgresql:', 'postgres:'].includes(url.protocol)) throw new Error();
    const parameters = {
      host: 'PGHOST', port: 'PGPORT', dbname: 'PGDATABASE', user: 'PGUSER', password: 'PGPASSWORD',
      sslmode: 'PGSSLMODE', sslrootcert: 'PGSSLROOTCERT', sslcert: 'PGSSLCERT', sslkey: 'PGSSLKEY',
      sslnegotiation: 'PGSSLNEGOTIATION', sslcrl: 'PGSSLCRL', sslcrldir: 'PGSSLCRLDIR',
      connect_timeout: 'PGCONNECT_TIMEOUT', application_name: 'PGAPPNAME', options: 'PGOPTIONS',
      service: 'PGSERVICE', passfile: 'PGPASSFILE', target_session_attrs: 'PGTARGETSESSIONATTRS',
    };
    const parts = {
      host: url.hostname.replace(/^\[|\]$/g, ''), port: url.port, dbname: url.pathname.slice(1),
      user: url.username, password: url.password,
    };
    for (const [name, value] of Object.entries(parts)) if (value) env[parameters[name]] = decodeURIComponent(value);
    for (const [name, value] of url.searchParams) {
      if (!Object.hasOwn(parameters, name)) throw new Error();
      env[parameters[name]] = value;
    }
    delete env.DATABASE_URL;
  } catch {
    console.error('DATABASE_URL must be a PostgreSQL URL. Use PostgreSQL connection environment variables for additional options.');
    process.exit(2);
  }
}
if (!env.PGDATABASE && !env.PGSERVICE) {
  console.error('Select a PostgreSQL target with DATABASE_URL, PGDATABASE, or PGSERVICE.');
  process.exit(2);
}

const dryRun = args[0] !== '--apply';
const statement = dryRun
  ? 'begin read only; select public.seed_standard_company_registry_from_leases_v1(true); commit;'
  : 'select public.seed_standard_company_registry_from_leases_v1();';
const result = spawnSync('psql', [
  '--no-psqlrc', '--no-password', '--set=ON_ERROR_STOP=1', '--quiet',
  '--tuples-only', '--no-align', '--command', statement,
], { encoding: 'utf8', env });

if (result.error || result.status !== 0) {
  // The psql error may include details about the connection target.
  console.error(result.error?.code === 'ENOENT' ? 'psql is required.' : 'Registry seed did not complete. Check the database connection and migration.');
  process.exit(1);
}

console.log(result.stdout.trim());
