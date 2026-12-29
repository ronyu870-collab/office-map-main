'use client';

import { formDraft } from '@/src/lib/drafts/registry';
import { LongTextArea } from '@/src/components/drafts/LongTextArea';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { draftOriginal, useFileFormDraft } from '@/src/hooks/useFileFormDraft';
import type { ProjectId } from '@/src/types/projectRoadmap';
import { useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type DragEvent } from 'react';
import ReactMarkdown from 'react-markdown';
import { Button, Dialog } from '@/src/components/ui';
import { useAdminEditProtection } from '@/src/components/admin/AdminEditProtection';
import {
  DEV_PLAN_EFFORT, DEV_PLAN_MODULES, DEV_PLAN_PRIORITY, DEV_PLAN_PROJECTS, DEV_PLAN_STATUS,
  EMPTY_PLAN, IMAGE_MAX_COUNT, imageInput, type DevPlan, type PlanFields,
} from '@/src/lib/admin/dev-plans/model';
import { createDevPlan, deleteDevPlan, deletePlanImage, orderPlanImages, updateDevPlan, uploadPlanImage } from '@/src/services/devPlanApi';
import { PlanSelect, fieldClass } from './PlanSelect';
import { PlanImageCard, type DraftImage } from './PlanImageCard';

function fields(plan?: DevPlan): PlanFields {
  if (!plan) return { ...EMPTY_PLAN };
  const { title, module, status, priority, effort, roadmap_project_id, prompt_body, notes, sort_order } = plan;
  return { title, module, status, priority, effort, roadmap_project_id, prompt_body, notes, sort_order };
}
// Avoid stringifying 100k characters on every input and status update.
const sameFields = (left: PlanFields, right: PlanFields) =>
  (Object.keys(left) as (keyof PlanFields)[]).every(key => left[key] === right[key]);
const asDraftImages = (plan?: DevPlan): DraftImage[] => (plan?.images ?? []).map(image => ({ id: image.id, caption: image.caption, saved: image }));
const imageChanged = (images: DraftImage[], plan?: DevPlan) =>
  images.length !== (plan?.images.length ?? 0) || images.some((image, index) => image.id !== plan?.images[index]?.id || image.caption !== plan.images[index].caption);

// Keep unsent captions and pending files. Rows removed on the server cannot
// participate in the next order operation, while concurrent additions must.
function reconcileImages(current: DraftImage[], plan: DevPlan) {
  const merged = current.flatMap((row): DraftImage[] => {
    const remote = plan.images.find(item => item.id === row.id);
    if (!remote) return row.saved ? [] : [row];
    return [{ id: row.id, caption: row.caption, saved: remote }];
  });
  for (const row of asDraftImages(plan)) {
    if (!merged.some(item => item.id === row.id)) merged.push(row);
  }
  return merged;
}

export function DevPlanEditor({ initialPlan, plans, defaultProject, onSaved, onRemove, onBack, onAction }: {
  initialPlan?: DevPlan; plans?: DevPlan[]; defaultProject?: ProjectId | null; onSaved: (plan: DevPlan, open: boolean) => void;
  onRemove: (plan: DevPlan) => void; onBack: () => void;
  onAction: (plan: DevPlan, action: 'copy' | 'export') => Promise<void>;
}) {
  const [saved, setSaved] = useState(initialPlan);
  const [draft, setDraft] = useState(() => initialPlan ? fields(initialPlan) : { ...EMPTY_PLAN, roadmap_project_id: defaultProject ?? null });
  const [images, setImages] = useState(() => asDraftImages(initialPlan));
  const [preview, setPreview] = useState<{ src: string; alt: string } | null>(null);
  const [markdown, setMarkdown] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [newId, setNewId] = useState(() => crypto.randomUUID());
  const [baseVersion, setBaseVersion] = useState<string | null>(initialPlan?.updated_at ?? null);
  const stale = baseVersion !== (saved?.updated_at ?? null);
  const picker = useRef<HTMLInputElement>(null);
  const title = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const { register } = useAdminEditProtection();
  const dirty = !sameFields(draft, saved ? fields(saved) : { ...EMPTY_PLAN, roadmap_project_id: defaultProject ?? null }) || imageChanged(images, saved);
  const protection = useFileFormDraft({
    form: formDraft('devPlan', initialPlan?.id ?? 'new', initialPlan ? 'edit' : defaultProject ?? 'all'),
    dirty, paused: busy,
    value: { ...draft, base: baseVersion, planId: saved?.id ?? newId,
      images: images.map(({ id, caption, saved }) => ({ id, caption, pending: !saved })) },
    onRecover: ({ images: rows, planId, base, ...fields }, sources) => {
      if (initialPlan && initialPlan.id !== planId) throw new Error('计划与草稿不匹配。');
      // A creation response may have been lost before all images were saved.
      const current = plans?.find(plan => plan.id === planId) ?? saved;
      if (base && !current) throw new Error('原计划不在列表中，请刷新后重试。');
      if (current) setSaved(current);
      const restored: DraftImage[] = rows.flatMap(({ id, caption, pending }): DraftImage[] => {
        const stored = current?.images.find(image => image.id === id);
        if (stored) return [{ id, caption, saved: stored }];
        return pending && sources.some(source => source.slot === id) ? [{ id, caption, pending: true }] : [];
      });
      for (const image of current?.images ?? []) {
        if (!restored.some(row => row.id === image.id)) restored.push({ id: image.id, saved: image, caption: image.caption });
      }
      setImages(restored); setNewId(planId); setDraft(fields);
      setBaseVersion(base);
      setMessage(''); setMarkdown(false);
    },
  });
  const { items: pendingImages, setItems: setPendingImages } = protection;
  useEffect(() => {
    const stored = new Set(images.filter(row => row.saved).map(row => row.id));
    if (pendingImages.some(item => stored.has(item.slot))) {
      setPendingImages(current => current.filter(item => !stored.has(item.slot)));
    }
  }, [images, pendingImages, setPendingImages]);
  const resolvedImages = images.map(row => row.saved || row.file ? row
    : { ...row, file: protection.items.find(file => file.slot === row.id)?.file });
  const owner = protection.cloud.identity?.owner_id;
  const blocked = busy || protection.busy || protection.offered || !!protection.progress.missing || stale;

  useEffect(() => {
    if (!initialPlan) title.current?.focus();
  }, [initialPlan]);
  if (!busy && saved && initialPlan && initialPlan.updated_at > saved.updated_at) {
    setSaved(initialPlan);
    if (dirty || stale) setImages(reconcileImages(images, initialPlan));
    else {
      setBaseVersion(initialPlan.updated_at);
      setDraft(fields(initialPlan));
      setImages(asDraftImages(initialPlan));
    }
  }
  useEffect(() => {
    if (!dirty && !busy) return;
    const unregister = register(Symbol('dev-plan-draft'), async () => {
      if (lock.current) return false;
      if (protection.cloud.identity) {
        try { await protection.waitLocal(); return true; } catch { setError('本机未能保存，请先导出草稿。'); return false; }
      }
      return window.confirm('还有未保存的修改，确定离开？');
    });
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => { unregister(); window.removeEventListener('beforeunload', warn); };
  }, [dirty, busy, register, protection]);

  function setField<K extends keyof PlanFields>(key: K, value: PlanFields[K]) {
    setDraft(previous => ({ ...previous, [key]: value }));
    setMessage('');
  }

  function acceptServer(plan: DevPlan, open = false) {
    setSaved(plan);
    setBaseVersion(plan.updated_at);
    onSaved(plan, open);
  }

  function checkReceipt(plan: DevPlan, expected: PlanFields, expectedImages: DraftImage[]) {
    // The GET follows the database transaction. Another editor can have saved
    // between those two steps. Never adopt that editor's version as our base.
    if (sameFields(expected, fields(plan)) && !imageChanged(expectedImages, plan)) return;
    setSaved(plan);
    setImages(current => reconcileImages(current, plan));
    onSaved(plan, false);
    throw new Error('回读时发现其他修改，已保留本次编辑。');
  }

  async function work(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try { await action(); } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作未完成，请重试');
    } finally { lock.current = false; setBusy(false); }
  }

  async function uploadPending(plan: DevPlan, rows: DraftImage[]) {
    let result = plan;
    const nextRows = [...rows];
    for (const [index, row] of rows.entries()) {
      if (row.saved || !row.file) continue;
      const { plan: updated, imageId } = await uploadPlanImage(result.id, row.file, row.id, owner, result.updated_at);
      const uploaded = updated.images.find(item => item.id === imageId);
      if (!uploaded) throw new Error('截图尚未回读，请重试');
      checkReceipt(updated, fields(result), [...asDraftImages(result), { id: imageId, caption: '' }]);
      nextRows[index] = { id: uploaded.id, caption: row.caption, saved: uploaded };
      result = updated;
      acceptServer(updated);
      setImages([...nextRows]);
      protection.setItems(current => current.filter(item => item.slot !== row.id));
    }
    return { plan: result, rows: nextRows };
  }

  function addFiles(files: File[]) {
    if (lock.current || files.length === 0) return;
    if (files.length + images.length > IMAGE_MAX_COUNT) { setError('单条计划最多保留 12 张截图'); return; }
    if (files.some(file => !imageInput.safeParse({ file_name: file.name, mime_type: file.type, size_bytes: file.size }).success)) {
      setError('请选择不超过 10 MB 的 PNG、JPG、WebP 或 GIF 图片');
      return;
    }
    let entries;
    try { entries = files.map(file => draftOriginal(file)); }
    catch { setError('请检查截图文件名。'); return; }
    protection.setItems(current => [...current, ...entries]);
    const updated = [...images, ...entries.map(({ slot, file }) => ({ id: slot, file, caption: '' }))];
    setError('');
    setImages(updated);
    // Unsaved originals stay private until the plan and its captions can be
    // submitted together. A retry must not re-upload earlier successful rows.
    if (saved && !protection.cloud.identity) void work(async () => { await uploadPending(saved, updated); setMessage('参考截图已上传'); });
  }

  function onPaste(event: ClipboardEvent<HTMLElement>) {
    const files = Array.from(event.clipboardData.files);
    const pasted = files.length ? files : Array.from(event.clipboardData.items ?? [])
      .filter(item => item.kind === 'file').map(item => item.getAsFile()).filter(file => file !== null);
    if (!pasted.length) return;
    event.preventDefault();
    addFiles(pasted);
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    addFiles(Array.from(event.dataTransfer.files));
  }

  function move(index: number, amount: number) {
    setImages(previous => {
      const reordered = [...previous];
      [reordered[index], reordered[index + amount]] = [reordered[index + amount], reordered[index]];
      return reordered;
    });
  }

  function remove(row: DraftImage) {
    if (!row.saved || !saved) {
      protection.setItems(current => current.filter(item => item.slot !== row.id));
      setImages(current => current.filter(item => item.id !== row.id));
      return;
    }
    if (stale || !window.confirm('删除这张参考截图？')) return;
    void work(async () => {
      const updated = await deletePlanImage(saved.id, row.id, owner, saved.updated_at);
      checkReceipt(updated, fields(saved), asDraftImages(saved).filter(item => item.id !== row.id));
      acceptServer(updated);
      setImages(current => current.filter(item => item.id !== row.id));
    });
  }

  function save() {
    if (blocked) return;
    if (!draft.title.trim()) { setError('请填写计划标题'); title.current?.focus(); return; }
    void work(async () => {
      const revision = await protection.prepare();
      const submitted = { ...draft, title: draft.title.trim() };
      const current = saved ?? await createDevPlan(newId, submitted, owner);
      if (!saved && !sameFields(submitted, fields(current))) {
        setSaved(current);
        throw new Error('计划已存在，请先核对当前版本。');
      }
      acceptServer(current);
      const plan = sameFields(submitted, fields(current))
        ? current : await updateDevPlan(current, submitted, owner);
      checkReceipt(plan, submitted, asDraftImages(current));
      acceptServer(plan);
      const uploaded = await uploadPending(plan, resolvedImages);
      const completed = imageChanged(uploaded.rows, uploaded.plan)
        ? await orderPlanImages(uploaded.plan, uploaded.rows.map(({ id, caption }) => ({ id, caption })), owner)
        : uploaded.plan;
      checkReceipt(completed, submitted, uploaded.rows);
      await protection.complete(revision);
      setDraft(fields(completed));
      setImages(asDraftImages(completed));
      acceptServer(completed, !initialPlan);
      setMessage('已保存');
    });
  }

  function handlePicker(event: ChangeEvent<HTMLInputElement>) {
    addFiles(Array.from(event.target.files ?? []));
    event.target.value = '';
  }

  return (
    <section aria-label="计划详情" className="min-h-0 min-w-0 overflow-y-auto border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] lg:border-l" onPaste={onPaste}
      onKeyDown={event => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') { event.preventDefault(); save(); } }}>
      <div className="mr-auto w-full max-w-6xl space-y-5 px-4 py-4 sm:px-6 sm:py-5">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Button variant="ghost" className="min-h-11 lg:hidden" onClick={onBack}>返回列表</Button>
            <h3 className="text-base font-semibold">{saved?.plan_code ?? '新建计划'}</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {saved && <Button variant="secondary" className="min-h-11" disabled={busy || dirty} onClick={() => void work(() => onAction(saved, 'export'))}>导出 Markdown 包</Button>}
            <Button className="min-h-11" disabled={blocked} onClick={save}>{busy ? '处理中…' : '保存计划'}</Button>
          </div>
        </header>
        <FormDraftPanel draft={protection} />
        {stale && <p role="alert">计划已有更新，请先核对当前版本。
          {saved && <details><summary>当前版本 · {saved.title}</summary>
            <pre className="whitespace-pre-wrap">{saved.prompt_body}</pre><p>{saved.notes}</p>
            {saved.images.map(image => <p key={image.id}>{image.file_name} · {image.caption || '无图注'}</p>)}
          </details>}
          <Button variant="ghost" onClick={() => setBaseVersion(saved?.updated_at ?? null)}>已核对最新版本</Button></p>}
        {error && <p role="alert" className="text-sm text-[var(--cd-color-danger)]">{error}</p>}
        {message && <p role="status" className="text-sm">{message}</p>}

        <div className="space-y-3">
          <label className="block text-sm font-medium">计划标题<input ref={title} className={fieldClass + ' mt-1'} maxLength={180} value={draft.title} onChange={event => setField('title', event.target.value)} placeholder="这次要做什么？" disabled={busy} /></label>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <PlanSelect aria-label="计划模块" items={DEV_PLAN_MODULES} value={draft.module} onChange={event => setField('module', event.target.value as PlanFields['module'])} disabled={busy} />
            <PlanSelect aria-label="计划状态" items={DEV_PLAN_STATUS} value={draft.status} onChange={event => setField('status', event.target.value as PlanFields['status'])} disabled={busy} />
            <PlanSelect aria-label="计划优先级" items={DEV_PLAN_PRIORITY} value={draft.priority} onChange={event => setField('priority', event.target.value as PlanFields['priority'])} disabled={busy} />
            <PlanSelect aria-label="计划工作量" items={DEV_PLAN_EFFORT} value={draft.effort} onChange={event => setField('effort', event.target.value as PlanFields['effort'])} disabled={busy} />
          </div>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <label htmlFor="dev-plan-prompt" className="text-sm font-semibold">开发指令</label>
            <div className="flex flex-wrap gap-1">
              {saved && <Button variant="ghost" className="min-h-11" disabled={busy || dirty} onClick={() => void work(() => onAction(saved, 'copy'))}>复制指令</Button>}
              <Button variant="ghost" className="min-h-11" onClick={() => setMarkdown(!markdown)}>{markdown ? '返回编辑' : '预览 Markdown'}</Button>
            </div>
          </div>
          {markdown ? <div className="min-h-52 max-h-[60vh] sm:min-h-64 overflow-auto break-words rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] p-4 text-sm leading-7 [&_a]:underline [&_h1]:font-semibold [&_h2]:font-semibold [&_ol]:list-decimal [&_ol]:pl-5 [&_pre]:overflow-auto [&_ul]:list-disc [&_ul]:pl-5">
            <ReactMarkdown skipHtml components={{ img: () => null }}>{draft.prompt_body || '还没有开发指令'}</ReactMarkdown>
          </div> : <LongTextArea id="dev-plan-prompt" className={fieldClass + ' min-h-52 resize-y leading-7 sm:min-h-64'} maxLength={100000} value={draft.prompt_body} onValue={text => setField('prompt_body', text)} placeholder="写下可以直接交给 Agent 的开发指令" disabled={busy} />}
        </div>

        <div onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }} onDrop={onDrop}>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-semibold">参考截图{images.length > 0 && ' · ' + images.length + ' 张'}</h4>
            <Button variant="secondary" className="min-h-11" disabled={busy} onClick={() => picker.current?.click()}>添加截图</Button>
            <input ref={picker} type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" aria-label="选择参考截图" onChange={handlePicker} />
          </div>
          {images.length ? <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {resolvedImages.map((image, index) => <PlanImageCard key={image.id} image={image} planId={saved?.id ?? ''} index={index} size={images.length} disabled={busy || (stale && !!image.saved)}
              onCaption={caption => setImages(list => list.map(item => item.id === image.id ? { ...item, caption } : item))}
              onMove={amount => move(index, amount)} onRemove={() => remove(image)} onPreview={(src, alt) => setPreview({ src, alt })} />)}
          </ul> : <div className="rounded-[var(--cd-radius-md)] border border-dashed border-[var(--cd-color-border)] px-4 py-5 text-sm text-[var(--cd-color-text-secondary)]">可直接粘贴或拖入截图</div>}
        </div>

        <label className="block text-sm font-medium">备注与执行记录<textarea className={fieldClass + ' mt-1 min-h-24 resize-y'} maxLength={30000} value={draft.notes} onChange={event => setField('notes', event.target.value)} disabled={busy} /></label>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--cd-color-border)] pt-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="w-44"><PlanSelect aria-label="关联路线图项目" all="不关联项目" items={DEV_PLAN_PROJECTS} value={draft.roadmap_project_id ?? ''} onChange={event => setField('roadmap_project_id', (event.target.value || null) as PlanFields['roadmap_project_id'])} disabled={busy} /></div>
            <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={draft.sort_order === 1} onChange={event => setField('sort_order', Number(event.target.checked))} disabled={busy} />置顶计划</label>
          </div>
          {saved && <Button variant="ghost" className="min-h-11 text-[var(--cd-color-danger)]" disabled={busy || stale} onClick={() => {
            if (window.confirm('删除这条计划和全部截图？')) void work(async () => { await deleteDevPlan(saved.id, owner, saved.updated_at); onRemove(saved); });
          }}>删除计划</Button>}
        </div>
      </div>
      <Dialog size="xl" open={preview !== null} onOpenChange={open => { if (!open) setPreview(null); }} title={preview?.alt ?? '参考截图'}>
        {preview && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview.src} alt={preview.alt} className="max-h-[72dvh] w-full object-contain" />
        )}
      </Dialog>
    </section>
  );
}
