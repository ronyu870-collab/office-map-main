import { z } from 'zod';
import type { PitchLanguage } from './locale';
import type { PitchSlide } from './types';
import type { PitchScenario } from './scenarios';

const summary = z.string().trim().min(1).max(150);
const work = z.strictObject({ index: z.number().int().nonnegative(), role: summary, avoid: summary.optional() });

export const deckEditGuideSchema = z.strictObject({
  audienceFocus: summary,
  terminology: z.array(summary).max(10),
  pages: z.array(work).max(120).refine(pages => new Set(pages.map(page => page.index)).size === pages.length),
});

export type DeckEditGuide = z.infer<typeof deckEditGuideSchema>;
type SlideSummary = { index: number; kind: PitchSlide['kind']; title: string; point?: string; protected: boolean };

export type PitchRefineCoordinator = (input: {
  instruction: string;
  language?: PitchLanguage;
  scenario?: PitchScenario;
  audience?: string;
  pages: SlideSummary[];
  signal?: AbortSignal;
}) => Promise<unknown>;

export async function makeDeckEditGuide(input: Parameters<PitchRefineCoordinator>[0], coordinator?: PitchRefineCoordinator) {
  const result = await coordinator?.(input);
  input.signal?.throwIfAborted();
  const guide = deckEditGuideSchema.safeParse(result);
  const eligible = new Set(input.pages.filter(page => !page.protected).map(page => page.index));
  if (coordinator && (!guide.success || guide.data.pages.length !== eligible.size
    || guide.data.pages.some(page => !eligible.has(page.index)))) return;
  return guide.data ?? {
    audienceFocus: input.instruction.slice(0, 150), terminology: [],
    pages: input.pages.filter(page => !page.protected).map(page => ({ index: page.index, role: page.title, avoid: undefined })),
  };
}

export async function runPitchRefineWorkers<T>(count: number, run: (index: number) => Promise<T | undefined>, signal?: AbortSignal) {
  const results: T[] = [];
  let cursor = 0;
  let failed = false;
  const worker = async () => {
    for (; !failed && cursor < count;) {
      signal?.throwIfAborted();
      const index = cursor++;
      const value = await run(index);
      if (value === undefined) failed = true;
      else results[index] = value;
    }
  };
  await Promise.all(Array.from({ length: Math.min(count, 3) }, worker));
  signal?.throwIfAborted();
  return failed ? undefined : results;
}
