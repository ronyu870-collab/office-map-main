import { leaseDraftDate, leaseDraftValues, parseLeaseDraft } from '@/src/app/lease-submission/leaseDraftShape';
import { supabase } from './supabaseClient';

export interface LeaseTransactionDraftSnapshot {
  version: 1;
  values: Record<string, unknown>;
  ui: {
    isOnBehalf: boolean;
    behalfUserId: string;
    manualBuilding: boolean;
    manualOldBuilding: boolean;
    buildingLocked: boolean;
    oldBuildingLocked: boolean;
    faceRentUnit: 'monthly' | 'daily';
    effectiveRentUnit: 'monthly' | 'daily';
    floorInfoUnknown: boolean;
    floorUnknown: boolean;
    oldAddressUnknown: boolean;
    oldSubmarketUnknown: boolean;
    oldDistrictUnknown: boolean;
    oldGradeUnknown: boolean;
  };
}

export interface LeaseTransactionDraftRecord {
  draft: LeaseTransactionDraftSnapshot;
  updatedAt: string;
}

function assertUserId(userId: string) {
  if (!userId?.trim()) throw new Error('缺少用户 ID，无法处理租赁成交草稿');
}

export async function getLeaseTransactionDraft(userId: string): Promise<LeaseTransactionDraftRecord | null> {
  assertUserId(userId);
  const { data, error } = await supabase
    .from('lease_transaction_drafts')
    .select('draft_data,updated_at')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) throw new Error(`读取租赁成交草稿失败: ${error.message}`);
  if (!data) return null;

  const draft = parseLeaseDraft(data.draft_data);
  if (!draft || !leaseDraftDate(data.updated_at)) throw new Error('旧版租赁草稿格式不完整，原稿已保留。');
  return { draft, updatedAt: data.updated_at };
}

type LocalRecovery = { draft: LeaseTransactionDraftSnapshot; updatedAt: string | null; saved?: boolean; baseline?: Record<string, unknown>; uiBaseline?: Record<string, unknown> };

function recoveryKey(userId: string, recordId?: string) {
  assertUserId(userId);
  return recordId ? 'lease-transaction:edit:' + JSON.stringify([userId, recordId]) : 'lease-transaction:recovery:' + userId;
}

export function readLeaseRecovery(userId: string, recordId?: string): LocalRecovery | null {
  try {
    const raw = sessionStorage.getItem(recoveryKey(userId, recordId));
    if (!raw) return null;
    const value = JSON.parse(raw);
    const draft = parseLeaseDraft(value?.draft);
    if (!draft || !(value.updatedAt === null || leaseDraftDate(value.updatedAt)) ||
      (value.saved !== undefined && typeof value.saved !== 'boolean')) return null;
    const baseline = value.baseline == null ? undefined : leaseDraftValues(value.baseline);
    if (baseline === null || (value.uiBaseline != null &&
      !parseLeaseDraft({ version: 1, values: {}, ui: value.uiBaseline }))) return null;
    return { draft, baseline, updatedAt: value.updatedAt, saved: value.saved, uiBaseline: value.uiBaseline };
  } catch { return null; }
}

export function writeLeaseRecovery(userId: string, value: LocalRecovery | null, recordId?: string) {
  try {
    const key = recoveryKey(userId, recordId);
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  } catch { /* Cloud saves remain available when browser storage is disabled. */ }
}

export async function saveLeaseTransactionDraft(
  userId: string,
  userName: string,
  draft: LeaseTransactionDraftSnapshot,
  expectedUpdatedAt: string | null,
): Promise<string> {
  assertUserId(userId);
  const now = new Date(Math.max(Date.now(), expectedUpdatedAt ? Date.parse(expectedUpdatedAt) + 1 : 0)).toISOString();
  const values = { user_name: userName || '', draft_data: draft, updated_at: now };
  const table = supabase.from('lease_transaction_drafts');
  const write = expectedUpdatedAt === null
    ? table.insert({ ...values, user_id: userId })
    : table.update(values).eq('user_id', userId).eq('updated_at', expectedUpdatedAt);
  const { data, error } = await write.select('updated_at').maybeSingle();
  if (error && error.code !== '23505') throw new Error(`保存租赁成交草稿失败: ${error.message}`);
  if (!data || error) throw new Error('云端草稿已在其他窗口变更。可继续提交当前成交，或放弃本次修改后重新打开云端草稿。');
  if (!leaseDraftDate(data.updated_at)) throw new Error('未收到有效的草稿保存回执。');
  return data.updated_at;
}

export async function deleteLeaseTransactionDraft(userId: string, expectedUpdatedAt: string | null): Promise<void> {
  assertUserId(userId);
  if (expectedUpdatedAt === null) return;
  const { error } = await supabase
    .from('lease_transaction_drafts')
    .delete()
    .eq('user_id', userId)
    .eq('updated_at', expectedUpdatedAt);
  if (error) throw new Error(`清理租赁成交草稿失败: ${error.message}`);
}
