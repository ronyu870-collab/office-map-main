import type { PitchDraft } from './draft-store';
import type { PitchOutlinePlan } from './outline-types';
import { PITCH_EVIDENCE_PAGE_ID } from './evidence-contract';

export const historicalFloorPagePrefix = 'historical-floors-';

// A saved source is repeated in the outline, the generation snapshot and the rendered deck.
// Drop whole pages so copied floor labels, notes and unpinned detail rows cannot survive.
export function withoutStackingData(draft: PitchDraft): PitchDraft {
  const plans = [draft.plan, draft.generatedFrom];
  const handoff = [draft, draft.interview?.prepared, ...plans].find(item => item?.handoff?.source.kind === 'stacking-plan')?.handoff;
  const removed = new Set<string>();
  for (const plan of plans) {
    for (const reference of plan?.retrievedEvidence ?? []) {
      if (reference.request.tool !== 'floor_availability') continue;
      const hash = reference.version.slice(0, 12);
      removed.add(PITCH_EVIDENCE_PAGE_ID + hash);
      removed.add(PITCH_EVIDENCE_PAGE_ID + 'refine-' + hash);
    }
    for (const page of plan?.slides ?? []) {
      if (page.kind === 'stacking-plan' || (handoff && page.handoffEvidence)) removed.add(page.id);
    }
  }
  const isStacking = (page: NonNullable<PitchDraft['deck']>['slides'][number]) =>
    page.kind === 'stacking-plan' || page.id.startsWith(historicalFloorPagePrefix)
      || (handoff && page.id.startsWith('handoff-reference-'))
      || /楼层销控来源快照|历史销控快照|floor availability snapshot|historical snapshot/i.test(page.sourceNote ?? '');
  for (const page of draft.deck?.slides ?? []) {
    if (isStacking(page)) removed.add(page.id);
  }
  if (!handoff && !removed.size) {
    return draft.regenerationCheckpoint?.deck.slides.some(isStacking) ? { ...draft, regenerationCheckpoint: undefined } : draft;
  }

  function cleanPlan(plan?: PitchOutlinePlan) {
    if (!plan) return;
    const slides = plan.slides.filter(page => !removed.has(page.id));
    if (!slides.length) return;
    return { ...plan, slides, ...(handoff && { handoff: undefined, handoffFingerprint: undefined }),
      retrievedEvidence: plan.retrievedEvidence?.filter(ref => ref.request.tool !== 'floor_availability') };
  }
  const plan = cleanPlan(draft.plan);
  const slides = draft.deck?.slides.filter(page => !removed.has(page.id));
  const deck = draft.deck && slides?.length ? { ...draft.deck, slides, sourceReceipt: undefined,
    ...(handoff && { handoffFingerprint: undefined }) } : undefined;
  const step = draft.step === 'deck' && !deck ? (plan ? 'outline' : 'brief')
    : (draft.step === 'deck' || draft.step === 'outline') && !plan ? 'brief' : draft.step;
  const building = handoff?.source.kind === 'stacking-plan' ? handoff.source.buildingId : undefined;
  const pins = draft.pinnedBuildingIds?.filter(id => id !== building);
  return { ...draft, step, plan, deck, generatedFrom: cleanPlan(draft.generatedFrom), regenerationCheckpoint: undefined, matchesPlan: false,
    ...(handoff && { handoff: undefined, pinnedBuildingIds: pins?.length ? pins : undefined }),
    interview: draft.interview && handoff ? { ...draft.interview, prepared: undefined } : draft.interview,
    slideCount: deck?.slides.length ?? plan?.slides.length ?? 0,
    activeSlideId: draft.activeSlideId && removed.has(draft.activeSlideId) ? deck?.slides[0]?.id : draft.activeSlideId,
    canvasInputs: draft.canvasInputs?.filter(input => !removed.has(input.slideId)),
    refineHistory: draft.refineHistory?.filter(turn => !removed.has(turn.slideId)) };
}
