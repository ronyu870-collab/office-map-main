'use client';

import { useDraftEntry, useDraftTarget } from '@/src/hooks/useDraftTarget'
import { useFormDraft } from '@/src/hooks/useFormDraft'
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel'
import { formDraft } from '@/src/lib/drafts/registry'
import * as React from 'react';
import { logAction } from '@/src/utils/audit';
import { getActiveNoticeContent, getActiveNoticeSummaries, MAX_ACTIVE_NOTICES, toNoticeSummary } from '@/src/services/apiClient';
import { publishNotice, deactivateNotice } from '@/src/services/adminApi';
import type { NoticeSummary } from '@/src/services/apiClient';
import { MaskedText } from '@/src/components/demo';
import { Button, Dialog } from '@/src/components/ui';
import { businessError } from '@/src/components/ui/businessError';
import { formatBeijingTime } from '@/src/lib/time/beijingTime';
import { supabase } from '@/src/services/supabaseClient';
import { useAdminEditProtection } from '@/src/components/admin/AdminEditProtection';
import { readNoticeDrafts, writeNoticeDrafts } from '@/src/components/admin/noticeDraftStorage';

type NoticeDetail = { id: string; state: 'loading' | 'error' } | { id: string; state: 'ready'; content: string };

interface Props {
  adminEmail: string;
  draftStorageKey?: string | null;
}

const noticeSlots = (texts: string[] = []) => Array.from({ length: MAX_ACTIVE_NOTICES }, (_, id) => ({ id, text: texts[id] ?? '' }));

type EditingNotice = { notice: NoticeSummary; content?: string; dirty?: boolean };
const abandonEdit = '公告正文已修改，放弃后首页仍显示原内容。确定放弃吗？';

function EditNoticeDialog({ editing, adminEmail, onClose, onSaved, onConflict, lockRef, waitEditor, onDirtyChange }: {
  lockRef: React.RefObject<boolean>;
  waitEditor: React.RefObject<(() => Promise<void>) | null>;
  onDirtyChange: (dirty: boolean) => void;
  editing: EditingNotice;
  adminEmail: string;
  onClose: () => void;
  onSaved: (notice: NoticeSummary) => void;
  onConflict: () => void;
}) {
  const { notice, content, dirty = false } = editing;
  const [original, setOriginal] = React.useState(content);
  const [text, setText] = React.useState(content ?? '');
  const [readError, setReadError] = React.useState(false);
  const [retry, setRetry] = React.useState(0);
  const [error, setError] = React.useState('');
  const [conflict, setConflict] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const { confirmDiscard } = useAdminEditProtection();
  const field = React.useRef<HTMLTextAreaElement>(null);
  const errorId = React.useId();
  const value = { text, originalUpdatedAt: notice.updated_at };
  const draft = useFormDraft({
    form: formDraft('noticeEdit', notice.id), enabled: original !== undefined,
    value, dirty, paused: conflict,
    onRecover: recovered => {
      if (typeof recovered.text !== 'string' || original === undefined) throw Error('请核对公告草稿。');
      setText(recovered.text);
      onDirtyChange(recovered.text.trim() !== original.trim());
      if (recovered.originalUpdatedAt !== notice.updated_at) {
        setConflict(true);
        setError('公告已被修改。请复制草稿，关闭后核对最新公告。');
      }
    },
  });
  const { waitLocal } = draft;
  React.useImperativeHandle(waitEditor, () => waitLocal, [waitLocal]);

  React.useEffect(() => {
    // The list contains a preview. Never edit or publish a truncated body.
    if (original !== undefined) {
      field.current?.focus();
      return;
    }
    const request = new AbortController();
    void getActiveNoticeContent(notice.id, request.signal).then(full => {
      if (request.signal.aborted) return;
      setOriginal(full);
      setText(full);
    }).catch(() => { if (!request.signal.aborted) setReadError(true); });
    return () => request.abort();
  }, [notice.id, original, retry]);

  const close = async () => {
    if (lockRef.current || (dirty && !await confirmDiscard(abandonEdit))) return;
    try { if (dirty) await waitLocal(); }
    catch { setError('草稿尚未保存，请先复制正文再关闭。'); return; }
    onClose();
  };

  async function save() {
    const next = text.trim();
    if (!dirty || !next || lockRef.current || conflict || draft.busy || draft.offered) return;
    lockRef.current = true;
    setSaving(true);
    setError('');
    try {
      const revision = draft.cloud.identity ? await draft.prepare(value) : null;
      // Match the version the editor actually opened, including active status.
      // Updating the same row keeps its id and works at the three-notice limit.
      const { data, error } = await supabase.from('notices')
        .update({ content: next, updated_by: adminEmail, updated_at: new Date().toISOString() })
        .eq('id', notice.id).eq('is_active', true).eq('updated_at', notice.updated_at)
        .select('id,content,updated_at,updated_by').maybeSingle();
      if (error) throw error;
      if (!data || data.id !== notice.id || data.content !== next ||
        !Number.isFinite(Date.parse(data.updated_at)) || Date.parse(data.updated_at) === Date.parse(notice.updated_at)) {
        setConflict(true);
        setError('公告已被修改或下架。请先复制当前正文，再关闭窗口核对最新内容。');
        onConflict();
        return;
      }
      await draft.complete(revision);
      logAction(adminEmail, 'UPDATE_NOTICE', { notice_id: notice.id });
      onSaved(toNoticeSummary(data));
    } catch (cause) {
      setError(businessError(cause, '公告暂时无法保存，已保留修改，请重试。'));
    } finally {
      lockRef.current = false;
      setSaving(false);
    }
  }

  return <Dialog open title="编辑已发布公告" size="md" dismissible={!saving}
    onOpenChange={open => { if (!open) void close(); }} footer={<>
      <Button variant="secondary" onClick={() => void close()} disabled={saving}>取消</Button>
      <Button onClick={() => void save()} disabled={!dirty || !text.trim() || conflict || draft.offered || draft.busy} loading={saving} loadingLabel="保存中…">保存并更新首页</Button>
    </>}>
    {original === undefined ? readError
      ? <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-rose-800">正文暂时无法读取
        <Button variant="secondary" onClick={() => { setReadError(false); setRetry(count => count + 1); }}>重试读取正文</Button>
      </div>
      : <p role="status" className="text-sm">正在读取正文…</p> : <>
      <FormDraftPanel draft={draft} />
      <label className="grid gap-2 text-sm text-[var(--cd-color-text-primary)]">公告正文
        <textarea ref={field} value={text} rows={6} onChange={event => {
          const next = event.target.value;
          const modified = next.trim() !== original.trim();
          if (modified !== dirty) onDirtyChange(modified);
          setText(next);
          if (!conflict) setError('');
        }}
          disabled={saving} aria-invalid={!text.trim() || !!error} aria-describedby={error || !text.trim() ? errorId : undefined}
          className="w-full resize-y rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border-strong)] bg-[var(--cd-color-surface)] px-3 py-2 text-base sm:text-sm" />
      </label>
      {(error || !text.trim()) && <p id={errorId} role="alert" className="mt-2 text-sm text-rose-800">{error || '公告正文不能为空。'}</p>}
    </>}
  </Dialog>;
}

export function NoticeManager({ adminEmail, draftStorageKey = null }: Props) {
  const [notices, setNotices] = React.useState<NoticeSummary[] | null>(null);
  const [drafts, setDrafts] = React.useState(() => noticeSlots(readNoticeDrafts(draftStorageKey, MAX_ACTIVE_NOTICES)));
  const latestDrafts = React.useRef(drafts);
  const nextDraftId = React.useRef(MAX_ACTIVE_NOTICES);
  const [loading, setLoading] = React.useState(true);
  const [listError, setListError] = React.useState(false);
  const [detail, setDetail] = React.useState<NoticeDetail | null>(null);
  const mutationInFlight = React.useRef(false);
  const listRequest = React.useRef<AbortController | null>(null);
  const detailRequest = React.useRef<{ id: string; controller: AbortController } | null>(null);
  const mounted = React.useRef(false);
  const toastTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [deleting, setDeleting] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<NoticeSummary | null>(null);
  const [deleteError, setDeleteError] = React.useState('');
  const [editing, setEditing] = React.useState<EditingNotice | null>(null);
  const [saving, setSaving] = React.useState<number | null>(null);
  const [toast, setToast] = React.useState<{ msg: string; ok: boolean; draftId?: number } | null>(null);
  const { register, confirmDiscard } = useAdminEditProtection();
  const draftGuard = React.useRef(Symbol('notice-drafts'));
  const emptySlots = notices ? Math.max(0, MAX_ACTIVE_NOTICES - notices.length) : 0;
  const dirty = drafts.slice(0, emptySlots).some(draft => draft.text.trim());
  const hiddenDrafts = drafts.slice(emptySlots).filter(draft => draft.text.trim()).length;

  const updateDrafts = React.useCallback((next: typeof drafts) => {
    latestDrafts.current = next;
    setDrafts(next);
    writeNoticeDrafts(draftStorageKey, next.map(draft => draft.text));
  }, [draftStorageKey]);

  const target = useDraftTarget();
  const [composing, setComposing] = React.useState(dirty);
  const waitEditor = React.useRef<(() => Promise<void>) | null>(null);
  const value = { slots: drafts.map(draft => draft.text) };
  const cloud = useFormDraft({
    form: formDraft('notice'), enabled: composing || dirty || target?.form === 'notice', value, dirty, matchLoaded: true,
    onRecover: ({ slots }) => {
      if (!Array.isArray(slots) || slots.length > MAX_ACTIVE_NOTICES || slots.some(text => typeof text !== 'string')) throw Error('请核对公告草稿。');
      updateDrafts(noticeSlots(slots));
    },
  });
  const { waitLocal, cloud: { identity } } = cloud;
  React.useEffect(() => {
    // A visible draft and an open editor leave together. Do not discard either
    // of them while a separate confirmation could still prevent navigation.
    if (!dirty && !editing?.dirty) return;
    const unregister = register(draftGuard.current, async () => {
      if (mutationInFlight.current) return false;
      const hasDrafts = latestDrafts.current.slice(0, emptySlots).some(draft => draft.text.trim());
      if (!hasDrafts && !editing?.dirty) return true;
      const message = !hasDrafts ? abandonEdit : editing?.dirty
        ? '离开会同时放弃公告正文修改和未发布的公告草稿。确定离开吗？'
        : '还有未发布的公告草稿。确定放弃当前草稿并离开吗？';
      if (!await confirmDiscard(message)) return false;
      try {
        await Promise.all([hasDrafts && waitLocal(), editing?.dirty && waitEditor.current?.()]);
      } catch { return false; }
      // Preserve recoverable cloud drafts. Discard only the visible legacy slots.
      if (hasDrafts && !identity) updateDrafts(latestDrafts.current.map((draft, index) => index < emptySlots ? { ...draft, text: '' } : draft));
      if (editing?.dirty) setEditing(null);
      return true;
    });
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!editing?.dirty && !latestDrafts.current.slice(0, emptySlots).some(draft => draft.text.trim())) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => { unregister(); window.removeEventListener('beforeunload', warnBeforeUnload); };
  }, [dirty, editing?.dirty, register, confirmDiscard, updateDrafts, emptySlots, waitLocal, identity]);

  const showToast = (msg: string, ok = true, draftId?: number) => {
    if (!mounted.current) return;
    clearTimeout(toastTimer.current);
    setToast({ msg, ok, draftId });
    if (ok) toastTimer.current = setTimeout(() => setToast(null), 4000);
  };

  const fetchNotices = React.useCallback(async () => {
    if (!mounted.current) return;
    listRequest.current?.abort();
    const request = new AbortController();
    listRequest.current = request;
    setLoading(true);
    setListError(false);
    try {
      const rows = await getActiveNoticeSummaries(request.signal);
      if (!request.signal.aborted) {
        setNotices(rows);
        const pendingDetail = detailRequest.current;
        if (pendingDetail && !rows.some(row => row.id === pendingDetail.id)) pendingDetail.controller.abort();
        setDetail(current => current && rows.some(row => row.id === current.id) ? current : null);
      }
    } catch {
      if (!request.signal.aborted) setListError(true);
    } finally {
      if (listRequest.current === request) {
        listRequest.current = null;
        if (!request.signal.aborted) setLoading(false);
      }
    }
  }, []);

  React.useEffect(() => {
    mounted.current = true;
    let active = true;
    queueMicrotask(() => { if (active) void fetchNotices(); });
    return () => {
      active = false;
      mounted.current = false;
      listRequest.current?.abort();
      detailRequest.current?.controller.abort();
      clearTimeout(toastTimer.current);
    };
  }, [fetchNotices]);

  const closeDetail = () => {
    detailRequest.current?.controller.abort();
    setDetail(null);
  };

  const openDetail = async (id: string) => {
    detailRequest.current?.controller.abort();
    const controller = new AbortController();
    const request = { id, controller };
    detailRequest.current = request;
    setDetail({ id, state: 'loading' });
    try {
      const content = await getActiveNoticeContent(id, controller.signal);
      if (!controller.signal.aborted) setDetail({ id, state: 'ready', content });
    } catch {
      if (!controller.signal.aborted) setDetail({ id, state: 'error' });
    } finally {
      if (detailRequest.current === request) detailRequest.current = null;
    }
  };

  const handlePublish = async (draftId: number) => {
    if (mutationInFlight.current || loading || listError || !notices || cloud.busy || cloud.offered) return;
    const content = drafts.find(draft => draft.id === draftId)?.text.trim();
    if (!content) { showToast('公告内容不能为空', false, draftId); return; }
    if (notices.length >= MAX_ACTIVE_NOTICES) {
      showToast('已有 3 条公告生效，请先删除一条再发布。', false);
      return;
    }
    mutationInFlight.current = true;
    setSaving(draftId);
    try {
      const revision = cloud.cloud.identity ? await cloud.prepare(value) : null;
      const published = await publishNotice(content, adminEmail);
      logAction(adminEmail, 'UPDATE_NOTICE', { notice_id: published.id });
      if (!mounted.current) return;
      // Compact the remaining drafts before the number of visible slots shrinks.
      const blankDraft = { id: nextDraftId.current++, text: '' };
      const remaining = () => [...latestDrafts.current.filter(draft =>
        draft.id !== draftId || draft.text.trim() !== content), blankDraft].slice(0, MAX_ACTIVE_NOTICES);
      if (!remaining().some(item => item.text)) await cloud.complete(revision);
      if (!mounted.current) return;
      updateDrafts(remaining());
      setNotices(current => [...(current ?? []).filter(notice => notice.id !== published.id), toNoticeSummary(published)].slice(0, MAX_ACTIVE_NOTICES));
      showToast('公告已发布');
      await fetchNotices();
    } catch (error) {
      const failure = error instanceof Error ? error.message.replace(/^发布公告失败[：:]/, '') : error;
      showToast(businessError(failure, '发布失败，草稿已保留，请重试。'), false, draftId);
    } finally {
      mutationInFlight.current = false;
      if (mounted.current) setSaving(null);
    }
  };

  const handleDelete = async (notice: NoticeSummary) => {
    if (mutationInFlight.current || loading || listError) return;
    setDeleteError('');
    mutationInFlight.current = true;
    setDeleting(true);
    try {
      await deactivateNotice(notice.id);
      logAction(adminEmail, 'DELETE_NOTICE', { notice_id: notice.id });
      if (!mounted.current) return;
      if (detailRequest.current?.id === notice.id) detailRequest.current.controller.abort();
      setDetail(current => current?.id === notice.id ? null : current);
      setNotices(current => current?.filter(row => row.id !== notice.id) ?? null);
      setDeleteTarget(null);
      showToast('公告已删除');
      await fetchNotices();
    } catch (error) {
      const failure = error instanceof Error ? error.message.replace(/^删除公告失败[：:]/, '') : error;
      setDeleteError(businessError(failure, '删除失败，请重试。'));
    } finally {
      mutationInFlight.current = false;
      if (mounted.current) setDeleting(false);
    }
  };

  const setDraft = (id: number, text: string) => {
    setComposing(true);
    updateDrafts(latestDrafts.current.map(draft => draft.id === id ? { id, text } : draft));
  };

  const actionsDisabled = saving !== null || deleting || loading || listError || !!editing || !!deleteTarget;
  const openEditor = (notice: NoticeSummary) => {
    if (actionsDisabled || mutationInFlight.current) return;
    const content = notice.hasMore ? undefined : notice.contentPreview;
    closeDetail();
    setEditing({ notice, content });
  };
  useDraftEntry('noticeEdit', request => {
    if (actionsDisabled || mutationInFlight.current) return false;
    const notice = notices?.find(row => row.id === request.parts[0]);
    if (!notice) return false;
    openEditor(notice);
    return true;
  });
  const noticeSaved = (updated: NoticeSummary) => {
    if (!mounted.current) return;
    setNotices(rows => rows?.map(row => row.id === updated.id ? updated : row) ?? null);
    setEditing(null);
    showToast('公告已更新');
    void fetchNotices();
  };

  return (
    <div className="relative w-full space-y-4">
      {editing && <EditNoticeDialog editing={editing} adminEmail={adminEmail} onClose={() => setEditing(null)}
        lockRef={mutationInFlight} waitEditor={waitEditor} onDirtyChange={changed => setEditing({ ...editing, dirty: changed })}
        onSaved={noticeSaved} onConflict={() => void fetchNotices()} />}
      {deleteTarget && <Dialog open title="删除公告" size="sm" dismissible={!deleting}
        onOpenChange={open => { if (!open && !deleting) setDeleteTarget(null); }}
        footer={<>
          <Button variant="secondary" disabled={deleting} onClick={() => setDeleteTarget(null)}>取消</Button>
          <Button variant="danger" loading={deleting} loadingLabel="删除中…" onClick={() => void handleDelete(deleteTarget)}>确认删除</Button>
        </>}>
        <p className="text-sm">删除后，所有用户的首页将不再显示这条公告。</p>
        <p className="mt-3 whitespace-pre-wrap text-sm text-[var(--cd-color-text-secondary)] [overflow-wrap:anywhere]">
          {deleteTarget.contentPreview}{deleteTarget.hasMore ? '…' : ''}
        </p>
        {deleteError && <p role="alert" className="mt-2 text-sm text-rose-800">{deleteError}</p>}
      </Dialog>}
      {toast && toast.draftId == null && (
        <div role={toast.ok ? 'status' : 'alert'}
          className={`flex flex-wrap items-center justify-between gap-2 rounded-[var(--cd-radius-md)] px-3 py-2 text-sm ${toast.ok ? 'bg-[var(--cd-color-success-soft)] text-[var(--cd-color-text-primary)]' : 'bg-rose-50 text-rose-800'}`}>
          <span>{toast.msg}</span>
          {!toast.ok && <Button size="sm" variant="ghost" onClick={() => setToast(null)}>关闭提示</Button>}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-[var(--cd-color-text-secondary)]">公告发布后，所有用户都能在首页查看。</p>
        {notices && <span className={`shrink-0 rounded-full border px-2.5 py-1 text-xs font-medium ${
          notices.length > 0
            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
            : 'border-zinc-200 bg-zinc-100 text-zinc-500'
        }`}>
          {notices.length} / {MAX_ACTIVE_NOTICES} 条生效中
        </span>}
      </div>

      {listError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          <span>{notices ? '公告列表刷新失败，请重试后再操作' : '公告列表读取失败'}</span>
          <Button variant="ghost" size="sm" onClick={() => void fetchNotices()}>重试加载列表</Button>
        </div>
      )}
      {loading && !notices ? (
        <div className="space-y-3">
          {[0, 1, 2].map(i => <div key={i} className="h-20 animate-pulse rounded-lg bg-zinc-100" />)}
        </div>
      ) : (
        <>
          {notices && hiddenDrafts > 0 && <p role="status" className="text-sm text-[var(--cd-color-text-secondary)]">
            还有 {hiddenDrafts} 条草稿，腾出公告位置后可继续编辑。
          </p>}
          {notices?.map((notice, i) => {
            const opened = detail?.id === notice.id ? detail : null;
            return (
              <div key={notice.id} className="rounded-[var(--cd-radius-lg)] border border-[color:rgb(0_62_126_/_0.15)] bg-[var(--cd-color-brand-soft)] p-4">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--cd-color-brand)]">
                    公告 {i + 1} · 生效中
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="secondary" size="sm" onClick={() => openEditor(notice)} disabled={actionsDisabled}>编辑公告</Button>
                    <Button variant="ghost" size="sm" className="text-[var(--cd-color-danger)]"
                      onClick={() => { setDeleteError(''); setDeleteTarget(notice); }} disabled={actionsDisabled}>删除此条</Button>
                  </div>
                </div>
                <div id={`notice-content-${notice.id}`}>
                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-zinc-800 [overflow-wrap:anywhere]">
                    {opened?.state === 'ready' ? opened.content : notice.contentPreview + (notice.hasMore ? '…' : '')}
                  </p>
                  {opened?.state === 'loading' && <p role="status" className="mt-2 text-xs text-zinc-500">正在读取正文…</p>}
                  {opened?.state === 'error' && (
                    <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-xs text-red-800">
                      正文暂时无法读取
                      <Button variant="ghost" size="sm" onClick={() => void openDetail(notice.id)}>重试读取正文</Button>
                    </div>
                  )}
                </div>
                {notice.hasMore && (
                  <Button variant="ghost" size="sm" className="mt-1 min-h-11 sm:min-h-8 pointer-coarse:min-h-11" aria-expanded={!!opened} aria-controls={`notice-content-${notice.id}`}
                    aria-label={opened ? `收起公告 ${i + 1} 正文` : `查看公告 ${i + 1} 全文`}
                    onClick={() => opened ? closeDetail() : void openDetail(notice.id)}>
                    {opened ? '收起正文' : '查看全文'}
                  </Button>
                )}
                <p className="mt-2 text-xs text-zinc-600 [overflow-wrap:anywhere]">
                  由 <MaskedText>{notice.updated_by}</MaskedText> 更新于 <time dateTime={notice.updated_at}>{formatBeijingTime(notice.updated_at)}</time>（北京时间）
                </p>
              </div>
            );
          })}

          <FormDraftPanel draft={cloud} />
          {/* ── 空槽（可新增） ── */}
          {drafts.slice(0, emptySlots).map((draft, index) => {
            return (
              <div key={draft.id} className="rounded-lg border border-dashed border-zinc-300 bg-white p-4">
                <p className="mb-2 text-xs font-semibold text-zinc-500">
                  新公告草稿
                </p>
                <textarea
                  aria-label={`公告草稿 ${index + 1}`}
                  onFocus={() => setComposing(true)}
                  value={draft.text}
                  disabled={saving === draft.id}
                  onChange={e => setDraft(draft.id, e.target.value)}
                  rows={3}
                  placeholder="输入公告内容"
                  className="w-full resize-y rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-3 py-2 text-base sm:text-sm text-[var(--cd-color-text-primary)] outline-none transition-colors focus:border-[var(--cd-color-brand)] focus:ring-2 focus:ring-[var(--cd-color-focus)]"
                />
                <div className="mt-2 flex items-center gap-2">
                  <Button
                    size="sm"
                    className="min-h-11 sm:min-h-8 pointer-coarse:min-h-11"
                    onClick={() => handlePublish(draft.id)}
                    disabled={actionsDisabled || cloud.busy || cloud.offered || !draft.text.trim()}
                  >
                    {saving === draft.id ? '发布中...' : '发布公告'}
                  </Button>
                  <span className="ml-auto text-xs text-zinc-600">{Array.from(draft.text).length} 字</span>
                </div>
                {toast?.draftId === draft.id && <div role="alert" className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm text-rose-800">
                  <span>{toast.msg}</span>
                  <Button size="sm" variant="ghost" onClick={() => setToast(null)}>关闭提示</Button>
                </div>}
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}
