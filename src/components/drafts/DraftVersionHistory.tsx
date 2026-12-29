'use client';

import { useState } from 'react';
import { Button } from '@/src/components/ui/Button';
import type { DraftVersion } from '@/src/lib/drafts/types';
import styles from './Drafts.module.css';

const reasons: Record<string, string> = {
  before_clear: '清空前', before_restart: '上次编辑结束', restart: '重新编辑', created: '首次保存', periodic: '自动快照', before_conflict: '冲突前', before_resolve_conflict: '处理冲突前',
  resolve_conflict: '处理冲突后', before_restore: '恢复前', restore: '恢复后',
  before_archive: '归档前', archive: '停止编辑', before_submit: '提交前',
};
type Props = {
  onLoadMore?: () => void; loadingMore?: boolean; pageError?: boolean;
  versions: DraftVersion[]; current?: number; loading?: boolean;
  onRestore: (version: number) => Promise<unknown>;
};
export function DraftVersionHistory({ versions, current, loading, onRestore, onLoadMore, loadingMore, pageError }: Props) {
  const [selected, setSelected] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const restore = async (version: number) => {
    setBusy(true); setFailed(false);
    try { await onRestore(version); setSelected(undefined); }
    catch { setFailed(true); }
    finally { setBusy(false); }
  };
  return <section className={styles.surface} aria-label="版本历史" aria-busy={loading}>
    <h3>版本历史</h3>
    {loading ? <p className={styles.meta} role="status">正在读取历史版本…</p>
      : !versions.length ? <p className={styles.meta}>首次保存到云端后，这里会显示可恢复的版本。</p>
      : <ol className={styles.rows}>{versions.map(item =>
        <li className={styles.row} key={item.version}>
          <div>
            <strong>版本 {item.version} · {reasons[item.reason] ?? '保存快照'}</strong>
            <time className={styles.meta} dateTime={item.created_at}>{new Date(item.created_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}</time>
            {selected === item.version && <p className={styles.description}>恢复前会保留当前内容。恢复后将生成新版本。</p>}
          </div>
          {current === item.version ? <span className={styles.meta}>当前版本</span> : selected !== item.version
            ? <Button size="sm" variant="secondary" disabled={busy} onClick={() => { setFailed(false); setSelected(item.version); }}>恢复此版</Button>
            : <div className={styles.actions}>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setSelected(undefined); setFailed(false); }}>取消</Button>
              <Button size="sm" loading={busy} loadingLabel="正在恢复" onClick={() => restore(item.version)}>确认恢复</Button>
            </div>}
        </li>)}</ol>}
    {failed && <p role="alert" className={styles.error}>恢复未完成，请先同步当前修改，再重试。</p>}
    {pageError && <p role="alert" className={styles.error}>未能读取更早的版本，请重试。</p>}
    {onLoadMore && !loading && <Button size="sm" variant="secondary" loading={loadingMore}
      loadingLabel="正在读取" onClick={onLoadMore}>查看更早的版本</Button>}
  </section>;
}
