import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { after } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';

type Route = { destination: { modelId: string; provider: string }; estimatedUsd?: () => number };
type PageEvent = { event: 'retry' | 'failed' | 'not_executed'; page_id: string; reason: string };
type Slide = { id: string; generationStatus?: string; failureMessage?: string };
type Kind = 'qa' | 'ppt_generate' | 'ppt_refine';
type Context = { actor: { actorId: string }; client: SupabaseClient; startedAt?: number };
type TraceIdentity = string | { jobId: string; expectedPages?: number };
const traceReasons = new Set([
  'timeout', 'json_parse', 'schema_invalid', 'fact_guard_rejected', 'model_unavailable',
  'batch_stopped', 'layout_overflow', 'page_failed', 'manual', 'request_failed',
]);
const retryDelays = [250, 500, 1000];
const pendingWrites = new Set<Promise<void>>();
const reasonCode = (reason: string) => traceReasons.has(reason) ? reason : 'request_failed';
const modelIdentifier = (value?: string) => value && /^[\w./:-]{1,120}$/.test(value) ? value : null;

async function writeTrace(client: SupabaseClient, payload: Record<string, unknown>) {
  for (let attempt = 0; ; attempt++) {
    try {
      const { error, status } = await client.rpc('record_ai_trace_v1', { p_run: payload }).abortSignal(AbortSignal.timeout(3000));
      if (!error) return;
      // Permanent request errors cannot recover by reissuing the same payload.
      if (status >= 400 && status < 500 && ![408, 425, 429].includes(status)
        && !['40001', '40P01', '55P03'].includes(error.code)) break;
    } catch {
      // A timeout or a lost response may follow a commit. Reuse the same trace ID.
    }
    const waitMs = retryDelays[attempt];
    if (waitMs === undefined) break;
    await delay(waitMs);
  }
  console.warn('AI_TRACE_WRITE_UNAVAILABLE');
}

function enqueueTrace(client: SupabaseClient, payload: Record<string, unknown>) {
  const task = writeTrace(client, payload).finally(() => pendingWrites.delete(task));
  pendingWrites.add(task);
  try {
    after(() => task);
  } catch {
    // CLI and test callers can run outside the Next.js request lifecycle.
  }
}

export async function flushAiTraces() {
  while (pendingWrites.size) await Promise.all(pendingWrites);
}

// One record per verified request, even for a streamed deck with many model calls.
export function startAiTrace(context: Context, kind: Kind, identity: TraceIdentity = randomUUID()) {
  const id = typeof identity === 'string' ? identity : randomUUID();
  const job = typeof identity === 'string' ? undefined : identity;
  const started = context.startedAt ?? performance.now();
  const models: { destination: Route['destination']; tier: string; cost?: () => number }[] = [];
  const pages = new Map<string, number>();
  const pending = new Set<string>();
  const ready = new Set<string>();
  const failures = new Map<string, string>();
  const retries: PageEvent[] = [];
  let finished = false;
  const retry = (pageId: string, reason: string) => retries.push({ event: 'retry', page_id: pageId, reason: reasonCode(reason) });
  const fail = (pageId: string, reason: string) => {
    if (!failures.has(pageId)) failures.set(pageId, reasonCode(reason));
  };
  const singlePage = () => pages.size === 1 ? pages.keys().next().value : undefined;
  return {
    retry, fail, singlePage,
    ready(pageId: string) { ready.add(pageId); },
    schedule(ids: string[]) { ids.forEach(id => pending.add(id)); },
    started(ids: string[]) { ids.forEach(id => pending.delete(id)); },
    model(route: Route, tier: string) { models.push({ destination: route.destination, tier, cost: route.estimatedUsd }); },
    target(slides: readonly Slide[], onlyId?: string, offset = 0) {
      pages.clear();
      slides.forEach(({ id }, index) => { if (!onlyId || id === onlyId) pages.set(id, index + offset + 1); });
    },
    result(deck: { slides: Slide[]; generation?: { fallbackPageIds?: string[] } }) {
      for (const slide of deck.slides) {
        if (!pages.has(slide.id) || failures.has(slide.id)) continue;
        if (slide.generationStatus === 'failed' || deck.generation?.fallbackPageIds?.includes(slide.id)) {
          fail(slide.id, /超时|timed out/i.test(slide.failureMessage ?? '') ? 'timeout' : 'page_failed');
        }
      }
    },
    finish(outcome: 'ok' | 'partial' | 'failed') {
      if (finished) return;
      finished = true;
      const target = singlePage();
      if (outcome === 'failed' && target && !failures.size && !pending.has(target)) fail(target, 'request_failed');
      const events: PageEvent[] = [...retries];
      for (const [page_id, reason] of failures) events.push({ event: 'failed', page_id, reason });
      if (outcome === 'failed') for (const page_id of pending) {
        if (!failures.has(page_id)) events.push({ event: 'not_executed', page_id, reason: 'batch_stopped' });
      }
      const selected = models.at(-1);
      let estimatedUsd: number | null = null;
      try {
        if (models.length && models.every(model => model.cost)) {
          estimatedUsd = models.reduce((sum, model) => sum + (model.cost?.() ?? 0), 0);
        }
      } catch {
        // A missing cost estimate must not discard a completed trace.
      }
      const status = outcome === 'failed' || failures.size && failures.size >= pages.size ? 'failed'
        : failures.size ? 'partial' : outcome;
      const retried = new Set(retries.map(event => event.page_id));
      const pageResults = job ? Array.from(pages, ([pageId, page_number]) => ({
        page_number, retried: retried.has(pageId),
        page_token: createHash('sha256').update(job.jobId).update('\0').update(pageId).digest('hex').slice(0, 32),
        status: failures.has(pageId) ? 'failed' : outcome !== 'failed' || ready.has(pageId) ? 'ok' : 'not_executed',
      })) : [];
      enqueueTrace(context.client, {
        id, actor_id: context.actor.actorId, request_kind: kind, status,
        ...(job && { job_id: job.jobId, expected_slide_count: job.expectedPages ?? pages.size, page_results: pageResults }),
        selected_model: modelIdentifier(selected?.destination.modelId),
        provider: modelIdentifier(selected?.destination.provider), route_tier: modelIdentifier(selected?.tier),
        latency_ms: Math.max(0, Math.round(performance.now() - started)),
        created_at: new Date().toISOString(),
        estimated_usd: estimatedUsd !== null && Number.isFinite(estimatedUsd) && estimatedUsd >= 0 ? estimatedUsd : null,
        slide_count: Math.max(pages.size, failures.size), failed_slide_count: failures.size, retry_count: retries.length,
        retry_reasons: events.map(({ page_id, ...event }) => {
          const page_number = pages.get(page_id) ?? null;
          return { ...event, page_id: page_number === null ? 'unassigned' : 'page' + page_number, page_number };
        }),
      });
    },
  };
}
export type AiTrace = ReturnType<typeof startAiTrace>;
