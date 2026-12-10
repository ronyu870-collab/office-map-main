import { PITCH_EVIDENCE_PAGE_ID } from './evidence-contract';
import type { PitchOutlinePlan } from './outline-types';
import type { ResolvedPitchHandoff } from './server-handoff';
import type { PitchDeck, PitchSlide } from './types';

export function assertHandoffReplay(plan: PitchOutlinePlan, current: ResolvedPitchHandoff | undefined, deck?: PitchDeck) {
  const reviewPages = plan.slides.filter(page => page.handoffEvidence);
  if (!reviewPages.length && !plan.handoffFingerprint && !deck?.handoffFingerprint) return;
  if (!plan.handoffFingerprint || plan.handoffFingerprint !== current?.fingerprint
    || (deck && deck.handoffFingerprint !== plan.handoffFingerprint)
    || reviewPages.some(page => !current.pages.some(known => known.id === page.id))) {
    throw new Error('PITCH_HANDOFF_CHANGED');
  }
}

export function isPinnedPitchSourcePage(page: PitchSlide) {
  return Boolean(page.id.startsWith('handoff-reference-') || page.id.startsWith(PITCH_EVIDENCE_PAGE_ID) || page.id === 'ai-reference' || (page.kind === 'stacking-plan' &&
    (page.stackingReference || /楼层销控来源快照|floor availability snapshot/i.test(page.sourceNote ?? ''))));
}

export function hasRestrictedPitchPage(deck: PitchDeck) {
  return deck.slides.some(isPinnedPitchSourcePage);
}

export function pitchBuildingEvidenceNames(deck: PitchDeck) {
  return [...new Set(deck.slides.flatMap(page => {
    if (page.id.startsWith('handoff-reference-')) return [];
    const published = /高力国际正式季度数据|高力季度楼宇资料|Colliers (?:quarterly|building) data/i.test(page.sourceNote ?? '');
    if (page.kind === 'comparison' && (published || page.options.some(option =>
      typeof option.values.quarter === 'string' && /20\d\d[ -]Q[1-4]/i.test(option.values.quarter))))
      return page.options.map(option => option.name);
    if (!published) return [];
    if (page.kind === 'spotlight') return [page.buildingName];
    if (page.kind === 'property-gallery' || page.kind === 'dual-showcase' || page.kind === 'location-schematic')
      return page.properties.map(property => property.name);
    if (page.kind === 'cost-model') return page.candidates.map(candidate => candidate.buildingName);
    if (page.kind === 'project-highlights') return [page.projectName];
    return [];
  }))];
}

export function pitchDisplayedEvidenceTopics(deck: PitchDeck) {
  return deck.slides.flatMap<'transactions' | 'floors'>(page => {
    if (page.kind !== 'freeform' || !page.sourceNote
      || !page.sections.some(section => !/^(?:待补充依据|Evidence pending)/i.test(section.heading))) return [];
    if (/成交汇总|(?:transaction|deal) (?:summary|evidence)/i.test(page.sourceNote)) return ['transactions'];
    if (/楼层销控来源快照|floor availability snapshot/i.test(page.sourceNote)) return ['floors'];
    return [];
  });
}

export function hasPitchMarketEvidence(deck: PitchDeck) {
  return deck.slides.some(page => /高力国际北京写字楼正式季度统计|高力正式季度统计|Colliers Beijing office data|Colliers market statistics/i
    .test(page.sourceNote ?? ''));
}

export function requiresPitchSourceReplay(deck: PitchDeck) {
  return !!(deck.sourceReceipt || deck.handoffFingerprint || deck.restrictedSource || hasRestrictedPitchPage(deck)
    || deck.sourceRecordId || deck.slides.some(page => page.sourceRecordId)
    || pitchBuildingEvidenceNames(deck).length || pitchDisplayedEvidenceTopics(deck).length || hasPitchMarketEvidence(deck));
}
