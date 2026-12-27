// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fixture, requestFor, viewerId } from '@/src/features/colliers-ai/server/testFixture';
import { GET } from './route';

const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: create }));

const endpoint = '/api/intelligence/management/readiness';
let db: ReturnType<typeof fixture>;

beforeEach(() => {
  db = fixture();
  create.mockReset().mockReturnValue(db.client);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://synthetic.invalid');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'synthetic-service-key');
  vi.stubEnv('AI_QUERY_AUDIT_KEY_ID', 'synthetic-audit');
  vi.stubEnv('AI_QUERY_AUDIT_ENCRYPTION_KEY', 'a'.repeat(64));
  vi.stubEnv('AI_QUERY_AUDIT_DIGEST_KEY', 'b'.repeat(64));
  vi.stubEnv('AI_AGENT_MAX_TOKENS', '60000');
  vi.stubEnv('DEEPSEEK_API_KEY', 'synthetic-model-key');
  vi.stubEnv('DEEPSEEK_CHAT_MODEL', 'deepseek-flash');
  vi.stubEnv('DEEPSEEK_CHAT_MODEL_DEEP', undefined);
  vi.stubEnv('DEEPSEEK_VISION_ATTESTED', undefined);
  vi.stubEnv('KNOWLEDGE_EMBEDDING_API_URL', undefined);
  vi.stubEnv('KNOWLEDGE_EMBEDDING_API_KEY', undefined);
  vi.stubEnv('COLLIERS_AI_V2_ENABLED', 'false');
  vi.stubEnv('COLLIERS_AI_V2_PAUSED', undefined);
  vi.stubEnv('PITCH_STUDIO_ENABLED', 'true');
  vi.stubEnv('PITCH_STUDIO_V2_ENABLED', 'true');
  vi.stubEnv('LEASE_EXPIRY_REVIEW_ENABLED', 'true');
  vi.stubEnv('BUILDING_PHOTO_PREVIEWS_ENABLED', '1');
  vi.stubEnv('BUILDING_PHOTO_INLINE_PREVIEWS_ENABLED', '0');
});
afterEach(() => vi.unstubAllEnvs());

it('sends an allowlisted read-only summary with default DeepSeek Pro and Flash vision enabled', async () => {
  const response = await GET(requestFor(endpoint));
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  const payload = await response.text();
  expect(payload).not.toMatch(/private-test-id|synthetic-model-key|synthetic-service-key|synthetic.invalid|disabledProviders/);
  expect(JSON.parse(payload)).toMatchObject({
    model: {
      chat: { tier: 'deepseek-flash' },
      deep: { state: 'ready', reason: null },
      vision: 'ready',
      knowledge: 'local',
    },
    modules: {
      ai: { scope: 'limited' },
      pitch: { enabled: true, access: 'available', teamAccess: 'available' },
      leaseReview: true,
      photoPreview: 'link',
    },
  });
  expect(db.calls.some(call => call.name === 'ai_control_runtime')).toBe(true);
  expect(db.client.rpc).toHaveBeenCalledWith('pitch_v2_team_has_access', expect.objectContaining({ p_actor: expect.any(String) }));
  expect(db.calls.filter(call => call.name === 'ai_control_manage').every(call => call.args.p_action === 'read')).toBe(true);
  expect(db.calls.some(call => /audit|budget/.test(call.name))).toBe(false);
});

it('reports Pro fallback and inactive vision when explicitly disabled in deployment env', async () => {
  vi.stubEnv('DEEPSEEK_CHAT_MODEL_DEEP', 'deepseek-flash');
  vi.stubEnv('DEEPSEEK_VISION_ATTESTED', 'false');
  const response = await GET(requestFor(endpoint));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    model: {
      chat: { tier: 'deepseek-flash' },
      deep: { state: 'fallback', reason: 'not-configured' },
      vision: 'not-configured',
      knowledge: 'local',
    },
  });
});

it('uses the live vision route and reports configured BGE-M3 without touching the provider', async () => {
  vi.stubEnv('DEEPSEEK_VISION_ATTESTED', 'true');
  vi.stubEnv('DEEPSEEK_CHAT_MODEL_DEEP', 'deepseek-v4-pro');
  vi.stubEnv('KNOWLEDGE_EMBEDDING_API_URL', 'https://private-embedding.test/internal/v1');
  vi.stubEnv('KNOWLEDGE_EMBEDDING_API_KEY', 'synthetic-private-embedding-key');
  const response = await GET(requestFor(endpoint));
  expect(response.status).toBe(200);
  const payload = await response.text();
  expect(payload).not.toMatch(/private-embedding|synthetic-private/);
  expect(JSON.parse(payload)).toMatchObject({
    model: { deep: { state: 'ready', reason: null }, vision: 'ready', knowledge: 'vector-configured' },
  });
});

it('reports invalid vector settings and does not mistake restricted vision for missing setup', async () => {
  vi.stubEnv('KNOWLEDGE_EMBEDDING_API_URL', 'https://ignored-password:fixture@example.test/v1');
  db.control.paused = true;
  const response = await GET(requestFor(endpoint));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    model: { vision: 'restricted', knowledge: 'unavailable' },
    modules: { ai: { paidPaused: true } },
  });
});

it('rejects a viewer before reading runtime control', async () => {
  vi.mocked(db.client.from).mockReturnValue({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: 'viewer', session_id: 'active' }, error: null }) }) }),
  } as never);
  const response = await GET(requestFor(endpoint, undefined, { actor: viewerId }));
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ status: 'denied' });
  expect(db.calls).toEqual([]);
});

it('rejects missing sessions and any simulated identity, including self simulation', async () => {
  const missing = await GET(requestFor(endpoint, undefined, { signed: false }));
  expect(missing.status).toBe(401);
  const mocked = requestFor(endpoint);
  mocked.headers.set('x-colliers-impersonate-user', viewerId);
  expect((await GET(mocked)).status).toBe(403);
  expect(create).not.toHaveBeenCalled();
});
