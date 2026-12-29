'use client';

import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import * as React from 'react';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { confirmWorkbookExit, isWorkbookSource, useDraftWorkbook, useWorkbookAccount, workbookSource, type WorkbookSource } from '@/src/hooks/useDraftWorkbook';
import { DraftPicker, FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { formDraft } from '@/src/lib/drafts/registry';
import { isDraftObject } from '@/src/lib/drafts/form';
import type { DraftDocument, DraftFile } from '@/src/lib/drafts/types';
import type { OverrideRequest } from '@/src/lib/drafts/quarterly';
import { AlertCircle, AlertTriangle, CheckCircle2, FileSpreadsheet, RotateCcw, Upload } from 'lucide-react';
import { Button, Dialog } from '@/src/components/ui';
import { useSystemConfig } from '@/src/lib/system-config/client';
import type { Period } from './model';
import {
  analyzeQuarterlyWorkbookImport,
  reviseCandidate, withReviewedDiffs, importColumnMap, importReviewIndex, reviewCheckpoint, recheckImportRows, type ImportReview, type ImportFieldDiff,
  commitQuarterlyImport,
  type ImportCandidateRow,
  type ImportTab,
  type QuarterlyImportAnalysis,
} from './importQuarterlyWorkbook';

const tabNames = { GradeA: '甲级', GradeB: '乙级', BP: '产业园' };
type SavedTab = { tab: ImportTab; count: number; keys: string[]; id?: string; submittedAt?: string };
type Corrections = Record<string, Partial<Record<ImportFieldDiff['field'], string>>>;
type ImportTask = ImportReview & {
  source: WorkbookSource; period: Period;
  columns: ReturnType<typeof importColumnMap>; selected: string[]; reason: string; completed: SavedTab[];
  failure: string; failedKeys: string[]; corrections: Corrections; request: OverrideRequest | null;
};

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(item => typeof item === 'string');

function validProgress(value: unknown): value is SavedTab[] {
  if (!Array.isArray(value)) return false;
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || !Object.hasOwn(tabNames, item.tab) || !strings(item.keys) || !item.keys.length
      || item.count !== item.keys.length || (item.id != null && (typeof item.id !== 'string' || !uuid.test(item.id)))
      || (item.submittedAt != null && (typeof item.submittedAt !== 'string' || !Number.isFinite(Date.parse(item.submittedAt))))) return false;
    for (const key of item.keys) {
      if (!/^(stock|future):.+$/.test(key) || seen.has(key)) return false;
      seen.add(key);
    }
  }
  return true;
}

function readablePreview(value: QuarterlyImportAnalysis, period: Period) {
  if (value.period?.year !== period.year || value.period?.quarter !== period.quarter ||
    !Array.isArray(value.candidates)) return false;
  const seen = new Set<string>();
  return value.candidates.every(row => {
    if (!row || !['stock', 'future'].includes(row.kind) || typeof row.id !== 'string' || !row.id ||
      row.key !== row.kind + ':' + row.id || seen.has(row.key) || !Object.hasOwn(tabNames, row.tab)) return false;
    seen.add(row.key);
    return typeof row.name === 'string' && typeof row.submarket === 'string' && Number.isFinite(row.totalArea)
      && (row.liveExpectedId === null || typeof row.liveExpectedId === 'string')
      && isDraftObject(row.draft) && Object.values(row.draft).every(value => value == null || typeof value === 'string')
      && [row.computedRent, row.computedVacancyRate].every(number => number === null || Number.isFinite(number))
      && strings(row.errors) && strings(row.warnings) && Array.isArray(row.diffs) && row.diffs.length
      && row.diffs.every(diff => diff && [diff.field, diff.label, diff.before, diff.after].every(text => typeof text === 'string'));
  });
}

type ReviewedFields = Record<string, string[]>;

function reviewedFields(analysis: QuarterlyImportAnalysis): ReviewedFields {
  return Object.fromEntries(analysis.candidates.map(row => [row.key, row.diffs.map(d => d.field)]));
}

function retainReviewedEdits(result: QuarterlyImportAnalysis, reviewed: ReviewedFields) {
  // Re-reading the master cannot turn a previously untouched default into an edit.
  result.candidates = result.candidates.flatMap(row => {
    const prior = reviewed[row.key];
    if (!prior) return [];
    const diffs = row.diffs.filter(diff => !['owner', 'property_management'].includes(diff.field)
      || prior.includes(diff.field));
    if (!diffs.length) return [];
    return [withReviewedDiffs(row, diffs)];
  });
}

function readProgress(key: string | null): { completed: SavedTab[]; selected: Set<string> | null; reviewed?: ReviewedFields } {
  const empty = { completed: [], selected: null };
  if (!key) return empty;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    // Older receipts have no selection history. Require explicit selection on resume.
    const completed = Array.isArray(saved) ? saved : saved?.completed;
    if (!validProgress(completed) || !completed.length) return empty;
    const reviewed = saved.reviewed && typeof saved.reviewed === 'object'
      && Object.values(saved.reviewed).every(strings) ? saved.reviewed : undefined;
    return { completed, reviewed, selected: new Set(strings(saved.selected) ? saved.selected : []) };
  } catch { return empty; }
}

function saveProgress(key: string | null, completed: SavedTab[], selected: Set<string>, analysis: QuarterlyImportAnalysis | null) {
  if (!key) return;
  try {
    if (completed.length) sessionStorage.setItem(key, JSON.stringify({
      completed, selected: [...selected], reviewed: analysis && reviewedFields(analysis),
    }));
    else sessionStorage.removeItem(key);
  } catch { /* The open dialog still retains each receipt in memory. */ }
}

export function pendingRows(rows: ImportCandidateRow[], saved: SavedTab[]) {
  const keys = new Set(saved.flatMap(item => item.keys));
  return rows.filter(row => !keys.has(row.key));
}

function remaining(result: QuarterlyImportAnalysis, saved: SavedTab[]) {
  return { ...result, candidates: pendingRows(result.candidates, saved) };
}

interface Props {
  openPeriod: Period | null;
  disabled?: boolean;
  actorId?: string;
  onCommitted?: (savedCount: number) => void;
  triggerVariant?: 'capsule' | 'button';
}

export function QuarterlyImportControl(props: Props) {
  const owner = useWorkbookAccount(props.actorId);
  const key = JSON.stringify([owner, props.actorId, props.openPeriod?.year, props.openPeriod?.quarter]);
  return <ScopedImport key={key} {...props} actorId={props.actorId ?? owner[0]} />;
}

function ScopedImport({
  openPeriod,
  disabled,
  actorId,
  onCommitted,
  triggerVariant = 'button',
}: Props) {
  const config = useSystemConfig();
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const prefix = formDraft('quarterlyImport', openPeriod?.year ?? 0, 'Q' + (openPeriod?.quarter ?? 0));
  const [task, setTask] = React.useState('');
  const [original, setOriginal] = React.useState<File | null>(null);
  const [metadata, setMetadata] = React.useState<WorkbookSource | null>(null);
  const [corrections, setCorrections] = React.useState<Corrections>({});
  const [failedKeys, setFailedKeys] = React.useState<string[]>([]);
  const [pendingRequest, setPendingRequest] = React.useState<OverrideRequest | null>(null);
  const source = React.useRef<{ file: File | null; key: string | null } | null>(null);
  React.useLayoutEffect(() => () => { source.current = null; }, []);
  const [saved, setSaved] = React.useState<SavedTab[]>([]);
  const [retrying, setRetrying] = React.useState(false);
  const [parsing, setParsing] = React.useState(false);
  const [parseError, setParseError] = React.useState('');
  const [analysis, setAnalysis] = React.useState<QuarterlyImportAnalysis | null>(null);
  const [selectedKeys, setSelectedKeys] = React.useState<Set<string>>(new Set());
  const [reason, setReason] = React.useState('Excel 总表批量导入');
  const [committing, setCommitting] = React.useState(false);
  const [commitError, setCommitError] = React.useState('');
  const [notice, setNotice] = React.useState('');

  const [review, setReview] = React.useState<ImportReview>({ analysis: null });
  const [rebuild, setRebuild] = React.useState(false);
  const showReview = (result: QuarterlyImportAnalysis) => {
    setReview(reviewCheckpoint(result));
    setAnalysis(result);
  };
  const snapshot = (completed = saved, request = pendingRequest): ImportTask | undefined =>
    metadata && openPeriod ? {
      ...review, source: metadata, period: openPeriod,
      columns: importColumnMap(), selected: [...selectedKeys], reason, completed,
      failure: commitError, failedKeys, request, corrections,
    } : undefined;
  const draft = useFormDraft<ImportTask>({
    form: { ...prefix, draftId: task }, enabled: !!openPeriod && task.startsWith(prefix.draftId + ':') && !disabled,
    value: committing ? undefined : snapshot(), dirty: !!metadata,
    onRecover: data => {
      if (!openPeriod || data.period?.year !== openPeriod.year || data.period.quarter !== openPeriod.quarter ||
          data.columns?.template !== importColumnMap().template) throw new Error('任务季度或模板不匹配。');
      const completed = data.completed ?? [];
      const edits = data.corrections ?? {};
      const request = data.request ?? null;
      if (!isWorkbookSource(data.source) || !validProgress(completed) || !isDraftObject(edits)
        || Object.values(edits).some(fields => fields != null && (!isDraftObject(fields) ||
          Object.values(fields).some(value => value != null && typeof value !== 'string')))
        || (data.analysis != null && !readablePreview(data.analysis, openPeriod))
        || (data.index != null && (!Array.isArray(data.index) || !data.index.every(entry => Array.isArray(entry)
          && typeof entry[0] === 'string' && typeof entry[1] === 'boolean' && typeof entry[2] === 'boolean')))
        || (request && (typeof request.id !== 'string' || !uuid.test(request.id) || !Object.hasOwn(tabNames, request.tab)
          || typeof request.body !== 'string'))) throw new Error('无法恢复预检，请重新核对原件。');
      // Earlier draft formats did not retain versions of the master/brochure.
      // Re-read those changes before allowing any of them to be submitted.
      const needsRefresh = data.analysis?.candidates.some(row => !row.masterSource &&
        row.diffs.some(diff => diff.field === 'owner' || diff.field === 'property_management'));
      const index = needsRefresh && data.analysis ? importReviewIndex(data.analysis.candidates) : data.index;
      const restored = data.analysis && !needsRefresh ? remaining(data.analysis, completed) : null;
      if (restored) restored.candidates = restored.candidates.map(row => {
        let reviewed = withReviewedDiffs(row, row.diffs);
        for (const diff of row.diffs) {
          const value = edits[row.key]?.[diff.field];
          if (typeof value === 'string') reviewed = reviseCandidate(reviewed, diff.field, value, data.period, config);
        }
        return reviewed;
      });
      // Validate and replay all corrections before changing any visible state.
      setMetadata(data.source);
      setOriginal(null);
      setSaved(completed);
      setCorrections(edits);
      setReview({ analysis: needsRefresh ? null : data.analysis ?? null, index });
      setAnalysis(restored);
      setRebuild(!restored && !!index);
      setSelectedKeys(new Set(strings(data.selected) ? data.selected : []));
      setReason(typeof data.reason === 'string' ? data.reason : 'Excel 总表批量导入');
      setRetrying(!!data.failure || !!completed.length || !!request);
      setCommitError(typeof data.failure === 'string' ? data.failure : '');
      setFailedKeys(strings(data.failedKeys) ? data.failedKeys : []);
      setPendingRequest(request);
      source.current = { file: null, key: null };
    },
  });
  const attached = React.useCallback((attachment: DraftFile) =>
    setMetadata(previous => previous ? { ...previous, attachment } : null), []);
  const workbook = useDraftWorkbook(draft.cloud, metadata, original, attached, actorId);
  const selectTask = (id: string) => {
    setTask(id); setMetadata(null); setOriginal(null); setAnalysis(null); setSaved([]);
    setReview({ analysis: null }); setRebuild(false);
    setSelectedKeys(new Set()); setCorrections({}); setFailedKeys([]); setCommitError('');
    setRetrying(false); setNotice(''); setPendingRequest(null); source.current = null;
    setReason('Excel 总表批量导入');
  };

  useDraftEntry('quarterlyImport', target => {
    if (!openPeriod || disabled || task || !target.draft_id.startsWith(prefix.draftId + ':') ||
        !/^[0-9a-f-]{36}$/i.test(target.parts[2])) return false;
    selectTask(target.draft_id);
    return true;
  });

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !openPeriod || disabled || committing || parsing) return;

    setParseError('');
    setCommitError('');
    setNotice('');
    setParsing(true);
    try {
      const meta = workbookSource(file);
      const taskId = prefix.draftId + ':' + crypto.randomUUID();
      selectTask(taskId);
      setOriginal(file);
      setMetadata(meta);
      source.current = { file, key: null };
      const analyzed = await analyzeQuarterlyWorkbookImport(file, openPeriod, config);
      if (source.current?.file !== file) return;
      const legacyKey = analyzed.workbookId
        ? `quarterly-import:${actorId ?? ''}:${openPeriod.year}:${openPeriod.quarter}:${analyzed.workbookId}` : null;
      // Existing, unscoped progress is read once for compatibility. New cloud
      // tasks always own their receipts, even for identical source bytes.
      const claim = legacyKey && legacyKey + ':adopted';
      const cloudTask = !!actorId && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(actorId);
      const key = cloudTask && legacyKey ? legacyKey + ':' + taskId : legacyKey;
      source.current = { file, key };
      let legacy = legacyKey;
      try { if (cloudTask && claim && sessionStorage.getItem(claim)) legacy = null; }
      catch { /* Storage may be unavailable, readProgress handles that too. */ }
      const progress = readProgress(legacy);
      const labels = new Map(analyzed.candidates.map(row => [row.key, row.tab]));
      const mismatch = progress.completed.some(item => item.keys.some(key => labels.has(key) && labels.get(key) !== item.tab));
      const { completed, selected } = mismatch ? { completed: [], selected: null } : progress;
      if (completed.length && cloudTask && claim) {
        try { sessionStorage.setItem(claim, taskId); } catch { /* The original receipt remains available. */ }
      }
      setSaved(completed);
      setRetrying(completed.length > 0);
      const result = remaining(analyzed, completed);
      if (!mismatch && progress.reviewed) retainReviewedEdits(result, progress.reviewed);
      showReview(result);
      setSelectedKeys(new Set(result.candidates.filter(c => c.defaultSelected && (!selected || selected.has(c.key))).map(c => c.key)));
      setReason('Excel 总表批量导入');
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Excel 解析失败，请核对文件格式。');
    } finally {
      setParsing(false);
    }
  };

  const toggleRow = (row: ImportCandidateRow) => {
    if (row.errors.length > 0) return;
    const next = new Set(selectedKeys);
    if (next.has(row.key)) next.delete(row.key);
    else next.add(row.key);
    setSelectedKeys(next);
    if (saved.length) saveProgress(source.current?.key ?? null, saved, next, analysis);
  };

  const handleClose = async () => {
    if (committing || parsing) return;
    try { await workbook.waitLocal(draft.waitLocal); if (workbook.current()) selectTask(''); }
    catch {
      if (!workbook.current()) return;
      if (confirmWorkbookExit()) selectTask('');
      else setCommitError('本机保存未完成，请先导出草稿。');
    }
  };

  const selectedRows = React.useMemo(
    () => (analysis ? analysis.candidates.filter(c => selectedKeys.has(c.key) && c.errors.length === 0) : []),
    [analysis, selectedKeys],
  );

  const refreshPending = async () => {
    if (!openPeriod || !source.current || committing || parsing) return;
    setParsing(true);
    try {
      const file = source.current.file ?? await workbook.load();
      workbook.assertAllowed();
      const fresh = await analyzeQuarterlyWorkbookImport(file, openPeriod, config, corrections);
      if (!workbook.current()) return;
      const result = remaining(fresh, saved);
      const index = review.index ?? (analysis ? importReviewIndex(analysis.candidates) : undefined);
      if (index) result.candidates = recheckImportRows(result.candidates, index);
      showReview(result);
      // Retain an explicit selection, even for a conflict the operator already
      // reviewed, only while its live record and affected master fields match.
      const next = new Set(result.candidates.filter(row => index
        ? selectedKeys.has(row.key) && !row.errors.length && !row.baselineChanged
        : row.defaultSelected).map(row => row.key));
      setSelectedKeys(next);
      if (saved.length) saveProgress(source.current.key, saved, next, result);
      setCommitError('');
    } catch (err) {
      setCommitError(err instanceof Error ? err.message : '暂时无法刷新，请重试。');
    } finally {
      setParsing(false);
    }
  };

  const restoreLargePreview = React.useEffectEvent(() => {
    void refreshPending().finally(() => setRebuild(false));
  });
  React.useEffect(() => {
    if (rebuild) restoreLargePreview();
  }, [rebuild]);

  const handleCommit = async () => {
    if (!analysis || selectedRows.length === 0 || disabled || committing || parsing ||
        workbook.blocked || draft.busy || draft.offered) return;
    setCommitting(true);
    setCommitError('');
    const completed = [...saved];
    let request = pendingRequest;
    const key = source.current?.key ?? null;
    try {
      let finalDraft: DraftDocument | null = null;
      const result = await commitQuarterlyImport(selectedRows, analysis.period, reason, actorId, (tab, rows, id, receipt) => {
        if (!workbook.current()) throw new Error('当前账号或任务已切换。');
        completed.push({ tab, count: rows.length, keys: rows.map(row => row.key), id, submittedAt: receipt.submitted_at });
        request = null;
        setPendingRequest(null);
        saveProgress(key, completed, selectedKeys, analysis);
        setSaved([...completed]);
        setAnalysis(remaining(analysis, completed));
        onCommitted?.(completed.reduce((sum, item) => sum + item.count, 0));
        const progress = snapshot([...completed], null);
        if (!finalDraft && progress) void draft.capture(progress).catch(() => {});
      }, async (tab, body, final) => {
        workbook.assertAllowed();
        const id = request?.tab === tab && request.body === body ? request.id : crypto.randomUUID();
        request = { id, tab, body, final };
        setPendingRequest(request);
        const revision = await draft.prepare(snapshot([...completed], request));
        workbook.assertAllowed();
        if (final) finalDraft = revision;
        return { id, revision };
      });
      if (result.savedCount !== selectedRows.length) throw new Error('导入数量未确认，请刷新核对。');
      await draft.complete(finalDraft, true).catch(() => false);
      if (!workbook.current()) return;
      saveProgress(key, [], selectedKeys, analysis);
      selectTask('');
      setNotice(`已导入更新 ${completed.reduce((sum, item) => sum + item.count, 0)} 个项目的数据。`);
    } catch (err) {
      setRetrying(true);
      const pending = pendingRows(selectedRows, completed);
      setFailedKeys(pending.map(row => row.key));
      const failed = (['GradeA', 'GradeB', 'BP'] as const).find(tab => pending.some(row => row.tab === tab));
      const message = err instanceof Error ? err.message : '导入提交未确认，请刷新核对。';
      setCommitError(failed ? `${tabNames[failed]}导入未完成，待重试。${message}` : message);
    } finally {
      setCommitting(false);
    }
  };

  const stockCandidates = analysis?.candidates.filter(c => c.kind === 'stock') ?? [];
  const futureCandidates = analysis?.candidates.filter(c => c.kind === 'future') ?? [];
  const errorCount = analysis?.candidates.filter(c => c.errors.length > 0).length ?? 0;
  const conflictCount = analysis?.candidates.filter(c => c.conflict).length ?? 0;

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        className="hidden"
        aria-label="选择要导入的季度总表 Excel 文件"
        onChange={e => void handleFileChange(e)}
      />
      {triggerVariant === 'capsule' ? (
        <button
          type="button"
          disabled={disabled || parsing || !openPeriod}
          title="上传在 Excel 中改好的总表（自动识别全部总表或仅甲级总表）"
          onClick={() => {
            setParseError('');
            setNotice('');
            fileInputRef.current?.click();
          }}
          className="inline-flex h-8 items-center gap-1.5 rounded-[7px] px-2.5 text-[13px] font-medium text-[#003e7e] transition hover:bg-white hover:shadow-[0_1px_2px_rgba(15,23,42,0.06)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#003e7e]/30 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {parsing ? <RotateCcw size={14} className="animate-spin" aria-hidden="true" /> : <Upload size={14} aria-hidden="true" />}
          <span>{parsing ? '正在识别…' : '回传修改表'}</span>
        </button>
      ) : (
        <Button
          size="sm"
          variant="secondary"
          disabled={disabled || parsing || !openPeriod}
          title="上传在 Excel 中改好的总表（自动识别全部总表或仅甲级总表）"
          onClick={() => {
            setParseError('');
            setNotice('');
            fileInputRef.current?.click();
          }}
          className="gap-1.5"
        >
          {parsing ? <RotateCcw size={14} className="animate-spin" aria-hidden="true" /> : <Upload size={14} aria-hidden="true" />}
          {parsing ? '正在识别…' : '回传修改表'}
        </Button>
      )}

      {openPeriod && <DraftPicker prefix={prefix} label="继续导入" disabled={disabled || parsing || committing}
        onSelect={selectTask} />}
      {!analysis && task && <FormDraftPanel draft={draft}>
        {metadata && !parsing && <Button size="sm" onClick={() => void refreshPending()}>重新解析原件</Button>}
        {metadata && workbook.failed && <Button size="sm" onClick={workbook.retry}>重试上传原件</Button>}
        {commitError && <p role="alert">{commitError}</p>}
      </FormDraftPanel>}
      {parseError ? (
        <Dialog open onOpenChange={open => { if (!open) setParseError(''); }} title="无法导入这份 Excel" size="sm">
          <div className="space-y-3 text-sm text-slate-700">
            <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-rose-800">
              <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>{parseError}</span>
            </div>
            <div className="flex justify-end">
              <Button size="sm" variant="primary" onClick={() => setParseError('')}>
                知道了
              </Button>
            </div>
          </div>
        </Dialog>
      ) : null}

      {notice ? (
        <span role="status" className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-800">
          <CheckCircle2 size={13} aria-hidden="true" />
          {notice}
        </span>
      ) : null}

      <Dialog
        open={Boolean(analysis)}
        onOpenChange={open => { if (!open) handleClose(); }}
        title={analysis ? `核对 Excel 改动并导入（${analysis.period.year} Q${analysis.period.quarter}）` : '核对 Excel 改动'}
        size="lg"
      >
        {analysis ? (
          <div className="space-y-4 text-sm">
            <FormDraftPanel draft={draft} />
            {metadata && <div className="flex flex-wrap items-center gap-2 break-all">
              <span>{metadata.name}</span>
              {workbook.notice && <span role="status">{workbook.notice}</span>}
              {workbook.failed ? <Button variant="secondary" size="sm" onClick={workbook.retry}>重试上传原件</Button>
                : workbook.pending && !workbook.notice ? <span>原件等待同步</span> : metadata.attachment && <span>原件已保存</span>}
            </div>}
            {saved.length > 0 && (
              <p role="status" className="font-medium text-emerald-800">
                已导入 {saved.map(item => `${tabNames[item.tab]}（${item.count} 项）`).join('、')}
              </p>
            )}
            {retrying && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>待导入 {[...new Set(analysis.candidates.map(row => tabNames[row.tab]))].join('、') || '无'}</span>
                <Button size="sm" variant="secondary" disabled={committing || parsing} onClick={() => void refreshPending()}>
                  {parsing ? '正在刷新…' : '刷新并重新分析'}
                </Button>
              </div>
            )}
            {/* Summary strip */}
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-700">
              <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold ${
                analysis.scope === 'grade_a'
                  ? 'bg-[#e8f1fb] text-[#003e7e]'
                  : 'bg-[#e8f4ed] text-[#1d6f42]'
              }`}>
                <FileSpreadsheet size={13} aria-hidden="true" />
                {analysis.scope === 'grade_a' ? '已识别：仅甲级总表' : '已识别：完整季度总表'}
              </span>
              <span className="font-semibold text-slate-900">
                共 {analysis.candidates.length} 个项目有改动
              </span>
              <span className="text-slate-400">·</span>
              <span>存量楼宇 {stockCandidates.length} 栋</span>
              {analysis.scope === 'all' || futureCandidates.length > 0 ? (
                <span>未来供应 {futureCandidates.length} 个</span>
              ) : null}
              {conflictCount > 0 ? (
                <span className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-900">
                  {conflictCount} 项的正式记录或主档已变化（默认跳过）
                </span>
              ) : null}
              {errorCount > 0 ? (
                <span className="rounded bg-rose-100 px-1.5 py-0.5 font-medium text-rose-800">
                  {errorCount} 项存在格式错误
                </span>
              ) : null}
            </div>

            {analysis.candidates.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-white px-4 py-8 text-center text-slate-600">
                <p className="font-medium text-slate-800">未检测到任何字段改动</p>
                <p className="mt-1 text-xs text-slate-500">
                  {retrying ? '剩余项目没有需要导入的改动。' : '这份表格中的可编辑字段与系统当前数据完全一致，无需写入。'}
                </p>
              </div>
            ) : (
              <div className="max-h-[48vh] space-y-2.5 overflow-y-auto pr-1">
                {analysis.candidates.map(row => {
                  const checked = selectedKeys.has(row.key);
                  const hasErrors = row.errors.length > 0;
                  return (
                    <div
                      key={row.key}
                      className={`rounded-lg border p-3 transition-colors ${
                        hasErrors
                          ? 'border-rose-200 bg-rose-50/50'
                          : row.conflict
                            ? 'border-amber-200 bg-amber-50/40'
                            : checked
                              ? 'border-blue-200 bg-white'
                              : 'border-slate-200 bg-slate-50/60 opacity-75'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <label className="flex items-start gap-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={hasErrors || committing || parsing}
                            onChange={() => toggleRow(row)}
                            className="mt-1 h-4 w-4 rounded border-slate-300 text-[#003e7e]"
                          />
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-slate-900">{row.name}</span>
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">
                                {row.kind === 'future' ? '未来供应' : '存量楼宇'} · {row.submarket}
                              </span>
                              <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${
                                row.isNewSubmission ? 'bg-blue-50 text-blue-700' : 'bg-emerald-50 text-emerald-700'
                              }`}>
                                {row.isNewSubmission ? '补填未提交项目' : '修订已有填报'}
                              </span>
                              {row.conflict ? (
                                <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900">
                                  <AlertTriangle size={12} aria-hidden="true" />
                                  {row.baselineChanged ? '上次校对后有变化，请核对后重新勾选' : '导出后有新提交（勾选即覆盖）'}
                                </span>
                              ) : null}
                            </div>

                            {/* Field diffs */}
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {row.diffs.map(d => (
                                <span
                                  key={d.field}
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-xs text-slate-700"
                                >
                                  <span className="text-slate-500">{d.label}：</span>
                                  <span className="line-through text-slate-400">{d.before || '空'}</span>
                                  <span className="text-slate-400">→</span>
                                  <span className="font-semibold text-rose-700">{d.after || '清空'}</span>
                                </span>
                              ))}
                            </div>

                            {row.master.notice && (
                              <p className="mt-1.5 text-xs font-medium text-amber-900">{row.master.notice}</p>
                            )}
                            {/* Recomputed preview */}
                            {!hasErrors && (row.computedRent !== null || row.computedVacancyRate !== null) ? (
                              <div className="mt-1.5 flex flex-wrap gap-3 text-xs text-slate-600">
                                {row.computedRent !== null ? (
                                  <span>重算净有效租金：<strong className="text-slate-900">{row.computedRent.toFixed(1)}</strong></span>
                                ) : null}
                                {row.computedVacancyRate !== null ? (
                                  <span>重算空置率：<strong className="text-slate-900">{row.computedVacancyRate.toFixed(1)}%</strong></span>
                                ) : null}
                              </div>
                            ) : null}

                            {row.warnings.length > 0 ? (
                              <p className="mt-1.5 text-xs text-amber-800">
                                波动提示：{row.warnings.join('；')}
                              </p>
                            ) : null}
                            {row.errors.length > 0 ? (
                              <p className="mt-1.5 text-xs font-medium text-rose-700">
                                无法导入：{row.errors.join('；')}
                              </p>
                            ) : null}
                          </div>
                        </label>
                        <details className="w-full">
                          <summary className="cursor-pointer text-sm text-[#003e7e]">校对修改</summary>
                          <div className="grid gap-2 sm:grid-cols-2">
                            {row.diffs.map(diff => <label key={diff.field}>{diff.label}
                              <input className="block min-h-10 w-full rounded border px-2" value={diff.after}
                                disabled={committing || parsing} onChange={event => {
                                  const text = event.target.value;
                                  const reviewed = reviseCandidate(row, diff.field, text, analysis.period, config);
                                  setCorrections(old => ({ ...old, [row.key]: { ...old[row.key], [diff.field]: text } }));
                                  setAnalysis({ ...analysis, candidates: analysis.candidates.map(item => item === row ? reviewed : item) });
                                  if (reviewed.errors.length) setSelectedKeys(old => {
                                    const next = new Set(old); next.delete(row.key); return next;
                                  });
                                }} />
                            </label>)}
                          </div>
                        </details>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {analysis.candidates.length > 0 ? (
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  本次导入说明（记入操作留痕）
                  <input
                    type="text"
                    disabled={committing || parsing}
                    value={reason}
                    onChange={e => setReason(e.target.value)}
                    placeholder="如：Excel 总表核查修订"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-[#003e7e]"
                  />
                </label>
              </div>
            ) : null}

            {commitError ? (
              <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {commitError}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
              <span className="text-xs text-slate-600">
                已勾选 <strong className="text-slate-900">{selectedRows.length}</strong> / {analysis.candidates.length} 项
              </span>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" disabled={committing || parsing} onClick={handleClose}>
                  取消
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={disabled || committing || parsing || workbook.blocked || draft.busy || draft.offered || selectedRows.length === 0}
                  onClick={() => void handleCommit()}
                >
                  {committing ? '正在写入…' : `${retrying ? '重试导入' : '确认导入'}（${selectedRows.length} 项）`}
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </Dialog>
    </>
  );
}
