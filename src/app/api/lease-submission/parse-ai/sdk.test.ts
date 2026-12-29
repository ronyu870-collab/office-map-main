// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { fixture, identity, dataAuthority } from '@/src/features/colliers-ai/server/testFixture';
import { controlledSdkModel, readModelControl } from '@/src/features/colliers-ai/server/modelControl';
import { adminPermissions } from '@/src/lib/permissions/testing';
import { POST } from './route';

const db = fixture();
vi.mock('@/src/lib/intelligence/query/dependencies', () => ({
  queryHttpDependencies: () => ({ client: db.client, keys: {} }),
}));
vi.mock('@/src/lib/intelligence/query/serverAuthority', () => ({
  verifyQueryIdentity: async () => identity(),
  loadDataAuthority: async () => ({ ...dataAuthority, permissions: adminPermissions }),
}));
vi.mock('@/src/lib/intelligence/query/auditStore', () => ({
  createRpcAuditPort: () => ({ receive: async () => ({ replayed: false }), append: async () => undefined }),
}));
vi.mock('@/src/lib/system-config/service', () => ({ getSystemConfigKey: async () => ({ demand_types: [] }) }));

it('实际路由与 SDK 生成 Pro JSON 请求，不改变普通快速路由', async () => {
  const provider = vi.fn<typeof fetch>(async () => Response.json({
    id: 'mock', created: 1, model: 'deepseek-v4-pro', object: 'chat.completion',
    choices: [{ index: 0, message: { role: 'assistant', content: '{"deal_scope":"single_deal","values":[]}' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 120, completion_tokens: 20, total_tokens: 140 },
  }));
  vi.stubGlobal('fetch', provider);
  vi.stubEnv('DEEPSEEK_API_KEY', 'synthetic-test-only');
  vi.stubEnv('DEEPSEEK_CHAT_MODEL', 'deepseek-flash');
  vi.stubEnv('DEEPSEEK_CHAT_MODEL_PROFESSIONAL', undefined);
  vi.stubEnv('DEEPSEEK_CHAT_MODEL_DEEP', undefined);
  vi.stubEnv('V2_MODEL_ROLE_CHAT_AGENT', 'deepseek');
  try {
    const response = await POST(new Request('https://test.invalid/api/lease-submission/parse-ai', {
      method: 'POST', body: JSON.stringify({ text: '联系人王总 13800138000，签了国贸中心1200平租金260' }),
    }));
    expect(response.status).toBe(200);
    expect(provider).toHaveBeenCalledOnce();
    const body = JSON.parse(String(provider.mock.calls[0][1]?.body));
    expect(body).toMatchObject({
      model: 'deepseek-v4-pro', temperature: 0, response_format: { type: 'json_object' }, thinking: { type: 'disabled' },
    });
    expect(body).not.toHaveProperty('reasoning_effort');
    expect(body.messages.at(-1).content).toContain('签了国贸中心1200平租金260');
    expect(body.messages.at(-1).content).not.toMatch(/王总|13800138000/);
    const signal = new AbortController().signal;
    const control = await readModelControl(db.client, identity(), signal);
    const quick = controlledSdkModel({ client: db.client, identity: identity(), control, requestId: 'quick-test',
      classification: 'internal', signal, checkAuthority: async () => undefined });
    expect(quick.destination.modelId).toBe('deepseek-flash');
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
