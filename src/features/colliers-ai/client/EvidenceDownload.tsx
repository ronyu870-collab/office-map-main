import { Download } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { downloadEvidenceExcel, errorCode, friendlyError } from './api';
import type { EvidenceReference } from './types';
import styles from './workspace.module.css';

export function evidenceExportError(error: unknown) {
  const code = errorCode(error);
  return code === 'FORBIDDEN' ? '当前账号没有导出权限，或来源权限已变化。'
    : code === 'CONFLICT' ? '来源数据已变化，请重新查询后导出。' : friendlyError(error);
}

export function EvidenceDownload({ conversationId, reference, clientExportable, disabled, onAccessError, fromResearchReport }: {
  conversationId: string; reference: EvidenceReference; clientExportable?: boolean; disabled: boolean; fromResearchReport?: boolean; onAccessError?: (error: unknown, workspaceAccess?: boolean) => boolean;
}) {
  const operation = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState<'internal' | 'client' | null>(null);
  const [error, setError] = useState('');
  useEffect(() => () => operation.current?.abort(), []);
  async function download(variant: 'internal' | 'client') {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setLoading(variant);
    setError('');
    try {
      await downloadEvidenceExcel(conversationId, reference, controller.signal, variant === 'client' ? 'client' : undefined, fromResearchReport);
    } catch (error) {
      if (!controller.signal.aborted && !onAccessError?.(error)) {
        setError(evidenceExportError(error));
      }
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setLoading(null);
    }
  }
  return <div className={styles.downloadGroup}>
    <div className={styles.actions}>
      <button type="button" className={styles.control} disabled={disabled || loading !== null} onClick={() => void download('internal')}>
        <Download aria-hidden />{loading === 'internal' ? '正在准备 Excel…' : '导出 Excel'}
      </button>
      {clientExportable && <button type="button" className={styles.control} disabled={disabled || loading !== null} onClick={() => void download('client')}>
        <Download aria-hidden />{loading === 'client' ? '正在准备客户版…' : '客户版 Excel'}
      </button>}
    </div>
    {error && <p className={styles.muted} role="alert">{error}</p>}
  </div>;
}
