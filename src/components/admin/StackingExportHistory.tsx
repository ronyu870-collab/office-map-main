'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { getSessionFast } from '@/src/services/Auth';
import { withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import { supabase } from '@/src/services/supabaseClient';
import { formatBeijingTime } from '@/src/lib/time/beijingTime';
import { businessError } from '@/src/components/ui/businessError';
import styles from './AuditLogPage.module.css';

export type StackingQuery = { buildingId: string; userId: string; source: 'history' | 'audit' };
type Building = { id: string; name: string; submarket?: string | null };
type Person = { id: string; name: string; auditIds: string[] };
type Row = {
  id: number | string; actor_id: string; export_format: string; recorded_at: string;
  actor_name?: string; building_name?: string; outcome?: string;
};

const pageSize = 50;
const emptyQuery: StackingQuery = { buildingId: '', userId: '', source: 'history' };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const escapePattern = (text: string) => text.replace(/[\\%_]/g, '\\$&');

function isRecord(row: Row) {
  return row && /^\d{1,20}$/.test(String(row.id)) && typeof row.actor_id === 'string'
    && typeof row.export_format === 'string' && Number.isFinite(Date.parse(row.recorded_at));
}

// Historical evidence is available only through the admin-only per-building endpoint.
// When filtering by actor, follow its cursors until the next match is known.
async function historicalPage(buildingId: string, userIds: string[], before: string, signal: AbortSignal) {
  if (!uuid.test(buildingId)) throw new Error('请填写楼宇名称或完整楼宇 ID。');
  if (userIds.length && !userIds.some(id => uuid.test(id))) throw new Error('无法匹配导出人，请从人员目录选择或填写完整人员 ID。');
  const session = await getSessionFast();
  if (!session?.session.access_token) throw new Error('登录已失效，请重新登录后重试。');
  const headers = withImpersonationHeaders({ Authorization: `Bearer ${session.session.access_token}` });
  const rows: Row[] = [];
  let cursor = before;
  while (true) {
    const params = new URLSearchParams({ export_history: '1' });
    if (cursor) params.set('before', cursor);
    const response = await fetch(`/api/stacking-plan/${buildingId}?${params}`, { headers, signal, cache: 'no-store' });
    const body = await response.json();
    if (!response.ok) throw new Error(businessError({ status: response.status, error: body?.error }, '无法读取导出凭据，请重试。'));
    const page: Row[] = body?.records;
    if (!Array.isArray(page) || !page.every(isRecord) || typeof body.has_next !== 'boolean' || body.error) {
      throw new Error('导出凭据返回不完整，请重试。');
    }
    if (!userIds.length) return { rows: page, hasNext: body.has_next && page.length > 0 };
    rows.push(...page.filter(row => userIds.includes(row.actor_id)));
    if (!body.has_next || rows.length > pageSize) return { rows: rows.slice(0, pageSize), hasNext: rows.length > pageSize };
    const last = page.at(-1)?.id;
    if (last == null || (cursor && BigInt(last) >= BigInt(cursor))) throw new Error('分页位置异常，请重新查询。');
    cursor = String(last);
  }
}

async function auditPage(buildingId: string, userIds: string[], before: string, signal: AbortSignal) {
  let request = supabase.from('audit_logs')
    .select('id,user_id,actor_name,target_id,target_name,occurred_at,created_at,format:details->>format,outcome:details->>outcome,building:details->>target_name')
    .eq('action_type', 'STACKING_PLAN_EXPORT');
  if (buildingId) request = request.eq('target_id', buildingId);
  if (userIds.length) request = request.in('user_id', userIds);
  if (before) request = request.lt('id', before);
  const { data, error } = await request.order('id', { ascending: false }).limit(pageSize + 1).abortSignal(signal);
  if (error || !Array.isArray(data)) throw error;
  return {
    rows: data.slice(0, pageSize).map(row => ({
      id: row.id, actor_id: row.user_id, actor_name: row.actor_name,
      building_name: row.target_name || row.building || row.target_id, recorded_at: row.occurred_at || row.created_at,
      export_format: row.format || '—', outcome: row.outcome,
    })),
    hasNext: data.length > pageSize,
  };
}

function HistoryResults({ query, userOptions, buildingName }: {
  query: StackingQuery; userOptions: Person[]; buildingName: string;
}) {
  const [rows, setRows] = useState<Row[]>([]);
  const [page, setPage] = useState(0);
  const [hasNext, setHasNext] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const cursors = useRef(['']);
  const { userId, buildingId, source } = query;
  const selected = userOptions.find(user => user.auditIds.includes(userId));
  const ids = selected?.auditIds;
  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]);
    async function load() {
      try {
        const fetchPage = source === 'history' ? historicalPage : auditPage;
        const data = await fetchPage(buildingId, ids ?? (userId ? [userId] : []), cursors.current[page], signal);
        if (controller.signal.aborted) return;
        signal.throwIfAborted();
        setRows(data.rows);
        setHasNext(data.hasNext);
        if (data.hasNext) cursors.current[page + 1] = String(data.rows.at(-1)?.id);
      } catch (cause) {
        if (controller.signal.aborted) return;
        setRows([]);
        setHasNext(false);
        setError(businessError(cause, '无法读取叠楼导出记录，请重新查询。'));
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [page, buildingId, userId, ids, source]);

  function go(next: number) {
    setBusy(true);
    setError('');
    setPage(next);
  }

  if (busy) return <p role="status" className={styles.empty}>正在查询导出记录…</p>;
  if (error) return <p role="alert" className={styles.error}>{error}</p>;
  return <section className={styles.results} aria-label="导出记录">
    {!rows.length && <p role="status" className={styles.empty}>{source === 'history' ? '未查到历史导出记录。' : '统一审计中没有符合条件的导出记录。'}</p>}
    {rows.map(row => {
      const actor = userOptions.find(user => user.auditIds.includes(row.actor_id));
      return <dl className={styles.historyRow} key={row.id}>
        <div><dt>楼宇</dt><dd>{row.building_name || buildingName || buildingId}</dd></div>
        <div><dt>导出人</dt><dd>{row.actor_name || actor?.name || row.actor_id}</dd></div>
        <div><dt>时间（北京）</dt><dd><time dateTime={row.recorded_at}>{formatBeijingTime(row.recorded_at)}</time></dd></div>
        <div><dt>格式</dt><dd>{row.export_format.toUpperCase()}{row.outcome === 'failed' && ' · 失败'}</dd></div>
        <div><dt>记录编号</dt><dd>{row.id}</dd></div>
      </dl>;
    })}
    {(page > 0 || hasNext) && <footer className={styles.pagination}>
      <span>第 {page + 1} 页</span>
      <button type="button" className={styles.control} disabled={page === 0} onClick={() => go(page - 1)}>上一页</button>
      <button type="button" className={styles.control} disabled={!hasNext} onClick={() => go(page + 1)}>下一页</button>
    </footer>}
  </section>;
}

export function StackingExportHistory({ query, onChange, userOptions = [], refreshNonce = 0 }: {
  query?: StackingQuery;
  onChange?: (query: StackingQuery) => void;
  userOptions?: Person[];
  refreshNonce?: number;
} = {}) {
  const [local, setLocal] = useState(emptyQuery);
  const current = query ?? local;
  const update = onChange ?? setLocal;
  const { buildingId, userId } = current;
  const source = buildingId ? current.source : 'audit';
  const [selected, setSelected] = useState<Building | null>(null);
  const [building, setBuilding] = useState('');
  const [person, setPerson] = useState('');
  const [choices, setChoices] = useState<Building[]>([]);
  const [requestedActor, setRequestedActor] = useState('');
  const [matches, setMatches] = useState<Person[]>([]);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [searching, setSearching] = useState(false);
  const active = useRef<AbortController | null>(null);
  const peopleList = useId();
  const committed = Boolean(buildingId || userId);
  const buildingLabel = buildingId && selected?.id === buildingId ? selected.name : buildingId;
  const userLabel = userOptions.find(user => user.auditIds.includes(userId))?.name || userId;
  const buildingInput = committed ? buildingLabel : building;
  const personInput = committed ? userLabel : person;

  useEffect(() => () => active.current?.abort(), []);

  function edit(nextBuilding: string, nextPerson: string) {
    active.current?.abort();
    setSearching(false);
    setChoices([]);
    setMatches([]);
    setError('');
    setPerson(nextPerson);
    setBuilding(nextBuilding);
    if (committed) update(emptyQuery);
  }

  function show(site: Building | null, actor: string) {
    setSelected(site);
    setChoices([]);
    setMatches([]);
    setRevision(value => value + 1);
    update({ buildingId: site?.id ?? '', userId: actor, source: site ? current.source : 'audit' });
  }

  async function search() {
    const name = buildingInput.trim();
    const term = personInput.trim().toLowerCase();
    if (!name && !term) { setError('请填写楼宇名称、楼宇 ID 或导出人。'); return; }
    if (committed) { setRevision(value => value + 1); return; }
    setError('');
    const people = userOptions.filter(user => [user.name, ...user.auditIds].some(value => value.toLowerCase().includes(term)));
    const exact = people.filter(user => [user.name, ...user.auditIds].some(value => value.toLowerCase() === term));
    const candidates = exact.length ? exact : people;
    if (term && candidates.length > 1) { setMatches(candidates); return; }
    const actor = term && (candidates[0]?.id || (uuid.test(term) ? term : ''));
    if (term && !actor) { setError('未匹配到导出人，请检查姓名或输入完整人员 ID。'); return; }
    setRequestedActor(actor);
    if (!name) { show(null, actor); return; }
    if (uuid.test(name)) { show({ id: name, name }, actor); return; }
    const controller = new AbortController();
    active.current?.abort();
    active.current = controller;
    setSearching(true);
    try {
      const { data, error } = await supabase.from('buildings').select('id,name,submarket').ilike('name', `%${escapePattern(name)}%`)
        .order('name').limit(21).abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (error || !Array.isArray(data)) throw error;
      if (!data.length) { setError('未找到匹配的楼宇，请修改楼名或使用楼宇 ID。'); return; }
      if (data.length === 1) show(data[0], actor);
      else setChoices(data);
    } catch (cause) {
      if (!controller.signal.aborted) setError(businessError(cause, '楼宇名称暂时无法查询，请重试。'));
    } finally {
      if (!controller.signal.aborted) setSearching(false);
    }
  }

  return <section aria-label="查询叠楼导出记录">
    <p className={styles.healthLine}>按楼名或编号查历史导出凭据。只填写人员时，将跨楼宇查询统一审计。导出授权不代表文件已下载。</p>
    <form className={`${styles.fieldGrid} ${styles.historySearch}`} onSubmit={event => { event.preventDefault(); void search(); }}>
      <label>楼宇名称或 ID<input value={buildingInput} maxLength={200} placeholder="输入楼名或完整编号"
        onChange={event => edit(event.target.value, personInput)} /></label>
      <label>导出人<input value={personInput} list={peopleList} maxLength={320} placeholder="姓名或账号"
        onChange={event => edit(buildingInput, event.target.value)} /></label>
      <datalist id={peopleList}>{userOptions.map(user => <option key={user.id} value={user.name} />)}</datalist>
      <div className={styles.quick}>
        <button className={`${styles.control} ${styles.primary}`} disabled={searching}>{searching ? '查找中…' : '查询历史导出'}</button>
        {(committed || building || person || error) && <button type="button" className={styles.control} onClick={() => edit('', '')}>清除筛选</button>}
      </div>
    </form>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {(choices.length > 0 || matches.length > 0) && <div className={styles.quick}>
      <span>请选择要查询的{choices.length ? '楼宇' : '人员'}{(choices.length || matches.length) > 20 && '（仅显示前 20 项，请细化关键词）'}</span>
      {choices.slice(0, 20).map(site => <button type="button" key={site.id} className={styles.control}
        onClick={() => show(site, requestedActor)}>{site.name} · {site.submarket || site.id}</button>)}
      {matches.slice(0, 20).map(user => <button type="button" key={user.id} className={styles.control}
        onClick={() => edit(buildingInput, user.id)}>{user.name} · {user.auditIds.find(id => id.includes('@')) || user.id}</button>)}
    </div>}
    {buildingId && <div className={styles.modes} role="group" aria-label="导出记录来源">
      <button type="button" aria-pressed={source === 'history'} onClick={() => update({ ...current, source: 'history' })}>历史导出凭据</button>
      <button type="button" aria-pressed={source === 'audit'} onClick={() => update({ ...current, source: 'audit' })}>统一审计记录</button>
    </div>}
    {committed && <HistoryResults key={JSON.stringify([buildingId, userId, source, revision, refreshNonce])}
      query={{ ...current, source }} userOptions={userOptions} buildingName={buildingLabel} />}
  </section>;
}
