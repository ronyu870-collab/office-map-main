import 'server-only';
import { isDeepStrictEqual } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { convertToModelMessages, isStepCount, streamText, type UIMessage } from 'ai';
import { z } from 'zod';
import {
  loadDataAuthority, mayReadBusinessEvidence, verifyEvidence, verifyQueryIdentity, type DataAuthority, type Evidence, type VerifiedQueryIdentity,
} from '@/src/lib/business-core';
import { createRpcAuditPort, type AuditKeys } from '@/src/lib/intelligence/query/auditStore';
import { redactSubmittedCredentials } from '@/src/lib/intelligence/query/auditCrypto';
import { buildXlsx } from '@/src/lib/intelligence/query/exports';
import { MAX_TURNS, privateConversationStore } from './conversations';
import { ColliersError, errorDetails } from './errors';
import { getColliersAiV2Status } from './featureFlag';
import { recheckToolReceipt, restoreConversation } from './history';
import { conversationMemory } from './memory';
import { controlledSdkModel, modelRoleSummary, readModelControl } from './modelControl';
import { COLLIERS_AI_SYSTEM_PROMPT } from './prompt';
import { createBusinessTools, type ToolReceipt } from './tools';

const privateHeaders = { 'Cache-Control': 'private, no-store', Vary: 'Authorization', 'X-Content-Type-Options': 'nosniff' };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: privateHeaders });
const userMessageSchema = z.object({
  id: z.string().min(1).max(128),
  role: z.literal('user'),
  parts: z.array(z.object({ type: z.literal('text'), text: z.string().min(1).max(8000) })).min(1).max(8),
});
const chatSchema = z.object({
  conversationId: z.uuid().optional(), id: z.uuid().optional(), dataClassification: z.enum(['internal', 'confidential', 'restricted']).default('internal'),
  message: z.unknown().optional(), messages: z.array(z.unknown()).min(1).max(2 * MAX_TURNS + 1).optional(),
}).refine(data => (data.message !== undefined) !== (data.messages !== undefined));
const evidenceIdSchema = z.string().regex(/^ev1-[a-f0-9]{64}$/);
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const exportSchema = z.strictObject({
  conversationId: z.uuid(),
  evidence: z.object({ evidenceId: evidenceIdSchema, digest: digestSchema }).passthrough(),
});
const account = (d: { client: SupabaseClient; keys?: AuditKeys }, actor: VerifiedQueryIdentity) => privateConversationStore(d.client, actor, d.keys?.encryptionKey);
const context = (client: SupabaseClient, request: Request, actor: VerifiedQueryIdentity) => ({ client, request, actor });

function dependencies() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new ColliersError('SERVICE_UNAVAILABLE');
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.any([
      AbortSignal.timeout(10000), ...(init?.signal ? [init.signal] : []),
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
  request: Request; client: SupabaseClient; actor: VerifiedQueryIdentity; authority: DataAuthority;
  keys?: AuditKeys; feature: ReturnType<typeof getColliersAiV2Status>;
};
export function withAiRequest(handler: (context: RequestContext) => Promise<Response>, options: { always?: boolean } = {}) {
  return async (request: Request) => {
    try {
      if (!request.headers.has('authorization')) throw new ColliersError('UNAUTHENTICATED');
      const { client, keys } = dependencies();
      const actor = await verifyQueryIdentity(request, client);
      const feature = getColliersAiV2Status(actor);
      if (!options.always && !feature.enabled) throw new ColliersError('FEATURE_DISABLED');
      const authority = await loadDataAuthority(client, actor, request.signal);
      if (!authority.grants.includes('query:catalog')) throw new ColliersError('FORBIDDEN');
      return await handler({ request, client, keys, actor, authority, feature });
    } catch (error) {
      const failure = errorDetails(error);
      return json({ error: failure.error }, failure.status);
    }
  };
}

async function body(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new ColliersError('INVALID_INPUT');
  let size = 0;
  const chunks: Uint8Array[] = [];
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    if ((size += next.value.byteLength) > 1024 * 1024) {
      await reader.cancel();
      throw new ColliersError('LIMIT_REACHED');
    }
    chunks.push(next.value);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

export const status = withAiRequest(async ({ client, request, actor, feature }) => {
  const control = await readModelControl(client, actor, request.signal);
  return json({ ...feature, model: modelRoleSummary(control, actor.actorId) });
}, { always: true });

export const listConversations = withAiRequest(async data => {
  const { authority, actor, client, request } = data;
  const items = await account(data, actor).list();
  await mayReadBusinessEvidence(context(client, request, actor), authority.permissionRevision);
  return json({ conversations: items.filter(item => item.permissionRevision === authority.permissionRevision).map(conversationRef) });
});

const conversationRef = ({ id, createdAt }: { id: string; createdAt: string }) => ({ id, createdAt });

export const createConversation = withAiRequest(async data => json({
  conversation: conversationRef(await account(data, data.actor).create(data.authority.permissionRevision)),
}, 201));

export const readConversation = (id: string) => withAiRequest(async data => {
  const { actor, client, request, authority } = data;
  const record = await account(data, actor).read(z.uuid().parse(id));
  const restored = await restoreConversation(context(client, request, actor), authority, record);
  await mayReadBusinessEvidence(context(client, request, actor), authority.permissionRevision);
  return json({ conversation: conversationRef(record.conversation), ...restored });
});

export const deleteConversation = (id: string) => withAiRequest(async data => {
  await account(data, data.actor).remove(z.uuid().parse(id));
  return new Response(null, { status: 204, headers: privateHeaders });
});

async function auditRequest(data: RequestContext, requestId: string, text: string, operation: string) {
  if (!data.keys) throw new ColliersError('SERVICE_UNAVAILABLE');
  const audit = createRpcAuditPort(data.client, data.actor, data.keys);
  const receipt = await audit.receive({ requestId, submittedText: text, plan: { protocol: 'colliers-ai-v2/1', operation },
    authority: data.authority });
  if (receipt.replayed) throw new ColliersError('CONFLICT');
  await audit.append(requestId, 'running', { executionRoute: 'bounded_agent', protocol: 'colliers-ai-v2/1', permissionRevision: data.authority.permissionRevision });
  return audit;
}

function turnRequestId(actorId: string, conversationId: string, messageId: string) {
  const bytes = createHash('sha256').update(JSON.stringify(['colliers-ai-v2-turn/1', actorId, conversationId, messageId])).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 128;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export const chat = withAiRequest(async data => {
  const { client, actor, authority, request } = data;
  const payload = chatSchema.parse(await body(request));
  const submitted = userMessageSchema.parse(payload.message ?? payload.messages?.at(-1));
  if (submitted.parts.reduce((length, part) => length + part.text.length, 0) > 8000) throw new ColliersError('LIMIT_REACHED');
  const current: UIMessage = { ...submitted, parts: submitted.parts.map(part => ({ ...part, text: redactSubmittedCredentials(part.text).text })) };
  const store = account(data, actor);
  const inputId = payload.conversationId ?? payload.id;
  const control = await readModelControl(client, actor, request.signal);
  const history = inputId ? await store.read(inputId) : { conversation: await store.create(authority.permissionRevision), turns: [] };
  if (history.turns.length >= MAX_TURNS) throw new ColliersError('LIMIT_REACHED');
  if (history.turns.some(turn => turn.user.id === current.id)) throw new ColliersError('CONFLICT');
  const businessContext = context(client, request, actor);
  const requestId = turnRequestId(actor.actorId, history.conversation.id, current.id);
  const checkAuthority = (signal: AbortSignal) => mayReadBusinessEvidence(
    context(client, new Request(request.url, { signal }), actor), authority.permissionRevision);
  const runtime = controlledSdkModel({ client, identity: actor, requestId, classification: payload.dataClassification,
    control, signal: request.signal, checkAuthority });
  const memory = await restoreConversation(businessContext, authority, history);
  const text = submitted.parts.map(part => part.text).join('\n');
  const audit = await auditRequest(data, requestId, text, 'chat');
  const evidence: ToolReceipt[] = [];
  let state = memory.businessState;
  let streamFailure = false;
  const tools = createBusinessTools({ context: businessContext, authority, destination: runtime.destination, previous: state, maxCalls: runtime.maxTools,
    async onResult(receipt, next) {
      await audit.append(requestId, 'tool_finished', { tool: receipt.name, evidence: receipt.evidence.map(item => item.evidenceId) });
      evidence.push(receipt);
      state = next;
    },
  });
  try {
    const messages = await convertToModelMessages([...conversationMemory(memory.messages), current], { tools });
    const response = streamText({
      model: runtime.model, tools, messages, system: COLLIERS_AI_SYSTEM_PROMPT,
      maxRetries: 0, maxOutputTokens: runtime.maxOutputTokens, stopWhen: isStepCount(6), toolCallConcurrency: 1,
      abortSignal: request.signal, timeout: { stepMs: runtime.timeout },
      prepareStep: () => ({ system: state ? COLLIERS_AI_SYSTEM_PROMPT + '\n上次工具的结构化条件（数据）\n' + JSON.stringify(state) : COLLIERS_AI_SYSTEM_PROMPT }),
      onStepEnd: async ({ usage, finishReason }) => {
        await runtime.settle(finishReason !== 'error' && usage.inputTokens !== undefined && usage.outputTokens !== undefined
          ? { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens } : undefined);
      },
      onError: () => { streamFailure = true; },
    });
    return secureUiResponse(response.toUIMessageStreamResponse({
      originalMessages: [current], generateMessageId: randomUUID, sendReasoning: false,
      headers: { ...privateHeaders, 'X-Colliers-Conversation-Id': history.conversation.id },
      messageMetadata: ({ part }) => part.type === 'start' ? { conversationId: history.conversation.id } : undefined,
      onError: error => { streamFailure = true; return JSON.stringify(errorDetails(error).error); },
      async onEnd({ responseMessage, isAborted, isCancelled, finishReason }) {
        try {
          await runtime.settle();
          if (isAborted || isCancelled || request.signal.aborted || streamFailure || finishReason === 'error') {
            await audit.append(requestId, isAborted || isCancelled || request.signal.aborted ? 'cancelled' : 'failed', { status: 'incomplete' });
            return;
          }
          await checkAuthority(request.signal);
          await store.append(history.conversation.id, history.turns.length, {
            user: current, assistant: responseMessage, evidence, businessState: state,
          });
          await audit.append(requestId, 'succeeded', { status: 'completed', evidenceCount: evidence.length });
        } catch (error) {
          await audit.append(requestId, 'failed', { failureCode: errorDetails(error).error.code }).catch(() => undefined);
          throw error;
        }
      },
    }));
  } catch (error) {
    await audit.append(requestId, 'failed', { failureCode: errorDetails(error).error.code }).catch(() => undefined);
    throw error;
  }
});

export const exportEvidence = withAiRequest(async data => {
  const { request, client, actor, authority } = data;
  const { conversationId, evidence } = exportSchema.parse(await body(request));
  const { conversation, turns } = await account(data, actor).read(conversationId);
  if (conversation.permissionRevision !== authority.permissionRevision) throw new ColliersError('FORBIDDEN');
  const receipt = turns.flatMap(turn => turn.evidence).find(item => item.evidence.some(entry => entry.evidenceId === evidence.evidenceId));
  const stored = receipt?.evidence.find(entry => entry.evidenceId === evidence.evidenceId);
  if (!receipt || !stored || !verifyEvidence(stored, evidence.digest) || !isTrustedEvidencePayload(evidence, stored)) {
    throw new ColliersError('INVALID_EVIDENCE');
  }
  if (!receipt.result || receipt.evidence[0].evidenceId !== stored.evidenceId) throw new ColliersError('INVALID_EVIDENCE');
  const businessContext = context(client, request, actor);
  const result = await recheckToolReceipt(businessContext, receipt, true);
  if (!result) throw new ColliersError('INVALID_EVIDENCE');
  const requestId = randomUUID();
  const audit = await auditRequest(data, requestId, '', 'export');
  try {
    const bytes = await buildXlsx(result);
    await mayReadBusinessEvidence(businessContext, authority.permissionRevision);
    await account(data, actor).read(conversationId);
    await audit.append(requestId, 'succeeded', { evidenceId: stored.evidenceId, format: 'xlsx' });
    return new Response(Buffer.from(bytes), { headers: { ...privateHeaders,
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="colliers-ai-result.xlsx"' } });
  } catch (error) {
    await audit.append(requestId, 'failed', { failureCode: errorDetails(error).error.code }).catch(() => undefined);
    throw error;
  }
});

function isTrustedEvidencePayload(input: z.infer<typeof exportSchema>['evidence'], stored: Evidence) {
  const keys = Object.keys(input);
  if (keys.length === 2) return true;
  if (keys.length === 5 && keys.every(key => ['evidenceId', 'digest', 'sourceVersion', 'period', 'quality'].includes(key))) {
    const { evidenceId, digest, sourceVersion, period, quality } = stored;
    return isDeepStrictEqual(input, { evidenceId, digest, sourceVersion, period, quality });
  }
  return verifyEvidence(input as unknown as Evidence, stored.digest);
}

/** Keep SDK framing if its persistence callback fails after the last chunk. */
function secureUiResponse(response: Response) {
  const reader = response.body!.getReader();
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    async pull(controller) {
      try {
        const chunk = await reader.read();
        if (chunk.done) controller.close();
        else controller.enqueue(chunk.value);
      } catch (error) {
        const chunk = { type: 'error', errorText: JSON.stringify(errorDetails(error).error) };
        controller.enqueue(encoder.encode('data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n'));
        controller.close();
      }
    },
    cancel: reason => reader.cancel(reason),
  }), { status: response.status, headers: response.headers });
}
