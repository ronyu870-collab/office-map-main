import type { RefinePitchResult } from './refine';

export type PitchRefineProgress =
  | { type: 'stage'; stage: 'coordinator' | 'editing' | 'validation' }
  | { type: 'progress'; completed: number; total: number };

export type PitchRefineEvent = PitchRefineProgress
  | { type: 'done'; result: RefinePitchResult }
  | { type: 'error'; error: string; status: number; code?: string };
