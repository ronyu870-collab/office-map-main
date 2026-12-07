import type { PitchOutlinePlan } from './outline-types';
import type { ResolvedPitchHandoff } from './server-handoff';
import type { PitchDeck } from './types';

export function assertHandoffReplay(plan: PitchOutlinePlan, current: ResolvedPitchHandoff | undefined, deck?: PitchDeck) {
  const reviewPages = plan.slides.filter(page => page.handoffEvidence);
  if (!reviewPages.length && !plan.handoffFingerprint && !deck?.handoffFingerprint) return;
  if (!plan.handoffFingerprint || plan.handoffFingerprint !== current?.fingerprint
    || (deck && deck.handoffFingerprint !== plan.handoffFingerprint)
    || reviewPages.some(page => !current.pages.some(known => known.id === page.id))) {
    throw new Error('PITCH_HANDOFF_CHANGED');
  }
}
