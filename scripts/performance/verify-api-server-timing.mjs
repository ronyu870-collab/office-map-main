import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { DEFAULT_SYSTEM_CONFIG } from '../../src/lib/system-config/defaults.ts';
import { parseServerTiming } from './server-timing.mjs';

const require = createRequire(import.meta.url);
const fixtureId = '11111111-1111-4111-8111-111111111111';
const adminId = '22222222-2222-4222-8222-222222222222';
const projectionId = '33333333-3333-4333-8333-333333333333';
const impact = { period: { year: 2026, quarter: 4 }, assignments: [
  { user_id: fixtureId, stock_assignment_count: 2, future_assignment_count: 1, review_version: 'a'.repeat(32) },
] };
const leaseCalls = [];
const directoryCalls = { profiles: 0, authDirectory: 0, impact: 0 };
let releaseAssignments;
const heldAssignments = new Promise(resolve => { releaseAssignments = resolve; });
let lag = { auth: 160, database: 10 };
let queries = 0;
const fixture = createServer((req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://127.0.0.1');
  const respond = (status, payload) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
  };
  if (pathname === '/auth/v1/user' && req.headers.authorization === 'Bearer synthetic-access') {
    return setTimeout(() => respond(200, { id: fixtureId, email: 'fixture@example.test', aud: 'authenticated' }), lag.auth);
  }
  if (pathname === '/auth/v1/user' && req.headers.authorization === 'Bearer synthetic-admin-access') {
    return respond(200, { id: adminId, email: 'admin@example.test', aud: 'authenticated' });
  }
  const operator = req.headers.authorization === 'Bearer synthetic-admin-access';
  const projected = operator && req.headers['x-colliers-impersonate-user'] === fixtureId &&
    req.headers['x-colliers-impersonate-session'] === projectionId;
  if (pathname === '/rest/v1/rpc/impersonation_target_v1') return respond(200, projected ? fixtureId : null);
  if (pathname === '/rest/v1/rpc/unified_permission_context') {
    const { role_ai_policy, module_flags } = DEFAULT_SYSTEM_CONFIG;
    return respond(200, { active: true, role: operator && !projected ? 'admin' : 'viewer',
      aiPaused: false, budgetExhausted: false, config: { role_ai_policy, module_flags } });
  }
  if (pathname === '/auth/v1/admin/users/' + fixtureId) return respond(200, { id: fixtureId, app_metadata: {} });
  if (pathname === '/rest/v1/user_roles') {
    const user = searchParams.get('user_id');
    if (searchParams.get('select') === 'role') return respond(200, [{ role: user === `eq.${adminId}` ? 'admin' : 'viewer' }]);
    if (user) {
      const id = user === `eq.${adminId}` ? adminId : fixtureId;
      return respond(200, [{ user_id: id, role: id === adminId ? 'admin' : 'viewer',
        session_id: id, is_offboarded: false, email: 'fixture@example.test' }]);
    }
    directoryCalls.profiles++;
    return respond(200, [{ user_id: fixtureId, role: 'viewer', email: 'profile@example.test' }]);
  }
  if (pathname === '/auth/v1/admin/users') {
    directoryCalls.authDirectory++;
    return respond(200, { users: [{ id: fixtureId, email: 'directory@example.test', banned_until: '2099-01-01T00:00:00Z' }], aud: 'authenticated' });
  }
  if (pathname === '/rest/v1/rpc/admin_user_assignment_impact_v1') {
    assert.equal(operator, true);
    assert.equal(req.method, 'POST');
    directoryCalls.impact++;
    return void heldAssignments.then(() => respond(200, impact));
  }
  if (pathname === '/rest/v1/buildings') {
    queries++;
    return setTimeout(() => respond(200, [{ id: fixtureId, name: '隔离候选楼宇', grade: 'A' }]), lag.database);
  }
  if (pathname === '/rest/v1/lease_transactions_read_v1') {
    const source = searchParams.get('record_source');
    leaseCalls.push({ method: req.method, prefer: req.headers.prefer ?? null, source,
      company: searchParams.get('company'), area: searchParams.get('area_sqm'), year: searchParams.get('transaction_year'),
      select: searchParams.get('select'), order: searchParams.get('order'), building: searchParams.get('related_building_ids') });
    const total = source === 'eq.live' ? 60 : 73;
    if (req.method === 'HEAD') {
      res.writeHead(200, { 'Content-Range': `0-0/${total}` });
      return res.end();
    }
    if (req.headers.prefer?.includes('count=exact')) res.setHeader('Content-Range', `0-0/${total}`);
    return respond(200, [{ read_id: 'synthetic-record', record_source: source === 'eq.live' ? 'live' : 'history' }]);
  }
  return respond(404, { error: 'unhandled fixture route' });
});
async function listen(server, port = 0) {
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

let child;
try {
  // A production build may inline its public loopback origin.
  const fixturePort = await listen(fixture, Number(process.env.PERF_FIXTURE_PORT ?? 0));
  const reservation = createServer();
  const nextPort = await listen(reservation);
  await new Promise(resolve => reservation.close(resolve));
  const env = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${fixturePort}`,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'synthetic-public', SUPABASE_SECRET_KEY: 'synthetic', PERF_ISOLATED_SERVER_TIMING: 'local' };
  delete env.VERCEL;
  delete env.VERCEL_ENV;
  child = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(nextPort)],
    { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  const record = chunk => { output = (output + chunk).slice(-4000); };
  child.stdout.on('data', record);
  child.stderr.on('data', record);
  const origin = `http://127.0.0.1:${nextPort}`;
  const route = '/api/map/data';
  const url = `${origin}${route}?mode=compare&scope=catalog`;
  let denied;
  for (let i = 0; i < 40 && child.exitCode === null; i++) {
    denied = await fetch(url, { signal: AbortSignal.timeout(1500) }).catch(() => undefined);
    if (denied) break;
    await delay(250);
  }
  assert.equal(denied?.status, 401, `production build did not reach the actual auth gate: ${output}`);
  assert.equal(denied.headers.get('server-timing'), null);
  assert.equal(queries, 0);

  const observations = [];
  for (const [name, auth, database] of [['slow-auth', 160, 10], ['slow-database', 10, 160]]) {
    lag = { auth, database };
    const res = await fetch(url, { headers: { Authorization: 'Bearer synthetic-access' }, signal: AbortSignal.timeout(5000) });
    assert.equal(res.status, 200, `fixture read failed: ${output}`);
    assert.deepEqual(await res.json(), { buildings: [{ id: fixtureId, name: '隔离候选楼宇', grade: 'A' }], brochures: [] });
    assert.match(res.headers.get('cache-control') ?? '', /private, no-store/);
    const stages = parseServerTiming(route, res.headers.get('server-timing'));
    assert.ok(stages, 'successful isolated response must report stages');
    assert.deepEqual(Object.keys(stages).sort(), ['auth', 'database', 'handler', 'json']);
    assert.ok(stages.handler >= Math.max(stages.auth, stages.database));
    // The fixture adds 150 ms to the selected dependency. Compare which phase
    // dominates rather than asserting a wall-clock product performance target.
    assert.ok(name === 'slow-auth' ? stages.auth > stages.database : stages.database > stages.auth,
      `did not attribute ${name}: ${JSON.stringify(stages)}`);
    observations.push({ scenario: name, injectedMs: lag, stagesMs: stages });
  }
  assert.equal(queries, 2);

  const adminRoute = '/api/admin/users';
  const adminHeaders = { Authorization: 'Bearer synthetic-admin-access' };
  const getAdminView = (view, headers) => fetch(`${origin}${adminRoute}?view=${view}`, { headers, signal: AbortSignal.timeout(7000) });
  for (const view of ['directory', 'assignments']) {
    const denied = await getAdminView(view);
    assert.equal(denied.status, 401);
    const viewer = await getAdminView(view, { Authorization: 'Bearer synthetic-access' });
    assert.equal(viewer.status, 403);
    const simulatedViewer = await getAdminView(view, { ...adminHeaders, 'x-colliers-impersonate-user': fixtureId, 'x-colliers-impersonate-session': projectionId });
    assert.equal(simulatedViewer.status, 403);
    assert.equal(simulatedViewer.headers.get('server-timing'), null);
  }
  assert.deepEqual(directoryCalls, { profiles: 0, authDirectory: 0, impact: 0 });
  const countResponse = getAdminView('assignments', adminHeaders);
  // Observe failures even if the assertion about the independent directory fails first.
  void countResponse.catch(() => {});
  for (let i = 0; i < 60 && directoryCalls.impact === 0; i++) await delay(50);
  assert.deepEqual(directoryCalls, { profiles: 0, authDirectory: 0, impact: 1 });

  const directory = await getAdminView('directory', adminHeaders);
  assert.equal(directory.status, 200, `directory did not return while assignments were held: ${output}`);
  assert.equal(directory.headers.get('cache-control'), 'private, no-store');
  const { users } = await directory.json();
  assert.equal(users.length, 1);
  assert.deepEqual([users[0].email, users[0].role, users[0].disabled], ['directory@example.test', 'viewer', true]);
  assert.ok(!Object.hasOwn(users[0], 'stock_assignment_count'));
  assert.deepEqual(Object.keys(parseServerTiming(adminRoute, directory.headers.get('server-timing'))).sort(), ['auth', 'auth-directory', 'handler', 'json', 'profiles']);
  assert.deepEqual(directoryCalls, { profiles: 1, authDirectory: 1, impact: 1 });

  releaseAssignments();
  const counts = await countResponse;
  assert.equal(counts.status, 200);
  assert.equal(counts.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await counts.json(), impact);
  assert.deepEqual(Object.keys(parseServerTiming(adminRoute, counts.headers.get('server-timing'))).sort(), ['auth', 'database', 'handler', 'json']);
  const leaseRoute = '/api/lease-transactions/read';
  const viewerHeaders = { Authorization: 'Bearer synthetic-access' };
  const impersonated = { ...adminHeaders, 'x-colliers-impersonate-user': fixtureId, 'x-colliers-impersonate-session': projectionId };
  const getLease = (query, headers) => fetch(`${origin}${leaseRoute}?${query}`, { headers, signal: AbortSignal.timeout(7000) });
  assert.equal((await getLease('count_only=1')).status, 401);
  assert.equal((await getLease('count_only=1&record_source=history', viewerHeaders)).status, 403);
  assert.equal((await getLease('count_only=1&record_source=history', impersonated)).status, 403);
  assert.equal((await getLease('count_only=1&record_source=all', impersonated)).status, 403);
  assert.equal(leaseCalls.length, 0);
  const leaseFilters = 'company=Alpha&year_from=2020&area_max=100';
  const rows = await getLease(`include_count=0&record_source=all&limit=50&offset=0&${leaseFilters}`, adminHeaders);
  assert.equal(rows.status, 200);
  assert.deepEqual(await rows.json(), { records: [{ read_id: 'synthetic-record', record_source: 'history' }], count: null, limit: 50, offset: 0,
    access: { canReadHistory: true, effectiveSource: 'all', effectiveRole: 'admin', impersonating: false } });
  const total = await getLease(`count_only=1&record_source=all&${leaseFilters}`, adminHeaders);
  assert.equal(total.status, 200);
  assert.equal(total.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await total.json(), { records: [], count: 73, limit: 30, offset: 0,
    access: { canReadHistory: true, effectiveSource: 'all', effectiveRole: 'admin', impersonating: false } });
  const viewerTotal = await getLease(`count_only=1&${leaseFilters}`, impersonated);
  assert.equal(viewerTotal.status, 200);
  assert.deepEqual(await viewerTotal.json(), { records: [], count: 60, limit: 30, offset: 0,
    access: { canReadHistory: false, effectiveSource: 'live', effectiveRole: 'viewer', impersonating: true } });
  const map = await getLease(`building_id=${fixtureId}`, viewerHeaders);
  assert.equal(map.status, 200);
  assert.equal((await map.json()).count, 60);
  assert.deepEqual(leaseCalls.map(({ method, prefer, source }) => [method, prefer, source]), [
    ['GET', null, null], ['HEAD', 'count=exact', null], ['HEAD', 'count=exact', 'eq.live'], ['GET', 'count=exact', 'eq.live'],
  ]);
  for (const call of leaseCalls.slice(0, 3)) {
    assert.deepEqual([call.company, call.area, call.year], ['ilike.%Alpha%', 'lte.100', 'gte.2020']);
  }
  assert.equal(leaseCalls[1].select, 'read_id');
  assert.equal(leaseCalls[1].order, null);
  assert.equal(leaseCalls[3].building, `cs.{${fixtureId}}`);

  const defaultAdminRead = await getLease('count_only=1', adminHeaders);
  assert.equal(defaultAdminRead.status, 200);
  assert.equal((await defaultAdminRead.json()).access.effectiveSource, 'live');
  assert.equal(leaseCalls.at(-1).source, 'eq.live');

  console.log(JSON.stringify({ status: 'pass', environment: 'local production build with loopback Supabase fixture', observations,
    adminDirectory: { listBeforeAssignments: true, directoryCalls, deniedRoles: ['anonymous', 'viewer', 'simulated-viewer'] },
    leaseHistory: { isolatedCount: 73, simulatedViewerCount: 60, deniedBeforeDatabase: true, legacyCombinedRead: true } }));
} finally {
  releaseAssignments();
  if (child && child.exitCode === null) {
    child.kill();
    await once(child, 'exit');
  }
  await new Promise(resolve => fixture.close(resolve));
}
