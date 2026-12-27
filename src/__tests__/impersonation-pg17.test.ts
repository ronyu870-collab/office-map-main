// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// Use the repository's PG17 bootstrap with its synthetic historical imports.
// No network, environment file, Supabase URL or external database is used here.
it('replays the eleven admin and quarterly migrations twice and verifies the session, receipts and business projections in PostgreSQL 17', () => {
  const result = spawnSync(process.execPath, [
    '--test', '--test-name-pattern=T15 admin', 'scripts/verification/unified-replay-pg17.node-test.mjs',
  ], {
    encoding: 'utf8', timeout: 110_000,
    env: { NODE_ENV: 'test', PGLITE_MODULE: join(process.cwd(), 'node_modules/@electric-sql/pglite/dist/index.js') },
  });
  if (result.error) throw result.error;
  expect(result.status, result.stdout + result.stderr).toBe(0);
  for (const round of [1, 2]) {
    expect(result.stdout).toContain('Admin migration round ' + round + ': 11/11');
    expect(result.stdout).toContain('Backup identity preflight passed, round ' + round);
  }
  for (const name of ['accounts', 'session', 'inbox', 'business', 'ai_pitch']) {
    expect(result.stdout).toContain('Validated supabase/tests/impersonation/' + name + '.sql');
  }
}, 120_000);
