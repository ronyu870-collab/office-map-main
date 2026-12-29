import { deriveVacancyPercentFromArea } from '@/src/lib/quarterly';
import { validArea, formatArea } from '@/src/app/update/quarterlyArea';
import { supabase } from '@/src/services/supabaseClient';
import { isSubmissionTime } from '@/src/lib/drafts/submissionTime';
import { adminSubmission } from '@/src/services/adminSubmission';
import type { SubmissionReceipt } from '@/src/app/update/quarterlySubmissionAttempt';
import { finite, snapshotLabel, type MetricRow, type Period, type SupplySubmission } from './model';

export type VersionEntityKind = 'stock' | 'future';
export type RestoreTab = 'GradeA' | 'GradeB' | 'BP';
export type VersionSubmissionRow = MetricRow | SupplySubmission;

export interface VersionFieldDiff {
  field: string;
  label: string;
  before: string;
  after: string;
}

export interface BuildingVersionHistoryBundle {
  kind: VersionEntityKind;
  entityId: string;
  projectName: string;
  tab: RestoreTab;
  masterArea: number;
  versions: VersionSubmissionRow[];
}

const FIELD_SPECS: readonly {
  field: keyof MetricRow;
  label: string;
  numeric: boolean;
  unit?: string;
  decimals?: number;
}[] = [
  { field: 'asking_rent', label: '报价租金', numeric: true, unit: ' 元/㎡/月', decimals: 1 },
  { field: 'management_fee', label: '物业费', numeric: true, unit: ' 元/㎡/月', decimals: 1 },
  { field: 'face_rent', label: '表面租金', numeric: true, unit: ' 元/㎡/月', decimals: 1 },
  { field: 'rent_free_period', label: '免租期', numeric: true, unit: ' 月', decimals: 1 },
  { field: 'net_effective_rent', label: '净有效租金', numeric: true, unit: ' 元/㎡/月', decimals: 1 },
  { field: 'vacant_area', label: '空置面积', numeric: true, unit: ' ㎡', decimals: 0 },
  { field: 'vacancy_rate', label: '空置率', numeric: true, unit: '%', decimals: 2 },
  { field: 'total_area', label: '总面积', numeric: true, unit: ' ㎡', decimals: 0 },
  { field: 'owner', label: '业主', numeric: false },
  { field: 'property_management', label: '物业公司', numeric: false },
  { field: 'notes', label: '备注', numeric: false },
];

export function restoreTabForGrade(grade: unknown): RestoreTab {
  const value = String(grade ?? '').trim().toUpperCase();
  return value.includes('BP') || value === 'BUSINESS PARK' ? 'BP' : value.startsWith('B') ? 'GradeB' : 'GradeA';
}

function formatFieldValue(raw: unknown, spec: (typeof FIELD_SPECS)[number]): string {
  if (spec.numeric) {
    const num = finite(raw);
    if (num === null) return '空';
    if (spec.field === 'total_area' && num > 0) return formatArea(num) + ' ㎡';
    const text = spec.decimals === 0
      ? Math.round(num).toLocaleString('zh-CN')
      : Number(num.toFixed(spec.decimals ?? 2)).toString();
    return `${text}${spec.unit ?? ''}`;
  }
  const text = String(raw ?? '').trim();
  return text || '空';
}

function rawValuesEqual(a: unknown, b: unknown, numeric: boolean): boolean {
  if (numeric) {
    const na = finite(a);
    const nb = finite(b);
    if (na === null && nb === null) return true;
    if (na === null || nb === null) return false;
    return Math.abs(na - nb) <= 1e-6;
  }
  return String(a ?? '').trim() === String(b ?? '').trim();
}

export function diffSubmissionVersions(
  currentLatest: VersionSubmissionRow,
  targetVersion: VersionSubmissionRow,
): VersionFieldDiff[] {
  const diffs: VersionFieldDiff[] = [];
  const currRecord = currentLatest as unknown as Record<string, unknown>;
  const targetRecord = targetVersion as unknown as Record<string, unknown>;
  for (const spec of FIELD_SPECS) {
    const beforeRaw = currRecord[spec.field];
    const afterRaw = targetRecord[spec.field];
    if (!rawValuesEqual(beforeRaw, afterRaw, spec.numeric)) {
      diffs.push({
        field: spec.field,
        label: spec.label,
        before: formatFieldValue(beforeRaw, spec),
        after: formatFieldValue(afterRaw, spec),
      });
    }
  }
  return diffs;
}

export function computeLatestRowIds(
  rows: readonly VersionSubmissionRow[],
  kind: VersionEntityKind,
): Set<string> {
  const bestByEntity = new Map<string, { id: string; ts: number; rawId: string }>();
  for (const row of rows) {
    const entityId = kind === 'future'
      ? (row as SupplySubmission).future_supply_id
      : (row as MetricRow).building_id;
    if (!entityId) continue;
    const rawId = String(row.id);
    const ts = row.created_at ? Date.parse(row.created_at) : 0;
    const prev = bestByEntity.get(entityId);
    if (!prev || ts > prev.ts || (ts === prev.ts && rawId.localeCompare(prev.rawId) > 0)) {
      bestByEntity.set(entityId, { id: rawId, ts, rawId });
    }
  }
  return new Set([...bestByEntity.values()].map(v => v.id));
}

export function previewRestore(kind: VersionEntityKind, target: VersionSubmissionRow, masterArea: number) {
  const historical = finite(target.total_area);
  const total = validArea(masterArea) || validArea(historical);
  if (kind === 'future' || !total) return { row: target, error: '' };
  const vacant = finite(target.vacant_area);
  if (vacant !== null && (vacant < 0 || vacant > total)) {
    const limit = masterArea > 0 ? '主档面积' : '历史总面积';
    const error = vacant < 0 ? '历史空置面积为负数，无法恢复。'
      : `历史空置面积 ${formatArea(vacant)} ㎡ 超过${limit} ${formatArea(total)} ㎡，无法恢复。`;
    return { row: target, error };
  }
  const rate = vacant !== null ? Number(deriveVacancyPercentFromArea(vacant, total).toFixed(2))
    : total === historical ? finite(target.vacancy_rate) : null;
  return { row: { ...target, total_area: total, vacancy_rate: rate }, error: '' };
}

export function buildRestoreOverrideRow(
  kind: VersionEntityKind,
  entityId: string,
  targetVersion: VersionSubmissionRow,
  currentLatestId: string | number,
  masterArea = 0,
): Record<string, unknown> {
  const { row, error } = previewRestore(kind, targetVersion, masterArea);
  if (error) throw new Error(error);
  const t = row as unknown as Record<string, unknown>;
  const numOrNull = (val: unknown) => {
    const n = finite(val);
    return n === null ? null : n;
  };
  const strOrNull = (val: unknown) => {
    const s = String(val ?? '').trim();
    return s || null;
  };
  return {
    [kind === 'future' ? 'future_supply_id' : 'building_id']: entityId,
    expected_id: String(currentLatestId),
    total_area: numOrNull(t.total_area),
    vacant_area: numOrNull(t.vacant_area),
    vacancy_rate: numOrNull(t.vacancy_rate),
    asking_rent: numOrNull(t.asking_rent),
    management_fee: numOrNull(t.management_fee),
    face_rent: numOrNull(t.face_rent),
    rent_free_period: numOrNull(t.rent_free_period),
    net_effective_rent: numOrNull(t.net_effective_rent),
    owner: strOrNull(t.owner),
    property_management: strOrNull(t.property_management),
    notes: strOrNull(t.notes),
  };
}

export function defaultRestoreReason(targetRow: VersionSubmissionRow, operatorName?: string): string {
  const stamp = targetRow.created_at ? snapshotLabel(targetRow.created_at) : '历史时间';
  const who = operatorName?.trim() || targetRow.actual_operator_name || targetRow.user_name || '';
  return who ? `恢复至 ${stamp} 历史版本（${who}）` : `恢复至 ${stamp} 历史版本`;
}

export async function loadBuildingVersionHistory(
  kind: VersionEntityKind,
  entityId: string,
  period: Period,
  fallbackName?: string,
): Promise<BuildingVersionHistoryBundle> {
  const projectTable = kind === 'future' ? 'future_supplies' : 'buildings';
  const submissionTable = kind === 'future' ? 'future_supply_submissions' : 'quarterly_submissions';
  const idColumn = kind === 'future' ? 'future_supply_id' : 'building_id';

  const [projectRes, versionsRes] = await Promise.all([
    supabase.from(projectTable).select(kind === 'stock' ? 'id, name, grade, leasable_area' : 'id, name, grade').eq('id', entityId).maybeSingle(),
    supabase
      .from(submissionTable)
      .select('*')
      .eq(idColumn, entityId)
      .eq('record_year', period.year)
      .eq('record_quarter', period.quarter)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(100),
  ]);

  if (projectRes.error) throw new Error(`读取项目信息失败：${projectRes.error.message}`);
  if (versionsRes.error) throw new Error(`读取历史版本失败：${versionsRes.error.message}`);

  const project = projectRes.data as { id: string; name?: string | null; grade?: string | null; leasable_area?: unknown } | null;
  if (!project) throw new Error('未找到该项目，可能已被停用或删除。');

  return {
    kind,
    entityId,
    projectName: project.name?.trim() || fallbackName || entityId,
    tab: restoreTabForGrade(project.grade),
    masterArea: kind === 'stock' ? validArea(project.leasable_area) : 0,
    versions: (versionsRes.data ?? []) as VersionSubmissionRow[],
  };
}

export async function commitRestoreVersion(options: {
  kind: VersionEntityKind;
  entityId: string;
  tab: RestoreTab;
  period: Period;
  targetRow: VersionSubmissionRow;
  latest: VersionSubmissionRow;
  masterArea: number;
  reason: string;
  actorId?: string;
}): Promise<SubmissionReceipt> {
  const { kind, entityId, tab, period, targetRow, latest, masterArea, reason, actorId } = options;
  const rowPayload = buildRestoreOverrideRow(kind, entityId, targetRow, latest.id, masterArea);
  // Unchanged historical labels are not part of the confirmed diff.
  for (const field of ['owner', 'property_management'] as const) {
    if (rawValuesEqual(latest[field], targetRow[field], false)) delete rowPayload[field];
  }
  const requestId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `restore-version-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const receipt = await adminSubmission<SubmissionReceipt>(
    'update/admin-override',
    {
      p_request_id: requestId,
      p_year: period.year,
      p_quarter: period.quarter,
      p_tab: tab,
      p_regular_rows: kind === 'stock' ? [rowPayload] : [],
      p_future_rows: kind === 'future' ? [rowPayload] : [],
      p_reason: reason.trim() || defaultRestoreReason(targetRow),
    },
    actorId,
  );

  const expectedRegular = kind === 'stock' ? 1 : 0;
  const expectedFuture = kind === 'future' ? 1 : 0;
  if (receipt?.regular_count !== expectedRegular || receipt.future_count !== expectedFuture
      || !isSubmissionTime(receipt.submitted_at)) {
    throw new Error('恢复结果未确认，请刷新核对后重试。');
  }
  return receipt;
}
