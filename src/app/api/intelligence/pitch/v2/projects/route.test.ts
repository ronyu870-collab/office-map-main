// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET, POST } from './route';

const mock = vi.hoisted(() => ({ rpc: vi.fn(), verify: vi.fn(), authority: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ rpc: mock.rpc }) }));
vi.mock('@/src/lib/business-core/authority/serverAuthority', () => ({ verifyQueryIdentity: mock.verify, loadDataAuthority: mock.authority }));

const url = 'https://studio.test/api/intelligence/pitch/v2/projects';
const id = '11111111-1111-4111-8111-111111111111';
const childId = '22222222-2222-4222-8222-222222222222';
const generate = { action: 'client_generate', projectId: id, childId, expectedVersion: 1,
  materials: [{ id, version: 1, sha256: 'a'.repeat(64) }] };
const post = (body: unknown, headers = {}) => POST(new Request(url, { method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }));
const result = (data: unknown) => ({ abortSignal: () => Promise.resolve({ data, error: null }) });

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://synthetic.invalid');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'test-only');
  mock.authority.mockResolvedValue({});
  mock.verify.mockResolvedValue({ actorId: id, effectiveUserId: id, sessionId: childId, expiresAt: Date.now() + 60_000 });
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

it('returns bounded projects, disclosure checks, and approved materials via the authenticated project RPC', async () => {
  mock.rpc.mockReturnValueOnce(result(Array.from({ length: 51 }, () => ({ id }))))
    .mockReturnValueOnce(result({ audienceAllowed: true }))
    .mockReturnValueOnce(result({ projectVersion: 1, materials: [] }));
  const response = await GET(new Request(url + '?action=list_projects'));
  expect(response.headers.get('cache-control')).toContain('no-store');
  const page = await response.json();
  expect(page.items).toHaveLength(50);
  expect(page.next).toBe(id);
  expect(await (await GET(new Request(url + '?action=export_eligibility&audience=client&projectId=' + id))).json()).toEqual({ audienceAllowed: true });
  expect(await (await GET(new Request(url + '?action=client_plan&projectId=' + id))).json()).toMatchObject({ projectVersion: 1, materials: [] });
  expect(mock.rpc.mock.calls.map(([, args]) => args.p_input.action)).toEqual(['list_projects', 'export_eligibility', 'client_proposal_materials']);
  expect(mock.rpc).toHaveBeenCalledWith('pitch_studio_access', expect.objectContaining({ p_actor: id, p_session: childId }));
});

it('reuses an idempotent client generation and refuses unregistered actions, invalid pins, and forged identities', async () => {
  mock.rpc.mockReturnValueOnce(result({ projectId: childId }));
  expect(await (await post(generate)).json()).toEqual({ projectId: childId });
  expect(mock.rpc.mock.calls[0][1].p_input).toMatchObject({ action: 'client_proposal_lookup', projectId: id, childId });
  expect((await post({ action: 'generate' })).status).toBe(400);
  expect((await post({ ...generate, materials: [] })).status).toBe(400);
  expect((await post(generate, { origin: 'https://other.test' })).status).toBe(403);
  expect((await post(generate, { 'x-colliers-impersonate-user': id })).status).toBe(403);
  expect((await GET(new Request(url + '?action=catalog'))).status).toBe(400);
  expect((await GET(new Request(url + '?action=list_projects&action=catalog'))).status).toBe(400);
  mock.verify.mockRejectedValueOnce(new Error('QUERY_UNAUTHENTICATED'));
  expect((await post(generate)).status).toBe(401);
  mock.authority.mockRejectedValueOnce(new Error('QUERY_DENIED'));
  expect((await post(generate)).status).toBe(403);
  expect(mock.rpc).toHaveBeenCalledTimes(1);
});
