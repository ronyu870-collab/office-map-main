'use client';

import * as React from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, FileSpreadsheet, RotateCcw, Upload } from 'lucide-react';
import { Button, Dialog } from '@/src/components/ui';
import { useSystemConfig } from '@/src/lib/system-config/client';
import { masterConfirmation } from './quarterlyMasterPatch';
import type { Period } from './model';
import {
  analyzeQuarterlyWorkbookImport,
  commitQuarterlyImport,
  type ImportCandidateRow,
  type ImportTab,
  type QuarterlyImportAnalysis,
} from './importQuarterlyWorkbook';

const tabNames = { GradeA: '甲级', GradeB: '乙级', BP: '产业园' };
type SavedTab = { tab: ImportTab; count: number; keys: string[] };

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
    if (diffs.length === row.diffs.length) return [row];
    // Drop any newly inferred master edits from both the notice and the submission.
    const { master_expected: snapshot, ...fields } = row.master.fields;
    const master = masterConfirmation({
      ...snapshot, brochures: snapshot?.latest_brochure === undefined ? undefined
        : snapshot.latest_brochure ? [snapshot.latest_brochure] : [],
    }, row.kind === 'future', {
      ...(diffs.some(d => d.field === 'owner') && { owner: fields.owner }),
      ...(diffs.some(d => d.field === 'property_management') && { property_management: fields.property_management }),
    });
    return [{ ...row, diffs, master }];
  });
}

function readProgress(key: string | null): { completed: SavedTab[]; selected: Set<string> | null; reviewed?: ReviewedFields } {
  const empty = { completed: [], selected: null };
  if (!key) return empty;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    // Older receipts have no selection history. Require explicit selection on resume.
    const completed = Array.isArray(saved) ? saved : saved?.completed;
    if (!Array.isArray(completed) || !completed.length || !completed.every(item => item && Object.hasOwn(tabNames, item.tab)
      && Number.isInteger(item.count) && Array.isArray(item.keys))) return empty;
    const reviewed = saved.reviewed && typeof saved.reviewed === 'object'
      && Object.values(saved.reviewed).every(Array.isArray) ? saved.reviewed : undefined;
    return { completed, reviewed, selected: new Set(Array.isArray(saved.selected) ? saved.selected : []) };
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

function pendingRows(rows: ImportCandidateRow[], saved: SavedTab[]) {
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

export function QuarterlyImportControl({
  openPeriod,
  disabled,
  actorId,
  onCommitted,
  triggerVariant = 'button',
}: Props) {
  const config = useSystemConfig();
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const source = React.useRef<{ file: File; key: string | null } | null>(null);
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

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !openPeriod || committing || parsing) return;

    setParseError('');
    setCommitError('');
    setNotice('');
    setParsing(true);
    try {
      const analyzed = await analyzeQuarterlyWorkbookImport(file, openPeriod, config);
      const key = analyzed.workbookId
        ? `quarterly-import:${actorId ?? ''}:${openPeriod.year}:${openPeriod.quarter}:${analyzed.workbookId}` : null;
      source.current = { file, key };
      const { completed, selected, reviewed } = readProgress(key);
      setSaved(completed);
      setRetrying(completed.length > 0);
      const result = remaining(analyzed, completed);
      if (reviewed) retainReviewedEdits(result, reviewed);
      setAnalysis(result);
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

  const handleClose = () => {
    if (committing || parsing) return;
    source.current = null;
    setAnalysis(null);
    setCommitError('');
  };

  const selectedRows = React.useMemo(
    () => (analysis ? analysis.candidates.filter(c => selectedKeys.has(c.key) && c.errors.length === 0) : []),
    [analysis, selectedKeys],
  );

  const refreshPending = async () => {
    if (!analysis || !source.current || committing || parsing) return;
    setParsing(true);
    try {
      const fresh = await analyzeQuarterlyWorkbookImport(source.current.file, analysis.period, config);
      const result = remaining(fresh, saved);
      retainReviewedEdits(result, reviewedFields(analysis));
      setAnalysis(result);
      const next = new Set(result.candidates.filter(row => selectedKeys.has(row.key) && row.defaultSelected).map(row => row.key));
      setSelectedKeys(next);
      if (saved.length) saveProgress(source.current.key, saved, next, result);
      setCommitError('');
    } catch (err) {
      setCommitError(err instanceof Error ? err.message : '暂时无法刷新，请重试。');
    } finally {
      setParsing(false);
    }
  };

  const handleCommit = async () => {
    if (!analysis || selectedRows.length === 0 || committing || parsing) return;
    setCommitting(true);
    setCommitError('');
    const completed = [...saved];
    const key = source.current?.key ?? null;
    try {
      await commitQuarterlyImport(selectedRows, analysis.period, reason, actorId, (tab, rows) => {
        completed.push({ tab, count: rows.length, keys: rows.map(row => row.key) });
        saveProgress(key, completed, selectedKeys, analysis);
        setSaved([...completed]);
        setAnalysis(remaining(analysis, completed));
        onCommitted?.(completed.reduce((sum, item) => sum + item.count, 0));
      });
      saveProgress(key, [], selectedKeys, analysis);
      source.current = null;
      setAnalysis(null);
      setNotice(`已导入更新 ${completed.reduce((sum, item) => sum + item.count, 0)} 个项目的数据。`);
    } catch (err) {
      setRetrying(true);
      const pending = pendingRows(selectedRows, completed);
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
                  {conflictCount} 项导出后线上有新提交（默认跳过）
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
                                  导出后有新提交（勾选即覆盖）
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
                  disabled={committing || parsing || selectedRows.length === 0}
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
