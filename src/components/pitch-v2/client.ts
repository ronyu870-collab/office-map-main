import { useEffect, useRef } from 'react';
import { z } from 'zod';
import type { PitchGenerationEvent } from '@/src/lib/pitch-v2/generation-stream';
import type { RefinePitchResult } from '@/src/lib/pitch-v2/refine';
import type { PitchRefineEvent, PitchRefineProgress } from '@/src/lib/pitch-v2/refine-stream';
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { PITCH_PDF_ATTEMPT_HEADER, PITCH_PDF_JOB_HEADER, type PitchPdfProgress } from '@/src/lib/pitch-v2/pdf-export-protocol';
import { PITCH_REGENERATION_DECODED_BYTES, PITCH_REGENERATION_GZIP_MEDIA_TYPE, PITCH_REGENERATION_WIRE_BYTES,
  PITCH_SINGLE_PAGE_REQUEST_BYTES } from '@/src/lib/pitch-v2/regeneration-transport';
import type { PitchOutlinePlan } from '@/src/lib/pitch-v2/outline-types';
import { pitchSlideSchema, type PitchDeck } from '@/src/lib/pitch-v2/types';
import { PITCH_EVIDENCE_PAGE_ID } from '@/src/lib/pitch-v2/evidence-contract';
import { supabase } from '@/src/services/supabaseClient';
import { getImpersonationRequestHeaders } from '@/src/services/impersonationHeaders';

export async function pitchHeaders() {
  const impersonation = getImpersonationRequestHeaders();
  if (Object.keys(impersonation).length) throw new PitchRequestError('模拟期间仅可浏览历史提案。', 403, 'PITCH_IMPERSONATION');
  const { data, error } = await supabase.auth.getSession();
  if (error && (!error.status || error.status === 429 || error.status >= 500)) throw error;
  if (Object.keys(getImpersonationRequestHeaders()).length) throw new PitchRequestError('模拟期间仅可浏览历史提案。', 403, 'PITCH_IMPERSONATION');
  if (!data.session) throw new PitchRequestError('登录已失效，请重新登录。', 401);
  return { Authorization: 'Bearer ' + data.session.access_token };
}

export class PitchRequestError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(/[\u4e00-\u9fff]/.test(message) && !/[a-f0-9]{32,}|\b(?:SQL|RPC|HTTP)\b/i.test(message)
      ? message : '没能完成这次操作，请重试。');
  }
}

export async function pitchResponseError(response: Response, fallback: string) {
  const payload = await response.json().catch(() => null);
  return new PitchRequestError(typeof payload?.error === 'string' ? payload.error : fallback, response.status,
    typeof payload?.code === 'string' ? payload.code : undefined);
}

export type PitchAccessIssue = 'denied' | 'impersonation' | 'session' | 'disabled' | 'unavailable';
export function pitchAccessIssue(error: unknown): PitchAccessIssue {
  if (typeof error === 'object' && error !== null) {
    if ('code' in error && error.code === 'PITCH_IMPERSONATION') return 'impersonation';
    if ('code' in error && error.code === 'PITCH_DISABLED') return 'disabled';
    if ('status' in error && error.status === 401) return 'session';
    if ('status' in error && error.status === 403) return 'denied';
  }
  return 'unavailable';
}

const WRITE_TIMEOUT_MS = 120_000;
const SLIDE_TIMEOUT_MS = 80_000;
const READ_TIMEOUT_MS = 20_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;

function request<T>(path: string, body: unknown, parent: AbortSignal | undefined, read: (response: Response, signal: AbortSignal) => Promise<T>, fallback: string,
  accept?: string, customHeaders?: Record<string, string>, encodedBody?: { value: BodyInit; mediaType: string }) {
  const timeout = body === undefined ? READ_TIMEOUT_MS : path === 'generate-slide' ? SLIDE_TIMEOUT_MS
    : path === 'export' || path === 'download' || path.startsWith('personal?') ? DOWNLOAD_TIMEOUT_MS : WRITE_TIMEOUT_MS;
  return withRequestTimeout(timeout, parent, async signal => {
    const headers = await pitchHeaders();
    signal.throwIfAborted();
    const response = await fetch('/api/intelligence/pitch/v2/' + path, {
      method: body === undefined ? 'GET' : 'POST', cache: 'no-store', signal,
      headers: { ...headers, ...customHeaders, ...(accept && { Accept: accept }),
        ...(body === undefined ? {} : { 'Content-Type': encodedBody?.mediaType ?? 'application/json' }) },
      body: body === undefined ? undefined : encodedBody?.value ?? JSON.stringify(body),
    });
    if (!response.ok) throw await pitchResponseError(response, fallback);
    return await read(response, signal);
  });
}

export function pitchRequest<T>(path: string, body?: unknown, signal?: AbortSignal,
  onEvent?: (event: PitchGenerationEvent) => void): Promise<T> {
  if (onEvent) return pitchStream(path, body, onEvent, signal);
  return request(path, body, signal, response => response.json(), '暂时未能读取资料，请重试。');
}

const preparedRegeneration = z.union([z.strictObject({ prepared: z.literal(true) }),
  z.strictObject({ prepared: z.literal(true), sourceReceipt: z.string().min(1).max(65_536), refreshed: z.array(pitchSlideSchema).min(1).max(80) })]);

export async function pitchPrepareRegeneration(plan: PitchOutlinePlan, retainedDeck: PitchDeck, signal: AbortSignal) {
  signal.throwIfAborted();
  const payload = { operation: 'prepare-regeneration', retainedDeck, plan: { ...plan,
    // Preflight replays approved photos from their catalog. The stale shortlist projection is unnecessary.
    candidates: plan.candidates.map(candidate => ({ ...candidate, photoSrc: undefined })),
  } };
  const json = JSON.stringify(payload);
  const raw = new Blob([json]);
  const tooLarge = () => new PitchRequestError('保留页面的图片过大，请减少图片后重试。', 413);
  let encodedBody: { value: BodyInit; mediaType: string } = { value: json, mediaType: 'application/json' };
  if (raw.size > PITCH_SINGLE_PAGE_REQUEST_BYTES) {
    if (raw.size > PITCH_REGENERATION_DECODED_BYTES || typeof CompressionStream === 'undefined') throw tooLarge();
    // Send binary gzip directly. Base64 encoding the compressed bytes would use the payload budget again.
    const compressed = await new Response(raw.stream().pipeThrough(new CompressionStream('gzip'))).blob();
    signal.throwIfAborted();
    if (compressed.size > PITCH_REGENERATION_WIRE_BYTES) throw tooLarge();
    encodedBody = { value: compressed, mediaType: PITCH_REGENERATION_GZIP_MEDIA_TYPE };
  }
  const failure = '未能核对保留页面，当前成稿已保留。请重试。';
  const result = await request('generate-slide', payload, signal, async response => preparedRegeneration.parse(await response.json()),
    failure, undefined, undefined, encodedBody);
  if (!('refreshed' in result)) return retainedDeck;
  const originals = new Map(retainedDeck.slides.map(page => [page.id, page]));
  const fresh = new Map(result.refreshed.map(page => [page.id, page]));
  if (!retainedDeck.sourceReceipt || fresh.size !== result.refreshed.length || [...fresh].some(([id, page]) => {
    const original = originals.get(id);
    return !id.startsWith(PITCH_EVIDENCE_PAGE_ID) || !original || page.kind !== 'freeform'
      || page.locked !== original.locked || page.sourceRecordId !== original.sourceRecordId || page.speakerNotes !== original.speakerNotes;
  })) throw new Error(failure);
  return { ...retainedDeck, sourceReceipt: result.sourceReceipt, slides: retainedDeck.slides.map(page => fresh.get(page.id) ?? page) };
}

export function pitchStream<T>(path: string, body: unknown, onEvent: (event: PitchGenerationEvent) => void, signal?: AbortSignal): Promise<T> {
  const fallback = '生成未完成，当前草稿已保留。请重试。';
  return readPitchStream<PitchGenerationEvent, T>(path, body, signal, fallback, event => {
    onEvent(event);
    if (event.type === 'done') return (event.plan ? { plan: event.plan, deck: event.deck } : event.deck) as T;
  });
}

export function pitchRefineStream(body: unknown, onProgress: (event: PitchRefineProgress) => void, signal: AbortSignal) {
  return readPitchStream<PitchRefineEvent, RefinePitchResult>('refine', body, signal,
    '改稿未完成，原稿已保留。请重试。', event => {
      if (event.type === 'done') return event.result;
      if (event.type === 'stage' || event.type === 'progress') onProgress(event);
    });
}

type StreamError = { type: 'error'; error: string; status: number; code?: string };

function readPitchStream<Event extends { type: string }, T>(path: string, body: unknown, signal: AbortSignal | undefined,
  fallback: string, receive: (event: Exclude<Event, { type: 'error' }>) => T | undefined): Promise<T> {
  return request(path, body, signal, async (response, streamSignal) => {
    if (response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'text/event-stream') {
      return response.json();
    }
    if (!response.body) throw new Error(fallback);
    const reader = response.body.getReader();
    const cancel = () => { void reader.cancel(streamSignal.reason).catch(() => undefined); };
    streamSignal.addEventListener('abort', cancel, { once: true });
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        streamSignal.throwIfAborted();
        buffer += decoder.decode(value, { stream: !done });
        let boundary: RegExpExecArray | null;
        while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
          const frame = buffer.slice(0, boundary.index);
          buffer = buffer.slice(boundary.index + boundary[0].length);
          const data = frame.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n');
          if (!data) continue;
          const event = JSON.parse(data) as Exclude<Event, { type: 'error' }> | StreamError;
          if (event.type === 'error') {
            const failure = event as StreamError;
            throw new PitchRequestError(failure.error, failure.status, failure.code);
          }
          const result = receive(event as Exclude<Event, { type: 'error' }>);
          if (result !== undefined) return result;
        }
        if (done) throw new Error(fallback);
      }
    } finally {
      streamSignal.removeEventListener('abort', cancel);
      cancel();
      reader.releaseLock();
    }
  }, fallback, 'text/event-stream, application/json');
}

export type PitchPdfDownloadSession = { attempt?: string; job?: string };

function waitForPitchPdf(ms: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function canRetryPitchPdf(error: unknown) {
  return error instanceof TypeError || error instanceof Error && error.name === 'TimeoutError'
    || error instanceof PitchRequestError && (error.status === 429 || error.status >= 500);
}

export async function pitchDownload(path: 'export' | 'download' | 'personal?operation=export', body: object, signal: AbortSignal,
  pdf?: { session: PitchPdfDownloadSession; onProgress: (progress: PitchPdfProgress) => void }) {
  const failure = '下载失败，请重试。';
  const readFile = async (response: Response) => ({
    blob: await response.blob(), disposition: response.headers.get('content-disposition'),
  });
  const submit = () => request(path, body, signal, async response => {
    if (response.status !== 202) return { file: await readFile(response) };
    const job = await response.json() as PitchPdfProgress & { job: string };
    if (typeof job.job !== 'string' || !job.job) throw new Error(failure);
    return { job };
  }, failure, undefined, pdf?.session.attempt ? { [PITCH_PDF_ATTEMPT_HEADER]: pdf.session.attempt } : undefined);
  if (!pdf) {
    const result = await submit();
    if (result.file) return result.file;
    throw new Error(failure);
  }
  const { session, onProgress } = pdf;
  session.attempt ??= crypto.randomUUID();
  if (!session.job) {
    const result = await submit();
    if (result.file) return result.file;
    session.job = result.job.job;
    onProgress(result.job);
  }

  const headers = { [PITCH_PDF_JOB_HEADER]: session.job };
  const deadline = Date.now() + 8 * 60_000;
  try {
    let misses = 0;
    while (Date.now() < deadline) {
      await waitForPitchPdf(misses ? 5000 : 2500, signal);
      let progress: PitchPdfProgress;
      try {
        progress = await request('export', undefined, signal, response => response.json(), failure, undefined, headers);
        misses = 0;
      } catch (error) {
        signal.throwIfAborted();
        if (!canRetryPitchPdf(error) || ++misses >= 3) throw error;
        continue;
      }
      onProgress(progress);
      if (progress.state === 'ready') return await request(path, body, signal, readFile, failure, undefined, headers);
      if (progress.state === 'failed') {
        throw new PitchRequestError('PDF 生成未完成，请重新导出。', 409, 'PITCH_PDF_FAILED');
      }
    }
    throw new PitchRequestError('PDF 仍在生成，重试可继续查看进度。', 503);
  } catch (error) {
    if (error instanceof PitchRequestError && ['PITCH_PDF_EXPIRED', 'PITCH_PDF_CHANGED', 'PITCH_PDF_FAILED'].includes(error.code ?? '')) {
      session.job = undefined;
      session.attempt = undefined;
    }
    throw error;
  }
}

export function usePitchRequestLifetime() {
  const lifetime = useRef(new AbortController());
  useEffect(() => {
    if (lifetime.current.signal.aborted) lifetime.current = new AbortController();
    const current = lifetime.current;
    return () => current.abort();
  }, []);
  return lifetime;
}
