import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { DataAuthority } from '../query/serverAuthority';

const mocks = vi.hoisted(() => ({ verify: vi.fn(), authority: vi.fn(), receive: vi.fn(), append: vi.fn(), rpc: vi.fn() }));
vi.mock('../query/serverAuthority', () => ({ verifyQueryIdentity: mocks.verify, loadDataAuthority: mocks.authority }));
vi.mock('../query/http', () => ({ queryHttpDependencies: () => ({ client: { rpc: mocks.rpc }, keys: { digestKey: new Uint8Array(32) } }) }));
vi.mock('../query/auditStore', () => ({ createRpcAuditPort: () => ({ receive: mocks.receive, append: mocks.append }) }));
import { requireIntelligenceAccess, runAuditedIntelligence } from '../serverContext';

const identity = { actorId: 'admin', effectiveUserId: 'admin', sessionId: 'session', expiresAt: 1e15 };
const authority = { ...identity, permissionRevision: 'revision-1', policyVersion: 'policy-1', sessionActive: true,
  grants: ['query:catalog', 'query:quarter', 'query:brochure'], fields: ['netEffectiveRent', 'totalArea'],
  allBuildings: false, buildingIds: ['tower'], allSubmarkets: false, submarkets: ['CBD'] } satisfies DataAuthority;
const signal = new AbortController().signal;
const request = (headers?: HeadersInit) => new Request('https://example.test/api/intelligence/recommend', { headers });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('AI_QUERY_HTTP_ENABLED', 'true');
  mocks.verify.mockResolvedValue(identity);
  mocks.authority.mockResolvedValue(authority);
  mocks.receive.mockResolvedValue({ replayed: false });
});
afterEach(vi.unstubAllEnvs);

describe('legacy AI uses the common admin-only authority and durable audit', () => {
  it('denies global disable and a self-simulation before reading any data', async () => {
    await expect(requireIntelligenceAccess(request({ 'x-colliers-impersonate-user': 'admin' }), signal)).rejects.toThrow('QUERY_DENIED');
    vi.stubEnv('AI_QUERY_HTTP_ENABLED', 'false');
    await expect(requireIntelligenceAccess(request(), signal)).rejects.toThrow('QUERY_DENIED');
    expect(mocks.verify).not.toHaveBeenCalled();
  });

  it('rejects a verified identity with no independent query grant', async () => {
    mocks.authority.mockResolvedValueOnce({ ...authority, grants: ['query:catalog'] });
    await expect(requireIntelligenceAccess(request(), signal)).rejects.toThrow('QUERY_DENIED');
    expect(mocks.receive).not.toHaveBeenCalled();
  });

  it('durably audits before model execution and blocks delivery if authorization changes during audit', async () => {
    mocks.authority.mockResolvedValueOnce(authority).mockResolvedValueOnce(authority)
      .mockResolvedValueOnce({ ...authority, permissionRevision: 'revision-2' });
    const context = await requireIntelligenceAccess(request(), signal);
    await expect(runAuditedIntelligence(context, 'AI_RECOMMENDATION', '合成需求', signal, async () => {
      expect(mocks.receive).toHaveBeenCalledOnce();
      expect(mocks.append.mock.calls.map(call => call[1])).toEqual(['running']);
      return { candidate: 'synthetic' };
    })).rejects.toThrow('QUERY_DENIED');
    expect(mocks.append.mock.calls.map(call => call[1])).toEqual(['running', 'response_generated', 'succeeded', 'correction']);
  });
});
