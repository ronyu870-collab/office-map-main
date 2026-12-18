import 'server-only';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LanguageModel } from 'ai';
import { resolveModelRoute, type ResolveModelRouteInput } from './service';

function deepSeekRequest(body: Record<string, unknown>) {
  const enabled = body.reasoning_effort === 'low' || body.reasoning_effort === 'high' || body.reasoning_effort === 'max';
  if (!enabled) {
    if ('reasoning_effort' in body) {
      const { reasoning_effort: _omitted, ...rest } = body;
      void _omitted;
      return { ...rest, thinking: { type: 'disabled' } };
    }
    return { ...body, thinking: { type: 'disabled' } };
  }
  const messages = Array.isArray(body.messages) ? body.messages.map(message =>
    message.role === 'assistant' && message.tool_calls?.length
      ? { ...message, reasoning_content: message.reasoning_content ?? '' }
      : message) : body.messages;
  // The SDK carries reasoning parts through the current tool loop. A tool-call
  // message without reasoning still needs the field on DeepSeek continuations.
  return { ...body, messages, thinking: { type: 'enabled' } };
}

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
      transformRequestBody: deepSeekRequest,
    }).languageModel(route.modelId);
  const providerOptions = route.provider === 'deepseek' && input.reasoningEffort
    ? { deepseek: { reasoningEffort: input.reasoningEffort } } : undefined;
  return { ...resolved, model, providerOptions } as const;
}
