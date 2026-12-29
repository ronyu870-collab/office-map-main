'use client';

import { useState, useEffect, useCallback, useImperativeHandle, useRef, type Ref } from 'react';
import { Save, Eye, Edit3, History, Loader2 } from 'lucide-react';
import { useFileFormDraft, draftOriginal, type DraftOriginal } from '@/src/hooks/useFileFormDraft'
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel'
import { formDraft } from '@/src/lib/drafts/registry'
import { validDraftFileName } from '@/src/lib/drafts/security';
import { getMemo, updateMemoContent, saveMemoWithVersion, uploadMemoImage } from '@/src/services/memoApi';
import { useAutoSave } from '@/src/hooks/useAutoSave';
import { MarkdownEditor } from './MarkdownEditor';
import { MarkdownPreview } from './MarkdownPreview';
import { TagInput } from './TagInput';
import { VersionHistory } from './VersionHistory';
import { ImageUploadButton } from './ImageUploadButton';
import { showToast } from './Toast';
import type { Memo, MemoVersion } from '@/src/types/memo';
import { Button, EmptyState, ErrorState, LoadingState } from '@/src/components/ui';

type EditorMode = 'edit' | 'preview' | 'history';

export interface MemoEditorHandle {
  saveBeforeLeave: () => Promise<boolean>;
}

interface MemoEditorProps {
  ref?: Ref<MemoEditorHandle>;
  memoId: string;
  userEmail: string;
  allTags: string[];
  onSaved: () => void;
  onDeleted: () => void;
}

export function MemoEditor({ ref, memoId, userEmail, allTags, onSaved }: MemoEditorProps) {
  const [memo, setMemo] = useState<Memo | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [mode, setMode] = useState<EditorMode>('preview');
  const [attempt, setAttempt] = useState(0);
  const [detailRead, setDetailRead] = useState<{ attempt: number; state: 'ready' | 'unavailable' | 'error' } | null>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [viewingVersion, setViewingVersion] = useState<MemoVersion | null>(null);

  useEffect(() => {
    const request = new AbortController();
    getMemo(memoId, request.signal)
      .then((m) => {
        if (request.signal.aborted) return;
        if (!m) {
          setDetailRead({ attempt, state: 'unavailable' });
          return;
        }
        setMemo(m);
        setTitle(m.title);
        setContent(m.content);
        setTags(m.tags);
        setDetailRead({ attempt, state: 'ready' });
      })
      .catch(() => {
        if (!request.signal.aborted) setDetailRead({ attempt, state: 'error' });
      });
    return () => request.abort();
  }, [attempt, memoId]);

  const manualSaving = useRef(false);
  const draft = JSON.stringify({ title, content, tags });
  const savedDraft = memo ? JSON.stringify({ title: memo.title, content: memo.content, tags: memo.tags }) : undefined;

  const [recovered, setRecovered] = useState(false);
  const [tag, setTag] = useState('');
  const [uploading, setUploading] = useState<string[]>([]);
  const [fileError, setFileError] = useState('');
  const changed = !!memo && draft !== savedDraft;
  const workspace = useFileFormDraft({
    form: formDraft('markdownMemo', memoId), enabled: !!memo && (mode === 'edit' || changed || !!tag),
    value: { title, content, tags, tag }, dirty: changed || !!tag, matchLoaded: true,
    onRecover: item => {
      if (typeof item.title !== 'string' || typeof item.content !== 'string' || !Array.isArray(item.tags)
        || !item.tags.every(value => typeof value === 'string')) throw Error('请核对备忘录版本。');
      setTitle(item.title); setContent(item.content); setTags(item.tags); setTag(item.tag ?? '');
      setMode('edit'); setViewingVersion(null); setRecovered(true);
    },
  });
  const { waitLocal } = workspace;
  const autoSave = useCallback(
    async (val: string) => {
      if (!memo) return;
      if (recovered || workspace.offered) throw Error('请核对个人草稿后手动保存。');
      const revision = workspace.cloud.identity ? await workspace.prepare() : null;
      const values = JSON.parse(val) as Pick<Memo, 'title' | 'content' | 'tags'>;
      await updateMemoContent(memo.id, values, userEmail);
      if (!tag.trim() && !workspace.items.length) await workspace.complete(revision);
      setMemo(current => current && { ...current, ...values });
    },
    [memo, userEmail, recovered, workspace, tag]
  );

  const { isSaving, lastSaved, error, forceSave, hasUnsavedChanges } = useAutoSave({
    content: draft,
    savedContent: savedDraft,
    onSave: autoSave,
    delay: 3000,
    enabled: !!memo && !recovered && !workspace.offered,
  });

  useImperativeHandle(ref, () => ({
    saveBeforeLeave: async () => {
      if (!memo) return true;
      try { await waitLocal(); } catch { return false; }
      return recovered || workspace.offered || forceSave();
    },
  }), [memo, forceSave, recovered, workspace.offered, waitLocal]);

  useEffect(() => {
    if (!memo || (!hasUnsavedChanges && !isSaving)) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [memo, hasUnsavedChanges, isSaving]);

  const handleManualSave = useCallback(async () => {
    if (!memo || manualSaving.current) return;
    manualSaving.current = true;
    setSaveStatus('saving');
    const saved = await forceSave(async (snapshot) => {
      const revision = workspace.cloud.identity ? await workspace.prepare() : null;
      const values = JSON.parse(snapshot) as Pick<Memo, 'title' | 'content' | 'tags'>;
      await saveMemoWithVersion(memo.id, values, userEmail);
      if (!tag.trim() && !workspace.items.length) await workspace.complete(revision);
      setRecovered(false);
      setMemo(current => current && { ...current, ...values });
    });
    manualSaving.current = false;
    setSaveStatus(saved ? 'saved' : 'error');
    if (saved) {
      showToast('success', '版本已保存');
      onSaved();
    }
  }, [memo, userEmail, onSaved, forceSave, workspace, tag]);

  const changeMode = async (nextMode: EditorMode) => {
    if (nextMode !== 'edit' && memo && !recovered && !workspace.offered && !(await forceSave())) return;
    setMode(nextMode);
    setViewingVersion(null);
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        handleManualSave();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [handleManualSave]);

  async function insertImage(item: DraftOriginal) {
    if (!item.file || uploading.includes(item.slot)) return;
    setFileError('');
    setUploading(current => [...current, item.slot]);
    try {
      const url = await uploadMemoImage(item.file);
      const label = item.name.replace(/[\[\]\\]/g, '');
      setContent(prev => prev + '\n![' + label + '](' + url + ')\n');
      workspace.setItems(current => current.filter(row => row.slot !== item.slot));
    } catch {
      setFileError('图片尚未插入，已保留原件供重试。');
    } finally {
      setUploading(current => current.filter(slot => slot !== item.slot));
    }
  }

  function pickImage(file: File) {
    if (!file.type.startsWith('image/') || !validDraftFileName(file.name)) {
      setFileError('请使用有效图片并核对文件名。');
      return;
    }
    const original = draftOriginal(file);
    workspace.setItems(current => [...current, original]);
    void insertImage(original);
  }

  const handleVersionRestore = useCallback(async () => {
    try {
      const m = await getMemo(memoId);
      if (!m) throw new Error('备忘录已不可用');
      setMemo(m);
      setTitle(m.title);
      setContent(m.content);
      setTags(m.tags);
      setMode('preview');
      setViewingVersion(null);
      showToast('success', '已恢复到历史版本');
      onSaved();
    } catch {
      showToast('error', '历史版本已恢复，正文暂时无法读取。请重新打开这条备忘录。');
    }
  }, [memoId, onSaved]);

  const handleViewVersion = useCallback((v: MemoVersion) => {
    setViewingVersion(v);
    setMode('preview');
  }, []);

  if (detailRead?.attempt !== attempt) {
    return <LoadingState rows={0} label="正在加载备忘录" className="h-full" />;
  }

  if (detailRead.state === 'error') {
    return (
      <div role="alert" className="p-4">
        <ErrorState
          title="备忘录正文读取失败"
          description="请检查网络后重试。"
          action={<Button type="button" variant="secondary" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setAttempt(detailRead.attempt + 1)}>重试读取正文</Button>}
        />
      </div>
    );
  }

  if (!memo) {
    return <div className="p-4"><EmptyState title="备忘录不可用" description="这条备忘录可能已删除，或当前账号无法查看。" /></div>;
  }

  const displayContent = viewingVersion ? viewingVersion.content : content;
  const displayTitle = viewingVersion ? viewingVersion.title : title;
  const displayTags = viewingVersion ? viewingVersion.tags : tags;
  const isViewingOld = !!viewingVersion;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 工具栏 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-y-2 border-b border-[var(--cd-color-border)] px-3 py-2 sm:px-4">
        <div className="flex items-center gap-1">
          <button
            onClick={() => { void changeMode('edit'); }}
            className={`inline-flex h-[var(--cd-control-height-sm)] items-center gap-1 rounded-[var(--cd-radius-md)] px-2.5 text-[var(--cd-font-size-sm)] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cd-color-brand)] ${
              mode === 'edit' ? 'bg-[var(--cd-color-brand)] text-white' : 'text-[var(--cd-color-text-secondary)] hover:bg-[var(--cd-color-surface-alt)]'
            }`}
          >
            <Edit3 className="h-3.5 w-3.5" />
            编辑
          </button>
          <button
            onClick={() => { void changeMode('preview'); }}
            className={`inline-flex h-[var(--cd-control-height-sm)] items-center gap-1 rounded-[var(--cd-radius-md)] px-2.5 text-[var(--cd-font-size-sm)] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cd-color-brand)] ${
              mode === 'preview' && !isViewingOld ? 'bg-[var(--cd-color-brand)] text-white' : 'text-[var(--cd-color-text-secondary)] hover:bg-[var(--cd-color-surface-alt)]'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            预览
          </button>
          <button
            onClick={() => { void changeMode('history'); }}
            className={`inline-flex h-[var(--cd-control-height-sm)] items-center gap-1 rounded-[var(--cd-radius-md)] px-2.5 text-[var(--cd-font-size-sm)] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cd-color-brand)] ${
              mode === 'history' ? 'bg-[var(--cd-color-brand)] text-white' : 'text-[var(--cd-color-text-secondary)] hover:bg-[var(--cd-color-surface-alt)]'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            历史
          </button>
        </div>

        <div className="flex items-center gap-2">
          {mode === 'edit' && !isViewingOld && (
            <>
              <ImageUploadButton onPick={pickImage} busy={!!uploading.length} />
              <div className="h-4 w-px bg-[var(--cd-color-border)]" />
              {/* 保存状态点 */}
              <span className="inline-flex items-center gap-1.5 text-[var(--cd-font-size-sm)] text-[var(--cd-color-text-muted)]">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    saveStatus === 'saving' || isSaving
                      ? 'bg-[var(--cd-color-warning)]'
                      : error
                        ? 'bg-[var(--cd-color-danger)]'
                        : saveStatus === 'saved'
                        ? 'bg-[var(--cd-color-success)]'
                        : saveStatus === 'error'
                          ? 'bg-[var(--cd-color-danger)]'
                          : 'bg-[var(--cd-color-border-strong)]'
                  }`}
                />
                {saveStatus === 'saving' || isSaving
                  ? '保存中'
                  : error
                    ? '保存失败'
                    : hasUnsavedChanges
                      ? '待保存'
                      : saveStatus === 'saved'
                    ? '已保存'
                    : lastSaved
                      ? lastSaved.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
                      : ''}
              </span>
              <Button onClick={handleManualSave} disabled={saveStatus === 'saving'} size="sm">
                <Save className="h-3.5 w-3.5" />
                保存版本
              </Button>
            </>
          )}
        </div>
      </div>

      <FormDraftPanel draft={workspace} />
      {recovered && <p role="status">已找回个人草稿，请核对后点击保存版本。未插入的图片需手动继续。</p>}
      {fileError && <p role="alert">{fileError}</p>}
      {workspace.items.map(item => !uploading.includes(item.slot) && <div key={item.slot} className="flex flex-wrap items-center gap-2 px-3">
        <span className="break-all">{item.name}</span>
        <Button size="sm" disabled={!item.file} onClick={() => void insertImage(item)}>继续插入图片</Button>
        <Button size="sm" variant="ghost" onClick={() => workspace.setItems(rows => rows.filter(row => row.slot !== item.slot))}>移出本次编辑</Button>
      </div>)}
      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 border-b border-[var(--cd-color-danger)] bg-[var(--cd-color-danger-soft)] px-4 py-2 text-sm text-[var(--cd-color-danger)]">
          <span>保存失败，当前输入仍保留。请重试，保存成功后再切换。</span>
          <Button size="sm" variant="secondary" disabled={isSaving} onClick={() => { void (saveStatus === 'error' ? handleManualSave() : forceSave()); }}>重试保存</Button>
        </div>
      )}

      {/* 版本查看提示 */}
      {isViewingOld && (
        <div className="flex items-center justify-between border-b border-[var(--cd-color-warning)] bg-[var(--cd-color-warning-soft)] px-4 py-2 text-[var(--cd-font-size-sm)] text-[var(--cd-color-warning)]">
          <span>正在查看版本 v{viewingVersion.version}（{new Date(viewingVersion.snapshot_at).toLocaleString('zh-CN')}）</span>
          <button
            onClick={() => { setViewingVersion(null); setMode('preview'); }}
            className="rounded-[var(--cd-radius-sm)] border border-[var(--cd-color-warning)] bg-[var(--cd-color-surface)] px-2 py-1 font-medium transition hover:bg-[var(--cd-color-warning-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cd-color-warning)]"
          >
            返回当前版本
          </button>
        </div>
      )}

      {/* 内容区 */}
      <div className="flex-1 overflow-auto">
        {mode === 'history' ? (
          <VersionHistory
            memoId={memoId}
            userEmail={userEmail}
            onRestore={handleVersionRestore}
            onViewVersion={handleViewVersion}
          />
        ) : mode === 'edit' && !isViewingOld ? (
          <div className="flex h-full flex-col">
            <div className="space-y-2 border-b border-[var(--cd-color-border)] px-4 py-3">
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="输入标题..."
                maxLength={100}
                className="w-full bg-transparent text-[var(--cd-font-size-lg)] font-semibold text-[var(--cd-color-text-primary)] outline-none placeholder:text-[var(--cd-color-text-muted)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cd-color-brand)]"
              />
              <TagInput tags={tags} onChange={setTags} suggestions={allTags} input={tag} onInput={setTag} />
            </div>
            <div className="flex-1 overflow-hidden">
              <MarkdownEditor value={content} onChange={setContent} onImage={pickImage} />
            </div>
          </div>
        ) : (
          /* 预览模式（含版本查看） */
          <div className="break-words px-4 py-5 sm:px-6">
            {displayTitle && (
              <h1 className="mb-2 text-[var(--cd-font-size-xl)] font-semibold text-[var(--cd-color-text-primary)]">{displayTitle}</h1>
            )}
            {displayTags.length > 0 && (
              <div className="mb-4 flex flex-wrap gap-1.5">
                {displayTags.map((t) => (
                  <span key={t} className="rounded-full bg-[var(--cd-color-brand-soft)] px-2.5 py-0.5 text-[var(--cd-font-size-xs)] font-medium text-[var(--cd-color-brand)]">
                    {t}
                  </span>
                ))}
              </div>
            )}
            <div className="prose prose-sm max-w-none">
              <MarkdownPreview content={displayContent} />
            </div>
            {!displayContent && (
              <div className="py-12 text-center text-[var(--cd-font-size-md)] text-[var(--cd-color-text-muted)]">
                内容为空，点击&ldquo;编辑&rdquo;开始编写
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
