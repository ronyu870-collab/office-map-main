'use client';

import { useState } from 'react';
import { Dialog } from '@/src/components/ui/Dialog';
import { Button } from '@/src/components/ui/Button';
import type { DraftSummary } from '@/src/lib/drafts/types';
import { DRAFT_MODULES } from '@/src/lib/drafts/registry';
import styles from './Drafts.module.css';

type Props = {
  open: boolean; onOpenChange: (open: boolean) => void; draft: DraftSummary;
  pending?: number; onRecover: () => void | Promise<unknown>; title?: string;
};
export function DraftRecoveryDialog({ open, onOpenChange, draft, pending = 0, onRecover, title }: Props) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const recover = async () => {
    setBusy(true); setFailed(false);
    try { await onRecover(); onOpenChange(false); }
    catch { setFailed(true); }
    finally { setBusy(false); }
  };
  return <Dialog open={open} onOpenChange={onOpenChange} title="继续上次的编辑？" size="sm" dismissible={!busy}
    footer={<div className={styles.actions}>
      <Button variant="secondary" disabled={busy} onClick={() => onOpenChange(false)}>暂不恢复</Button>
      <Button loading={busy} loadingLabel="正在恢复" onClick={recover}>继续编辑</Button>
    </div>}>
    <div className={styles.surface}>
      <h3>{title || DRAFT_MODULES[draft.module]}</h3>
      <p className={styles.description}>版本 {draft.version} · {new Date(draft.updated_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}</p>
      {pending > 0 && <p>本机还有 {pending} 次修改等待同步。关闭窗口会保留这些修改。</p>}
      {draft.conflict_count > 0 && <p>有 {draft.conflict_count} 处修改需要选择保留的版本。</p>}
      {failed && <p role="alert" className={styles.error}>无法恢复这份草稿，请核对网络后重试。</p>}
    </div>
  </Dialog>;
}
