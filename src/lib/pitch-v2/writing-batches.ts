import { publicPitchModelText } from './model-input';
import type { PitchOutlinePlan } from './outline-types';

export const pitchWriteFailureCodes = ['timeout', 'json_parse', 'schema_invalid', 'fact_guard_rejected', 'model_unavailable'] as const;
export type PitchWriteFailureCode = typeof pitchWriteFailureCodes[number];
export class PitchWriteError extends Error {
  constructor(readonly code: PitchWriteFailureCode) { super(code); }
}

export function pitchWriteFailure(error: unknown): PitchWriteFailureCode {
  if (error instanceof PitchWriteError) return error.code;
  if (error instanceof SyntaxError) return 'json_parse';
  if (error instanceof Error && (error.name === 'TimeoutError' || /\btimed?\s*out\b/i.test(error.message))) return 'timeout';
  return 'model_unavailable';
}

export type DeckStorylineContext = {
  claim: string; audience?: string; tone?: PitchOutlinePlan['tone'];
  sequence: { id: string; title: string }[];
  transitions: { id: string; previous?: string; next?: string }[];
};

export function deckStorylineContext(plan: Pick<PitchOutlinePlan, 'slides' | 'clientSummary' | 'tone' | 'intake'>, ids: string[]): DeckStorylineContext {
  const clean = (text: string, max = 52) => publicPitchModelText(text).replace(/\s+/gu, ' ').slice(0, max);
  const sequence = plan.slides.map(({ id, title }) => ({ id, title: clean(title) }));
  return {
    claim: clean(plan.clientSummary, 280), tone: plan.tone,
    audience: clean(plan.intake?.answers.find(({ id }) => /^(?:general-)?audience$/.test(id))?.value ?? '', 120) || undefined,
    sequence,
    transitions: ids.flatMap(id => {
      const index = plan.slides.findIndex(page => page.id === id);
      if (index === -1) return [];
      const summary = (offset: number) => {
        const neighbor = plan.slides[index + offset];
        return neighbor && clean(neighbor.coreClaim || neighbor.purpose || neighbor.title, 120);
      };
      return [{ id, previous: summary(-1), next: summary(1) }];
    }),
  };
}

export function deepPitchPage(kind: string, purpose = '') {
  return /^(?:cost-waterfall|decision-matrix|matrix-2x2|workstream-roadmap|layered-architecture|scenario-options)$/.test(kind)
    || /财务分析|财务复盘|预算差额|战略取舍|financial analysis|strategic trade.off/i.test(purpose);
}

export function pitchPageBatches<T>(pages: readonly T[], related: (previous: T, next: T) => boolean = () => true) {
  const groups: T[][] = [];
  for (const page of pages) {
    const group = groups.at(-1);
    if (!group || group.length === 3 || !related(group.at(-1)!, page)) groups.push([page]);
    else group.push(page);
  }
  return groups;
}

function abortable<T>(signal: AbortSignal, perform: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    Promise.resolve().then(() => { signal.throwIfAborted(); return perform(); })
      .then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}

export async function runPitchWritingBatches<T>(groups: T[][], {
  signal, deep, attempt, complete, onStart, onRetry, retryable = () => true,
}: {
  signal?: AbortSignal;
  deep: (page: T) => boolean;
  retryable?: (page: T) => boolean;
  onStart?: (page: T) => void | Promise<void>;
  onRetry?: (page: T, reason: PitchWriteFailureCode) => void | Promise<void>;
  attempt: (pages: T[], signal: AbortSignal, deep: boolean, retry?: PitchWriteFailureCode) => Promise<Map<T, PitchWriteFailureCode>>;
  complete: (page: T, failure?: PitchWriteFailureCode) => void | Promise<void>;
}) {
  const budget = AbortSignal.timeout(78_000);
  let next = 0;
  async function run(pages: T[], retry?: PitchWriteFailureCode) {
    signal?.throwIfAborted();
    const isDeep = pages.some(deep);
    const deadline = AbortSignal.any([budget, AbortSignal.timeout(isDeep ? 18_000 : 12_000), ...(signal ? [signal] : [])]);
    try { return await abortable(deadline, () => attempt(pages, deadline, isDeep, retry)); }
    catch (error) {
      signal?.throwIfAborted();
      return new Map(pages.map(page => [page, pitchWriteFailure(error)]));
    }
  }
  async function worker() {
    while (next < groups.length) {
      signal?.throwIfAborted();
      const group = groups[next++];
      await Promise.all(group.filter(retryable).map(page => onStart?.(page)));
      const failures = await run(group);
      for (const page of group) if (!failures.has(page) || !retryable(page)) await complete(page);
      for (const [page, failure] of failures) {
        if (!retryable(page)) continue;
        signal?.throwIfAborted();
        await onRetry?.(page, failure);
        const retried = await run([page], failure);
        await complete(page, retried.get(page));
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, groups.length) }, worker));
}
