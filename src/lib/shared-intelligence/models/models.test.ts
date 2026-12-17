// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { assessModelBudget, estimateModelCharge, modelRoles, resolveModelRoute, type ResolveModelRouteInput, type VerifiedRoleModel } from './index';

vi.mock('server-only', () => ({}));

const env = {
  NODE_ENV: 'test' as const,
  DEEPSEEK_API_KEY: 'synthetic-deepseek-key', DEEPSEEK_MODEL: 'deepseek-flash', DEEPSEEK_CHAT_MODEL_PROFESSIONAL: 'deepseek-v4-flash',
  DEEPSEEK_CHAT_MODEL_DEEP: 'deepseek-v4-pro', DEEPSEEK_API_BASE_URL: 'https://api.deepseek.com/v1/',
  AI_OPENAI_ENABLED: 'true', OPENAI_API_KEY: 'synthetic-openai-key',
  OPENAI_AGENT_MODEL: 'gpt-synthetic', OPENAI_AGENT_INPUT_USD_PER_MILLION: '1', OPENAI_AGENT_OUTPUT_USD_PER_MILLION: '2',
  AI_AGENT_MAX_OUTPUT_TOKENS: '4096', AI_MODEL_FALLBACK_ENABLED: 'true',
};

const actor = { id: 'actor' };
const request = { role: 'research.deep', actor, dataClassification: 'internal' } as const;

describe('model routing and disclosure', () => {
  it('honors role/mode changes, declared capabilities and existing endpoints without revealing keys', () => {
    expect(Object.keys(modelRoles)).toHaveLength(12);
    const deep = resolveModelRoute(request, env);
    expect(deep).toMatchObject({ ok: true, route: { provider: 'deepseek', modelId: env.DEEPSEEK_CHAT_MODEL_DEEP,
      baseUrl: 'https://api.deepseek.com/v1', apiKeyEnv: 'DEEPSEEK_API_KEY', maxOutputTokens: 4096, maxRetries: 0, reservation: null } });
    expect(JSON.stringify(deep)).not.toContain(env.DEEPSEEK_API_KEY);
    expect(resolveModelRoute({ ...request, role: 'chat.basic' }, env))
      .toMatchObject({ ok: true, route: { modelId: env.DEEPSEEK_MODEL, maxOutputTokens: 768 } });
    expect(resolveModelRoute(request, { ...env, AI_PROVIDER_DEEP: 'openai' }))
      .toMatchObject({ ok: true, route: { modelId: env.OPENAI_AGENT_MODEL, baseUrl: 'https://api.openai.com/v1' } });
    expect(resolveModelRoute(request, { ...env, V2_MODEL_ROLE_RESEARCH_DEEP: 'deepseek:deepseek-v4-flash' }))
      .toMatchObject({ ok: true, route: { modelId: env.DEEPSEEK_CHAT_MODEL_PROFESSIONAL } });
  });

  it('applies policy on both primary and fallback, including scoped approval and whitelist', () => {
    const resolve = (input: Partial<ResolveModelRouteInput>, changes = {}) => resolveModelRoute({ ...request, ...input }, { ...env, ...changes });
    const denied = { ok: false, code: 'POLICY_DENIED' };
    const approval = { actorId: actor.id, provider: 'deepseek', role: request.role,
      modelId: env.DEEPSEEK_CHAT_MODEL_DEEP, expiresAt: Date.now() + 100000 } as const;
    expect(resolve({ dataClassification: 'restricted', attempt: 'fallback' })).toEqual(denied);
    expect(resolve({ dataClassification: 'confidential' })).toEqual(denied);
    expect(resolve({ dataClassification: 'confidential', disclosureApproval: approval })).toMatchObject({ ok: true });
    expect(resolve({ dataClassification: 'confidential', disclosureApproval: { ...approval, expiresAt: 0 } })).toEqual(denied);
    expect(resolve({ dataClassification: 'confidential', disclosureApproval: approval, attempt: 'fallback' })).toEqual(denied);
    expect(resolve({ attempt: 'fallback', actor: { id: 'other' } })).toMatchObject({ ok: true });
    expect(resolve({ attempt: 'fallback' }, { AI_OPENAI_ENABLED: 'false' })).toEqual(denied);
    expect(resolve({ externalModelForbidden: true, attempt: 'fallback' })).toEqual(denied);
    expect(resolve({ overrideConfig: { liveControl: { paused: false, revision: '1', disabledProviders: [],
      disabledModels: ['environment-deepseek-' + env.DEEPSEEK_CHAT_MODEL_DEEP] } } })).toEqual(denied);
    expect(resolve({ attempt: 'fallback' })).toMatchObject({ ok: true, route: { provider: 'openai' } });
    expect(resolve({ attempt: 'fallback' }, { AI_MODEL_FALLBACK_ENABLED: 'false' })).toEqual({ ok: false, code: 'PROVIDER_UNCONFIGURED' });
  });

  it('refuses unknown endpoints, unpriced models and unattested vision capability', () => {
    const missing = { ok: false, code: 'PROVIDER_UNCONFIGURED' };
    expect(resolveModelRoute(request, { ...env, DEEPSEEK_API_BASE_URL: 'https://api.deepseek.com:444/v1' })).toEqual(missing);
    expect(resolveModelRoute(request, { ...env, V2_MODEL_ROLE_RESEARCH_DEEP: 'unknown:bad' })).toEqual(missing);
    expect(resolveModelRoute({ ...request, attempt: 'fallback' }, { ...env, OPENAI_AGENT_INPUT_USD_PER_MILLION: '' })).toEqual(missing);
    expect(resolveModelRoute({ ...request, role: 'vision.document' }, env))
      .toMatchObject({ ok: true, route: { modelId: env.DEEPSEEK_MODEL, capabilities: { supportsVision: true } } });
    expect(resolveModelRoute({ ...request, role: 'vision.document' }, { ...env, DEEPSEEK_VISION_ATTESTED: 'false' }))
      .toEqual({ ok: false, code: 'CAPABILITY_MISMATCH' });
    const model: VerifiedRoleModel = {
      id: 'vision-approved', provider: 'openai', model: env.OPENAI_AGENT_MODEL, name: 'Test approved model', enabled: true,
      verification: 'verified', verifiedAt: '2026-11-20T00:00:00Z', vision: true, tools: false, structured: true, streaming: true,
      reasoning: null, continuation: false, contextLimit: 10000, outputLimit: 2500, inputRate: 1, cachedInputRate: null, outputRate: 2,
      currency: 'USD', priceSource: 'test', priceDate: null,
    };
    const overrideConfig = { primary: { provider: 'openai' }, registeredModels: [model] } as const;
    expect(resolveModelRoute({ ...request, role: 'vision.document', overrideConfig }, env))
      .toMatchObject({ ok: true, route: { maxOutputTokens: 2500, capabilities: { supportsVision: true } } });
    expect(resolveModelRoute({ ...request, overrideConfig }, env)).toEqual({ ok: false, code: 'CAPABILITY_MISMATCH' });
    expect(resolveModelRoute({ ...request, role: 'vision.document', overrideConfig }, { ...env, AI_OPENAI_ENABLED: 'false' }))
      .toEqual({ ok: false, code: 'POLICY_DENIED' });
  });
});

describe('deterministic model budget', () => {
  it('reserves a professional allowance beyond the quick reply ceiling and preserves deployment caps', () => {
    const result = resolveModelRoute({ ...request, budget: { inputTokens: 10000, outputTokens: 3072 } }, env);
    expect(result).toMatchObject({ ok: true, route: { reservation: { tokens: 13072 }, maxOutputTokens: 3072 } });
    const budget = { inputTokens: 10000, outputTokens: 3072, limits: { maxRequestTokens: 60000 } };
    expect(resolveModelRoute({ ...request, budget }, { ...env, AI_AGENT_MAX_TOKENS: '12000' }))
      .toEqual({ ok: false, code: 'BUDGET_EXCEEDED' });
    expect(resolveModelRoute({ ...request, budget }, { ...env, AI_AGENT_MAX_ESTIMATED_USD: '.01' }))
      .toEqual({ ok: false, code: 'BUDGET_EXCEEDED' });
  });

  it('checks task totals independently and handles invalid usage', () => {
    const rates = { inputUsdPerMillion: 1, outputUsdPerMillion: 2, basis: 'test' };
    const limits = { maxRequestTokens: 10000, maxOutputTokens: 2000, maxRequestUsd: .01, maxTaskTokens: 8000, maxTaskUsd: .02 };
    expect(estimateModelCharge({ inputTokens: 4000, outputTokens: 1500 }, rates)).toEqual({ tokens: 5500, estimatedUsd: .007 });
    expect(assessModelBudget({ inputTokens: 4000, outputTokens: 1500, taskUsed: { tokens: 3000, estimatedUsd: 0 } }, limits, rates)).toBeNull();
    expect(assessModelBudget({ inputTokens: 4000, outputTokens: 1500, taskUsed: { tokens: 100, estimatedUsd: .018 } }, limits, rates)).toBeNull();
    expect(() => estimateModelCharge({ inputTokens: NaN, outputTokens: 1 }, rates)).toThrow('MODEL_BUDGET_INVALID');
  });
});
