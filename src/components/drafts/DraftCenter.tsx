'use client';

import { Button } from '@/src/components/ui/Button';
import { DRAFT_MODULES, type DraftModule } from '@/src/lib/drafts/registry';
import type { DraftStatus, DraftSummary } from '@/src/lib/drafts/types';
import styles from './Drafts.module.css';

const statuses = { active: '编辑中', archived: '已归档', discarded: '已弃用', submitted: '已提交' } as const;
type Props = {
  module?: DraftModule | ''; onModule?: (module: DraftModule | '') => void;
  conflicts?: boolean; onConflicts?: (only: boolean) => void; onInspect?: (item: DraftSummary) => void;
  onLoadMore?: () => void; loadingMore?: boolean; pageError?: boolean;
  drafts: DraftSummary[]; status: DraftStatus; onStatus: (status: DraftStatus) => void;
  actionLabel?: (draft: DraftSummary) => string;
  onOpen: (draft: DraftSummary) => void; label?: (draft: DraftSummary) => string;
  loading?: boolean; failed?: boolean; onRetry: () => void;
};
export function DraftCenter({ drafts, status, onStatus, onOpen, actionLabel, label, module, onModule, conflicts, onConflicts, onInspect, loading, failed, onRetry, onLoadMore, loadingMore, pageError }: Props) {
  return <section className={styles.surface} aria-label="草稿中心" aria-busy={loading}>
    {onModule ? <label className={styles.module}>
      <span>业务模块</span>
      <select value={module} onChange={event => onModule(event.target.value as DraftModule | '')}>
        <option value="">全部模块</option>
        {Object.entries(DRAFT_MODULES).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select>
    </label> : <h3>草稿中心</h3>}
    <div className={styles.filters} role="group" aria-label="草稿状态">
      {onConflicts && <Button size="sm" variant={status === 'active' && !conflicts ? 'primary' : 'secondary'}
        aria-pressed={status === 'active' && !conflicts} onClick={() => onStatus('active')}>未提交</Button>}
      {onConflicts && <Button size="sm" variant={conflicts ? 'primary' : 'secondary'}
        aria-pressed={!!conflicts} onClick={() => onConflicts(true)}>有冲突</Button>}
      {(Object.keys(statuses) as DraftStatus[]).filter(value => value !== 'active' || !onConflicts).map(value =>
        <Button key={value} size="sm" variant={value === status ? 'primary' : 'secondary'}
          aria-pressed={value === status} onClick={() => onStatus(value)}>{statuses[value]}</Button>)}
    </div>
    {loading ? <p className={styles.meta} role="status">正在读取草稿…</p>
      : failed ? <div className={styles.status}><span role="alert">未能读取云端草稿。</span>
        <Button size="sm" variant="secondary" onClick={onRetry}>重试</Button></div>
      : drafts.length === 0 ? <p className={styles.meta}>{conflicts ? '没有需要处理的草稿冲突。' : '这里还没有' + statuses[status] + '的草稿。'}</p>
      : <ul className={styles.rows}>{drafts.map(item => <li key={item.id} className={styles.row}>
        <div>
          {onModule && <span className={styles.moduleName}>{DRAFT_MODULES[item.module]}</span>}
          <strong>{label?.(item) || DRAFT_MODULES[item.module] + ' · ' + item.draft_id}</strong>
          <span className={styles.meta}>{item.version > 0 && '版本 ' + item.version + ' · '}<time dateTime={item.updated_at}>{new Date(item.updated_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}</time>
            {item.conflict_count > 0 && ' · ' + item.conflict_count + ' 处冲突'}</span>
        </div>
        <div className={styles.actions}>
          {onInspect && item.status === 'active' && <Button size="sm" variant="ghost" onClick={() => onInspect(item)}>版本与管理</Button>}
          <Button size="sm" variant="secondary" onClick={() => onOpen(item)}>
            {item.status === 'active' ? (onInspect && item.conflict_count > 0 ? '处理冲突' : actionLabel?.(item) ?? '继续编辑') : '查看历史'}
          </Button>
        </div>
      </li>)}</ul>}
    {pageError && <p role="alert" className={styles.error}>未能读取更早的草稿，请重试。</p>}
    {onLoadMore && !loading && <Button size="sm" variant="secondary" loading={loadingMore}
      loadingLabel="正在读取" onClick={onLoadMore}>查看更早的草稿</Button>}
  </section>;
}
