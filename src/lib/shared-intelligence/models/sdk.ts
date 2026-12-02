import 'server-only';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LanguageModel } from 'ai';
import { resolveModelRoute, type ResolveModelRouteInput } from './service';

/** Only an admitted route can construct a provider. The caller reserves each paid attempt. */
export function resolveSdkModel(input: ResolveModelRouteInput, guardedFetch: typeof fetch, env = process.env) {
  const resolved = resolveModelRoute(input, env);
  if (!resolved.ok) return resolved;
  const { route } = resolved;
  const apiKey = env[route.apiKeyEnv]?.trim();
  if (!apiKey) return { ok: false, code: 'PROVIDER_UNCONFIGURED' } as const;
  const model: LanguageModel = route.provider === 'openai'
    ? createOpenAI({ apiKey, baseURL: route.baseUrl, fetch: guardedFetch }).chat(route.modelId)
    : createOpenAICompatible({
      name: route.provider, apiKey, baseURL: route.baseUrl, fetch: guardedFetch, includeUsage: true,
      // DeepSeek thinking requires a reasoning continuation format; use ordinary
      // chat completions for the SDK tool loop.
      transformRequestBody: body => ({ ...body, thinking: { type: 'disabled' } }),
    }).languageModel(route.modelId);
  return { ...resolved, model } as const;
}
