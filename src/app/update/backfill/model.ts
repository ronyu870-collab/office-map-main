import { QUARTERLY_REQUIRED_FIELDS as fields, getQuarterlyRowIssues } from '../quarterlyDataEntry';
import { BATCH_COLUMNS, parseQuarterlyTsv } from '../quarterlyBatch';

export { fields };
export type Period = { year: number; quarter: number };
export const prev = ({ year, quarter }: Period) =>
  quarter === 1 ? { year: year - 1, quarter: 4 } : { year, quarter: quarter - 1 };
export const periodName = (p: Period) => p.year + ' Q' + p.quarter;
export const categories = { GradeA: '甲级', GradeB: '乙级', BP: '产业园' };
export type Grade = keyof typeof categories;
export type Field = (typeof fields)[number];
export type EditableField = Field | 'total';
export type Patch = Partial<Record<EditableField, string>>;
export const editableFields = ['total', ...fields] as const;
export const comparisonPeriods = (period: Period) => {
  const last = prev(period);
  return [prev(prev(last)), prev(last), last].map(periodName);
};
export type Building = {
  id: string;
  name: string;
  category: Grade;
  area: string;
  assignee: string | null;
  owner: string | null;
  management: string | null;
  total: number | null;
  submission: string | number | null;
  values: Record<Field, number | null>;
  reference: Record<string, number | null> | null;
};
export const labels = {
  total: '总面积',
  ...Object.fromEntries(BATCH_COLUMNS.map((c) => [c.field, c.label])),
} as Record<EditableField, string>;
export const original = (b: Building, k: EditableField) => k === 'total' ? b.total : b.values[k];
export const effectiveArea = (b: Building, patch: Patch) => Number(patch.total ?? b.total);
export const missing = (row: Building) => fields.some((k) => row.values[k] == null);
export const version = (b: Building) => JSON.stringify([b.submission, b.total, ...fields.map((k) => b.values[k])]);
export type Drafts = Record<string, { version: string; patch: Patch }>;

function validationIssue(row: Building, patch: Patch): { field?: string; message: string } | undefined {
  const area = effectiveArea(row, patch);
  if (patch.total !== undefined && (!/^\d+(\.\d{1,2})?$/.test(patch.total) || area <= 0 || area > 999999999))
    return { field: 'total', message: '总面积须大于 0 且不超过 999,999,999 ㎡，最多两位小数' };
  if (!(area > 0)) return { message: '总面积待核实' };
  for (const k of fields) {
    const value = patch[k];
    if (value === undefined) continue;
    if (!/^\d+(\.\d{1,2})?$/.test(value) || Number(value) > 999999999)
      return { field: k, message: labels[k] + '请填非负数，最多两位小数' };
    if ((k === 'qQuote' || k === 'qProp') && !Number.isInteger(Number(value))) return { field: k, message: labels[k] + '请填整数' };
  }
  return getQuarterlyRowIssues({ ...row.values, ...patch }, area).find((i) => i.severity === 'error');
}

export function validate(row: Building, patch: Patch) {
  return validationIssue(row, patch)?.message;
}

export function changes(rows: Building[], drafts: Drafts, admin: boolean) {
  return rows.flatMap((row) => {
    const entry = drafts[row.id];
    if (!entry) return [];
    if (version(row) !== entry.version) throw Error(row.name + ' 数据已更新，请重新核对');
    const patch: Partial<Record<EditableField, number>> = {};
    if (entry.patch.total !== undefined) {
      if (!admin) throw Error(row.name + ' 仅管理员可更正总面积');
      if (Number(entry.patch.total) !== row.total) patch.total = Number(entry.patch.total);
    }
    const issue = validate(row, entry.patch);
    if (issue) throw Error(row.name + '　' + issue);
    for (const key of fields) {
      const v = entry.patch[key];
      if (v === undefined || row.values[key] === Number(v)) continue;
      if (!admin && row.values[key] != null) throw Error(row.name + ' 已有数据，不可覆盖');
      patch[key] = Number(v);
    }
    return Object.keys(patch).length
      ? [{ id: row.id, submission: row.submission, total: row.total, before: row.values, patch }]
      : [];
  });
}

// Import and paste can only fill empty cells, even for administrators.
export type FillRow = { row: Building; values: Patch; locations?: Partial<Record<Field, string>> };
export function fill(drafts: Drafts, list: FillRow[]) {
  const next = { ...drafts };
  let count = 0;
  for (const { row, values, locations } of list) {
    const patch = { ...next[row.id]?.patch };
    for (const k of fields) {
      const value = values[k]?.trim();
      if (!value || row.values[k] != null || patch[k] !== undefined) continue;
      patch[k] = value;
      count++;
    }
    const error = validationIssue(row, patch);
    if (error && Object.keys(patch).length) {
      // Only cite a source cell if this import supplied the offending value.
      const field = fields.find(k => k === error.field && patch[k] !== undefined && next[row.id]?.patch[k] === undefined);
      const location = field && locations?.[field];
      throw Error((location ? location + ' · ' : '') + row.name + '　' + error.message);
    }
    if (Object.keys(patch).length) next[row.id] = { version: version(row), patch };
  }
  if (!count) throw Error('没有可补录的空格，已有数据和草稿已跳过。');
  return { drafts: next, count };
}

export function paste(rows: Building[], start: number, field: Field, text: string, drafts: Drafts) {
  const offset = fields.indexOf(field);
  return fill(
    drafts,
    parseQuarterlyTsv(text).map((line, i) => {
      if (!rows[start + i] || offset + line.length > fields.length) throw Error('超出填报范围，请核对行数和列数。');
      return { row: rows[start + i], values: Object.fromEntries(line.map((v, j) => [fields[offset + j], v])) };
    }),
  );
}
