import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

type Route = { destination: { modelId: string; provider: string }; estimatedUsd?: () => number };
type PageEvent = { event: 'retry' | 'failed' | 'not_executed'; page_id: string; reason: string };
type Slide = { id: string; generationStatus?: string; failureMessage?: string };
type Kind = 'qa' | 'ppt_generate' | 'ppt_refine';
type Context = { actor: { actorId: string }; client: SupabaseClient; startedAt?: number };

// One record per verified request, even for a streamed deck with many model calls.
export function startAiTrace(context: Context, kind: Kind, id: string = randomUUID()) {
  const started = context.startedAt ?? performance.now();
  const models: { destination: Route['destination']; tier: string; cost?: () => number }[] = [];
  const pages = new Map<string, number>();
  const pending = new Set<string>();
  const failures = new Map<string, string>();
  const retries: PageEvent[] = [];
  let finished = false;
  const retry = (pageId: string, reason: string) => retries.push({ event: 'retry', page_id: pageId, reason });
  const fail = (pageId: string, reason: string) => failures.set(pageId, reason);
  const singlePage = () => pages.size === 1 ? pages.keys().next().value : undefined;
  return {
    retry, fail, singlePage,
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
    async finish(outcome: 'ok' | 'partial' | 'failed') {
      if (finished) return;
      finished = true;
      try {
        const target = singlePage();
        if (outcome === 'failed' && target && !failures.size && !pending.has(target)) fail(target, 'request_failed');
        const events: PageEvent[] = [...retries];
        for (const [page_id, reason] of failures) events.push({ event: 'failed', page_id, reason });
        if (outcome === 'failed') for (const page_id of pending) {
          if (!failures.has(page_id)) events.push({ event: 'not_executed', page_id, reason: 'batch_stopped' });
        }
        const selected = models.at(-1);
        const estimatedUsd = models.length && models.every(model => model.cost)
          ? models.reduce((sum, model) => sum + (model.cost?.() ?? 0), 0) : null;
        const status = outcome === 'failed' || failures.size && failures.size >= pages.size ? 'failed'
          : failures.size ? 'partial' : outcome;
        const { error } = await context.client.rpc('record_ai_trace_v1', { p_run: {
          id, actor_id: context.actor.actorId, request_kind: kind, status,
          selected_model: selected?.destination.modelId ?? null,
          provider: selected?.destination.provider ?? null, route_tier: selected?.tier ?? null,
          latency_ms: Math.max(0, Math.round(performance.now() - started)),
          estimated_usd: estimatedUsd,
          slide_count: Math.max(pages.size, failures.size), failed_slide_count: failures.size, retry_count: retries.length,
          retry_reasons: events.map(event => ({ ...event, page_number: pages.get(event.page_id) ?? null })),
        } }).abortSignal(AbortSignal.timeout(1500));
        if (error) throw error;
      } catch {
        // Do not retry a failed metrics write or expose the question, provider response or credentials.
        console.warn('AI_TRACE_WRITE_UNAVAILABLE');
      }
    },
  };
}
export type AiTrace = ReturnType<typeof startAiTrace>;
