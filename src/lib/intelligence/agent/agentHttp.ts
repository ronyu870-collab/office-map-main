import { writeCoreAudit } from '@/src/lib/audit/coreEvents';
import { bindRankingIntent, rankResultFromArchive, readRankingIntent } from './rankingIntent';
import { attachSemanticExecution, prepareSemanticExecution } from '../query/semanticExecution';
import { buildingRentAndHeightTarget, buildingLocationTarget } from '../query/buildingIntent';
import type { SemanticOption } from '../query/semanticPlanner';
import { agentFailureMessages, type AgentFailureCode } from './agentFailures';
import { bindRuntimeControl } from '../control/runtimeControl';
import { readAvailablePeriods, readAvailablePeriodGroups } from '../query/availablePeriods';
import { numericFields, type NumericField } from '../query/registry';
import { KNOWLEDGE_TOOL_NAMES, isKnowledgeResult, type KnowledgeToolName } from '../knowledge/protocol';
import { queryKnowledge, knowledgeModelObservation, recheckKnowledgeResults } from '../knowledge/research';
import { publicSearchConfigured } from '../knowledge/publicSearch';
import { RESEARCH_TOOL_NAMES, researchSpecSchema } from '../research/protocol';
import { ResearchExecution } from '../research/execution';
import { isResearchResult, researchObservation, researchSections, reviewIssueText } from '../research/workspace';
import { recheckResearchResult } from '../research/authorization';
import { generateResearchDeliverable } from '../research/deliverable';
import { artifactFulfillment, artifactLabels } from './artifactFulfillment';
import { BUSINESS_TOOL_NAMES, isBusinessResult, type BusinessToolName } from '../business/protocol';
import { queryBusinessResearch, businessModelObservation, recheckBusinessResults, businessCapabilities } from '../business/research';
import { addDossierGfa, readDossierGfa } from '../business/dossierProjection';
import { attachMetroScreening, screenMetroCandidates } from '../query/metroScreening';
import { resultBuildingRows } from '../query/buildingCards';
import { isLeaseResult } from '../lease/protocol';
import { queryLeaseResearch, leaseModelObservation } from '../lease/tool';
import { recheckLeaseResult, recheckLeaseResults } from '../lease/research';
import { createHash, randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { IMPERSONATION_REQUEST_HEADER } from '@/src/lib/server/impersonationAuth';
import type { QueryAuthority } from '../query/admission';
import { createRpcAuditPort, sanitizeAuditContent, type AuditKeys } from '../query/auditStore';
import { redactSubmittedCredentials } from '../query/auditCrypto';
import { readQueryBody } from '../query/httpBody';
import { recordQueryIntake } from '../query/intake';
import { isQuerySameOrigin } from '../query/sameOrigin';
import { prepareDelivery } from '../query/deliveryToken';
import { prepareQueryJsonResponse } from '../query/jsonResponse';
import { loadDataAuthority, verifyQueryIdentity, type VerifiedQueryIdentity } from '../query/serverAuthority';
import { queryConversationSchema, queryCandidateIdSchema } from '../query/conversationProtocol';
import { parseQueryPlan, planOutputFields } from '../query/plan';
import { shiftQuarter } from '../query/relativeQuarter';
import { completeWithDeepSeek, ModelProviderError } from './modelProvider';
import { runAgentLoop, type AgentEvent } from './agentOrchestrator';
import { readOwnResult, recoverOwnResult } from '../query/recovery';
import { buildResultArtifact } from '../query/artifacts';
import { chartRequestSchema, type ChartRequest } from '../query/chartSpec';
import { agentChartDescriptorSchema } from '../query/chartProtocol';
import { generateAuthorizedReport } from './reportTool';
import { readReportHistory } from './reportHistory';
import { exportAuthorizedTable } from './exportTableTool';
import type { QueryResult } from '../query/result';
import { estimateAgentCostRange } from './agentCost';
import { availableQueryModes, chooseModelMode, createModelRuntime, modelModeSchema } from './modelRuntime';
import { validatedResultTableView } from '../query/tableView';
import { precedingMarketComparison, resumesResearch, routeTask } from './taskRouting';
import { mapExplicitlyExcluded, siteSelectionNotice, siteSelectionPlan, siteSelectionScope } from './siteSelection';
import { nextAgentMemory } from './agentMemory';
import { queryVerifiedRealEstate, executeStructuredDataTool } from './verifiedDataTool';
import { structuredQueryPlan } from './structuredQueryPlan';
import { queryCapabilityManifest } from '../query/capabilityManifest';
import { recordHistorySubmission } from '../query/historyStore';
import { REGISTERED_AGENT_TOOL_NAMES, STRUCTURED_DATA_TOOL_NAMES, WORKSET_TOOL_NAMES, type StructuredDataToolName } from './toolRegistry';
import { AuthorizedResultWorkset, type WorksetOwner } from './resultWorkset';
import { PRESENTATION_TOOL_NAMES, runResultPresentationTool } from './resultTools';
import { AGENT_CONVERSATION_PROTOCOL, readAgentHistory, trimAgentHistory, type AgentTurnState } from './agentConversation';
import { requiresDataFactEvidence } from './queryObligation';
import { groundedNarrative } from './groundedNarrative';
import { buildSemanticSuggestions } from '../query/semanticPlanner';
import { authorizeConversationPlan } from '../query/conversationStore';
import { quarterSchema } from '../query/contracts';
import { QUESTION_SUBMARKETS } from '../query/question';
import { resultSummary, resultViewSchema } from '../query/presentation';
import { answerDisplayPreferences, responseBuildingLocation, responseResultContent } from '../query/responsePresentation';
import { buildingMetricGap, resultAvailability } from '../query/resultAvailability';
import { selectedAnswerResult, type AnswerSelection } from '../query/answerSelection';
import { answerTask, applyAnswerPolicy, assertLeaseDetailIntent, hasExplicitLeaseWindow, isLatestLeaseQuestion } from './answerPolicy';

const inputSchema = z.strictObject({
  idempotencyKey: z.uuid(), question: z.string().min(1).max(6000).refine(s => !!s.trim()),
  conversation: queryConversationSchema, mode: modelModeSchema.optional(), candidateId: queryCandidateIdSchema.optional(),
}).refine(value => !value.candidateId || !!value.conversation.parentRequestId);
type Dependencies = { client: SupabaseClient; keys: AuditKeys; enabled: boolean; invokeModel?: typeof completeWithDeepSeek };
export type AgentStreamObserver = (event:
  | { type: 'run_started'; requestId: string }
  | { type: 'phase_changed'; phase: import('./agentOrchestrator').AgentPhase; tools?: string[] }
  | { type: 'tool_started'; name: string }
  | { type: 'tool_completed'; name: string; status: 'ready' | 'limited' }
  | { type: 'message_delta'; delta: string }) => Promise<void>;
const secureHeaders = { 'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff', Vary: 'Authorization, ' + IMPERSONATION_REQUEST_HEADER };
const json = (payload: unknown, status: number) => Response.json(payload, { status, headers: secureHeaders });

function scopedAgentId(identity: VerifiedQueryIdentity, idempotencyKey: string): string {
  const bytes = createHash('sha256').update('colliers-agent/1:' + identity.actorId + ':' + identity.effectiveUserId + ':' + idempotencyKey).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 128; bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString('hex');
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
}
function agentFailure(error: unknown, deadline?: AbortSignal): AgentFailureCode {
  if (deadline?.aborted) return 'run_timeout';
  if (error instanceof ModelProviderError) {
    switch (error.code) {
      case 'timeout': return 'provider_timeout';
      case 'budget_exceeded': return error.budgetReason === 'admission_service_unavailable' ? 'budget_unavailable' : 'budget_exceeded';
      case 'parameter_rejected': case 'rate_limited': case 'disclosure_denied':
      case 'invalid_response': case 'stream_interrupted': return error.code;
      case 'not_configured': case 'invalid_configuration': case 'unauthorized':
      case 'model_not_found': case 'payment_required': return 'provider_configuration';
      default: return 'query_unavailable';
    }
  }
  if (error instanceof Error) {
    switch (error.message) {
      case 'AGENT_ROUND_LIMIT': case 'AGENT_TOOL_BUDGET_EXCEEDED': case 'AGENT_TOOL_RECOVERY_EXHAUSTED': return 'tool_limit';
      case 'AGENT_TOKEN_BUDGET_EXCEEDED': return 'budget_exceeded';
      case 'AGENT_CONTEXT_UNAVAILABLE': case 'AGENT_RESUME_NOT_SUPPORTED': case 'REPORT_HISTORY_CYCLE': return 'context_unavailable';
      case 'AGENT_WORKSET_LIMIT': case 'AGENT_TOOL_RESULT_TOO_LARGE': case 'LEASE_SNAPSHOT_LIMIT': case 'REPORT_HISTORY_RESULT_LIMIT': return 'scope_exceeded';
      case 'QUERY_AUTHORITY_UNAVAILABLE': return 'authority_unavailable';
      case 'QUERY_DENIED': return 'access_denied';
    }
  }
  return 'query_unavailable';
}

const failureStatuses: Partial<Record<AgentFailureCode, number>> = {
  parameter_rejected: 422, rate_limited: 429, tool_limit: 409,
  provider_timeout: 504, run_timeout: 504, access_denied: 403,
};

/** Agent-specific authenticated route, preserving existing formal results, sources
 * and DB RLS. LLM requests are suggestions; the service remains the authority. */
export async function handleAgentSubmission(request: Request, dependencies: Dependencies,
  observer?: AgentStreamObserver): Promise<Response> {
  const { client, keys } = dependencies;
  let requestId: string = randomUUID();
  let audit: ReturnType<typeof createRpcAuditPort> | undefined;
  let received = false, completed = false;
  let checkpointPreserved = false, replayed = false, corrected = false;
  let deadline: AbortSignal | undefined;
  let requestedMode: 'auto' | z.infer<typeof modelModeSchema> = 'auto';
  let effectiveModel: { mode: z.infer<typeof modelModeSchema>; configurationVersion: string } | undefined;
  try {
    const body = await readQueryBody(request, keys.digestKey);
    let parsed: z.infer<typeof inputSchema> | undefined;
    if (body.text !== null) {
      try {
        const value = inputSchema.safeParse(JSON.parse(body.text));
        if (value.success) parsed = value.data;
      } catch { /* The attempted body is still durably accounted for. */ }
    }
    let identity: VerifiedQueryIdentity | undefined;
    let identityUnavailable = false;
    const impersonationDenied = request.headers.has(IMPERSONATION_REQUEST_HEADER);
    if (!body.rejection) {
      const safeHeaders = new Headers(request.headers);
      safeHeaders.delete(IMPERSONATION_REQUEST_HEADER);
      try { identity = await verifyQueryIdentity(new Request(request.url, { headers: safeHeaders }), client); }
      catch (error) { identityUnavailable = !(error instanceof Error && error.message === 'QUERY_UNAUTHENTICATED'); }
    }
    if (identity && parsed) requestId = scopedAgentId(identity, parsed.idempotencyKey);
    await recordQueryIntake(client, keys, { requestId, body, identity, entry: 'query_submission', impersonationDenied });
    if (body.rejection) return json({ status: 'rejected', requestId,
      error: '提交内容过长或中断，未执行 AI 请求。' }, body.rejection === 'body_too_large' ? 413 : 400);
    if (identityUnavailable) throw new Error('QUERY_AUTHORITY_UNAVAILABLE');
    if (!identity) return json({ status: 'denied', requestId, failureCode: 'sign_in', error: '登录状态无效，请重新登录。' }, 401);
    if (!parsed || !dependencies.enabled || impersonationDenied
      || !/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')
      || !isQuerySameOrigin(request)) return json({ status: 'denied', requestId, failureCode: 'access_denied',
        error: '请求不满足当前 AI 资格或输入协议。' }, 403);
    const valid = parsed, actor = identity;
    deadline = AbortSignal.timeout(54000);
    const signal = AbortSignal.any([request.signal, deadline]);
    requestedMode = valid.mode ?? 'auto';
    const fresh = async () => {
      const authority = await loadDataAuthority(client, actor, signal);
      if (!authority.grants.includes('query:catalog')) throw new Error('QUERY_DENIED');
      return authority;
    };
    audit = createRpcAuditPort(client, actor, keys);
    const pending: QueryAuthority = { actorId: actor.actorId, effectiveUserId: actor.effectiveUserId,
      sessionActive: false, policyVersion: 'agent-admission/1:pending', permissionRevision: 'not_evaluated',
      grants: [], fields: [] };
    const receipt = await audit.receive({ requestId, submittedText: valid.question,
      plan: { resolution: 'server_agent/1' }, authority: pending,
      metadata: { protocol: AGENT_CONVERSATION_PROTOCOL, relation: 'initial_agent_submission',
        conversation: valid.conversation, idempotencyKey: valid.idempotencyKey, ...(valid.candidateId ? { candidateId: valid.candidateId } : {}), ...(valid.mode ? { mode: valid.mode } : {}) } });
    received = true;
    replayed = receipt.replayed;
    if (replayed) {
      await fresh();
      return json({ requestId, status: 'already_received',
        error: '同一请求已记录。请勿重复提交；此请求不会再次调用模型供应商。' }, 202);
    }
    const authority = await fresh();
    await observer?.({ type: 'run_started', requestId });
    const worksetOwner: WorksetOwner = { requestId, actorId: actor.actorId,
      effectiveUserId: actor.effectiveUserId, sessionId: actor.sessionId,
      permissionRevision: authority.permissionRevision, policyVersion: authority.policyVersion };
    const workset = new AuthorizedResultWorkset(worksetOwner);
    await audit.append(requestId, 'running', { phase: 'agent_planning', requestedMode, provider: 'server_policy',
      permissionRevision: authority.permissionRevision, policyVersion: authority.policyVersion });
    const admitModel = async (currentSignal: AbortSignal) => {
      const budget = await client.rpc('ai_query_model_budget', {
        p_actor: actor.actorId, p_effective: actor.effectiveUserId,
        p_session: actor.sessionId, p_request_id: requestId,
      }).abortSignal(currentSignal);
      currentSignal.throwIfAborted();
      if (budget.error || budget.data?.allowed !== true) throw new ModelProviderError('budget_exceeded', budget.error ? 'admission_service_unavailable' : 'account_admission');
    };
    const rankingFollowup = !!readRankingIntent(valid.question) || valid.candidateId?.startsWith('rank:') === true;
    const history = await readAgentHistory(client, actor, keys, authority, valid.conversation, signal,
      precedingMarketComparison(valid.question), rankingFollowup);
    const previousResearch = history.contextResult && isResearchResult(history.contextResult)
      && resumesResearch(redactSubmittedCredentials(valid.question).text, history.at(-1)?.user)
      ? history.contextResult : undefined;
    const research = new ResearchExecution(previousResearch);
    const priorFormalResults = research.task ? research.results
      : (history.contextResults ?? (history.contextResult ? [history.contextResult] : [])).filter(result => !isResearchResult(result));
    const previousResult = research.task ? undefined : history.contextResult ?? (priorFormalResults.length === 1 ? priorFormalResults[0] : undefined);
    const taskRoute = routeTask(redactSubmittedCredentials(valid.question).text, history.contextSemantic ?? history.contextPlan,
      !!research.task, !!previousResult, previousResult, (history.contextComparisonIds?.length ?? 0) > 1, priorFormalResults.length);
    const usePriorWorkset = !rankingFollowup && (taskRoute.route === 'bounded_agent' || taskRoute.route === 'deep_research'
      || taskRoute.reusePrevious || taskRoute.reuseComparison || taskRoute.reusePriorExport);
    let researchTouched = false;
    const reportHistory = /PDF/i.test(valid.question) && !research.task && authority.grants.includes('export:internal')
      ? await readReportHistory(client, actor, keys, authority, valid.conversation, signal) : undefined;
    for (const result of reportHistory?.results ?? []) workset.register(result, worksetOwner);
    for (const result of usePriorWorkset ? history.contextResults ?? [] : [])
      if (!isResearchResult(result) && !reportHistory?.results.some(item => item.resultId === result.resultId)) workset.register(result, worksetOwner);
    if (usePriorWorkset && research.task) for (const section of researchSections(history.contextResult!)) workset.register(section.result, worksetOwner);
    if (usePriorWorkset && history.contextResult && !isResearchResult(history.contextResult) && !reportHistory?.results.some(r => r.resultId === history.contextResult!.resultId))
      workset.register(history.contextResult, worksetOwner);
    if (reportHistory) {
      const priorCheck = history.contextRecheck;
      history.contextRecheck = async () => { await priorCheck?.(); await reportHistory.recheck(); };
    }
    await audit.append(requestId, 'tool_started', { tool: 'model_agent', provider: 'server_policy',
      operation: 'native_tool_calling', historyTurns: history.length });
    const agentStartedAt = Date.now();
    let completedModels = 0, reportedInput: number | null = 0, reportedOutput: number | null = 0;
    let reportedModel: string | null = null;
    const providerRequestIds: string[] = [];
    const toolTrace: Array<{ name: string; status: 'ready' | 'limited'; reused: boolean;
      durationMs: number | null; errorCode?: string }> = [];
    let lastAgentPhase: NonNullable<AgentEvent['phase']> = 'understanding';
    const onEvent = async (event: AgentEvent) => {
      if (event.type === 'model_finished') {
        completedModels++;
        reportedModel = event.model ?? reportedModel;
        if (event.providerRequestId) providerRequestIds.push(event.providerRequestId);
        reportedInput = reportedInput === null || event.inputTokens === null || event.inputTokens === undefined
          ? null : reportedInput + event.inputTokens;
        reportedOutput = reportedOutput === null || event.outputTokens === null || event.outputTokens === undefined
          ? null : reportedOutput + event.outputTokens;
      } else if (event.type === 'phase_changed') {
        if (event.phase) {
          lastAgentPhase = event.phase;
          await observer?.({ type: 'phase_changed', phase: event.phase, ...(event.tools ? { tools: event.tools } : {}) });
        }
      } else if (event.type === 'tool_started') {
        if (event.name) await observer?.({ type: 'tool_started', name: event.name });
      } else if (event.type === 'tool_finished') {
        if (event.name) toolTrace.push({ name: event.name, status: event.status ?? 'limited',
          reused: event.reused === true, durationMs: event.durationMs ?? null,
          ...(event.errorCode ? { errorCode: event.errorCode } : {}) });
        if (event.name) await observer?.({ type: 'tool_completed', name: event.name,
          status: event.status ?? 'limited' });
      }
    };
    // All results live only in this authenticated request, never in process globals.
    // A revocation invalidates every reference, including cached/deduplicated reads.
    const knowledgeResults=new Map<string,QueryResult>();
    const imported = usePriorWorkset ? priorFormalResults : [];
    for (const r of imported) if(r.parameters.knowledgeBindings || r.parameters.publicBindings) knowledgeResults.set(r.resultId,r);
    const businessResults = new Map<string,QueryResult>();
    for (const r of imported) if(r.parameters.businessBindings) businessResults.set(r.resultId,r);
    const leaseResults = new Map<string, QueryResult>();
    for (const r of imported) if(r.parameters.leaseBindings) leaseResults.set(r.resultId,r);
    const recheckLeases = async (exporting = false) => {
      await recheckKnowledgeResults(client,actor,signal,[...knowledgeResults.values()],exporting);
      await recheckLeaseResults(client, actor, signal, [...leaseResults.values()], exporting);
      await recheckBusinessResults(client,actor,signal,[...businessResults.values()],exporting);
    };
    const revalidateModel = async (currentSignal: AbortSignal) => {
      await history.contextRecheck?.(); await recheckLeases();
      const current = await loadDataAuthority(client, actor, currentSignal);
      if (!current.grants.includes('query:catalog') || current.permissionRevision !== authority.permissionRevision
        || current.policyVersion !== authority.policyVersion) throw new Error('QUERY_DENIED');
    };
    const control = await bindRuntimeControl(client, actor, signal, requestId);
    const modelModes = availableQueryModes(actor.actorId, control);
    const automaticMode = research.task ? 'deep' : chooseModelMode(valid.question);
    const mode = valid.mode ?? (modelModes.length && !modelModes.includes(automaticMode) ? modelModes[0] : automaticMode);
    effectiveModel = { mode, configurationVersion: control.snapshot?.version ?? 'environment/1' };
    const runtime = createModelRuntime({ control, actorId: actor.actorId, question: valid.question, mode,
      hasChartContext: !!history.contextChart,
      contextDomains: [...(leaseResults.size ? ['lease' as const] : []), ...(businessResults.size ? ['business' as const] : []),
        ...(knowledgeResults.size ? ['knowledge' as const] : [])],
      legacyInvoke: dependencies.invokeModel ?? completeWithDeepSeek, revalidate: revalidateModel, admit: admitModel,
      onAttempt: async attempt => { await audit!.append(requestId, 'accounting', attempt); } });
    let preparedMap: QueryResult | undefined;
    let preparedView: QueryResult | undefined;
    let preparedExport: QueryResult | undefined;
    let preparedReport: QueryResult | undefined;
    let reportFile: Record<string, unknown> | undefined;
    let preparedChart: QueryResult | undefined;
    let preparedChartSourceId: string | undefined;
    let chartFile: Record<string, unknown> | undefined;
    let preparedResearch: QueryResult | undefined;
    let researchFiles: unknown;
    const exportFiles: Array<Record<string, unknown>> = [];
    // Reuse the bounded answer-selection archive. Every generated snapshot
    // remains immutable and independently downloadable under current grants.
    const generatedResults: QueryResult[] = [];
    const generatedChartFiles: Array<Record<string, unknown>> = [];
    const deliverySources = new Map<string, QueryResult>();
    const fitsDeliveryArchive = (results: readonly QueryResult[]) => {
      try {
        // The existing encrypted archive is 16MiB. Keep the existing 15MiB
        // deliverable envelope, leaving room for selection and audit framing.
        return Buffer.byteLength(JSON.stringify(sanitizeAuditContent({ result: { results } }))) <= 15 * 1024 * 1024;
      } catch { return false; }
    };
    const requireDeliverySlot = (candidate?: QueryResult) => {
      if (generatedResults.length >= 3 || candidate && !fitsDeliveryArchive([...generatedResults, candidate]))
        throw new Error('AGENT_DELIVERY_LIMIT');
    };
    let selectedAnswer: AnswerSelection | undefined;
    const queriedIds = new Set<string>();
    // History is eligible evidence, not an automatic answer. Only a data
    // task or an actual workset/chart read makes it participate now.
    const comparisonRequested = /(?:比较|对比|相比|环比|同比|差异|变化|涨跌|compare|versus|\bvs\b)/i.test(valid.question)
      && !/(?:解释|说明|介绍).*(?:方法|口径|含义|定义|规则)|(?:如何|怎么).*(?:比较|对比|计算)/.test(valid.question);
    const historicalDataRequested = comparisonRequested
      || /(?:查|展示|显示|分析|总结|概括|继续).*(?:数据|统计|结果|季度|租金|成交|排名|趋势)/.test(valid.question)
        && !/(?:解释|说明|介绍).*(?:方法|口径|含义|定义|规则)/.test(valid.question);
    const referencedIds = new Set<string>(historicalDataRequested && !taskRoute.explainPrevious ? workset.manifest(worksetOwner).map(item => item.resultId) : []);
    const needsSelection = () => new Set([...queriedIds, ...referencedIds]).size > 1
      && (!selectedAnswer || comparisonRequested && !selectedAnswer.results.some(item => item.role === 'comparison'));

    const pendingIntent = history.contextSemantic?.pending;
    const clarify = (message: string, options: SemanticOption[] = []) => {
      taskRoute.route = 'direct_response';
      taskRoute.reply = message;
      taskRoute.pendingSemantic = {
        version: 'colliers-semantic-context/1', comparisonSubmarkets: history.contextSemantic?.comparisonSubmarkets ?? history.contextPlan?.scope.submarkets ?? [],
        ...(history.contextPlan ? { lastPlan: history.contextPlan } : {}),
        pending: { question: taskRoute.question, clarification: { code: 'conditions_required', reason: 'ambiguous_reference', message, options } },
      };
    };
    if (valid.candidateId) {
      const chosen = pendingIntent?.clarification.options.find(option => option.id === valid.candidateId && option.question === valid.question);
      if (!chosen) throw new Error('QUERY_DENIED');
      if (valid.candidateId.startsWith('building:')) {
        taskRoute.route = 'deterministic_query'; taskRoute.taskType = 'query';
        taskRoute.catalogLookup = buildingRentAndHeightTarget(pendingIntent!.question) ? 'selected_building'
          : buildingLocationTarget(pendingIntent!.question) ? 'location' : 'profile';
        taskRoute.question = valid.question;
      } else if (taskRoute.ranking?.kind !== 'export_name') throw new Error('QUERY_DENIED');
    }
    let rankedSelection: QueryResult | undefined;
    if (taskRoute.ranking) {
      const ranking = history.rankingResult ?? rankResultFromArchive(history.contextResult);
      const bound = ranking && bindRankingIntent(ranking, taskRoute.ranking, valid.candidateId);
      if (bound?.choices) {
        clarify('该名次有并列楼宇，请选择要导出的一栋。', bound.choices.slice(0, 5)
          .map(choice => ({ ...choice, label: choice.label.slice(0, 100), question: taskRoute.question })));
      } else if (bound?.result) {
        rankedSelection = bound.result;
        workset.register(rankedSelection, worksetOwner);
      } else {
        clarify('当前会话没有可核验的对应名次，或前两名存在跨位并列。请打开原榜单并明确楼宇。');
      }
    }
    let preparedPeriod: Awaited<ReturnType<typeof prepareSemanticExecution>> | undefined;
    if (taskRoute.resolvePeriods) {
      preparedPeriod = await prepareSemanticExecution({ client, keys, identity: actor, authority, audit, requestId,
        conversation: { id: valid.conversation.id }, question: taskRoute.question, receivedAt: new Date(), signal, allowStandaloneModel: false,
        serverContext: taskRoute.resolvePeriods.context });
      if (preparedPeriod.resolution.kind === 'plan') taskRoute.plan = preparedPeriod.resolution.plan;
      else {
        taskRoute.route = 'direct_response';
        taskRoute.reply = preparedPeriod.resolution.clarification.message;
        taskRoute.pendingSemantic = preparedPeriod.resolution.context;
      }
    }
    const priorSuggestion = history.contextSuggestions?.find(item => item.question === taskRoute.question || item.question === valid.question);
    if (priorSuggestion && !valid.candidateId && !taskRoute.ranking && !taskRoute.resolvePeriods) {
      taskRoute.route = 'deterministic_query'; taskRoute.taskType = 'query';
      taskRoute.plan = priorSuggestion.plan; taskRoute.reply = undefined;
    }
    if (taskRoute.repeatExport && !authority.grants.includes('export:internal')) {
      taskRoute.route = 'direct_response'; taskRoute.reusePrevious = false;
      taskRoute.reply = '当前权限不包含这份导出的下载资格。';
    }
    const metroScreening = taskRoute.metroSelection && await screenMetroCandidates(client, actor, authority, taskRoute.metroSelection, signal);
    if (typeof metroScreening === 'string') {
      taskRoute.route = 'direct_response';
      taskRoute.reply = metroScreening;
    } else if (metroScreening) {
      const { candidates, locatedCount, matchedCount, missingCoordinates, radiusMeters, stationName } = metroScreening;
      const submarkets = taskRoute.metroSelection?.submarkets;
      taskRoute.plan = parseQueryPlan({ operation: 'list', fields: [], period: null,
        scope: { inventory: 'tracked', ...(submarkets?.length ? { submarkets } : {}), buildingIds: candidates.map(item => item.buildingId) } });
      taskRoute.reply = `在 ${locatedCount} 栋有坐标的获权楼宇中，${matchedCount} 栋距${stationName ? `「${stationName}」站` : '目录内最近地铁站'}直线 ${radiusMeters} 米以内。`
        + (matchedCount > candidates.length ? `以下按距离列出前 ${candidates.length} 栋。` : '')
        + (missingCoordinates ? `另有 ${missingCoordinates} 栋缺少有效坐标。` : '') + '实际步行路线待核验。';
    }
    if (taskRoute.conceptExample && taskRoute.plan && (!authority.grants.includes('query:quarter')
      || planOutputFields(taskRoute.plan).some(field => !authority.fields.includes(field)))) {
      taskRoute.route = 'direct_response';
      taskRoute.plan = undefined;
      taskRoute.reply = `${taskRoute.reply ?? ''}当前身份没有该案例指标的查询资格。`;
    }
    let siteMetroScreening: Exclude<Awaited<ReturnType<typeof screenMetroCandidates>>, string> | undefined;
    if (taskRoute.siteSelection) {
      const site = taskRoute.siteSelection;
      if (!authority.grants.includes('query:quarter') || !authority.fields.includes('netEffectiveRent')) {
        taskRoute.route = 'direct_response';
        taskRoute.reply = '当前身份无权查阅正式季度净有效租金，无法按预算初筛楼宇。';
      } else {
        const screening = site.metroRadiusMeters ? await screenMetroCandidates(client, actor, authority, {
          radiusMeters: site.metroRadiusMeters, submarkets: site.submarkets, mapRequested: site.mapRequested,
        }, signal, true) : undefined;
        if (typeof screening === 'string') {
          taskRoute.route = 'direct_response'; taskRoute.reply = screening;
        } else {
          siteMetroScreening = screening;
          const buildingIds = screening?.candidates.map(item => item.buildingId);
          const period = site.period ?? (await readAvailablePeriods(client, actor, authority,
            siteSelectionScope(site, buildingIds), ['netEffectiveRent'], signal)).periods.at(-1);
          if (period) taskRoute.plan = siteSelectionPlan(site, period, buildingIds);
          else {
            taskRoute.route = 'direct_response';
            taskRoute.reply = '当前获权的选址范围没有可用于预算初筛的正式净有效租金记录。';
          }
        }
      }
    }
    if (taskRoute.route === 'deterministic_query' && !taskRoute.reusePrevious && !taskRoute.reuseComparison && !taskRoute.reusePriorExport)
      referencedIds.clear();
    await audit.append(requestId, 'tool_finished', { executionRoute: taskRoute.route, taskType: taskRoute.taskType, operations: runtime.summary(), phase: 'task_routed', requestedMode: valid.mode ?? 'auto' });
    let execution: Awaited<ReturnType<typeof runAgentLoop<import('../query/result').QueryResult>>>;
    try {
      execution = await runAgentLoop({
        question: redactSubmittedCredentials(valid.question).text,
        taskRoute, rankingResult: rankedSelection, previousResultId: history.contextResults?.length === 1 ? history.contextResults[0].resultId : history.contextResult?.resultId,
        previousComparisonIds: history.contextComparisonIds,
        ...(taskRoute.reusePriorExport ? { priorExportResultIds: imported.map(result => result.resultId) } : {}),
        history, memory: history.memory, limits: runtime.limits,
        contextPlan: history.contextPlan,
        contextExport: history.contextExport,
        contextChart: history.contextChart,
        ...(history.contextResults?.length ? { answerResults: workset.manifest(worksetOwner) } : {}),
        ...(research.task ? { researchContext: researchObservation(research.checkpoint()!) } : {}),
        ...(history.contextResult && (isBusinessResult(history.contextResult)||isKnowledgeResult(history.contextResult)) ? { businessResults:workset.manifest(worksetOwner) } : {}),
        ...(history.contextResult && isLeaseResult(history.contextResult) ? { leaseResults: workset.manifest(worksetOwner) } : {}),
        ...(reportHistory ? { reportResults: workset.manifest(worksetOwner), reportHistoryLimited: reportHistory.limited } : {}),
        needsAnswerSelection: () => needsSelection() && !preparedExport && !preparedReport && !research.task,
        revalidate: async currentSignal => {
          await history.contextRecheck?.();
          await recheckLeases();
          const rechecked = await loadDataAuthority(client, actor, currentSignal);
          if (!rechecked.grants.includes('query:catalog')
            || rechecked.permissionRevision !== authority.permissionRevision
            || rechecked.policyVersion !== authority.policyVersion) throw new Error('QUERY_DENIED');
        },
        invoke: async (messages, currentSignal, _onDelta, purpose = 'agent') => {
          if (!observer) return runtime.invoke(messages, currentSignal, undefined, purpose);
          // Formal queries consume the supplier stream on the server. The
          // browser receives the verified result through the final receipt.
          if (history.contextResult || requiresDataFactEvidence(valid.question, history.contextPlan))
            return runtime.invoke(messages, currentSignal, async () => {}, purpose);
          // Bound provisional updates; never make a DB authorization RPC for
          // every individual supplier token. Every visible batch must pass a
          // live permission-revision check before it reaches the browser.
          let pending = '';
          const flush = async () => {
            while (pending.length) {
              const delta = pending.slice(0, 3500);
              pending = pending.slice(delta.length);
              const current = await fresh();
              if (current.permissionRevision !== authority.permissionRevision
                || current.policyVersion !== authority.policyVersion) throw new Error('QUERY_DENIED');
              await observer({ type: 'message_delta', delta });
            }
          };
          // Provisional model tokens may include unfinished tool calls. Never
          // send those to the UI as if they were a verified final answer.
          const result = await runtime.invoke(messages, currentSignal, async delta => {
            pending += delta;
            if (pending.length > 12000) throw new Error('AGENT_STREAM_EVENT_TOO_LARGE');
          }, purpose);
          // File delivery state comes from the server, never model prose.
          if (!/^(?:你好|您好|嗨|哈[喽啰]|hello|hi|谢谢|多谢|感谢|thanks|thank you)[！!。.?？\s]*$/i.test(valid.question.trim())
            && !(result.message.calls?.length) && !referencedIds.size && !queriedIds.size && !leaseResults.size && !knowledgeResults.size && !preparedExport
            && !preparedChart && !preparedReport && !research.task && !/(?:导出|下载|Excel|CSV|xlsx|PNG|SVG|PDF|Word|PPT|报告|图)/i.test(valid.question)) await flush();
          return result;
        },
        signal, onEvent,
        runTool: async function runTool(name, args): Promise<import('./agentOrchestrator').AgentToolObservation<QueryResult>> {
          if (!REGISTERED_AGENT_TOOL_NAMES.has(name)) throw new Error('AGENT_UNREGISTERED_TOOL');
          if (name === 'prepare_map_selection' && mapExplicitlyExcluded(valid.question)) throw new Error('AGENT_MAP_EXCLUDED');
          if (control.snapshot?.config.disabledTools.includes(name)) throw new Error('AGENT_TOOL_DISABLED');
          const toolSignal = AbortSignal.any([signal, AbortSignal.timeout(20000)]);
          const rechecked = await loadDataAuthority(client, actor, toolSignal);
          if (!rechecked.grants.includes('query:catalog')
            || rechecked.permissionRevision !== authority.permissionRevision
            || rechecked.policyVersion !== authority.policyVersion) throw new Error('QUERY_DENIED');
          await recheckLeases();
          if (name.startsWith('pitch_')) {
            if (!/Pitch\s*Studio|商务提案|Pitch\b/i.test(valid.question)) throw new Error('PITCH_DENIED');
            const { runPitchTool } = await import('@/src/lib/pitch/ai/tools');
            const observation = await runPitchTool({client,identity:actor,signal:toolSignal}, name as import('@/src/lib/pitch/ai/toolSchemas').PitchToolName, args,
              { question: redactSubmittedCredentials(valid.question).text });
            await audit!.append(requestId, 'tool_finished', {tool:name,status:'completed',domain:'pitch'});
            return {content:JSON.stringify(observation)};
          }

          if (name === 'select_answer_results') {
            selectedAnswer = workset.select(args, worksetOwner);
            return { content: JSON.stringify({ status: 'ready', primaryResultId: selectedAnswer.primaryResultId,
              task: selectedAnswer.task, answerStatus: selectedAnswer.status,
              references: selectedAnswer.results.map(item => ({ role: item.role, resultId: item.result.resultId })) }),
              result: workset.read(selectedAnswer.primaryResultId, worksetOwner) };
          }
          if (RESEARCH_TOOL_NAMES.has(name)) {
            researchTouched = true;
            if (name === 'plan_research_task') {
              const question = valid.question.normalize('NFKC').replace(/\s+/gu, '').replace(/(\d{4})年第?([一二三四1-4])季度/g,
                (_, year, quarter) => `${year}Q${'一二三四'.includes(quarter) ? '一二三四'.indexOf(quarter) + 1 : quarter}`);
              if (!/(?:最新正式|最近有(?:正式)?数据的?)季度/u.test(question)) return research.plan(args);
              const { recentCompletedQuarters, ...spec } = researchSpecSchema.parse(args);
              const scope = { inventory: 'tracked' as const, submarkets: spec.submarkets,
                ...(spec.buildingIds ? { buildingIds: spec.buildingIds } : {}) };
              const groups = spec.metrics.map(metric => planOutputFields({ operation: 'aggregate', scope, metric, period: { year: 2000, quarter: 1 } }))
                .filter(fields => rechecked.grants.includes('query:quarter') && fields.every(field => rechecked.fields.includes(field)));
              const end = groups.length ? (await readAvailablePeriodGroups(client, actor, rechecked, scope, groups, toolSignal)).periods.at(-1) : undefined;
              if (!end) throw new Error('RESEARCH_FORMAL_PERIOD_UNAVAILABLE');
              const namedStart = /(\d{4})[Qq]([1-4])(?:起)?(?:至|到|—|~|-)(?:最新正式|最近有(?:正式)?数据的?)季度/u.exec(question);
              const start = namedStart ? { year: Number(namedStart[1]), quarter: Number(namedStart[2]) }
                : shiftQuarter(end, 1 - (recentCompletedQuarters ?? 4));
              return research.plan({ ...spec, start, end });
            }
            if (name === 'advance_research_task') {
              try { return await research.advance(args, async (tool, input) => {
                try {
                  const observed = await runTool(tool, input);
                  await audit!.append(requestId, 'tool_finished', { protocol: 'research-step/1', taskId: research.task!.id,
                    tool, resultId: observed.result?.resultId ?? null, status: observed.result ? 'complete' : 'blocked' });
                  return observed;
                } catch (error) {
                  await audit!.append(requestId, 'tool_finished', { protocol: 'research-step/1', taskId: research.task!.id,
                    tool, resultId: null, status: 'blocked' });
                  if (error instanceof Error && error.message === 'QUERY_DENIED' && !toolSignal.aborted) {
                    const restrictedFields = STRUCTURED_DATA_TOOL_NAMES.has(tool)
                      && planOutputFields(structuredQueryPlan(tool as StructuredDataToolName, input).plan)
                        .some(field => !rechecked.fields.includes(field)
                          || !rechecked.grants.includes(numericFields[field].temporal === 'quarter' ? 'query:quarter' : 'query:brochure'));
                    if (restrictedFields || BUSINESS_TOOL_NAMES.has(tool) || KNOWLEDGE_TOOL_NAMES.has(tool) || tool === 'query_lease_transactions') {
                      // Recheck the authenticated identity and every accepted
                      // source before treating a separate capability as limited.
                      await revalidateModel(toolSignal);
                      throw new Error('RESEARCH_STEP_NOT_AUTHORIZED');
                    }
                  }
                  throw error;
                }
              }, toolSignal); }
              catch (error) {
                if (signal.aborted || error instanceof Error && error.message === 'QUERY_DENIED') throw error;
                const observed = research.observation();
                return { ...observed, content: JSON.stringify({ ...JSON.parse(observed.content), status: 'limited',
                  reason: '部分来源步骤未完成；可按最新游标重试或明确报告限制，不能编造结果。' }) };
              }
            }
            if (name === 'review_research_task') return research.review(args);
            const checkpoint = research.checkpoint();
            if (!checkpoint) throw new Error('RESEARCH_TASK_NOT_FOUND');
            requireDeliverySlot();
            await recheckResearchResult(client, actor, toolSignal, requestId, checkpoint, authority.permissionRevision, { exporting: true });
            const file = await generateResearchDeliverable(checkpoint, args, requestId, requireDeliverySlot);
            await recheckResearchResult(client, actor, toolSignal, requestId, file.result, authority.permissionRevision, { exporting: true });
            preparedResearch = file.result;
            generatedResults.push(file.result);
            researchFiles = JSON.parse(file.content).files;
            return file;
          }
          if(KNOWLEDGE_TOOL_NAMES.has(name)) {
            const observed=await queryKnowledge(client,actor,toolSignal,name as KnowledgeToolName,args);
            knowledgeResults.set(observed.result.resultId,observed.result);workset.register(observed.result,worksetOwner);queriedIds.add(observed.result.resultId);
            return observed;
          }
          if(BUSINESS_TOOL_NAMES.has(name)) {
            const observed=await queryBusinessResearch(client,actor,toolSignal,name as BusinessToolName,args);
            businessResults.set(observed.result.resultId,observed.result);queriedIds.add(observed.result.resultId);
            const manifest=workset.register(observed.result,worksetOwner);
            return {...observed,content:JSON.stringify({...JSON.parse(observed.content),workset:manifest})};
          }
          if (name === 'query_lease_transactions') {
            assertLeaseDetailIntent(valid.question, args);
            const observed = await queryLeaseResearch(client, actor, toolSignal, args);
            if (!observed.result) return observed;
            leaseResults.set(observed.result.resultId, observed.result);queriedIds.add(observed.result.resultId);
            const manifest = workset.register(observed.result, worksetOwner);
            return { ...observed, content: JSON.stringify({ ...JSON.parse(observed.content), workset: manifest }) };
          }
          if (name === 'get_data_capabilities') {
            let availablePeriods: Array<{ label: string; periods: string[]; truncated: boolean }> | undefined;
            if (args.includePeriods === true) {
              const fields = rechecked.grants.includes('query:quarter') ? rechecked.fields.filter(field => ['totalArea', 'vacantArea', 'netEffectiveRent'].includes(field)) as NumericField[] : [];
              if (fields.length) {
                const available = await readAvailablePeriodGroups(client, actor, rechecked, { inventory: 'all_authorized' }, fields.map(field => [field]), toolSignal);
                availablePeriods = (available.fieldGroups ?? [available]).map(group => ({ label: group.fields.map(field => numericFields[field].label).join('、'),
                  periods: group.periods.map(period => `${period.year}Q${period.quarter}`), truncated: group.truncated }));
              } else availablePeriods = [];
            }
            return { content: JSON.stringify({ status: 'ready', authority: queryCapabilityManifest(rechecked), ...(availablePeriods ? { availablePeriods } : {}), business:await businessCapabilities(client,actor,toolSignal),knowledge:{privateTextSentToModel:false,requiresDocumentGrant:true,publicSearchConfigured:publicSearchConfigured()} }) };
          }
          if (PRESENTATION_TOOL_NAMES.has(name)) {
            toolSignal.throwIfAborted();
            const id = typeof args.resultId === 'string' ? args.resultId
              : ['modify_chart', 'export_chart'].includes(name)
                ? preparedChartSourceId ?? history.contextChart?.resultId ?? workset.latestId() : workset.latestId();
            let chosen = id ? workset.read(id, worksetOwner) : undefined;
            if (chosen) referencedIds.add(chosen.resultId);
            if (chosen && preparedChart && (preparedChart.resultId === chosen.resultId || preparedChartSourceId === chosen.resultId)) chosen = {
              ...preparedChart, parameters: { ...preparedChart.parameters, ...(chosen.parameters.agentTableView === undefined ? {}
                : { agentTableView: chosen.parameters.agentTableView }) } };
            if(chosen && isKnowledgeResult(chosen)) return {content:JSON.stringify(knowledgeModelObservation(chosen))};
            if (name === 'export_chart') {
              if (!chosen) throw new Error('AGENT_RESULT_NOT_FOUND');
              if (!rechecked.grants.includes('export:internal')) throw new Error('AGENT_EXPORT_DENIED');
              requireDeliverySlot();
              const prior = agentChartDescriptorSchema.safeParse(chosen.parameters.agentChart).data;
              const chart = chartRequestSchema.parse(args.chart ?? prior?.request);
              const format = args.format as 'png_zip' | 'svg_zip';
              const next: QueryResult = { ...chosen,
                // PNG and SVG may share source data, but need distinct sealed
                // snapshots when both are delivered in the same answer.
                resultId: generatedResults.some(r => r.resultId === chosen.resultId) ? randomUUID() : chosen.resultId,
                parameters: { ...chosen.parameters,
                agentChart: { version: 'chart-workspace/1', request: chart, format } } };
              requireDeliverySlot(next);
              await recheckBusinessResults(client,actor,toolSignal,[next],true);
              if (isLeaseResult(next)) await recheckLeaseResult(client, actor, toolSignal, next, true);
              const file = await buildResultArtifact(next, { requestId, resultId: next.resultId, action: 'export', format, chart });
              if (file.type !== 'download') throw new Error('AGENT_EXPORT_NOT_GENERATED');
              await history.contextRecheck?.();
              const current = await fresh();
              if (!current.grants.includes('export:internal') || current.permissionRevision !== authority.permissionRevision) throw new Error('QUERY_DENIED');
              await recheckLeases(true);
              preparedChart = next;
              preparedChartSourceId = id;
              generatedResults.push(next);
              chartFile = { status: 'ready', state: 'server_generated', format, filename: file.filename, bytes: file.bytes.length, sha256: file.sha256 };
              generatedChartFiles.push({ ...chartFile, resultId: next.resultId });
              return { content: JSON.stringify({ ...chartFile, resultId: next.resultId, note: '服务器已生成真实图片及来源包；回答提供下载操作，尚未发起浏览器下载，不能声称本机已保存。' }), result: next };
            }
            // Selected snapshots are archived in full. Map actions can now
            // refer to an earlier selected result without changing its role.
            const presentation = runResultPresentationTool(name as Parameters<typeof runResultPresentationTool>[0],
              requestId, chosen, args as { chart?: ChartRequest });
            if(name==='prepare_map_selection' && presentation.result) preparedMap=presentation.result;
            if (['prepare_chart', 'create_chart', 'modify_chart'].includes(name) && presentation.result) {
              preparedChart = presentation.result; chartFile = undefined;
              preparedChartSourceId = id;
              if(isBusinessResult(presentation.result)) return {...presentation,content:JSON.stringify(businessModelObservation(presentation.result))};
              if (isLeaseResult(presentation.result)) return { ...presentation, content: JSON.stringify(leaseModelObservation(presentation.result)) };
              return presentation;
            }
            // Source/chart of an earlier result must not change which formal
            // QueryResult is archived as this request's final result.
            if(chosen && isBusinessResult(chosen) && name!=='prepare_map_selection') return {content:JSON.stringify(businessModelObservation(chosen))};
            if (chosen && isLeaseResult(chosen)) return { content: JSON.stringify(leaseModelObservation(chosen)) };
            return id === workset.latestId() ? presentation : { content: presentation.content };
          }
          if (name === 'generate_pdf_report') {
            requireDeliverySlot();
            if((args.resultIds as string[]).some(id=>isKnowledgeResult(workset.read(id,worksetOwner))))throw new Error('AGENT_EXPORT_DENIED');
            if ((args.resultIds as string[]).some(id => isBusinessResult(workset.read(id,worksetOwner)))) throw new Error('BUSINESS_PDF_UNSUPPORTED');
            if ((args.resultIds as string[]).some(id => isLeaseResult(workset.read(id, worksetOwner)))) throw new Error('LEASE_PDF_UNSUPPORTED');
            const report = await generateAuthorizedReport(workset, worksetOwner, args, rechecked.grants,
              preparedChart && preparedChartSourceId ? { ...preparedChart, resultId: preparedChartSourceId } : preparedChart, requireDeliverySlot);
            await history.contextRecheck?.();
            const current = await fresh();
            if (!current.grants.includes('export:internal') || current.permissionRevision !== authority.permissionRevision
              || current.policyVersion !== authority.policyVersion) throw new Error('QUERY_DENIED');
            preparedReport = report.result; reportFile = JSON.parse(report.content);
            generatedResults.push(report.result);
            return report;
          }
          if (name === 'export_table') {
            requireDeliverySlot();
            if((args.resultIds as string[]).some(id=>isKnowledgeResult(workset.read(id,worksetOwner))))throw new Error('AGENT_EXPORT_DENIED');
            for (const id of args.resultIds as string[]) {
              const result = workset.read(id, worksetOwner);
              await recheckBusinessResults(client,actor,toolSignal,[result],true);
              if (isLeaseResult(result)) await recheckLeaseResult(client, actor, toolSignal, result, true);
            }
            const exported = await exportAuthorizedTable(workset, worksetOwner, args, rechecked.grants, requireDeliverySlot);
            // Derived export is archived as the terminal result. Do not duplicate
            // its rows into the bounded query workset or evict earlier queries.
            preparedExport = exported.result;
            await recheckLeases(true);
            exportFiles.push(JSON.parse(exported.content) as Record<string, unknown>);
            const current = await loadDataAuthority(client, actor, toolSignal);
            if (!current.grants.includes('export:internal')
              || current.permissionRevision !== authority.permissionRevision
              || current.policyVersion !== authority.policyVersion) throw new Error('QUERY_DENIED');
            generatedResults.push(exported.result);
            for (const id of args.resultIds as string[]) deliverySources.set(id, workset.read(id, worksetOwner));
            return exported;
          }
          if (name === 'apply_result_view') {
            const source = workset.read(args.resultId as string, worksetOwner);
            const view = validatedResultTableView(source, args.view);
            referencedIds.add(source.resultId);
            preparedView = workset.applyView(source.resultId, view, worksetOwner);
            return { result: preparedView, content: JSON.stringify({ status: 'ready', resultId: source.resultId, view, rowCount: source.table.rows.length }) };
          }
          if (WORKSET_TOOL_NAMES.has(name)) {
            const ids = name === 'compare_result_sets' ? args.resultIds as string[] : [args.resultId as string];
            for (const id of ids) { workset.read(id, worksetOwner); referencedIds.add(id); }
            const knowledge=ids.map(id=>workset.read(id,worksetOwner)).filter(isKnowledgeResult);
            if(knowledge.length)return {content:JSON.stringify({status:'ready',results:knowledge.map(knowledgeModelObservation)})};
            const businesses=ids.map(id=>workset.read(id,worksetOwner)).filter(isBusinessResult);
            if(businesses.length) return {content:JSON.stringify({status:'ready',results:businesses.map(businessModelObservation)})};
            const leases = ids.map(id => workset.read(id, worksetOwner)).filter(isLeaseResult);
            if (leases.length) return { content: JSON.stringify({ status: 'ready', results: leases.map(leaseModelObservation) }) };
            const id = args.resultId as string;
            const payload = name === 'summarize_result' ? workset.summary(id, worksetOwner)
              : name === 'check_data_coverage' ? workset.coverage(id, worksetOwner)
              : name === 'compare_result_sets' ? workset.compare(args.resultIds as string[], worksetOwner)
              : workset.page({ resultId: id, offset: args.offset as number,
                limit: args.limit as number,
                ...(args.sort ? { sort: args.sort as { field: string; direction: 'asc' | 'desc' } } : {}),
                ...(args.filter ? { filter: args.filter as { field: string;
                  operator: 'eq' | 'contains' | 'gte' | 'lte'; value: string | number } } : {}) }, worksetOwner);
            return { content: JSON.stringify(payload) };
          }
          let observation: Awaited<ReturnType<typeof queryVerifiedRealEstate>>;
          if (typeof args.question === 'string') {
            if (/(?:成交|租赁交易|lease.transaction)/i.test(args.question)) throw new Error('LEASE_TOOL_REQUIRED');
            // Bounded migration for previous native Tool Calling clients.
            observation = await queryVerifiedRealEstate({ client, keys, identity: actor, audit: audit!,
              requestId, authority, signal: toolSignal, allowProjectProfile: taskRoute.catalogLookup === 'profile',
              contextSemantic: history.contextSemantic, contextPlan: history.contextPlan,
              ...(taskRoute.catalogLookup && valid.candidateId?.startsWith('building:') ? { candidateId: valid.candidateId } : {}),
              ...(taskRoute.route === 'single_interpretation' ? { interpret: runtime.interpret } : {}) }, args.question);
          } else if (STRUCTURED_DATA_TOOL_NAMES.has(name)) {
            observation = await executeStructuredDataTool({ client, keys, identity: actor, audit: audit!,
              requestId, authority, signal: toolSignal }, name as StructuredDataToolName, args);
          } else throw new Error('AGENT_UNREGISTERED_TOOL');
          if (observation.result && name === 'execute_query_plan') {
            if (preparedPeriod?.resolution.kind === 'plan') observation.result = attachSemanticExecution(observation.result, preparedPeriod);
            const screening = siteMetroScreening ?? metroScreening;
            if (screening && typeof screening !== 'string') observation.result = attachMetroScreening(observation.result, screening);
          }
          if (observation.result && name === 'execute_query_plan'
            && (taskRoute.planNotices?.length || taskRoute.unavailableFields?.length || taskRoute.siteSelection)) {
            let result = observation.result;
            let unavailableFields = taskRoute.unavailableFields ?? [];
            const requestedBuildingArea = unavailableFields.includes('建筑面积');
            let missingBuildingArea = 0, deniedBuildingArea = 0, unavailableBuildingArea = 0;
            if (requestedBuildingArea && ['rank', 'list'].includes(result.operation)) {
              const ids = resultBuildingRows(result as AnswerSelection['results'][number]['result']).map(row => row.id);
              if (ids.length && ids.length <= 20 && ids.length === result.table.rows.length) {
                const reads = rechecked.grants.includes('query:brochure') ? await readDossierGfa(client, actor, toolSignal, ids)
                  : [{ ids, issue: 'denied' as const }];
                if (reads.some(read => 'issue' in read)) await revalidateModel(signal);
                const enriched = addDossierGfa(result, reads);
                result = enriched.result;
                for (const dossier of enriched.dossiers) businessResults.set(dossier.resultId, dossier);
                unavailableFields = unavailableFields.filter(field => field !== '建筑面积');
                ({ missing: missingBuildingArea, denied: deniedBuildingArea, unavailable: unavailableBuildingArea } = enriched);
              }
            }
            observation.result = { ...result,
              parameters: { ...result.parameters,
                ...(taskRoute.siteSelection ? { siteSelection: taskRoute.siteSelection } : {}),
                ...(taskRoute.unavailableFields?.length ? { interpretation: {
                  ...(result.parameters.interpretation as object | undefined), unavailableFields,
                  ...(requestedBuildingArea ? { requestedBuildingArea, missingBuildingArea, deniedBuildingArea, unavailableBuildingArea } : {}),
                } } : {}),
              },
              limitations: [...new Set([...result.limitations, ...(taskRoute.planNotices ?? []), ...(taskRoute.siteSelection ? [siteSelectionNotice(taskRoute.siteSelection)] : [])])] };
          }
          if (observation.result) {
            queriedIds.add(observation.result.resultId);
            const manifest = workset.register(observation.result, worksetOwner);
            const original = JSON.parse(observation.content) as Record<string, unknown>;
            observation = { ...observation, content: JSON.stringify({ ...original,
              resultId: manifest.resultId, workset: manifest }) };
          }
          return observation;
        },
      });
    } catch (error) {
      await audit.append(requestId, 'accounting', { provider: 'server_policy', executionRoute: taskRoute.route, taskType: taskRoute.taskType, operations: runtime.summary(), phase: lastAgentPhase, status: 'incomplete', failureCode: agentFailure(error, deadline), toolTrace,
        modelCallsCompleted: completedModels, inputTokens: reportedInput, outputTokens: reportedOutput,
        providerRequestIds: providerRequestIds.slice(0, 6),
        cost: null, costStatus: 'planning_range_not_invoice',
        costEstimate: runtime.summary().providers.every(p => p === 'deepseek') ? estimateAgentCostRange(reportedModel, reportedInput, reportedOutput) : null,
        durationMs: Math.max(0, Date.now() - agentStartedAt) });
      if ((researchTouched || previousResearch) && research.task
        && !(error instanceof Error && error.message === 'QUERY_DENIED')) {
        // A valid partial checkpoint is a successful archive write, not a claim
        // that the research completed. Existing owner/session audit recovery is reused.
        const checkpoint = research.checkpoint(true)!;
        const checkpointSignal = AbortSignal.timeout(10000);
        await recheckResearchResult(client, actor, checkpointSignal, requestId, checkpoint, authority.permissionRevision);
        const answer = '研究已暂停，已完成步骤已记录；可重新鉴权后恢复继续。尚未完成研究或交付新文件。';
        await audit.append(requestId, 'tool_finished', { protocol: 'agent-answer/1', researchContext: true,
          resolution: { protocol: 'deep-research/1' }, permissionRevision: authority.permissionRevision,
          history: trimAgentHistory(history, valid.question, answer), memory: nextAgentMemory(history.memory, valid.question, checkpoint), operations: runtime.summary(), executionStatus: 'partial', status: 'checkpoint_prepared' });
        await audit.append(requestId, 'response_generated', { result: checkpoint });
        await audit.append(requestId, 'succeeded', { delivery: 'not_sent', executionStatus: 'partial', researchInterrupted: true });
        completed = true; checkpointPreserved = true;
        await recordHistorySubmission(client, keys, actor, valid.conversation.id, requestId);
      }
      const recoverable = signal.aborted || error instanceof ModelProviderError
        || error instanceof Error && /^AGENT_(?:ROUND_LIMIT|TOOL_BUDGET_EXCEEDED|TOOL_RECOVERY_EXHAUSTED|TOKEN_BUDGET_EXCEEDED)$/.test(error.message);
      const candidates = generatedResults.length ? generatedResults
        : selectedAnswer?.results.map(item => item.result as QueryResult)
          ?? [...queriedIds].map(id => workset.read(id, worksetOwner));
      if (!research.task && recoverable && candidates.length && !(error instanceof Error && error.message === 'QUERY_DENIED')) {
        const checkpointSignal = AbortSignal.timeout(10000);
        const current = await loadDataAuthority(client, actor, checkpointSignal);
        if (current.permissionRevision !== authority.permissionRevision || current.policyVersion !== authority.policyVersion) throw new Error('QUERY_DENIED');
        await recheckBusinessResults(client, actor, checkpointSignal, candidates);
        await recheckLeaseResults(client, actor, checkpointSignal, candidates.filter(isLeaseResult));
        await recheckKnowledgeResults(client, actor, checkpointSignal, candidates);
        const primary = candidates[0];
        const selection: AnswerSelection = { version: 'answer-selection/1', task: answerTask(valid.question, primary),
          status: 'partial', primaryResultId: primary.resultId,
          notice: candidates.length > 1 ? '已保存本轮查到的结果。恢复后可指定要继续比较的范围。' : '已保存正式结果，可通过历史记录恢复。', results: candidates.map((result, i) => ({ role: i ? 'comparison' : 'primary', result: result as AnswerSelection['results'][number]['result'] })) };
        await audit.append(requestId, 'tool_finished', { protocol: 'agent-answer/1', answerContext: true,
          resolution: { protocol: 'answer-selection/1' }, permissionRevision: authority.permissionRevision,
          history: trimAgentHistory(history, valid.question, selection.notice!), memory: nextAgentMemory(history.memory, valid.question, primary),
          operations: runtime.summary(), executionRoute: taskRoute.route, executionStatus: 'partial', status: 'checkpoint_prepared' });
        await audit.append(requestId, 'response_generated', { result: selection });
        await audit.append(requestId, 'succeeded', { delivery: 'not_sent', executionStatus: 'partial', resultInterrupted: true });
        completed = true;
        // Reuse the exact owner/session/source/version recovery check; no
        // checkpoint is offered as recoverable until every source passes it.
        const read = await readOwnResult(client, actor, requestId, 'archive', checkpointSignal);
        await recoverOwnResult(client, actor, keys, requestId, read, checkpointSignal);
        checkpointPreserved = true;
        await recordHistorySubmission(client, keys, actor, valid.conversation.id, requestId);
      }
      throw error;
    }
    execution.calls = runtime.records.length;
    execution.inputTokens = runtime.records.some(r => r.usageStatus === 'unknown_reserved') ? null : runtime.records.reduce((n, r) => n + (r.inputTokens ?? 0), 0);
    execution.outputTokens = runtime.records.some(r => r.usageStatus === 'unknown_reserved') ? null : runtime.records.reduce((n, r) => n + (r.outputTokens ?? 0), 0);
    if(execution.unresolvedFailures.some(item=>item.code==='knowledge_public_search_disabled'))execution.answer='公开搜索服务尚未启用，本轮没有联网或发送外部查询。需由维护者配置正式搜索服务及公开研究授权。';
    if (execution.unresolvedFailures.some(item => item.code === 'lease_scope_too_large')) execution.answer = '获权成交数据池超过20000条，未返回部分结果。请由授权维护者缩小正式研究授权范围后重试；本轮未完成成交查询。';
    if (preparedChart && (!selectedAnswer || selectedAnswer.primaryResultId === preparedChart.resultId)) {
      execution.result = preparedChart;
      execution.answer = chartFile ? '服务器已生成 ' + (chartFile.format === 'png_zip' ? 'PNG' : 'SVG') + ' 图片与来源包，可通过本条回答下载；尚未发起浏览器下载，未确认本机保存。'
        : '已使用本次获权结果生成同源图表，图表与来源见本条回答；图表修改不改变正式数值。';
    }
    if (preparedExport && !preparedChart) {
      execution.result = preparedExport;
      execution.answer = '服务器已生成 ' + (preparedExport.parameters.agentExport as { exportedRows: number }).exportedRows
        + ' 行' + ((preparedExport.parameters.agentExport as { format: string }).format === 'xlsx' ? ' Excel 文件' : ' CSV 与来源包')
        + '，可通过本条回答的下载操作获取；尚未发起浏览器下载，也未确认本机保存。'
        + (execution.unresolvedFailures.length ? '\n其余步骤未全部完成。' : '');
    }
    if (!preparedExport && (execution.toolNames.includes('export_table')
      || execution.unresolvedFailures.some(item => item.tool === 'export_table'))) {
      execution.answer = '本轮未生成文件。'
        + (execution.unresolvedFailures.some(item => item.code === 'export_not_authorized')
          ? '当前身份没有独立的内部导出资格。' : '导出步骤未通过，请调整范围、字段或规格后重试。')
        + '其余步骤未全部完成。';
    }
    if (!chartFile && (execution.toolNames.includes('export_chart') || execution.unresolvedFailures.some(item => item.tool === 'export_chart'))) {
      execution.answer = '本轮未生成图片文件。' + (preparedChart ? '同源图表仍可查看。' : '')
        + '请核对导出资格、字段与图表规格后重试。';
    }
    if(!preparedMap && !preparedChart && !preparedExport && !preparedReport && execution.toolNames.includes('prepare_map_selection')) {
      execution.answer='本轮未准备地图操作。当前结果缺少可操作的楼宇身份，或选择范围未通过校验；未打开地图或生成点位。';
    }
    if(preparedMap && !preparedChart && !preparedExport && !preparedReport) {
      execution.result=preparedMap;
      execution.answer='已准备获权楼宇的地图操作，可通过本条回答打开地图；尚未打开地图或改变当前地图选择。';
    }
    if (preparedReport) {
      execution.result = preparedReport;
      execution.answer = '服务器已生成内部研究 PDF 报告，可通过本条回答下载；尚未发起浏览器下载，未确认本机保存。对客发布须另行授权。';
      if (execution.unresolvedFailures.length) execution.answer += '\n部分任务未完成，请核对执行限制后重试。';
    } else if (execution.toolNames.includes('generate_pdf_report') || execution.unresolvedFailures.some(item => item.tool === 'generate_pdf_report')) {
      execution.answer = '本轮未生成 PDF 文件。请核对内部导出资格、正式结果、报告范围与用途后重试；对客发布须另行授权。';
    }
    const current = await fresh();
    if (current.permissionRevision !== authority.permissionRevision
      || current.policyVersion !== authority.policyVersion) throw new Error('QUERY_DENIED');
    await recheckLeases();
    if(knowledgeResults.size){
      // Do not feed model-authored claims about unread private text into history.
      if(execution.result && isKnowledgeResult(execution.result)) execution.answer=execution.result.table.rows.length===0
        ?'当前获权范围没有检索到匹配证据；未编造原文或研究判断。可调整文档范围和关键词，未命中不代表全文没有该信息。'
        :execution.result.parameters.evidenceKind==='external_public'
        ?'公开搜索已返回来源与摘要。请核对来源 URL、检索时间及资料时间；摘要尚未核验原网页。'
        :'内部资料证据已在结果表格交付，可按文档和页码／位置对照核查。私有正文未发送外部模型；文档陈述不等于已核验的当前事实。';
    }
    const researchRequested = execution.toolNames.some(name => RESEARCH_TOOL_NAMES.has(name))
      || /(?:Word|PPT|PowerPoint|docx|pptx)/i.test(valid.question) && /(?:生成|导出|制作|输出|报告|下载)/.test(valid.question);
    const researchFailures = execution.unresolvedFailures.filter(f => RESEARCH_TOOL_NAMES.has(f.tool)).map(f => {
      if (f.code === 'research_step_limit') return '本次范围超过八个数据步骤，请减少指标或模块，未截断结果。';
      if (/^(?:report_|research_archive_limit|artifact_size_limit)/.test(f.code)) return '成果超过当前行数、页数、文件或可读排版容量，未裁剪数据；请缩小范围或分批生成。';
      if (f.code === 'invalid_arguments') return '研究规格不符合受控范围：最多两个子市场、八个季度；请明确期间和业务口径。';
      return '成果步骤未通过校验，请核对研究进度、当前授权和生成要求。';
    });
    if (researchRequested && !preparedResearch) execution.answer = '本轮未生成研究文件。' + [...new Set(researchFailures)].join('');
    if (researchTouched && research.task) {
      execution.result = preparedResearch ?? research.checkpoint()!;
      const descriptor = researchObservation(execution.result);
      const formats = execution.result.parameters.researchDeliverables as string[] | undefined;
      execution.answer = formats ? '服务器已生成内部研究 ' + formats.map(f => ({ docx: 'Word', pptx: 'PPT', pdf: 'PDF', xlsx: 'Excel' } as Record<string, string>)[f]).join('、')
        + ' 文件，可通过本条回答下载；尚未发起浏览器下载，未确认本机保存。对客发布须另行授权。'
        : descriptor.state === 'reviewed' ? '研究步骤已完成并审查，正式结果、同源图表规格及来源保留在研究工作集中；本轮尚未生成成果文件。'
        : '研究进度已记录，尚有步骤未完成；可在当前对话继续，不能将部分结果视为完整研究。';
      if (descriptor.issues.length) execution.answer += '\n研究限制：' + [...new Set(descriptor.issues.map(i => reviewIssueText(i.code)))].join('');
      if (researchFailures.length) execution.answer += '\n' + [...new Set(researchFailures)].join('');
      if (descriptor.state !== 'reviewed' || execution.unresolvedFailures.length) execution.executionStatus = 'partial';
    }
    const plannedFormat = taskRoute.route !== 'direct_response' ? taskRoute.exportFormat ?? taskRoute.chartExport : undefined;
    const fulfillment = artifactFulfillment(valid.question, execution.result, generatedResults, plannedFormat);
    const deliveryNotices: string[] = [];
    if (fulfillment.missing.length && !taskRoute.pendingSemantic?.pending) {
      for (const format of fulfillment.missing) {
        const tool = fulfillment.toolFor(format);
        if (!execution.unresolvedFailures.some(f => f.tool === tool)) execution.unresolvedFailures.push({ tool, code: 'not_generated' });
      }
      execution.executionStatus = execution.result ? 'partial' : 'limited';
      for (const format of fulfillment.missing) {
        const failure = execution.unresolvedFailures.find(item => item.tool === fulfillment.toolFor(format));
        const recovery = failure?.code === 'export_not_authorized' ? '当前身份缺少该格式所需的导出权限。'
          : failure && ['delivery_limit', 'delivery_capacity'].includes(failure.code) ? '超出本轮交付容量，请分次生成。' : '请核对范围后重试。';
        deliveryNotices.push(`本轮未生成 ${artifactLabels[format]} 文件。${recovery}`);
      }
      if (!execution.result) execution.answer = deliveryNotices.join(' ');
    }
    const terminalDelivery = generatedResults.length > 0;
    if (!execution.result && execution.toolCalls === 0 && isLatestLeaseQuestion(valid.question) && !hasExplicitLeaseWindow(valid.question))
      execution.answer = '要查询哪个日期范围内的最新一笔租赁成交？';
    if (selectedAnswer && !needsSelection() && !terminalDelivery && !researchTouched) {
      selectedAnswer = { ...selectedAnswer, results: selectedAnswer.results.map(item => {
        const prepared = preparedChart?.resultId === item.result.resultId ? preparedChart
          : preparedMap?.resultId === item.result.resultId ? preparedMap : preparedView?.resultId === item.result.resultId ? preparedView : undefined;
        return prepared ? { ...item, result: prepared as typeof item.result } : item;
      }) };
      execution.result = selectedAnswerResult(selectedAnswer) as QueryResult;
    } else if (needsSelection() && !terminalDelivery && !researchTouched) {
      // Preserve only usable results actually queried in this turn. Historical
      // candidates still require a verified binding to the current request.
      const retained: QueryResult[] = [];
      if (queriedIds.size > 1) {
        for (const id of queriedIds) {
          const result = workset.read(id, worksetOwner);
          if (resultAvailability(result as AnswerSelection['results'][number]['result']) || !fitsDeliveryArchive([...retained, result])) continue;
          retained.push(result);
          if (retained.length === 3) break;
        }
      }
      const [first] = retained;
      // The primary key is an archive anchor for legacy clients. The status
      // and notice prevent unverified model prose from becoming the answer.
      selectedAnswer = first ? { version: 'answer-selection/1',
        task: comparisonRequested ? 'comparison' : answerTask(valid.question, first),
        status: 'partial', primaryResultId: first.resultId,
        notice: '这些结果各自已核验。请指定要放在一起比较的范围、期间或指标。',
        results: retained.map((result, index) => ({ role: index === 0 ? 'primary' : comparisonRequested ? 'comparison' : 'supporting',
          result: result as AnswerSelection['results'][number]['result'] })),
      } : undefined;
      execution.result = first;
      execution.answer = selectedAnswer?.notice ?? '本轮取得多个结果，但尚未确认与当前问题对应的主结果。请明确需要比较的期间或范围。';
      execution.executionStatus = first ? 'partial' : 'limited';
      execution.unresolvedFailures.push({ tool: 'select_answer_results', code: 'conditions_required' });
    }
    const chartRequested = taskRoute.route !== 'direct_response' && (taskRoute.chartType || answerDisplayPreferences(valid.question).wantsChart);
    const chartDelivered = preparedChart && (selectedAnswer?.results.some(item => item.result.parameters.agentChart
      && item.result.resultId === preparedChart?.resultId) || !!execution.result?.parameters.agentChart
      || generatedResults.some(result => result.parameters.agentChart));
    if (chartRequested && !chartDelivered) {
      deliveryNotices.push('本轮未生成所请求的图表。请核对指标、单位或范围后重试。');
      if (!execution.unresolvedFailures.some(item => item.tool === 'create_chart'))
        execution.unresolvedFailures.push({ tool: 'create_chart', code: 'not_generated' });
      execution.executionStatus = execution.result ? 'partial' : 'limited';
      if (!execution.result && !taskRoute.pendingSemantic) execution.answer = deliveryNotices.join(' ');
    }
    const auditedSuggestions: ReturnType<typeof buildSemanticSuggestions> = [];
    let hasGroundedNarrative = false;
    let missingBuildingMetrics: string | undefined;
    if (execution.result) {
      if (generatedResults.length) execution.result = generatedResults.find(r => r.resultId === execution.result!.resultId)
        ?? generatedResults.at(-1)!;
      const result = execution.result;
      missingBuildingMetrics = buildingMetricGap(result as AnswerSelection['results'][number]['result']);
      if (missingBuildingMetrics) {
        execution.executionStatus = 'partial';
        if (!execution.unresolvedFailures.some(item => item.tool === 'query_verified_real_estate' && item.code === 'no_valid_sample'))
          execution.unresolvedFailures.push({ tool: 'query_verified_real_estate', code: 'no_valid_sample' });
      }
      const delivery = !!(preparedExport || preparedReport || chartFile || preparedResearch || result.parameters.agentExport);
      if (delivery && !deliveryNotices.length) {
        execution.answer = taskRoute.repeatExport ? '原导出可在下面下载。' : '文件已准备好，可从附件下载。仅供内部分析。';
      }
      const mapDelivery = preparedMap || execution.toolNames.includes('prepare_map_selection');
      if (!delivery && (mapDelivery || isKnowledgeResult(result) || taskRoute.conceptExample)) {
        execution.result = { ...result, parameters: { ...result.parameters,
          responsePresentation: { version: 'response-presentation/1', narrativeRole: mapDelivery ? 'result_summary' : 'analysis' } } };
      }
      if (!delivery && taskRoute.explainPrevious && !fulfillment.missing.length && (isLeaseResult(result) || isBusinessResult(result))) {
        const view = resultViewSchema.parse(result);
        execution.answer = isLeaseResult(result)
          ? [...resultSummary(view), '比较活跃度时，建议先对齐查询期间、区域与成交来源，再核对成交笔数和面积样本。'].join(' ')
          : [...resultSummary(view), result.parameters.businessTool === 'query_building_dossier'
            ? '这些资料可用于核对楼宇的已记录特征。做选址判断前，请核对字段日期和原始资料，并另查当前的租金与可租条件。'
            : '建议先核对适用范围、资料日期和原始来源，再与同口径的数据比较。'].join(' ');
        execution.result = { ...result, parameters: { ...result.parameters,
          responsePresentation: { version: 'response-presentation/1', narrativeRole: 'analysis' } } };
        hasGroundedNarrative = true;
      }
      if (!delivery && !taskRoute.conceptExample && !mapDelivery && !isKnowledgeResult(result) && !isResearchResult(result)
        && !isBusinessResult(result) && !isLeaseResult(result) && !fulfillment.missing.length) {
        const view = resultViewSchema.parse(result);
        const narrative = await groundedNarrative(view, {
          question: taskRoute.question,
          explain: taskRoute.explainPrevious,
          ...(taskRoute.explainPrevious && !taskRoute.modelForbidden ? { interpret: async messages => {
            try {
              const completion = await runtime.interpret(messages, signal);
              execution.calls++;
              execution.model = completion.model;
              execution.inputTokens = execution.inputTokens === null || completion.inputTokens === null
                ? null : execution.inputTokens + completion.inputTokens;
              execution.outputTokens = execution.outputTokens === null || completion.outputTokens === null
                ? null : execution.outputTokens + completion.outputTokens;
              return completion.message.content;
            } catch (error) { if (error instanceof ModelProviderError) return null; throw error; }
          } } : {}),
        });
        const plan = result.parameters.executedPlan ? parseQueryPlan(result.parameters.executedPlan) : undefined;
        const actions = [];
        if (plan) {
          const periods = z.object({ periods: z.array(quarterSchema).max(40) }).safeParse(view.parameters.availablePeriods).data?.periods ?? [];
          auditedSuggestions.push(...buildSemanticSuggestions({ plan, availablePeriods: periods, authority, offerHistory: true,
            allowedSubmarkets: authority.allSubmarkets ? QUESTION_SUBMARKETS : authority.submarkets }).filter(action => {
              try { authorizeConversationPlan(action.plan, authority); return true; } catch { return false; }
            }));
          if (result.operation === 'rank' && result.table.rows.length >= 2) actions.push({ id: 'compare_shortlist', label: '对比排名前两栋', question: '排名前两栋对比一下' });
          if (authority.grants.includes('export:internal') && result.table.rows.length) actions.push({ id: 'export_result', label: '导出本次查询结果', question: '把本次查询结果导出Excel' });
        }
        actions.push(...auditedSuggestions.map(({ id, label, question }) => ({ id, label, question })));
        execution.result = { ...result, parameters: { ...result.parameters,
          ...(actions.length ? { suggestions: actions.slice(0, 5) } : {}),
          responsePresentation: { version: 'response-presentation/1', narrativeRole: narrative ? 'grounded' : 'result_summary',
            ...(narrative ? { evidence: narrative.refs } : {}) } } };
        hasGroundedNarrative = !!narrative;
        const observed = resultAvailability(view);
        execution.answer = narrative?.text ?? taskRoute.reply ?? (observed ? observed.description : responseResultContent(view, null).conclusion ?? '可以按楼宇核对本次返回的记录。');
        if (taskRoute.explainPrevious && history.turnState?.lastSuccessfulTurn
          && history.turnState.lastSuccessfulTurn.requestId !== history.turnState.lastSubmittedTurn)
          execution.answer = '以下解读最近一份已核验的结果。\n\n' + execution.answer;
        if (taskRoute.siteSelection && narrative) execution.answer += ' 季度空置面积与楼书信息仅供初筛。';
      }
    }
    if (execution.result) {
      const primary = execution.result;
      const location = responseBuildingLocation(primary as AnswerSelection['results'][number]['result']);
      if (location && !taskRoute.explainPrevious) execution.answer = location.subject + location.scope + location.submarket + ' 子市场。';
      if (generatedResults.length) {
        // Keep trusted, deterministic analysis on its original data shape.
        // An export is a derived list and must not inherit incompatible
        // analytics, nor may supplier-authored causal prose become evidence.
        const analysisRequested = !!preparedExport && !preparedReport && !preparedResearch
          && /分析|解释|比较|对比|差异|结论|总结/.test(valid.question);
        const candidates = analysisRequested ? (selectedAnswer?.results.map(item => item.result as QueryResult)
          ?? [...deliverySources.values()]).filter(r => r.analysis !== null || r.parameters.researchAnalysis) : [];
        const additional = candidates.filter(r => !generatedResults.some(file => file.resultId === r.resultId));
        const capacity = 3 - generatedResults.length;
        const retainedAnalysis: QueryResult[] = [];
        for (const candidate of additional) {
          if (retainedAnalysis.length < capacity && fitsDeliveryArchive([...generatedResults, ...retainedAnalysis, candidate]))
            retainedAnalysis.push(candidate);
        }
        if (analysisRequested && (!candidates.length || retainedAnalysis.length < additional.length)) {
          execution.executionStatus = 'partial';
          execution.unresolvedFailures.push({ tool: 'select_answer_results', code: retainedAnalysis.length < additional.length ? 'delivery_capacity' : 'analysis_not_available' });
        }
        selectedAnswer = {
        version: 'answer-selection/1', task: 'file',
        status: execution.executionStatus === 'completed' ? 'answered' : 'partial', primaryResultId: primary.resultId,
        results: [{ role: 'primary', result: primary as AnswerSelection['results'][number]['result'] },
          ...[...generatedResults.filter(r => r.resultId !== primary.resultId), ...retainedAnalysis].map(result => ({ role: 'comparison' as const,
            result: result as AnswerSelection['results'][number]['result'] }))],
        };
      }
      else if (!selectedAnswer || terminalDelivery || researchTouched) selectedAnswer = {
        version: 'answer-selection/1', task: answerTask(valid.question, primary),
        status: execution.executionStatus === 'completed' ? 'answered' : 'partial',
        primaryResultId: primary.resultId, results: [{ role: 'primary', result: primary as AnswerSelection['results'][number]['result'] }],
      };
      else selectedAnswer = { ...selectedAnswer, results: selectedAnswer.results.map(item =>
        item.result.resultId === primary.resultId ? { ...item, result: primary as typeof item.result } : item) };
      const optionalFailure = execution.unresolvedFailures.length > 0 && !deliveryNotices.length
        && execution.unresolvedFailures.every(item => item.tool === 'model_synthesis');
      if (optionalFailure && !needsSelection()) selectedAnswer = { ...selectedAnswer, status: 'answered' };
      selectedAnswer = applyAnswerPolicy(valid.question, selectedAnswer, optionalFailure && !needsSelection() ? 'completed' : execution.executionStatus);
      if (primary.parameters.metroScreening && taskRoute.reply)
        selectedAnswer = { ...selectedAnswer, notice: [selectedAnswer.notice, taskRoute.reply].filter(Boolean).join(' ') };
      // Data-summary ownership must not swallow a separate, trusted action
      // outcome. Preparing a map never means that the browser opened it.
      const mapAttempted = execution.toolNames.includes('prepare_map_selection');
      const mapResultId = preparedMap?.resultId;
      const mapDelivered = mapResultId && selectedAnswer.results.some(item =>
        item.result.resultId === mapResultId && item.result.parameters.agentMap);
      const mapNotice = mapAttempted ? mapDelivered
        ? '地图操作已准备，尚未打开地图或改变当前地图选择。'
        : preparedMap ? '地图操作未随当前回答交付，尚未打开地图或改变当前地图选择。'
        : '本轮未准备地图操作。当前结果无法准备所选操作，尚未打开地图。' : undefined;
      if (mapNotice) selectedAnswer = { ...selectedAnswer,
        notice: [selectedAnswer.notice, mapNotice].filter(Boolean).join(' ') };
      if (execution.unresolvedFailures.some(item => item.code === 'analysis_not_available'))
        deliveryNotices.push('文件已生成。所请求的分析缺少可核验数据，请补充范围后重试。');
      if (execution.unresolvedFailures.some(item => ['delivery_limit', 'delivery_capacity'].includes(item.code))
        && (deliveryNotices.length || fulfillment.requested.length > 1 || /(?:分别|各自).*(?:导出|生成)/.test(valid.question)))
        deliveryNotices.push('其余所请求的内容超出单次交付容量，请分次生成。');
      if (!selectedAnswer.notice && !deliveryNotices.length && execution.unresolvedFailures.some(item =>
        ['query_verified_real_estate', 'execute_query_plan', 'query_quarterly_metrics'].includes(item.tool)
        && ['source_unavailable', 'timeout'].includes(item.code)))
        selectedAnswer = { ...selectedAnswer, notice: '仍有查询范围未能核验，请核对期间或缩小范围后重试。' };
      if (deliveryNotices.length) selectedAnswer = { ...selectedAnswer, deliveryNotice: deliveryNotices.join(' ') };
      const incomplete = execution.unexecutedQuery
        ? '已返回本轮核验到的数据。达到本轮执行上限，后续查询尚未执行。请缩小范围或分开查询。'
        : execution.unresolvedFailures.some(item => item.tool === 'execution' && ['tool_limit', 'round_limit'].includes(item.code))
          ? '达到本轮执行上限，后续操作尚未执行。可以分开提交剩余要求。' : undefined;
      const mainNotice = [incomplete, missingBuildingMetrics].filter(Boolean).join(' ');
      if (mainNotice) {
        selectedAnswer = { ...selectedAnswer, notice: [selectedAnswer.notice, mainNotice].filter(Boolean).join(' ') };
        if (hasGroundedNarrative) execution.answer = [execution.answer, selectedAnswer.notice].filter(Boolean).join('\n\n');
      }
      if (taskRoute.conceptExample && selectedAnswer.status === 'unavailable') selectedAnswer = { ...selectedAnswer,
        status: 'partial', notice: '该季度范围没有可核验的有效案例数值。' };
      if (selectedAnswer.notice && !taskRoute.conceptExample && !hasGroundedNarrative) execution.answer = selectedAnswer.notice;
    }
    if (execution.result && !execution.answer.trim()) {
      execution.answer = isKnowledgeResult(execution.result) ? '可以按来源和原件位置核对本次取得的资料。'
        : resultSummary(resultViewSchema.parse(execution.result)).join(' ') || '可以查看本次结果及其数据依据。';
    }
    if (selectedAnswer?.deliveryNotice) execution.answer = [execution.answer, selectedAnswer.deliveryNotice].filter(Boolean).join('\n\n');
    await audit.append(requestId, 'accounting', { provider: 'server_policy', executionRoute: taskRoute.route, taskType: taskRoute.taskType, operations: runtime.summary(), phase: execution.phases.at(-1) ?? lastAgentPhase, status: execution.executionStatus, formalResult: !!execution.result, filesRequested: fulfillment.requested.length, filesCompleted: fulfillment.requested.filter(f => fulfillment.available.includes(f)).length, reusedTools: toolTrace.filter(t => t.reused).length,
      model: execution.model, modelCalls: execution.calls, toolCalls: execution.toolCalls,
      toolTrace, phases: execution.phases, workset: workset.manifest(worksetOwner),
      providerRequestIds: providerRequestIds.slice(0, 6), toolNames: execution.toolNames,
      inputTokens: execution.inputTokens, outputTokens: execution.outputTokens,
      cost: null, costStatus: 'planning_range_not_invoice',
      costEstimate: runtime.summary().providers.every(p => p === 'deepseek') ? estimateAgentCostRange(execution.model, execution.inputTokens, execution.outputTokens) : null,
      durationMs: Math.max(0, Date.now() - agentStartedAt) });
    const knowledgeAnswer=execution.result && isKnowledgeResult(execution.result);
    const businessAnswer=execution.result && isBusinessResult(execution.result);
    const leaseAnswer = execution.result && isLeaseResult(execution.result);
    const researchAnswer = execution.result && isResearchResult(execution.result);
    const answerPlan = execution.result && !researchAnswer && !leaseAnswer && !businessAnswer && !knowledgeAnswer && !execution.result.parameters.agentWorkbook ? parseQueryPlan(execution.result.parameters.executedPlan) : null;
    const archivedCharts = selectedAnswer?.results.map(item => item.result).filter(r => r.parameters.agentChart) ?? [];
    const archivedChart = archivedCharts.find(r => r.resultId === preparedChart?.resultId) ?? archivedCharts.at(-1);
    const archivedChartFile = archivedChart && generatedChartFiles.find(file => file.resultId === archivedChart.resultId);
    const rankingResult = rankResultFromArchive(execution.result);
    const lastSuccessfulTurn = answerPlan && !taskRoute.ranking && !resultAvailability(resultViewSchema.parse(execution.result))
      && !execution.unresolvedFailures.some(item => item.tool === 'select_answer_results' && item.code === 'conditions_required')
      ? { requestId, plan: answerPlan } : history.turnState?.lastSuccessfulTurn;
    const rankingSource = rankingResult ? { requestId, rankingSourceResultId: rankingResult.resultId }
      : history.rankingSource;
    const turnState: AgentTurnState = { lastSubmittedTurn: requestId,
      ...(lastSuccessfulTurn ? { lastSuccessfulTurn } : {}), ...(rankingSource ? { rankingSource } : {}),
      ...(taskRoute.pendingSemantic?.pending ? { pendingClarification: requestId } : {}) };
    await audit.append(requestId, 'tool_finished', {
      protocol: 'agent-answer/1', turnState, provider: 'server_policy', model: execution.model,
      permissionRevision: authority.permissionRevision,
      history: trimAgentHistory(history, valid.question, execution.answer),
      memory: nextAgentMemory(history.memory, valid.question, execution.result), executionRoute: taskRoute.route, taskType: taskRoute.taskType, operations: runtime.summary(),
      toolTrace, phases: execution.phases, workset: workset.manifest(worksetOwner),
      executionStatus: execution.executionStatus, ...(selectedAnswer ? { answerStatus: selectedAnswer.status } : {}), unresolvedFailures: execution.unresolvedFailures,
      ...(execution.unexecutedQuery ? { unexecutedQuery: true } : {}),
      ...(researchAnswer ? { researchContext: true, resolution: { protocol: 'deep-research/1' } } : {}),
      ...(researchFiles ? { researchFiles, researchFileState: 'server_generated' } : {}),
      ...(knowledgeResults.size ? {knowledgeContext:true}: {}),
      ...(knowledgeAnswer ? {resolution:{protocol:'knowledge-research/1'}}:{}),
      ...(businessResults.size ? {businessContext:true} : {}),
      ...(businessAnswer ? {resolution:{protocol:'business-research/1'}} : {}),
      ...(leaseResults.size ? { leaseContext: true } : {}),
      ...(leaseAnswer ? { resolution: { protocol: 'lease-research/1' } } : {}),
      ...(auditedSuggestions.length ? { suggestions: auditedSuggestions } : {}),
      ...(taskRoute.pendingSemantic ? { semanticContext: taskRoute.pendingSemantic } : {}),
      ...(answerPlan ? { plan: answerPlan, resolution: { protocol: 'research-conversation/1' } } : {}),
      ...(preparedReport ? { reportFile } : {}),
      ...(archivedChart ? { chartContext: { resultId: archivedChart.resultId, chart: (archivedChart.parameters.agentChart as { request: ChartRequest }).request },
        ...(archivedChartFile ? { chartFile: archivedChartFile } : {}), ...(generatedChartFiles.length ? { chartFiles: generatedChartFiles } : {}) } : {}),
      ...(preparedExport && !preparedExport.parameters.agentWorkbook && !isLeaseResult(preparedExport) && !isBusinessResult(preparedExport) && !isKnowledgeResult(preparedExport) ? { exportFiles, exportContext: {
        plans: preparedExport.parameters.exportPlans,
        selection: (() => { const { resultIds: _ids, ...selection } = (preparedExport.parameters.agentExport as {
          selection: { resultIds: string[] } }).selection; void _ids; return selection; })(),
      } } : {}),
      ...(selectedAnswer ? { answerContext: true, resolution: { protocol: 'answer-selection/1' } } : {}),
      status: 'answer_prepared',
    });
    await audit.append(requestId, 'response_generated', { result: selectedAnswer ?? execution.result ?? {
      version: 'agent-message/1', text: execution.answer, model: execution.model,
    } });
    await audit.append(requestId, 'succeeded', { delivery: 'not_yet_sent',
      provider: 'server_policy', model: execution.model, toolCalls: execution.toolCalls,
      executionStatus: execution.executionStatus, ...(selectedAnswer ? { answerStatus: selectedAnswer.status } : {}), worksetCount: workset.manifest(worksetOwner).length });
    completed = true;
    // History indexing is optional until the owner-only RPC is deployed.
    const historySaved = await recordHistorySubmission(client, keys, actor, valid.conversation.id, requestId);
    const pendingOptions = taskRoute.pendingSemantic?.pending?.clarification.options;
    const responseBody = { requestId, ...(pendingOptions?.length ? { options: pendingOptions.map(({ id, label, question }) => ({ id, label, question })) } : {}), status: execution.result ? 'ready' : 'assistant',
      message: execution.answer, ...(execution.result ? { result: execution.result } : {}),
      ...(selectedAnswer ? { answerSelection: selectedAnswer } : {}),
      conversation: valid.conversation, historySaved,
      agent: { executionRoute: taskRoute.route, taskType: taskRoute.taskType, model: execution.model, modelCalls: execution.calls, operations: runtime.summary(),
        toolCalls: execution.toolCalls, inputTokens: execution.inputTokens,
        outputTokens: execution.outputTokens, executionStatus: execution.executionStatus,
        phases: execution.phases, workset: workset.manifest(worksetOwner),
        unresolvedFailures: execution.unresolvedFailures } };
    const deliveryHeaders = await prepareDelivery(audit, keys, actor, {
      requestId, kind: execution.result ? 'result' : 'status',
      resultId: execution.result?.resultId ?? null,
      itemCount: execution.result?.table.rows.length ?? 0,
      bodySha256: createHash('sha256').update(JSON.stringify(responseBody)).digest('hex'),
    }, { httpStatus: 200, provider: 'server_policy' });
    const response = await prepareQueryJsonResponse(request, responseBody, deliveryHeaders);
    try {
      await history.contextRecheck?.();
      await recheckLeases();
      const workbookDelivered = generatedResults.some(result => result.parameters.agentWorkbook !== undefined);
      const supplementalDossierDenied = execution.unresolvedFailures.some(failure =>
        failure.tool === 'query_building_dossier' && failure.code === 'field_not_available');
      if (preparedReport || researchAnswer || workbookDelivered || execution.result && (supplementalDossierDenied || siteMetroScreening || metroScreening && typeof metroScreening !== 'string')) {
        const read = await readOwnResult(client, actor, requestId, 'archive', signal);
        await recoverOwnResult(client, actor, keys, requestId, read, signal, workbookDelivered ? { exporting: true } : undefined);
      }
    } catch (error) {
      await audit.append(requestId, 'correction', { reason: 'result_sources_changed_before_response',
        failureCode: agentFailure(error, deadline), delivery: 'not_sent' });
      corrected = true;
      throw error;
    }
    const finalAuthority = await fresh();
    if (finalAuthority.permissionRevision !== authority.permissionRevision
      || finalAuthority.policyVersion !== authority.policyVersion) {
      await audit.append(requestId, 'correction', { reason: 'authorization_changed_before_response',
        failureCode: 'access_denied', delivery: 'not_sent' });
      return json({ status: 'denied', requestId, failureCode: 'access_denied', error: '查询权限已变化，结果未交付。' }, 403);
    }
    if (researchTouched && researchAnswer) {
      await writeCoreAudit(client, { action: 'RESEARCH_AI_GENERATE', module: 'research', target: 'AI 研究报告',
        actorId: actor.actorId, sessionId: actor.sessionId, targetId: execution.result?.resultId, attemptId: requestId,
        operation: 'generate' }, 'success', 200);
    }
    return response;
  } catch (error) {
    const failureCode = request.signal.aborted ? 'cancelled' : agentFailure(error, deadline);
    const denied = failureCode === 'access_denied';
    if (audit && received && !replayed && !checkpointPreserved && !corrected) {
      try {
        await audit.append(requestId, completed ? 'correction' : failureCode === 'cancelled' ? 'cancelled' : denied ? 'denied' : 'failed', {
          phase: completed ? 'result_delivery' : 'agent_execution', requestedMode, failureCode, delivery: 'not_sent',
          ...(effectiveModel ? { operations: effectiveModel } : {}), ...(denied ? { reason: 'authorization_revoked' } : {}),
          ...(failureCode === 'cancelled' ? { status: 'cancelled' } : {}),
          ...(error instanceof ModelProviderError && error.budgetReason ? { budgetRejection: error.budgetReason } : {}),
        });
      } catch { /* Audit persistence unavailable: never deliver a successful result. */ }
    }
    const status = denied ? 'denied' : checkpointPreserved || request.signal.aborted ? 'cancelled' : 'unavailable';
    // A recoverable interruption has the same HTTP contract regardless of its cause.
    return json({ requestId, status,
      failureCode, error: agentFailureMessages[failureCode] + (checkpointPreserved ? ' 已保存的正式结果可恢复。' : '') },
      status === 'cancelled' ? 409 : failureStatuses[failureCode] ?? 503);
  }
}
