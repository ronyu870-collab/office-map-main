import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { auditedResponse, withAuditOutcome } from '../routeOutcome';

const fixture = vi.hoisted(() => ({
  tasks: [] as Array<() => Promise<void>>, getUser: vi.fn(), insert: vi.fn(),
}));
vi.mock('next/server', () => ({ after: (task: () => Promise<void>) => fixture.tasks.push(task) }));
vi.mock('@/src/lib/system-config/service', () => ({ configClient: () => ({
  auth: { getUser: fixture.getUser }, from: () => ({ insert: fixture.insert }),
}) }));
const request = (signed = true) => new Request('https://local.invalid/api/admin/users?note=never-log-this', {
  method: 'PATCH', headers: signed ? { authorization: 'Bearer fixture' } : {},
  body: JSON.stringify({ actor: 'unverified', freeText: 'private text' }),
});
beforeEach(() => {
  fixture.tasks.length = 0;
  fixture.getUser.mockReset().mockResolvedValue({data: {user: {id: 'verified-actor'}}});
  fixture.insert.mockReset().mockResolvedValue({error: null});
});
afterEach(() => vi.restoreAllMocks());

it.each([200,201,202,204,304])('has no identity read, task or audit I/O for %i', async status => {
  const reply = new Response(null, {status});
  expect(await withAuditOutcome('admin/users', async () => reply)(request())).toBe(reply);
  expect(fixture.tasks).toHaveLength(0);
  expect(fixture.getUser).not.toHaveBeenCalled();
  expect(fixture.insert).not.toHaveBeenCalled();
});

it.each([401,403,409,422,503])('preserves %i and records its minimal summary once after a nested handler', async status => {
  const input = request();
  const body = new Response('private details', {status});
  const run = withAuditOutcome('admin/users', withAuditOutcome('admin/users', async () => body));
  expect(await run(input)).toBe(body);
  expect(body.bodyUsed || input.bodyUsed).toBe(false);
  expect(fixture.getUser).not.toHaveBeenCalled();
  expect(fixture.tasks).toHaveLength(1);
  await fixture.tasks[0]();
  expect(fixture.insert).toHaveBeenCalledOnce();
  expect(fixture.insert).toHaveBeenCalledWith(expect.objectContaining({
    user_id: 'verified-actor', request_source: 'server', module: 'admin', target_name: 'admin/users',
    action_type: [401,403].includes(status) ? 'BUSINESS_ACCESS_DENIED' : 'BUSINESS_REQUEST_FAILED',
    details: { outcome: [401,403].includes(status) ? 'denied' : 'failed', operation: 'PATCH', http_status: status },
  }));
  expect(JSON.stringify(fixture.insert.mock.calls)).not.toMatch(/never-log|private|unverified|fixture/);
});

it('never attributes authentication failures to the supplied user or duplicates a critical receipt', async () => {
  const denied = async () => new Response(null, {status:403});
  await withAuditOutcome('admin/users', denied)(request(false));
  await withAuditOutcome('admin/users', async () => auditedResponse(await denied()))(request());
  expect(fixture.tasks).toHaveLength(0);
  fixture.getUser.mockResolvedValue({error:{}, data:{user:null}});
  await withAuditOutcome('admin/users', denied)(request());
  await fixture.tasks[0]();
  expect(fixture.insert).not.toHaveBeenCalled();
});

it('does not mask exceptions or turn a cancelled request into a business failure', async () => {
  const cancelled = new DOMException('stopped','AbortError');
  const failure = new Error('private error');
  for (const error of [cancelled, failure]) {
    await expect(withAuditOutcome('admin/users', async () => { throw error; })(request())).rejects.toBe(error);
  }
  expect(fixture.tasks).toHaveLength(1);
  await fixture.tasks[0]();
  expect(JSON.stringify(fixture.insert.mock.calls)).not.toContain('private');
});

it.each(['headers', 'headers.has', 'signal', 'method'])('does not mask responses or errors if %s is unavailable', async field => {
  const fail = () => { throw new Error('metadata unavailable'); };
  const req = request();
  if (field === 'headers.has') vi.spyOn(req.headers, 'has').mockImplementation(fail);
  else Object.defineProperty(req, field, { get: fail });
  const reply = new Response('conflict', {status: 409});
  const failure = new Error('business error');
  expect(await withAuditOutcome('admin/users', async () => reply)(req)).toBe(reply);
  await expect(withAuditOutcome('admin/users', async () => { throw failure; })(req)).rejects.toBe(failure);
  expect(fixture.tasks).toHaveLength(0);
});

it('preserves custom adapter results and exceptions whose metadata cannot be read', async () => {
  const fail = () => { throw new Error('not inspectable'); };
  const response = Object.defineProperty(new Response(null), 'status', {get: fail});
  const failure = Object.defineProperty({}, 'name', {get: fail});
  expect(await withAuditOutcome('admin/users', async () => response)(request())).toBe(response);
  await expect(withAuditOutcome('admin/users', async () => { throw failure; })(request())).rejects.toBe(failure);
  expect(fixture.tasks).toHaveLength(0);
});
