'use client';

import { useState } from 'react';
import { CloudCheck, CloudOff, CircleAlert, Laptop, RefreshCw } from 'lucide-react';
import type { DraftSyncState } from '@/src/lib/drafts/types';
import { Button } from '@/src/components/ui/Button';
import styles from './Drafts.module.css';

const messages = {
  idle: '', writing: '正在保存到本机', local: '已保存到本机，等待同步', offline: '当前离线，联网后继续同步',
  syncing: '正在同步到云端', saved: '等待云端确认', conflict: '有修改冲突，已保留两个版本',
  retrying: '同步暂未成功，稍后自动重试', quota: '本机空间不足，请先导出草稿，再释放空间重试',
  'storage-error': '本机无法保存，请先导出草稿',
  blocked: '同步暂停，请核对当前账号和编辑权限', archived: '草稿已停止编辑',
};
const clock = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

type Props = { state: DraftSyncState & { exportOversized?: () => Promise<string> }; onRetry?: () => void; onExport?: () => string; onConflict?: () => void };

export function downloadDraft(exportDraft: () => string) {
  const url = URL.createObjectURL(new Blob([exportDraft()], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = '本机草稿-' + Date.now() + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function DraftSaveStatus({ state, onRetry, onExport, onConflict }: Props) {
  const { phase, savedAt, pending, cloud } = state;
  const [failed, setFailed] = useState(false);
  const copies = state.oversizedCount ?? 0;
  if (phase === 'idle' && !copies) return null;
  const tooLarge = phase === 'blocked' && state.error === 'DRAFT_SIZE_LIMIT';
  const remoteArchive = phase === 'blocked' && state.error === 'DRAFT_ARCHIVED';
  const confirmed = phase === 'saved' && !pending && cloud && cloud.version > 0 && !cloud.conflicts.length
    && savedAt && Number.isFinite(Date.parse(savedAt));
  const warning = ['quota','storage-error','blocked','conflict'].includes(phase);
  const Icon = confirmed ? CloudCheck : warning ? CircleAlert : phase === 'offline' ? CloudOff
    : phase === 'syncing' ? RefreshCw : Laptop;
  return <div className={styles.status} data-alert={warning}>
    <Icon aria-hidden size={16} />
    {phase !== 'idle' && <span role={warning ? 'alert' : 'status'}>
      {confirmed ? '已保存到云端 · ' + clock.format(new Date(savedAt)) : tooLarge
        ? '草稿超过 2 MB，内容已保留在本机。请先导出，再精简内容，修改后将自动重试。' : remoteArchive
        ? '云端草稿已停止编辑，本机修改已保留。请从版本历史恢复后继续同步。' : messages[phase]}
    </span>}
    {copies > 0 && state.exportOversized && <>
      <span>另有 {copies} 份超限原稿仅保留在本机。</span>
      <Button variant="secondary" size="sm" onClick={async () => {
        setFailed(false);
        try {
          const content = await state.exportOversized!();
          downloadDraft(() => content);
        } catch { setFailed(true); }
      }}>导出超限原稿</Button>
      {failed && <span role="alert">无法读取本机原稿，请核对账号和浏览器存储后重试。</span>}
    </>}
    {phase === 'conflict' && onConflict && <Button size="sm" onClick={onConflict}>查看冲突</Button>}
    {(warning || phase === 'offline' || phase === 'retrying') && onExport &&
      <Button variant="secondary" size="sm" onClick={() => downloadDraft(onExport)}>导出本机草稿</Button>}
    {(warning && !tooLarge && phase !== 'conflict' || phase === 'retrying') && onRetry &&
      <Button variant="secondary" size="sm" onClick={onRetry}>重试</Button>}
  </div>;
}
