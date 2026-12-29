/**
 * 租赁成交数据填报服务
 * @module services/leaseTransactionSubmitService
 * @description 提供租赁成交数据的填报、查询和进度追踪功能
 */

import { matchesLeasePeriod, isLeaseYear, leaseMonthPattern } from "@/src/app/lease-submission/leaseEntryModel";
import { draftSubmissionStatus, submissionIntent } from "@/src/lib/drafts/submission";
import type { DraftDocument } from "@/src/lib/drafts/types";
import { matchesLeaseRevision, unconfirmedLeaseRevision } from "@/src/app/lease-submission/leaseRevisionReceipt";
import { adminSubmission } from "./adminSubmission";
import { logAction } from "@/src/utils/audit";
import { withImpersonationHeaders } from "@/src/services/impersonationHeaders";

import { supabase } from "./supabaseClient";
import type {
  LeaseTransaction,
  DuplicateCheckResult,
  WeeklyProgress,
  SubmissionResult,
} from "../types/lease-transaction";
import {
  cleanNumericValue,
  cleanDistrict,
  cleanBuildingName,
} from "../utils/dataCleaners";

const MAX_LEASE_RENT_PER_SQM_MONTH = 1000;

function validateLeaseRentRange(
  value: number | null,
  label: "表面租金" | "有效租金",
): SubmissionResult | null {
  if (value !== null && value > MAX_LEASE_RENT_PER_SQM_MONTH) {
    return {
      success: false,
      error: `${label}不得超过 1000 元/㎡/月，请核对金额或单位后修改。`,
    };
  }

  return null;
}

function validateEffectiveRentNotAboveFaceRent(
  faceRent: number | null,
  effectiveRent: number | null,
): SubmissionResult | null {
  if (faceRent !== null && effectiveRent !== null && effectiveRent > faceRent) {
    return {
      success: false,
      error: "有效租金不能高于表面租金，请核对填写内容后修改。",
    };
  }

  return null;
}

/**
 * 统一错误处理函数
 * @param error 原始错误对象
 * @param operation 操作名称，用于错误消息上下文
 * @throws Error 带有描述性消息的错误
 */
function handleError(error: unknown, operation: string): never {
  // Supabase 错误处理
  if (error && typeof error === "object" && "code" in error) {
    const supabaseError = error as { code: string; message?: string };
    switch (supabaseError.code) {
      case "PGRST301":
        throw new Error(`${operation}: 数据库连接超时，请稍后重试`);
      case "42501":
        throw new Error(`${operation}: 权限不足，请联系管理员`);
      case "23505":
        throw new Error(`${operation}: 记录已存在，请检查是否重复提交`);
      default:
        throw new Error(
          `${operation}: ${supabaseError.message || "数据库操作失败"}`,
        );
    }
  }

  // 网络错误处理
  if (error instanceof TypeError && error.message.includes("fetch")) {
    throw new Error(`${operation}: 网络连接失败，请检查网络设置`);
  }

  // 通用错误处理
  const message = error instanceof Error ? error.message : "未知错误";
  throw new Error(`${operation}: ${message}`);
}

/**
 * 检测重复成交记录（已废弃，使用 checkFuzzyDuplicate 代替）
 * @deprecated 使用 checkFuzzyDuplicate 代替
 */
export async function checkDuplicate(
  company: string,
  building: string,
  quarter: string,
): Promise<DuplicateCheckResult> {
  console.warn("⚠️ checkDuplicate 已废弃，请使用 checkFuzzyDuplicate");
  return checkFuzzyDuplicate(company, building, 0, quarter);
}

async function leaseRequestHeaders() {
  const {data:{session}} = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error('请先登录');
  return withImpersonationHeaders({Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'});
}

export async function searchMySubmissions(query: string, signal: AbortSignal): Promise<LeaseTransaction[]> {
  const params = new URLSearchParams({q:query, mine:'1', limit:'200', include_count:'0'});
  const response = await fetch('/api/lease-submission/fuzzy-search?'+params, {
    headers:await leaseRequestHeaders(), signal, cache:'no-store',
  });
  if (!response.ok) throw new Error('成交搜索暂不可用');
  const body = await response.json();
  if (!Array.isArray(body.records)) throw new Error('成交搜索暂不可用');
  return body.records;
}

/** Advisory only. An unavailable duplicate service must not prevent a valid submission. */
export async function checkFuzzyDuplicate(
  company: string, building: string, area: number, quarter: string, excludeFamilyId?: string, year?: number,
): Promise<DuplicateCheckResult> {
  const empty = {hasDuplicate:false,duplicates:[]};
  const period = /^(?:(\d{4}))?(Q[1-4])$/.exec(quarter);
  const periodYear = year ?? Number(period?.[1]);
  if (!company?.trim() || !building?.trim() || !Number.isFinite(area) || area<=0 ||
    !period || !Number.isInteger(periodYear) || periodYear<=0) return empty;
  const unavailable: DuplicateCheckResult = { ...empty, unavailable: true };
  try {
    const response = await fetch('/api/lease-submission/duplicate-check',{
      method:'POST', headers:await leaseRequestHeaders(), signal:AbortSignal.timeout(4000),
      body:JSON.stringify({p_company:company,p_building:building,p_area:area,p_year:periodYear,
        p_quarter:period[2],p_exclude_family_id:excludeFamilyId ?? null}),
    });
    if (!response.ok) return unavailable;
    const data = await response.json();
    return Array.isArray(data?.duplicates) ? {hasDuplicate:data.duplicates.length>0,duplicates:data.duplicates} : unavailable;
  } catch {
    return unavailable;
  }
}

type CreationTask = { draft_id: string; owner_id: string };
const creationTaskPattern = /^new:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

// A receipt identifies the operation. It is not proof that a later read still
// describes the same deal. Compare every supplied field, including start state.
function sameCreation(row: Record<string, unknown>, result: Record<string, unknown> | null) {
  if (!result || typeof result.id !== 'string' || !result.id) return false;
  // A replay may still find the original fields after the row was voided
  // or superseded. Never present a historical row as the current deal.
  if ('record_status' in result && result.record_status !== 'active') return false;
  return Object.entries(row).every(([field, value]) => {
    const actual = result[field];
    if (actual === value || (value == null && actual == null)) return true;
    if (typeof value === 'number' && typeof actual === 'string' && actual.trim()) return Number(actual) === value;
    if (field === 'transaction_date' && typeof actual === 'string') return actual.slice(0, 10) === value;
    return false;
  });
}

async function boundedRead<T>(read: () => PromiseLike<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([Promise.resolve().then(read), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('未收到确认')), ms);
    })]);
  } finally { clearTimeout(timer); }
}

function leaseCreationDenial(response: unknown): SubmissionResult | undefined {
  if (!response || typeof response !== 'object' || !('status' in response)) return;
  if (response.status === 401) return { success: false, error: '登录已失效，请重新登录后核对。' };
  if (response.status === 403) return { success: false, error: '当前账号无权提交这笔成交，请核对填报人。' };
  if (response.status === 409) return { success: false, error: '草稿版本或已提交内容有变化，请刷新并核对原记录。' };
}

/** An uncertain commit must keep the same business task, even when draft
 * availability changes between attempts. Never retry through a direct INSERT. */
async function insertLeaseTask(row: Record<string, unknown>, task: CreationTask, draft?: DraftDocument): Promise<SubmissionResult> {
  if (!creationTaskPattern.test(task.draft_id) || !task.owner_id || (draft && draft.module !== 'lease-submission')) {
    return { success: false, error: '请选择当前的新增成交草稿。' };
  }
  const taskId = task.draft_id.slice(4);
  const intent = draft
    ? { ...submissionIntent(draft, draft.id), draft_id: draft.draft_id }
    : { draft_id: task.draft_id, owner_id: task.owner_id, operation_id: taskId };
  const unconfirmed = { success: false, error: '未能确认成交回执，请保留当前表单并按原编号重试。' };
  try {
    const response = await boundedRead(() => supabase.rpc('submit_lease_transaction_draft_v1', {
      p_transaction: row, p_draft: intent,
    }), 15000);
    const { data, error } = response;
    // A gateway refusal can have an empty body and no database error code.
    const denial = leaseCreationDenial(response) ?? leaseCreationDenial(error);
    if (denial) return denial;
    if (!error && data?.id) return sameCreation(row, data) ? { success: true, data: data as LeaseTransaction } : unconfirmed;
    if (error?.message === 'LEASE_START_UPDATE_REQUIRED') {
      return { success: false, error: '起租年月暂时无法保存，请保留当前输入，稍后重试。' };
    }
    if (error?.code === '40001' || error?.code === '22023') {
      return { success: false, error: '草稿版本或已提交内容有变化，请刷新并核对原记录。' };
    }
    if (error?.code === '42501') return { success: false, error: '当前账号无权提交这笔成交，请核对填报人。' };
  } catch (error) {
    const denial = leaseCreationDenial(error);
    if (denial) return denial;
    // A connection can close after the database has committed.
  }
  try {
    let recordId: string | undefined;
    if (draft) {
      const receipt = await boundedRead(() => draftSubmissionStatus(draft, draft.id), 900).catch(() => null);
      if (receipt) {
        if (receipt.operation_id !== draft.id || receipt.version !== draft.version) return unconfirmed;
        recordId = receipt.submission_id;
      }
    }
    if (!recordId) {
      const { data, error } = await boundedRead(() => supabase.rpc('lease_creation_receipt_v1', {
        p_task_id: taskId, p_transaction: row,
      }), 1300);
      if (error || !data || (draft && data.draft_pk != null && (data.draft_pk !== draft.id || data.version !== draft.version))) return unconfirmed;
      recordId = data.submission_id;
    }
    if (typeof recordId !== 'string' || !recordId) return unconfirmed;
    const { data, error } = await boundedRead(() => supabase.from('lease_transactions').select()
      .eq('id', recordId).maybeSingle(), 1500);
    if (!error && data?.id === recordId && sameCreation(row, data)) return { success: true, data: data as LeaseTransaction };
  } catch {
    // Retain this exact editor task for a safe retry.
  }
  return unconfirmed;
}

function validLeaseStart(month: unknown, unknownFlag: unknown) {
  if (unknownFlag === true) return month == null;
  return unknownFlag === false && typeof month === 'string' &&
    month.endsWith('-01') && leaseMonthPattern.test(month.slice(0, -3));
}

/**
 * 提交租赁成交记录
 * @param transaction 成交记录数据
 * @returns 提交结果，包含成功状态、插入的数据或错误信息
 * @throws Error 当发生未预期的错误时
 * @example
 * const result = await submitTransaction({
 *   company: '测试公司',
 *   new_building: '测试楼宇',
 *   transaction_year: 2024,
 *   transaction_quarter: '2024Q1',
 *   submitter_id: 'user-123',
 *   submitter_name: '测试用户',
 * });
 */
export async function submitTransaction(
  transaction: LeaseTransaction,
  draft?: DraftDocument,
  task?: CreationTask,
): Promise<SubmissionResult> {
  try {
    // ========== 必填字段验证 ==========
    const requiredFields: (keyof LeaseTransaction)[] = [
      "company",
      "new_building",
      "transaction_year",
      "transaction_quarter",
      "submitter_id",
      "submitter_name",
    ];

    for (const field of requiredFields) {
      const value = transaction[field];
      if (value === undefined || value === null || value === "") {
        return {
          success: false,
          error: `缺少必填字段: ${field}`,
        };
      }
    }

    if (!isLeaseYear(transaction.transaction_year)) {
      return { success: false, error: "成交年份须为 2000–2050 年" };
    }

    if (!validLeaseStart(transaction.lease_start_month, transaction.is_lease_start_unknown ?? false)) {
      return { success: false, error: "请选择起租年月，或勾选未知" };
    }

    // ========== 数据清洗 ==========
    // 清洗数值字段（移除单位符号）
    const cleanedAreaSqm = cleanNumericValue(transaction.area_sqm);
    const cleanedFaceRent = cleanNumericValue(transaction.face_rent);
    const cleanedLeaseTermMonths = cleanNumericValue(
      transaction.lease_term_months,
    );
    const cleanedFitOutMonths = cleanNumericValue(transaction.fit_out_months);
    const cleanedRentFreeMonths = cleanNumericValue(
      transaction.rent_free_months,
    );
    const cleanedEffectiveRent = cleanNumericValue(transaction.effective_rent);

    // 清洗行政区字段（移除"北京市"前缀）
    const cleanedDistrict = cleanDistrict(transaction.district);

    // 清洗楼宇名称
    const cleanedBuildingName = cleanBuildingName(transaction.new_building);
    if (!cleanedBuildingName) {
      return {
        success: false,
        error: "楼宇名称无效",
      };
    }

    // ========== 数值字段验证 ==========
    const numericFields: Array<{
      key: keyof LeaseTransaction;
      value: number | null;
      label: string;
    }> = [
      { key: "area_sqm", value: cleanedAreaSqm, label: "成交面积" },
      { key: "face_rent", value: cleanedFaceRent, label: "面价" },
      {
        key: "lease_term_months",
        value: cleanedLeaseTermMonths,
        label: "租期",
      },
      { key: "fit_out_months", value: cleanedFitOutMonths, label: "装修期" },
      {
        key: "rent_free_months",
        value: cleanedRentFreeMonths,
        label: "免租期",
      },
      { key: "effective_rent", value: cleanedEffectiveRent, label: "有效租金" },
    ];

    for (const field of numericFields) {
      const originalValue = transaction[field.key];
      if (
        originalValue !== undefined &&
        originalValue !== null &&
        originalValue !== ""
      ) {
        if (field.value === null) {
          return {
            success: false,
            error: `${field.label}格式错误，请输入有效数字（不要包含单位符号）`,
          };
        }
        // 边界校验
        if (field.value < 0) {
          return {
            success: false,
            error: `${field.label}不能为负数`,
          };
        }
      }
    }

    const faceRentRangeError = validateLeaseRentRange(cleanedFaceRent, "表面租金");
    if (faceRentRangeError) return faceRentRangeError;

    const effectiveRentRangeError = validateLeaseRentRange(cleanedEffectiveRent, "有效租金");
    if (effectiveRentRangeError) return effectiveRentRangeError;

    const rentRelationshipError = validateEffectiveRentNotAboveFaceRent(
      cleanedFaceRent,
      cleanedEffectiveRent,
    );
    if (rentRelationshipError) return rentRelationshipError;

    // ========== 季度格式校验 ==========
    const quarter = transaction.transaction_quarter;
    // 标准化：如果是完整格式（2024Q1），提取 Q1-Q4 部分
    let normalizedQuarter = quarter;
    if (quarter && quarter.match(/^\d{4}(Q[1-4])$/)) {
      normalizedQuarter = quarter.substring(4);
    }
    if (normalizedQuarter && !normalizedQuarter.match(/^Q[1-4]$/)) {
      return {
        success: false,
        error: "成交季度格式错误，请使用 Q1-Q4 格式",
      };
    }

    if (!matchesLeasePeriod(transaction.transaction_date, transaction.transaction_year, normalizedQuarter)) {
      return { success:false, error:'成交日期须落在所选年份和季度内' };
    }
    // ========== 可租赁面积验证（CL-019） ==========
    if (
      !transaction.is_manual_building &&
      cleanedBuildingName &&
      cleanedAreaSqm &&
      cleanedAreaSqm > 0
    ) {
      const { data: buildingRow } = await supabase
        .from("buildings")
        .select("leasable_area")
        .ilike("name", cleanedBuildingName)
        .eq("is_active", true)
        .eq("tracking_scope", "tracked")
        .limit(1)
        .maybeSingle();

      if (buildingRow?.leasable_area && buildingRow.leasable_area > 0) {
        if (cleanedAreaSqm > buildingRow.leasable_area) {
          return {
            success: false,
            error: `租赁面积 ${cleanedAreaSqm} ㎡ 超过该楼宇的可租赁面积 ${buildingRow.leasable_area} ㎡`,
          };
        }
      }
    }

    // ========== 插入数据库 ==========
    const insertRow = {
      company: transaction.company,
      suspected_company_fullname:
        transaction.suspected_company_fullname || null,
      enterprise_type: transaction.enterprise_type || null,
      industry: null,
      sub_industry: null,
      lease_start_month: transaction.lease_start_month || null,
      is_lease_start_unknown: transaction.is_lease_start_unknown ?? false,
      demand_type: transaction.demand_type || null,
      relocation_area_change: transaction.relocation_area_change || null,
      new_building: cleanedBuildingName,
      floor_info: transaction.floor_info || null,
      floor: transaction.floor || null,
      sub_market: transaction.sub_market || null,
      district: cleanedDistrict,
      building_grade: transaction.building_grade || null,
      old_address: transaction.old_address || null,
      old_district: transaction.old_district || null,
      old_sub_market: transaction.old_sub_market || null,
      old_building_grade: transaction.old_building_grade || null,
      area_sqm: cleanedAreaSqm,
      face_rent: cleanedFaceRent,
      lease_term_months: cleanedLeaseTermMonths,
      fit_out_months: cleanedFitOutMonths,
      rent_free_months: cleanedRentFreeMonths,
      effective_rent: cleanedEffectiveRent,
      transaction_date: transaction.transaction_date || null,
      is_manual_building: transaction.is_manual_building === true,
      is_manual_old_building: transaction.is_manual_old_building === true,
      is_face_rent_estimated: transaction.is_face_rent_estimated === true,
      is_effective_rent_estimated: transaction.is_effective_rent_estimated === true,
      transaction_year: transaction.transaction_year,
      transaction_quarter: normalizedQuarter,
      remarks: transaction.remarks || null,
      submitter_id: transaction.submitter_id,
      submitter_name: transaction.submitter_name,
      original_submitter_id: transaction.submitter_id,
      original_submitter_name: transaction.submitter_name,
    };

    if (draft || task) return await insertLeaseTask(insertRow, draft ?? task!, draft);

    let { data, error } = await supabase
      .from("lease_transactions")
      .insert(insertRow)
      .select()
      .single();

    // Backward-compatible fallback while environments apply 20261225091000_lease_manual_flags.sql
    if (
      error &&
      (error.code === "PGRST204" ||
        /Could not find the 'is_manual_(?:old_)?building' column/i.test(error.message ?? "")) &&
      /is_manual_(?:old_)?building/i.test(error.message ?? "")
    ) {
      const legacyRow = { ...insertRow } as Partial<typeof insertRow>;
      delete legacyRow.is_manual_building;
      delete legacyRow.is_manual_old_building;
      ({ data, error } = await supabase
        .from("lease_transactions")
        .insert(legacyRow)
        .select()
        .single());
    }

    if (error) {
      // 🔥 移除唯一索引冲突检测（已从数据库移除约束）
      return {
        success: false,
        error: `数据库插入失败: ${error.message}`,
      };
    }

    logAction(transaction.submitter_id || '', 'SUBMIT_LEASE_TRANSACTION', {
      company: transaction.company,
      building: cleanedBuildingName,
      year: transaction.transaction_year,
      quarter: transaction.transaction_quarter,
    });

    return {
      success: true,
      data: data as LeaseTransaction,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "未知错误";
    return {
      success: false,
      error: `提交成交记录时发生错误: ${message}`,
    };
  }
}

/** Recover an older personal record after it falls outside the 200-row list. */
export async function readOwnLeaseForRecovery(userId: string, recordId: string, signal: AbortSignal): Promise<LeaseTransaction | null> {
  const { data, error } = await supabase.from('lease_transactions_active_v1').select('*')
    .eq('submitter_id', userId).eq('id', recordId).abortSignal(signal).maybeSingle();
  if (error) throw new Error('暂时无法读取上次编辑的成交记录');
  return data as LeaseTransaction | null;
}

/**
 * 获取当前用户的提交历史
 * @param userId 用户 ID
 * @returns 提交记录列表，按创建时间倒序排列
 * @throws Error 当用户 ID 缺失或数据库查询失败时
 * @example
 * const submissions = await getMySubmissions('user-123');
 * console.log(`共有 ${submissions.length} 条提交记录`);
 */
export async function getMySubmissions(
  userId: string,
): Promise<LeaseTransaction[]> {
  // 参数验证
  if (!userId || !userId.trim()) {
    throw new Error("用户 ID 为必填参数");
  }
  try {
    const { data, error } = await supabase
      .from("lease_transactions_active_v1")
      .select("*")
      .eq("submitter_id", userId.trim())
      .order("created_at", { ascending: false })
      .limit(200);

    if (error) {
      handleError(error, "查询提交历史失败");
    }

    return (data || []) as LeaseTransaction[];
  } catch (error) {
    // 如果已经被 handleError 处理过，直接抛出
    if (error instanceof Error) {
      throw error;
    }
    handleError(error, "获取提交历史时发生错误");
  }
}

/**
 * 获取团队的提交历史（仅限 Editor 和 Admin）
 * @param userRole 用户角色
 * @returns 所有提交记录列表（仅包含 2026-04-23 之后的数据），按创建时间倒序排列
 * @throws Error 当权限不足或数据库查询失败时
 * @example
 * const submissions = await getAllSubmissions('executive');
 * console.log(`系统共有 ${submissions.length} 条提交记录`);
 */
export async function getLeaseTeamAccess(): Promise<boolean> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const token = session?.access_token;
  if (!token) throw new Error('未登录，无法读取团队成交权限');

  const response = await fetch('/api/lease-submission/team-submissions?access=1', {
    headers: withImpersonationHeaders({ Authorization: `Bearer ${token}` }),
    cache: 'no-store',
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || '读取团队成交权限失败');
  return body.canViewTeamSubmissions === true;
}

export async function getAllSubmissions(
  userRole: string,
  { signal }: { signal?: AbortSignal } = {},
): Promise<LeaseTransaction[]> {
  // 参数验证
  if (!userRole || !userRole.trim()) {
    throw new Error("用户角色为必填参数");
  }
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    signal?.throwIfAborted();
    const token = session?.access_token;
    if (!token) {
      throw new Error("未登录，无法获取团队提交记录");
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 25_000);
    let response: Response;
    try {
      response = await fetch("/api/lease-submission/team-submissions", {
        headers: withImpersonationHeaders({ Authorization: `Bearer ${token}` }),
        signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error("团队成交数据请求超时，请稍后重试");
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(body.error || "查询所有提交记录失败");
    }

    return (body.submissions || []) as LeaseTransaction[];
  } catch (error) {
    // 如果已经被 handleError 处理过，直接抛出
    if (error instanceof Error) {
      throw error;
    }
    handleError(error, "获取所有提交记录时发生错误");
  }
}

/**
 * 获取所有业务员列表（不包括 admin 和 executive）
 * @returns 业务员列表，包含 user_id 和姓名
 * @throws Error 当数据库查询失败时
 * @example
 * const brokers = await getAllBrokers();
 * console.log(`共有 ${brokers.length} 位业务员`);
 */
export async function getAllBrokers({ signal }: { signal?: AbortSignal } = {}): Promise<
  Array<{ user_id: string; name: string }>
> {
  try {
    // 获取当前用户的 access_token
    const {
      data: { session },
    } = await supabase.auth.getSession();
    signal?.throwIfAborted();
    const token = session?.access_token;

    if (!token) {
      throw new Error("未登录，无法获取业务员列表");
    }

    // 通过 API route 查询（使用 service_role key 绕过 RLS）
    const res = await fetch("/api/brokers", {
      headers: withImpersonationHeaders({ Authorization: `Bearer ${token}` }),
      signal,
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || "查询业务员列表失败");
    }

    const { brokers } = await res.json();
    return brokers || [];
  } catch (error) {
    if (error instanceof Error) {
      throw error;
    }
    handleError(error, "获取业务员列表时发生错误");
  }
}

/**
 * 更新租赁成交记录
 * @param id 记录 ID
 * @param transaction 更新的数据
 * @param userId 当前用户 ID（用于权限校验）
 * @returns 更新结果，包含成功状态、更新后的数据或错误信息
 * @throws Error 当发生未预期的错误时
 * @example
 * const result = await updateTransaction('record-id', {
 *   company: '更新后的公司名',
 *   area_sqm: 1000,
 * }, 'user-123');
 */
export async function updateTransaction(
  id: string,
  transaction: Partial<LeaseTransaction>,
  userId: string,
  expectedUpdatedAt?: string,
): Promise<SubmissionResult> {
  try {
    // ========== 参数验证 ==========
    if (!id || !id.trim()) {
      console.error("❌ [参数验证] 记录 ID 为空");
      return {
        success: false,
        error: "记录 ID 不能为空",
      };
    }

    if (!userId || !userId.trim()) {
      console.error("❌ [参数验证] 用户 ID 为空");
      return {
        success: false,
        error: "用户 ID 不能为空",
      };
    }

    // 🔥 新增：确保 Supabase 客户端有 Session
    console.log("🔍 [Session 检查] 开始检查用户登录状态");
    const {
      data: { session },
      error: sessionError,
    } = await supabase.auth.getSession();

    if (sessionError) {
      console.error("❌ [Session 检查] 获取 Session 失败:", sessionError);
      return {
        success: false,
        error: "获取用户登录状态失败，请重新登录后再试",
      };
    }

    if (!session) {
      console.error("❌ [Session 检查] Session 为空，用户未登录");
      return {
        success: false,
        error: "用户未登录，请重新登录后再试",
      };
    }

    console.log("✅ [Session 检查] 用户已登录");
    console.log("   - Session 用户 ID:", session.user.id);
    console.log("   - 传入的 userId:", userId);

    // 🔥 验证：传入的 userId 是否与 Session 中的用户 ID 一致
    if (session.user.id !== userId) {
      console.error("❌ [Session 检查] 用户 ID 不匹配");
      console.error("   - Session 用户 ID:", session.user.id);
      console.error("   - 传入的 userId:", userId);
      return {
        success: false,
        error: "用户身份验证失败，请重新登录",
      };
    }

    // ========== 权限校验 ==========
    // 查询用户角色（Admin 可编辑所有记录）
    const { data: roleRow } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", userId.trim())
      .single();

    const isAdmin = roleRow?.role === "admin";

    const { data: existing, error: fetchError } = await supabase
      .from("lease_transactions_active_v1")
      .select("submitter_id, family_id, version_no, face_rent, effective_rent, new_building, updated_at, lease_start_month, is_lease_start_unknown")
      .eq("id", id.trim())
      .single();

    if (fetchError) {
      return {
        success: false,
        error: `查询记录失败: ${fetchError.message}`,
      };
    }

    if (!existing) {
      return {
        success: false,
        error: "记录不存在",
      };
    }

    if (!isAdmin && existing.submitter_id !== userId.trim()) {
      return {
        success: false,
        error: "无权编辑此记录",
      };
    }

    if (expectedUpdatedAt && existing.updated_at && existing.updated_at !== expectedUpdatedAt) {
      return {
        success: false,
        error: "该记录已被其他人修改，请返回列表刷新后重新编辑，避免覆盖最新数据。",
      };
    }

    // ========== 数据清洗 ==========
    const month = transaction.lease_start_month;
    const unknownFlag = transaction.is_lease_start_unknown;
    if (month !== undefined || unknownFlag !== undefined) {
      if (month === undefined || unknownFlag === undefined) {
        return { success: false, error: "起租月份和未知标记须同时提交" };
      }
      const uncollected = month === null && unknownFlag === false;
      if (uncollected && (existing.lease_start_month != null || existing.is_lease_start_unknown)) {
        return { success: false, error: "已采集的起租时间不能清空，请选择年月或勾选未知" };
      }
      if (!uncollected && !validLeaseStart(month, unknownFlag)) {
        return { success: false, error: "请选择起租年月，或勾选未知" };
      }
    }

    const cleanedData: Partial<LeaseTransaction> = {};

    // 清洗数值字段
    if (transaction.area_sqm !== undefined) {
      const cleaned = cleanNumericValue(transaction.area_sqm);
      if (cleaned === null && transaction.area_sqm !== null) {
        return { success: false, error: "成交面积格式错误" };
      }
      cleanedData.area_sqm = cleaned;
    }

    if (transaction.face_rent !== undefined) {
      const cleaned = cleanNumericValue(transaction.face_rent);
      if (cleaned === null && transaction.face_rent !== null) {
        return { success: false, error: "面价格式错误" };
      }
      cleanedData.face_rent = cleaned;
    }

    if (transaction.effective_rent !== undefined) {
      const cleaned = cleanNumericValue(transaction.effective_rent);
      if (cleaned === null && transaction.effective_rent !== null) {
        return { success: false, error: "有效租金格式错误" };
      }
      cleanedData.effective_rent = cleaned;
    }

    const faceRentRangeError = validateLeaseRentRange(
      cleanedData.face_rent ?? null,
      "表面租金",
    );
    if (faceRentRangeError) return faceRentRangeError;

    const effectiveRentRangeError = validateLeaseRentRange(
      cleanedData.effective_rent ?? null,
      "有效租金",
    );
    if (effectiveRentRangeError) return effectiveRentRangeError;

    const nextFaceRent = transaction.face_rent !== undefined
      ? cleanedData.face_rent
      : existing.face_rent;
    const nextEffectiveRent = transaction.effective_rent !== undefined
      ? cleanedData.effective_rent
      : existing.effective_rent;
    const rentRelationshipError = validateEffectiveRentNotAboveFaceRent(
      nextFaceRent,
      nextEffectiveRent,
    );
    if (rentRelationshipError) return rentRelationshipError;

    if (transaction.lease_term_months !== undefined) {
      const cleaned = cleanNumericValue(transaction.lease_term_months);
      cleanedData.lease_term_months = cleaned;
    }

    if (transaction.fit_out_months !== undefined) {
      const cleaned = cleanNumericValue(transaction.fit_out_months);
      cleanedData.fit_out_months = cleaned;
    }

    if (transaction.rent_free_months !== undefined) {
      const cleaned = cleanNumericValue(transaction.rent_free_months);
      cleanedData.rent_free_months = cleaned;
    }

    // 清洗行政区字段
    if (transaction.district !== undefined) {
      cleanedData.district = cleanDistrict(transaction.district);
    }

    // 清洗楼宇名称
    if (transaction.new_building !== undefined) {
      const cleaned = cleanBuildingName(transaction.new_building);
      if (!cleaned) {
        return { success: false, error: "楼宇名称无效" };
      }
      cleanedData.new_building = cleaned;
    }

    // 其他字段直接复制
    const simpleFields = [
      "company",
      "suspected_company_fullname",
      "enterprise_type",
      "lease_start_month",
      "is_lease_start_unknown",
      "demand_type",
      "relocation_area_change",
      "sub_market",
      "building_grade",
      "floor_info",
      "floor",
      "old_address",
      "old_district",
      "old_sub_market",
      "old_building_grade",
      "transaction_year",
      "transaction_quarter",
      "is_manual_building",
      "is_manual_old_building",
      "is_face_rent_estimated",
      "is_effective_rent_estimated",
      "remarks",
    ] as const satisfies readonly (keyof LeaseTransaction)[];

    for (const field of simpleFields) {
      const value = transaction[field];
      if (value !== undefined) Object.assign(cleanedData, { [field]: value });
    }

    // An empty edit date carries no date change, including older form payloads.
    if (transaction.transaction_date != null) {
      cleanedData.transaction_date = transaction.transaction_date || null;
    }

    // ========== 季度格式标准化 ==========
    if (transaction.transaction_year != null && !isLeaseYear(transaction.transaction_year)) {
      return { success: false, error: "成交年份须为 2000–2050 年" };
    }
    if (cleanedData.transaction_quarter) {
      const q = cleanedData.transaction_quarter;
      if (q.match(/^\d{4}(Q[1-4])$/)) {
        cleanedData.transaction_quarter = q.substring(4);
      }
      if (!cleanedData.transaction_quarter.match(/^Q[1-4]$/)) {
        return { success: false, error: "成交季度格式错误，请使用 Q1-Q4 格式" };
      }
    }

    // ========== 可租赁面积验证（CL-019） ==========
    if (cleanedData.new_building || cleanedData.area_sqm) {
      const buildingToCheck = cleanedData.new_building || existing.new_building;
      const areaToCheck = cleanedData.area_sqm;

      if (
        buildingToCheck &&
        areaToCheck &&
        areaToCheck > 0 &&
        transaction.is_manual_building !== true
      ) {
        const { data: buildingRow } = await supabase
          .from("buildings")
          .select("leasable_area")
          .ilike("name", buildingToCheck)
          .eq("is_active", true)
          .eq("tracking_scope", "tracked")
          .limit(1)
          .maybeSingle();

        if (buildingRow?.leasable_area && buildingRow.leasable_area > 0) {
          if (areaToCheck > buildingRow.leasable_area) {
            return {
              success: false,
              error: `租赁面积 ${areaToCheck} ㎡ 超过该楼宇的可租赁面积 ${buildingRow.leasable_area} ㎡`,
            };
          }
        }
      }
    }

    const request = {
      p_source_id: id.trim(),
      p_expected_updated_at: expectedUpdatedAt ?? existing.updated_at,
      p_patch: cleanedData,
      ...(transaction.modification_reason && {p_reason:transaction.modification_reason}),
      p_request_id: crypto.randomUUID(),
    };
    const confirmRevision = (row: unknown): SubmissionResult =>
      matchesLeaseRevision(row, request, existing)
        ? { success: true, data: row as LeaseTransaction }
        : { success: false, error: unconfirmedLeaseRevision };
    if (isAdmin) {
      const revised = await adminSubmission<LeaseTransaction>('lease-submission/revise',request,userId);
      return confirmRevision(revised);
    }
    let { data, error } = await supabase.rpc('revise_lease_transaction_v1', request);
    if (
      error?.message?.includes('INVALID_LEASE_PATCH') &&
      ('is_manual_building' in cleanedData || 'is_manual_old_building' in cleanedData)
    ) {
      const legacyPatch = { ...cleanedData };
      delete legacyPatch.is_manual_building;
      delete legacyPatch.is_manual_old_building;
      if (Object.keys(legacyPatch).length > 0) {
        ({ data, error } = await supabase.rpc('revise_lease_transaction_v1', {
          ...request,
          p_patch: legacyPatch,
        }));
      }
    }
    if (error) {
      return {
        success: false,
        error: error.message === 'LEASE_VERSION_CONFLICT'
          ? "该记录已被其他人修改，请返回列表刷新后重新编辑，避免覆盖最新数据。"
          : "成交修改未保存，请核对记录或刷新后重试。",
      };
    }
    return confirmRevision(data);
  } catch (error) {
    const message = error instanceof Error ? error.message : "未知错误";
    return {
      success: false,
      error: `更新成交记录时发生错误: ${message}`,
    };
  }
}

/**
 * 获取当前用户的周进度
 * @param userId 用户 ID
 * @returns 周进度数据，包含已提交数量、目标数量和完成百分比
 * @throws Error 当用户 ID 缺失或数据库查询失败时
 * @example
 * const progress = await getWeeklyProgress('user-123');
 * console.log(`本周进度: ${progress.percentage}%`);
 */
export async function getWeeklyProgress(
  userId: string,
): Promise<WeeklyProgress> {
  // 参数验证
  if (!userId || !userId.trim()) {
    throw new Error("用户 ID 为必填参数");
  }
  try {
    // ========== 计算本周起止时间（周一至周日） ==========
    const now = new Date();
    const dayOfWeek = now.getDay(); // 0 (周日) 到 6 (周六)

    // 计算本周一（周一为一周的开始）
    // 如果今天是周日(0)，则周一在 6 天前；否则周一距离今天 (1 - dayOfWeek) 天
    const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const weekStart = new Date(now);
    weekStart.setDate(now.getDate() + mondayOffset);
    weekStart.setHours(0, 0, 0, 0);

    // 计算本周日（周日为一周的结束）
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 6);
    weekEnd.setHours(23, 59, 59, 999);

    // ========== 查询本周提交数 ==========
    const { count, error } = await supabase
      .from("lease_transactions_active_v1")
      .select("*", { count: "exact", head: true })
      .eq("submitter_id", userId.trim())
      .gte("created_at", weekStart.toISOString())
      .lte("created_at", weekEnd.toISOString());

    if (error) {
      handleError(error, "查询周进度失败");
    }

    const submittedCount = count || 0;
    const targetCount = 2;
    const percentage = Math.min(
      100,
      Math.round((submittedCount / targetCount) * 100),
    );

    return {
      submittedCount,
      targetCount,
      percentage,
    };
  } catch (error) {
    // 如果已经被 handleError 处理过，直接抛出
    if (error instanceof Error) {
      throw error;
    }
    handleError(error, "获取周进度时发生错误");
  }
}
