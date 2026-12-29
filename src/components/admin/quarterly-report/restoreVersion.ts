import { Decimal } from '@/src/lib/business-core/queries/decimal';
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

export interface MasterSnapshot {
  master_version?: string;
  owner: string | null;
  property_management: string | null;
  /** null means no linked brochure. An unavailable read must never be treated as no brochure. */
  latest_brochure?: { id: string; master_version: string; property_management: string | null } | null;
}

export interface BuildingVersionHistoryBundle {
  master: MasterSnapshot;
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

/** Only nonempty historical values are eligible for the existing master sync. */
export function diffRestoreMaster(master: MasterSnapshot, target: VersionSubmissionRow): VersionFieldDiff[] {
  const diffs: VersionFieldDiff[] = (['owner', 'property_management'] as const).flatMap(field => {
    // The existing SQL sync trims ordinary spaces on the current master via btrim.
    const before = master[field]?.replace(/^ +| +$/g, '') || '';
    const after = target[field]?.trim() || '';
    if (!after || before === after) return [];
    return [{ field, label: field === 'owner' ? '业主' : '物业公司', before: before || '空', after }];
  });
  const pm = diffs.find(diff => diff.field === 'property_management');
  const brochure = master.latest_brochure;
  if (pm && brochure && brochure.property_management !== pm.after) {
    diffs.push({ field: 'brochure_property_management', label: '最新楼书物业',
      before: brochure.property_management || '空', after: pm.after });
  }
  return diffs;
}

async function loadLatestBrochure(entityId: string): Promise<MasterSnapshot['latest_brochure']> {
  // A failed supplementary read disables only the sync which would overwrite this brochure.
  try {
    const { data, error } = await supabase.from('building_brochure_data')
      .select('id, master_version, property_management')
      .eq('building_id', entityId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(1).maybeSingle();
    if (error) return undefined;
    return data && { id: data.id, master_version: data.master_version, property_management: data.property_management ?? null };
  } catch {
    return undefined;
  }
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

// Match PostgreSQL round(numeric, 2), including exact half-cent percentages.
function restoredVacancyRate(vacant: number, total: number) {
  const area = Decimal.parse(vacant);
  const denominator = Decimal.parse(total);
  if (!area || !denominator) throw new RangeError('INVALID_RESTORE_AREA');
  const ratio = area.divide(denominator);
  const hundredths = (ratio.numerator * BigInt(20000) + ratio.denominator) / (BigInt(2) * ratio.denominator);
  return Number(hundredths) / 100;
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
  const rate = vacant !== null ? restoredVacancyRate(vacant, total)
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

  const projectColumns = 'id, name, grade, owner, property_management, master_version';
  const [projectRes, versionsRes, latestBrochure] = await Promise.all([
    supabase.from(projectTable).select(kind === 'stock' ? projectColumns + ', leasable_area' : projectColumns).eq('id', entityId).maybeSingle(),
    supabase
      .from(submissionTable)
      .select('*')
      .eq(idColumn, entityId)
      .eq('record_year', period.year)
      .eq('record_quarter', period.quarter)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(100),
    kind === 'stock' ? loadLatestBrochure(entityId) : undefined,
  ]);

  if (projectRes.error) throw new Error(`读取项目信息失败：${projectRes.error.message}`);
  if (versionsRes.error) throw new Error(`读取历史版本失败：${versionsRes.error.message}`);

  const project = projectRes.data as (MasterSnapshot & { id: string; name?: string | null; grade?: string | null; leasable_area?: unknown }) | null;
  if (!project) throw new Error('未找到该项目，可能已被停用或删除。');

  return {
    kind,
    entityId,
    projectName: project.name?.trim() || fallbackName || entityId,
    master: {
      master_version: project.master_version,
      owner: project.owner ?? null, property_management: project.property_management ?? null,
      latest_brochure: latestBrochure,
    },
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
  /** Present only after reviewing the master diff and confirming a second time. */
  syncMasterFrom?: MasterSnapshot;
}): Promise<SubmissionReceipt> {
  const { kind, entityId, tab, period, targetRow, latest, masterArea, reason, actorId } = options;
  const targetId = 'building_id' in targetRow ? targetRow.building_id : targetRow.future_supply_id;
  if (targetId !== entityId || (kind === 'stock') !== ('building_id' in targetRow)
    || targetRow.record_year !== period.year || targetRow.record_quarter !== period.quarter
    || String(targetRow.id) === String(latest.id)) {
    throw new Error('项目或季度与所选历史版本不符，请重新核对。');
  }
  const rowPayload = buildRestoreOverrideRow(kind, entityId, targetRow, latest.id, masterArea);
  const expected = options.syncMasterFrom;
  const syncBrochure = expected && kind === 'stock'
    && diffRestoreMaster(expected, targetRow).some(diff => diff.field === 'property_management');
  if (syncBrochure && expected.latest_brochure === undefined) {
    throw new Error('最新楼书物业读取失败，请重新打开历史版本核对后再同步。');
  }
  const requestId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `restore-version-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const receipt = await adminSubmission<SubmissionReceipt>(
    'update/admin-override',
    {
      p_request_id: requestId,
      p_restore_version_id: String(targetRow.id),
      p_sync_master: Boolean(options.syncMasterFrom),
      p_expected_master: expected ? {
        master_version: expected.master_version,
        owner: expected.owner, property_management: expected.property_management,
        ...(syncBrochure ? { latest_brochure: expected.latest_brochure } : {}),
      } : null,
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
