// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { permissionFixture } from '@/src/lib/permissions/testing';
import { GET, POST } from './route';

const mocks = vi.hoisted(() => ({ verify: vi.fn(), rpc: vi.fn(), authority: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ rpc: mocks.rpc }) }));
vi.mock('@/src/lib/business-core', async original => ({
  ...await original<typeof import('@/src/lib/business-core')>(),
  verifyQueryIdentity: mocks.verify, loadDataAuthority: mocks.authority,
}));
const actorId = randomUUID(), sessionId = randomUUID();
const request = (operation: string, body?: unknown) => new Request('https://example.invalid/personal?operation=' + operation, {
  method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer verified', 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.invalid');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'synthetic-server');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'synthetic-client');
  mocks.verify.mockResolvedValue({ actorId, sessionId, effectiveUserId: actorId });
  mocks.rpc.mockReturnValue({ abortSignal: async () => ({ data: 'colliers-china', error: null }) });
  mocks.authority.mockResolvedValue({ permissions: { ...permissionFixture('editor', true), isImpersonating: false },
    grants: ['query:catalog', 'export:internal'], permissionRevision: 'same' });
});
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

it('resolves the same draft scope and rechecks standard authority before delivery', async () => {
  expect(await (await GET(request(''))).json()).toEqual({ organization: 'colliers-china' });
  expect(mocks.rpc).toHaveBeenCalledWith('pitch_v2_draft_scope', { p_actor: actorId, p_session: sessionId });
  expect(mocks.authority).toHaveBeenCalledTimes(2);
  mocks.authority.mockResolvedValueOnce({ permissions: { ...permissionFixture('editor'), isImpersonating: false } });
  expect((await GET(request(''))).status).toBe(403);
});

it.each(['interview','plan','generate','refine','critic','export'])('rechecks studio permissions for legacy %s requests', async operation => {
  mocks.authority.mockRejectedValue(new Error('QUERY_DENIED'));
  const result = await POST(request(operation, { commercialSources: true }));
  expect(result.ok).toBe(false);
  expect(mocks.authority).toHaveBeenCalled();
});
