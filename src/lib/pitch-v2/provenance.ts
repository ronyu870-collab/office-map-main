import { pitchCopy, type PitchLanguage } from './locale';
import type { PitchDataProvenance, PitchSlide } from './types';

const labels: Record<PitchDataProvenance, readonly [string, string]> = {
  official_locked: ['高力国际正式季度数据', 'Colliers Official Quarterly Data'],
  user_quote: ['用户输入报价', 'User-provided quotes'],
  simulated: ['模拟/测算数据', 'Simulated / estimated data'],
  unverified: ['参考口径（非正式季度库）', 'Reference figures (outside the official quarterly dataset)'],
};

type QuarterlySource = { provenance?: PitchDataProvenance; quarterLabel?: string };
type PageSource = Pick<PitchSlide, 'provenance' | 'sourcePeriods' | 'sourceKind' | 'sourceNote'>;

const officialWording = /高力(?:国际)?(?:北京写字楼)?正式季度(?:数据|统计|行情)|高力季度楼宇资料|Colliers\s+(?:official\s+)?quarterly\s+(?:office\s+)?(?:data|statistics)|Colliers (?:building data|market statistics|Beijing office data)/iu;
export const hasOfficialPitchWording = (text: string) => officialWording.test(text);
const managedWording = new RegExp([officialWording.source, ...Object.values(labels).flat()
  .map(label => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))].join('|'), 'giu');

export function pitchProvenanceLabel(provenance: PitchDataProvenance, language?: PitchLanguage) {
  return pitchCopy(language, ...labels[provenance]);
}

export function combinePitchProvenance(sources: readonly (PitchDataProvenance | undefined)[]): PitchDataProvenance {
  if (sources.includes('simulated')) return 'simulated';
  if (sources.length && sources.every(source => source === 'official_locked')) return 'official_locked';
  if (sources.length && sources.every(source => source === 'official_locked' || source === 'user_quote')) return 'user_quote';
  return 'unverified';
}

export function pitchSourcePeriods(periods: readonly string[] = []) {
  return [...new Set(periods.flatMap(period => {
    const match = /^(\d{4})[- ]?Q([1-4])$/i.exec(period.trim());
    return match ? [`${match[1]}-Q${match[2]}`] : [];
  }))].sort().slice(0, 20);
}

function sourceSegments(value: string, periods: string[]) {
  return value.replaceAll(managedWording, '').split(/\s*[·•；;\n]\s*/)
    .flatMap(part => {
      const clean = part.trim().replace(/^[，,、/\s]+|[，,、/\s]+$/gu, '');
      const quarters = clean.split(/\s*[,、/]\s*/);
      return clean && !/^(?:来源|资料|Sources?)\s*[:：]?$/iu.test(clean) && !quarters.every(item => {
        const normalized = pitchSourcePeriods([item])[0];
        return normalized && periods.includes(normalized);
      }) ? [clean] : [];
    });
}

export function formatPitchSourceNote(source: PageSource, language?: PitchLanguage) {
  const note = source.sourceNote ?? '';
  const provenance = source.provenance ?? (hasOfficialPitchWording(note) ? 'unverified' : undefined);
  if (!provenance) return source.sourceNote;
  const periods = pitchSourcePeriods(source.sourcePeriods);
  const range = periods.length > 2 ? `${periods[0]}–${periods.at(-1)}` :
    periods.join(language === 'en' ? ', ' : '、');
  const details = sourceSegments(note, periods).filter(part => part !== range);
  return [pitchProvenanceLabel(provenance, language), range, ...details].filter(Boolean).join(' · ');
}

export function quarterlyPitchSource(sources: readonly QuarterlySource[], language?: PitchLanguage,
  sourceKind?: PageSource['sourceKind'], sourceNote?: string): PageSource {
  if (!sources.length) return { sourceNote };
  const source = {
    provenance: combinePitchProvenance(sources.map(item => item.provenance)),
    sourcePeriods: pitchSourcePeriods(sources.flatMap(item => item.quarterLabel ?? [])),
    sourceKind,
    sourceNote,
  };
  return { ...source, sourceNote: formatPitchSourceNote(source, language) };
}

export function normalizePitchSourceCopy(text: string, provenance?: PitchDataProvenance, language?: PitchLanguage) {
  return provenance === 'official_locked' || !hasOfficialPitchWording(text) ? text
    : text.replaceAll(new RegExp(officialWording.source, 'giu'), pitchProvenanceLabel(provenance ?? 'unverified', language));
}

const spelledMetric = /租金|租价|报价|空置|管理费|物业费|均价|价格|租赁面积|面积|人民币|元|百分之|\b(?:rent|rental|price|rate|vacancy|area|fee|yuan|dollars?|percent|RMB|CNY|USD)\b/iu;
const hanAmount = /[零〇一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟]{2,}|[零〇一二两三四五六七八九十]\s*(?:元|块|成|折|倍|平米|平方米|个百分点)|百分之/u;
const englishAmount = /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million)\b/iu;

// A verified table does not verify a claim in its heading. Only accept numbers
// that identify the actual period or property here. Metric values remain in
// their server-built cells, which bind the subject, unit and measure together.
export function hasUnverifiedOfficialClaim(slide: PitchSlide) {
  if (slide.provenance !== 'official_locked') return false;
  const names = slide.kind === 'comparison' ? slide.options.map(option => option.name)
    : slide.kind === 'spotlight' ? [slide.buildingName]
    : slide.kind === 'dual-showcase' || slide.kind === 'property-gallery' ? slide.properties.map(item => item.name) : [];
  const periods = new Set(pitchSourcePeriods(slide.sourcePeriods));
  const copy = [slide.title, slide.subtitle];
  if (slide.kind === 'executive-summary') copy.push(slide.verdict, ...slide.rationale.map(item => item.body));
  if (slide.kind === 'kpi-showcase') copy.push(slide.conclusion);
  if (slide.kind === 'dual-showcase') copy.push(slide.takeaway);
  if (slide.kind === 'freeform' || slide.kind === 'key-points') {
    const notes = slide.kind === 'freeform' ? slide.sections : slide.points;
    for (const note of notes) if (/^(?:本页要点|Discussion point)/i.test(note.heading)) copy.push(note.body);
  }
  return copy.some(value => {
    if (!value) return false;
    let text = value.normalize('NFKC').replace(/[\p{Cf}*_]/gu, '');
    for (const name of names) {
      const label = name.normalize('NFKC').trim();
      if (/\p{L}/u.test(label) && /\p{N}/u.test(label)) text = text.replaceAll(label, ' ');
    }
    text = text.replace(/(?<!\d)(\d{4})[- ]?Q([1-4])(?!\d)/gi,
      (whole, year, quarter) => periods.has(year + '-Q' + quarter) ? ' ' : whole);
    text = text.replace(/(?<!\d)(\d{4})\s*年\s*第?([一二三四1-4])季度/gu, (whole, year, quarter: string) =>
      periods.has(year + '-Q' + (Number(quarter) || '一二三四'.indexOf(quarter) + 1)) ? ' ' : whole);
    return /\p{N}/u.test(text) || hanAmount.test(text) || spelledMetric.test(text) && englishAmount.test(text);
  });
}

export function normalizePitchSlideSource<T extends PitchSlide>(slide: T, language?: PitchLanguage): T {
  if (hasUnverifiedOfficialClaim(slide)) slide = { ...slide, provenance: 'unverified' };
  const sourceNote = formatPitchSourceNote(slide, language);
  if (slide.provenance === 'official_locked') {
    const speakerNotes = slide.speakerNotes && normalizePitchSourceCopy(slide.speakerNotes, undefined, language);
    return sourceNote === slide.sourceNote && speakerNotes === slide.speakerNotes ? slide : { ...slide, sourceNote, speakerNotes };
  }
  // Older drafts, model output and pasted copy can contain a textual source claim.
  // Preserve the content while replacing that claim at the presentation boundary.
  const visit = (value: unknown, key?: string): unknown => {
    if (typeof value === 'string') return key && ['id', 'src', 'sourceRecordId'].includes(key)
      ? value : normalizePitchSourceCopy(value, slide.provenance, language);
    if (Array.isArray(value)) {
      const items = value.map(item => visit(item, key));
      return items.some((item, index) => item !== value[index]) ? items : value;
    }
    if (value && typeof value === 'object') {
      const entries = Object.entries(value);
      const cleaned = entries.map(([name, item]) => [name, visit(item, name)] as const);
      return cleaned.some(([, item], index) => item !== entries[index][1]) ? Object.fromEntries(cleaned) : value;
    }
    return value;
  };
  // Canvas actions map media objects to edit paths by identity.
  const normalized = visit(slide) as T;
  return normalized === slide && sourceNote === slide.sourceNote ? slide : { ...normalized, sourceNote };
}
