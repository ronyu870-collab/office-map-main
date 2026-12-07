'use client';

import { ExternalLink, Link2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { clientShareDays, clientShareReceiptSchema } from '@/src/lib/pitch-v2/client-share';
import type { ApprovedShareSource } from '@/src/lib/pitch/workspace/client-share-source';
import { pitchClientSharePath } from '@/src/lib/pitch/workspace/shareLink';
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { pitchHeaders } from './client';
import styles from './pitch-v2.module.css';

type Result = { path: string; url: string; expiresAt: string };
const defaultFailure = '暂时无法生成链接，请稍后重试。';
const expiryFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });

export function ClientShareMenu({ sourceProject, projectHref = '/intelligence/pitch?classic=1', disabled }: {
  sourceProject?: ApprovedShareSource; projectHref?: string; disabled?: boolean;
}) {
  const [days, setDays] = useState(7);
  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const menu = useRef<HTMLDetailsElement>(null);
  const link = useRef<HTMLInputElement>(null);
  const request = useRef<{ key: string; id: string } | undefined>(undefined);

  useEffect(() => {
    function close(event: PointerEvent) {
      if (menu.current?.open && event.target instanceof Node && !menu.current.contains(event.target)) menu.current.open = false;
    }
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setMessage('链接已复制');
    } catch {
      setMessage('链接已生成，可从链接栏复制');
      link.current?.select();
    }
  }

  async function publish() {
    if (busy || !approved || disabled || !sourceProject) return;
    setError('');
    setMessage('');
    const key = JSON.stringify([sourceProject.projectId, sourceProject.revision, days]);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    const requestId = request.current.id;
    setBusy(true);
    try {
      const shared = await withRequestTimeout(60_000, undefined, async signal => {
        const headers = await pitchHeaders().catch(() => null);
        signal.throwIfAborted();
        if (!headers) return null;
        const response = await fetch('/api/intelligence/pitch/workspace?action=share_v2_create', {
          method: 'POST', cache: 'no-store', signal,
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            expiresInDays: days, clientApproved: true, requestId, sourceProject,
          }),
        });
        return { response, payload: await response.json().catch(() => null) };
      });
      if (!shared) { setError('请先登录工作台，再创建客户链接。'); return; }
      const { response, payload } = shared;
      if (!response.ok) {
        setError(response.status === 401 ? '请先登录工作台，再创建客户链接。'
          : response.status >= 500 ? '分享服务暂不可用，请稍后重试。'
            : typeof payload?.error === 'string' ? payload.error : defaultFailure);
        return;
      }
      const receipt = clientShareReceiptSchema.safeParse(payload);
      const path = receipt.success ? pitchClientSharePath(receipt.data.id) : undefined;
      if (!receipt.success || !path) { setError(defaultFailure); return; }
      const url = new URL(path, window.location.origin).href;
      setResult({ path, url, expiresAt: receipt.data.expiresAt });
      await copy(url);
    } catch {
      setError(defaultFailure);
    } finally {
      setBusy(false);
    }
  }

  return <details ref={menu} name="pitch-studio-toolbar" data-pitch-layer className={`${styles.toolbarMenu} ${styles.shareMenu}`}>
    <summary className={styles.button}><Link2 size={17} aria-hidden="true" />分享链接</summary>
    <section className={styles.sharePanel} aria-label="客户只读分享">
      <h2>客户只读分享</h2>
      {!sourceProject ? <p>请从通过核验的已保存对客稿创建链接。 <a href={projectHref}>打开项目工作台</a></p>
        : <p>持链接者可查看已保存的对客版本。</p>}
      {result ? <>
        <input ref={link} aria-label="客户分享链接" readOnly value={result.url} onFocus={event => event.currentTarget.select()} />
        <p>有效至 {expiryFormat.format(Date.parse(result.expiresAt))}</p>
        <div className={styles.shareActions}>
          <button type="button" className={styles.button} onClick={() => void copy(result.url)}>复制链接</button>
          <a className={styles.button} href={result.path} target="_blank" rel="noopener noreferrer">预览<ExternalLink size={14} aria-hidden="true" /></a>
          <button type="button" className={styles.button} onClick={() => { request.current = undefined; setResult(undefined); setApproved(false); setMessage(''); }}>创建新链接</button>
        </div>
        {message && <p role="status">{message}</p>}
      </> : sourceProject && <>
        <label className={styles.shareExpiry}>有效期
          <select value={days} disabled={busy} onChange={event => setDays(Number(event.target.value))}>
            {clientShareDays.map(day => <option key={day} value={day}>{day} 天</option>)}
          </select>
        </label>
        <label className={styles.shareApproval}><input type="checkbox" checked={approved} disabled={busy}
          onChange={event => setApproved(event.target.checked)} />我确认稿件与图片已获准对客分享</label>
        <button type="button" className={`${styles.button} ${styles.primary}`} disabled={busy || !approved || disabled}
          onClick={() => void publish()}>{busy ? '正在生成…' : '生成并复制链接'}</button>
      </>}
      {error && <p className={styles.shareError} role="alert">{error}</p>}
    </section>
  </details>;
}
