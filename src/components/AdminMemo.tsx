'use client';

import { useState, useEffect, useCallback, useRef, useSyncExternalStore } from 'react';
import {
  getAdminMemo,
  updateAdminMemoWithConflictCheck,
  forceUpdateAdminMemo,
} from '@/src/services/adminApi';
import type { AdminMemo as AdminMemoType } from '@/src/services/adminApi';
import type { EditorMode, ConflictData, LocalMemoCache, TaskStats } from '@/src/types/admin-memo';

import { Toolbar } from './admin-memo/Toolbar';
import { MarkdownEditor } from './admin-memo/MarkdownEditor';
import { MarkdownPreview } from './admin-memo/MarkdownPreview';
import { ConflictDialog } from './admin-memo/ConflictDialog';
import { StatusIndicator } from './admin-memo/StatusIndicator';
import { Button, ErrorState, LoadingState } from '@/src/components/ui';

import { useFormDraft } from '@/src/hooks/useFormDraft'
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel'
import { formDraft } from '@/src/lib/drafts/registry'
import { containsSensitiveText } from '@/src/lib/drafts/security';
import { useDraftOwner } from '@/src/hooks/useCloudDraft';
import { useAutoSave } from '@/src/hooks/useAutoSave';
import { useConflictDetection } from '@/src/hooks/useConflictDetection';
import { useTemplateManager } from '@/src/hooks/useTemplateManager';
import { useSystemIntegration } from '@/src/hooks/useSystemIntegration';
import { useKeyboardShortcuts } from '@/src/hooks/useKeyboardShortcuts';

// Only migrate the original owner's local cache. New edits use the account outbox.
const DRAFT_CACHE_KEY = 'admin_memo_draft';

function loadDraft(): LocalMemoCache | null {
  try {
    const cached = localStorage.getItem(DRAFT_CACHE_KEY);
    if (!cached) return null;
    return JSON.parse(cached) as LocalMemoCache;
  } catch {
    return null;
  }
}

function clearDraft(email: string) {
  try {
    if (loadDraft()?.userEmail !== email) return;
    localStorage.removeItem(DRAFT_CACHE_KEY);
  } catch {
    // 静默失败
  }
}

/** 解析 Markdown 中的任务列表统计 */
function parseTaskStats(content: string): TaskStats {
  const lines = content.split('\n');
  let total = 0;
  let completed = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('- [ ]') || trimmed.startsWith('* [ ]')) {
      total++;
    } else if (
      trimmed.startsWith('- [x]') ||
      trimmed.startsWith('- [X]') ||
      trimmed.startsWith('* [x]') ||
      trimmed.startsWith('* [X]')
    ) {
      total++;
      completed++;
    }
  }

  return { total, completed };
}

/** 切换指定行的任务状态 */
function toggleTaskInContent(content: string, lineIndex: number, checked: boolean): string {
  const lines = content.split('\n');
  if (lineIndex < 0 || lineIndex >= lines.length) return content;

  const line = lines[lineIndex];
  if (checked) {
    lines[lineIndex] = line.replace(/^(\s*[-*]\s*)\[ \]/, '$1[x]');
  } else {
    lines[lineIndex] = line.replace(/^(\s*[-*]\s*)\[x\]/i, '$1[ ]');
  }

  return lines.join('\n');
}

interface AdminMemoProps {
  adminEmail: string;
}

function subscribeNetwork(notify: () => void) {
  window.addEventListener('online', notify);
  window.addEventListener('offline', notify);
  return () => {
    window.removeEventListener('online', notify);
    window.removeEventListener('offline', notify);
  };
}

export function AdminMemo({ adminEmail }: AdminMemoProps) {
  // 数据状态
  const [memo, setMemo] = useState<AdminMemoType | null>(null);
  const [content, setContent] = useState('');
  const [initialTimestamp, setInitialTimestamp] = useState<string | null>(null);

  // UI 状态
  const [mode, setMode] = useState<EditorMode>('preview');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const isOffline = useSyncExternalStore(subscribeNetwork, () => !navigator.onLine, () => false);
  const readGeneration = useRef(0);

  // 冲突状态
  const [conflictData, setConflictData] = useState<ConflictData | null>(null);
  const [showConflictDialog, setShowConflictDialog] = useState(false);

  const owner = useDraftOwner(true);
  const [recovered, setRecovered] = useState(false);
  const dirty = !!memo && memo.content !== content;
  const workspace = useFormDraft({
    form: formDraft('adminMemo'), enabled: !!memo && (mode === 'edit' || dirty), value: { content },
    dirty, matchLoaded: true,
    onRecover: item => {
      if (typeof item.content !== 'string') throw Error('备忘录内容不可用。');
      setContent(item.content);
      setRecovered(true);
      setMode('edit');
      setConflictData(null);
      setShowConflictDialog(false);
    },
  });

  // 系统集成
  const { systemTasks } = useSystemIntegration();

  // 模板管理
  const { insertTemplate } = useTemplateManager();

  // 加载备忘录
  const loadMemo = useCallback(async () => {
    const generation = ++readGeneration.current;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await getAdminMemo();
      if (generation !== readGeneration.current) return;
      setMemo(data);
      setInitialTimestamp(data.updated_at);

      // 检查是否有未保存的草稿
      setRecovered(false);
      const draft = owner ? loadDraft() : null;
      if (draft && draft.userEmail === adminEmail) {
        // 草稿比服务器版本更新，提示恢复
        const draftTime = new Date(draft.timestamp).getTime();
        const serverTime = new Date(data.updated_at).getTime();
        if (draftTime > serverTime && typeof draft.content === 'string' && !containsSensitiveText(draft.content)) {
          setRecovered(true);
          setContent(draft.content);
        } else {
          setContent(data.content);
          clearDraft(adminEmail);
        }
      } else {
        setContent(data.content);
      }
    } catch (err) {
      if (generation !== readGeneration.current) return;
      const message = err instanceof Error ? err.message : '加载失败';
      console.error('[AdminMemo] 加载备忘录失败:', err);
      setLoadError(message);
    } finally {
      if (generation === readGeneration.current) setLoading(false);
    }
  }, [adminEmail, owner]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active) void loadMemo(); });
    return () => { active = false; readGeneration.current += 1; };
  }, [loadMemo]);

  // 保存函数（带冲突检测）
  // 注意：isOffline 检查由 useAutoSave 的 enabled 控制，这里不重复检查
  const performSave = useCallback(
    async (contentToSave: string) => {
      if (!adminEmail) return;

      setSaving(true);
      try {
        const revision = workspace.cloud.identity ? await workspace.prepare({ content: contentToSave }) : null;
        const result = await updateAdminMemoWithConflictCheck(
          contentToSave,
          adminEmail,
          initialTimestamp ?? ''
        );

        if (result.conflict?.detected) {
          setConflictData({
            serverUpdatedAt: result.conflict.serverUpdatedAt,
            serverUpdatedBy: result.conflict.serverUpdatedBy,
            localContent: contentToSave,
          });
          setShowConflictDialog(true);
          throw new Error('请先处理版本冲突。');
        } else {
          setRecovered(false);
          await workspace.complete(revision);
          setMemo(result.memo);
          setInitialTimestamp(result.memo.updated_at);
          clearDraft(adminEmail);
          setShowSuccess(true);
          setTimeout(() => setShowSuccess(false), 2000);
        }
      } catch (err) {
        console.error('[AdminMemo] 保存备忘录失败:', err);
        throw err;
      } finally {
        setSaving(false);
      }
    },
    [adminEmail, initialTimestamp, workspace]
  );

  // 自动保存
  const { isSaving: isAutoSaving, lastSaved, error: autoSaveError, forceSave } = useAutoSave({
    content,
    onSave: performSave,
    delay: 3000,
    savedContent: memo?.content,
    enabled: mode === 'edit' && !isOffline && !recovered && !showConflictDialog && !workspace.offered,
  });

  // 冲突检测
  const { checkConflict } = useConflictDetection({
    initialTimestamp,
    onConflict: (data) => {
      setConflictData({ ...data, localContent: content });
      setShowConflictDialog(true);
    },
  });

  // 手动保存
  const handleSave = useCallback(async () => {
    if (!adminEmail) return;

    // 先检查冲突
    const hasConflict = await checkConflict();
    if (!hasConflict) {
      await forceSave();
    }
  }, [adminEmail, checkConflict, forceSave]);

  const handleContentChange = setContent;

  // 任务列表切换
  const handleTaskToggle = useCallback(
    (lineIndex: number, checked: boolean) => {
      const newContent = toggleTaskInContent(content, lineIndex, checked);
      handleContentChange(newContent);
    },
    [content, handleContentChange]
  );

  // 插入模板
  const handleInsertTemplate = useCallback(() => {
    const templateContent = insertTemplate('full');
    handleContentChange(templateContent);
    setMode('edit');
  }, [insertTemplate, handleContentChange]);

  // 冲突处理：查看最新版本
  const handleViewLatest = useCallback(async () => {
    setShowConflictDialog(false);
    setConflictData(null);
    await loadMemo();
    setMode('preview');
  }, [loadMemo]);

  // 冲突处理：强制覆盖
  const handleForceOverwrite = useCallback(async () => {
    if (!adminEmail || !conflictData) return;

    setSaving(true);
    try {
      const revision = await workspace.prepare({ content: conflictData.localContent });
      const updated = await forceUpdateAdminMemo(conflictData.localContent, adminEmail);
      await workspace.complete(revision);
      setRecovered(false);
      setMemo(updated);
      setInitialTimestamp(updated.updated_at);
      clearDraft(adminEmail);
      setShowConflictDialog(false);
      setConflictData(null);
      setShowSuccess(true);
      setTimeout(() => setShowSuccess(false), 2000);
    } catch (err) {
      console.error('Force overwrite failed:', err);
    } finally {
      setSaving(false);
    }
  }, [adminEmail, conflictData, workspace]);

  // 键盘快捷键
  useKeyboardShortcuts({
    onSave: handleSave,
    onToggleEdit: () => setMode('edit'),
    onTogglePreview: () => setMode('preview'),
    enabled: !loading,
  });

  // 计算待办事项统计
  const taskStats = parseTaskStats(content);

  // 加载状态
  if (loading) {
    return <LoadingState rows={0} label="正在加载管理员备忘录" className="py-20" />;
  }

  // 加载错误状态
  if (loadError) {
    const isPermissionError =
      loadError.includes('权限不足') ||
      loadError.includes('permission') ||
      loadError.includes('unauthorized') ||
      loadError.includes('forbidden');

    return (
      <ErrorState
        title={isPermissionError ? '权限不足' : '管理员备忘录加载失败'}
        description={isPermissionError ? '请检查登录状态后重试。' : loadError}
        action={<Button onClick={loadMemo}>重试</Button>}
      />
    );
  }

  const isSavingAny = saving || isAutoSaving;

  return (
    <div className="flex h-full flex-col w-full">
      {/* 工具栏 */}
      <Toolbar
        mode={mode}
        onModeChange={setMode}
        onSave={handleSave}
        onInsertTemplate={handleInsertTemplate}
        saving={isSavingAny}
        lastModified={memo ? { time: memo.updated_at, by: memo.updated_by } : null}
        showSuccess={showSuccess}
        taskStats={taskStats.total > 0 ? taskStats : undefined}
      />

      <FormDraftPanel draft={workspace} />
      {recovered && <p role="status">已找回个人草稿。核对后点击保存，才会更新共享备忘录。</p>}
      {/* 离线/错误状态栏 */}
      {(isOffline || autoSaveError) && (
        <div className="shrink-0 border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-6 py-2">
          <StatusIndicator
            isSaving={isAutoSaving}
            lastSaved={lastSaved}
            error={autoSaveError}
            isOffline={isOffline}
          />
        </div>
      )}

      {/* 编辑/预览区域 */}
      <div className="flex-1 overflow-hidden bg-[var(--cd-color-surface-alt)] p-6">
        {mode === 'edit' ? (
          <MarkdownEditor
            value={content}
            onChange={handleContentChange}
            disabled={isSavingAny}
          />
        ) : (
          <MarkdownPreview
            content={content}
            onTaskToggle={handleTaskToggle}
            systemTasks={systemTasks}
          />
        )}
      </div>

      {/* 冲突对话框 */}
      {conflictData && (
        <ConflictDialog
          open={showConflictDialog}
          serverUpdatedAt={conflictData.serverUpdatedAt}
          serverUpdatedBy={conflictData.serverUpdatedBy}
          onViewLatest={handleViewLatest}
          onForceOverwrite={handleForceOverwrite}
          onCancel={() => setShowConflictDialog(false)}
        />
      )}
    </div>
  );
}
