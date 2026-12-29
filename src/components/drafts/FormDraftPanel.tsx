'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/src/components/ui/Button';
import { Dialog, DialogPortalHost } from '@/src/components/ui/Dialog';
import { useDraftRecovery } from '@/src/hooks/useDraftRecovery';
import { useDraftOwner } from '@/src/hooks/useCloudDraft';
import type { OriginalProgress } from '@/src/hooks/useFileFormDraft';
import type { FormDraftController } from '@/src/hooks/useFormDraft';
import { draftIdentity, draftKey } from '@/src/lib/drafts/identity';
import type { FormDraft } from '@/src/lib/drafts/registry';
import type { DraftStatus, DraftSummary } from '@/src/lib/drafts/types';
import { draftStore } from '@/src/lib/drafts/localStore';
import { DraftCenter } from './DraftCenter';
import { DraftSaveStatus } from './DraftSaveStatus';
import { DraftVersionHistory } from './DraftVersionHistory';
import { DraftConflictDialog } from './DraftConflictDialog';
import { DraftRecoveryDialog } from './DraftRecoveryDialog';
import styles from './Drafts.module.css';

const fieldLabels: Record<string, string> = {
  overview: '区域概况', positioning: '市场定位', sources: '研究来源', research: '深度研究',
  headline: '一句话定位', industries: '产业与需求', transport: '交通与通勤', guide: '研究指南',
  demographics: '人口与就业', policies: '政策', insights: '研究观点', profile: '基础资料',
  notes: '备注', remarks: '备注', qRemark: '备注', reason: '填写原因', pasteText: '粘贴原文',
  qOwner: '业主', qProp: '物业费', qQuote: '报价', qFace: '表面租金', qFree: '免租期',
  qVacArea: '空置面积', owner: '业主', property_management: '物业公司', company: '企业名称',
  area_sqm: '租赁面积', face_rent: '表面租金', effective_rent: '有效租金', steps: '租金阶段',
  name: '名称', address: '地址', lng: '经度', lat: '纬度', tower: '楼座', area: '面积',
  rows: '导入行', selected: '勾选项目', corrections: '校对内容', source: '原始文件',
  title: '标题', content: '正文', prompt_body: '开发计划', originals: '原件', caption: '图片说明',
  note: '补充说明', evidence_reference: '依据定位', reasonTag: '反馈原因', assignee: '跟进顾问',
  prompt: '提案需求', audience: '受众', emphasis: '重点', filename: '文件名', reply: '回复',
  values: '表单内容', fields: '填写内容', cells: '单元格', registry: '工商匹配', text: '输入内容',
};

function conflictLabel(title: string, path: string[]) {
  const field = path.findLast(key => Object.hasOwn(fieldLabels, key));
  return field ? title + ' · ' + fieldLabels[field] : title;
}

// Native modal dialogs sit above document.body. Keep recovery in their top layer.
function DraftSurface({ children }: { children: ReactNode }) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  return <div className={styles.status} ref={element => { if (element) setHost(element.closest('dialog')); }}>
    <DialogPortalHost.Provider value={host}>{children}</DialogPortalHost.Provider>
  </div>;
}

export function FormDraftPanel({ draft, children, allowDialog = true }: { draft: FormDraftController & { progress?: OriginalProgress }; children?: ReactNode; allowDialog?: boolean }) {
  const { cloud, progress } = draft;
  const [history, setHistory] = useState(false);
  const [conflict, setConflict] = useState(false);
  const versions = useDraftRecovery(cloud.identity, history, 'active', 'versions');
  if (!cloud.identity) return null;
  const summary = cloud.cloud ?? { ...cloud.identity, id: cloud.identity.draft_id,
    version: 0, status: 'active' as const, updated_at: new Date().toISOString(), conflict_count: 0 };
  return <DraftSurface>
    {cloud.phase !== 'archived' && <DraftSaveStatus state={cloud} onRetry={cloud.retry} onExport={cloud.exportLocal}
      onConflict={() => setConflict(true)} />}
    {!!progress?.count && <div className={styles.status} data-alert={!!progress.failed || !!progress.localOnly}>
      <span role={progress.failed ? 'alert' : 'status'}>原件已上云 {progress.synced}/{progress.count}
        {progress.localOnly ? ' · ' + progress.localOnly + ' 份因大小或格式限制仅能在原设备继续' : ''}
        {progress.failed ? ' · ' + progress.failed + ' 份未能同步，请重试或返回原设备'
          : progress.missing ? ' · 正在找回原件' : progress.synced + progress.localOnly < progress.count ? ' · 等待上传完成' : ''}
      </span>
      {!!progress.failed && <Button size="sm" variant="secondary" onClick={progress.retry}>重试原件</Button>}
    </div>}
    {draft.issue && <span role="alert" className={styles.error}>{draft.issue} <Button size="sm" variant="ghost" onClick={draft.retryInput}>重新核对</Button></span>}
    {draft.offered && <Button size="sm" variant="secondary" onClick={draft.reopen}>继续上次编辑</Button>}
    {!!cloud.cloud && <Button size="sm" variant="ghost" onClick={() => { versions.refresh(); setHistory(true); }}>草稿历史</Button>}
    {children}
    <DraftRecoveryDialog open={allowDialog && draft.showRecovery} draft={summary} title={draft.title} pending={cloud.pending}
      onOpenChange={open => { if (!open) draft.dismiss(); }} onRecover={draft.recover} />
    <DraftConflictDialog open={conflict} onOpenChange={setConflict} data={cloud.data} onResolve={draft.resolve}
      conflicts={cloud.cloud?.conflicts ?? []} fieldName={path => conflictLabel(draft.title, path)} />
    <Dialog open={history} onOpenChange={setHistory} title={draft.title} layer="child" dismissible={!draft.busy}>
      {versions.failed ? <Button onClick={versions.refresh}>重新读取版本</Button> :
        <DraftVersionHistory versions={versions.versions} loading={versions.loading}
          current={cloud.cloud?.status === 'active' ? cloud.cloud.version : undefined}
          onRestore={async version => { await draft.restore(version); setHistory(false); }}
          onLoadMore={versions.loadMoreVersions} loadingMore={versions.loadingMore === 'versions'}
          pageError={versions.pageError === 'versions'} />}
    </Dialog>
  </DraftSurface>;
}

type PickerProps = {
  prefix: FormDraft;
  onSelect: (draftId: string) => void | Promise<void>;
  label?: string;
  disabled?: boolean;
};
export function DraftPicker({ prefix, onSelect, label = '继续草稿', disabled }: PickerProps) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<DraftStatus>('active');
  const [error, setError] = useState(false);
  const owner = useDraftOwner(open && !disabled);
  const identity = owner ? draftIdentity(owner, prefix.module, prefix.draftId) : undefined;
  const page = useDraftRecovery(identity, open, status, 'drafts');
  const [pending, setPending] = useState<DraftSummary[]>([]);
  const starts = prefix.draftId + ':';
  useEffect(() => {
    if (!owner || status !== 'active') return;
    let current = true;
    void draftStore.pending(owner, true).then(keys => Promise.all(keys
      .filter(key => key.organization_id === 'colliers-china' && key.module === prefix.module && key.draft_id.startsWith(starts))
      .map(key => draftStore.read(key)))).then(records => {
        if (!current) return;
        setPending(records.filter(rec => rec.queue.length || (!rec.archive && rec.cloud?.status === 'active')).map(rec => ({
          ...rec.identity, id: rec.cloud?.id ?? draftKey(rec.identity), version: rec.cloud?.version ?? 0,
          updated_at: rec.queue.length ? new Date(rec.updatedAt).toISOString() : rec.cloud!.updated_at, status: 'active', conflict_count: rec.cloud?.conflict_count ?? 0,
        })));
      }).catch(() => { if (current) setError(true); });
    return () => { current = false; };
  }, [owner, prefix.module, starts, status]);
  const remote = page.drafts.filter(item => item.draft_id.startsWith(starts));
  const local = pending.filter(item => item.owner_id === owner && item.module === prefix.module && item.draft_id.startsWith(starts)
    && status === 'active' && !remote.some(row => row.draft_id === item.draft_id));
  const drafts = [...local, ...remote];
  return <DraftSurface>
    <Button size="sm" variant="ghost" disabled={disabled} onClick={() => { page.refresh(); setOpen(true); setError(false); }}>{label}</Button>
    <Dialog open={open} onOpenChange={setOpen} title={prefix.title} layer="child">
      <DraftCenter drafts={drafts} loading={page.loading && !local.length} failed={page.failed && !local.length}
        onRetry={page.refresh} status={status} onStatus={setStatus} label={item =>
          prefix.title + ' · 草稿 ' + (drafts.indexOf(item) + 1) + (item.version === 0 ? '（仅本机）' : '')}
        onLoadMore={page.loadMoreDrafts} loadingMore={page.loadingMore === 'drafts'} pageError={page.pageError === 'drafts'}
        onOpen={item => { void Promise.resolve(onSelect(item.draft_id)).then(() => setOpen(false)).catch(() => setError(true)); }} />
      {error && <p role="alert">未能切换草稿，请先核对本机保存状态。</p>}
    </Dialog>
  </DraftSurface>;
}
