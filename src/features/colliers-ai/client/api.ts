import { visionSetupMessage } from '@/src/lib/intelligence/control/visionReadiness';
import type { BuildingSelection } from '@/src/lib/intelligence/query/buildingNavigation';
import { Chat } from '@ai-sdk/react';
import { DefaultChatTransport, isTextUIPart, type UIMessage } from 'ai';
import { parseArtifactFilename } from '@/src/lib/intelligence/query/artifactFilename';
import { runAbortable, withRequestTimeout } from '@/src/lib/requestTimeout';
import { getSessionFast } from '@/src/services/Auth';
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import type { FeedbackRating } from '../feedback';
import type { BriefImageResult } from '../server/briefImage';
import type { ColliersAiStatus, ConversationSummary, EvidenceReference, RestoredConversation } from './types';

const API = '/api/v2/ai';
const REQUEST_TIMEOUT_MS = 20_000;
const DOWNLOAD_TIMEOUT_MS = 45_000;
const BRIEF_IMAGE_TIMEOUT_MS = 45_000;
const STREAM_FIRST_BYTE_TIMEOUT_MS = 45_000;
const STREAM_IDLE_TIMEOUT_MS = 30_000;
const STREAM_TOTAL_TIMEOUT_MS = 140_000;

const timeoutError = () => new ColliersAiClientError('查询超时，请稍后重试。', 504, 'TIMEOUT');
const disconnectedError = () => new ColliersAiClientError('连接已中断，回答未完整接收。', 503, 'DISCONNECTED');

export class ColliersAiClientError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly retryMessageId?: string) {
    super(message);
    this.name = 'ColliersAiClientError';
  }
}

async function authenticatedFetch(input: RequestInfo | URL, init?: RequestInit) {
  const session = await getSessionFast();
  init?.signal?.throwIfAborted();
  if (!session?.session?.access_token) {
    throw new ColliersAiClientError('请先登录。', 401, 'UNAUTHENTICATED');
  }
  const headers = withImpersonationHeaders(init?.headers);
  headers.set('Authorization', `Bearer ${session.session.access_token}`);
  const response = await fetch(input, { ...init, headers, cache: 'no-store' });
  if (init?.signal?.aborted) {
    void response.body?.cancel().catch(() => undefined);
    init.signal.throwIfAborted();
  }
  return response;
}

async function requireSuccess(response: Response) {
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: { message: string; code: string; retryNewAttempt?: boolean; retryMessageId?: string } } | null;
    const info = payload?.error;
    const retryMessageId = info?.retryNewAttempt === true && typeof info.retryMessageId === 'string' && /^[a-f0-9]{64}$/.test(info.retryMessageId)
      ? info.retryMessageId : undefined;
    throw new ColliersAiClientError(info?.message ?? '查询服务暂不可用。', response.status, info?.code, retryMessageId);
  }
  return response;
}

async function request<T>(path: string, init: RequestInit, read: (response: Response) => Promise<T>, timeoutMs = REQUEST_TIMEOUT_MS) {
  try {
    return await withRequestTimeout(timeoutMs, init.signal, async signal => {
      const response = await requireSuccess(await authenticatedFetch(API + path, { ...init, signal }));
      return await read(response);
    });
  } catch (error) {
    if (!init.signal?.aborted && error instanceof Error && error.name === 'TimeoutError') throw timeoutError();
    throw error;
  }
}

export async function fetchMapSelection(selection: BuildingSelection, signal: AbortSignal): Promise<{ id: string; name: string }[]> {
  return request('/map-selection', { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(selection) }, async response => (await response.json()).buildings);
}

export async function fetchAiStatus(signal: AbortSignal): Promise<ColliersAiStatus> {
  return request('/status', { signal }, response => response.json());
}

export async function parseBriefImage(file: File, clientRequestId: string, signal: AbortSignal): Promise<BriefImageResult> {
  const body = new FormData();
  body.set('confirmedRedacted', 'true');
  body.set('requestId', clientRequestId);
  body.set('file', file, 'screenshot');
  return request('/brief-image', { method: 'POST', body, signal }, response => response.json(), BRIEF_IMAGE_TIMEOUT_MS);
}

export async function fetchConversations(signal: AbortSignal): Promise<ConversationSummary[]> {
  return request('/conversations', { signal }, async response => (await response.json()).conversations);
}

export async function createConversation(signal: AbortSignal): Promise<ConversationSummary> {
  return request('/conversations', { method: 'POST', signal }, async response => (await response.json()).conversation);
}

const conversationPath = (id: string) => `/conversations/${encodeURIComponent(id)}`;

export async function fetchConversationDetail(id: string, signal: AbortSignal): Promise<RestoredConversation> {
  return request(conversationPath(id), { signal }, response => response.json());
}

export async function deleteConversationById(id: string, signal: AbortSignal) {
  await request(conversationPath(id), { method: 'DELETE', signal }, response => response.text());
}

export async function renameConversationById(id: string, title: string, signal: AbortSignal): Promise<ConversationSummary> {
  return request(conversationPath(id), {
    method: 'PATCH', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title }),
  }, async response => (await response.json()).conversation);
}

export async function saveTurnFeedback(conversationId: string, messageId: string, feedback: FeedbackRating) {
  await request('/feedback', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ conversationId, messageId, ...feedback }),
  }, response => response.text());
}

export async function downloadEvidenceExcel(
  conversationId: string,
  { evidenceId, digest }: EvidenceReference,
  signal: AbortSignal,
  variant?: 'internal' | 'client',
  fromResearchReport = false,
) {
  await download(
    fromResearchReport ? '/export/research' : '/export',
    { conversationId, evidence: { evidenceId, digest }, ...(variant === 'client' && { variant }) },
    variant === 'client' ? 'colliers-ai-client.xlsx' : 'colliers-ai-result.xlsx',
    signal,
  );
}

export async function downloadEvidenceChartPng(
  conversationId: string,
  { evidenceId, digest }: EvidenceReference,
  chartIndex: number,
  signal: AbortSignal,
  fromResearchReport = false,
) {
  await download(
    fromResearchReport ? '/export/research' : '/export',
    { conversationId, evidence: { evidenceId, digest }, format: 'png', chartIndex },
    'colliers-ai-chart.png',
    signal,
  );
}

export async function downloadTurnBundle(conversationId: string, messageId: string, variant: 'internal' | 'client', signal: AbortSignal) {
  await download('/export', { conversationId, messageId, format: 'zip', variant },
    variant === 'client' ? 'colliers-ai-bundle-client.zip' : 'colliers-ai-bundle.zip', signal);
}

export async function downloadKnowledgeDocument(documentId: string, expectedSourceSha256: string, chunkId: string, signal: AbortSignal) {
  await download('/knowledge/document', { documentId, expectedSourceSha256, chunkId }, 'original', signal);
}

async function download(path: string, body: unknown, fallback: string, signal: AbortSignal) {
  const { blob, filename } = await request(path, {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }, async response => ({
    blob: await response.blob(), filename: parseArtifactFilename(response.headers.get('content-disposition')),
  }), DOWNLOAD_TIMEOUT_MS);
  signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  try {
    anchor.href = url;
    anchor.download = filename ?? fallback;
    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 15000);
  }
}

async function streamFetch(input: RequestInfo | URL, init?: RequestInit) {
  const deadline = new AbortController();
  const signal = init?.signal ? AbortSignal.any([init.signal, deadline.signal]) : deadline.signal;
  const expire = () => deadline.abort(timeoutError());
  const total = setTimeout(expire, STREAM_TOTAL_TIMEOUT_MS);
  const firstByte = setTimeout(expire, STREAM_FIRST_BYTE_TIMEOUT_MS);
  let idle: ReturnType<typeof setTimeout> | undefined;
  const clearTimers = () => { clearTimeout(total); clearTimeout(firstByte); clearTimeout(idle); };
  try {
    const response = await runAbortable(signal, () => authenticatedFetch(input, { ...init, signal }));
    clearTimeout(firstByte);
    if (!response.ok) {
      idle = setTimeout(expire, STREAM_IDLE_TIMEOUT_MS);
      await runAbortable(signal, () => requireSuccess(response));
    }
    if (!response.body) throw disconnectedError();
    const reader = response.body.getReader();
    let finished = false;
    let onAbort: () => void;
    const finish = (cancel: boolean, reason?: unknown) => {
      if (finished) return;
      finished = true;
      clearTimers();
      signal.removeEventListener('abort', onAbort);
      if (cancel) void reader.cancel(reason).catch(() => undefined);
      reader.releaseLock();
    };
    // Observe SSE comments as bytes before the SDK parser discards them.
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        onAbort = () => {
          controller.error(signal.reason);
          finish(true, signal.reason);
        };
        if (signal.aborted) { onAbort(); return; }
        signal.addEventListener('abort', onAbort, { once: true });
        idle = setTimeout(expire, STREAM_IDLE_TIMEOUT_MS);
      },
      async pull(controller) {
        try {
          const chunk = await reader.read();
          if (finished) return;
          if (chunk.done) {
            finish(false);
            controller.close();
          } else {
            if (chunk.value.byteLength > 0) {
              clearTimeout(idle);
              idle = setTimeout(expire, STREAM_IDLE_TIMEOUT_MS);
            }
            controller.enqueue(chunk.value);
          }
        } catch {
          if (finished) return;
          finish(true);
          controller.error(disconnectedError());
        }
      },
      cancel(reason) { finish(true, reason); },
    });
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  } catch (error) {
    clearTimers();
    if (signal.aborted) throw signal.reason;
    if (error instanceof TypeError) throw disconnectedError();
    throw error;
  }
}

const transport = new DefaultChatTransport<UIMessage>({
  api: `${API}/chat`,
  prepareSendMessagesRequest: ({ id, messages, body }) => {
    const last = messages.at(-1);
    if (last?.role !== 'user') throw new Error('Missing user message');
    const mode = body?.reasoningMode === 'fast' || body?.reasoningMode === 'deep' ? body.reasoningMode : undefined;
    return { body: { conversationId: id, dataClassification: body?.dataClassification, buildingSelection: body?.buildingSelection,
      ...(mode && { reasoningMode: mode }),
      message: { id: last.id, role: 'user', parts: last.parts.filter(isTextUIPart).map(({ text }) => ({ type: 'text', text })) } } };
  },
  fetch: streamFetch,
});

export function createConversationChat(id: string, messages?: UIMessage[], confirmedMessageIds?: string[]) {
  let confirmed = new Set(confirmedMessageIds);
  let pending: { id: string; confirmation?: { title?: string } } | undefined;
  let lastUnconfirmedAssistant: UIMessage | undefined;
  const chat = new Chat({ id, messages, transport, onData(part) {
    const receipt = part.data;
    if (part.type === 'data-turn-persisted' && receipt && typeof receipt === 'object'
      && 'conversationId' in receipt && receipt.conversationId === id
      && pending && 'messageId' in receipt && receipt.messageId === pending.id) {
      pending.confirmation = { title: 'title' in receipt && typeof receipt.title === 'string' ? receipt.title : undefined };
    }
  } });
  return {
    chat,
    isConfirmed: (questionId: string | undefined) => questionId !== undefined && confirmed.has(questionId),
    takeUnconfirmedAssistant() {
      const snapshot = lastUnconfirmedAssistant;
      lastUnconfirmedAssistant = undefined;
      return snapshot;
    },
    restore(messages: UIMessage[], confirmedMessageIds?: string[]) {
      confirmed = new Set(confirmedMessageIds);
      chat.messages = messages;
      chat.clearError();
    },
    async send(message: UIMessage, buildingSelection?: BuildingSelection, reasoningMode?: 'auto' | 'fast' | 'deep') {
      const previous = chat.messages;
      const turn: NonNullable<typeof pending> = { id: message.id };
      pending = turn;
      lastUnconfirmedAssistant = undefined;
      try {
        await chat.sendMessage(message, { body: { dataClassification: 'internal', buildingSelection,
          ...(reasoningMode === 'fast' || reasoningMode === 'deep' ? { reasoningMode } : {}) } });
        if (turn.confirmation) confirmed.add(message.id);
        return turn.confirmation;
      } finally {
        if (!turn.confirmation) {
          const added = chat.messages.slice(previous.length);
          const partial = added.findLast(item => item.role === 'assistant'
            && item.parts.some(part => isTextUIPart(part) && part.text.trim().length > 0));
          if (partial) lastUnconfirmedAssistant = { ...partial, parts: [...partial.parts] };
          chat.messages = previous;
        }
      }
    },
  };
}

function streamError(error: unknown): { code?: string } | undefined {
  if (!(error instanceof Error) || error instanceof ColliersAiClientError) return;
  try { return JSON.parse(error.message) ?? undefined; } catch { return undefined; }
}

export function retryMessageIdFromConflict(error: unknown) {
  if (error instanceof ColliersAiClientError && error.status === 409 && error.code === 'CONFLICT') return error.retryMessageId;
}

export function errorCode(error: unknown): string | undefined {
  if (error instanceof ColliersAiClientError) {
    return error.code ?? ({ 401: 'UNAUTHENTICATED', 403: 'FORBIDDEN', 404: 'NOT_FOUND' } as Record<number, string>)[error.status];
  }
  if (error instanceof Error) {
    if (error.name === 'AbortError') return 'ABORTED';
    // After HTTP headers, the server sends its {code, message} in an SDK error chunk.
    const code = streamError(error)?.code;
    if (typeof code === 'string') return code;
    if (error instanceof TypeError && /fetch|network|load failed/i.test(error.message)) return 'DISCONNECTED';
  }
}

const errorMessages: Record<string, string> = {
  UNAUTHENTICATED: '登录状态已失效，请重新登录。',
  FORBIDDEN: '当前账号已无法查看此会话或执行此操作。',
  FEATURE_DISABLED: 'AI 助手暂未开放。',
  VISION_NOT_CONFIGURED: visionSetupMessage,
  DOCUMENT_UNAVAILABLE: '权限已变更或原件已下线',
  NOT_FOUND: '会话已删除或已失效。',
  CONFLICT: '会话或来源数据已变化，请重新打开会话。',
  TURN_CONFIRMATION_PENDING: '回答已保存，正在等待提交确认。可重试核实。',
  POLICY_DENIED: '当前账号无法处理此类资料。',
  BUDGET_EXCEEDED: '暂时无法继续查询，请稍后重试或缩小范围。',
  RATE_LIMITED: 'AI 助手繁忙，请稍后重试。',
  TIMEOUT: '查询超时，请稍后重试。',
  LIMIT_REACHED: '已达查询或会话上限。可缩小查询范围或新建会话。',
  INVALID_EVIDENCE: '来源已无法确认，请重新查询后导出。',
  ABORTED: '已停止生成。',
  DISCONNECTED: '连接已中断，回答未完整接收。',
};

export const documentUnavailableMessage = errorMessages.DOCUMENT_UNAVAILABLE;

export function friendlyError(error: unknown) {
  return errorMessages[errorCode(error) ?? ''] ?? '请求暂时未能完成，请重试。';
}
