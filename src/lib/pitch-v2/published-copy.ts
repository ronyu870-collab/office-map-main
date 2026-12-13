import { cleanPitchText, isPitchContactHeader } from './intake';
import { isSensitivePitchField, redactedPitchFragment } from './redaction';
import type { PitchSlide } from './types';

function sensitiveLabel(value: unknown) {
  return typeof value === 'string' && (isSensitivePitchField(value) || isPitchContactHeader(value));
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
  if (sensitiveLabel(slide.title)) return true;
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

// Reject unresolved private markers even if their display text was already masked.
export function unsafeClientCopy(value: unknown): boolean {
  if (typeof value === 'string') {
    const plain = value.normalize('NFKC').replace(/[\p{Cf}*_`]/gu, '');
    return /底\s*价|内部口播|内部备注|保密原文|〔已遮蔽〕|\{\{\s*REDACTED|\b(?:confidential price|reservation price|internal only)\b|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?<!\d)1[3-9](?:[ -]?\d){9}(?!\d)|(?<!\d)\d{17}[\dX](?!\d)/iu.test(plain);
  }
  return Boolean(value && typeof value === 'object' && Object.entries(value).some(([key, child]) =>
    !['id', 'src', 'color', 'palette', 'sourcePageIds'].includes(key) && unsafeClientCopy(child)));
}
