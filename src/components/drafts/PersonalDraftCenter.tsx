'use client';

import { useState } from 'react';
import { Button } from '@/src/components/ui/Button';
import { Dialog } from '@/src/components/ui/Dialog';
import { useAdminEditProtection } from '@/src/components/admin/AdminEditProtection';
import { useCloudDraft, useDraftOwner } from '@/src/hooks/useCloudDraft';
import { useDraftRecovery } from '@/src/hooks/useDraftRecovery';
import { useDraftCenter } from '@/src/hooks/useDraftCenter';
import { setLeaseResume } from '@/src/app/lease-submission/leaseResume';
import { draftDestination, draftFormFor, draftLabel } from '@/src/lib/drafts/destination';
import { rememberDraft } from '@/src/lib/drafts/resume';
import type { DraftModule } from '@/src/lib/drafts/registry';
import type { DraftStatus, DraftSummary } from '@/src/lib/drafts/types';
import { DraftCenter } from './DraftCenter';
import { isRetainedDraft } from '@/src/lib/drafts/coverage';
import { DraftSaveStatus, downloadDraft } from './DraftSaveStatus';
import { DraftConflictDialog } from './DraftConflictDialog';
import { DraftVersionHistory } from './DraftVersionHistory';
import styles from './Drafts.module.css';

type Close = { onClose: () => void };
type Visit = (item: DraftSummary) => void;

function reviewLabel(item: DraftSummary) {
  const form = draftFormFor(item);
  if (form === 'pitchCalculator') return '找回试算';
  return !form || isRetainedDraft(form) ? '查看存档' : '';
}

function DraftDetails({ item, onReturn, visit, resolve }: {
  item: DraftSummary; onReturn: () => void; visit: Visit; resolve: boolean;
}) {
  const [conflict, setConflict] = useState(resolve);
  const [discarding, setDiscarding] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const cloud = useCloudDraft({ enabled: true, module: item.module, draftId: item.draft_id,
    organizationId: item.organization_id });
  const history = useDraftRecovery(cloud.identity, true, 'active', 'versions');
  // Version metadata can arrive before IndexedDB has adopted the current document.
  // Keep restore and conflict actions unavailable until their base is verified.
  const checking = item.version > 0 && (!cloud.cloud || cloud.cloud.id !== item.id || cloud.cloud.version < item.version);
  const unavailable = checking && (cloud.checkedEmpty || cloud.phase === 'offline' || !navigator.onLine);
  const active = !checking && cloud.cloud?.status === 'active';
  const review = reviewLabel(item);
  const trial = draftFormFor(item) === 'pitchCalculator';
  const values = cloud.data.form as { areaSqm?: unknown; freeMonths?: unknown } | undefined;
  const discard = async () => {
    if (!cloud.archive || pending || !active || cloud.pending || cloud.cloud?.conflict_count) return;
    setPending(true);
    setError('');
    try { await cloud.archive(true); onReturn(); }
    catch { setError('暂时无法弃用，请核对当前版本或重试。'); }
    finally { setPending(false); }
  };
  return <section className={styles.management} aria-label="管理草稿">
    <div className={styles.actions}>
      <Button size="sm" variant="ghost" onClick={onReturn} disabled={pending}>返回列表</Button>
      {active && !review && <Button size="sm" disabled={pending || !!cloud.cloud?.conflict_count}
        onClick={() => visit(cloud.cloud ?? item)}>继续编辑</Button>}
    </div>
    <h3>{draftLabel(item)}</h3>
    {review && <>
      <p className={styles.meta}>{trial ? '草稿仅保留试算数值。若要继续调整，请从原分享链接进入。'
        : '原编辑入口已停用，仍可恢复历史版本或导出草稿。'}</p>
      {trial && active && typeof values?.areaSqm === 'number' && typeof values?.freeMonths === 'number' &&
        <p>面积 {values.areaSqm} 平方米 · 免租 {values.freeMonths} 个月</p>}
      {active && cloud.exportLocal && <Button size="sm" variant="secondary" disabled={pending}
        onClick={() => downloadDraft(cloud.exportLocal!)}>导出草稿</Button>}
    </>}
    {unavailable ? <p role="alert">暂时无法核对当前版本。
      <Button size="sm" variant="secondary" onClick={cloud.retry}>重新核对</Button>
    </p> : (!cloud.ready || (checking && cloud.phase === 'idle')) && <p className={styles.meta} role="status">正在核对草稿状态…</p>}
    <DraftSaveStatus state={cloud} onRetry={cloud.retry} onExport={cloud.exportLocal} onConflict={() => setConflict(true)} />
    <DraftConflictDialog open={!checking && conflict} onOpenChange={setConflict} data={cloud.data}
      conflicts={cloud.cloud?.conflicts ?? []} onResolve={async (id, choice) => {
        if (!cloud.resolve) throw Error('DRAFT_ACCOUNT_CHANGED');
        await cloud.resolve(id, choice);
        history.refresh();
      }} />
    {notice && <p role="status">{notice}</p>}
    {checking ? null : history.failed ? <Button variant="secondary" onClick={history.refresh}>重新读取版本</Button> :
      <DraftVersionHistory versions={history.versions} loading={history.loading} onLoadMore={history.loadMoreVersions}
        loadingMore={history.loadingMore === 'versions'} pageError={history.pageError === 'versions'}
        current={active ? cloud.cloud?.version : undefined} onRestore={async version => {
          if (!cloud.restore || pending) throw Error('DRAFT_SYNC_REQUIRED');
          setPending(true);
          try {
            const next = await cloud.restore(version);
            setNotice('已恢复为版本 ' + next.version + '，原版本仍可找回。');
            setDiscarding(false);
            history.refresh();
          } finally { setPending(false); }
        }} />}
    {active && !cloud.pending && !cloud.cloud?.conflict_count && <div className={styles.actions}>
      {discarding ? <>
        <p className={styles.meta}>弃用后可从「已弃用」恢复历史版本。</p>
        <Button variant="secondary" size="sm" disabled={pending} onClick={() => setDiscarding(false)}>取消</Button>
        <Button variant="danger" size="sm" disabled={pending} onClick={() => void discard()}>确认弃用</Button>
      </> : <Button variant="ghost" size="sm" disabled={pending} onClick={() => setDiscarding(true)}>弃用这份草稿</Button>}
    </div>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </section>;
}

function Workspace({ owner, onClose }: Close & { owner: string }) {
  const [module, setModule] = useState<DraftModule | ''>('');
  const [status, setStatus] = useState<DraftStatus>('active');
  const [conflicts, setConflicts] = useState(false);
  const [detail, setDetail] = useState<{ item: DraftSummary; resolve: boolean }>();
  const [issue, setIssue] = useState('');
  const { requestNavigation } = useAdminEditProtection();
  const page = useDraftCenter(owner, module, status, conflicts);
  const visit: Visit = item => {
    if (item.owner_id !== owner || item.status !== 'active') return;
    void requestNavigation(() => {
      if (!rememberDraft(item)) {
        setIssue('本标签页无法保留跳转信息，请允许浏览器存储后重试。');
        return;
      }
      const form = draftFormFor(item);
      if (form === 'leaseNew' || form === 'leaseEdit') {
        setLeaseResume(owner, form === 'leaseNew' ? item.draft_id : item.draft_id.split(':')[1]);
      }
      const route = draftDestination(item);
      const same = route === location.pathname + location.search;
      if (same) history.replaceState(history.state, '', route + '#my-draft');
      onClose();
      if (same) location.reload();
      else location.assign(route + '#my-draft');
    });
  };
  return <>
    {issue && <p className={styles.error} role="alert">{issue}</p>}
    {detail ? <DraftDetails item={detail.item} resolve={detail.resolve} visit={visit}
      onReturn={() => { setDetail(undefined); page.refresh(); }} /> : <>
      {page.failed && !!page.drafts.length && <p role="alert" className={styles.error}>
        云端列表暂时不可用，当前仅显示本机待同步草稿和保留的超限副本。
        <Button size="sm" variant="ghost" onClick={page.refresh}>重试</Button>
      </p>}
      <DraftCenter module={module} onModule={setModule} status={status} conflicts={conflicts}
        onConflicts={() => { setConflicts(true); setStatus('active'); }}
        onStatus={next => { setStatus(next); setConflicts(false); }}
        drafts={page.drafts} loading={page.loading && !page.drafts.length} failed={page.failed && !page.drafts.length}
        label={draftLabel} actionLabel={item => reviewLabel(item) || '继续编辑'} onRetry={page.refresh} onLoadMore={page.more} loadingMore={page.loadingMore}
        pageError={page.pageError} onInspect={item => setDetail({ item, resolve: false })}
        onOpen={item => {
          if (item.status === 'active' && !item.conflict_count && !reviewLabel(item)) visit(item);
          else setDetail({ item, resolve: !!item.conflict_count });
        }} />
    </>}
  </>;
}

export default function PersonalDraftCenter({ onClose }: Close) {
  const owner = useDraftOwner(true);
  return <Dialog open title="个人草稿中心" size="lg" onOpenChange={open => { if (!open) onClose(); }}
    description="仅显示当前账号可访问的草稿。恢复后仍需核对并手动提交。">
    {owner ? <Workspace owner={owner} key={owner} onClose={onClose} /> :
      <p role="status">请使用本人账号登录并退出模拟模式。</p>}
  </Dialog>;
}
