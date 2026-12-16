import { hasOfficialPitchWording, normalizePitchSlideSource } from './provenance';
import { localizePitchContent } from './localized-copy';
import { PITCH_EVIDENCE_PAGE_ID } from './evidence-contract';
import { PITCH_COMPACT_HANDOFF_PAGE_ID, type PitchOutlinePlan } from './outline-types';
import type { ResolvedPitchHandoff } from './server-handoff';
import type { PitchDeck, PitchSlide } from './types';

const handoffId = (id: string) => id.startsWith('handoff-reference-');

function compactHandoffContent(page: PitchSlide) {
  const attribution = { title: page.title, subtitle: page.subtitle, provenance: page.provenance, sourceNote: page.sourceNote, sourcePeriods: page.sourcePeriods,
    sourceKind: page.sourceKind };
  if (page.kind === 'comparison') return { ...attribution, kind: page.kind,
    rowHeading: page.rowHeading, columns: page.columns, options: page.options };
  if (page.kind === 'chart-insight') return { ...attribution, kind: page.kind,
    chart: page.chart, insights: page.insights, metrics: page.metrics };
}

function contentKey(page: PitchSlide) {
  return JSON.stringify(compactHandoffContent(page), (_, field) => field && typeof field === 'object' && !Array.isArray(field)
    ? Object.fromEntries(Object.keys(field).sort().map(key => [key, field[key]])) : field);
}

/** Revalidate one source projection, including the display and receipt IDs that refer to it. */
export function assertHandoffReplay(plan: PitchOutlinePlan, current: ResolvedPitchHandoff | undefined, deck?: PitchDeck,
  { signedPageIds, requireCompleteSelection }: { signedPageIds?: readonly string[]; requireCompleteSelection?: boolean } = {}) {
  const planned = new Set(plan.slides.filter(page => page.handoffEvidence || handoffId(page.id)).map(page => page.id));
  const visible = deck?.slides.filter(page => handoffId(page.id) || planned.has(page.id)) ?? [];
  const ids = [...planned, ...visible.map(page => page.id), ...signedPageIds ?? []];
  const fingerprint = plan.handoffFingerprint;
  if (!ids.length && !fingerprint && !deck?.handoffFingerprint) return;
  if (!current || !fingerprint || deck && deck.handoffFingerprint !== fingerprint) throw new Error('PITCH_HANDOFF_CHANGED');
  const compact = fingerprint === current.compactFingerprint;
  const pages = compact ? current.compactPages
    : fingerprint === current.fingerprint || fingerprint === current.compatibleFingerprint ? current.pages : undefined;
  const byId = new Map(pages?.map(page => [page.id, page]));
  const signed = signedPageIds && new Set(signedPageIds);
  if (!pages || ids.some(id => !byId.has(id) || id.startsWith(PITCH_COMPACT_HANDOFF_PAGE_ID) !== compact)
    || signed && [...planned, ...visible.map(page => page.id)].some(id => !signed.has(id))
    || compact && requireCompleteSelection && (!signed || signed.size !== visible.length)) {
    throw new Error('PITCH_HANDOFF_CHANGED');
  }
  if (compact && deck && visible.some(page => {
    const draft = plan.slides.find(item => item.id === page.id && item.handoffEvidence);
    const original = byId.get(page.id)!;
    const source = normalizePitchSlideSource(draft ? { ...original, title: draft.title,
      ...(draft.manualPurpose && { subtitle: draft.purpose }) } : original, deck.language);
    const expected = normalizePitchSlideSource(localizePitchContent(source, deck.language), deck.language);
    const key = contentKey(expected);
    return !key || key !== contentKey(page);
  })) throw new Error('PITCH_HANDOFF_CHANGED');
}

export function isPinnedPitchSourcePage(page: PitchSlide) {
  return Boolean(handoffId(page.id) || page.id.startsWith(PITCH_EVIDENCE_PAGE_ID) || page.id === 'ai-reference' || (page.kind === 'stacking-plan' &&
    (page.stackingReference || /楼层销控来源快照|floor availability snapshot/i.test(page.sourceNote ?? ''))));
}

export function hasRestrictedPitchPage(deck: PitchDeck) {
  return deck.slides.some(isPinnedPitchSourcePage);
}

export function pitchBuildingEvidenceNames(deck: PitchDeck) {
  return [...new Set(deck.slides.flatMap(page => {
    if (handoffId(page.id)) return [];
    const published = page.sourceKind === 'building' && page.provenance === 'official_locked'
      || !page.provenance && hasOfficialPitchWording(page.sourceNote ?? '');
    if (page.kind === 'comparison' && (published || !page.provenance && page.options.some(option =>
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
  return deck.slides.some(page => page.sourceKind === 'market'
    || !page.provenance && /高力国际北京写字楼正式季度统计|高力正式季度统计|Colliers Beijing office data|Colliers market statistics/i
      .test(page.sourceNote ?? ''));
}

export function requiresPitchSourceReplay(deck: PitchDeck) {
  return !!(deck.sourceReceipt || deck.handoffFingerprint || deck.restrictedSource || hasRestrictedPitchPage(deck)
    || deck.sourceRecordId || deck.slides.some(page => page.sourceRecordId || page.provenance === 'official_locked')
    || pitchBuildingEvidenceNames(deck).length || pitchDisplayedEvidenceTopics(deck).length || hasPitchMarketEvidence(deck));
}
