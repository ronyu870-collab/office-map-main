'use client';

import { useFormDraft } from '@/src/hooks/useFormDraft'
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel'
import { useDraftTarget } from '@/src/hooks/useDraftTarget';
import { formDraft } from '@/src/lib/drafts/registry'
import { ExternalLink, Link2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { canShareProject, clientEligibilitySchema, clientShareDays, clientShareReceiptSchema, shareInsightsSchema, tourSlotLabels, type ShareInsights } from '@/src/lib/pitch-v2/client-share';
import type { ApprovedShareSource } from '@/src/lib/pitch-shared/contracts/approved-share-source';
import { pitchClientSharePath } from '@/src/lib/pitch-shared/workspace/shareLink';
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { approvedProjectRequest } from './approved-project-client';
import { pitchHeaders } from './client';
import styles from './pitch-v2.module.css';

type Result = { id: string; path: string; url: string; expiresAt: string };
const defaultFailure = '暂时无法生成链接，请稍后重试。';
const expiryFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
const tourKey = (tour: ShareInsights['tours'][number]) => tour.shareId + ':' + tour.requestId;

function liveLink(receipt: { id: string; expiresAt: string }): Result | undefined {
  const path = pitchClientSharePath(receipt.id);
  if (path && Date.parse(receipt.expiresAt) > Date.now()) return { ...receipt, path, url: new URL(path, window.location.origin).href };
}

export function ClientShareMenu({ label, sourceProject: approvedSource, projectIdToCheck, onPickProject, disabled, historyOnly = false, onClientFile, onCheck, checkResult }: {
  label?: string;
  onClientFile?: (format: 'pptx' | 'pdf') => void;
  projectIdToCheck?: string; sourceProject?: ApprovedShareSource; onPickProject?: () => void; disabled?: boolean; historyOnly?: boolean; onCheck?: () => void; checkResult?: ReactNode;
}) {
  const [checked, setChecked] = useState<ApprovedShareSource>();
  const sourceProject = approvedSource ?? checked;
  const [days, setDays] = useState(7);
  const [password, setPassword] = useState('');
  const [allowPdf, setAllowPdf] = useState(false);
  const [approved, setApproved] = useState(false);
  const [allowTourBooking, setAllowTourBooking] = useState(false);
  const [insights, setInsights] = useState<ShareInsights>();
  const [fetching, setFetching] = useState(false);
  const [readError, setReadError] = useState(false);
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const menu = useRef<HTMLDetailsElement>(null);
  // React portals preserve event ancestry even when document.contains() does
  // not. A draft dialog is part of this menu, not an outside click.
  const inside = useRef<PointerEvent | null>(null);
  const link = useRef<HTMLInputElement>(null);
  const readSequence = useRef(0);
  const readController = useRef<AbortController>(null);
  const drafting = useRef(false);
  const publishing = useRef(false);
  const cancelRead = useCallback(() => {
    readSequence.current++;
    readController.current?.abort();
  }, []);
  const projectId = sourceProject?.projectId;
  const revision = sourceProject?.revision;
  const [open, setOpen] = useState(false);
  const [changed, setChanged] = useState(false);
  const target = useDraftTarget();
  useEffect(() => {
    if (target?.form === 'pitchShare' && projectId && revision && !disabled && !historyOnly && menu.current &&
        target.draft_id === formDraft('pitchShare', projectId, revision).draftId) menu.current.open = true;
  }, [target, projectId, revision, disabled, historyOnly]);
  const request = useRef<{ key: string; id: string }>(undefined);
  const options = { days, allowPdf, allowTourBooking };
  const share = useFormDraft({
    form: formDraft('pitchShare', projectId ?? 'none', revision ?? 0),
    enabled: open && !!projectId && !!revision && !disabled && !historyOnly && !result,
    value: options, dirty: changed,
    onRecover: item => {
      if (!clientShareDays.some(day => day === item.days) || typeof item.allowPdf !== 'boolean'
        || typeof item.allowTourBooking !== 'boolean') throw Error('分享选项已变更，请重新设置。');
      setDays(item.days);
      setAllowPdf(item.allowPdf);
      setAllowTourBooking(item.allowTourBooking);
      setPassword('');
      setApproved(false);
      setChanged(true);
      drafting.current = true;
      request.current = undefined;
    },
  });

  function changeOptions() {
    drafting.current = true;
    setChanged(true);
    request.current = undefined;
  }

  const refresh = useCallback(async (nextOffset = 0) => {
    if (!projectId || !revision || publishing.current) return;
    cancelRead();
    const sequence = readSequence.current;
    const controller = new AbortController();
    readController.current = controller;
    setFetching(true);
    setReadError(false);
    try {
      const query = new URLSearchParams({ action: 'share_v2_insights', projectId, revision: String(revision) });
      if (nextOffset) query.set('offset', String(nextOffset));
      const { response, payload } = await withRequestTimeout(20_000, controller.signal, async signal => {
        const headers = await pitchHeaders();
        signal.throwIfAborted();
        const response = await fetch('/api/intelligence/pitch/v2/projects?' + query, { cache: 'no-store', headers, signal });
        return { response, payload: response.ok ? await response.json() : null };
      });
      if (readSequence.current !== sequence) return;
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          setResult(undefined);
          setInsights(undefined);
          setMessage('');
        }
        setReadError(true);
        return;
      }
      const receipt = shareInsightsSchema.safeParse(payload);
      if (!receipt.success) {
        setReadError(true);
        return;
      }
      const { data } = receipt;
      if (!nextOffset && !drafting.current && !historyOnly) {
        const active = data.activeLink && liveLink(data.activeLink);
        setResult(active || undefined);
        if (!active) setMessage('');
      }
      setInsights(previous => !nextOffset || !previous ? data : {
        ...data, tours: [...new Map([...previous.tours, ...data.tours].map(tour => [tourKey(tour), tour])).values()],
      });
      setOffset(nextOffset + data.tours.length);
    } catch {
      if (readSequence.current === sequence) setReadError(true);
    } finally {
      if (readSequence.current === sequence) {
        readController.current = null;
        setFetching(false);
      }
    }
  }, [projectId, revision, historyOnly, cancelRead]);

  useEffect(() => {
    function close(event: PointerEvent) {
      if (inside.current === event) return;
      if (menu.current?.open && event.target instanceof Node && !menu.current.contains(event.target)) menu.current.open = false;
    }
    function focus() { if (menu.current?.open) void refresh(); }
    document.addEventListener('pointerdown', close);
    window.addEventListener('focus', focus);
    return () => {
      cancelRead();
      document.removeEventListener('pointerdown', close);
      window.removeEventListener('focus', focus);
    };
  }, [refresh, cancelRead]);

  useEffect(() => {
    if (!result) return;
    const expiresAt = Date.parse(result.expiresAt);
    let timer: number;
    function check() {
      const remaining = expiresAt - Date.now();
      if (remaining > 0) {
        timer = window.setTimeout(check, Math.min(2_147_483_647, remaining));
        return;
      }
      setResult(undefined);
      setMessage('');
      if (menu.current?.open) void refresh();
    }
    check();
    return () => window.clearTimeout(timer);
  }, [result, refresh]);

  async function copy({ url, expiresAt }: Result) {
    if (Date.parse(expiresAt) <= Date.now()) { setResult(undefined); setMessage(''); return; }
    try {
      await navigator.clipboard.writeText(url);
      setMessage('链接已复制');
    } catch {
      setMessage('链接已生成，可从链接栏复制');
      link.current?.select();
    }
  }

  async function checkSavedProject() {
    if (!projectIdToCheck || busy) return;
    setBusy(true);
    setError('');
    try {
      const report = clientEligibilitySchema.parse(await approvedProjectRequest({
        action: 'export_eligibility', projectId: projectIdToCheck, audience: 'client',
      }));
      if (!canShareProject(report)) {
        setError('所选项目尚未通过对客审核，请先在对客项目中核对。');
        return;
      }
      setChecked({ projectId: projectIdToCheck, revision: report.projectVersion });
    } catch { setError('暂时无法核验项目，请稍后重试。'); }
    finally { setBusy(false); }
  }

  async function publish() {
    if (publishing.current || !approved || disabled || !sourceProject || historyOnly) return;
    if (password && password.trim().length < 8) { setError('访问密码至少需要 8 个字符。'); return; }
    setError('');
    setMessage('');
    drafting.current = true;
    cancelRead();
    setFetching(false);
    const key = JSON.stringify([sourceProject.projectId, sourceProject.revision, days, allowTourBooking, allowPdf]);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    const requestId = request.current.id;
    publishing.current = true;
    setBusy(true);
    try {
      const savedDraft = share.cloud.identity && (changed || share.offered) ? await share.prepare(options) : null;
      const shared = await withRequestTimeout(60_000, undefined, async signal => {
        const headers = await pitchHeaders().catch(() => null);
        signal.throwIfAborted();
        if (!headers) return null;
        const response = await fetch('/api/intelligence/pitch/v2/projects?action=share_v2_create', {
          method: 'POST', cache: 'no-store', signal,
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            expiresInDays: days, clientApproved: true, requestId, sourceProject, allowTourBooking, allowPdf, ...(password && { password }),
          }),
        });
        return { response, payload: await response.json().catch(() => null) };
      });
      if (!shared) { setError('请先登录工作台，再创建客户链接。'); return; }
      const { response, payload } = shared;
      if (!response.ok) {
        if (response.status < 500) request.current = undefined;
        setError(response.status === 401 ? '请先登录工作台，再创建客户链接。'
          : response.status >= 500 ? '分享服务暂不可用，请稍后重试。'
            : typeof payload?.error === 'string' ? payload.error : defaultFailure);
        return;
      }
      const receipt = clientShareReceiptSchema.safeParse(payload);
      if (!receipt.success) { setError(defaultFailure); return; }
      request.current = undefined;
      const saved = liveLink(receipt.data);
      if (!saved) { setError('链接已失效，请重新生成。'); return; }
      drafting.current = false;
      setPassword('');
      setApproved(false);
      setChanged(false);
      setResult(saved);
      if (savedDraft) void share.complete(savedDraft);
      await copy(saved);
    } catch {
      setError(defaultFailure);
    } finally {
      publishing.current = false;
      setBusy(false);
      if (!drafting.current) void refresh();
    }
  }

  const stats = result && insights?.activeLink?.id === result.id ? insights.activeLink : undefined;
  return <details ref={menu} onPointerDownCapture={event => { inside.current = event.nativeEvent; }} onToggle={event => { setOpen(event.currentTarget.open);
    if (event.currentTarget.open) void refresh();
    else { setApproved(false); setPassword(''); request.current = undefined; } }}
    name={historyOnly ? undefined : 'pitch-studio-toolbar'} data-pitch-layer data-share-history={historyOnly || undefined}
    className={`${styles.toolbarMenu} ${styles.shareMenu}`}>
    <summary className={styles.button}><Link2 size={17} aria-hidden="true" />{historyOnly ? '分享记录' : label ?? '分享链接'}</summary>
    <section className={styles.sharePanel} aria-label="客户只读分享">
      <div className={styles.shareHeading}>
        <h2>客户只读分享</h2>
        {onCheck && <button type="button" className={styles.button} onClick={onCheck}>发前检查</button>}
      </div>
      {checkResult}
      {onClientFile && <div>
        <p>当前稿件的对客副本不含讲稿。工具栏下载保留内部版本。</p>
        <div className={styles.teamFilters}>
          <button type="button" className={styles.button} disabled={disabled || busy} onClick={() => onClientFile('pptx')}>对客 PPT</button>
          <button type="button" className={styles.button} disabled={disabled || busy} onClick={() => onClientFile('pdf')}>对客 PDF</button>
        </div>
      </div>}
      {!sourceProject && <p>请从通过核验的已保存对客稿创建链接。 {onPickProject && <button type="button" className={styles.button} onClick={() => { if (menu.current) menu.current.open = false; onPickProject(); }}>选择对客项目</button>}</p>}
      {!sourceProject && projectIdToCheck && <button className={styles.button} type="button" disabled={busy}
        onClick={() => void checkSavedProject()}>{busy ? '正在核验…' : '核验已保存的对客稿'}</button>}
      {checked && <strong>分享项目第 {checked.revision} 版，未保存的画布编辑不会发出</strong>}
      {result && !historyOnly ? <>
        <input ref={link} aria-label="客户分享链接" readOnly value={result.url} onFocus={event => event.currentTarget.select()} />
        <p>有效至 {expiryFormat.format(Date.parse(result.expiresAt))}</p>
        {stats && <p className={styles.shareInsight}>已看 {stats.visits} 次{stats.longestPage && ` · 停留最久：第 ${stats.longestPage} 页`}</p>}
        <div className={styles.shareActions}>
          <button type="button" className={styles.button} onClick={() => void copy(result)}>复制链接</button>
          <a className={styles.button} href={result.path} target="_blank" rel="noopener noreferrer">预览<ExternalLink size={14} aria-hidden="true" /></a>
          <button type="button" className={styles.button} onClick={() => {
            drafting.current = true;
            setResult(undefined);
            setApproved(false);
            setAllowTourBooking(false);
            setAllowPdf(false);
            setMessage('');
          }}>创建新链接</button>
        </div>
        {message && <p role="status">{message}</p>}
      </> : sourceProject && !historyOnly && <>
        <FormDraftPanel draft={share} />
        <p>仅分享已审核页面，隐藏内部讲稿。生成前会再次检查保密信息。</p>
        <label className={styles.shareExpiry}>有效期
          <select value={days} disabled={busy} onChange={event => { changeOptions(); setDays(Number(event.target.value)); }}>
            {clientShareDays.map(day => <option key={day} value={day}>{day} 天</option>)}
          </select>
        </label>
        <label className={styles.shareExpiry}>访问密码
          <input type="password" autoComplete="new-password" placeholder="选填，至少 8 个字符" maxLength={128}
            value={password} disabled={busy} onChange={event => { request.current = undefined; setApproved(false); setPassword(event.target.value); }} />
        </label>
        <label className={styles.shareApproval}><input type="checkbox" checked={allowPdf} disabled={busy}
          onChange={event => { changeOptions(); setAllowPdf(event.target.checked); }} />允许客户下载 PDF</label>
        <label className={styles.shareApproval}><input type="checkbox" checked={allowTourBooking} disabled={busy}
          onChange={event => { changeOptions(); setAllowTourBooking(event.target.checked); }} />允许客户在封底预约带看</label>
        <label className={styles.shareApproval}><input type="checkbox" checked={approved} disabled={busy}
          onChange={event => setApproved(event.target.checked)} />我确认稿件与图片已获准对客分享</label>
        <button type="button" className={`${styles.button} ${styles.primary}`} disabled={busy || !approved || disabled}
          onClick={() => void publish()}>{busy ? '正在生成…' : '生成并复制链接'}</button>
      </>}
      {!!insights?.tourCount && <details className={styles.shareTours}>
        <summary>收到 {insights.tourCount} 条带看预约</summary>
        <ul>{insights.tours.map(tour => <li key={tourKey(tour)}>
          <strong>{tour.buildings.join('、')}</strong>
          <span>{tourSlotLabels[tour.slot][0]} · {tour.name}</span>
          <span>{tour.contact} · <time dateTime={tour.createdAt}>{expiryFormat.format(Date.parse(tour.createdAt))}</time></span>
        </li>)}</ul>
        {offset < insights.tourCount && <button className={styles.button} type="button" disabled={fetching}
          onClick={() => void refresh(offset)}>查看更多</button>}
      </details>}
      {historyOnly && insights?.tourCount === 0 && <p>暂无带看预约</p>}
      {historyOnly && fetching && !insights && <p role="status">正在读取预约…</p>}
      {readError && <p className={styles.shareError}>暂时无法刷新阅读及预约记录</p>}
      {error && <p className={styles.shareError} role="alert">{error}</p>}
    </section>
  </details>;
}
