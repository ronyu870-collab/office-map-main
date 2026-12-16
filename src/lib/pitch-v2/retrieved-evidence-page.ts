import { PITCH_EVIDENCE_PAGE_ID, type PitchEvidenceReference, type PitchRetrievedFact } from './evidence-contract';
import { pitchCopy, type PitchLanguage } from './locale';
import { englishPitchCopy, ensureEnglishPitchContent } from './localized-copy';
import type { PitchSlide } from './types';
import { normalizePitchSlideSource, quarterlyPitchSource } from './provenance';

const excerpt = (value: string, limit: number) => value.length > limit ? value.slice(0, limit - 1).trimEnd() + '…' : value;

export function pitchRetrievedEvidencePageId(reference: PitchEvidenceReference, refined = false) {
  return PITCH_EVIDENCE_PAGE_ID + (refined ? 'refine-' : '') + reference.version.slice(0, 12);
}

export function pitchRetrievedEvidencePage(reference: PitchEvidenceReference, facts: readonly PitchRetrievedFact[], language?: PitchLanguage,
  refined = false): Extract<PitchSlide, { kind: 'freeform' }> | undefined {
  const grouped = reference.request.tool === 'search_buildings' && reference.request.metrics && facts[0]?.subject
    && facts.every(fact => fact.subject === facts[0].subject && fact.period === facts[0].period && fact.provenance === facts[0].provenance);
  const selected = grouped ? [{ ...facts[0], label: '', value: facts.map(({ label, value }) => label + ' ' + value).join('；') }]
    : facts.slice(0, 2);
  if (!selected.length) return;
  const titles = {
    search_buildings: ['楼宇季度数据', 'Quarterly building data'],
    same_building_transactions: ['同楼成交实证', 'Comparable transactions'],
    floor_availability: ['楼层销控与单元状态', 'Floor availability'],
    quarterly_market: ['季度行情', 'Quarterly market data'],
    search_brochures: ['楼书要点', 'Building brochure findings'],
    search_research: ['正式研究观点', 'Research findings'],
  } as const;
  const [zh, en] = titles[reference.request.tool];
  const localizedPartialMarket = language === 'en' && reference.request.tool === 'quarterly_market'
    && selected.every(fact => fact.source.includes('部分楼宇'));
  const localize = (text: string) => localizedPartialMarket ? englishPitchCopy(text) ?? text : text;
  const sourceText = [...new Set(selected.map(({ source }) => source))].join('；');
  const note = excerpt(localizedPartialMarket ? ensureEnglishPitchContent({ sourceNote: sourceText }).sourceNote
    : sourceText, localizedPartialMarket ? 120 : 80);
  const kind = reference.request.tool === 'quarterly_market' ? 'market'
    : reference.request.tool === 'search_buildings' ? 'building' : undefined;
  return normalizePitchSlideSource({
    id: pitchRetrievedEvidencePageId(reference, refined), kind: 'freeform', variant: 'open-story',
    title: pitchCopy(language, zh, en),
    sections: selected.map(({ label, value, period, subject }) => ({
      heading: excerpt([subject, label].flatMap(text => text ? [localize(text)] : []).join(' · '), 80),
      body: excerpt([period, localize(value)].filter(Boolean).join(' · '), 160),
    })),
    ...(kind ? quarterlyPitchSource(selected.map(({ provenance, period }) => ({ provenance, quarterLabel: period })), language, kind, note)
      : { sourceNote: note }),
  }, language);
}

export function matchesRetrievedEvidencePage(page: PitchSlide, source: ReturnType<typeof pitchRetrievedEvidencePage>) {
  return matchesEvidenceContent(page, source) && page.sourceNote === source?.sourceNote && page.provenance === source?.provenance
    && page.sourceKind === source?.sourceKind && JSON.stringify(page.sourcePeriods) === JSON.stringify(source?.sourcePeriods);
}

function matchesEvidenceContent(page: PitchSlide, source: ReturnType<typeof pitchRetrievedEvidencePage>) {
  return Boolean(source && page.id === source.id && page.kind === 'freeform' && page.variant === source.variant
    && page.title === source.title
    && !page.subtitle && !page.images?.length
    && JSON.stringify(page.sections) === JSON.stringify(source.sections));
}

/** The source here must have been rebuilt from an authenticated evidence replay. */
export function refreshLegacyEvidencePage(page: PitchSlide, source: ReturnType<typeof pitchRetrievedEvidencePage>) {
  if (!source || page.provenance || page.sourceKind || page.sourcePeriods || !matchesEvidenceContent(page, source)) return;
  // Older document evidence used a 72-character attribution. Accept only the
  // exact truncation of the replayed source and render the current server copy.
  const legacyTruncation = source.sourceNote && page.sourceNote === excerpt(source.sourceNote, 72);
  if (source.sourceKind || legacyTruncation) {
    return { ...source, locked: page.locked, sourceRecordId: page.sourceRecordId, speakerNotes: page.speakerNotes };
  }
}
