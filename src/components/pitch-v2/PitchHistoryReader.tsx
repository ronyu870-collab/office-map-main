'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { z } from 'zod';
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { cloudDraftPayloadSchema, cloudDraftRowSchema, draftOwnerHeader, maxCloudDrafts } from '@/src/lib/pitch-v2/draft-cloud';
import { unpackDraft } from '@/src/lib/pitch-v2/draft-packing';
import type { PitchDraft } from '@/src/lib/pitch-v2/draft-store';
import { presentationPageFromSlide } from '@/src/lib/pitch-v2/presentation';
import { supabase } from '@/src/services/supabaseClient';
import { IMPERSONATION_REQUEST_HEADER, IMPERSONATION_SESSION_HEADER, withImpersonationHeaders } from '@/src/services/impersonationHeaders';
import { SlideFrame } from './SlideFrame';
import styles from './history.module.css';

type Scope = { owner: string; sessionId: string };
type Collection = 'drafts' | 'projects';
type Entry = { id: string; title: string; updated: string; version: number; organization?: string };
const draftIndex = z.object({ organizationId: z.string(), items: cloudDraftRowSchema.extend({ title: z.string() }).array().max(maxCloudDrafts) });
const project = z.object({ id: z.uuid(), title: z.string(), updated_at: cloudDraftRowSchema.shape.updated_at, version: z.number().int().positive() });
const projectIndex = z.object({ items: project.array().max(50), next: z.uuid().nullable() });
const pageInfo = z.object({ id: z.uuid(), title: z.string() });
const projectDetail = z.object({ project, pages: pageInfo.array(),
  page: pageInfo.extend({ image: z.string().regex(/^data:image\/webp;base64,[\w+/]+=*$/) }).nullable() });
const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai' });

// Intentionally separate from the editor transport and createPitchDraftStore:
// there is no local recovery, cloud reconciliation, or method override here.
async function read(scope: Scope, collection: Collection, params: URLSearchParams, parent: AbortSignal) {
  function requireScope() {
    const headers = withImpersonationHeaders();
    if (headers.get(IMPERSONATION_REQUEST_HEADER) !== scope.owner || headers.get(IMPERSONATION_SESSION_HEADER) !== scope.sessionId) {
      throw new Error('HISTORY_CHANGED');
    }
    return headers;
  }
  return withRequestTimeout(30_000, parent, async signal => {
    requireScope();
    const { data: { session }, error } = await supabase.auth.getSession();
    if (error || !session) throw new Error('HISTORY_DENIED');
    const headers = requireScope();
    headers.set('Authorization', 'Bearer ' + session.access_token);
    if (collection === 'drafts') headers.set(draftOwnerHeader, scope.owner);
    signal.throwIfAborted();
    const response = await fetch('/api/intelligence/pitch/v2/' + collection + (params.size ? '?' + params : ''),
      { headers, method: 'GET', cache: 'no-store', signal });
    if (!response.ok) throw new Error(response.status === 403 || response.status === 401 ? 'HISTORY_DENIED' : 'HISTORY_UNAVAILABLE');
    const body = await response.json();
    requireScope();
    return body;
  });
}

function failure(reason: unknown) {
  if (reason instanceof Error && ['HISTORY_CHANGED', 'HISTORY_DENIED'].includes(reason.message)) {
    return '当前模拟身份或资料权限已变化，请重新核对。';
  }
  return '暂时无法读取这份云端内容，请重试。';
}
function Retry({ message, retry }: { message: string; retry: () => void }) {
  return <p role="alert">{message} <button type="button" onClick={retry}>重新读取</button></p>;
}

export function PitchHistoryReader(scope: Scope) {
  const [collection, setCollection] = useState<Collection>('drafts');
  return <main className={styles.reader}>
    <header>
      <h1>PPT Studio</h1>
      <nav aria-label="提案来源">
        <button type="button" aria-pressed={collection === 'drafts'} onClick={() => setCollection('drafts')}>云端草稿</button>
        <button type="button" aria-pressed={collection === 'projects'} onClick={() => setCollection('projects')}>项目</button>
      </nav>
      <Link href="/" prefetch={false}><ArrowLeft size={16} aria-hidden />返回主页</Link>
    </header>
    <CollectionView key={collection} {...scope} collection={collection} />
  </main>;
}

function CollectionView({ owner, sessionId, collection }: Scope & { collection: Collection }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [selected, setSelected] = useState<string>();
  const [query, setQuery] = useState('');
  const [next, setNext] = useState<string | null>();
  const [cursor, setCursor] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    async function list() {
      const scope = { owner, sessionId };
      let items: Entry[];
      let more: string | null = null;
      if (collection === 'drafts') {
        const index = draftIndex.parse(await read(scope, collection, new URLSearchParams(), controller.signal));
        items = index.items.map(item => ({ id: item.draft_id, title: item.title, updated: item.updated_at,
          version: item.revision, organization: index.organizationId }));
      } else {
        const params = new URLSearchParams({ action: 'list_projects' });
        if (cursor) params.set('before', cursor);
        const index = projectIndex.parse(await read(scope, collection, params, controller.signal));
        items = index.items.map(item => ({ id: item.id, title: item.title, updated: item.updated_at, version: item.version }));
        more = index.next;
      }
      if (controller.signal.aborted) return;
      setEntries(previous => cursor ? [...previous, ...items] : items);
      setSelected(previous => previous ?? items[0]?.id);
      setNext(more);
    }
    void list().catch(reason => { if (!controller.signal.aborted) setError(failure(reason)); });
    return () => controller.abort();
  }, [owner, sessionId, collection, cursor, attempt]);
  const visible = entries.filter(entry => entry.title.toLowerCase().includes(query.trim().toLowerCase()));
  const current = visible.find(entry => entry.id === selected) ?? visible[0];
  return <div className={styles.body}>
    <aside aria-label={collection === 'drafts' ? '云端草稿列表' : '项目列表'}>
      <label><Search size={16} aria-hidden /><input type="search" value={query} aria-label="按标题筛选" placeholder="按标题筛选"
        onChange={event => setQuery(event.target.value)} /></label>
      <div className={styles.list}>
        {visible.map(item => <button key={item.id} type="button" aria-current={current?.id === item.id || undefined}
          onClick={() => setSelected(item.id)}>
          <strong>{item.title}</strong><time dateTime={item.updated}>{dateFormat.format(new Date(item.updated))}</time>
        </button>)}
        {next && <button type="button" onClick={() => { setNext(undefined); setCursor(next); }}>查看更多项目</button>}
        {error && <Retry message={error} retry={() => { setError(''); setAttempt(value => value + 1); }} />}
      </div>
      <p>仅读取云端内容。员工浏览器中尚未同步的草稿不会出现在这里。</p>
    </aside>
    <section aria-label="提案预览" className={styles.detail}>
      {current ? <HistoryDetail key={current.id} owner={owner} sessionId={sessionId} item={current} />
        : <p role="status">{error ? '未能加载列表。' : next === undefined ? '正在读取…' : query ? '没有匹配的标题。'
          : collection === 'drafts' ? '这位员工暂无云端草稿。' : '这位员工暂无可查看的项目。'}</p>}
    </section>
  </div>;
}

function HistoryDetail({ owner, sessionId, item }: Scope & { item: Entry }) {
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<PitchDraft>();
  const [detail, setDetail] = useState<z.infer<typeof projectDetail>>();
  const requestPage = item.organization ? 1 : page;
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const scope = { owner, sessionId };
      if (item.organization) {
        const params = new URLSearchParams({ id: item.id, organizationId: item.organization });
        const data = await read(scope, 'drafts', params, controller.signal);
        if (!data?.item || data.organizationId !== item.organization) throw new Error('HISTORY_DENIED');
        const row = cloudDraftPayloadSchema.parse({ ...data.item, payload: await unpackDraft(data.item.payload) });
        if (row.draft_id !== item.id) throw new Error('HISTORY_CHANGED');
        if (!controller.signal.aborted) setDraft(row.payload);
      } else {
        const params = new URLSearchParams({ action: 'get_project', projectId: item.id,
          page: String(requestPage), version: String(item.version) });
        const data = projectDetail.parse(await read(scope, 'projects', params, controller.signal));
        if (data.project.id !== item.id || data.project.version !== item.version ||
          data.pages[requestPage - 1]?.id !== data.page?.id || (!data.page && (data.pages.length || requestPage !== 1))) {
          throw new Error('HISTORY_CHANGED');
        }
        if (!controller.signal.aborted) setDetail(data);
      }
    }
    void load().catch(reason => { if (!controller.signal.aborted) setError(failure(reason)); });
    return () => controller.abort();
  }, [owner, sessionId, item, requestPage, attempt]);
  const pages = draft?.deck?.slides ?? detail?.pages ?? [];
  function change(value: number) {
    setDetail(previous => previous && { ...previous, page: null });
    setError('');
    setPage(value);
  }
  let content: ReactNode;
  if (error) content = <Retry message={error} retry={() => { setError(''); setAttempt(value => value + 1); }} />;
  else if (draft) content = <DraftView draft={draft} page={page} />;
  else if (detail?.page) content = (
    // eslint-disable-next-line @next/next/no-img-element -- the server returns an inline WebP of the saved page only.
    <img className={styles.preview} src={detail.page.image} alt={detail.page.title} />
  );
  else content = <p role="status">{detail && !pages.length ? '项目中暂无幻灯片。' : '正在读取…'}</p>;
  return <>
    <h2>{draft?.title ?? item.title}</h2>
    {pages.length > 0 && <nav aria-label="幻灯片翻页">
      <button type="button" aria-label="上一页" disabled={page <= 1} onClick={() => change(page - 1)}><ChevronLeft aria-hidden /></button>
      <select aria-label="选择幻灯片" value={page} onChange={event => change(Number(event.target.value))}>
        {pages.map((slide, i) => <option key={slide.id} value={i + 1}>{i + 1} / {pages.length}　{slide.title}</option>)}
      </select>
      <button type="button" aria-label="下一页" disabled={page >= pages.length} onClick={() => change(page + 1)}><ChevronRight aria-hidden /></button>
    </nav>}
    {content}
  </>;
}

function DraftView({ draft, page }: { draft: PitchDraft; page: number }) {
  return <>
    {draft.deck && draft.deck.slides.length > 0 &&
      <SlideFrame page={presentationPageFromSlide(draft.deck, page - 1)} fullWidth />}
    <details open={!draft.deck}>
      <summary>提案需求与大纲</summary>
      <p>{draft.prompt || '尚未填写提案需求。'}</p>
      {draft.audience && <p>面向 {draft.audience}</p>}
      {draft.emphasis && <p>{draft.emphasis}</p>}
      {draft.attachments?.length ? <p>附件　{draft.attachments.map(item => item.name).join('、')}</p> : null}
      {draft.plan && <><p>{draft.plan.clientSummary}</p><ol>{draft.plan.slides.map(slide =>
        <li key={slide.id}><strong>{slide.title}</strong><p>{slide.purpose}</p></li>)}</ol></>}
    </details>
  </>;
}
