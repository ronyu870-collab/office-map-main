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
  | { type: 'slide_writing'; slideId: string }
  | { type: 'slide_retrying'; slideId: string }
  | PitchSlideReady;

export type PitchGenerationEvent = PitchGenerationProgress
  | { type: 'done'; deck: PitchDeck; plan?: PitchOutlinePlan }
  | { type: 'error'; error: string; status: number; code?: string; recoverable: boolean };


export function isPitchFallbackBody(page: Pick<PitchSlide, 'kind' | 'locked'>) {
  return !page.locked && !['cover', 'agenda', 'chapter-divider', 'closing-contact'].includes(page.kind);
}

export function pitchFallbackPageIds(deck: PitchDeck): readonly string[] {
  const failed = new Set(deck.generation?.fallbackPageIds);
  return deck.slides.filter(page => page.generationStatus === 'failed' || failed.has(page.id) && isPitchFallbackBody(page)).map(({ id }) => id);
}
