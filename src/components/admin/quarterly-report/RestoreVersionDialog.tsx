'use client';

import { useDraftTarget } from '@/src/hooks/useDraftTarget';
import { formDraft } from '@/src/lib/drafts/registry';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import * as React from 'react';
import { AlertCircle, CheckCircle2, History, RotateCcw } from 'lucide-react';
import { Button, Dialog } from '@/src/components/ui';
import { isMasterAreaChanged } from '@/src/lib/quarterly/masterAreaError';
import { formatArea } from '@/src/app/update/quarterlyArea';
import { snapshotLabel, type Period } from './model';
import {
  commitRestoreVersion,
  defaultRestoreReason,
  diffRestoreMaster,
  diffSubmissionVersions,
  loadBuildingVersionHistory,
  previewRestore,
  type BuildingVersionHistoryBundle,
  type VersionEntityKind,
  type VersionSubmissionRow,
} from './restoreVersion';

interface Props {
  open: boolean;
  onClose: () => void;
  kind: VersionEntityKind;
  entityId: string;
  projectName: string;
  period: Period;
  isOpenPeriod: boolean;
  /** Optional pre-selected historical version to jump straight to diff & confirm */
  initialTargetRow?: VersionSubmissionRow | null;
  actorId?: string;
  resolveUserName?: (row: VersionSubmissionRow) => string;
  onRestored?: (projectName: string) => void;
}

export function RestoreVersionDialog(props: Props) {
  if (!props.open) return null;
  const { kind, entityId, period, initialTargetRow, actorId } = props;
  // A new target, quarter or account always starts with master sync turned off.
  const scope = [kind, entityId, period.year, period.quarter, initialTargetRow?.id, actorId].join(':');
  return <RestoreVersionContent key={scope} {...props} />;
}

function RestoreVersionContent({
  open,
  onClose,
  kind,
  entityId,
  projectName,
  period,
  isOpenPeriod,
  initialTargetRow = null,
  actorId,
  resolveUserName,
  onRestored,
}: Props) {
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState('');
  const [bundle, setBundle] = React.useState<BuildingVersionHistoryBundle | null>(null);
  const [selectedTarget, setSelectedTarget] = React.useState<VersionSubmissionRow | null>(null);
  const [reason, setReason] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [submitError, setSubmitError] = React.useState('');
  const [syncMaster, setSyncMaster] = React.useState(false);
  const [confirmingMaster, setConfirmingMaster] = React.useState(false);
  const saving = React.useRef(false);
  const mounted = React.useRef(false);

  React.useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const request = useDraftTarget();
  const fromCenter = request?.form === 'quarterlyRestore' &&
    request.draft_id === formDraft('quarterlyRestore', period.year, period.quarter, kind, entityId).draftId;
  const [reviewed, setReviewed] = React.useState(false);
  const [originalLatest, setOriginalLatest] = React.useState('');
  const operatorOf = React.useCallback(
    (row: VersionSubmissionRow) =>
      resolveUserName?.(row) || row.actual_operator_name || row.user_name || '未知提交人',
    [resolveUserName],
  );

  const showHistory = React.useEffectEvent((data: BuildingVersionHistoryBundle) => {
    setBundle(data);
    setLoadError('');
    setSubmitError('');
    setSyncMaster(false);
    setConfirmingMaster(false);
    setOriginalLatest(String(data.versions[0]?.id ?? ''));
    if (fromCenter) {
      // Never prefill a reason before the user has recovered the chosen draft.
      setSelectedTarget(null);
      setReviewed(true);
    } else if (initialTargetRow) {
      setReviewed(true);
      const matched = data.versions.find(v => String(v.id) === String(initialTargetRow.id)) ?? initialTargetRow;
      setSelectedTarget(matched);
      setReason(defaultRestoreReason(matched, operatorOf(matched)));
    } else {
      setSelectedTarget(null);
    }
  });

  React.useEffect(() => {
    if (!open || !entityId) return;
    let cancelled = false;

    void loadBuildingVersionHistory(kind, entityId, { year: period.year, quarter: period.quarter }, projectName)
      .then(data => {
        if (!cancelled) showHistory(data);
      })
      .catch(err => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : '读取历史版本失败，请重试。');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, kind, entityId, period.year, period.quarter, projectName]);

  const latest = bundle?.versions[0] ?? null;
  const latestId = String(latest?.id ?? '');
  const input = { reason, target: String(selectedTarget?.id ?? ''), latest: originalLatest || latestId };
  const protection = useFormDraft({
    enabled: open && isOpenPeriod && reviewed && !!bundle && !loading && !loadError,
    form: formDraft('quarterlyRestore', period.year, period.quarter, kind, entityId),
    value: selectedTarget ? input : undefined, dirty: reviewed && !!selectedTarget,
    onRecover: value => {
      const target = bundle?.versions.find(row => String(row.id) === value.target);
      if (!target) throw new Error('目标版本已不可用。');
      setSyncMaster(false); setConfirmingMaster(false);
      setOriginalLatest(value.latest); setSelectedTarget(target); setReason(value.reason); setReviewed(true);
      if (value.latest !== latestId) setSubmitError('最新提交已变化，请先核对差异。');
    },
  });
  const changed = !!originalLatest && originalLatest !== latestId;
  const close = () => {
    if (submitting || protection.busy) return;
    const done = () => { if (mounted.current) { setReviewed(false); setOriginalLatest(''); onClose(); } };
    if (!protection.cloud.identity) done();
    else void protection.waitLocal().then(done).catch(() => setSubmitError('本机未能保存，请先导出草稿。'));
  };
  const isTargetAlreadyLatest = Boolean(latest && selectedTarget && String(latest.id) === String(selectedTarget.id));
  const preview = bundle && selectedTarget && !isTargetAlreadyLatest
    ? previewRestore(bundle.kind, selectedTarget, bundle.masterArea) : null;
  const diffs = latest && preview && !preview.error ? diffSubmissionVersions(latest, preview.row) : [];
  const rateLabel = (row: VersionSubmissionRow) => row.vacancy_rate == null ? '—' : row.vacancy_rate + '%';

  const masterDiffs = bundle && selectedTarget ? diffRestoreMaster(bundle.master, selectedTarget) : [];
  const missingBrochure = kind === 'stock' && bundle?.master.latest_brochure === undefined
    && masterDiffs.some(diff => diff.field === 'property_management');
  const selectVersion = (row: VersionSubmissionRow) => {
    setSyncMaster(false);
    setConfirmingMaster(false);
    setSubmitError('');
    setReviewed(true); setOriginalLatest(latestId);
    setSelectedTarget(row);
    setReason(defaultRestoreReason(row, operatorOf(row)));
  };

  const handleConfirmRestore = async () => {
    if (!bundle || !latest || !selectedTarget || isTargetAlreadyLatest || diffs.length === 0 || submitting || changed || protection.busy || protection.offered || !isOpenPeriod) {
      return;
    }
    if (saving.current) return;
    if (syncMaster && !confirmingMaster) {
      setConfirmingMaster(true);
      return;
    }
    saving.current = true;
    setSubmitting(true);
    setSubmitError('');
    try {
      const revision = await protection.prepare(input);
      if (!mounted.current) return;
      await commitRestoreVersion({
        kind: bundle.kind,
        entityId: bundle.entityId,
        tab: bundle.tab,
        period,
        targetRow: selectedTarget,
        latest,
        masterArea: bundle.masterArea,
        syncMasterFrom: syncMaster && confirmingMaster ? bundle.master : undefined,
        reason,
        actorId,
      });
      if (!mounted.current) return;
      await protection.complete(revision);
      if (!mounted.current) return;
      setReviewed(false); setOriginalLatest('');
      onRestored?.(bundle.projectName);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '恢复失败，请重试。';
      setSubmitError(
        isMasterAreaChanged(err) || (err instanceof Error && isMasterAreaChanged(err.cause))
          ? '主档面积已变化，请重新打开历史版本，核对面积和空置率后再恢复。'
          : msg.includes('quarterly_override_conflict')
            ? '期间有他人提交了更新的版本，请关闭弹窗刷新列表后再试。'
            : msg,
      );
    } finally {
      saving.current = false;
      setSubmitting(false);
      setConfirmingMaster(false);
    }
  };

  const title = selectedTarget
    ? `恢复历史版本 · ${bundle?.projectName || projectName}`
    : `历史提交版本 · ${bundle?.projectName || projectName}`;

  return (
    <Dialog
      open={open}
      dismissible={!submitting}
      onOpenChange={next => { if (!next) close(); }}
      title={title}
      description={`${period.year} Q${period.quarter} · 恢复后会追加生成一条最新提交记录，原所有历史版本均完整保留`}
      size="lg"
    >
      {!reviewed && isOpenPeriod && !!bundle && <Button variant="ghost" onClick={() => setReviewed(true)}>找回未提交的恢复原因</Button>}
      <FormDraftPanel draft={protection} />
      {changed && <Button variant="secondary" onClick={() => { setOriginalLatest(latestId); setSubmitError(''); }}>已核对最新差异</Button>}
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-600">
          <RotateCcw size={16} className="animate-spin text-[#003e7e]" aria-hidden="true" />
          正在加载该楼宇的提交历史…
        </div>
      ) : loadError ? (
        <div className="space-y-4">
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
            <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{loadError}</span>
          </div>
          <div className="flex justify-end">
            <Button size="sm" variant="secondary" onClick={close}>关闭</Button>
          </div>
        </div>
      ) : !bundle || bundle.versions.length === 0 ? (
        <div className="space-y-4 py-6 text-center text-sm text-slate-600">
          <p>该楼宇在 {period.year} Q{period.quarter} 暂无提交记录。</p>
          <div className="flex justify-center">
            <Button size="sm" variant="secondary" onClick={close}>关闭</Button>
          </div>
        </div>
      ) : selectedTarget ? (
        <div className="space-y-4 text-sm">
          {!initialTargetRow && !confirmingMaster ? (
            <button
              type="button"
              disabled={submitting}
              onClick={() => { setSelectedTarget(null); setSubmitError(''); }}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#003e7e] hover:underline disabled:opacity-50"
            >
              ← 返回该楼全部版本（共 {bundle.versions.length} 个版本）
            </button>
          ) : null}

          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                目标版本：<strong className="text-slate-900">{snapshotLabel(selectedTarget.created_at)}</strong>
              </span>
              <span>提交人：{operatorOf(selectedTarget)}</span>
              <span>
                来源：{selectedTarget.submission_source === 'admin_override' ? '管理员修改' : '本人填报'}
              </span>
            </div>
          </div>

          {isOpenPeriod && preview && !preview.error && bundle.kind === 'stock' && (
            <div className="space-y-1 rounded-lg bg-blue-50 px-3 py-2 text-sm tabular-nums text-slate-800">
              <p className="font-medium">{bundle.masterArea ? '按当前主档面积恢复' : '主档面积无效，沿用历史记录'}（历史值 → 恢复后）</p>
              <p>总面积　{formatArea(selectedTarget.total_area)} ㎡ → {formatArea(preview.row.total_area)} ㎡</p>
              <p>空置率　{rateLabel(selectedTarget)} → {rateLabel(preview.row)}</p>
              {preview.row.vacancy_rate == null && selectedTarget.vacancy_rate != null && <p>历史记录缺少空置面积，无法重算，恢复后空置率留空。</p>}
            </div>
          )}

          {!isOpenPeriod ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
              当前查看的 {period.year} Q{period.quarter} 已不是开放填报季度，仅可浏览历史版本，不支持恢复写入。
            </div>
          ) : isTargetAlreadyLatest ? (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm text-emerald-900">
              <CheckCircle2 size={16} className="shrink-0" aria-hidden="true" />
              <span>该版本已是当前最新生效记录，无需恢复。</span>
            </div>
          ) : preview?.error ? (
            <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-rose-800">{preview.error}</p>
          ) : diffs.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white px-4 py-6 text-center text-slate-600">
              <p className="font-medium text-slate-800">字段内容与当前最新版本完全一致</p>
              <p className="mt-1 text-xs text-slate-500">无需重复恢复。</p>
            </div>
          ) : (
            <>
              {!confirmingMaster && <div>
                <p className="mb-2 text-xs font-medium text-slate-600">
                  此次恢复会变更 {diffs.length} 项季度填报内容
                </p>
                <div className="max-h-[40vh] overflow-y-auto rounded-lg border border-slate-200 bg-white">
                  <table className="w-full table-fixed border-collapse break-words text-left text-xs">
                    <thead className="sticky top-0 bg-slate-50 text-slate-600">
                      <tr className="border-b border-slate-200">
                        <th className="px-3 py-2 font-semibold">字段</th>
                        <th className="px-3 py-2 font-semibold">当前最新值</th>
                        <th className="px-3 py-2 font-semibold">恢复为</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {diffs.map(d => (
                        <tr key={d.field}>
                          <td className="px-3 py-2 font-medium text-slate-800">{d.label}</td>
                          <td className="px-3 py-2 text-slate-500 line-through">{d.before}</td>
                          <td className="px-3 py-2 font-semibold text-[#003e7e]">{d.after}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>}

              <section className="space-y-2 rounded-lg border border-slate-200 p-3">
                {confirmingMaster ? (
                  <p role="alert" className="font-medium text-amber-900">
                    请再次确认。除恢复季度填报外，还将同步改写「{bundle.projectName}」的以下 {masterDiffs.length} 项。
                  </p>
                ) : masterDiffs.length ? (
                  <label className="flex min-h-10 items-center gap-2 font-medium text-slate-800">
                    <input
                      type="checkbox"
                      className="size-4 shrink-0"
                      checked={syncMaster}
                      disabled={submitting || missingBrochure}
                      onChange={event => { setSyncMaster(event.target.checked); setSubmitError(''); }}
                    />
                    同时同步业主/物业到楼宇主档
                  </label>
                ) : null}
                {missingBrochure && (
                  <p role="alert" className="text-xs text-amber-900">未能核对最新楼书物业，仍可单独恢复季度填报。请重新打开历史版本后再同步主档。</p>
                )}
                {syncMaster && kind === 'stock' && (
                  <p className="text-xs text-amber-900">同步会清除对应字段的待核验建议。</p>
                )}
                {syncMaster ? (
                  <table className="w-full table-fixed break-words text-left text-sm">
                    <thead className="text-xs text-slate-600">
                      <tr><th className="w-1/4 py-1">主档字段</th><th>当前主档</th><th>同步后</th></tr>
                    </thead>
                    <tbody>
                      {masterDiffs.map(diff => (
                        <tr key={diff.field} className="border-t border-slate-200">
                          <td className="py-2">{diff.label}</td>
                          <td className="whitespace-pre-wrap pr-2 text-slate-600">{diff.before}</td>
                          <td className="font-medium text-amber-900">{diff.after}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="text-xs text-slate-600">仅恢复本季度填报，楼宇主档保持不变。</p>
                )}
              </section>

              {!confirmingMaster && <label className="block text-xs font-medium text-slate-700">
                恢复说明（记入操作留痕）
                <input
                  type="text"
                  value={reason}
                  disabled={submitting}
                  maxLength={2000}
                  onChange={e => { setReviewed(true); setReason(e.target.value); }}
                  placeholder="例如：误改恢复至原同事填报版本"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-[#003e7e]"
                />
              </label>}
            </>
          )}

          {submitError ? (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {submitError}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-3">
            <Button size="sm" variant="secondary" disabled={submitting}
              onClick={confirmingMaster ? () => setConfirmingMaster(false) : close}>
              {confirmingMaster ? '返回核对' : '取消'}
            </Button>
            {isOpenPeriod && !isTargetAlreadyLatest && diffs.length > 0 ? (
              <Button
                size="sm"
                variant="primary"
                disabled={submitting || protection.offered || protection.busy || changed}
                onClick={() => void handleConfirmRestore()}
              >
                {submitting ? '正在恢复…' : confirmingMaster ? '确认恢复并同步主档' : '确认恢复此版本'}
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="space-y-3 text-sm">
          <div className="flex items-center justify-between text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <History size={14} className="text-[#003e7e]" aria-hidden="true" />
              共 {bundle.versions.length} 个提交版本（按时间倒序，最上方为当前生效）
            </span>
          </div>

          <div className="max-h-[54vh] space-y-2 overflow-y-auto pr-1">
            {bundle.versions.map((ver, index) => {
              const isLatest = index === 0;
              const isAdmin = ver.submission_source === 'admin_override';
              const result = previewRestore(bundle.kind, ver, bundle.masterArea);
              const unchanged = latest != null && !result.error && diffSubmissionVersions(latest, result.row).length === 0;
              return (
                <div
                  key={String(ver.id)}
                  className={`rounded-lg border p-3 ${
                    isLatest ? 'border-emerald-200 bg-emerald-50/40' : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-slate-900">
                        V{bundle.versions.length - index}
                      </span>
                      <span className="tabular-nums text-slate-700">{snapshotLabel(ver.created_at)}</span>
                      <span className="font-medium text-slate-800">{operatorOf(ver)}</span>
                      <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${
                        isAdmin ? 'bg-blue-50 text-[#003e7e]' : 'bg-slate-100 text-slate-600'
                      }`}>
                        {isAdmin ? '管理员修改' : '本人填报'}
                      </span>
                      {isLatest ? (
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-xs font-semibold text-emerald-800">
                          当前生效
                        </span>
                      ) : null}
                    </div>
                    {!isLatest && isOpenPeriod ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={unchanged}
                        onClick={() => selectVersion(ver)}
                        className="gap-1"
                      >
                        <RotateCcw size={13} aria-hidden="true" />
                        {unchanged ? '与当前一致' : '恢复此版本'}
                      </Button>
                    ) : null}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums text-slate-600">
                    <span>报价：{ver.asking_rent ?? '—'}</span>
                    <span>物业费：{ver.management_fee ?? '—'}</span>
                    <span>表面：{ver.face_rent ?? '—'}</span>
                    <span>免租期：{ver.rent_free_period ?? '—'}</span>
                    <span className="font-semibold text-[#003e7e]">净有效：{ver.net_effective_rent ?? '—'}</span>
                    <span>空置面积：{ver.vacant_area ?? '—'}</span>
                    <span>空置率：{ver.vacancy_rate != null ? `${ver.vacancy_rate}%` : '—'}</span>
                    {ver.owner ? <span>业主：{ver.owner}</span> : null}
                    {ver.property_management ? <span>物业：{ver.property_management}</span> : null}
                    {ver.notes ? <span>备注：{ver.notes}</span> : null}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex justify-end border-t border-slate-200 pt-3">
            <Button size="sm" variant="secondary" onClick={close}>
              关闭
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
