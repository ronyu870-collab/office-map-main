import { rankResultFromArchive, rankingSourceSchema, type RankingSource } from './rankingIntent';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { AuditKeys } from '../../shared-intelligence/operations/query-audit/auditStore';
import { decryptAuditContent, redactSubmittedCredentials } from '../../shared-intelligence/operations/query-audit/auditCrypto';
import { loadDataAuthority, type DataAuthority, type VerifiedQueryIdentity } from '../../business-core/authority/serverAuthority';
import { unsealHistoryToken } from '../../shared-intelligence/conversation/historyToken';
import { readOwnResult, recoverOwnResult } from '../../shared-intelligence/operations/query-audit/recovery';
import { resultViewSchema } from '../../shared-intelligence/delivery/query-results/presentation';
import type { QueryConversation } from '../../shared-intelligence/conversation/conversationProtocol';
import { parseQueryPlan, type QueryPlan } from '../../business-core/queries/plan';
import { chartContextSchema } from '../../shared-intelligence/delivery/query-results/chartProtocol';
import type { QueryResult } from '../../business-core/queries/result';
import { exportContextSchema } from './toolRegistry';
import { authorizeConversationPlan } from '../../shared-intelligence/conversation/conversationStore';
import { agentMemorySchema, type AgentMemory } from './agentMemory';
import { parseSemanticContext, type SemanticContext } from '../../business-core/queries/semanticPlanner';
import type { AnswerSelection } from '../../shared-intelligence/operations/query-audit/answerSelection';

export const AGENT_CONVERSATION_PROTOCOL = 'colliers-agent-conversation/1';
const eventSchema = z.object({ request_id: z.uuid(), event_id: z.uuid(), sequence: z.number().int().positive(),
  kind: z.string(), cipher: z.unknown() });
const historySchema = z.array(z.strictObject({
  user: z.string().min(1).max(1800), assistant: z.string().min(1).max(3000),
})).max(8);
const turnStateSchema = z.strictObject({
  lastSubmittedTurn: z.uuid(),
  lastSuccessfulTurn: z.strictObject({ requestId: z.uuid(), plan: z.unknown().optional() }).optional(),
  pendingClarification: z.uuid().optional(),
  rankingSource: rankingSourceSchema.optional(),
});
export type AgentTurnState = z.infer<typeof turnStateSchema>;
export type AgentHistory = z.infer<typeof historySchema> & { turnState?: AgentTurnState; rankingSource?: RankingSource; rankingResult?: QueryResult; memory?: AgentMemory; contextPlan?: QueryPlan; contextSuggestions?: { question: string; plan: QueryPlan }[]; contextSemantic?: SemanticContext; contextExport?: z.infer<typeof exportContextSchema>; contextChart?: z.infer<typeof chartContextSchema>; contextResult?: QueryResult; contextResults?: QueryResult[]; contextComparisonIds?: string[]; contextRecheck?: () => Promise<void> };

/** Load only server-side encrypted previous answers from the existing owner/session-bound
 * RPC; never accept arbitrary client-provided history text as context. */
export async function readAgentHistory(
  client: SupabaseClient, identity: VerifiedQueryIdentity, keys: AuditKeys,
  authority: DataAuthority, conversation: QueryConversation, signal: AbortSignal, comparePrecedingMarkets = false, restoreRanking = false, failedParents = new Set<string>(),
): Promise<AgentHistory> {
  if (!conversation.parentRequestId) return [];
  const requestId = conversation.parentRequestId;
  if (failedParents.size >= 8 || failedParents.has(requestId)) throw new Error('AGENT_CONTEXT_UNAVAILABLE');
  const resuming = Boolean(conversation.resumeToken);
  let restored: Awaited<ReturnType<typeof restoreOwnAgentAnswer>> | undefined;
  if (resuming) {
    const resume = unsealHistoryToken(conversation.resumeToken!, identity, authority.permissionRevision,
      'history-resume', keys);
    if (resume.conversationId !== conversation.id || resume.requestId !== requestId)
      throw new Error('QUERY_DENIED');
    // Never feed decrypted old business claims back to a model until the current
    // source ACL has been rechecked. Text-only answers are owner-bound too.
    restored = await restoreOwnAgentAnswer(client, identity, keys, authority, conversation.id, requestId, signal);
  }
  const { data, error } = await client.rpc('ai_query_context_read', {
    p_actor: identity.actorId, p_effective: identity.effectiveUserId,
    p_session: identity.sessionId, p_request_id: requestId,
  }).abortSignal(signal);
  signal.throwIfAborted();
  if (error || data?.allowed !== true || data.permission_revision !== authority.permissionRevision)
    throw new Error('AGENT_CONTEXT_UNAVAILABLE');
  const events = z.array(eventSchema).min(1).max(16).parse(data.events);
  if (events[0].kind !== 'received' || events[0].sequence !== 1
    || events.some(event => event.request_id !== requestId)) throw new Error('AGENT_CONTEXT_UNAVAILABLE');
  const decoded = events.map(event => ({
    kind: event.kind,
    content: JSON.parse(decryptAuditContent(event.cipher,
      { requestId, eventId: event.event_id, actorId: identity.actorId,
        effectiveUserId: identity.effectiveUserId },
      new Map([[keys.keyId, keys.encryptionKey]]))).content,
  }));
  const receipt = decoded[0].content;
  if ((!resuming && receipt?.sessionId !== identity.sessionId)
    || receipt?.authority?.actorId !== identity.actorId
    || receipt?.authority?.effectiveUserId !== identity.effectiveUserId
    || receipt?.metadata?.protocol !== AGENT_CONVERSATION_PROTOCOL
    || receipt?.metadata?.conversation?.id !== conversation.id) throw new Error('AGENT_CONTEXT_UNAVAILABLE');
  if (data.state === 'failed' || data.state === 'cancelled') {
    const parentRequestId = z.uuid().optional().parse(receipt.metadata.conversation.parentRequestId);
    failedParents.add(requestId);
    const previous = await readAgentHistory(client, identity, keys, authority,
      { id: conversation.id, parentRequestId }, signal, comparePrecedingMarkets, restoreRanking, failedParents);
    previous.turnState = { ...previous.turnState, lastSubmittedTurn: requestId };
    return previous;
  }
  const prior = decoded.findLast(event => event.kind === 'tool_finished'
    && event.content?.protocol === 'agent-answer/1')?.content;
  if (!prior || prior.permissionRevision !== authority.permissionRevision
    || data.state !== 'succeeded') throw new Error('AGENT_CONTEXT_UNAVAILABLE');
  const history: AgentHistory = historySchema.parse(prior.history);
  history.turnState = prior.turnState ? turnStateSchema.parse(prior.turnState) : {
    lastSubmittedTurn: requestId,
    ...(prior.plan ? { lastSuccessfulTurn: { requestId, plan: prior.plan } } : {}),
    ...(prior.semanticContext?.pending ? { pendingClarification: requestId } : {}),
  };
  if (history.turnState.lastSubmittedTurn !== requestId
    || history.turnState.pendingClarification && history.turnState.pendingClarification !== requestId)
    throw new Error('AGENT_CONTEXT_UNAVAILABLE');
  const activePlan = history.turnState.lastSuccessfulTurn?.plan ?? prior.plan;
  // The summary contains intent and non-authoritative references only. Older
  // assistant business claims are never replayed into a supplier prompt.
  if (prior.memory) history.memory = agentMemorySchema.parse(prior.memory);
  // Only an encrypted, owner-checked prior execution plan is inheritable.
  // An older result or source is never imported into the new request's workset.
  if (activePlan) {
    const plan = parseQueryPlan(activePlan);
    authorizeConversationPlan(plan, authority);
    history.contextPlan = plan;
  }
  if (prior.semanticContext) {
    const context = parseSemanticContext(prior.semanticContext);
    if (context.lastPlan) authorizeConversationPlan(context.lastPlan, authority);
    history.contextSemantic = { ...context, ...(history.contextPlan ? { lastPlan: history.contextPlan } : {}) };
  }
  if (prior.suggestions) history.contextSuggestions = z.array(z.object({ question: z.string().min(1).max(1000), plan: z.unknown() })).max(6)
    .parse(prior.suggestions).flatMap(item => {
      const plan = parseQueryPlan(item.plan);
      try { authorizeConversationPlan(plan, authority); return [{ question: item.question, plan }]; } catch { return []; }
    });
  if (prior.exportContext) {
    const context = exportContextSchema.parse(prior.exportContext);
    context.plans.forEach(raw => authorizeConversationPlan(parseQueryPlan(raw), authority));
    history.contextExport = context;
  }
  const chartContext = prior.chartContext ? chartContextSchema.parse(prior.chartContext) : undefined;
  if (prior.answerContext === true || prior.leaseContext === true || prior.businessContext === true
    || prior.knowledgeContext === true || prior.researchContext === true || chartContext) {
    // Answer and chart metadata describe the same archived snapshot graph.
    // Recover once so the workset receives the exact same sealed object for
    // the primary entry and its selection, including resumed/chart-only turns.
    restored ??= await restoreOwnAgentAnswer(client, identity, keys, authority, conversation.id, requestId, signal);
    if (!restored.result || chartContext && restored.result.resultId !== chartContext.resultId
      && !restored.answerSelection?.results.some(item => item.result.resultId === chartContext.resultId)) throw new Error('QUERY_DENIED');
    history.contextResult = restored.result as QueryResult;
    history.contextResults = restored.answerSelection?.results.map(item => item.result as QueryResult);
    if (restored.answerSelection?.task === 'comparison') {
      history.contextComparisonIds = restored.answerSelection.results
        .filter(item => item.role === 'primary' || item.role === 'comparison')
        .map(item => item.result.resultId);
    }
    history.contextRecheck = restored.recheck;
    if (chartContext) history.contextChart = chartContext;
  }
  const currentRanking = rankResultFromArchive(history.contextResult);
  history.rankingSource = currentRanking ? { requestId, rankingSourceResultId: currentRanking.resultId } : history.turnState.rankingSource;
  if (restoreRanking && history.rankingSource) {
    const source = history.rankingSource;
    if (source.requestId === requestId) history.rankingResult = currentRanking;
    else {
      const ranking = await restoreOwnAgentAnswer(client, identity, keys, authority, conversation.id, source.requestId, signal);
      history.rankingResult = rankResultFromArchive(ranking.result as QueryResult | undefined);
      const currentRecheck = history.contextRecheck;
      history.contextRecheck = async () => { await currentRecheck?.(); await ranking.recheck(); };
    }
    if (history.rankingResult?.resultId !== source.rankingSourceResultId) throw new Error('QUERY_DENIED');
  }
  if (comparePrecedingMarkets && history.contextResult && history.contextPlan?.scope.submarkets?.length === 1
    && (history.contextResults?.length ?? 0) <= 1 && !history.contextResult.parameters.agentTableView
    && !history.contextResult.parameters.agentChart && !history.contextResult.parameters.agentExport) {
    const earlierRequestId = restored?.parentRequestId;
    if (earlierRequestId && earlierRequestId !== requestId) {
      const earlier = await restoreOwnAgentAnswer(client, identity, keys, authority, conversation.id, earlierRequestId, signal);
      const raw = earlier.result?.parameters.executedPlan;
      if (earlier.result && raw && (earlier.answerSelection?.results.length ?? 0) <= 1
        && !earlier.result.parameters.agentTableView && !earlier.result.parameters.agentChart && !earlier.result.parameters.agentExport) {
        const earlierPlan = parseQueryPlan(raw);
        const { submarkets: earlierMarkets } = earlierPlan.scope;
        const withEarlierMarket = { ...history.contextPlan, scope: { ...history.contextPlan.scope, submarkets: earlierMarkets } };
        if (earlierMarkets?.length === 1 && earlierMarkets[0] !== history.contextPlan.scope.submarkets[0]
          && JSON.stringify(earlierPlan) === JSON.stringify(withEarlierMarket)) {
          const recheckLatest = history.contextRecheck;
          history.contextRecheck = async () => { await recheckLatest?.(); await earlier.recheck(); };
          history.contextResults = [earlier.result as QueryResult, history.contextResult];
          history.contextComparisonIds = history.contextResults.map(result => result.resultId);
        }
      }
    }
  }
  return history;
}

export function trimAgentHistory(history: AgentHistory, question: string, answer: string): AgentHistory {
  return historySchema.parse([...history, { user: redactSubmittedCredentials(question).text.slice(0, 1800),
    assistant: redactSubmittedCredentials(answer).text.slice(0, 3000) }].slice(-8));
}



/** Reopen a successfully audited Agent response without trusting client text,
 * and validate original query sources before returning any archived business data.
 * A text-only reply has no database source and is restricted to the original
 * owner/conversation and current query eligibility.
 */
export async function restoreOwnAgentAnswer(
  client: SupabaseClient, identity: VerifiedQueryIdentity, keys: AuditKeys,
  authority: DataAuthority, conversationId: string, requestId: string, signal: AbortSignal,
  archive?: Awaited<ReturnType<typeof readOwnResult>>,
) {
  const read = archive ?? await readOwnResult(client, identity, requestId, 'archive', signal);
  if (read.state !== 'succeeded' || read.permission_revision !== authority.permissionRevision)
    throw new Error('QUERY_DENIED');
  const decrypt = (event: (typeof read.events)[number]) => {
    if (event.request_id !== requestId) throw new Error('QUERY_DENIED');
    return JSON.parse(decryptAuditContent(event.cipher, { requestId, eventId: event.event_id,
      actorId: identity.actorId, effectiveUserId: identity.effectiveUserId },
    new Map([[keys.keyId, keys.encryptionKey]]))).content;
  };
  const first = read.events[0];
  if (!first || first.kind !== 'received' || first.sequence !== 1) throw new Error('QUERY_HISTORY_UNAVAILABLE');
  const receipt = decrypt(first);
  if (receipt?.authority?.actorId !== identity.actorId || receipt?.authority?.effectiveUserId !== identity.effectiveUserId
    || receipt?.metadata?.protocol !== AGENT_CONVERSATION_PROTOCOL
    || receipt?.metadata?.conversation?.id !== conversationId) throw new Error('QUERY_DENIED');
  const answerEvent = [...read.events].reverse().find(event => event.kind === 'tool_finished'
    && decrypt(event)?.protocol === 'agent-answer/1');
  if (!answerEvent) throw new Error('QUERY_HISTORY_UNAVAILABLE');
  const answer = decrypt(answerEvent);
  if (answer?.permissionRevision !== authority.permissionRevision) throw new Error('QUERY_DENIED');
  const history = historySchema.parse(answer.history);
  const lastAnswer = history.at(-1);
  if (!lastAnswer) throw new Error('QUERY_HISTORY_UNAVAILABLE');
  const generated = [...read.events].reverse().find(event => event.kind === 'response_generated');
  if (!generated) throw new Error('QUERY_HISTORY_UNAVAILABLE');
  const output = decrypt(generated)?.result;
  let message: string, result: ReturnType<typeof resultViewSchema.parse> | undefined;
  let answerSelection: AnswerSelection | undefined;
  let recheck: () => Promise<void>;
  if (output?.version === 'agent-message/1') {
    message = z.string().min(1).max(12000).parse(output.text);
    if (lastAnswer.assistant !== redactSubmittedCredentials(message).text.slice(0, 3000))
      throw new Error('QUERY_HISTORY_UNAVAILABLE');
    recheck = async () => {
      const current = await loadDataAuthority(client, identity, signal);
      if (current.permissionRevision !== authority.permissionRevision
        || current.policyVersion !== authority.policyVersion
        || !current.grants.includes('query:catalog')) throw new Error('QUERY_DENIED');
    };
  } else {
    const restored = await recoverOwnResult(client, identity, keys, requestId, read, signal,
      { reauthorizedHistory: true });
    resultViewSchema.parse(restored.result);
    result = restored.result as ReturnType<typeof resultViewSchema.parse>;
    answerSelection = restored.answerSelection;
    message = lastAnswer.assistant;
    recheck = restored.recheck;
  }
  const pending = !result && answer.semanticContext ? parseSemanticContext(answer.semanticContext) : undefined;
  if (pending?.lastPlan) authorizeConversationPlan(pending.lastPlan, authority);
  const options = pending?.pending?.clarification.options;
  await recheck();
  return { message, ...(result ? { result } : {}), ...(answerSelection ? { answerSelection } : {}), ...(options?.length ? { options } : {}), recheck, headHash: read.head_hash,
    headSequence: read.head_sequence,
    parentRequestId: z.uuid().optional().parse(receipt?.metadata?.conversation?.parentRequestId) };
}
