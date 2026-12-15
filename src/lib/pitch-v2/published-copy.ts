import { cleanPitchText, isPitchContactHeader } from './intake';
import { isSensitivePitchField, redactedPitchFragment } from './redaction';
import { hasRestrictedClientCopy, isRestrictedClientRecord, sanitizeForClientEdition, stripRestrictedSentences } from '../shared-intelligence/delivery/desensitization';
import { pitchSlideSchema, type PitchSlide } from './types';

function sensitiveLabel(value: unknown) {
  return typeof value === 'string' && (hasRestrictedClientCopy(value) || isSensitivePitchField(value) || isPitchContactHeader(value));
}

const structuralFields = new Set(['src', 'id', 'kind', 'variant', 'key', 'themeId', 'layoutId', 'parentId',
  'sourcePageIds', 'assetId', 'storagePath', 'uri', 'href', 'url', 'color', 'font', 'role', 'type']);

export function publicPitchComparison(slide: Extract<PitchSlide, { kind: 'comparison' }>) {
  const columns = slide.columns.filter(({ label, key }) => !sensitiveLabel(label) && !sensitiveLabel(key));
  if (!columns.length) return;
  const keys = new Set(columns.map(column => column.key));
  return { ...slide, columns, options: slide.options.filter(({ name }) => !sensitiveLabel(name)).map(option =>
    ({ ...option, values: Object.fromEntries(Object.entries(option.values).filter(([key]) => keys.has(key))) })) };
}

export function publicPitchDeckText(value: unknown, field?: string): unknown {
  if (typeof value === 'string') {
    if (!field || !structuralFields.has(field)) {
      const clean = cleanPitchText(value);
      if (clean.privateMaterial || clean.redactedContact) return clean.text || redactedPitchFragment;
    }
    return value;
  }
  if (Array.isArray(value)) return value.map(item => publicPitchDeckText(item, field));
  if (!value || typeof value !== 'object') return value;
  const record = value as Record<string, unknown>;

  const privateColumns = record.kind === 'table' && Array.isArray(record.columns) ? record.columns.map(sensitiveLabel) : [];
  const classified = [record.title, record.heading, record.label, record.name].some(sensitiveLabel);
  return Object.fromEntries(Object.entries(record).map(([key, item]) => {
    if (key === 'rows' && privateColumns.some(Boolean) && Array.isArray(item)) return [key, item.map(row =>
      Array.isArray(row) ? row.map((cell, column) => privateColumns[column] ? redactedPitchFragment : publicPitchDeckText(cell)) : row)];
    if (classified && ['value', 'body', 'text', 'detail', 'period', 'source'].includes(key)
      && (typeof item === 'string' || typeof item === 'number')) return [key, redactedPitchFragment];
    return [key, publicPitchDeckText(item, key)];
  }));
}

export function pitchSlideHasRestrictedData(slide: PitchSlide) {
  if (sensitiveLabel(slide.title) || isRestrictedClientRecord(slide)) return true;
  if (slide.kind === 'chart-insight') {
    return [slide.chart.xAxis?.name, slide.chart.size?.name, slide.chart.changes?.name, slide.chart.budgetLabel].some(sensitiveLabel)
      || slide.chart.series.some(series => sensitiveLabel(series.name)) || slide.chart.categories.some(sensitiveLabel);
  }
  if (slide.kind === 'cost-waterfall') return [slide.start.label, slide.endLabel, ...slide.adjustments.map(item => item.label)].some(sensitiveLabel);
  return false;
}

export function hasRestrictedPublishedPitchCopy(value: unknown) {
  return JSON.stringify(publicPitchDeckText(value)) !== JSON.stringify(value);
}

export function publicClientPitchText(value: string): string | undefined {
  const legacy = cleanPitchText(value);
  if (legacy.redactedContact || (legacy.privateMaterial && /[\r\n]/.test(value))) return;
  const clean = stripRestrictedSentences(value, unsafeClientCopy);
  if (!clean || unsafeClientCopy(clean) || hasRestrictedPublishedPitchCopy(clean)) return;
  // An explicit confidentiality label can cover the whole line. Only keep
  // text that also survives the baseline confidentiality pass.
  if (legacy.privateMaterial && legacy.text.replace(/〔已遮蔽〕[。；;！？!?]*/g, '').trim() !== clean) return;
  return clean;
}

// Columns and their numeric values travel together. Unknown draft columns cannot
// add fields to the customer edition.
const clientComparisonFields = new Set(['market', 'submarket', 'district', 'rent', 'ask', 'rentPerSqm',
  'vacancy', 'vacancyRate', 'area', 'totalArea', 'availableArea', 'netEffectiveRent', 'grade', 'quarter', 'management',
  'managementFee', 'handover', 'delivery', 'standardFloorArea', 'clearHeight', 'height', 'floors', 'parking', 'metro',
  'transport', 'address', 'fitout', 'term', 'termMonths', 'rentFree', 'rentFreeMonths', 'availability']);

export function publicClientPitchSlide(slide: PitchSlide): PitchSlide | undefined {
  if (slide.kind === 'stacking-plan') return;
  const title = slide.kind === 'cover' || slide.kind === 'freeform' ? publicClientPitchText(slide.title) : slide.title;
  if (!title || pitchSlideHasRestrictedData({ ...slide, title })) return;
  const page = { ...slide, title };
  delete page.speakerNotes;
  delete page.sourceNote;
  if (page.subtitle) {
    const subtitle = publicClientPitchText(page.subtitle);
    if (subtitle) page.subtitle = subtitle;
    else delete page.subtitle;
  }
  if (page.kind === 'cover' && page.meta) {
    const meta = page.meta.flatMap(item => {
      if (sensitiveLabel(item.label) || isRestrictedClientRecord(item)) return [];
      const value = publicClientPitchText(item.value);
      if (!value) return [];
      const projected = { ...item, value };
      return unsafeClientCopy(projected) || hasRestrictedPublishedPitchCopy(projected) ? [] : [projected];
    });
    if (meta.length) page.meta = meta;
    else delete page.meta;
  }
  let visible: unknown = page;
  if (slide.kind === 'freeform') {
    const sections = slide.sections.flatMap(section => {
      if (sensitiveLabel(section.heading) || isRestrictedClientRecord(section)) return [];
      const body = publicClientPitchText(section.body);
      if (!body) return [];
      const projected = { ...section, body };
      return unsafeClientCopy(projected) || hasRestrictedPublishedPitchCopy(projected) ? [] : [projected];
    });
    visible = { ...page, sections };
  }
  if (slide.kind === 'comparison') {
    const columns = slide.columns.filter(({ key, label, commentary }) =>
      clientComparisonFields.has(key) && !commentary && !sensitiveLabel(label));
    const keys = new Set(columns.map(column => column.key));
    const options = slide.options.flatMap(option => {
      if (sensitiveLabel(option.name) || isRestrictedClientRecord(option)) return [];
      const values: [string, string | number][] = [];
      for (const [key, value] of Object.entries(option.values)) {
        if (!keys.has(key)) continue;
        const clean = typeof value === 'string' ? publicClientPitchText(value) : value;
        if (clean === undefined) return [];
        values.push([key, clean]);
      }
      return [{ name: option.name, recommended: option.recommended, values: Object.fromEntries(values) }];
    });
    if (!columns.length || !options.length) return;
    visible = { ...page, columns, options };
  }

  const safe = pitchSlideSchema.safeParse(sanitizeForClientEdition(visible));
  if (!safe.success || unsafeClientCopy(safe.data) || hasRestrictedPublishedPitchCopy(safe.data)) return;
  return safe.data;
}

// Reject unresolved private markers even if their display text was already masked.
export function unsafeClientCopy(value: unknown): boolean {
  if (typeof value === 'string') {
    const plain = value.normalize('NFKC').replace(/[\p{Cf}*_`]/gu, '');
    return hasRestrictedClientCopy(value) || /底\s*价|内部口播|内部备注|受限租户|租户(?:名单|名称|明细)|restricted\s+tenant|tenant\s+(?:list|names?|details?)\b|保密原文|〔已遮蔽〕|\{\{\s*REDACTED|\b(?:confidential price|reservation price|internal only)\b|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?<!\d)1[3-9](?:[ -]?\d){9}(?!\d)|(?<!\d)\d{17}[\dX](?!\d)/iu.test(plain);
  }
  return Boolean(value && typeof value === 'object' && Object.entries(value).some(([key, child]) =>
    !['id', 'src', 'color', 'palette', 'sourcePageIds'].includes(key) && unsafeClientCopy(child)));
}
