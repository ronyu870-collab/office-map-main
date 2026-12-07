import { ParsedRequirementSchema, REQUIREMENT_JSON_SCHEMA } from './requirementSchema';
import type { RequirementVocabulary } from './requirementResolver';
import { createModelRuntime } from './agent/modelRuntime';
import { bindRuntimeControl } from './control/runtimeControl';
import { IntelligenceAIError, type requireIntelligenceAccess } from './serverContext';
import type { createRpcAuditPort } from './query/auditStore';
import { parseModelJson } from './modelJson.mjs';

export async function parseRequirementWithDeepSeek(
  requirement: string,
  vocabulary: RequirementVocabulary,
  signal: AbortSignal,
  context: Awaited<ReturnType<typeof requireIntelligenceAccess>>,
  requestId: string,
  audit: ReturnType<typeof createRpcAuditPort>,
) {
  const { client, identity, revalidate } = context;
  const control = await bindRuntimeControl(client, identity, signal, requestId);
  if (!control.availabilityModels?.length) throw new IntelligenceAIError('当前模型已暂停或暂不可用。', 503);
  const runtime = createModelRuntime({ actorId: identity.actorId, question: requirement, mode: 'quick', control, revalidate,
    admit: async currentSignal => {
      const { data, error } = await client.rpc('ai_query_model_budget', {
        p_actor: identity.actorId, p_effective: identity.effectiveUserId, p_session: identity.sessionId, p_request_id: requestId,
      }).abortSignal(currentSignal);
      if (error || data?.allowed !== true) throw new IntelligenceAIError('当前模型预算不足或预算服务暂不可用。', 503);
    },
    onAttempt: attempt => audit.append(requestId, 'accounting', attempt),
  });

  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', dateStyle: 'short' }).format(new Date());
  const completion = await runtime.interpret([
    { role: 'system', content: [
      `Beijing date: ${today}. Extract the user's Beijing office leasing requirements into one JSON object.`,
      'Extract only stated facts. Never invent buildings, rents, vacancy, availability or preferences.',
      'Retain distinct operating and fit-out requirements as concise separate otherPreferences entries. Keep ambiguous conditions in unresolved.',
      'Use exact vocabulary matches for normalized locations and grades, otherwise preserve raw wording and mark unresolved.',
      'Convert area to square metres and rent to RMB/sqm/day only if unambiguous. If rent basis is unstated, use unspecified.',
      'Use YYYY-MM for relative months. Set metro.preferred for a stated metro preference and maxDistanceMeters only for explicit distances.',
      `Allowed vocabulary: ${JSON.stringify(vocabulary)}`,
      `JSON schema: ${JSON.stringify(REQUIREMENT_JSON_SCHEMA)}`,
    ].join('\n') },
    { role: 'user', content: requirement },
  ], signal, { maxOutputTokens: 2400, timeoutMs: 18_000 });

  const json: unknown = parseModelJson(completion.message.content);
  if (json === null) throw new IntelligenceAIError('模型返回内容无法解析为 JSON，请重试。');
  const parsed = ParsedRequirementSchema.safeParse(json);
  if (!parsed.success || completion.message.calls?.length)
    throw new IntelligenceAIError('模型返回结构未通过业务校验，请重试。');
  return { parsed: parsed.data, meta: { model: completion.model, inputTokens: completion.inputTokens, outputTokens: completion.outputTokens } };
}
