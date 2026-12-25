import * as React from 'react';
import { missing, type Building } from './model';
import s from './backfill.module.css';

export type Progress = Record<string, {
  draftBy?: string; draftAt?: string; submittedBy?: string; submittedAt?: string;
}>;
const time = (value?: string) => value ? new Date(value).toLocaleString('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
}) : '—';

export function ProgressView({ rows, progress, refresh }: {
  rows: Building[]; progress: Progress; refresh: () => void;
}) {
  const [person, setPerson] = React.useState('');
  const [filter, setFilter] = React.useState('');
  const [search, setSearch] = React.useState('');
  const list = rows.flatMap((b) => {
    const p = progress[b.id];
    if (!missing(b) && !p) return [];
    const state = p?.draftAt ? '草稿未提交' : p?.submittedAt ? '已提交' : '未开始';
    const who = p?.draftBy || p?.submittedBy || b.assignee || '未分配';
    return [{ b, p, state, who, at: p?.draftAt || p?.submittedAt }];
  }).sort((a, b) =>
    (Date.parse(b.at || '') || 0) - (Date.parse(a.at || '') || 0)
    || a.who.localeCompare(b.who, 'zh-CN')
    || a.b.name.localeCompare(b.b.name, 'zh-CN'));
  const matched = list.filter(({ b, who }) => (!person || who === person) && b.name.includes(search.trim()));
  const visible = matched.filter((r) => !filter || r.state === filter);
  return <>
    <div className={s.filters}>
      <select aria-label="填报人" value={person} onChange={(e) => setPerson(e.target.value)}>
        <option value="">全部填报人</option>
        {[...new Set(list.map((r) => r.who))].sort((a,b) => a.localeCompare(b,'zh-CN')).map((v) =>
          <option key={v}>{v}</option>)}
      </select>
      <input type="search" value={search} placeholder="搜索楼宇" aria-label="搜索进度楼宇"
        onChange={(e) => setSearch(e.target.value)} />
      <button onClick={refresh}>刷新进度</button>
    </div>
    <div className={s.filters}>
      {['', '未开始', '草稿未提交', '已提交'].map((v) =>
        <button key={v} aria-pressed={filter===v} onClick={() => setFilter(v)}>
          {v || '全部'} {matched.filter((r) => !v || r.state === v).length}
        </button>)}
    </div>
    <div className={s.scroll}>
      {!visible.length ? <div className={s.empty}>没有符合条件的补录楼宇</div> :
        <table className={s.progress} aria-label="补录进度">
          <thead><tr><th>楼宇</th><th>填报人 / 负责人</th><th>补录状态</th><th>最后更新</th></tr></thead>
          <tbody>{visible.map(({ b, who, state, at, p }) =>
            <tr key={b.id}>
              <td>{b.name}</td><td>{who}</td>
              <td data-state={state}>{state}{state === '已提交' && missing(b) ? ' · 仍缺项' : ''}
                {p?.draftAt && p.submittedAt && <small>上次提交　{p.submittedBy}　{time(p.submittedAt)}</small>}
              </td>
              <td>{time(at)}</td>
            </tr>)}</tbody>
        </table>}
    </div>
  </>;
}
