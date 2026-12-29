"use client";
import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { snapshotSchema } from './projectAssignments';
import { formDraft } from '@/src/lib/drafts/registry';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { closedPeriod } from './assignmentOwners';
import { Backfill } from '@/src/app/update/backfill/Backfill';
import { useAdminOperator } from '@/src/app/admin/adminOperatorEmail';
import { directEdit } from '@/src/app/update/quarterlyEditLinks';
import { baselineComparator, baselineGrade, gradeGroups, gradeLabels, type BaselineBuilding } from '@/src/lib/buildings/baselineSort';
import { overviewRows, ownerProgress, statuses, type Status, type DraftRow } from './submissionOverview';
import { useSystemConfig } from '@/src/lib/system-config/client';
import { authorizeCriticalExport } from '@/src/utils/criticalExport';

import * as React from "react";
import { ArrowUpDown, CalendarCog, Check, Copy, ExternalLink } from 'lucide-react';
import { supabase } from "@/src/services/supabaseClient";
import { ProjectAssignmentWorkbench } from './ProjectAssignmentWorkbench';
import { BuildingSortManager } from "./BuildingSortManager";
import { MaskedText } from "@/src/components/demo";
import { attributionColumns, SubmissionRecords } from './quarterly-report/SubmissionRecords';
import { formatUserDisplayName, type MetricRow, type SupplySubmission } from './quarterly-report/model';
import { exportUnifiedQuarterlyWorkbook } from './quarterly-report/exportQuarterlyWorkbook';
import { QuarterlyExcelActions } from './quarterly-report/QuarterlyExcelActions';
import { RestoreVersionDialog } from './quarterly-report/RestoreVersionDialog';
import { computeLatestRowIds } from './quarterly-report/restoreVersion';
import type { QuarterlyExportScope } from './quarterly-report/workbook';
import styles from './submission.module.css';
import layout from './quarterly-report/market.module.css';
import type { DictBundle } from "./types";
import type { ColDef as AgColDef } from 'ag-grid-community';
import { Button, Dialog } from '@/src/components/ui';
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

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fallback below */ }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

// ─── 顶部统一控制栏（查看季度 + 开放季度弹窗 + 统一导出 + 去代改 + 楼宇排序设置）──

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

function QuarterBar({
  actorId,
  period,
  onOpenSort,
  onImported,
}: {
  actorId?: string;
  period: ReturnType<typeof useSubmissionPeriod>;
  onOpenSort: () => void;
  onImported?: () => void;
}) {
  const config = useSystemConfig();
  const dq = getCurrentQuarter();
  const { year, quarter, setYear, setQuarter, configured } = period;
  const [periodModalOpen, setPeriodModalOpen] = React.useState(false);
  const [chosenYear, setCfgYear] = React.useState<number>();
  const [chosenQuarter, setCfgQuarter] = React.useState<number>();
  const cfgYear = chosenYear ?? configured.data?.year ?? dq.year;
  const cfgQuarter = chosenQuarter ?? configured.data?.quarter ?? dq.quarter;
  const [saving, setSaving] = React.useState(false);
  const [exporting, setExporting] = React.useState(false);
  const [exportError, setExportError] = React.useState('');
  const exportGen = React.useRef(0);
  React.useEffect(() => () => { exportGen.current++; }, [year, quarter]);

  const rollout = useSubmissionRead('quarterly-rollout-status', async () => {
    const { data, error } = await supabase.rpc('get_quarterly_rollout_status');
    if (error) throw error;
    const status = Array.isArray(data) ? data[0] : data;
    if (typeof status?.quarter_configuration_frozen !== 'boolean') throw new Error('无法确认季度切换是否开放');
    return status as { quarter_configuration_frozen: boolean };
  });
  const quarterChangesBlocked = rollout.loading || Boolean(rollout.error) || rollout.data?.quarter_configuration_frozen !== false;

  const periodValue = { year: cfgYear, quarter: cfgQuarter };
  const periodDraft = useFormDraft({
    enabled: periodModalOpen && !quarterChangesBlocked && !!configured.data,
    form: formDraft('submissionPeriod', configured.data?.year ?? 0, configured.data?.quarter ?? 0),
    value: periodValue, dirty: chosenYear !== undefined || chosenQuarter !== undefined,
    onRecover: value => { setCfgYear(value.year); setCfgQuarter(value.quarter); },
  });
  useDraftEntry('submissionPeriod', target => {
    if (!configured.data || quarterChangesBlocked || target.draft_id !== formDraft('submissionPeriod', configured.data.year, configured.data.quarter).draftId) return false;
    setPeriodModalOpen(true);
    return true;
  });
  function closePeriod() {
    if (saving || periodDraft.busy) return;
    const close = () => { setPeriodModalOpen(false); setCfgYear(undefined); setCfgQuarter(undefined); };
    if (!periodDraft.cloud.identity) close();
    else void periodDraft.waitLocal().then(close).catch(() => alert('本机草稿未保存，请先导出。'));
  }
  async function handleSaveConfig() {
    if (quarterChangesBlocked || periodDraft.offered || periodDraft.busy || saving) return;
    setSaving(true);
    try {
      const revision = await periodDraft.prepare(periodValue);
      const { error } = await supabase.rpc('set_current_submission_period_v2', {
        p_year: cfgYear,
        p_quarter: cfgQuarter,
      });
      if (error) throw error;
      await periodDraft.complete(revision);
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
      setPeriodModalOpen(false);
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

  async function handleUnifiedExport(scope: QuarterlyExportScope = 'all') {
    if (exporting || !period.ready || configured.loading) return;
    const req = ++exportGen.current;
    setExporting(true);
    setExportError('');
    try {
      await exportUnifiedQuarterlyWorkbook({
        period: { year, quarter },
        scope,
        config,
        isCurrent: () => exportGen.current === req,
      });
    } catch (cause) {
      if (exportGen.current === req) {
        setExportError(cause instanceof Error ? cause.message : '导出失败，请重试');
      }
    } finally {
      if (exportGen.current === req) setExporting(false);
    }
  }

  const years = [...new Set([...Array.from({ length: 5 }, (_, i) => dq.year - 2 + i), year, configured.data?.year ?? year])].sort();
  const periodLag = configured.data ? assessSubmissionPeriodLag(configured.data.year, configured.data.quarter) : null;
  const isAdvancingPeriod = Boolean(configured.data && (cfgYear * 4 + cfgQuarter) > (configured.data.year * 4 + configured.data.quarter));

  return (
    <section data-quarter aria-label="季度控制栏" className="shrink-0 border-b border-slate-200 bg-[var(--cd-color-surface)] px-3 py-2.5 text-sm sm:px-5">
      {configured.error && <ReadError message={configured.error} retry={configured.reload} />}
      {rollout.error && <ReadError message={`季度切换状态读取失败，暂不允许切换：${rollout.error}`} retry={rollout.reload} />}
      {exportError && <p role="alert" className="mb-2 rounded border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-700">导出失败：{exportError}</p>}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {/* 查看统计季度 */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-500">查看季度</span>
          <select
            aria-label="统计年份"
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            className={compactSelectClassName}
          >
            {years.map((y) => (
              <option key={y} value={y}>{y}年</option>
            ))}
          </select>
          <select
            aria-label="统计季度"
            value={quarter}
            onChange={(e) => setQuarter(Number(e.target.value))}
            className={compactSelectClassName}
          >
            {[1, 2, 3, 4].map((q) => (
              <option key={q} value={q}>Q{q}</option>
            ))}
          </select>
        </div>

        {/* 当前全员开放填报季度（收进独立弹窗，避免误操作） */}
        <div className="flex flex-wrap items-center gap-2 border-l border-slate-200 pl-3 max-sm:border-l-0 max-sm:pl-0">
          {configured.data ? (
            <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${
              periodLag?.isLagging ? 'bg-amber-50 text-amber-900 ring-1 ring-amber-300' : 'bg-transparent text-teal-800'
            }`}>
              全员开放 {configured.data.year} Q{configured.data.quarter}
            </span>
          ) : null}
          <button
            type="button"
            disabled={configured.loading || !!configured.error}
            onClick={() => setPeriodModalOpen(true)}
            className="inline-flex min-h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-[#003e7e] hover:bg-blue-50 disabled:opacity-50"
          >
            <CalendarCog size={14} aria-hidden="true" />
            切换开放季度
          </button>
        </div>

        {/* 右侧常驻高频动作 + 右上角楼宇排序设置 */}
        <div data-actions className="ml-auto flex flex-wrap items-center gap-2">
          <QuarterlyExcelActions
            actorId={actorId}
            onExport={handleUnifiedExport}
            exporting={exporting}
            exportDisabled={!period.ready || configured.loading}
            openPeriod={configured.data ? { year: configured.data.year, quarter: configured.data.quarter } : null}
            importDisabled={!period.ready || configured.loading}
            onImported={() => onImported?.()}
          />
          <a
            href="/update?mode=all"
            className="inline-flex h-[var(--cd-control-height-sm)] items-center gap-1 rounded-[var(--cd-radius-md)] border border-transparent bg-transparent px-3 text-xs font-medium text-[#003e7e] transition-colors hover:bg-blue-50"
          >
            去全部楼宇代改
            <ExternalLink size={12} aria-hidden="true" />
          </a>
          <Button
            size="sm"
            variant="secondary"
            onClick={onOpenSort}
            className="gap-1.5 border-transparent bg-transparent"
            aria-label="楼宇排序设置"
          >
            <ArrowUpDown size={14} aria-hidden="true" />
            楼宇排序
          </Button>
        </div>
      </div>

      {periodLag?.isLagging ? (
        <div role="status" aria-label="季度切换提醒" className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-900">
          <span>当前开放 {periodLag.configuredYear} Q{periodLag.configuredQuarter}，已进入 {periodLag.calendarYear} Q{periodLag.calendarQuarter} 填报窗口</span>
          {!quarterChangesBlocked ? (
            <button
              type="button"
              onClick={() => {
                setCfgYear(periodLag.calendarYear);
                setCfgQuarter(periodLag.calendarQuarter);
                setPeriodModalOpen(true);
              }}
              className="font-semibold text-amber-950 underline underline-offset-2"
            >
              切换至 {periodLag.calendarYear} Q{periodLag.calendarQuarter}
            </button>
          ) : null}
        </div>
      ) : null}

      <Dialog
        open={periodModalOpen}
        onOpenChange={open => { if (!open) closePeriod(); }}
        title="切换全员开放填报季度"
        size="sm"
        description="修改后，全体顾问打开「季度数据填报」将默认进入新季度。为保护草稿，不允许向过去回退。"
        footer={(
          <>
            <Button variant="secondary" disabled={saving} onClick={closePeriod}>取消</Button>
            <Button
              onClick={() => void handleSaveConfig()}
              disabled={saving || configured.loading || !!configured.error || quarterChangesBlocked || periodDraft.offered || periodDraft.busy}
            >
              {saving ? '保存中…' : '确认切换'}
            </Button>
          </>
        )}
      >
        <div className="space-y-3 text-sm">
          <FormDraftPanel draft={periodDraft} />
          {rollout.data?.quarter_configuration_frozen ? (
            <div role="status" className="rounded border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
              季度切换暂时关闭，仍可保存草稿和提交。
              <button type="button" className="ml-2 underline" onClick={rollout.reload}>重新读取切换状态</button>
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-medium text-slate-600">
              目标年份
              <select
                disabled={saving || configured.loading || !!configured.error}
                aria-label="配置填报年份"
                value={cfgYear}
                onChange={(e) => setCfgYear(Number(e.target.value))}
                className={`${compactSelectClassName} mt-1 w-full`}
              >
                {[...new Set([dq.year - 1, dq.year, dq.year + 1, cfgYear])].sort().map((y) => (
                  <option key={y} value={y}>{y}年</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-medium text-slate-600">
              目标季度
              <select
                disabled={saving || configured.loading || !!configured.error}
                aria-label="配置填报季度"
                value={cfgQuarter}
                onChange={(e) => setCfgQuarter(Number(e.target.value))}
                className={`${compactSelectClassName} mt-1 w-full`}
              >
                {[1, 2, 3, 4].map((q) => (
                  <option key={q} value={q}>Q{q}</option>
                ))}
              </select>
            </label>
          </div>
          {isAdvancingPeriod ? (
            <p className="rounded-md bg-slate-50 p-2.5 text-xs leading-5 text-slate-600">
              切换至 {cfgYear} Q{cfgQuarter} 后，旧季度未提交草稿将自动转入历史参考，请提前核对近期填报。
            </p>
          ) : null}
        </div>
      </Dialog>
    </section>
  );
}

// ─── 标签一：收数与催收 ───────────────────────────────────────────────────────

function SubmissionProgressSection({
  dicts,
  period,
  people,
  buildingNamesReady,
  onJumpAssign,
  onUnassignedCount,
}: {
  dicts: DictBundle;
  period: ReturnType<typeof useSubmissionPeriod>;
  people: PeopleDirectory;
  buildingNamesReady: boolean;
  onJumpAssign: () => void;
  onUnassignedCount?: (count: number) => void;
}) {
  const orders = useSystemConfig().submarket_order;
  const { year, quarter, configured } = period;
  const [expandedUser, setExpandedUser] = React.useState<string | null>(null);
  const [expandedSessions, setExpandedSessions] = React.useState<UploadSession[]>([]);
  const sessionsWithGrades = React.useMemo(
    () => expandedSessions.map(session => ({ ...session, gradeSummary: describeUploadGrades(session.buildingIds, dicts.building_grades) })),
    [expandedSessions, dicts.building_grades],
  );
  const [expandedLoading, setExpandedLoading] = React.useState(false);
  const historical = closedPeriod({ year, quarter }, period.assignmentPeriod);
  const progressKey = `${year}:Q${quarter}:${historical ? 'history' : 'active'}`;
  const [kind, setKind] = React.useState<'regular' | 'future'>('regular');
  const [showPeople, setShowPeople] = React.useState(false);
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [status, setStatus] = React.useState('');
  const [grade, setGrade] = React.useState('');
  const [market, setMarket] = React.useState('');
  const [owner, setOwner] = React.useState('');
  const [keyword, setKeyword] = React.useState('');
  const [copiedKey, setCopiedKey] = React.useState('');
  const progress = useSubmissionRead(progressKey, fetchData, period.ready && !configured.loading);
  const drafts = useSubmissionRead(
    'drafts:' + progressKey,
    signal => fetchAllSubmissionPages<DraftRow>((from, to) =>
      supabase.from('update_drafts').select('user_id,record_year,record_quarter,draft_data')
        .eq('record_year', year).eq('record_quarter', quarter)
        .order('updated_at', { ascending: false }).order('id').range(from, to).abortSignal(signal),
      signal),
    period.ready,
  );

  const rows = React.useMemo(() => {
    if (!progress.data) return [];
    const data = progress.data[kind];
    const projects = kind === 'regular'
      ? progress.data.regular.projects.map((b): BaselineBuilding => ({
          id: b.id,
          name: dicts.buildings?.[b.id] || '—',
          grade: dicts.building_grades?.[b.id] ?? null,
          submarket: dicts.building_submarkets?.[b.id] ?? null,
          sort_order: Number(dicts.building_sort_orders?.[b.id]),
        }))
      : progress.data.future.projects;
    return overviewRows(projects, data.assignments, data.submissions, drafts.data ?? [], kind, year, quarter, progress.data.eligible)
      .sort(baselineComparator(orders));
  }, [progress.data, kind, dicts, drafts.data, year, quarter, orders]);

  const offboardedOwnersByProject = React.useMemo(() => {
    const map = new Map<string, string[]>();
    if (!progress.data || !people.data) return map;
    const eligible = progress.data.eligible;
    for (const a of progress.data[kind].assignments) {
      if (eligible && eligible.has(a.user_id)) continue;
      const label = people.data[a.user_id];
      if (!label || !label.startsWith('已离职人员')) continue;
      const list = map.get(a.id) ?? [];
      if (!list.includes(label)) list.push(label);
      map.set(a.id, list);
    }
    return map;
  }, [progress.data, kind, people.data]);

  React.useEffect(() => {
    if (!progress.data || !onUnassignedCount) return;
    const stockProjects = progress.data.regular.projects;
    const eligible = progress.data.eligible;
    const assignedSet = new Set(
      progress.data.regular.assignments
        .filter(a => !eligible || eligible.has(a.user_id))
        .map(a => a.id),
    );
    const count = stockProjects.filter(b => !assignedSet.has(b.id)).length;
    onUnassignedCount(count);
  }, [progress.data, onUnassignedCount]);

  const stats = React.useMemo(
    () => ownerProgress(rows).map(s => ({ ...s, name: people.data?.[s.id] || '未署名' })).sort((a, b) => (b.total - b.completed) - (a.total - a.completed) || a.name.localeCompare(b.name, 'zh-CN')),
    [rows, people.data],
  );
  const sessionRequest = React.useRef(0);
  const [expandedKey, setExpandedKey] = React.useState('');
  const [expandedError, setExpandedError] = React.useState('');
  const [downloading, setDownloading] = React.useState(false);
  React.useEffect(() => () => { sessionRequest.current += 1; }, []);

  function previewUserSubmission(stat: { user_id: string; user_name: string }) {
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

  async function handleCopyReminder(targetOwnerId?: string) {
    const kindLabel = kind === 'regular' ? '存量楼宇' : '未来供应';
    const targetStats = targetOwnerId ? stats.filter(s => s.id === targetOwnerId) : stats.filter(s => s.completed < s.total);
    const lines: string[] = [];
    for (const s of targetStats) {
      const pending = (targetOwnerId ? rows : visible).filter(r => r.owners.includes(s.id) && !r.done?.has(s.id));
      if (!pending.length) continue;
      const items = pending.map(r => `${r.name}${r.status === 'draft' ? '（草稿未交）' : ''}`).join('、');
      lines.push(`${s.name}（还差 ${pending.length} 栋）：${items}`);
    }
    if (!lines.length) return;
    const text = `【${year} Q${quarter} ${kindLabel}填报待提交清单】\n${lines.join('\n')}`;
    if (await copyText(text)) {
      const k = targetOwnerId || 'all';
      setCopiedKey(k);
      window.setTimeout(() => setCopiedKey(cur => (cur === k ? '' : cur)), 2500);
    }
  }

  async function fetchData(signal: AbortSignal) {
    const [stock, future, assigned, formal, futureAssigned, futureFormal, directory] = await Promise.all([
      fetchAllSubmissionPages<{ id: string }>((from, to) => supabase.from('buildings').select('id').eq('is_active', true)
        .eq('tracking_scope', 'tracked').eq('project_type', 'stock').eq('quarterly_reporting_enabled', true).order('id').range(from, to).abortSignal(signal), signal),
      fetchAllSubmissionPages<BaselineBuilding>((from, to) => supabase.from('future_supplies').select('id,name,grade,submarket')
        .not('is_entered_market', 'is', true).eq('quarterly_reporting_enabled', true).order('id').range(from, to).abortSignal(signal), signal),
      submissionPageResult((from, to) => supabase.from('building_assignments').select('user_id, building_id').neq('user_id', '')
        .order('id').range(from, to).abortSignal(signal), signal),
      // The summary RPC groups stock by COALESCE(owner_user_id, user_id).
      submissionPageResult<{ user_id: string; building_id: string }>((from, to) => supabase.rpc('get_quarterly_submission_summary', { p_year: year, p_quarter: quarter })
        .order('building_id').order('user_id').range(from, to).abortSignal(signal), signal),
      submissionPageResult((from, to) => supabase.from('future_supply_assignments').select('future_supply_id,user_id')
        .eq('record_year', year).eq('record_quarter', quarter).order('id').range(from, to).abortSignal(signal), signal),
      submissionPageResult((from, to) => supabase.from('future_supply_submissions').select('future_supply_id,user_id,owner_user_id')
        .eq('record_year', year).eq('record_quarter', quarter).order('id').range(from, to).abortSignal(signal), signal),
      historical ? null : supabase.rpc('project_assignment_snapshot_v1', {
        p_kind: 'people', p_year: year, p_quarter: quarter,
      }).abortSignal(signal),
    ]);
    const snapshot = snapshotSchema.safeParse(directory?.data);
    if (!historical && (directory?.error || !snapshot.success)) throw new Error('有效负责人读取失败');
    return {
      eligible: snapshot.success ? new Set(snapshot.data.people.map(person => person.id)) : null,
      regular: {
        projects: stock,
        assignments: assigned.data.map(a => ({ ...a, id: a.building_id })),
        submissions: formal.data.map(a => ({ ...a, id: a.building_id })),
      },
      future: {
        projects: future,
        assignments: futureAssigned.data.map(a => ({ ...a, id: a.future_supply_id })),
        submissions: futureFormal.data.map(a => ({ ...a, id: a.future_supply_id })),
      },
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
      const tsMap = new Map<string, Set<string>>();
      for (const row of data || []) {
        if (!tsMap.has(row.created_at)) tsMap.set(row.created_at, new Set());
        tsMap.get(row.created_at)!.add(row.building_id);
      }
      const batches: { timestamps: string[]; buildingIds: Set<string> }[] = [];
      for (const [ts, buildingIds] of tsMap) batches.push({ timestamps: [ts], buildingIds });
      batches.sort((a, b) => new Date(b.timestamps[0]).getTime() - new Date(a.timestamps[0]).getTime());
      const totalCount = batches.length;
      const sessions = batches.map((batch, i) => buildSession(batch.timestamps, totalCount - i, [...batch.buildingIds]));
      setExpandedSessions(sessions);
    } catch (error) {
      if (request === sessionRequest.current) setExpandedError(error instanceof Error ? error.message : '上传记录读取失败');
    } finally { if (request === sessionRequest.current) setExpandedLoading(false); }
  }

  function buildSession(timestamps: string[], sessionIndex: number, buildingIds: string[]): UploadSession {
    const first = new Date(timestamps[0]);
    const last = new Date(timestamps[timestamps.length - 1]);
    const dateStr = first.toLocaleDateString("zh-CN").replace(/\//g, "-");
    const timeStr = timestamps.length === 1
      ? first.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false })
      : `${first.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false })}~${last.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false })}`;
    return { date: dateStr, time_range: timeStr, building_count: buildingIds.length, session_index: sessionIndex, timestamps, buildingIds };
  }

  async function handleDownloadSession(userId: string, userName: string, session: UploadSession) {
    const request = sessionRequest.current;
    if (downloading || !buildingNamesReady || expandedKey !== progressKey || expandedUser !== userId) return;
    setDownloading(true);
    try {
      const data = await fetchAllSubmissionPages<any>((from, to) => supabase.from('quarterly_submissions').select('*').eq('record_year', year).eq('record_quarter', quarter).eq('user_id', userId).in('created_at', session.timestamps).order('created_at').order('id').range(from, to));
      if (request !== sessionRequest.current) return;
      if (!data.length) throw new Error('该批次无可下载记录，请重新加载上传记录');
      const deduped = new Map<string, typeof data[0]>();
      for (const r of data) deduped.set(r.building_id, r);
      const uniqueRows = Array.from(deduped.values());
      const compare = baselineComparator(orders);
      const project = (id: string) => ({
        id, name: dicts.buildings?.[id] ?? '', grade: dicts.building_grades?.[id] ?? null,
        submarket: dicts.building_submarkets?.[id] ?? null, sort_order: Number(dicts.building_sort_orders?.[id]),
      });
      uniqueRows.sort((a, b) => compare(project(a.building_id), project(b.building_id)));
      const excelRows: Record<string, any>[] = [];
      const COL_HEADERS = ['项目名称', '年份', '季度', '总面积', '报价租金', '物业费', '表面租金', '免租期', '净有效租金', '空置率', '空置面积', '业主', '物业', '备注', '提交时间'];
      const groups = new Map<string, typeof uniqueRows>();
      for (const r of uniqueRows) {
        const raw = resolveGradeCode(dicts.building_grades?.[r.building_id] ?? '');
        const g = raw === 'P' ? 'A' : raw;
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g)!.push(r);
      }
      for (const [g, groupRows] of groups) {
        if (groups.size > 1) {
          const label = GRADE_LABELS[g] ?? g;
          const sepRow: Record<string, any> = { 项目名称: `━━ ${label} ━━` };
          for (const col of COL_HEADERS) if (col !== '项目名称') sepRow[col] = null;
          excelRows.push(sepRow);
        }
        for (const r of groupRows) {
          excelRows.push({
            项目名称: dicts.buildings?.[r.building_id] || r.building_id,
            年份: r.record_year, 季度: r.record_quarter, 总面积: r.total_area, 报价租金: r.asking_rent,
            物业费: r.management_fee, 表面租金: r.face_rent, 免租期: r.rent_free_period,
            净有效租金: r.net_effective_rent, 空置率: r.vacancy_rate, 空置面积: r.vacant_area,
            业主: r.owner, 物业: r.property_management, 备注: r.notes,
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
        export_type: 'quarterly_submission_session', record_count: uniqueRows.length, file_name: filename,
        subject_user_id: userId, subject_user_name: userName, year, quarter, session_index: session.session_index, target_name: filename,
      });
    } catch (error) { if (request === sessionRequest.current) alert(`下载失败：${error instanceof Error ? error.message : '未知错误'}`); }
    finally { setDownloading(false); }
  }

  if (progress.error) return <ReadError message={progress.error} retry={progress.reload} />;
  if (!period.ready || configured.loading || progress.loading) return <p role="status" aria-label="正在读取填报进度">正在读取填报进度…</p>;

  const assigned = rows.filter(row => row.owners.length);
  const unassignedCount = rows.length - assigned.length;
  const rate = assigned.length ? Math.round(100 * assigned.filter(row => row.done).length / assigned.length) : 0;
  const markets = [...new Set(rows.map(row => row.submarket?.trim() || '未分商圈'))];
  const kw = keyword.trim().toLowerCase();
  const visible = rows.filter(row =>
    (!grade || baselineGrade(row.grade) === grade) &&
    (!status || row.status === status || (status === 'pending' && row.owners.length > 0 && !row.done)
      || (status === 'unassigned' && !row.owners.length)) &&
    (!market || (row.submarket?.trim() || '未分商圈') === market) &&
    (!owner || (owner === 'none' ? !row.owners.length : row.owners.includes(owner))) &&
    (!kw || [row.name, row.submarket, ...row.owners.map(id => people.data?.[id] ?? '')].join(' ').toLowerCase().includes(kw)),
  );
  const incompleteOwners = stats.filter(s => s.completed < s.total);
  const selectClass = 'min-h-10 min-w-0 rounded-lg border border-slate-300 bg-[var(--cd-color-surface)] px-2.5 text-sm';
  const codes = Object.keys(statuses) as Status[];
  const reset = () => { setStatus(''); setGrade(''); setOwner(''); setMarket(''); setKeyword(''); };

  const submittedCount = rows.filter(row => row.done).length;
  const pendingCount = assigned.filter(row => !row.done).length;
  const activeFilters = [grade, market, owner].filter(Boolean).length;
  return (
    <div className={layout.collection}>
      <section aria-label="填报进度总览" className={layout.strip}>
        <div className={layout.tabs}>
          {(['regular', 'future'] as const).map(key => (
            <button
              key={key}
              type="button"
              aria-pressed={key === kind}

              onClick={() => { setKind(key); reset(); setExpandedUser(null); sessionRequest.current++; }}
            >
              {key === 'regular' ? '存量楼宇' : '未来供应'} · {progress.data?.[key].projects.length}
            </button>
          ))}
        </div>
        <div className={layout.tally}>
          <span>已交 <strong>{submittedCount} / {rows.length}</strong></span>
          <span>待交 <strong className={layout.amber}>{pendingCount}</strong></span>
          <span>
            未分配{' '}
            {unassignedCount > 0 ? (
              <button type="button" onClick={onJumpAssign} className="font-semibold text-teal-800 underline underline-offset-2">
                {unassignedCount}
              </button>
            ) : (
              <strong>0</strong>
            )}
          </span>
          <span className="sr-only">已分配 {assigned.length}，记录覆盖率 <strong>{rate}%</strong></span>
        </div>
            {incompleteOwners.length > 0 && visible.some(r => r.owners.some(id => !r.done?.has(id))) ? (
              <button
                type="button"
                onClick={() => void handleCopyReminder()}
                className={layout.primary}
              >
                {copiedKey === 'all' ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                {copiedKey === 'all' ? '已复制清单' : '复制待交名单'}
              </button>
            ) : null}
      </section>
      {drafts.error ? <ReadError message={drafts.error} retry={drafts.reload} /> : !drafts.data && <span>正在读取草稿…</span>}
      <div className={layout.split}>
        <section className={layout.paper} aria-label="项目进度">
          <div className={layout.tools}>
            <input
              type="search"
              aria-label="搜索项目"
              placeholder="搜索楼宇、商圈或负责人"
              value={keyword}
              onChange={e => setKeyword(e.target.value)}
              className="min-w-0 flex-1 bg-transparent py-2"
            />
            <button type="button" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(v => !v)}>
              筛选{activeFilters ? ' (' + activeFilters + ')' : ''}
            </button>
            <div className={layout.tabs}>
              {([['','全部'],['pending','待交'],['submitted','已交'],['unassigned','未分配']] as const).map(([value,label]) =>
                <button type="button" key={value} aria-pressed={status === value} onClick={() => setStatus(value)}>{label}</button>)}
            </div>
          </div>
          <div hidden={!filtersOpen} className={layout.filters}>
            <select aria-label="大类" className={selectClass} value={grade} onChange={e => setGrade(e.target.value)}>
              <option value="">全部大类</option>
              {gradeGroups.map(g => <option key={g} value={g}>{gradeLabels[g]}</option>)}
            </select>
            <select aria-label="商圈" className={selectClass} value={market} onChange={e => setMarket(e.target.value)}>
              <option value="">全部商圈</option>
              {markets.map(m => <option key={m}>{m}</option>)}
            </select>
            <select aria-label="负责人" className={selectClass} value={owner} onChange={e => setOwner(e.target.value)}>
              <option value="">全部负责人</option>
              <option value="none">未分配</option>
              {stats.map(s => <option value={s.id} key={s.id}>{s.name}</option>)}
            </select>
            <button type="button" className="min-h-10 px-2 text-xs font-medium text-[#003e7e] hover:underline" onClick={reset}>
              重置筛选
            </button>
            <div className={layout.tabs}>
            {codes.map(code => (
              <button
                key={code}
                type="button"
                aria-pressed={status === code}

                onClick={() => setStatus(status === code ? '' : code)}
              >
                {statuses[code].label} {rows.filter(row => row.status === code).length}
              </button>
            ))}
            </div>
          </div>
          {!filtersOpen && (activeFilters > 0 || status === 'draft' || status === 'untouched') &&
            <button className="mb-3 text-teal-800" type="button" onClick={reset}>
              {[grade && gradeLabels[grade as keyof typeof gradeLabels],market,owner === 'none' ? '未分配' : owner && people.data?.[owner],
                (status === 'draft' || status === 'untouched') && statuses[status].label].filter(Boolean).join(' / ')}　清除
            </button>}
          {kind === 'regular' && !buildingNamesReady ? <p className="py-4">正在读取楼宇…</p> : drafts.data && (
            <>
              {!visible.length && <p className="py-8 text-center text-slate-500">没有符合条件的项目</p>}
              <div className={layout.heading}><span>楼宇名称（{visible.length}）</span><span>商圈</span><span>负责人</span><span>填报状态</span></div>
              <ul className="divide-y divide-slate-200">
                {visible.map(row => {
                  const group = baselineGrade(row.grade);
                  return (
                    <li key={row.id} data-status={row.status}>
                      <a
                        href={directEdit(row.id, { year, quarter }, 'overview')}
                        className={layout.row}
                        data-state={!row.done && row.owners.length ? 'pending' : undefined}
                      >
                        <strong title={group ? gradeLabels[group] : undefined}>{row.name}</strong>
                        <span>{row.submarket || '—'}</span>
                        <span>
                          {row.owners.length ? (
                            <MaskedText>{row.owners.map(id => people.data?.[id] ?? '—').join('、')}</MaskedText>
                          ) : offboardedOwnersByProject.get(row.id)?.length ? (
                            <span className="text-slate-500">{offboardedOwnersByProject.get(row.id)!.join('、')}</span>
                          ) : (
                            '未分配'
                          )}
                        </span>
                        <span className={statuses[row.status].color}>
                          {!row.owners.length && !row.done ? '未分配' : row.status === 'untouched' ? '待提交' : statuses[row.status].label}
                        </span>
                      </a>
                      {row.details.length > 0 && (
                        <details className="pb-2 text-xs">
                          <summary className="min-h-8 cursor-pointer py-1 text-slate-600">草稿明细</summary>
                          {row.details.map((entry, index) => (
                            <div className="flex flex-wrap gap-x-4 gap-y-1 break-words py-1 text-slate-700" key={index}>
                              {Object.entries(entry.values).map(([field, value]) => (
                                <span className="min-w-0" key={field}>{FIELD_LABELS[field]} <strong>{String(value)}</strong></span>
                              ))}
                            </div>
                          ))}
                        </details>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </section>

        <section aria-label="填报人员明细" className={layout.side}>
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <h3 className="hidden font-semibold text-slate-900 lg:block">负责人进度（{stats.length} 人）</h3>
            <button
              type="button"
              className="flex min-h-10 flex-1 items-center justify-between font-semibold lg:hidden"
              aria-expanded={showPeople}
              onClick={() => setShowPeople(!showPeople)}
            >
              负责人进度 · {stats.length} 人
              <span className="font-normal text-[#003e7e]">{showPeople ? '收起' : '展开'}</span>
            </button>
          </div>

          {people.error ? <ReadError message={people.error} retry={people.reload} /> : people.loading ? (
            <p role="status">正在加载人员明细…</p>
          ) : (
            <div className={showPeople ? '' : 'max-lg:hidden'}>
              <div className={layout.person}><span>负责人</span><span>已交 / 总数</span><span>待交</span></div>
              {stats.map(s => {
                const expanded = expandedUser === s.id && expandedKey === progressKey;
                const remaining = s.total - s.completed;
                return (
                  <article key={s.id} data-picked={owner === s.id}>
                    <div className={layout.person}>
                      <button type="button" aria-pressed={owner === s.id} onClick={() => {
                        reset();
                        if (owner !== s.id) { setOwner(s.id); setShowPeople(false); }
                      }}>
                        <MaskedText>{s.name}</MaskedText>
                      </button>
                      <span><span className="sr-only">已交 </span>{s.completed}/{s.total}<span className="sr-only"> · {s.rate}%</span>
                        <i><em style={{width:s.rate+'%'}} /></i>
                      </span>
                      <strong className={remaining ? layout.amber : ''}>{remaining}</strong>
                    </div>
                    <div data-expanded={expanded} className={layout.actions}>
                      {remaining > 0 ? (
                        <button
                          type="button"
                          className="inline-flex min-h-9 items-center gap-1 hover:underline"
                          onClick={() => void handleCopyReminder(s.id)}
                        >
                          {copiedKey === s.id ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                          {copiedKey === s.id ? '已复制' : `复制未交(${remaining})`}
                        </button>
                      ) : null}
                      {kind === 'regular' && (
                        <button
                          type="button"
                          aria-label={'查看 ' + s.name + ' 的上传记录'}
                          className="min-h-9 hover:underline"
                          aria-expanded={expanded}
                          onClick={() => void handleExpandUser(s.id)}
                        >
                          上传记录
                        </button>
                      )}
                      <button
                        type="button"
                        className="min-h-9 hover:underline"
                        onClick={() => previewUserSubmission({ user_id: s.id, user_name: s.name })}
                      >
                        预览填报页
                      </button>
                    </div>
                    {expanded && (
                      <div className="border-t border-slate-100 py-2 text-xs">
                        {expandedError ? <ReadError message={expandedError} retry={() => void handleExpandUser(s.id, true)} /> :
                          expandedLoading ? '读取中…' : !expandedSessions.length ? '暂无上传记录' : (
                            <div className="space-y-1">
                              <p className="text-slate-500">{buildingNamesReady ? '上传记录（点击下载）' : '上传记录（楼宇目录就绪后可下载）'}</p>
                              {sessionsWithGrades.map(ses => (
                                <button
                                  key={ses.session_index}
                                  type="button"
                                  disabled={downloading || !buildingNamesReady}
                                  className="block min-h-9 text-left text-[#003e7e] hover:underline disabled:opacity-50"
                                  onClick={() => void handleDownloadSession(s.id, s.name, ses)}
                                >
                                  {ses.date} {ses.time_range}{ses.gradeSummary && ' · ' + ses.gradeSummary} · {ses.building_count}项
                                </button>
                              ))}
                            </div>
                          )}
                      </div>
                    )}
                  </article>
                );
              })}
              {!stats.length && <p className="text-slate-500">尚未分配项目</p>}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

// ─── 提交流水（存量 + 未来供应）──────────────────────────────────────────────

function formatGridNumber(value: unknown): string {
  if (value == null || value === '') return '-';
  const num = Number(value);
  return Number.isFinite(num) ? num.toLocaleString() : '-';
}

function formatGridDecimal1(value: unknown): string {
  if (value == null || value === '') return '-';
  const num = Number(value);
  return Number.isFinite(num) ? num.toFixed(1) : '-';
}

function SubmissionDataSection({
  dicts,
  period,
  onRestored,
}: {
  dicts: DictBundle;
  period: ReturnType<typeof useSubmissionPeriod>;
  onRestored?: () => void;
}) {
  const { year, quarter, configured } = period;
  const isOpenPeriod = Boolean(configured.data && configured.data.year === year && configured.data.quarter === quarter);
  const [userId, setUserId] = React.useState("all");
  const [adminOnly, setAdminOnly] = React.useState(false);
  const [searchTerm, setSearchTerm] = React.useState("");
  const [showLog, setShowLog] = React.useState(false);
  const [restoreTarget, setRestoreTarget] = React.useState<MetricRow | null>(null);
  const [restoreNotice, setRestoreNotice] = React.useState('');
  const requestKey = `${year}:Q${quarter}:${userId}:${adminOnly}`;
  const result = useSubmissionRead(requestKey, () => fetchAllSubmissionPages<MetricRow>((from, to) => {
    let query = supabase.from('quarterly_submissions').select('*').eq('record_year', year).eq('record_quarter', quarter).order('created_at', { ascending: false }).order('id');
    if (userId !== 'all') query = query.or(`user_id.eq.${userId},owner_user_id.eq.${userId},actual_operator_id.eq.${userId}`);
    if (adminOnly) query = query.eq('submission_source', 'admin_override');
    return query.range(from, to);
  }));
  const rows = React.useMemo(() => result.data ?? [], [result.data]);
  const loading = result.loading;
  useDraftEntry('quarterlyRestore', target => {
    if (!isOpenPeriod || loading || restoreTarget || target.parts[2] !== 'stock') return false;
    const row = rows.find(item => formDraft('quarterlyRestore', year, quarter, 'stock', item.building_id).draftId === target.draft_id);
    if (!row) return false;
    setRestoreTarget(row);
    return true;
  });
  const unfiltered = userId === 'all' && !adminOnly;
  const latestIds = React.useMemo(
    () => (unfiltered ? computeLatestRowIds(rows, 'stock') : new Set<string>()),
    [rows, unfiltered],
  );
  const normalizedSearch = searchTerm.trim().toLowerCase();
  const filteredRows = React.useMemo(() => {
    if (!normalizedSearch) return rows;
    return rows.filter(row => {
      const haystack = [
        dicts.buildings?.[row.building_id] ?? '',
        row.owner_user_name ?? dicts.user_roles?.[row.owner_user_id ?? ''] ?? '',
        row.actual_operator_name ?? dicts.user_roles?.[row.actual_operator_id ?? ''] ?? '',
        row.user_name ?? '',
        row.notes ?? '',
      ].join(' ').toLowerCase();
      return haystack.includes(normalizedSearch);
    });
  }, [rows, normalizedSearch, dicts.buildings, dicts.user_roles]);
  const periodObj = React.useMemo(() => ({ year, quarter }), [year, quarter]);
  const logs = useSubmissionRead(requestKey, () => fetchAllSubmissionPages<any>((from, to) => {
    let query = supabase.from('audit_logs').select('*').eq('action_type', adminOnly ? 'ADMIN_QUARTERLY_OVERRIDE' : 'SUBMIT_QUARTERLY_DATA').eq('details->>year', String(year)).eq('details->>quarter', String(quarter)).order('occurred_at', { ascending: false }).order('id');
    if (adminOnly) query = query.eq('target_table', 'quarterly_submissions');
    if (userId !== 'all') {
      query = adminOnly
        ? query.or(`user_id.eq.${userId},details->>owner_user_id.eq.${userId}`)
        : query.eq('user_id', userId);
    }
    return query.range(from, to);
  }), showLog);
  const logRows = logs.data || [];
  const logLoading = logs.loading;

  const dataColumns = React.useMemo<AgColDef[]>(() => [
    { headerName: '项目名称', field: 'building_id', width: 152, pinned: 'left', lockPinned: true, lockPosition: 'left', valueFormatter: ({ value }) => dicts.buildings?.[value] || value?.slice(0, 8) || '-' },
    { headerName: '#', field: 'index', width: 48, valueGetter: ({ node }) => (node?.rowIndex ?? 0) + 1 },
    {
      headerName: '操作',
      width: 130,
      sortable: false,
      cellRenderer: (p: { data?: MetricRow }) => {
        if (!p.data) return null;
        const row = p.data;
        const isLatest = latestIds.has(String(row.id));
        return (
          <div className="flex items-center gap-2">
            <a className="text-[#003e7e] hover:underline" aria-label="去填报页直改" href={directEdit(row.building_id, { year, quarter })}>
              填报页 →
            </a>
            {isLatest ? (
              <span className="rounded bg-emerald-50 px-1.5 py-0 text-xs font-medium text-emerald-700">当前</span>
            ) : isOpenPeriod ? (
              <button
                type="button"
                aria-label="恢复此历史版本"
                onClick={() => setRestoreTarget(row)}
                className="text-xs font-medium text-[#003e7e] hover:underline"
              >
                恢复此版
              </button>
            ) : null}
          </div>
        );
      },
    },
    ...attributionColumns(dicts),
    { headerName: '总面积', field: 'total_area', width: 84, type: 'numericColumn', valueFormatter: ({ value }) => formatGridNumber(value) },
    { headerName: '报价租金', field: 'asking_rent', width: 84, type: 'numericColumn', valueFormatter: ({ value }) => formatGridNumber(value) },
    { headerName: '物业费', field: 'management_fee', width: 72, type: 'numericColumn', valueFormatter: ({ value }) => formatGridNumber(value) },
    { headerName: '表面租金', field: 'face_rent', width: 84, type: 'numericColumn' },
    { headerName: '免租期', field: 'rent_free_period', width: 72, type: 'numericColumn' },
    { headerName: '净有效租金', field: 'net_effective_rent', width: 98, type: 'numericColumn', cellStyle: { fontWeight: 'bold', color: '#003e7e' }, valueFormatter: ({ value }) => formatGridDecimal1(value) },
    { headerName: '空置率', field: 'vacancy_rate', width: 74, type: 'numericColumn', valueFormatter: ({ value }) => value != null && value !== '' ? `${value}%` : '-' },
    { headerName: '空置面积', field: 'vacant_area', width: 88, type: 'numericColumn', valueFormatter: ({ value }) => formatGridNumber(value) },
    { headerName: '业主', field: 'owner', width: 94 },
    { headerName: '物业', field: 'property_management', width: 94 },
    { headerName: '备注', field: 'notes', width: 114 },
  ], [dicts, year, quarter, latestIds, isOpenPeriod]);

  const userOptions = React.useMemo(() => {
    const list = Object.entries(dicts.user_roles || {}).map(([id, name]) => ({ id, name }));
    list.sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }, [dicts.user_roles]);

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <div className="mb-3 flex shrink-0 flex-wrap items-center gap-3">
        <input
          type="search"
          value={searchTerm}
          onChange={event => setSearchTerm(event.target.value)}
          placeholder="搜索项目名称、负责人或备注"
          aria-label="搜索存量提交记录"
          className={`${compactSelectClassName} w-52 sm:w-60`}
        />
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-zinc-500">用户</span>
          <select value={userId} onChange={(e) => setUserId(e.target.value)} className={`${compactSelectClassName} min-w-[120px]`}>
            <option value="all">全部用户</option>
            {userOptions.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </div>
        <label className="flex min-h-9 items-center gap-2 text-sm text-slate-800">
          <input type="checkbox" checked={adminOnly} onChange={event => setAdminOnly(event.target.checked)} />
          仅看管理员改过的记录
        </label>
        <span className="ml-auto text-xs text-zinc-600">
          {loading ? "加载中…" : result.error ? "记录数量未知" : normalizedSearch ? `${filteredRows.length} / ${rows.length} 条记录` : `${rows.length} 条记录`}
        </span>
        <button
          type="button"
          onClick={() => setShowLog(value => !value)}
          className={`rounded-lg border px-3 py-1.5 text-xs transition ${showLog ? "border-zinc-400 bg-zinc-100 text-zinc-700" : "border-zinc-300 text-zinc-600 hover:bg-zinc-50"}`}
        >
          {showLog ? "收起操作日志" : "操作日志"}
        </button>
      </div>

      {restoreNotice ? (
        <div role="status" className="mb-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
          {restoreNotice}
        </div>
      ) : null}

      {result.error && <ReadError message={result.error} retry={result.reload} />}

      <div className={`${styles.readingSurface} flex min-h-[420px] flex-1 flex-col overflow-hidden`}>
        <SubmissionRecords
          dicts={dicts}
          columns={dataColumns}
          data={filteredRows}
          loading={loading}
          latestIds={latestIds}
          onRestore={isOpenPeriod ? row => setRestoreTarget(row as MetricRow) : undefined}
          emptyMessage={result.error ? "数据读取失败，不能判断是否存在提交记录" : "当前筛选条件下没有提交记录"}
        />
      </div>

      {restoreTarget ? (
        <RestoreVersionDialog
          open
          onClose={() => setRestoreTarget(null)}
          kind="stock"
          entityId={restoreTarget.building_id}
          projectName={dicts.buildings?.[restoreTarget.building_id] || restoreTarget.building_id}
          period={periodObj}
          isOpenPeriod={isOpenPeriod}
          initialTargetRow={restoreTarget}
          resolveUserName={row => row.actual_operator_name || dicts.user_roles?.[row.actual_operator_id ?? ''] || row.user_name || ''}
          onRestored={name => {
            setRestoreNotice(`已将「${name}」恢复至所选历史版本并生成最新记录。`);
            result.reload();
            onRestored?.();
          }}
        />
      ) : null}

      {showLog && (
        <div className="mt-3 shrink-0 overflow-hidden rounded-lg border border-zinc-200 bg-zinc-50/50">
          <div className="border-b border-zinc-200 bg-zinc-100 px-4 py-2.5 text-xs font-semibold text-zinc-600">
            当前提交操作日志（{year}Q{quarter}；已应用用户筛选）
          </div>
          <div className="max-h-60 overflow-auto">
            {logs.error ? <ReadError message={logs.error} retry={logs.reload} /> : logLoading ? (
              <div className="flex items-center justify-center py-6">
                <div className="h-5 w-5 animate-spin rounded-full border-2 border-[#003e7e] border-t-transparent" />
              </div>
            ) : logRows.length === 0 ? (
              <div className="py-6 text-center text-xs text-zinc-600">当前筛选下没有操作记录</div>
            ) : (
              <table className="w-full text-left text-xs">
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
                    const summary = adminOnly ? '管理员修改 · ' + (payload.reason || '未填写原因') : `提交 ${payload.record_count ?? payload.count ?? '-'} 项 · ${payload.tab ?? '-'}`;
                    return (
                      <tr key={r.id || i} className="hover:bg-zinc-50">
                        <td className="px-3 py-1.5 text-zinc-500">{new Date(r.occurred_at).toLocaleString("zh-CN", { hour12: false })}</td>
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

function FutureSupplySubmissionsSection({
  dicts,
  period,
  onRestored,
}: {
  dicts: DictBundle;
  period: ReturnType<typeof useSubmissionPeriod>;
  onRestored?: () => void;
}) {
  const { year, quarter, configured } = period;
  const isOpenPeriod = Boolean(configured.data && configured.data.year === year && configured.data.quarter === quarter);
  const [adminOnly, setAdminOnly] = React.useState(false);
  const [searchTerm, setSearchTerm] = React.useState('');
  const [restoreTarget, setRestoreTarget] = React.useState<SupplySubmission | null>(null);
  const [restoreNotice, setRestoreNotice] = React.useState('');
  const result = useSubmissionRead(`${year}:Q${quarter}:${adminOnly}`, () => fetchAllSubmissionPages<SupplySubmission>((from, to) => {
    let query = supabase.from('future_supply_submissions').select('*').eq('record_year', year).eq('record_quarter', quarter);
    if (adminOnly) query = query.eq('submission_source', 'admin_override');
    return query.order('created_at', { ascending: false }).order('id').range(from, to);
  }));
  const rows = React.useMemo(() => result.data ?? [], [result.data]);
  const loading = result.loading;
  useDraftEntry('quarterlyRestore', target => {
    if (!isOpenPeriod || loading || restoreTarget || target.parts[2] !== 'future') return false;
    const row = rows.find(item => formDraft('quarterlyRestore', year, quarter, 'future', item.future_supply_id).draftId === target.draft_id);
    if (!row) return false;
    setRestoreTarget(row);
    return true;
  });
  const latestIds = React.useMemo(
    () => (!adminOnly ? computeLatestRowIds(rows, 'future') : new Set<string>()),
    [rows, adminOnly],
  );
  const normalizedSearch = searchTerm.trim().toLowerCase();
  const filteredRows = React.useMemo(() => {
    if (!normalizedSearch) return rows;
    return rows.filter(row => {
      const haystack = [
        dicts.future_supplies?.[row.future_supply_id] ?? '',
        row.owner_user_name ?? dicts.user_roles?.[row.owner_user_id ?? ''] ?? '',
        row.actual_operator_name ?? dicts.user_roles?.[row.actual_operator_id ?? ''] ?? '',
        row.user_name ?? '',
        row.notes ?? '',
      ].join(' ').toLowerCase();
      return haystack.includes(normalizedSearch);
    });
  }, [rows, normalizedSearch, dicts.future_supplies, dicts.user_roles]);
  const periodObj = React.useMemo(() => ({ year, quarter }), [year, quarter]);

  const futureSupplyColumns = React.useMemo<AgColDef[]>(() => [
    { headerName: '项目名称', field: 'future_supply_id', width: 152, pinned: 'left', lockPinned: true, lockPosition: 'left', valueFormatter: ({ value }) => dicts.future_supplies?.[value] || value || '-' },
    { headerName: '#', field: 'index', width: 48, valueGetter: ({ node }) => (node?.rowIndex ?? 0) + 1 },
    {
      headerName: '操作',
      width: 130,
      sortable: false,
      cellRenderer: (p: { data?: SupplySubmission }) => {
        if (!p.data) return null;
        const row = p.data;
        const isLatest = latestIds.has(String(row.id));
        return (
          <div className="flex items-center gap-2">
            <a className="text-[#003e7e] hover:underline" aria-label="去填报页直改" href={directEdit(row.future_supply_id, { year, quarter })}>
              填报页 →
            </a>
            {isLatest ? (
              <span className="rounded bg-emerald-50 px-1.5 py-0 text-xs font-medium text-emerald-700">当前</span>
            ) : isOpenPeriod ? (
              <button
                type="button"
                aria-label="恢复此历史版本"
                onClick={() => setRestoreTarget(row)}
                className="text-xs font-medium text-[#003e7e] hover:underline"
              >
                恢复此版
              </button>
            ) : null}
          </div>
        );
      },
    },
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
  ], [dicts, year, quarter, latestIds, isOpenPeriod]);

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <div className="mb-3 flex shrink-0 flex-wrap items-center gap-3">
        <input
          type="search"
          value={searchTerm}
          onChange={event => setSearchTerm(event.target.value)}
          placeholder="搜索未来供应项目或备注"
          aria-label="搜索未来供应记录"
          className={`${compactSelectClassName} w-52 sm:w-60`}
        />
        <label className="flex min-h-9 items-center gap-2 text-sm text-slate-800">
          <input type="checkbox" checked={adminOnly} onChange={event => setAdminOnly(event.target.checked)} />
          仅看管理员改过的记录
        </label>
        <span className="ml-auto text-xs text-zinc-600">
          {loading ? "加载中…" : result.error ? "记录数量未知" : normalizedSearch ? `${filteredRows.length} / ${rows.length} 条未来供应记录` : `${rows.length} 条未来供应记录`}
        </span>
      </div>
      {restoreNotice ? (
        <div role="status" className="mb-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
          {restoreNotice}
        </div>
      ) : null}
      {result.error && <ReadError message={result.error} retry={result.reload} />}
      <div className={`${styles.readingSurface} flex min-h-[420px] flex-1 flex-col overflow-hidden`}>
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-[#003e7e] border-t-transparent" />
          </div>
        ) : result.error ? <p className="p-4 text-sm text-red-700">无法判断提交状态，请重试</p> : filteredRows.length === 0 ? (
          <p className="py-16 text-center text-sm text-zinc-500">暂无未来供应提交数据</p>
        ) : (
          <SubmissionRecords
            dicts={dicts}
            columns={futureSupplyColumns}
            data={filteredRows}
            latestIds={latestIds}
            onRestore={isOpenPeriod ? row => setRestoreTarget(row as SupplySubmission) : undefined}
            emptyMessage="暂无未来供应提交数据"
          />
        )}
      </div>
      {restoreTarget ? (
        <RestoreVersionDialog
          open
          onClose={() => setRestoreTarget(null)}
          kind="future"
          entityId={restoreTarget.future_supply_id}
          projectName={dicts.future_supplies?.[restoreTarget.future_supply_id] || restoreTarget.future_supply_id}
          period={periodObj}
          isOpenPeriod={isOpenPeriod}
          initialTargetRow={restoreTarget}
          resolveUserName={row => row.actual_operator_name || dicts.user_roles?.[row.actual_operator_id ?? ''] || row.user_name || ''}
          onRestored={name => {
            setRestoreNotice(`已将「${name}」恢复至所选历史版本并生成最新记录。`);
            result.reload();
            onRestored?.();
          }}
        />
      ) : null}
    </div>
  );
}

// ─── 主组件（主标签 + 右上角楼宇排序抽屉弹窗）─────────────────────────────

const tabs = [
  { key: 'overview', label: '收数与催收' },
  { key: 'review', label: '核查与发布' },
  { key: 'assign', label: '项目分配' },
  { key: 'backfill', label: '历史补录' },
] as const;
type MainTabKey = typeof tabs[number]['key'];

function readLocationTab(): { tab: MainTabKey; openSort: boolean } {
  const key = new URLSearchParams(window.location.search).get('tab');
  if (key === 'sort') return { tab: 'overview', openSort: true };
  const found = tabs.find(t => t.key === key)?.key ?? 'overview';
  return { tab: found, openSort: false };
}

function currentTab(): MainTabKey {
  return readLocationTab().tab;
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
  const actorId = useAdminOperator()?.userId;
  const period = useSubmissionPeriod();
  const subTab = React.useSyncExternalStore(subscribeTab, currentTab, () => 'overview' as const);
  useDocumentTitle(resolveAdminTitleSegments({ section: 'submissions', submissionTab: subTab }));
  const [sortOpen, setSortOpen] = React.useState(() => (typeof window !== 'undefined' ? readLocationTab().openSort : false));
  const [unassignedCount, setUnassignedCount] = React.useState(0);
  const [importNonce, setImportNonce] = React.useState(0);

  React.useEffect(() => {
    const syncSort = () => {
      if (new URLSearchParams(window.location.search).get('tab') === 'sort') {
        setSortOpen(true);
      }
    };
    window.addEventListener('popstate', syncSort);
    return () => window.removeEventListener('popstate', syncSort);
  }, []);

  const navigateTab = React.useCallback((key: MainTabKey) => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('tab') === key) return;
    url.searchParams.set('tab', key);
    window.history.pushState(null, '', url);
    window.dispatchEvent(new Event('submission-tab'));
  }, []);

  const closeSortDialog = React.useCallback(() => {
    if (document.querySelector('[data-sort-dirty]') && !window.confirm('排序尚未确认保存，确定离开？')) return;
    setSortOpen(false);
    const url = new URL(window.location.href);
    if (url.searchParams.get('tab') === 'sort') {
      url.searchParams.set('tab', 'overview');
      window.history.replaceState(null, '', url);
      window.dispatchEvent(new Event('submission-tab'));
    }
  }, []);

  const historical = closedPeriod(period, period.assignmentPeriod);
  const needsNames = subTab === 'overview' || subTab === 'review' || (subTab === 'assign' && historical);
  const people = useSubmissionRead('submission-people', async signal => {
    const { data } = await submissionPageResult((from, to) => supabase.from('user_roles').select('user_id, chinese_name, full_name, is_offboarded').order('user_id').range(from, to).abortSignal(signal), signal);
    return Object.fromEntries(data.map(row => [row.user_id, formatUserDisplayName(row, row.user_id)])) as Record<string, string>;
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
      {subTab !== 'backfill' && <QuarterBar
        actorId={actorId}
        period={period}
        onOpenSort={() => setSortOpen(true)}
        onImported={() => setImportNonce(n => n + 1)}
      />}
      <div role="tablist" aria-label="填报管理" className="grid shrink-0 grid-cols-4 border-b border-slate-200 bg-[var(--cd-color-surface)] px-1 sm:flex sm:gap-4 sm:px-5">
        {tabs.map(t => (
          <button
            type="button"
            role="tab"
            key={t.key}
            aria-selected={subTab === t.key}
            className="inline-flex min-h-11 items-center justify-center gap-1.5 border-b-2 border-transparent text-sm text-slate-600 transition-colors hover:text-[#003e7e] aria-selected:border-[var(--cd-color-brand)] aria-selected:font-semibold aria-selected:text-[var(--cd-color-brand)] sm:px-4"
            onClick={() => navigateTab(t.key)}
          >
            <span>{t.label}</span>
            {t.key === 'assign' && unassignedCount > 0 ? (
              <span className="rounded-full bg-rose-100 px-1.5 py-0 text-xs font-semibold tabular-nums text-rose-800">
                {unassignedCount}
              </span>
            ) : null}
          </button>
        ))}
      </div>

      <div key={subTab} role="tabpanel" className="flex min-h-80 min-w-0 flex-1 flex-col overflow-y-auto p-3 sm:p-5">
        {subTab === 'backfill' && (period.configured.data
          ? <Backfill key={period.configured.data.year+':'+period.configured.data.quarter} active={period.configured.data} account={actorId} />
          : period.configured.loading ? <p>正在读取填报季度…</p>
          : <ReadError message="无法确认当前填报季度，请先核对季度配置。" retry={period.configured.reload} />)}
        {needsNames && buildingNames.error && <ReadError message={buildingNames.error} retry={buildingNames.reload} />}
        {needsNames && futureNames.error && <ReadError message={futureNames.error} retry={futureNames.reload} />}
        {subTab === 'overview' && (
          <SubmissionProgressSection
            key={`${period.year}:${period.quarter}:${importNonce}`}
            dicts={dicts}
            period={period}
            people={people}
            buildingNamesReady={Boolean(buildingNames.data)}
            onJumpAssign={() => navigateTab('assign')}
            onUnassignedCount={setUnassignedCount}
          />
        )}
        {subTab === 'review' && (
          <React.Fragment key={`review-${importNonce}`}>
            {people.error && <ReadError message={people.error} retry={people.reload} />}
            <QuarterlyReportPanel
              period={period}
              hideExportButton
              history={<SubmissionDataSection dicts={dicts} period={period} onRestored={() => setImportNonce(n => n + 1)} />}
              future={<FutureSupplySubmissionsSection dicts={dicts} period={period} onRestored={() => setImportNonce(n => n + 1)} />}
            />
          </React.Fragment>
        )}
        {subTab === 'assign' && period.ready && !period.configured.loading && (
          <ProjectAssignmentWorkbench
            year={period.year}
            quarter={period.quarter}
            activePeriod={period.assignmentPeriod}
            historicalNames={people.data}
          />
        )}
      </div>

      <Dialog
        open={sortOpen}
        onOpenChange={open => { if (!open) closeSortDialog(); }}
        title="楼宇基准排序设置"
        description="调整各等级与商圈内的楼宇基准显示顺序，同步应用于前台填报、后台总览与季度总表导出。"
        size="xl"
      >
        <div className="max-h-[70vh] overflow-y-auto pr-1">
          <BuildingSortManager />
        </div>
      </Dialog>
    </div>
  );
}
