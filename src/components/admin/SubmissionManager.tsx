"use client";
import { snapshotSchema } from './projectAssignments';
import { closedPeriod } from './assignmentOwners';
import { directEdit } from '@/src/app/update/quarterlyEditLinks';
import { baselineComparator, baselineGrade, gradeGroups, gradeLabels, type BaselineBuilding } from '@/src/lib/buildings/baselineSort';
import { overviewRows, ownerProgress, statuses, type Status, type DraftRow } from './submissionOverview';
import { useSystemConfig } from '@/src/lib/system-config/client';
import { authorizeCriticalExport } from '@/src/utils/criticalExport';

import * as React from "react";
import { supabase } from "@/src/services/supabaseClient";
import { ProjectAssignmentWorkbench } from './ProjectAssignmentWorkbench';
import { BuildingSortManager } from "./BuildingSortManager";
import { MaskedText } from "@/src/components/demo";
import { attributionColumns, SubmissionRecords } from './quarterly-report/SubmissionRecords';
import type { SupplySubmission } from './quarterly-report/model';
import styles from './submission.module.css';
import type { DictBundle } from "./types";
import type { ColDef as AgColDef } from 'ag-grid-community';
import { Button } from '@/src/components/ui';
import { fetchAllSubmissionPages, submissionPageResult, FIELD_LABELS } from './submissionReliability';
import { useSubmissionRead, useSubmissionPeriod } from './useSubmissionRead';
import { logAction } from '@/src/utils/audit';
import { QuarterlyReportPanel } from './quarterly-report/QuarterlyReportPanel';
import { assessSubmissionPeriodLag } from '@/src/app/update/quarterlyPeriodStatus';
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle';
import { resolveAdminTitleSegments } from '@/src/lib/pageTitle';

const compactSelectClassName = 'max-sm:min-h-11 h-[var(--cd-control-height-sm)] rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-3 text-xs outline-none transition-colors focus:border-[var(--cd-color-brand)] focus:ring-2 focus:ring-[var(--cd-color-focus)]';

const GRADE_LABELS: Record<string, string> = { P: '超甲级', A: '甲级', B: '乙级', BP: '产业园' };
// dicts.building_grades 存原始 grade code（A/B/P/BP），resolveGradeCode 兼容旧的中文标签
const GRADE_LABEL_TO_CODE: Record<string, string> = { '甲级': 'A', '乙级': 'B', '产业园': 'BP', '超甲级': 'P', '超甲级(Premium)': 'P' };
function resolveGradeCode(raw: string): string {
  return GRADE_LABEL_TO_CODE[raw] ?? raw;
}

function ReadError({ message, retry }: { message: string; retry: () => void }) {
  return <div role="alert" className="my-2 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">读取失败：{message} <button type="button" className="underline" onClick={retry}>重试</button></div>;
}

// ─── 工具函数 ──────────────────────────────────────────────────────────────────

function getCurrentQuarter() {
  const now = new Date();
  return {
    year: now.getFullYear(),
    quarter: Math.ceil((now.getMonth() + 1) / 3),
  };
}

// ─── 填报进度（进度概览 + 用户明细 + 上传记录，按季度筛选）───────────────────

type PeopleDirectory = ReturnType<typeof useSubmissionRead<Record<string, string>>>;

interface UploadSession {
  date: string;
  time_range: string;
  building_count: number;
  session_index: number;
  timestamps: string[];
  buildingIds: string[];
}

function describeUploadGrades(buildingIds: string[], grades: Record<string, string> = {}) {
  const gradeSet = new Set<string>();
  for (const id of buildingIds) {
    const code = resolveGradeCode(grades[id] ?? '');
    if (code.includes('BP')) gradeSet.add('产业园');
    else if (code === 'A' || code === 'P') gradeSet.add('甲级');
    else if (code === 'B') gradeSet.add('乙级');
  }
  return gradeSet.size ? '含' + ['甲级', '乙级', '产业园'].filter(grade => gradeSet.has(grade)).join('') : '';
}

function QuarterBar({ period }: { period: ReturnType<typeof useSubmissionPeriod> }) {
  const dq = getCurrentQuarter();
  const { year, quarter, setYear, setQuarter, configured } = period;
  const [chosenYear, setCfgYear] = React.useState<number>();
  const [chosenQuarter, setCfgQuarter] = React.useState<number>();
  const cfgYear = chosenYear ?? configured.data?.year ?? dq.year;
  const cfgQuarter = chosenQuarter ?? configured.data?.quarter ?? dq.quarter;
  const [saving, setSaving] = React.useState(false);

  const rollout = useSubmissionRead('quarterly-rollout-status', async () => {
    const { data, error } = await supabase.rpc('get_quarterly_rollout_status');
    if (error) throw error;
    const status = Array.isArray(data) ? data[0] : data;
    if (typeof status?.quarter_configuration_frozen !== 'boolean') throw new Error('无法确认季度切换是否开放');
    return status as { quarter_configuration_frozen: boolean };
  });
  const quarterChangesBlocked = rollout.loading || Boolean(rollout.error) || rollout.data?.quarter_configuration_frozen !== false;

  async function handleSaveConfig() {
    if (quarterChangesBlocked) return;
    setSaving(true);
    try {
      const { error } = await supabase.rpc('set_current_submission_period_v2', {
        p_year: cfgYear,
        p_quarter: cfgQuarter,
      });
      if (error) throw error;
      logAction(undefined, 'CONFIG_CHANGE', {
        config_area: 'quarterly_submission_period',
        config_name: '当前季度填报周期',
        year: cfgYear,
        quarter: cfgQuarter,
        target_name: `${cfgYear} Q${cfgQuarter} 季度填报周期`,
      });
      setYear(cfgYear);
      setQuarter(cfgQuarter);
      setCfgYear(undefined);
      setCfgQuarter(undefined);
      configured.reload();
    } catch (error: any) {
      console.error('[SubmissionManager] failed to update submission period', error);
      if (error?.message?.includes('quarter_configuration_frozen')) rollout.reload();
      alert(error?.message?.includes('quarter_configuration_frozen')
        ? '季度切换暂时关闭，仍可保存草稿和提交。'
        : error?.message?.includes('submission_period_cannot_move_backward')
        ? '为避免误覆盖草稿，当前填报周期不允许直接向过去回退。'
        : `切换填报周期失败：${error?.message || '未知错误'}`);
    } finally {
      setSaving(false);
    }
  }

  const years = [...new Set([...Array.from({ length: 5 }, (_, i) => dq.year - 2 + i), year, configured.data?.year ?? year])].sort();
  const periodLag = configured.data ? assessSubmissionPeriodLag(configured.data.year, configured.data.quarter) : null;
  const isAdvancingPeriod = Boolean(configured.data && (cfgYear * 4 + cfgQuarter) > (configured.data.year * 4 + configured.data.quarter));

  return (
    <section aria-label="季度切换" className="shrink-0 border-b border-slate-200 bg-[var(--cd-color-surface)] px-3 py-2 text-sm sm:px-5">
      {configured.error && <ReadError message={configured.error} retry={configured.reload} />}
      {rollout.error && <ReadError message={`季度切换状态读取失败，暂不允许切换：${rollout.error}`} retry={rollout.reload} />}
      {rollout.data?.quarter_configuration_frozen && <div role="status" className="rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">季度切换暂时关闭，仍可保存草稿和提交。<button type="button" className="ml-2 underline" onClick={rollout.reload}>重新读取切换状态</button></div>}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <h2 className="font-semibold max-sm:sr-only">季度切换</h2>
        <div className="flex flex-wrap items-center gap-2">
          {configured.data && <span>全员开放 {configured.data.year} Q{configured.data.quarter}</span>}
        <select
          disabled={saving || configured.loading || !!configured.error}
          aria-label="配置填报年份"
          value={cfgYear}
          onChange={(e) => setCfgYear(Number(e.target.value))}
          className={compactSelectClassName}
        >
          {[...new Set([dq.year - 1, dq.year, dq.year + 1, cfgYear])].sort().map((y) => (
            <option key={y} value={y}>
              {y}年
            </option>
          ))}
        </select>
        <select
          disabled={saving || configured.loading || !!configured.error}
          aria-label="配置填报季度"
          value={cfgQuarter}
          onChange={(e) => setCfgQuarter(Number(e.target.value))}
          className={compactSelectClassName}
        >
          {[1, 2, 3, 4].map((q) => (
            <option key={q} value={q}>
              Q{q}
            </option>
          ))}
        </select>
        <Button size="sm" onClick={handleSaveConfig} disabled={saving || configured.loading || !!configured.error || quarterChangesBlocked}>
          {saving ? "保存中..." : "保存"}
        </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="max-sm:min-w-[7.1rem]">查看统计</span>
        <select
          aria-label="统计年份"
          value={year}
          onChange={(e) => setYear(Number(e.target.value))}
          className={compactSelectClassName}
        >
          {years.map((y) => (
            <option key={y} value={y}>
              {y}年
            </option>
          ))}
        </select>
        <select
          aria-label="统计季度"
          value={quarter}
          onChange={(e) => setQuarter(Number(e.target.value))}
          className={compactSelectClassName}
        >
          {[1, 2, 3, 4].map((q) => (
            <option key={q} value={q}>
              Q{q}
            </option>
          ))}
        </select>
      </div>
      </div>
        {periodLag?.isLagging ? (
          <span role="status" aria-label="季度切换提醒" className="inline-flex flex-wrap items-center gap-x-2 text-[13px] text-amber-900">
            <span>当前 {periodLag.configuredYear} Q{periodLag.configuredQuarter}，待切换至 {periodLag.calendarYear} Q{periodLag.calendarQuarter}</span>
            {!quarterChangesBlocked && (cfgYear !== periodLag.calendarYear || cfgQuarter !== periodLag.calendarQuarter) && (
              <button
                type="button"
                onClick={() => { setCfgYear(periodLag.calendarYear); setCfgQuarter(periodLag.calendarQuarter); }}
                className="min-h-8 whitespace-nowrap font-semibold text-amber-900 underline underline-offset-2 hover:text-amber-950"
              >
                选为 {periodLag.calendarYear} Q{periodLag.calendarQuarter}
              </button>
            )}
          </span>
        ) : null}
        {isAdvancingPeriod && (
          <span className="text-[13px] text-[var(--cd-color-text-secondary)]">切换至 {cfgYear} Q{cfgQuarter} 后旧草稿将转入历史，请核对近期提前填报。</span>
        )}
    </section>
  );
}

function SubmissionProgressSection({ dicts, period, people, buildingNamesReady }: {
  dicts: DictBundle; period: ReturnType<typeof useSubmissionPeriod>; people: PeopleDirectory; buildingNamesReady: boolean;
}) {
  const orders = useSystemConfig().submarket_order;
  const { year, quarter, configured } = period;
  const [expandedUser, setExpandedUser] = React.useState<string | null>(null);
  const [expandedSessions, setExpandedSessions] = React.useState<
    UploadSession[]
  >([]);
  const sessionsWithGrades = React.useMemo(() => expandedSessions.map(session => ({
    ...session, gradeSummary: describeUploadGrades(session.buildingIds, dicts.building_grades),
  })), [expandedSessions, dicts.building_grades]);
  const [expandedLoading, setExpandedLoading] = React.useState(false);
  const historical = closedPeriod({year,quarter},period.assignmentPeriod);
  const progressKey = `${year}:Q${quarter}:${historical ? 'history' : 'active'}`;
  const [kind,setKind] = React.useState<'regular'|'future'>('regular');
  const [showPeople,setShowPeople] = React.useState(false);
  const [status,setStatus] = React.useState('');
  const [grade,setGrade] = React.useState('');
  const [market,setMarket] = React.useState('');
  const [owner,setOwner] = React.useState('');
  const progress = useSubmissionRead(progressKey, fetchData, period.ready && !configured.loading);
  const drafts = useSubmissionRead('drafts:' + progressKey, signal => fetchAllSubmissionPages<DraftRow>((from, to) =>
    supabase.from('update_drafts').select('user_id,record_year,record_quarter,draft_data').eq('record_year',year).eq('record_quarter',quarter)
      .order('updated_at', { ascending: false }).order('id').range(from,to).abortSignal(signal), signal), period.ready);
  const rows = React.useMemo(() => {
    if (!progress.data) return [];
    const data = progress.data[kind];
    const projects = kind === 'regular' ? progress.data.regular.projects.map((b): BaselineBuilding => ({
      id: b.id, name: dicts.buildings?.[b.id] || '—', grade: dicts.building_grades?.[b.id] ?? null,
      submarket: dicts.building_submarkets?.[b.id] ?? null, sort_order: Number(dicts.building_sort_orders?.[b.id]),
    })) : progress.data.future.projects;
    return overviewRows(projects,data.assignments,data.submissions,drafts.data ?? [],kind,year,quarter,progress.data.eligible).sort(baselineComparator(orders));
  },[progress.data,kind,dicts,drafts.data,year,quarter,orders]);
  const stats = React.useMemo(() => ownerProgress(rows).map(s => ({...s, name: people.data?.[s.id] || '未署名'}))
    .sort((a,b) => a.name.localeCompare(b.name,'zh-CN')), [rows,people.data]);
  const sessionRequest = React.useRef(0);
  const [expandedKey, setExpandedKey] = React.useState('');
  const [expandedError, setExpandedError] = React.useState('');
  const [downloading, setDownloading] = React.useState(false);
  React.useEffect(() => () => { sessionRequest.current += 1; }, []);

  function previewUserSubmission(stat: {user_id:string;user_name:string}) {
    logAction(undefined, 'VIEW_USER_SUBMISSION', {
      subject_user_id: stat.user_id,
      subject_user_name: stat.user_name,
      year: configured.data?.year ?? null,
      quarter: configured.data?.quarter ?? null,
      selected_statistics_year: year,
      selected_statistics_quarter: quarter,
      target_name: stat.user_name || stat.user_id,
    });
    window.open(`/update?as=${stat.user_id}`, "_blank", "noopener,noreferrer");
  }

  async function fetchData(signal: AbortSignal) {
    const [stock,future,assigned,formal,futureAssigned,futureFormal,directory] = await Promise.all([
      fetchAllSubmissionPages<{id:string}>((from,to) => supabase.from('buildings').select('id').eq('is_active',true)
        .eq('tracking_scope','tracked').eq('project_type','stock').eq('quarterly_reporting_enabled',true).order('id').range(from,to).abortSignal(signal),signal),
      fetchAllSubmissionPages<BaselineBuilding>((from,to) => supabase.from('future_supplies').select('id,name,grade,submarket')
        .not('is_entered_market','is',true).eq('quarterly_reporting_enabled',true).order('id').range(from,to).abortSignal(signal),signal),
      submissionPageResult((from,to) => supabase.from('building_assignments').select('user_id, building_id').neq('user_id','')
        .order('id').range(from,to).abortSignal(signal),signal),
      // The summary RPC groups stock by COALESCE(owner_user_id, user_id).
      submissionPageResult<{user_id:string;building_id:string}>((from,to) => supabase.rpc('get_quarterly_submission_summary',{p_year:year,p_quarter:quarter})
        .order('building_id').order('user_id').range(from,to).abortSignal(signal),signal),
      submissionPageResult((from,to) => supabase.from('future_supply_assignments').select('future_supply_id,user_id')
        .eq('record_year',year).eq('record_quarter',quarter).order('id').range(from,to).abortSignal(signal),signal),
      submissionPageResult((from,to) => supabase.from('future_supply_submissions').select('future_supply_id,user_id,owner_user_id')
        .eq('record_year',year).eq('record_quarter',quarter).order('id').range(from,to).abortSignal(signal),signal),
      historical ? null : supabase.rpc('project_assignment_snapshot_v1',{
        p_kind:'people',p_year:year,p_quarter:quarter,
      }).abortSignal(signal),
    ]);
    const snapshot = snapshotSchema.safeParse(directory?.data);
    if (!historical && (directory?.error || !snapshot.success)) throw new Error('有效负责人读取失败');
    return {
      eligible: snapshot.success ? new Set(snapshot.data.people.map(person => person.id)) : null,
      regular: { projects: stock, assignments: assigned.data.map(a => ({...a,id:a.building_id})),
        submissions: formal.data.map(a => ({...a,id:a.building_id})) },
      future: { projects: future, assignments: futureAssigned.data.map(a => ({...a,id:a.future_supply_id})),
        submissions: futureFormal.data.map(a => ({...a,id:a.future_supply_id})) },
    };
  }

  async function handleExpandUser(userId: string, force = false) {
    const request = ++sessionRequest.current;
    if (!force && expandedUser === userId) { setExpandedUser(null); return; }
    setExpandedUser(userId);
    setExpandedKey(progressKey);
    setExpandedSessions([]);
    setExpandedError('');
    setExpandedLoading(true);
    try {
      const data = await fetchAllSubmissionPages<any>((from, to) => supabase.from('quarterly_submissions').select('created_at, building_id').eq('record_year', year).eq('record_quarter', quarter).eq('user_id', userId).order('created_at', { ascending: false }).order('id').range(from, to));
      if (request !== sessionRequest.current) return;

    // 按精确时间戳分组 —— 同一批提交的楼宇共享同一个 created_at
    const tsMap = new Map<string, Set<string>>();
    for (const row of data || []) {
      if (!tsMap.has(row.created_at)) tsMap.set(row.created_at, new Set());
      tsMap.get(row.created_at)!.add(row.building_id);
    }
    const batches: { timestamps: string[]; buildingIds: Set<string> }[] = [];
    for (const [ts, buildingIds] of tsMap) {
      batches.push({ timestamps: [ts], buildingIds });
    }
    // 按时间降序排列（最新的在前）
    batches.sort((a, b) => new Date(b.timestamps[0]).getTime() - new Date(a.timestamps[0]).getTime());

    // 最新的批次编号最大（第N次），最旧的编号最小（第1次）
    const totalCount = batches.length;
    const sessions = batches.map((batch, i) => buildSession(batch.timestamps, totalCount - i, [...batch.buildingIds]));

    setExpandedSessions(sessions);
    } catch (error) {
      if (request === sessionRequest.current) setExpandedError(error instanceof Error ? error.message : '上传记录读取失败');
    } finally { if (request === sessionRequest.current) setExpandedLoading(false); }
  }

  function buildSession(
    timestamps: string[],
    sessionIndex: number,
    buildingIds: string[],
  ): UploadSession {
    const first = new Date(timestamps[0]);
    const last = new Date(timestamps[timestamps.length - 1]);
    const dateStr = first.toLocaleDateString("zh-CN").replace(/\//g, "-");
    const timeStr =
      timestamps.length === 1
        ? first.toLocaleTimeString("zh-CN", {
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          })
        : `${first.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false })}~${last.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false })}`;
    return {
      date: dateStr,
      time_range: timeStr,
      building_count: buildingIds.length,
      session_index: sessionIndex,
      timestamps,
      buildingIds,
    };
  }

  async function handleDownloadSession(
    userId: string,
    userName: string,
    session: UploadSession,
  ) {
    const request = sessionRequest.current;
    if (downloading || !buildingNamesReady || expandedKey !== progressKey || expandedUser !== userId) return;
    setDownloading(true);
    try {
    const data = await fetchAllSubmissionPages<any>((from, to) => supabase.from('quarterly_submissions').select('*').eq('record_year', year).eq('record_quarter', quarter).eq('user_id', userId).in('created_at', session.timestamps).order('created_at').order('id').range(from, to));
    if (request !== sessionRequest.current) return;
    if (!data.length) throw new Error('该批次无可下载记录，请重新加载上传记录');
    const filtered = data;

    // 同一 session 内按 building_id 去重（保留最后一条）
    const deduped = new Map<string, typeof filtered[0]>();
    for (const r of filtered) {
      deduped.set(r.building_id, r);
    }
    const uniqueRows = Array.from(deduped.values());

    const compare = baselineComparator(orders);
    const project = (id:string) => ({
      id, name: dicts.buildings?.[id] ?? '', grade: dicts.building_grades?.[id] ?? null,
      submarket: dicts.building_submarkets?.[id] ?? null, sort_order: Number(dicts.building_sort_orders?.[id]),
    });
    uniqueRows.sort((a,b) => compare(project(a.building_id),project(b.building_id)));

    // 构建 Excel 行：按等级分组，组间插入分隔行
    const excelRows: Record<string, any>[] = [];
    const COL_HEADERS = ['项目名称', '年份', '季度', '总面积', '报价租金', '物业费', '表面租金', '免租期', '净有效租金', '空置率', '空置面积', '业主', '物业', '备注', '提交时间'];

    // 按等级分组：P(超甲) 合并进 A(甲级)，不单独分组
    const groups = new Map<string, typeof uniqueRows>();
    for (const r of uniqueRows) {
      const raw = resolveGradeCode(dicts.building_grades?.[r.building_id] ?? '');
      const g = raw === 'P' ? 'A' : raw;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g)!.push(r);
    }

    for (const [grade, rows] of groups) {
      // 如果有多个等级分组，插入分隔行
      if (groups.size > 1) {
        const label = GRADE_LABELS[grade] ?? grade;
        const sepRow: Record<string, any> = {};
        sepRow['项目名称'] = `━━ ${label} ━━`;
        for (const col of COL_HEADERS) {
          if (col !== '项目名称') sepRow[col] = null;
        }
        excelRows.push(sepRow);
      }

      for (const r of rows) {
        excelRows.push({
          项目名称: dicts.buildings?.[r.building_id] || r.building_id,
          年份: r.record_year,
          季度: r.record_quarter,
          总面积: r.total_area,
          报价租金: r.asking_rent,
          物业费: r.management_fee,
          表面租金: r.face_rent,
          免租期: r.rent_free_period,
          净有效租金: r.net_effective_rent,
          空置率: r.vacancy_rate,
          空置面积: r.vacant_area,
          业主: r.owner,
          物业: r.property_management,
          备注: r.notes,
          提交时间: new Date(r.created_at).toLocaleString("zh-CN", { hour12: false }),
        });
      }
    }

    const { createWorkbook, addRecords, workbookBlob } = await import('@/src/lib/excel');
    if (request !== sessionRequest.current) return;
    const wb = createWorkbook();
    addRecords(wb, '填报数据', excelRows);
    const [file, { default: saveAs }] = await Promise.all([workbookBlob(wb), import('file-saver')]);
    const firstTs = new Date(session.timestamps[session.timestamps.length - 1]);
    const dateNum = `${firstTs.getFullYear()}${String(firstTs.getMonth() + 1).padStart(2, '0')}${String(firstTs.getDate()).padStart(2, '0')}`;
    const timeNum = `${String(firstTs.getHours()).padStart(2, '0')}${String(firstTs.getMinutes()).padStart(2, '0')}`;
    const gradeSummary = describeUploadGrades(session.buildingIds, dicts.building_grades);
    const gradePart = gradeSummary ? `_${gradeSummary}` : '';
    const safeUserName = userName.replace(/[\/\\:*?"<>|]/g, "_");
    const filename = `${year}Q${quarter}_${dateNum}_${safeUserName}_第${session.session_index}次_${timeNum}${gradePart}.xlsx`;
    await authorizeCriticalExport('EXPORT_DATA', 'quarterly_submissions', uniqueRows.length);
    if (request !== sessionRequest.current) return;
    saveAs(file, filename);
    logAction(undefined, 'EXPORT_DATA', {
      export_type: 'quarterly_submission_session',
      record_count: uniqueRows.length,
      file_name: filename,
      subject_user_id: userId,
      subject_user_name: userName,
      year,
      quarter,
      session_index: session.session_index,
      target_name: filename,
    });
    } catch (error) { if (request === sessionRequest.current) alert(`下载失败：${error instanceof Error ? error.message : '未知错误'}`); }
    finally { setDownloading(false); }
  }

  if (progress.error) return <ReadError message={progress.error} retry={progress.reload} />;
  if (!period.ready || configured.loading || progress.loading) return <p role="status" aria-label="正在读取填报进度">正在读取填报进度…</p>;
  const assigned = rows.filter(row => row.owners.length);
  const rate = assigned.length ? Math.round(100 * assigned.filter(row => row.done).length / assigned.length) : 0;
  const markets = [...new Set(rows.map(row => row.submarket?.trim() || '未分商圈'))];
  const visible = rows.filter(row => (!status || row.status === status) && (!grade || baselineGrade(row.grade) === grade)
    && (!market || (row.submarket?.trim() || '未分商圈') === market)
    && (!owner || (owner === 'none' ? !row.owners.length : row.owners.includes(owner))));
  const selectClass = 'min-h-11 min-w-0 rounded-lg border border-slate-300 bg-[var(--cd-color-surface)] px-2';
  const codes = Object.keys(statuses) as Status[];
  const reset = () => { setStatus(''); setGrade(''); setOwner(''); setMarket(''); };
  return <div className="space-y-4 text-sm text-slate-800">
    <section aria-label="填报进度总览" className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-[var(--cd-radius-lg)] bg-[var(--cd-color-surface)] p-2 sm:px-4 sm:py-3">
      <div className="flex gap-1">
        {(['regular','future'] as const).map(key => <button key={key} aria-pressed={key === kind}
          className="min-h-11 rounded-lg px-3 aria-pressed:bg-[#003e7e] aria-pressed:font-semibold aria-pressed:text-white"
          onClick={() => { setKind(key); reset(); setExpandedUser(null); sessionRequest.current++; }}>
          {key === 'regular' ? '存量楼宇' : '未来供应'} · {progress.data?.[key].projects.length}
        </button>)}
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 tabular-nums">
        <span>已分配 {assigned.length}</span>
        <span>未分配 {rows.length-assigned.length}</span>
        <div><span>记录覆盖率</span> <strong>{rate}%</strong></div>
      </div>
    </section>
    {drafts.error ? <ReadError message={drafts.error} retry={drafts.reload}/> : !drafts.data ? <p>正在读取草稿…</p> :
      <div className="flex flex-wrap gap-2">
        {codes.map(code => <button key={code} aria-pressed={status === code}
          className={'min-h-11 rounded-lg px-3 font-medium aria-pressed:ring-2 aria-pressed:ring-current '+statuses[code].color}
          onClick={() => setStatus(status === code ? '' : code)}>{statuses[code].label} {rows.filter(row => row.status === code).length}</button>)}
      </div>}
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,28%)]">
      <section className={`${styles.readingSurface} min-w-0 px-3 py-2 sm:p-4`} aria-label="项目进度">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(3,minmax(0,1fr))_auto]">
          <select aria-label="大类" className={selectClass} value={grade} onChange={e => setGrade(e.target.value)}>
            <option value="">全部大类</option>{gradeGroups.map(g => <option key={g} value={g}>{gradeLabels[g]}</option>)}
          </select>
          <select aria-label="商圈" className={selectClass} value={market} onChange={e => setMarket(e.target.value)}>
            <option value="">全部商圈</option>{markets.map(m => <option key={m}>{m}</option>)}
          </select>
          <select aria-label="负责人" className={selectClass} value={owner} onChange={e => setOwner(e.target.value)}>
            <option value="">全部负责人</option><option value="none">未分配</option>
            {stats.map(s => <option value={s.id} key={s.id}>{s.name}</option>)}
          </select>
          <button className="min-h-11 px-2 text-[#003e7e]" onClick={reset}>重置筛选</button>
        </div>
        {kind === 'regular' && !buildingNamesReady ? <p className="py-4">正在读取楼宇…</p> : drafts.data && <>
          {!visible.length && <p className="py-4">没有符合条件的项目</p>}
          <ul className="mt-3 divide-y divide-slate-200">
            {visible.map(row => {
              const group = baselineGrade(row.grade);
              return <li key={row.id} data-status={row.status}>
                <a href={directEdit(row.id,{year,quarter},'overview')} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-3 hover:bg-blue-50/50 sm:grid-cols-[minmax(0,1fr)_minmax(5rem,18%)_8rem_auto]">
                  <span className="min-w-0 break-words"><strong className="font-semibold text-[#003e7e]">{row.name}</strong>
                    <span className="mt-1 block text-slate-600">{[group && gradeLabels[group],row.submarket].filter(Boolean).join(' · ')}</span></span>
                  <span className="min-w-0 break-words text-slate-700 max-sm:col-start-1 max-sm:row-start-2">
                    {row.owners.length ? <MaskedText>{row.owners.map(id => people.data?.[id] ?? '—').join('、')}</MaskedText> : '未分配'}</span>
                  <span className={'justify-self-end rounded-md px-2 py-1 font-medium max-sm:col-start-2 max-sm:row-start-1 sm:justify-self-start '+statuses[row.status].color}>
                    {statuses[row.status].label}</span>
                  <span className="justify-self-end text-[#003e7e]">去填报页直改 →</span>
                </a>
                {row.details.length > 0 && <details className="pb-2">
                  <summary className="min-h-9 cursor-pointer py-1 text-slate-700">草稿明细</summary>
                  {row.details.map((entry,index) => <div className="flex flex-wrap gap-x-4 gap-y-1 break-words py-1" key={index}>
                    {Object.entries(entry.values).map(([field,value]) => <span className="min-w-0" key={field}>{FIELD_LABELS[field]} <strong>{String(value)}</strong></span>)}
                  </div>)}
                </details>}
              </li>;
            })}
          </ul>
        </>}
      </section>
      <section aria-label="填报人员明细" className="min-w-0 max-lg:row-start-1">
        <h3 className="mb-2 hidden font-semibold lg:block">负责人进度</h3>
        <button className="flex min-h-11 w-full items-center justify-between font-semibold lg:hidden"
          aria-expanded={showPeople} onClick={() => setShowPeople(!showPeople)}>
          负责人进度 · {stats.length} 人<span className="font-normal text-[#003e7e]">{showPeople ? '收起' : '展开'}</span>
        </button>
        {people.error ? <ReadError message={people.error} retry={people.reload} /> : people.loading ?
          <p role="status">正在加载人员明细…</p> :
          <div className={'grid gap-2 sm:grid-cols-2 lg:grid-cols-1 '+(showPeople ? '' : 'max-lg:hidden')}>
            {stats.map(s => {
              const expanded = expandedUser === s.id && expandedKey === progressKey;
              return <article key={s.id} className="min-w-0 rounded-lg bg-[var(--cd-color-surface)] px-3 pt-3">
                <div className="flex items-center justify-between gap-2">
                  <button className="min-w-0 break-words text-left font-semibold text-[#003e7e]" onClick={() => setOwner(owner === s.id ? '' : s.id)}>
                    <MaskedText>{s.name}</MaskedText></button>
                  <span className="shrink-0 tabular-nums">已交 {s.completed}/{s.total} · <strong>{s.rate}%</strong></span>
                </div>
                <div className="mt-2 h-1 overflow-hidden rounded-full bg-slate-200"><div className="h-full bg-emerald-600" style={{width:s.rate+'%'}}/></div>
                <div className="flex flex-wrap gap-x-4 text-[#003e7e]">
                  {kind === 'regular' && <button aria-label={'查看 '+s.name+' 的上传记录'} className="min-h-11" aria-expanded={expanded} onClick={() => void handleExpandUser(s.id)}>上传记录</button>}
                  <button className="min-h-11" onClick={() => previewUserSubmission({user_id:s.id,user_name:s.name})}>预览填报页</button>
                </div>
                {expanded && <div className="pb-3">
                  {expandedError ? <ReadError message={expandedError} retry={() => void handleExpandUser(s.id,true)}/> :
                    expandedLoading ? '读取中…' : !expandedSessions.length ? '暂无上传记录' : <>
                      <p>{buildingNamesReady ? '上传记录（点击下载）' : '上传记录（楼宇目录就绪后可下载）'}</p>
                      {sessionsWithGrades.map(ses => <button key={ses.session_index} disabled={downloading || !buildingNamesReady}
                        className="min-h-11 text-left text-[#003e7e] disabled:opacity-50" onClick={() => void handleDownloadSession(s.id,s.name,ses)}>
                        {ses.date} {ses.time_range}{ses.gradeSummary && ' · '+ses.gradeSummary} · {ses.building_count}项</button>)}
                    </>}
                </div>}
              </article>;
            })}
            {!stats.length && <p>尚未分配项目</p>}
          </div>}
      </section>
    </div>
  </div>;
}

function SubmissionDataSection({ dicts, period }: { dicts: DictBundle; period: ReturnType<typeof useSubmissionPeriod> }) {
  const { year, quarter } = period;
  const [userId, setUserId] = React.useState("all");
  const [adminOnly,setAdminOnly] = React.useState(false);
  const [showLog, setShowLog] = React.useState(false);
  const requestKey = `${year}:Q${quarter}:${userId}:${adminOnly}`;
  const result = useSubmissionRead(requestKey, () => fetchAllSubmissionPages<any>((from, to) => {
    let query = supabase.from('quarterly_submissions').select('*').eq('record_year', year).eq('record_quarter', quarter).order('created_at', { ascending: false }).order('id');
    if (userId !== 'all') query = query.eq('user_id', userId);
    if (adminOnly) query = query.eq('submission_source','admin_override');
    return query.range(from, to);
  }));
  const rows = result.data || [];
  const loading = result.loading;
  const logs = useSubmissionRead(requestKey, () => fetchAllSubmissionPages<any>((from, to) => {
    let query = supabase.from('audit_logs').select('*').eq('action_type', adminOnly ? 'ADMIN_QUARTERLY_OVERRIDE' : 'SUBMIT_QUARTERLY_DATA').eq('details->>year', String(year)).eq('details->>quarter', String(quarter)).order('occurred_at', { ascending: false }).order('id');
    if (adminOnly) query = query.eq('target_table','quarterly_submissions');
    if (userId !== 'all') query = query.eq(adminOnly?'details->>owner_user_id':'user_id', userId);
    return query.range(from, to);
  }), showLog);
  const logRows = logs.data || [];
  const logLoading = logs.loading;

  // AG Grid 列定义
  const dataColumns = React.useMemo<AgColDef[]>(() => [
    { headerName: '项目名称', field: 'building_id', width: 152, pinned: 'left', lockPinned: true, lockPosition: 'left', valueFormatter: ({ value }) => dicts.buildings?.[value] || value?.slice(0, 8) || '-' },
    { headerName: '#', field: 'index', width: 48, valueGetter: ({ node }) => (node?.rowIndex ?? 0) + 1 },
    { headerName:'直改', width:88, sortable:false, cellRenderer:(p:{data?:{building_id:string}})=>p.data?<a className="text-[#003e7e] hover:underline" aria-label="去填报页直改" href={directEdit(p.data.building_id,{year,quarter})}>填报页 →</a>:null },
    ...attributionColumns(dicts),
    { headerName: '总面积', field: 'total_area', width: 84, type: 'numericColumn', valueFormatter: ({ value }) => value?.toLocaleString() ?? '-' },
    { headerName: '报价租金', field: 'asking_rent', width: 84, type: 'numericColumn', valueFormatter: ({ value }) => value?.toLocaleString() ?? '-' },
    { headerName: '物业费', field: 'management_fee', width: 72, type: 'numericColumn', valueFormatter: ({ value }) => value?.toLocaleString() ?? '-' },
    { headerName: '表面租金', field: 'face_rent', width: 84, type: 'numericColumn' },
    { headerName: '免租期', field: 'rent_free_period', width: 72, type: 'numericColumn' },
    { headerName: '净有效租金', field: 'net_effective_rent', width: 98, type: 'numericColumn', cellStyle: { fontWeight: 'bold', color: '#003e7e' }, valueFormatter: ({ value }) => value?.toFixed(1) ?? '-' },
    { headerName: '空置率', field: 'vacancy_rate', width: 74, type: 'numericColumn', valueFormatter: ({ value }) => value != null ? `${value}%` : '-' },
    { headerName: '空置面积', field: 'vacant_area', width: 88, type: 'numericColumn', valueFormatter: ({ value }) => value?.toLocaleString() ?? '-' },
    { headerName: '业主', field: 'owner', width: 94 },
    { headerName: '物业', field: 'property_management', width: 94 },
    { headerName: '备注', field: 'notes', width: 114 },
  ], [dicts,year,quarter]);

  const userOptions = React.useMemo(() => {
    const list = Object.entries(dicts.user_roles || {}).map(([id, name]) => ({
      id,
      name,
    }));
    list.sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }, [dicts.user_roles]);

  return (
    <div className="flex flex-col h-full min-h-0 overflow-hidden">
      {/* 筛选栏 */}
      <div className="shrink-0 flex items-center gap-3 mb-4 flex-wrap">
        <div className="flex items-center gap-2">
          <span className="text-xs text-zinc-500 font-medium">用户</span>
          <select
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
            className={`${compactSelectClassName} min-w-[120px]`}
          >
            <option value="all">全部用户</option>
            {userOptions.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </div>

        <label className="flex min-h-10 items-center gap-2 text-sm text-slate-800">
          <input type="checkbox" checked={adminOnly} onChange={event=>setAdminOnly(event.target.checked)}/>
          仅看管理员改过的记录
        </label>
        <span className="ml-auto text-xs text-zinc-600">
          {loading ? "加载中…" : result.error ? "记录数量未知" : `${rows.length} 条记录`}
        </span>


        <button
          onClick={() => setShowLog(value => !value)}
          className={`text-xs px-3 py-1.5 rounded-lg border transition ${showLog ? "bg-zinc-100 border-zinc-400 text-zinc-700" : "border-zinc-300 text-zinc-500 hover:bg-zinc-50"}`}
        >
          {showLog ? "收起操作日志" : "操作日志"}
        </button>
      </div>

      {result.error && <ReadError message={result.error} retry={result.reload} />}

      {/* 数据表 - AG Grid */}
      <div className={`${styles.readingSurface} min-h-0 flex-1 overflow-hidden`}>
        <SubmissionRecords dicts={dicts}
          columns={dataColumns}
          data={rows}
          loading={loading}
          emptyMessage={result.error ? "数据读取失败，不能判断是否存在提交记录" : "当前筛选条件下没有提交记录"}
        />
      </div>

      {/* 操作日志（可折叠） */}
      {showLog && (
        <div className="shrink-0 mt-3 rounded-lg border border-zinc-200 bg-zinc-50/50 overflow-hidden">
          <div className="px-4 py-2.5 bg-zinc-100 text-xs font-semibold text-zinc-600 border-b border-zinc-200">
            当前提交操作日志（{year}Q{quarter}；已应用用户筛选）
          </div>
          <div className="max-h-60 overflow-auto">
            {logs.error ? <ReadError message={logs.error} retry={logs.reload} /> : logLoading ? (
              <div className="flex items-center justify-center py-6">
                <div className="h-5 w-5 animate-spin rounded-full border-2 border-[#003e7e] border-t-transparent" />
              </div>
            ) : logRows.length === 0 ? (
              <div className="text-center py-6 text-xs text-zinc-600">
                当前筛选下没有操作记录
              </div>
            ) : (
              <table className="w-full text-xs text-left">
                <thead className="sticky top-0 bg-zinc-50">
                  <tr>
                    <th className="px-3 py-2 font-medium">时间</th>
                    <th className="px-3 py-2 font-medium">用户</th>
                    <th className="px-3 py-2 font-medium">项目</th>
                    <th className="px-3 py-2 font-medium">数据摘要</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {logRows.map((r, i) => {
                    const payload = r.details || {};
                    const summary = adminOnly ? '管理员修改 · '+(payload.reason || '未填写原因') :
                      `提交 ${payload.record_count ?? payload.count ?? '-'} 项 · ${payload.tab ?? '-'}`;
                    return (
                      <tr key={r.id || i} className="hover:bg-zinc-50">
                        <td className="px-3 py-1.5 text-zinc-500">
                          {new Date(r.occurred_at).toLocaleString("zh-CN", {
                            hour12: false,
                          })}
                        </td>
                        <td className="px-3 py-1.5">{dicts.user_roles?.[r.user_id] || r.user_name || r.user_id || "-"}</td>
                        <td className="px-3 py-1.5">{r.target_name || payload.target_name || "批次事件"}</td>
                        <td className="px-3 py-1.5 text-zinc-500">{summary}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function FutureSupplySubmissionsSection({ dicts, period }: { dicts: DictBundle; period: ReturnType<typeof useSubmissionPeriod> }) {
  const { year, quarter } = period;
  const [adminOnly,setAdminOnly] = React.useState(false);
  const result = useSubmissionRead(`${year}:Q${quarter}:${adminOnly}`, () => fetchAllSubmissionPages<SupplySubmission>((from, to) => {
    let query = supabase.from('future_supply_submissions').select('*').eq('record_year',year).eq('record_quarter',quarter);
    if (adminOnly) query = query.eq('submission_source','admin_override');
    return query.order('created_at',{ascending:false}).order('id').range(from,to);
  }));
  const rows = result.data || [];
  const loading = result.loading;

  // AG Grid 列定义
  const futureSupplyColumns = React.useMemo<AgColDef[]>(() => [
    { headerName: '项目名称', field: 'future_supply_id', width: 152, pinned: 'left', lockPinned: true, lockPosition: 'left', valueFormatter: ({ value }) => dicts.future_supplies?.[value] || value || '-' },
    { headerName: '#', field: 'index', width: 48, valueGetter: ({ node }) => (node?.rowIndex ?? 0) + 1 },
    { headerName:'直改', width:88, sortable:false, cellRenderer:(p:{data?:{future_supply_id:string}})=>p.data?<a className="text-[#003e7e] hover:underline" aria-label="去填报页直改" href={directEdit(p.data.future_supply_id,{year,quarter})}>填报页 →</a>:null },
    ...attributionColumns(dicts),
    { headerName: '报价租金', field: 'asking_rent', width: 100, type: 'numericColumn' },
    { headerName: '物业费', field: 'management_fee', width: 90, type: 'numericColumn' },
    { headerName: '表面租金', field: 'face_rent', width: 100, type: 'numericColumn' },
    { headerName: '免租期', field: 'rent_free_period', width: 90, type: 'numericColumn' },
    { headerName: '净有效租金', field: 'net_effective_rent', width: 110, type: 'numericColumn', cellStyle: { fontWeight: 'bold', color: '#003e7e' } },
    { headerName: '空置面积', field: 'vacant_area', width: 100, type: 'numericColumn' },
    { headerName: '业主', field: 'owner', width: 120 },
    { headerName: '物业', field: 'property_management', width: 120 },
    { headerName: '备注', field: 'notes', width: 150 },
  ], [dicts,year,quarter]);


  return (
    <div className="flex flex-col h-full min-h-0">
      {/* 筛选栏 */}
      <div className="shrink-0 flex flex-wrap items-center gap-3 mb-4">
        <h3 className="text-sm font-semibold text-zinc-900">未来供应提交数据</h3>
        <span className="text-xs text-zinc-600">{loading ? "加载中…" : result.error ? "记录数量未知" : `${rows.length} 条记录`}</span>
        <label className="flex min-h-10 items-center gap-2 text-sm text-slate-800">
          <input type="checkbox" checked={adminOnly} onChange={event=>setAdminOnly(event.target.checked)}/>
          仅看管理员改过的记录
        </label>
      </div>

      {result.error && <ReadError message={result.error} retry={result.reload} />}
      {/* 数据表 */}
      <div className={`${styles.readingSurface} flex-1 min-h-0 overflow-auto`}>
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-[#003e7e] border-t-transparent" />
          </div>
        ) : result.error ? <p className="p-4 text-sm text-red-700">无法判断提交状态，请重试</p> : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-zinc-400">
            <svg className="w-12 h-12 mb-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
            </svg>
            <p className="text-sm">暂无未来供应提交数据</p>
          </div>
        ) : (
          <SubmissionRecords dicts={dicts}
            columns={futureSupplyColumns}
            data={rows}
            emptyMessage="暂无未来供应提交数据"
          />
        )}
      </div>
    </div>
  );
}

// ─── 主组件 ───────────────────────────────────────────────────────────────────

const tabs = [
  { key: 'overview', label: '收数总览' },
  { key: 'assign', label: '项目分配' },
  { key: 'review', label: '核查与发布' },
  { key: 'sort', label: '楼宇排序' },
] as const;

function currentTab() {
  const key = new URLSearchParams(window.location.search).get('tab');
  return tabs.find(t => t.key === key)?.key ?? 'overview';
}

function subscribeTab(listener: () => void) {
  window.addEventListener('popstate', listener);
  window.addEventListener('submission-tab', listener);
  return () => {
    window.removeEventListener('popstate', listener);
    window.removeEventListener('submission-tab', listener);
  };
}

export function SubmissionManager() {
  const period = useSubmissionPeriod();
  const subTab = React.useSyncExternalStore(subscribeTab, currentTab, () => 'overview' as const);
  useDocumentTitle(resolveAdminTitleSegments({ section: 'submissions', submissionTab: subTab }));
  const historical = closedPeriod(period,period.assignmentPeriod);
  const needsNames = subTab === 'overview' || subTab === 'review' || (subTab === 'assign' && historical);
  const people = useSubmissionRead('submission-people', async signal => {
    const { data } = await submissionPageResult((from, to) => supabase.from('user_roles').select('user_id, chinese_name, full_name').order('user_id').range(from, to).abortSignal(signal), signal);
    return Object.fromEntries(data.map(row => [row.user_id, row.chinese_name || row.full_name || row.user_id])) as Record<string, string>;
  }, needsNames);
  const buildingNames = useSubmissionRead<DictBundle>('submission-buildings', async signal => {
    const { data } = await submissionPageResult((from, to) => supabase.from('buildings').select('id, name, grade, submarket, sort_order').order('id').range(from, to).abortSignal(signal), signal);
    const names: Record<string, string> = {};
    const grades: Record<string, string> = {};
    const submarkets: Record<string, string> = {};
    const sortOrders: Record<string, string> = {};
    for (const row of data) {
      names[row.id] = row.name;
      if (row.grade) grades[row.id] = row.grade;
      if (row.submarket) submarkets[row.id] = row.submarket;
      sortOrders[row.id] = String(row.sort_order ?? 0);
    }
    return { buildings: names, building_grades: grades, building_submarkets: submarkets, building_sort_orders: sortOrders };
  }, needsNames);
  const futureNames = useSubmissionRead('submission-future-names', async signal => {
    const { data } = await submissionPageResult((from, to) => supabase.from('future_supplies').select('id, name').order('id').range(from, to).abortSignal(signal), signal);
    return Object.fromEntries(data.map(row => [row.id, row.name])) as Record<string, string>;
  }, subTab === 'review');
  const dicts = React.useMemo<DictBundle>(() => {
    const dictionaries: DictBundle = { ...buildingNames.data };
    if (people.data) dictionaries.user_roles = people.data;
    if (futureNames.data) dictionaries.future_supplies = futureNames.data;
    return dictionaries;
  }, [buildingNames.data, people.data, futureNames.data]);

  return (
    <div className={`${styles.workspace} flex h-full min-h-0 w-full min-w-0 flex-col overflow-y-auto`}>
      <QuarterBar period={period} />
      <div role="tablist" aria-label="填报管理" className="grid shrink-0 grid-cols-4 border-b border-slate-200 bg-[var(--cd-color-surface)] px-1 sm:flex sm:gap-3 sm:px-5">
        {tabs.map(t => (
          <button type="button" role="tab" key={t.key} aria-selected={subTab === t.key}
            className="min-h-11 border-b-2 border-transparent text-sm text-slate-600 aria-selected:border-[var(--cd-color-brand)] aria-selected:font-semibold aria-selected:text-[var(--cd-color-brand)] sm:px-4"
            onClick={() => {
              const url = new URL(window.location.href);
              if (url.searchParams.get('tab') === t.key) return;
              if (subTab === 'sort' && document.querySelector('[data-sort-dirty]') && !window.confirm('排序尚未确认保存，确定离开？')) return;
              url.searchParams.set('tab', t.key);
              window.history.pushState(null, '', url);
              window.dispatchEvent(new Event('submission-tab'));
            }}>{t.label}</button>
        ))}
      </div>
      <div key={subTab} role="tabpanel" className="min-h-80 min-w-0 flex-1 overflow-y-auto p-3 sm:p-5">
        {needsNames && buildingNames.error && <ReadError message={buildingNames.error} retry={buildingNames.reload} />}
        {needsNames && futureNames.error && <ReadError message={futureNames.error} retry={futureNames.reload} />}
        {subTab === 'overview' && <SubmissionProgressSection key={period.year + ':' + period.quarter} dicts={dicts} period={period} people={people} buildingNamesReady={Boolean(buildingNames.data)} />}
        {subTab === 'assign' && period.ready && !period.configured.loading && <ProjectAssignmentWorkbench
          year={period.year} quarter={period.quarter} activePeriod={period.assignmentPeriod} historicalNames={people.data} />}
        {subTab === 'review' && <>
          {people.error && <ReadError message={people.error} retry={people.reload} />}
          <QuarterlyReportPanel period={period} history={<SubmissionDataSection dicts={dicts} period={period} />}
            future={<FutureSupplySubmissionsSection dicts={dicts} period={period} />} />
        </>}
        {subTab === 'sort' && <BuildingSortManager />}
      </div>
    </div>
  );
}
