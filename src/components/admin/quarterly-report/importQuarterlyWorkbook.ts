import { createWorkbook, type Worksheet } from '@/src/lib/excel';
import { DEFAULT_SYSTEM_CONFIG, quarterlyAnomalies } from '@/src/lib/system-config/defaults';
import type { SystemConfig } from '@/src/lib/system-config/schema';
import { supabase } from '@/src/services/supabaseClient';
import { sendOverride, type OverrideReceipt } from '@/src/lib/drafts/quarterly';
import type { DraftDocument } from '@/src/lib/drafts/types';
import { masterConfirmation, stockMasterColumns, type MasterSource } from './quarterlyMasterPatch';
import { fetchAllSubmissionPages } from '../submissionReliability';
import { restoreQuarterlyNotes } from '@/src/app/update/quarterlyBatch';
import {
  buildQuarterlySubmissionPayload,
  getQuarterlyRowIssues,
  type QuarterlyDraftRow,
} from '@/src/app/update/quarterlyDataEntry';
import {
  FUTURE_EDITABLE_COLUMNS,
  SHEET_NAMES,
  STOCK_EDITABLE_COLUMNS,
  WORKBOOK_TEMPLATE_ID,
  type QuarterlyExportScope,
} from './workbook';
import { finite, previousPeriod, type Period } from './model';

export type ImportTab = 'GradeA' | 'GradeB' | 'BP';

export function importColumnMap() {
  return { template: WORKBOOK_TEMPLATE_ID, stock: STOCK_EDITABLE_COLUMNS, future: FUTURE_EDITABLE_COLUMNS };
}

export interface ParsedEditableRow {
  kind: 'stock' | 'future';
  id: string;
  expectedId: string | null;
  excelRowNumber: number;
  originals?: { owner?: string; property_management?: string };
  owner: string;
  property_management: string;
  asking_rent: string;
  management_fee: string;
  face_rent: string;
  rent_free_period: string;
  vacant_area: string;
  notes: string;
}

export interface ParsedQuarterlyWorkbook {
  template: string;
  scope: QuarterlyExportScope;
  year: number;
  quarter: number;
  capturedAt: string | null;
  stockRows: ParsedEditableRow[];
  futureRows: ParsedEditableRow[];
}

export interface LiveImportProject extends MasterSource {
  id: string;
  name: string;
  grade: string | null;
  submarket: string | null;
  total_area?: number | string | null;
  leasable_area?: number | string | null;
  owner?: string | null;
  property_management?: string | null;
  notes?: string | null;
}

export interface LiveImportSubmission {
  id: string;
  building_id?: string | null;
  future_supply_id?: string | null;
  created_at?: string | null;
  total_area?: number | string | null;
  asking_rent?: number | string | null;
  management_fee?: number | string | null;
  face_rent?: number | string | null;
  rent_free_period?: number | string | null;
  net_effective_rent?: number | string | null;
  vacant_area?: number | string | null;
  vacancy_rate?: number | string | null;
  owner?: string | null;
  property_management?: string | null;
  notes?: string | null;
}

export interface LiveImportPriorMetric {
  building_id: string;
  total_area?: number | string | null;
  net_effective_rent?: number | string | null;
  vacant_area?: number | string | null;
  vacancy_rate?: number | string | null;
  owner?: string | null;
}

export interface LiveImportState {
  stockProjects: LiveImportProject[];
  futureProjects: LiveImportProject[];
  stockSubmissions: LiveImportSubmission[];
  futureSubmissions: LiveImportSubmission[];
  priorMetrics: LiveImportPriorMetric[];
}

export interface ImportFieldDiff {
  field: keyof Omit<ParsedEditableRow, 'kind' | 'id' | 'expectedId' | 'excelRowNumber' | 'originals'>;
  label: string;
  before: string;
  after: string;
}

export interface ImportCandidateRow {
  key: string;
  kind: 'stock' | 'future';
  id: string;
  name: string;
  submarket: string;
  tab: ImportTab;
  excelRowNumber: number;
  isNewSubmission: boolean;
  conflict: boolean;
  baselineChanged?: boolean;
  liveExpectedId: string | null;
  master: ReturnType<typeof masterConfirmation>;
  exportedExpectedId: string | null;
  totalArea: number;
  diffs: ImportFieldDiff[];
  draft: QuarterlyDraftRow;
  computedRent: number | null;
  computedVacancyRate: number | null;
  errors: string[];
  warnings: string[];
  defaultSelected: boolean;
  priorMetric?: LiveImportPriorMetric;
  masterSource?: MasterSource;
}

export interface QuarterlyImportAnalysis {
  period: Period;
  scope: QuarterlyExportScope;
  capturedAt: string | null;
  scannedStock: number;
  scannedFuture: number;
  candidates: ImportCandidateRow[];
  skippedMissingCount: number;
  workbookId?: string;
}

// A workbook can easily exceed the 2 MiB JSONB limit once its derived preview
// and the final write command are combined. Persist the immutable small preview,
// or just the reviewed membership and master-field intent for large originals.
export type ImportReview = {
  analysis: QuarterlyImportAnalysis | null;
  index?: Array<[key: string, editOwner: boolean, editManagement: boolean, submission?: string | null,
    owner?: string | null, management?: string | null, version?: string | null, brochureVersion?: string | null]>;
};

export function importReviewIndex(rows: ImportCandidateRow[]): NonNullable<ImportReview['index']> {
  return rows.map(row => {
    const owner = row.diffs.some(diff => diff.field === 'owner');
    const management = row.diffs.some(diff => diff.field === 'property_management');
    return [row.key, owner, management, row.liveExpectedId,
      owner ? row.masterSource?.owner ?? '' : null, management ? row.masterSource?.property_management ?? '' : null,
      owner || management ? row.masterSource?.master_version ?? null : null,
      management ? row.masterSource?.brochures?.[0]?.master_version ?? null : null];
  });
}

export function reviewCheckpoint(analysis: QuarterlyImportAnalysis): ImportReview {
  if (analysis.candidates.length < 1250 && new TextEncoder().encode(JSON.stringify(analysis)).length < 640_000) {
    return { analysis };
  }
  return { analysis: null, index: importReviewIndex(analysis.candidates) };
}

// Recalculate the actual business command and its notice together. A correction
// or refreshed preview must not keep a stale owner, manager or brochure change.
export function withReviewedDiffs(row: ImportCandidateRow, diffs: ImportFieldDiff[]): ImportCandidateRow {
  const changes: Partial<Record<'owner' | 'property_management', string | null>> = {};
  for (const { field, before, after } of diffs) {
    if ((field === 'owner' || field === 'property_management') && !valuesEqual(before, after, false)) {
      changes[field] = after.trim() || null;
    }
  }
  const master = masterConfirmation(row.masterSource ?? {}, row.kind === 'future', changes);
  return { ...row, diffs, master };
}

export function recheckImportRows(fresh: ImportCandidateRow[], index: NonNullable<ImportReview['index']>): ImportCandidateRow[] {
  const allowed = new Map(index.map(([key, editOwner, editManagement, submission, owner, management, version, brochureVersion]) =>
    [key, { editOwner, editManagement, submission, owner, management, version, brochureVersion }]));
  return fresh.flatMap(row => {
    const previous = allowed.get(row.key);
    if (!previous) return [];
    // The original never authorises replacing a newly changed master default.
    const diffs = row.diffs.filter(({ field }) => field === 'owner' ? previous.editOwner
      : field === 'property_management' ? previous.editManagement : true);
    if (!diffs.length) return [];
    const changed = previous.submission !== row.liveExpectedId ||
      (previous.editOwner && previous.owner !== (row.masterSource?.owner ?? '')) ||
      (previous.editManagement && previous.management !== (row.masterSource?.property_management ?? '')) ||
      ((previous.editOwner || previous.editManagement) && (previous.version ?? null) !== (row.masterSource?.master_version ?? null)) ||
      (previous.editManagement && (previous.brochureVersion ?? null) !== (row.masterSource?.brochures?.[0]?.master_version ?? null));
    const checked = withReviewedDiffs(row, diffs);
    return changed ? [{ ...checked, defaultSelected: false, conflict: true, baselineChanged: true }] : [checked];
  });
}

const EDITABLE_FIELD_SPECS: readonly {
  key: ImportFieldDiff['field'];
  label: string;
  numeric: boolean;
}[] = [
  { key: 'asking_rent', label: '报价租金', numeric: true },
  { key: 'management_fee', label: '物业费', numeric: true },
  { key: 'face_rent', label: '表面租金', numeric: true },
  { key: 'rent_free_period', label: '免租期', numeric: true },
  { key: 'vacant_area', label: '空置面积', numeric: true },
  { key: 'owner', label: '业主', numeric: false },
  { key: 'property_management', label: '物业公司', numeric: false },
  { key: 'notes', label: '备注', numeric: false },
];

function categoryForGrade(grade: unknown): ImportTab {
  const value = String(grade ?? '').trim().toUpperCase();
  return value.includes('BP') || value === 'BUSINESS PARK' ? 'BP' : value.startsWith('B') ? 'GradeB' : 'GradeA';
}

function readCellText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? String(raw) : '';
  }
  if (typeof raw === 'string') return raw.trim();
  if (typeof raw === 'boolean') return raw ? 'TRUE' : 'FALSE';
  if (raw instanceof Date) return raw.toISOString();
  if (typeof raw === 'object') {
    if ('richText' in raw && Array.isArray((raw as { richText: { text?: string }[] }).richText)) {
      return (raw as { richText: { text?: string }[] }).richText.map(t => t.text ?? '').join('').trim();
    }
    if ('result' in raw) {
      return readCellText((raw as { result: unknown }).result);
    }
    if ('text' in raw && typeof (raw as { text?: unknown }).text === 'string') {
      return (raw as { text: string }).text.trim();
    }
  }
  return '';
}

function masterOriginalsReader(sheet: Worksheet, headerRow: number) {
  let owner: number | undefined;
  let property: number | undefined;
  sheet.getRow(headerRow).eachCell((cell, column) => {
    if (cell.value === '__orig_owner') owner = column;
    if (cell.value === '__orig_prop') property = column;
  });
  // A blank original is meaningful. Only missing headers fall back to the live comparison.
  return (row: ReturnType<Worksheet['getRow']>) => ({
    owner: owner ? readCellText(row.getCell(owner).value) : undefined,
    property_management: property ? readCellText(row.getCell(property).value) : undefined,
  });
}

function normalizeNumText(val: unknown): string {
  const n = finite(val);
  return n === null ? '' : String(n);
}

function valuesEqual(a: string, b: string, numeric: boolean): boolean {
  const ta = a.trim();
  const tb = b.trim();
  if (ta === tb) return true;
  if (!numeric) return false;
  if (!ta || !tb) return false;
  const na = Number(ta);
  const nb = Number(tb);
  if (!Number.isFinite(na) || !Number.isFinite(nb)) return false;
  return Math.abs(na - nb) <= 1e-6;
}

export async function parseQuarterlyWorkbook(buffer: ArrayBuffer | Uint8Array): Promise<ParsedQuarterlyWorkbook> {
  const workbook = createWorkbook();
  const loadBuf = buffer instanceof Uint8Array
    ? buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
    : buffer;
  await workbook.xlsx.load(loadBuf as ArrayBuffer);

  const baselineSheet = workbook.getWorksheet(SHEET_NAMES.baseline);
  if (!baselineSheet) {
    throw new Error('无法识别为本系统导出的季度总表，请先通过「导出总表」下载最新版表格后再编辑上传。');
  }

  const meta = new Map<string, string>();
  for (let r = 2; r <= Math.min(baselineSheet.rowCount, 12); r++) {
    const key = readCellText(baselineSheet.getCell(r, 15).value); // Col O
    const val = readCellText(baselineSheet.getCell(r, 16).value); // Col P
    if (key) meta.set(key, val);
  }

  const template = meta.get('template') ?? '';
  const year = Number(meta.get('year'));
  const quarter = Number(meta.get('quarter'));
  if (template !== WORKBOOK_TEMPLATE_ID || !Number.isInteger(year) || !Number.isInteger(quarter) || quarter < 1 || quarter > 4) {
    throw new Error('表格缺少版本校验信息或属于旧版模板，请先重新点击「导出总表」再编辑上传。');
  }

  const stockSheetAll = workbook.getWorksheet(SHEET_NAMES.stock);
  const stockSheetGradeA = workbook.getWorksheet(SHEET_NAMES.stockGradeA);
  const stockSheet = stockSheetAll ?? stockSheetGradeA;
  const futureSheet = workbook.getWorksheet(SHEET_NAMES.future);
  const rawScope = meta.get('scope');
  const scope: QuarterlyExportScope =
    rawScope === 'grade_a' || (!rawScope && !futureSheet && Boolean(stockSheetGradeA))
      ? 'grade_a'
      : 'all';

  const stockRows: ParsedEditableRow[] = [];
  if (stockSheet) {
    const readOriginals = masterOriginalsReader(stockSheet, 5);
    for (let r = 6; r <= stockSheet.rowCount; r++) {
      const row = stockSheet.getRow(r);
      const rowType = readCellText(row.getCell(STOCK_EDITABLE_COLUMNS.rowType).value);
      const id = readCellText(row.getCell(STOCK_EDITABLE_COLUMNS.buildingId).value);
      if (rowType === 'S' || rowType === 'E' || !id) continue;
      stockRows.push({
        kind: 'stock',
        id,
        expectedId: readCellText(row.getCell(STOCK_EDITABLE_COLUMNS.expectedId).value) || null,
        excelRowNumber: r,
        originals: readOriginals(row),
        owner: readCellText(row.getCell(STOCK_EDITABLE_COLUMNS.owner).value),
        property_management: readCellText(row.getCell(STOCK_EDITABLE_COLUMNS.property_management).value),
        asking_rent: readCellText(row.getCell(STOCK_EDITABLE_COLUMNS.asking_rent).value),
        management_fee: readCellText(row.getCell(STOCK_EDITABLE_COLUMNS.management_fee).value),
        face_rent: readCellText(row.getCell(STOCK_EDITABLE_COLUMNS.face_rent).value),
        rent_free_period: readCellText(row.getCell(STOCK_EDITABLE_COLUMNS.rent_free_period).value),
        vacant_area: readCellText(row.getCell(STOCK_EDITABLE_COLUMNS.vacant_area).value),
        notes: readCellText(row.getCell(STOCK_EDITABLE_COLUMNS.notes).value),
      });
    }
  }

  const futureRows: ParsedEditableRow[] = [];
  if (futureSheet) {
    const readOriginals = masterOriginalsReader(futureSheet, 13);
    for (let r = 14; r <= futureSheet.rowCount; r++) {
      const row = futureSheet.getRow(r);
      const id = readCellText(row.getCell(FUTURE_EDITABLE_COLUMNS.futureSupplyId).value);
      if (!id) continue;
      futureRows.push({
        kind: 'future',
        id,
        expectedId: readCellText(row.getCell(FUTURE_EDITABLE_COLUMNS.expectedId).value) || null,
        excelRowNumber: r,
        originals: readOriginals(row),
        owner: readCellText(row.getCell(FUTURE_EDITABLE_COLUMNS.owner).value),
        property_management: readCellText(row.getCell(FUTURE_EDITABLE_COLUMNS.property_management).value),
        asking_rent: readCellText(row.getCell(FUTURE_EDITABLE_COLUMNS.asking_rent).value),
        management_fee: readCellText(row.getCell(FUTURE_EDITABLE_COLUMNS.management_fee).value),
        face_rent: readCellText(row.getCell(FUTURE_EDITABLE_COLUMNS.face_rent).value),
        rent_free_period: readCellText(row.getCell(FUTURE_EDITABLE_COLUMNS.rent_free_period).value),
        vacant_area: readCellText(row.getCell(FUTURE_EDITABLE_COLUMNS.vacant_area).value),
        notes: readCellText(row.getCell(FUTURE_EDITABLE_COLUMNS.notes).value),
      });
    }
  }

  return {
    template,
    scope,
    year,
    quarter,
    capturedAt: meta.get('captured_at') || null,
    stockRows,
    futureRows,
  };
}

function buildLatestSubmissionMap(
  submissions: LiveImportSubmission[],
  idField: 'building_id' | 'future_supply_id',
): Map<string, LiveImportSubmission> {
  // Assumes submissions sorted newest-first, or sorts by created_at desc
  const sorted = [...submissions].sort((a, b) => {
    const ta = a.created_at ? Date.parse(a.created_at) : 0;
    const tb = b.created_at ? Date.parse(b.created_at) : 0;
    if (tb !== ta) return tb - ta;
    return String(b.id).localeCompare(String(a.id));
  });
  const map = new Map<string, LiveImportSubmission>();
  for (const s of sorted) {
    const pid = s[idField];
    if (pid && !map.has(pid)) map.set(pid, s);
  }
  return map;
}

export type ReviewCorrections = Record<string, Partial<Record<ImportFieldDiff['field'], string>>>;

export function diffQuarterlyWorkbook(
  parsed: ParsedQuarterlyWorkbook,
  live: LiveImportState,
  openPeriod: Period,
  config: SystemConfig = DEFAULT_SYSTEM_CONFIG,
  corrections: ReviewCorrections = {},
): QuarterlyImportAnalysis {
  if (parsed.year !== openPeriod.year || parsed.quarter !== openPeriod.quarter) {
    throw new Error(
      `这份表格是 ${parsed.year} Q${parsed.quarter} 的导出文件，只能导入到当前开放填报的 ${openPeriod.year} Q${openPeriod.quarter}。`,
    );
  }

  const stockById = new Map(live.stockProjects.map(p => [p.id, p]));
  const futureById = new Map(live.futureProjects.map(p => [p.id, p]));
  const latestStockSub = buildLatestSubmissionMap(live.stockSubmissions, 'building_id');
  const latestFutureSub = buildLatestSubmissionMap(live.futureSubmissions, 'future_supply_id');
  const priorMetricByBuilding = new Map(live.priorMetrics.map(m => [m.building_id, m]));

  const candidates: ImportCandidateRow[] = [];
  let skippedMissingCount = 0;

  const inspectRow = (source: ParsedEditableRow) => {
    // Apply reviewer edits before comparing to the live baseline. Otherwise a
    // new official value matching the spreadsheet can hide a corrected cell.
    const row = { ...source };
    const edits = corrections[source.kind + ':' + source.id];
    for (const { key } of EDITABLE_FIELD_SPECS) {
      const value = edits?.[key];
      if (typeof value === 'string') row[key] = value;
    }
    const isFuture = row.kind === 'future';
    const project = isFuture ? futureById.get(row.id) : stockById.get(row.id);
    if (!project) {
      skippedMissingCount++;
      return;
    }
    const latest = isFuture ? latestFutureSub.get(row.id) : latestStockSub.get(row.id);
    const prior = isFuture ? undefined : priorMetricByBuilding.get(row.id);

    const liveBaseline: Record<ImportFieldDiff['field'], string> = {
      asking_rent: normalizeNumText(latest?.asking_rent),
      management_fee: normalizeNumText(latest?.management_fee),
      face_rent: normalizeNumText(latest?.face_rent),
      rent_free_period: normalizeNumText(latest?.rent_free_period),
      vacant_area: normalizeNumText(latest?.vacant_area),
      owner: (latest?.owner || project.owner || '').trim(),
      property_management: (latest?.property_management || project.property_management || '').trim(),
      notes: (latest?.notes || (isFuture ? project.notes : '') || '').trim(),
    };

    const diffs: ImportFieldDiff[] = [];
    for (const spec of EDITABLE_FIELD_SPECS) {
      const before = liveBaseline[spec.key];
      const after = row[spec.key];
      if (spec.key === 'owner' || spec.key === 'property_management') {
        const original = row.originals?.[spec.key];
        if (original !== undefined && valuesEqual(original, after, false)) continue;
      }
      if (!valuesEqual(before, after, spec.numeric)) {
        diffs.push({
          field: spec.key,
          label: spec.label,
          before,
          after,
        });
      }
    }

    if (diffs.length === 0) return;

    const liveExpectedId = latest ? String(latest.id) : null;
    const conflict = (row.expectedId || null) !== liveExpectedId;

    const areaCandidates = [
      isFuture ? null : finite(project.leasable_area),
      finite(latest?.total_area),
      finite(prior?.total_area),
      finite(project.total_area),
    ];
    const totalArea = areaCandidates.find((v): v is number => v !== null && v > 0) ?? 0;

    const draft: QuarterlyDraftRow = {
      ...restoreQuarterlyNotes(row.notes),
      qQuote: row.asking_rent,
      qProp: row.management_fee,
      qFace: row.face_rent,
      qFree: row.rent_free_period,
      qVacArea: row.vacant_area,
      qOwner: row.owner,
      qPropMan: row.property_management,
    };

    const { errors, warnings, computedRent, computedVacancyRate } = validateReview(
      draft, totalArea, openPeriod, isFuture, prior, config,
    );

    candidates.push({
      key: `${row.kind}:${row.id}`,
      kind: row.kind,
      id: row.id,
      name: project.name,
      submarket: project.submarket?.trim() || '未分类',
      tab: categoryForGrade(project.grade),
      excelRowNumber: row.excelRowNumber,
      isNewSubmission: !latest,
      conflict,
      liveExpectedId,
      master: masterConfirmation(project, isFuture, {
        ...(diffs.some(d => d.field === 'owner') && { owner: row.owner.trim() || null }),
        ...(diffs.some(d => d.field === 'property_management') && { property_management: row.property_management.trim() || null }),
      }),
      exportedExpectedId: row.expectedId,
      totalArea,
      diffs,
      draft,
      computedRent,
      computedVacancyRate,
      errors,
      warnings,
      defaultSelected: errors.length === 0 && !conflict,
      priorMetric: prior,
      masterSource: {
        owner: project.owner ?? null, property_management: project.property_management ?? null,
        master_version: project.master_version, brochures: project.brochures,
      },
    });
  };

  for (const row of parsed.stockRows) inspectRow(row);
  for (const row of parsed.futureRows) inspectRow(row);

  return {
    period: { year: parsed.year, quarter: parsed.quarter },
    scope: parsed.scope,
    capturedAt: parsed.capturedAt,
    scannedStock: parsed.stockRows.length,
    scannedFuture: parsed.futureRows.length,
    candidates,
    skippedMissingCount,
  };
}

function validateReview(draft: QuarterlyDraftRow, totalArea: number, openPeriod: Period,
  isFuture: boolean, prior: LiveImportPriorMetric | undefined, config: SystemConfig) {
  const issues = getQuarterlyRowIssues(draft, totalArea);
  const errors = issues.filter(i => i.severity === 'error').map(i => i.message);
  const warnings: string[] = [];

  let computedRent: number | null = null;
  let computedVacancyRate: number | null = null;
  if (errors.length === 0) {
    try {
      const payload = buildQuarterlySubmissionPayload(draft, {
        userId: null,
        userName: '',
        year: openPeriod.year,
        quarter: openPeriod.quarter,
        totalArea,
      });
      computedRent = payload.net_effective_rent;
      computedVacancyRate = payload.vacancy_rate;
    } catch (err) {
      errors.push(err instanceof Error ? err.message : '数值格式无效');
    }
  }

  // QoQ anomaly check for stock buildings
  if (!isFuture && prior && errors.length === 0) {
    const priorRent = finite(prior.net_effective_rent);
    const rawPriorVac = finite(prior.vacancy_rate);
    const priorVacPct = rawPriorVac === null ? null : (rawPriorVac <= 1 ? rawPriorVac * 100 : rawPriorVac);
    const rentPct = computedRent !== null && priorRent !== null && priorRent > 0
      ? ((computedRent - priorRent) / priorRent) * 100
      : null;
    const vacPp = computedVacancyRate !== null && priorVacPct !== null
      ? computedVacancyRate - priorVacPct
      : null;
    const anomalies = quarterlyAnomalies(rentPct, vacPp, config.anomaly_thresholds);
    if (anomalies.rent && rentPct !== null) {
      warnings.push(`租金环比 ${rentPct >= 0 ? '+' : ''}${rentPct.toFixed(1)}%`);
    }
    if (anomalies.vacancy && vacPp !== null) {
      warnings.push(`空置率变化 ${vacPp >= 0 ? '+' : ''}${vacPp.toFixed(1)} pp`);
    }
  }

  return { errors, warnings, computedRent, computedVacancyRate };
}

const REVIEW_FIELDS = {
  asking_rent: 'qQuote', management_fee: 'qProp', face_rent: 'qFace', rent_free_period: 'qFree',
  vacant_area: 'qVacArea', owner: 'qOwner', property_management: 'qPropMan', notes: 'qRemark',
} as const;

export function reviseCandidate(row: ImportCandidateRow, field: ImportFieldDiff['field'], text: string,
  period: Period, config: SystemConfig = DEFAULT_SYSTEM_CONFIG): ImportCandidateRow {
  if (!row.diffs.some(diff => diff.field === field)) return row;
  const draft = { ...row.draft, [REVIEW_FIELDS[field]]: text };
  if (field === 'notes') {
    for (const key of Object.keys(draft)) if (key.startsWith('cellNote:')) delete draft[key];
    Object.assign(draft, restoreQuarterlyNotes(text));
  }
  const diffs = row.diffs.map(diff => diff.field === field ? { ...diff, after: text } : diff);
  const check = validateReview(draft, row.totalArea, period, row.kind === 'future', row.priorMetric, config);
  return { ...withReviewedDiffs(row, diffs), draft, ...check, defaultSelected: !check.errors.length && !row.conflict };
}

export async function loadLiveImportState(period: Period): Promise<LiveImportState> {
  const prev = previousPeriod(period);
  const [stockProjects, futureProjects, stockSubmissions, futureSubmissions, priorMetrics] = await Promise.all([
    fetchAllSubmissionPages<LiveImportProject>((from, to) =>
      supabase
        .from('buildings')
        .select(`id,name,grade,submarket,leasable_area,owner,property_management,${stockMasterColumns}`)
        .order('created_at', { referencedTable: 'brochures', ascending: false })
        .order('id', { referencedTable: 'brochures', ascending: false })
        .limit(1, { referencedTable: 'brochures' })
        .eq('is_active', true)
        .eq('project_type', 'stock')
        .eq('tracking_scope', 'tracked')
        .eq('quarterly_reporting_enabled', true)
        .order('id')
        .range(from, to),
    ),
    fetchAllSubmissionPages<LiveImportProject>((from, to) =>
      supabase
        .from('future_supplies')
        .select('id,name,grade,submarket,total_area,owner,property_management,master_version,notes')
        .not('is_entered_market', 'is', true)
        .eq('quarterly_reporting_enabled', true)
        .order('id')
        .range(from, to),
    ),
    fetchAllSubmissionPages<LiveImportSubmission>((from, to) =>
      supabase
        .from('quarterly_submissions')
        .select('*')
        .eq('record_year', period.year)
        .eq('record_quarter', period.quarter)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to),
    ),
    fetchAllSubmissionPages<LiveImportSubmission>((from, to) =>
      supabase
        .from('future_supply_submissions')
        .select('*')
        .eq('record_year', period.year)
        .eq('record_quarter', period.quarter)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to),
    ),
    fetchAllSubmissionPages<LiveImportPriorMetric>((from, to) =>
      supabase
        .from('building_metrics')
        .select('building_id,total_area,net_effective_rent,vacant_area,vacancy_rate')
        .eq('record_year', prev.year)
        .eq('record_quarter', prev.quarter)
        .order('building_id')
        .range(from, to),
    ).catch(() => [] as LiveImportPriorMetric[]),
  ]);

  return {
    stockProjects,
    futureProjects,
    stockSubmissions,
    futureSubmissions,
    priorMetrics,
  };
}

export async function analyzeQuarterlyWorkbookImport(
  file: File,
  openPeriod: Period,
  config: SystemConfig = DEFAULT_SYSTEM_CONFIG,
  corrections: ReviewCorrections = {},
): Promise<QuarterlyImportAnalysis> {
  const buffer = await file.arrayBuffer();
  const parsed = await parseQuarterlyWorkbook(buffer);
  if (parsed.year !== openPeriod.year || parsed.quarter !== openPeriod.quarter) {
    throw new Error(
      `这份表格是 ${parsed.year} Q${parsed.quarter} 的导出文件，只能导入到当前开放填报的 ${openPeriod.year} Q${openPeriod.quarter}。`,
    );
  }
  const live = await loadLiveImportState(openPeriod);
  const analysis = diffQuarterlyWorkbook(parsed, live, openPeriod, config, corrections);
  if (globalThis.crypto?.subtle) {
    const hash = await crypto.subtle.digest('SHA-256', buffer);
    analysis.workbookId = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
  }
  return analysis;
}

export async function commitQuarterlyImport(
  rows: ImportCandidateRow[],
  period: Period,
  reason: string,
  actorId?: string,
  onSaved?: (tab: ImportTab, rows: ImportCandidateRow[], id: string, receipt: OverrideReceipt) => void | Promise<void>,
  checkpoint?: (tab: ImportTab, body: string, final: boolean) => Promise<{ id: string; revision?: DraftDocument | null }>,
): Promise<{ savedCount: number }> {
  const validRows = rows.filter(r => r.errors.length === 0);
  if (validRows.length === 0) throw new Error('没有可提交的有效变更。');

  const tabs: ImportTab[] = ['GradeA', 'GradeB', 'BP'];
  const trimmedReason = reason.trim() || 'Excel 总表批量导入';
  let savedCount = 0;

  for (const tab of tabs) {
    const tabRows = validRows.filter(r => r.tab === tab);
    if (tabRows.length === 0) continue;
    let batch: ImportCandidateRow[] = [];
    let regularRows: Record<string, unknown>[] = [];
    let futureRows: Record<string, unknown>[] = [];
    let bytes = 0;
    const commit = async () => {
      const args = { p_year: period.year, p_quarter: period.quarter, p_tab: tab, p_regular_rows: regularRows,
        p_future_rows: futureRows, p_reason: trimmedReason };
      const final = savedCount + batch.length === validRows.length;
      const step = await checkpoint?.(tab, JSON.stringify(args), final);
      const requestId = step?.id ?? crypto.randomUUID();
      const receipt = await sendOverride(args, requestId, actorId, step?.revision, final);
      if (receipt?.regular_count !== regularRows.length || receipt.future_count !== futureRows.length) {
        throw new Error('导入数量未确认，请刷新核对。');
      }
      savedCount += batch.length;
      await onSaved?.(tab, batch, requestId, receipt);
      batch = []; regularRows = []; futureRows = []; bytes = 0;
    };

    for (const row of tabRows) {
      const payload = buildQuarterlySubmissionPayload(row.draft, {
        userId: null,
        userName: '',
        year: period.year,
        quarter: period.quarter,
        totalArea: row.totalArea,
      });
      const entry: Record<string, unknown> = {
        total_area: payload.total_area,
        vacant_area: payload.vacant_area,
        vacancy_rate: payload.vacancy_rate,
        asking_rent: payload.asking_rent,
        management_fee: payload.management_fee,
        face_rent: payload.face_rent,
        rent_free_period: payload.rent_free_period,
        net_effective_rent: payload.net_effective_rent,
        ...withReviewedDiffs(row, row.diffs).master.fields,
        notes: payload.notes,
        // Always lock against the latest live DB submission ID we just reviewed
        expected_id: row.liveExpectedId,
      };
      if ('owner' in entry || 'property_management' in entry) {
        entry.master = { before: {
          ...('owner' in entry && { owner: row.masterSource?.owner ?? '' }),
          ...('property_management' in entry && { property_management: row.masterSource?.property_management ?? '' }),
        } };
      }
      const command = row.kind === 'future' ? { ...entry, future_supply_id: row.id } : { ...entry, building_id: row.id };
      const size = new TextEncoder().encode(JSON.stringify(command)).length;
      if (batch.length && bytes + size > 460_000) await commit();
      bytes += size;
      batch.push(row);
      (row.kind === 'future' ? futureRows : regularRows).push(command);
    }
    await commit();
  }

  return { savedCount };
}
