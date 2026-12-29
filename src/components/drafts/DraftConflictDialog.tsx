'use client';

import { useState } from 'react';
import { Dialog } from '@/src/components/ui/Dialog';
import { Button } from '@/src/components/ui/Button';
import { conflictCopies } from '@/src/lib/drafts/conflictResolver';
import type { DraftConflict, DraftData, DraftResolution } from '@/src/lib/drafts/types';
import styles from './Drafts.module.css';

type Props = {
  open: boolean; onOpenChange: (open: boolean) => void;
  conflicts: DraftConflict[]; data: DraftData;
  fieldName?: (path: string[]) => string;
  onResolve: (id: string, choice: DraftResolution) => Promise<unknown>;
};
function content(value: unknown) {
  if (value === undefined) return '尚未填写';
  if (value === null || value === '') return '已清空';
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

export function DraftConflictDialog({ open, onOpenChange, conflicts, data, fieldName, onResolve }: Props) {
  const current = conflicts[0];
  const [busy, setBusy] = useState<'local' | 'cloud'>();
  const [failed, setFailed] = useState('');
  if (!current) return null;
  const copies = conflictCopies(current, data);
  const resolve = async (resolution: 'local' | 'cloud') => {
    if (busy) return;
    setBusy(resolution);
    setFailed('');
    try {
      await onResolve(current.id, { resolution });
      if (conflicts.length === 1) onOpenChange(false);
    } catch { setFailed(current.id); }
    finally { setBusy(undefined); }
  };
  return <Dialog open={open} onOpenChange={onOpenChange} title="选择要保留的内容" size="lg" dismissible={!busy}
    description={'还有 ' + conflicts.length + ' 处修改冲突。其他字段已自动合并。'}>
    <div className={styles.surface}>
      <h3>{fieldName?.(current.path) || current.path.join(' / ')}</h3>
      <div className={styles.choices}>
        {(['local','cloud'] as const).map(side =>
          <section className={styles.choice} key={side}>
            <strong>{side === 'local' ? '本机修改' : '云端当前内容'}</strong>
            <pre>{content(side === 'local' ? copies.local : copies.current)}</pre>
            <Button variant="secondary" disabled={!!busy} loading={busy === side} loadingLabel="正在保存" onClick={() => resolve(side)}>
              {side === 'local' ? '保留本机修改' : '保留云端内容'}
            </Button>
          </section>)}
      </div>
      {content(copies.cloud) !== content(copies.current) &&
        <p className={styles.meta}>发生冲突时的云端内容为“{content(copies.cloud)}”。</p>}
      {failed === current.id && <p role="alert" className={styles.error}>未能保存选择。请重新载入最新版本，两份内容都已保留。</p>}
    </div>
  </Dialog>;
}
