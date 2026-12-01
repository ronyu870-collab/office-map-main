import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { IMPERSONATION_REQUEST_HEADER } from '@/src/lib/server/impersonationAuth';
import { ModelProviderError } from './agent/modelProvider';
import { createRpcAuditPort } from './query/auditStore';
import { queryHttpDependencies } from './query/http';
import { RequirementParseInputSchema } from './requirementSchema';
import { readQueryBody } from './query/httpBody';
import { isQuerySameOrigin } from './query/sameOrigin';
import { loadDataAuthority, verifyQueryIdentity } from './query/serverAuthority';
import type { RequirementVocabulary } from './requirementResolver';

export class IntelligenceAIError extends Error {
  constructor(message: string, public readonly statusCode = 502) {
    super(message);
  }
}

export async function requireIntelligenceAccess(request: Request, signal: AbortSignal) {
  if (process.env.AI_QUERY_HTTP_ENABLED !== 'true' || request.headers.has(IMPERSONATION_REQUEST_HEADER)
    || !isQuerySameOrigin(request)) throw new Error('QUERY_DENIED');
  const { client, keys } = queryHttpDependencies();
  const identity = await verifyQueryIdentity(request, client);
  if (identity.actorId !== identity.effectiveUserId) throw new Error('QUERY_DENIED');
  const authority = await loadDataAuthority(client, identity, signal);
  if (!(['query:catalog', 'query:quarter', 'query:brochure'] as const).every(grant => authority.grants.includes(grant))
    || !authority.fields.includes('netEffectiveRent') || !authority.fields.includes('totalArea'))
    throw new Error('QUERY_DENIED');
  const revalidate = async (currentSignal = signal) => {
    if (process.env.AI_QUERY_HTTP_ENABLED !== 'true') throw new Error('QUERY_DENIED');
    const current = await loadDataAuthority(client, identity, currentSignal);
    if (current.permissionRevision !== authority.permissionRevision || current.policyVersion !== authority.policyVersion)
      throw new Error('QUERY_DENIED');
  };
  return { client, keys, identity, authority, revalidate };
}

export function recommendationVocabulary(rows: { district: string | null; submarket: string | null; grade: string | null }[]): RequirementVocabulary {
  const unique = (values: (string | null)[]) =>
    [...new Set(values.flatMap(value => value?.trim() || []))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  return { districts: unique(rows.map(row => row.district)), submarkets: unique(rows.map(row => row.submarket)),
    grades: unique(rows.map(row => row.grade)) };
}

export function createIntelligenceRequestScope(request: Request) {
  const deadline = AbortSignal.timeout(26_000);
  const controller = new AbortController();
  return { deadline, signal: AbortSignal.any([request.signal, deadline, controller.signal]), close: () => controller.abort() };
}

export async function readIntelligenceJson(request: Request, digestKey: Uint8Array) {
  const body = await readQueryBody(request, digestKey);
  if (body.bytesObserved > 8192) throw new IntelligenceAIError('请求内容过长。', 413);
  try { return JSON.parse(body.text ?? '') as unknown; }
  catch { throw new IntelligenceAIError('请求格式无效。', 400); }
}

export async function readIntelligenceRequirement(request: Request, digestKey: Uint8Array) {
  const json = await readIntelligenceJson(request, digestKey);
  const input = RequirementParseInputSchema.safeParse(json);
  if (!input.success) throw new IntelligenceAIError(input.error.issues[0]?.message || '客户需求格式无效。', 400);
  return input.data.requirement;
}

export async function runAuditedIntelligence<T>(context: Awaited<ReturnType<typeof requireIntelligenceAccess>>,
  operation: 'AI_RECOMMENDATION' | 'AI_REQUIREMENT_PARSE' | 'AI_PROPOSAL_CANDIDATES', submittedText: string, signal: AbortSignal,
  run: (requestId: string, audit: ReturnType<typeof createRpcAuditPort>) => Promise<T>,
  recheckSources?: () => Promise<void>) {
  const { client, identity, keys, authority, revalidate } = context;
  const requestId = randomUUID();
  const audit = createRpcAuditPort(client, identity, keys);
  await audit.receive({ requestId, submittedText, plan: { resolution: 'legacy_intelligence/1', operation }, authority });
  let succeeded = false;
  try {
    await audit.append(requestId, 'running', { operation, permissionRevision: authority.permissionRevision, policyVersion: authority.policyVersion });
    const result = await run(requestId, audit);
    await revalidate();
    await audit.append(requestId, 'response_generated', { result });
    await audit.append(requestId, 'succeeded', { delivery: 'not_yet_sent' });
    succeeded = true;
    await recheckSources?.();
    await revalidate();
    return result;
  } catch (error) {
    await audit.append(requestId, succeeded ? 'correction' : signal.aborted ? 'cancelled'
      : error instanceof Error && error.message === 'QUERY_DENIED' ? 'denied' : 'failed',
    { operation, delivery: 'not_sent' });
    throw error;
  }
}

export function intelligenceErrorResponse(error: unknown, request: Request, deadline: AbortSignal) {
  if (request.signal.aborted) return new NextResponse(null, { status: 499 });
  if (deadline.aborted) return NextResponse.json({ error: '操作超时，请稍后重试。' }, { status: 504 });
  if (error instanceof IntelligenceAIError) return NextResponse.json({ error: error.message }, { status: error.statusCode });
  if (error instanceof Error && ['QUERY_DENIED', 'QUERY_UNAUTHENTICATED'].includes(error.message))
    return NextResponse.json({ error: '当前查询资格不可用，请核对登录身份与权限。' }, { status: error.message === 'QUERY_DENIED' ? 403 : 401 });
  if (error instanceof ModelProviderError && error.code === 'disclosure_denied')
    return NextResponse.json({ error: '当前模型已暂停或未获准调用。' }, { status: 503 });
  if (error instanceof ModelProviderError && error.code === 'budget_exceeded')
    return NextResponse.json({ error: '当前模型预算不足或预算服务暂不可用。' }, { status: 503 });
  return NextResponse.json({ error: '操作暂不可用，请稍后重试。' }, { status: 503 });
}
