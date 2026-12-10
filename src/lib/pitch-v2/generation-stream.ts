import type { PitchOutlinePlan } from './outline-types';
import type { PitchDeck, PitchSlide } from './types';

export type PitchGenerationOutline = Pick<PitchOutlinePlan, 'title' | 'themeId' | 'language' | 'scenario'> & {
  slides: Pick<PitchSlide, 'id' | 'title'>[];
};

export type PitchSlideReady = {
  type: 'slide_ready';
  index: number;
  slideId: string;
  afterSlideId?: string;
  total: number;
  slide: PitchSlide;
  source: 'ai' | 'structured';
  fallback: boolean;
};

export type PitchGenerationProgress =
  | { type: 'stage'; stage: 'evidence' }
  | { type: 'evidence_ready' }
  | { type: 'outline_ready'; outline: PitchGenerationOutline }
  | PitchSlideReady;

export type PitchGenerationEvent = PitchGenerationProgress
  | { type: 'done'; deck: PitchDeck; plan?: PitchOutlinePlan }
  | { type: 'error'; error: string; status: number; code?: string; recoverable: boolean };


export function pitchFallbackPageIds(deck: PitchDeck): readonly string[] {
  const generation = deck.generation;
  if (generation?.fallbackPageIds) return generation.fallbackPageIds;
  return generation?.fallback ? deck.slides.filter(page => generation.pageSources?.[page.id] !== 'ai').map(page => page.id) : [];
}
