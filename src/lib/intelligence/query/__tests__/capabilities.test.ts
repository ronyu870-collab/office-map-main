// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { handleQueryCapabilities } from '../capabilities';
import { resolveBusinessQuestion } from '../question';
import type { DataAuthority } from '../serverAuthority';

const state = vi.hoisted(() => ({ authority: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('../serverAuthority', () => ({
  verifyQueryIdentity: async () => ({ actorId: 'actor', effectiveUserId: 'actor', sessionId: 'session' }),
  loadDataAuthority: state.authority,
}));
vi.mock('../../control/runtimeControl', () => ({ bindRuntimeControl: async () => ({}) }));
vi.mock('../../agent/modelRuntime', () => ({ availableQueryModes: () => [] }));

const revision = 'a'.repeat(64);
const authority: DataAuthority = { actorId: 'actor', effectiveUserId: 'actor', sessionId: 'session', sessionActive: true,
  policyVersion: 'test', permissionRevision: revision, grants: ['query:catalog', 'query:quarter'],
  fields: ['totalArea', 'netEffectiveRent', 'vacantArea'], allSubmarkets: false, submarkets: ['金融街'],
  allBuildings: false, buildingIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'] };
const keys = { keyId: 'test', encryptionKey: new Uint8Array(32).fill(1), digestKey: new Uint8Array(32).fill(2) };

function readCapabilities(errors: Record<string, string> = {}, paused = false) {
  const rpc = vi.fn((procedure: string, args: { p_fields: string[] }) => ({
    abortSignal: async () => {
      if (procedure === 'ai_control_runtime') return { data: {
        allowed: true, version: null, revision: authority.buildingIds[0], paused,
        disabledProviders: [], disabledModels: [], config: null, models: null,
      } };
      const rent = args.p_fields.includes('netEffectiveRent');
      const code = errors[rent ? 'rent' : 'vacancy'];
      return code ? { error: { code } } : { data: {
        version: 'authorized-periods/1', permission_revision: revision, read_at: '2026-10-01T00:00:00Z',
        inventory_time: 'current_catalog', fields: args.p_fields, truncated: false,
        periods: rent ? [{ year: 2025, quarter: 4 }, { year: 2026, quarter: 1 }] : [],
      } };
    },
  }));
  const response = handleQueryCapabilities(new Request('http://localhost/api/intelligence/query/capabilities'),
    { enabled: true, client: { rpc } as unknown as SupabaseClient, keys });
  return { response, rpc };
}

beforeEach(() => state.authority.mockReset().mockResolvedValue(authority));
afterEach(() => vi.unstubAllEnvs());

it.each([
  { name: 'paused', paused: true, apiKey: 'test-provider-token', available: false },
  { name: 'unconfigured', paused: false, apiKey: '', available: false },
  { name: 'available', paused: false, apiKey: 'test-provider-token', available: true },
])('reports a $name V2 model independently of legacy query access', async ({ paused, apiKey, available }) => {
  vi.stubEnv('COLLIERS_AI_V2_PAUSED', '');
  vi.stubEnv('COLLIERS_AI_V2_ENABLED', 'true');
  vi.stubEnv('V2_MODEL_ROLE_CHAT_AGENT', 'deepseek');
  vi.stubEnv('DEEPSEEK_API_KEY', apiKey);
  vi.stubEnv('DEEPSEEK_API_BASE_URL', 'https://api.deepseek.com');
  const { response } = readCapabilities({}, paused);
  expect(await (await response).json()).toMatchObject({ enabled: true, newSessionV2: true, v2ModelAvailable: available });
});

it('uses only the latest authorized formal periods with valid metric samples', async () => {
  const { response, rpc } = readCapabilities();
  const { examples } = await (await response).json();
  expect(examples).toEqual(['金融街有哪些楼', '2026Q1全部获权楼宇净有效租金', '全部获权楼宇净有效租金2025Q4至2026Q1趋势各期样本']);
  for (const example of examples) expect(resolveBusinessQuestion(example).kind).toBe('plan');
  expect(rpc).toHaveBeenCalledWith('ai_query_available_periods', {
    p_actor: 'actor', p_effective: 'actor', p_session: 'session', p_permission_revision: revision,
    p_inventory: 'all_authorized', p_submarkets: null, p_building_ids: null, p_fields: ['netEffectiveRent', 'totalArea'],
  });
});

it('falls back to the authorized building catalog when one period lookup is unavailable', async () => {
  const { response } = readCapabilities({ vacancy: '57P01' });
  expect(await (await response).json()).toMatchObject({ enabled: true, examples: ['金融街有哪些楼'] });
});

it('does not fetch periods for unauthorized fields and does not hide a confirmed revocation', async () => {
  state.authority.mockResolvedValueOnce({ ...authority, fields: [] });
  const restricted = readCapabilities();
  expect(await (await restricted.response).json()).toMatchObject({ enabled: true, examples: ['金融街有哪些楼'] });
  expect(restricted.rpc).not.toHaveBeenCalled();
  const { response } = readCapabilities({ rent: '57P01', vacancy: '42501' });
  expect((await response).status).toBe(403);
});
