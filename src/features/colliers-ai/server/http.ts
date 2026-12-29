import { startAiTrace } from '@/src/lib/intelligence/aiTrace';
import { auditCoreResponse, coreFileFormat, type CoreAuditEvent } from '@/src/lib/audit/coreEvents';
import 'server-only';
import { isDeepStrictEqual } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { convertToModelMessages, createUIMessageStreamResponse, isStepCount, streamText, toUIMessageStream, type UIMessage, type UIMessageChunk } from 'ai';
import { z } from 'zod';
import {
  loadDataAuthority, mayReadBusinessEvidence, verifyEvidence, verifyQueryIdentity, type DataAuthority, type Evidence, type VerifiedQueryIdentity,
} from '@/src/lib/business-core';
import { createRpcAuditPort, type AuditKeys } from '@/src/lib/shared-intelligence/operations/query-audit/auditStore';
import { redactSubmittedCredentials } from '@/src/lib/shared-intelligence/operations/query-audit/auditCrypto';
import { artifactContentDisposition } from '@/src/lib/shared-intelligence/delivery/query-results/artifactFilename';
import { passageReadInputSchema, resolveKnowledgeReference, verifyKnowledgeDocumentAccess } from '@/src/lib/shared-intelligence/knowledge';
import { commercialExcel } from './commercialExcel';
import { renderChartPng } from './chartExport';
import { TOOL_LABELS } from '../tool-labels';
import { briefPdf, clientDeliveryChart } from './briefPdfHtml';
import { readOwnResult } from '@/src/lib/shared-intelligence/operations/query-audit/recovery';
import { MAX_TURNS, UnwrittenTurnConflict, privateConversationStore, type ConversationStore, type ConversationSummary, type Turn } from './conversations';
import { ColliersError, errorDetails } from './errors';
import { getColliersAiV2Status } from './featureFlag';
import { routeComplexity } from './complexityRouter.mjs';
import { englishForTurn, isEnglishRequest, questionText, weekendHvacOnly } from './deliveryLanguage';
import { checkDeliveryConsistency, stripEnglishAnswerComments } from './deliveryConsistency';
import { conversationDisclosureMode } from './disclosurePolicy';
import { needsCurrentResult, refreshReceipt, restoreConversation, validateStoredReceipt } from './history';
import { conversationMemory, structuredWorkingState, workingScope } from './memory';
import { briefImageModelStatus, controlledSdkModel, modelRoleSummary, readModelControl } from './modelControl';
import { buildColliersAiSystemPrompt } from './prompt';
import { suppressPreToolNarration } from './streamFilter';
import { createBusinessTools, expandBusinessResults, type ToolReceipt } from './tools';
import { readMapSelection } from './mapSelection';
import { isKnowledgeTool } from './tools/schemas';
import { buildingIntentQuestions, buildingSelectionSchema } from '@/src/lib/business-core/entities/buildingNavigation';
import { knowledgeDisclosureLedger, restoreKnowledgeCitations } from './tools/knowledge';
import { brochureMatrixToQueryResult, buildBrochureMatrix, canExportBrochureMatrix, resolveBrochureBuildingNames } from './tools/brochureClauses';
import { feedbackReasons, type FeedbackReason } from '../feedback';
import { assertClientEvidence, confirmStackingDelivery } from './deliveryPolicy';
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { buildTurnBundle } from './turnBundle';
import { hasHistoryHeaders, historyReader, isHistoryReader } from './historyReader';
import { InvalidBriefImage, readBriefImage, recognizeBriefImage } from './briefImage';

const privateHeaders = { 'Cache-Control': 'private, no-store', Vary: 'Authorization', 'X-Content-Type-Options': 'nosniff' };
const REQUEST_BODY_TIMEOUT_MS = 15_000;
const GENERATION_DEADLINE_MS = 245_000;
const STREAM_CHUNK_TIMEOUT_MS = 55_000;
const TOOL_EXECUTION_TIMEOUT_MS = 45_000;
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: privateHeaders });
class ReplayedTurn extends ColliersError {
  constructor(readonly retryMessageId?: string) { super('CONFLICT'); }
}
const userMessageSchema = z.object({
  id: z.string().min(1).max(128),
  role: z.literal('user'),
  parts: z.array(z.object({ type: z.literal('text'), text: z.string().min(1).max(8000) })).min(1).max(8),
});
const chatSchema = z.object({
  buildingSelection: buildingSelectionSchema.optional(),
  conversationId: z.uuid().optional(), id: z.uuid().optional(), dataClassification: z.enum(['internal', 'confidential', 'restricted']).default('internal'),
  reasoningMode: z.enum(['auto', 'fast', 'deep']).optional(),
  message: z.unknown().optional(), messages: z.array(z.unknown()).min(1).max(2 * MAX_TURNS + 1).optional(),
}).refine(data => (data.message !== undefined) !== (data.messages !== undefined));
const evidenceIdSchema = z.string().regex(/^ev1-[a-f0-9]{64}$/);
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const evidenceExportSchema = z.strictObject({
  conversationId: z.uuid(),
  evidence: z.object({ evidenceId: evidenceIdSchema, digest: digestSchema }).passthrough(),
  format: z.enum(['xlsx', 'png']).default('xlsx'),
  variant: z.enum(['internal', 'client']).default('client'),
  chartIndex: z.number().int().min(0).max(5).default(0),
});
const turnBundleSchema = z.strictObject({
  conversationId: z.uuid(),
  messageId: z.string().min(1).max(128),
  format: z.literal('zip'),
  variant: z.enum(['internal', 'client']).default('internal'),
});
const pdfSchema = evidenceExportSchema.extend({
  format: z.literal('pdf'), messageId: z.string().min(1).max(128),
  includeNarrative: z.boolean().optional(),
});
const exportSchema = z.union([evidenceExportSchema, turnBundleSchema, pdfSchema]);
const feedbackSchema = z.strictObject({
  conversationId: z.uuid(),
  messageId: z.string().min(1).max(128),
  rating: z.enum(['helpful', 'needs_fix']),
  reasonTag: z.enum(Object.keys(feedbackReasons) as FeedbackReason[]).optional(),
  note: z.string().optional(),
}).refine(({ rating, reasonTag, note }) => rating === 'needs_fix' ? reasonTag !== undefined : reasonTag === undefined && note === undefined);
const account = (d: { client: SupabaseClient; keys?: AuditKeys }, actor: VerifiedQueryIdentity) => privateConversationStore(d.client, actor, d.keys?.encryptionKey, isHistoryReader(d.client));
const context = (client: SupabaseClient, request: Request, actor: VerifiedQueryIdentity) => ({ client, request, actor });

function dependencies() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new ColliersError('SERVICE_UNAVAILABLE');
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => fetch(input, { ...init, cache: 'no-store', signal: AbortSignal.any([
      AbortSignal.timeout(15000), ...(init?.signal ? [init.signal] : []),
    ]) }) } });
  const keyId = process.env.AI_QUERY_AUDIT_KEY_ID;
  const encryption = process.env.AI_QUERY_AUDIT_ENCRYPTION_KEY;
  const digest = process.env.AI_QUERY_AUDIT_DIGEST_KEY;
  const keys = keyId && /^[A-Za-z0-9_-]{1,80}$/.test(keyId) && encryption && /^[a-f0-9]{64}$/i.test(encryption)
    && digest && /^[a-f0-9]{64}$/i.test(digest) && encryption.toLowerCase() !== digest.toLowerCase()
    ? { keyId, encryptionKey: Buffer.from(encryption, 'hex'), digestKey: Buffer.from(digest, 'hex') } : undefined;
  return { client, keys };
}

type RequestContext = {
  request: Request; startedAt: number; client: SupabaseClient; actor: VerifiedQueryIdentity; authority: DataAuthority;
  setFileAudit: (summary: Partial<Pick<CoreAuditEvent, 'action' | 'module' | 'target' | 'format' | 'targetId' | 'targetTable'>>) => void;
  keys?: AuditKeys; feature: ReturnType<typeof getColliersAiV2Status>;
};
export function withAiRequest(handler: (context: RequestContext) => Promise<Response>, options: { historyGet?: boolean; always?: boolean; rejectImpersonation?: boolean; auditFile?: 'artifact' | 'original' | 'research' } = {}) {
  return async (request: Request) => {
    const startedAt = performance.now();
    let fileAudit: { client: SupabaseClient; event: CoreAuditEvent } | undefined;
    // JSON/status requests are ordinary reads. Only actual artifacts require a delivery receipt.
    const finish = (response: Response) => fileAudit ? auditCoreResponse(fileAudit.client, {
      ...fileAudit.event,
      ...(response.ok && response.status === 202 && !coreFileFormat(response) && { action: 'AI_ARTIFACT_JOB' }),
      format: fileAudit.event.format ?? coreFileFormat(response),
    }, response) : response;
    try {
      if (!request.headers.has('authorization')) throw new ColliersError('UNAUTHENTICATED');
      const simulated = hasHistoryHeaders(request);
      if (simulated && (!options.historyGet || request.method !== 'GET' || options.auditFile || options.rejectImpersonation)) {
        throw new ColliersError('FORBIDDEN');
      }
      const { client: service, keys } = dependencies();
      const { actor, client } = simulated
        ? await historyReader(request, service, 'ai') : { client: service, actor: await verifyQueryIdentity(request, service) };
      if (options.auditFile) {
        const original = options.auditFile === 'original';
        const research = options.auditFile === 'research';
        fileAudit = { client, event: {
          action: research ? 'RESEARCH_REPORT_EXPORT' : 'AI_ARTIFACT_DOWNLOAD', module: research ? 'research' : 'ai',
          actorId: actor.actorId, sessionId: actor.sessionId, operation: original ? 'original' : 'export',
          target: research ? '研究报告底稿' : original ? '知识库文档原件' : 'AI 产物文件',
        } };
      }
      const authority = await loadDataAuthority(client, actor, request.signal);
      if (!authority.permissions || !authority.grants.includes('query:catalog')) throw new ColliersError('FORBIDDEN');
      const feature = getColliersAiV2Status(authority.permissions);
      if (!options.always && !feature.enabled) throw new ColliersError('FEATURE_DISABLED');
      const response = await handler({ request, startedAt, client, keys, actor, authority, feature,
        setFileAudit: summary => { if (fileAudit) Object.assign(fileAudit.event, summary); },
      });
      if (simulated) response.headers.set('Vary', 'Authorization, X-Colliers-Impersonate-User, X-Colliers-Impersonate-Session');
      return finish(response);
    } catch (error) {
      const failure = errorDetails(error);
      const retryMessageId = error instanceof ReplayedTurn ? error.retryMessageId : undefined;
      return finish(json({ error: { ...failure.error, ...(retryMessageId ? { retryNewAttempt: true, retryMessageId } : {}) } }, failure.status));
    }
  };
}

async function body(request: Request, sizeError: 'LIMIT_REACHED' | 'INVALID_INPUT' = 'LIMIT_REACHED') {
  const reader = request.body?.getReader();
  if (!reader) throw new ColliersError('INVALID_INPUT');
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    return await withRequestTimeout(REQUEST_BODY_TIMEOUT_MS, request.signal, async signal => {
      for (;;) {
        const next = await reader.read();
        signal.throwIfAborted();
        if (next.done) break;
        if ((size += next.value.byteLength) > 1024 * 1024) throw new ColliersError(sizeError);
        chunks.push(next.value);
      }
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    });
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export const status = withAiRequest(async ({ client, request, actor, feature }) => {
  const control = await readModelControl(client, actor, request.signal);
  const briefImageStatus = briefImageModelStatus(control, actor.actorId);
  return json({ ...feature, model: modelRoleSummary(control, actor.actorId),
    briefImageAvailable: briefImageStatus === 'ready', briefImageStatus });
}, { always: true });

export const listConversations = withAiRequest(async data => {
  const { authority, actor, client, request } = data;
  const items = await account(data, actor).list();
  await mayReadBusinessEvidence(context(client, request, actor), authority.permissionRevision);
  return json({ conversations: items.map(conversationRef) });
}, { historyGet: true });

const conversationRef = ({ id, createdAt, title }: ConversationSummary) => ({ id, createdAt, title });

export const createConversation = withAiRequest(async data => json({
  conversation: conversationRef(await account(data, data.actor).create(data.authority.permissionRevision)),
}, 201));

export const readConversation = (id: string) => withAiRequest(async data => {
  const { actor, client, request, authority } = data;
  const record = await account(data, actor).read(z.uuid().parse(id));
  const restored = await restoreConversation(context(client, request, actor), authority, record);
  // The ordinary reconciliation path may complete an unfinished job.
  // A simulation never polls, repairs or synthesizes a terminal receipt.
  const confirmed = isHistoryReader(client) ? [] : await Promise.all(record.turns.map(async turn =>
    await confirmStoredTurn(data, record.conversation.id, turn) ? turn.user.id : null));
  await mayReadBusinessEvidence(context(client, request, actor), authority.permissionRevision);
  return json({ conversation: conversationRef(record.conversation), ...restored, confirmedMessageIds: confirmed.filter(id => id !== null) });
}, { historyGet: true });

export const deleteConversation = (id: string) => withAiRequest(async data => {
  await account(data, data.actor).remove(z.uuid().parse(id));
  return new Response(null, { status: 204, headers: privateHeaders });
});

const renameSchema = z.strictObject({ title: z.string() });

export const renameConversation = (id: string) => withAiRequest(async data => {
  const { title } = renameSchema.parse(await body(data.request, 'INVALID_INPUT'));
  const conversation = await account(data, data.actor).rename(id, title);
  return json({ conversation: conversationRef(conversation) });
});

export const submitFeedback = withAiRequest(async data => {
  const { request, actor, client } = data;
  if (actor.actorId !== actor.effectiveUserId) throw new ColliersError('FORBIDDEN');
  const { conversationId, messageId, rating, reasonTag, note } = feedbackSchema.parse(await body(request, 'INVALID_INPUT'));
  const { turns } = await account(data, actor).read(conversationId);
  const turn = turns.find(({ assistant }) => assistant.role === 'assistant' && assistant.id === messageId);
  if (!turn) throw new ColliersError('NOT_FOUND');
  if (!await confirmStoredTurn(data, conversationId, turn)) throw new ColliersError('TURN_CONFIRMATION_PENDING');
  const safeNote = note === undefined ? null
    : Array.from(redactSubmittedCredentials(note.replaceAll('\0', '').normalize('NFKC').trim()).text).slice(0, 280).join('') || null;
  const snapshot = (message: UIMessage) => redactSubmittedCredentials(message.parts
    .flatMap(part => part.type === 'text' ? [part.text] : []).join('\n').replaceAll('\0', '').trim()).text;
  const { data: saved, error } = await client.rpc('save_ai_turn_feedback', {
    p_trace_id: turnRequestId(actor.actorId, conversationId, turn.user.id),
    p_question: rating === 'needs_fix' ? snapshot(turn.user) : null,
    p_answer_summary: rating === 'needs_fix' ? Array.from(snapshot(turn.assistant)).slice(0, 600).join('') : null,
    p_actor: actor.actorId, p_conversation: conversationId, p_message: messageId,
    p_rating: rating, p_reason: reasonTag ?? null, p_note: safeNote,
  }).abortSignal(request.signal);
  if (error) throw new ColliersError('SERVICE_UNAVAILABLE');
  if (saved !== true) throw new ColliersError('CONFLICT');
  return json({ status: 'saved' });
});

async function auditRequest(data: RequestContext, requestId: string, text: string, operation: string, replayReplacement?: () => Promise<string | undefined>, metadata?: Record<string, unknown>) {
  if (!data.keys) throw new ColliersError('SERVICE_UNAVAILABLE');
  const audit = createRpcAuditPort(data.client, data.actor, data.keys);
  const receipt = await audit.receive({ requestId, submittedText: text, plan: { protocol: 'colliers-ai-v2/1', operation },
    authority: data.authority, metadata }).catch((error: unknown) => {
    if (error instanceof Error && error.message === 'AUDIT_IDEMPOTENCY_CONFLICT') throw new ColliersError('CONFLICT');
    throw error;
  });
  if (receipt.replayed) throw new ReplayedTurn(await replayReplacement?.());
  await audit.append(requestId, 'running', { executionRoute: 'bounded_agent', protocol: 'colliers-ai-v2/1', permissionRevision: data.authority.permissionRevision });
  return audit;
}

export const briefImage = withAiRequest(async data => {
  const { actor, client, request, authority } = data;
  if (actor.actorId !== actor.effectiveUserId) throw new ColliersError('FORBIDDEN');
  const input = await readBriefImage(request, REQUEST_BODY_TIMEOUT_MS)
    .then(image => ({ image }), (error: unknown) => ({ error }));
  const requestId = 'image' in input ? stableRequestId(['colliers-ai-v2-brief-image/1', actor.actorId,
    input.image.clientRequestId, createHash('sha256').update(input.image.bytes).digest('hex')]) : randomUUID();
  const metadata = 'image' in input ? { mimeType: input.image.mimeType, byteLength: input.image.byteLength } : undefined;
  const audit = await auditRequest(data, requestId, '', 'brief_image', undefined, metadata).catch((error: unknown) => {
    if (error instanceof ColliersError && error.code === 'CONFLICT') return null;
    throw error;
  });
  if (!audit) return json({ error: { code: 'CONFLICT',
    message: '这次截图识别已受理，重复确认不会再次计费。如需重新识别，请取消后重新选图。' } }, 409);
  try {
    if ('error' in input) throw input.error;
    const checkAuthority = (signal: AbortSignal) => mayReadBusinessEvidence(
      context(client, new Request(request.url, { signal }), actor), authority.permissionRevision);
    const control = await readModelControl(client, actor, request.signal);
    if (briefImageModelStatus(control, actor.actorId) === 'not-configured') throw new ColliersError('VISION_NOT_CONFIGURED');
    const runtime = controlledSdkModel({ client, identity: actor, requestId, classification: 'internal',
      control, signal: request.signal, checkAuthority, visionOnly: true });
    const result = await recognizeBriefImage(input.image, runtime, request.signal);
    await checkAuthority(request.signal);
    await audit.append(requestId, 'succeeded', { status: 'completed' });
    return json(result);
  } catch (error) {
    const { error: failure, status } = errorDetails(error);
    await audit.append(requestId, failure.code === 'ABORTED' ? 'cancelled' : 'failed', { failureCode: failure.code }).catch(() => undefined);
    if (error instanceof InvalidBriefImage) return json({ error: { ...failure, message: error.hint } }, status);
    throw error;
  }
}, { rejectImpersonation: true });

async function retryableReplay(data: RequestContext, store: ConversationStore, conversationId: string, requestId: string, messageId: string) {
  const { client, actor, request, authority } = data;
  // The owned status RPC verifies the audit chain and current login, and its terminal states cannot reopen.
  const status = await readOwnResult(client, actor, requestId, 'status', request.signal).catch(() => null);
  if (status?.permission_revision !== authority.permissionRevision || !['cancelled', 'failed'].includes(status.state)) return;
  const latest = await store.read(conversationId, status.state === 'failed' ? requestId : undefined);
  await mayReadBusinessEvidence(context(client, request, actor), authority.permissionRevision);
  // Cancellation precedes any write. A failed storage call can be ambiguous even if a read is still empty.
  if (latest.turns.some(turn => turn.user.id === messageId)
    || status.state === 'failed' && !latest.unwrittenFailure) return;
  // Multiple tabs or a lost response must converge on one replacement, whose audit receive remains exclusive.
  return createHash('sha256').update(JSON.stringify(['colliers-ai-v2-turn-retry/1', requestId])).digest('hex');
}

function turnRequestId(actorId: string, conversationId: string, messageId: string) {
  return stableRequestId(['colliers-ai-v2-turn/1', actorId, conversationId, messageId]);
}

function stableRequestId(parts: readonly string[]) {
  const bytes = createHash('sha256').update(JSON.stringify(parts)).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 128;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

const completedTurn = (evidenceCount: number) => ({ status: 'completed', evidenceCount });

async function confirmStoredTurn({ client, actor, authority, request, keys }: RequestContext, conversationId: string, turn: Turn) {
  const id = turnRequestId(actor.actorId, conversationId, turn.user.id);
  const readStatus = () => readOwnResult(client, actor, id, 'status', request.signal).catch(() => null);
  const status = await readStatus();
  if (status?.state === 'succeeded') return true;
  if (status?.state !== 'running' || status.permission_revision !== authority.permissionRevision || !keys) return false;
  try {
    await createRpcAuditPort(client, actor, keys).append(id, 'succeeded', completedTurn(turn.evidence.length));
    return true;
  } catch {
    // Another reader or the original stream may have completed this transition.
    const latest = await readStatus();
    return latest?.state === 'succeeded';
  }
}

export const mapSelection = withAiRequest(async ({ client, actor, authority, request }) => {
  const selection = buildingSelectionSchema.parse(await body(request));
  return json({ buildings: await readMapSelection(context(client, request, actor), authority, selection) });
});

export const chat = withAiRequest(async data => {
  const { client, actor, authority, request } = data;
  const payload = chatSchema.parse(await body(request));
  const submitted = userMessageSchema.parse(payload.message ?? payload.messages?.at(-1));
  const selection = payload.buildingSelection;
  if (selection) await readMapSelection(context(client, request, actor), authority, selection);
  const mapAction = selection && submitted.parts.map(part => part.text).join('\n') === buildingIntentQuestions[selection.intent];
  if (submitted.parts.reduce((length, part) => length + part.text.length, 0) > 8000) throw new ColliersError('LIMIT_REACHED');
  const redactedParts = submitted.parts.map(part => ({ ...part, text: redactSubmittedCredentials(part.text).text }));
  const current: UIMessage = { ...submitted, parts: redactedParts };
  const store = account(data, actor);
  const inputId = payload.conversationId ?? payload.id;
  const control = await readModelControl(client, actor, request.signal);
  const history = inputId ? await store.read(inputId) : { conversation: await store.create(authority.permissionRevision), turns: [] };
  if (history.turns.some(turn => turn.user.id === current.id)) throw new ColliersError('CONFLICT');
  if (history.turns.length >= MAX_TURNS) throw new ColliersError('LIMIT_REACHED');
  const businessContext = context(client, request, actor);
  const requestId = turnRequestId(actor.actorId, history.conversation.id, current.id);
  const checkAuthority = (signal: AbortSignal) => mayReadBusinessEvidence(
    context(client, new Request(request.url, { signal }), actor), authority.permissionRevision);
  const disclosureMode = conversationDisclosureMode();
  const disclosed = knowledgeDisclosureLedger();
  const queryText = redactedParts.map(part => part.text).join('\n');
  const english = isEnglishRequest(queryText, history.turns.map(turn => questionText(turn.user)));
  const complexity = routeComplexity(queryText, { hasPriorScope: history.turns.length > 0, selectedBuildings: selection?.ids.length });
  const runtime = controlledSdkModel({ client, identity: actor, requestId, classification: payload.dataClassification,
    control, signal: request.signal, checkAuthority, complexity,
    checkKnowledgeDisclosure: (signal, destination) => disclosed.check(context(client, new Request(request.url, { signal }), actor), destination),
  });
  const memory = await restoreConversation(businessContext, authority, history);
  const isolatePriorScope = disclosureMode === 'strict' && history.turns.at(-1)?.evidence.some(receipt => isKnowledgeTool(receipt.name));
  const scopeCurrent = history.conversation.permissionRevision === authority.permissionRevision || history.turns.slice(-4).some(turn =>
    isDeepStrictEqual(turn.businessState, memory.businessState) && turn.evidence.some(receipt => receipt.name === turn.businessState?.tool
      && receipt.evidence.length > 0 && receipt.evidence.every(item => item.accessPolicy.permissionRevision === authority.permissionRevision)));
  // Inherited filters are query inputs. The tool checks them against live grants before reading data.
  const priorState = isolatePriorScope ? undefined : memory.businessState;
  let state = priorState;
  const workingState = structuredWorkingState(history.turns, scopeCurrent ? priorState : undefined, disclosureMode, authority.permissionRevision, english);
  const text = submitted.parts.map(part => part.text).join('\n');
  const conversationId = history.conversation.id;
  const audit = await auditRequest(data, requestId, text, 'chat', () => retryableReplay(data, store, conversationId, requestId, current.id),
    { buildingSelection: selection ?? null, dataClassification: payload.dataClassification });
  const trace = startAiTrace(data, 'qa', requestId);
  trace.model(runtime, complexity.mode);
  const evidence: ToolReceipt[] = [];
  const sourceNames = new Set<string>();
  let permissionDenied = false;
  let conflicting = false;
  let streamFailure = false;
  let generationTimedOut = false;
  let writeStarted = false;
  let confirmed = false;
  let savedTitle: string | undefined;
  async function recordFailure(detail: Record<string, unknown>) {
    if (!writeStarted) await store.markUnwrittenFailure(conversationId, requestId).catch(() => undefined);
    await audit.append(requestId, 'failed', detail);
  }
  const disabledTools = new Set(control.config?.disabledTools ?? []);
  const tools = createBusinessTools({ english, mapSelection: selection, mapAction, onKnowledgeDisclosed: disclosed.remember, context: businessContext, authority, destination: runtime.destination, classification: payload.dataClassification, previous: state, maxCalls: runtime.maxTools, disclosureMode, disabledTools,
    onModelEvidence(disclosedResult) {
      disclosedResult.sources?.forEach(source => sourceNames.add(source));
      permissionDenied ||= !!disclosedResult.permissionDenied;
      conflicting ||= !!disclosedResult.conflicting;
    },
    async beforeResult(receipt) {
      await audit.append(requestId, 'tool_finished', { tool: receipt.name, evidence: receipt.evidence.map(item => item.evidenceId) });
    },
    onResult(receipt, next) {
      evidence.push(receipt);
      state = next;
    },
  });
  try {
    const messages = await convertToModelMessages([...conversationMemory(memory.messages), current], { tools });
    const system = buildColliersAiSystemPrompt(queryText, english) + (selection
      ? '\n范围已绑定到地图选区。楼宇 ID 由服务端填写，同主题追问用 inherit: true 继承筛选条件。'
      : workingState ? '\n近期工作状态（历史数据，引用和数值应重新查证）\n' + JSON.stringify(workingState) : '');
    // Leave ample room inside maxDuration=300 for onEnd persistence and audit.
    const totalMs = Math.floor(GENERATION_DEADLINE_MS - (performance.now() - data.startedAt));
    if (totalMs <= 0) throw new ColliersError('TIMEOUT');
    // Modern streaming liveness timeouts: detect silent/hung upstreams via firstChunkMs + chunkMs
    // without assassinating an actively streaming long consulting memo mid-sentence via stepMs.
    const timeoutConfig = runtime.timeout < 30_000
      ? { totalMs, stepMs: runtime.timeout }
      : {
          totalMs,
          firstChunkMs: runtime.timeout,
          chunkMs: Math.min(runtime.timeout, STREAM_CHUNK_TIMEOUT_MS),
          toolMs: Math.min(runtime.timeout, TOOL_EXECUTION_TIMEOUT_MS),
        };
    const response = streamText({
      model: runtime.model, providerOptions: runtime.providerOptions, tools, messages, system,
      maxRetries: 0, maxOutputTokens: runtime.maxOutputTokens, stopWhen: isStepCount(runtime.maxSteps), toolCallConcurrency: 4,
      abortSignal: request.signal, timeout: timeoutConfig,
      prepareStep: ({ stepNumber, steps }) => {
        if (mapAction) return stepNumber === 0 && !disabledTools.has('query_map_selection') && !disabledTools.has('find_buildings_and_vacancies')
          ? { activeTools: ['find_buildings_and_vacancies'], toolChoice: { type: 'tool', toolName: 'find_buildings_and_vacancies' } }
          : { activeTools: [], toolChoice: 'none' };
        const currentScope = !selection && state !== priorState ? workingScope(state) : undefined;
        const invalidInput = steps.at(-1)?.toolCalls.some(call => call.invalid);
        const scopedTools = Object.keys(tools) as (keyof typeof tools)[];
        const elapsedMs = performance.now() - data.startedAt;
        const isFinalAllowedStep = runtime.maxSteps >= 2 && stepNumber >= runtime.maxSteps - 1 && elapsedMs > 5_000;
        const mustFinalizeNow = steps.length > 0 && (isFinalAllowedStep || elapsedMs > 150_000);
        const activeTools = mustFinalizeNow ? [] : scopedTools?.filter(name => !disabledTools.has(name));
        const deepOptions = runtime.providerOptions?.deepseek;
        // Disable heavy reasoning on Step 0 (pure tool routing) and late wrap-up (>125s) so DeepSeek
        // dispatches tools in ~2s and streams the final consulting memo without burning budget on extra thinking.
        const stepProviderOptions = deepOptions?.reasoningEffort === 'high' && (stepNumber === 0 || elapsedMs > 125_000)
          ? { ...runtime.providerOptions, deepseek: { ...deepOptions, reasoningEffort: 'none' } }
          : undefined;
        return {
          ...(activeTools && { activeTools }),
          ...(mustFinalizeNow && { toolChoice: 'none' as const }),
          ...(stepProviderOptions && { providerOptions: stepProviderOptions }),
          system: system
            + (currentScope ? '\n本轮最新生效的查询条件（数据）\n' + JSON.stringify(currentScope) : '')
            + (invalidInput ? '\n上一步调用未通过参数校验，请根据工具定义修正后重试。权限拒绝或已查明的资料缺项直接说明。' : '')
            + (stepNumber >= 4 || mustFinalizeNow ? '\n本轮已拿到足够数据，请直接基于已有事实收口成稿，不要继续额外查库。' : ''),
        };
      },
      onStepEnd: async ({ usage, finishReason }) => {
        await runtime.settle(finishReason !== 'error' && usage.inputTokens !== undefined && usage.outputTokens !== undefined
          ? { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens } : undefined);
      },
      onAbort: ({ reason }) => {
        generationTimedOut = !request.signal.aborted && errorDetails(reason).error.code === 'TIMEOUT';
      },
      onError: () => { streamFailure = true; },
    });
    const results = expandBusinessResults(suppressPreToolNarration(response.stream));
    const stream = toUIMessageStream({
      stream: english ? stripEnglishAnswerComments(results) : results, tools, originalMessages: [current], generateMessageId: randomUUID, sendReasoning: false,
      messageMetadata: ({ part }) => part.type === 'start' ? { conversationId: history.conversation.id } : undefined,
      // toUIMessageStream also calls onError to redact recoverable tool-input-error / tool-output-error chunks.
      // Fatal stream errors are already flagged via streamText's onError and outcome.status === 'failed'.
      onError: turnErrorText,
      async onEnd({ responseMessage, isAborted, isCancelled, finishReason, outcome }) {
        let traceStatus: 'ok' | 'partial' | 'failed' = 'failed';
        try {
          if (generationTimedOut) {
            try {
              await recordFailure({ failureCode: 'TIMEOUT' });
            } finally {
              await runtime.settle();
            }
            return;
          }
          let deliveryIssues: string[] = [];
          try {
            const incomplete = isAborted || isCancelled || request.signal.aborted || streamFailure || outcome.status === 'failed' || !finishReason || finishReason === 'error' || finishReason === 'interrupted';
            if (incomplete) {
              await runtime.settle();
              if (isAborted || isCancelled || request.signal.aborted) await audit.append(requestId, 'cancelled', { status: 'incomplete' });
              else await recordFailure({ status: 'incomplete' });
              return;
            }
            await Promise.all([runtime.settle(), checkAuthority(request.signal)]);
            deliveryIssues = checkDeliveryConsistency(responseMessage.parts.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n'),
              { sources: [...sourceNames], permissionDenied, conflicting });
            savedTitle = await store.append(history.conversation.id, history.turns.length, {
              user: current, assistant: responseMessage, evidence, businessState: state,
            }, () => { writeStarted = true; });
          } catch (error) {
            if (error instanceof UnwrittenTurnConflict) writeStarted = false;
            // An interrupted upload may already be durable. Only an owned read can resolve it.
            if (!writeStarted) await recordFailure({ failureCode: errorDetails(error).error.code }).catch(() => undefined);
            throw error;
          }
          try {
            await audit.append(requestId, 'succeeded', { ...completedTurn(evidence.length), ...(deliveryIssues.length && { deliveryIssues }) });
            confirmed = true;
            traceStatus = deliveryIssues.length ? 'partial' : 'ok';
          } catch {
            throw new ColliersError('TURN_CONFIRMATION_PENDING');
          }
        } finally {
          trace.finish(traceStatus);
        }
      },
    });
    return createUIMessageStreamResponse({
      keepAliveMs: 10_000,
      stream: withTurnReceipt(stream, () => confirmed ? {
        type: 'data-turn-persisted', transient: true, data: {
          conversationId: history.conversation.id, messageId: current.id,
          title: savedTitle,
        },
      } : generationTimedOut ? { type: 'error', errorText: turnErrorText(new ColliersError('TIMEOUT')) } : undefined),
      headers: { ...privateHeaders, 'Cache-Control': 'private, no-cache, no-store, no-transform',
        'X-Accel-Buffering': 'no', 'X-Colliers-Conversation-Id': history.conversation.id },
    });
  } catch (error) {
    trace.finish('failed');
    await recordFailure({ failureCode: errorDetails(error).error.code }).catch(() => undefined);
    throw error;
  }
});

const documentRequest = passageReadInputSchema.pick({ documentId: true, expectedSourceSha256: true, chunkId: true })
  .partial({ chunkId: true });

export const knowledgeDocument = withAiRequest(async data => {
  const { request, client, actor, authority } = data;
  const input = documentRequest.parse(await body(request));
  data.setFileAudit({ targetId: input.documentId, targetTable: 'building_sales_materials' });
  const requestId = randomUUID();
  const metadata = { documentId: input.documentId, sourceSha256: input.expectedSourceSha256, chunkId: input.chunkId ?? null };
  const audit = await auditRequest(data, requestId, '', 'knowledge_document', undefined, metadata);
  try {
    const knowledge = { client, identity: actor, signal: request.signal };
    const unavailable = async (): Promise<never> => {
      await mayReadBusinessEvidence(context(client, request, actor), authority.permissionRevision);
      throw new ColliersError('DOCUMENT_UNAVAILABLE');
    };
    const resolved = await resolveKnowledgeReference(knowledge, input);
    if (!resolved.allowed) return await unavailable();
    const verify = () => verifyKnowledgeDocumentAccess(knowledge, resolved.reference);
    const access = await verify();
    if (!access.allowed) return await unavailable();
    const { bucket, storagePath, fileSize, mimeType, originalName } = access.original;
    const { data, error } = await client.storage.from(bucket).download(storagePath, {}, { signal: request.signal, cache: 'no-store' });
    if (error) {
      if ([error.status, error.statusCode].some(code => ['400', '403', '404', 'NoSuchKey', 'not_found'].includes(String(code)))) {
        return await unavailable();
      }
      throw new ColliersError('SERVICE_UNAVAILABLE');
    }
    if (!data || data.size !== fileSize) return await unavailable();
    const digest = createHash('sha256');
    await data.stream().pipeTo(new WritableStream({ write(chunk) { digest.update(chunk); } }), { signal: request.signal });
    if (digest.digest('hex') !== input.expectedSourceSha256 || !(await verify()).allowed) return await unavailable();
    const extension = storagePath.split('.').at(-1);
    const stem = originalName.split(/[\\/]/).at(-1)?.replace(/\.[^.]*$/, '').normalize('NFKC')
      .replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^[.-]+/, '') || 'original';
    const filename = Array.from(stem).slice(0, 50).join('') + '.' + extension;
    await mayReadBusinessEvidence(context(client, request, actor), authority.permissionRevision);
    await audit.append(requestId, 'succeeded', { ...metadata, chunkId: resolved.reference.chunkId });
    return new Response(data.stream(), { headers: { ...privateHeaders, 'X-Colliers-Request-Id': requestId, 'Content-Type': mimeType, 'Content-Length': String(fileSize),
      'Content-Disposition': artifactContentDisposition(filename) } });
  } catch (error) {
    await audit.append(requestId, 'failed', { ...metadata, failureCode: errorDetails(error).error.code });
    throw error;
  }
}, { auditFile: 'original' });

function exportFilename(toolName: string, variant: 'internal' | 'client' = 'internal', format: 'xlsx' | 'png' = 'xlsx') {
  const slug = toolName.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '') || 'result';
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  if (format === 'png') return `colliers-ai-${slug}-chart-${date}.png`;
  const suffix = variant === 'client' ? '-client' : '';
  return `colliers-ai-${slug}${suffix}-${date}.xlsx`;
}

async function exportEvidenceFile(data: RequestContext) {
  const { request, client, actor, authority } = data;
  const input = exportSchema.parse(await body(request));
  data.setFileAudit({ format: input.format });
  if (input.format === 'zip') return exportTurnBundle(data, input);
  const { conversationId, evidence, format, variant, chartIndex } = input;
  if (!authority.grants.includes('export:internal')) throw new ColliersError('FORBIDDEN');
  const { turns } = await account(data, actor).read(conversationId);
  const index = turns.findLastIndex(turn => (input.format !== 'pdf' || turn.assistant.id === input.messageId)
    && turn.evidence.some(item => item.evidence[0]?.evidenceId === evidence.evidenceId));
  const turn = turns[index];
  const receipt = turn?.evidence.find(item => item.evidence[0]?.evidenceId === evidence.evidenceId);
  const stored = receipt?.evidence[0];
  if (!receipt || !stored || !verifyEvidence(stored, evidence.digest) || !isTrustedEvidencePayload(evidence, stored)) {
    throw new ColliersError('INVALID_EVIDENCE');
  }
  const english = englishForTurn(turns, index);
  const weekendOnly = weekendHvacOnly(questionText(turn.user));
  const isBrochureMatrix = receipt.name === 'compare_brochure_clauses';
  if (format === 'png' && isBrochureMatrix) {
    throw new ColliersError('INVALID_EVIDENCE');
  }
  if (!isBrochureMatrix && !receipt.result) {
    throw new ColliersError('INVALID_EVIDENCE');
  }
  const clientEdition = variant === 'client';
  if (clientEdition) assertClientEvidence(receipt.name, receipt.evidence, receipt.result);
  const businessContext = context(client, request, actor);
  await confirmStackingDelivery(businessContext, receipt.name, receipt.result, authority.permissionRevision);
  if (isBrochureMatrix) {
    validateStoredReceipt(businessContext, receipt, false);
    if (receipt.evidence.filter(item => item.sourceType !== 'compare_brochure_clauses').length === 0) {
      throw new ColliersError('INVALID_EVIDENCE');
    }
  } else {
    validateStoredReceipt(businessContext, receipt, true);
  }
  const requestId = randomUUID();
  const audit = await auditRequest(data, requestId, '', 'export');
  try {
    const finalAuthority = async () => {
      const current = await mayReadBusinessEvidence(businessContext, authority.permissionRevision);
      if (!current.grants.includes('export:internal')) throw new ColliersError('FORBIDDEN');
      await confirmStackingDelivery(businessContext, receipt.name, receipt.result, authority.permissionRevision);
      await account(data, actor).read(conversationId);
    };
    const fresh = !isBrochureMatrix && (clientEdition || format !== 'xlsx' || needsCurrentResult(receipt.name))
      ? await refreshReceipt(businessContext, receipt, true) : undefined;
    if (clientEdition && fresh) assertClientEvidence(receipt.name, fresh.evidence, fresh.result);
    if (fresh) await confirmStackingDelivery(businessContext, receipt.name, fresh.result, authority.permissionRevision);
    if (format === 'png') {
      const available = fresh?.charts?.length ? fresh.charts : fresh?.chart ? [fresh.chart] : [];
      const chart = available[chartIndex];
      if (!chart || !fresh?.result) throw new ColliersError('INVALID_EVIDENCE');
      const targetChart = clientEdition ? clientDeliveryChart(fresh.result, chart, english) : chart;
      if (!targetChart) throw new ColliersError('FORBIDDEN');
      const { bytes } = await renderChartPng(targetChart, { english });
      await finalAuthority();
      await audit.append(requestId, 'succeeded', { evidenceId: stored.evidenceId, format: 'png', chartIndex });
      return new Response(Buffer.from(bytes), { headers: { ...privateHeaders,
        'Content-Type': 'image/png',
        'Content-Disposition': artifactContentDisposition(exportFilename(receipt.name, 'internal', 'png')) } });
    }
    let finalKnowledgeCheck: (() => Promise<void>) | undefined;
    let result = isBrochureMatrix ? undefined : fresh?.result ?? receipt.result;
    if (isBrochureMatrix) {
      const readLatest = () => restoreKnowledgeCitations(businessContext, receipt.evidence, receipt.knowledgeRevision,
        { historical: true });
      const read = await readLatest();
      const authorizeKnowledge = (latest: typeof read) => {
        if (latest.unavailable > 0) throw new ColliersError('CONFLICT');
        if (latest.liveEvidence.some(item => item.accessPolicy.classification === 'restricted')) throw new ColliersError('FORBIDDEN');
        if (clientEdition) assertClientEvidence(receipt.name, [...receipt.evidence, ...latest.liveEvidence]);
      };
      authorizeKnowledge(read);
      finalKnowledgeCheck = async () => {
        const latest = await readLatest();
        authorizeKnowledge(latest);
        if (!isDeepStrictEqual(latest.liveEvidence.map(item => item.digest), read.liveEvidence.map(item => item.digest))) {
          throw new ColliersError('CONFLICT');
        }
      };
      if (!canExportBrochureMatrix(read.liveEvidence, read.citations, true, read.unavailable)) {
        throw new ColliersError('INVALID_EVIDENCE');
      }
      const buildingNames = await resolveBrochureBuildingNames(businessContext, receipt.input, read.citations);
      result = brochureMatrixToQueryResult(
        receipt.input, buildBrochureMatrix(receipt.input, read.citations, buildingNames), read.citations, read.liveEvidence,
      );
    }
    if (!result) throw new ColliersError('INVALID_EVIDENCE');
    if (input.format === 'pdf') {
      // Direct client API exports derive exclusively from the refreshed result unless the UI
      // explicitly requests an illustrated advisory brief (still sanitized via publicNarrative).
      const includeNarrative = input.includeNarrative === true && !isBrochureMatrix;
      const assistantProse = turn.assistant.parts.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n');
      const prose = (!clientEdition || includeNarrative) && !isBrochureMatrix ? assistantProse : '';
      const primaryCharts = fresh?.charts?.length ? fresh.charts : fresh?.chart ? [fresh.chart] : [];
      const chart = primaryCharts[0];
      const extraCharts: NonNullable<typeof chart>[] = [];
      for (const extra of primaryCharts.slice(1)) {
        if (extraCharts.length >= 1) break;
        const approved = clientEdition ? clientDeliveryChart(result, extra, english) : extra;
        if (approved) extraCharts.push(approved);
      }
      if (extraCharts.length < 1 && !isBrochureMatrix) {
        const siblingReceipts = turn.evidence.filter(item =>
          item !== receipt
          && item.result
          && item.name === receipt.name
          && item.evidence[0]?.evidenceId !== stored.evidenceId);
        for (const sibling of siblingReceipts.slice(0, 2)) {
          if (extraCharts.length >= 1) break;
          try {
            if (clientEdition) assertClientEvidence(sibling.name, sibling.evidence, sibling.result);
            const refreshedSibling = await refreshReceipt(businessContext, sibling, true);
            const sibChart = refreshedSibling?.chart ?? refreshedSibling?.charts?.[0];
            if (sibChart && refreshedSibling?.result) {
              const approved = clientEdition ? clientDeliveryChart(refreshedSibling.result, sibChart, english) : sibChart;
              if (approved && approved.title !== chart?.title) extraCharts.push(approved);
            }
          } catch {
            // Sibling chart is optional enrichment; never block primary PDF export.
          }
        }
      }
      const publicEvidence = Boolean(fresh?.evidence.length && [...receipt.evidence, ...fresh.evidence].every(item =>
        item.accessPolicy.classification === 'public' && item.accessPolicy.exportAllowedAtRead
        && item.accessPolicy.externalModel !== 'prohibited'));
      const rawScope = result.parameters.scope && typeof result.parameters.scope === 'object'
        ? result.parameters.scope as Record<string, unknown> : undefined;
      const scopeSubmarkets = Array.isArray(rawScope?.submarkets)
        ? rawScope.submarkets.filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
        : [];
      const scopePrefix = !english && scopeSubmarkets.length > 0 && scopeSubmarkets.length <= 2
        ? scopeSubmarkets.join(' / ') + ' ' : '';
      const briefTitles: Readonly<Record<string, string>> = {
        search_buildings: `${scopePrefix}写字楼选址筛选简报`,
        compare_buildings: `${scopePrefix}多楼横向对比简报`,
        rank_buildings: `${scopePrefix}楼宇指标排名简报`,
        calculate_lease_economics: '全租期租赁成本测算简报',
        query_market_metrics: `${scopePrefix}办公楼季度行情简报`,
        query_market_trend: `${scopePrefix}办公楼市场走势简报`,
        compare_brochure_clauses: '楼书核心条款对比简报',
      };
      const firstNarrativeHeading = includeNarrative
        ? assistantProse.split('\n').map(l => l.trim()).find(Boolean)
            ?.match(/^(?:#{1,3}\s+(.+)|\*\*([^*\n]{6,52})\*\*)$/)
        : undefined;
      const extractedTitle = (firstNarrativeHeading?.[1] ?? firstNarrativeHeading?.[2])
        ?.replace(/\*\*/g, '')
        .replace(/[（(](?:顾问备忘录|简报|精简版|正式版|对客版)[）)]\s*$/, '')
        .trim();
      const validExtractedTitle = extractedTitle && extractedTitle.length >= 6 && extractedTitle.length <= 44
        && !/^(?:核心结论|结论|摘要|Summary|Executive Summary)$/i.test(extractedTitle)
        ? extractedTitle : undefined;
      const heading = validExtractedTitle
        ?? (!clientEdition ? chart?.title : undefined)
        ?? (!english ? briefTitles[receipt.name] : undefined)
        ?? TOOL_LABELS[receipt.name]
        ?? '选址简报';
      const bytes = await briefPdf(result, heading, prose, chart, variant, publicEvidence, english, weekendOnly,
        { includeNarrative, extraCharts });
      await finalKnowledgeCheck?.();
      await finalAuthority();
      await audit.append(requestId, 'succeeded', { evidenceId: stored.evidenceId, format, variant });
      return new Response(Buffer.from(bytes), { headers: { ...privateHeaders, 'Content-Type': 'application/pdf',
        'Content-Disposition': artifactContentDisposition('colliers-brief-' + variant + '.pdf') } });
    }
    const bytes = await commercialExcel(result, variant, TOOL_LABELS[receipt.name], english, weekendOnly);
    await finalKnowledgeCheck?.();
    await finalAuthority();
    await audit.append(requestId, 'succeeded', { evidenceId: stored.evidenceId, format: 'xlsx', variant });
    return new Response(Buffer.from(bytes), { headers: { ...privateHeaders,
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': artifactContentDisposition(exportFilename(receipt.name, variant, 'xlsx')) } });
  } catch (error) {
    await audit.append(requestId, 'failed', { failureCode: errorDetails(error).error.code }).catch(() => undefined);
    throw error;
  }
}

export const exportEvidence = withAiRequest(exportEvidenceFile, { auditFile: 'artifact' });
export const exportResearchEvidence = withAiRequest(exportEvidenceFile, { auditFile: 'research' });

async function exportTurnBundle(data: RequestContext, { conversationId, messageId, variant }: z.infer<typeof turnBundleSchema>) {
  const { request, client, actor, authority } = data;
  const requestId = randomUUID();
  const metadata = { conversationId, messageId, format: 'zip', variant };
  const audit = await auditRequest(data, requestId, '', 'export', undefined, metadata);
  try {
    if (!authority.grants.includes('export:internal')) throw new ColliersError('FORBIDDEN');
    const store = account(data, actor);
    const { turns } = await store.read(conversationId);
    const index = turns.findIndex(({ assistant }) => assistant.id === messageId);
    if (index < 0) throw new ColliersError('NOT_FOUND');
    const businessContext = context(client, request, actor);
    const { bytes, filename, artifactCount, evidenceIds } = await buildTurnBundle(businessContext, turns[index], turns.slice(0, index + 1), variant, authority.permissionRevision);
    const current = await mayReadBusinessEvidence(businessContext, authority.permissionRevision);
    if (!current.grants.includes('export:internal')) throw new ColliersError('FORBIDDEN');
    await store.read(conversationId);
    const response = new Response(new Uint8Array(bytes), { headers: { ...privateHeaders, 'X-Colliers-Request-Id': requestId,
      'Content-Type': 'application/zip', 'Content-Disposition': artifactContentDisposition(filename) } });
    await audit.append(requestId, 'succeeded', { ...metadata, artifactCount, evidenceIds });
    return response;
  } catch (error) {
    await audit.append(requestId, 'failed', { ...metadata, failureCode: errorDetails(error).error.code }).catch(() => undefined);
    throw error;
  }
}

function isTrustedEvidencePayload(input: z.infer<typeof evidenceExportSchema>['evidence'], stored: Evidence) {
  const keys = Object.keys(input);
  if (keys.length === 2) return true;
  if (keys.length === 5 && keys.every(key => ['evidenceId', 'digest', 'sourceVersion', 'period', 'quality'].includes(key))) {
    const { evidenceId, digest, sourceVersion, period, quality } = stored;
    return isDeepStrictEqual(input, { evidenceId, digest, sourceVersion, period, quality });
  }
  return verifyEvidence(input as unknown as Evidence, stored.digest);
}

function turnErrorText(error: unknown) {
  return JSON.stringify(errorDetails(error).error);
}

/** SDK finish describes generation. onEnd completes before the chunk reader reports EOF. */
function withTurnReceipt(stream: ReadableStream<UIMessageChunk>, receipt: () => UIMessageChunk | undefined) {
  const reader = stream.getReader();
  let cancelled = false;
  return new ReadableStream<UIMessageChunk>({
    async pull(controller) {
      try {
        const chunk = await reader.read();
        if (cancelled) return;
        if (!chunk.done) { controller.enqueue(chunk.value); return; }
        const confirmation = receipt();
        if (confirmation) controller.enqueue(confirmation);
        controller.close();
      } catch (error) {
        if (cancelled) return;
        controller.enqueue({ type: 'error', errorText: turnErrorText(error) });
        controller.close();
      }
    },
    cancel(reason) { cancelled = true; return reader.cancel(reason); },
  });
}
