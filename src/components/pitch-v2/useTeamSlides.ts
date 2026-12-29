import { formDraft } from '@/src/lib/drafts/registry';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { useDraftOwner } from '@/src/hooks/useCloudDraft';
import { useEffect, useRef, useState } from 'react';
import { isRestrictedTeamSlide, readTeamSlide, teamSlideSkeleton, extractPitchReference, teamSourceError, teamSlidesSchema, type TeamSlide, type TeamSlideSource } from '@/src/lib/pitch-v2/team-slides';
import type { PitchDeck, PitchSlide } from '@/src/lib/pitch-v2/types';
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { auditPitchDeck } from '@/src/lib/pitch-v2/visual-audit';
import { pitchHeaders } from './client';

const path = '/api/intelligence/pitch/v2/team-slides';
const defaultTeam = 'colliers-china';
const localKey = (account?: string) => 'pitch-v2-team-slides:' + (account ? encodeURIComponent(account) : 'preview');
const offline = [502, 503, 504];

function localSlides(account?: string): TeamSlide[] {
  try {
    const value = teamSlidesSchema.safeParse({ items: JSON.parse(localStorage.getItem(localKey(account)) ?? '[]') });
    return value.success ? value.data.items : [];
  } catch { return []; }
}

async function teamFetch(account: string | undefined, organizationId?: string, init?: RequestInit, query = '') {
  if (!account || navigator.onLine === false) return;
  try {
    return await withRequestTimeout(init ? 60_000 : 20_000, init?.signal, async signal => {
      const headers = await pitchHeaders();
      signal.throwIfAborted();
      const response = await fetch(path + query, {
        ...init, cache: 'no-store', signal, headers: { ...headers, 'x-pitch-draft-owner': account,
          'x-pitch-draft-org': organizationId ?? defaultTeam,
          ...(init?.body !== undefined && { 'Content-Type': 'application/json' }) },
      });
      if (offline.includes(response.status)) return;
      return { ok: response.ok, status: response.status, payload: await response.json().catch(() => null) };
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      return { ok: false, status: 408, payload: { error: error.message } };
    }
  }
}

export function useTeamSlides(account?: string, organizationId?: string, recovering = false) {
  // The original app stored team layouts under the account alone. Keep that
  // key for the original organization and isolate every other workspace.
  const scope = account && organizationId && organizationId !== defaultTeam ? account + '/' + organizationId : account;
  const [local, setLocal] = useState<TeamSlide[]>(() => localSlides(scope));
  const [editing, setEditing] = useState(recovering);
  const [remote, setRemote] = useState<TeamSlide[]>([]);
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);
  const sequence = useRef(0);
  const saveAttempt = useRef<{ key: string; id: string }>(null);

  const [displayedAccount, setDisplayedAccount] = useState(scope);
  const owner = useRef(scope);
  useEffect(() => {
    if (owner.current === scope) return;
    owner.current = scope;
    sequence.current++;
    saveAttempt.current = null;
    setEditing(false);
    setDisplayedAccount(scope);
    setLocal(localSlides(scope));
    setRemote([]);
  }, [scope]);

  function persist(items: TeamSlide[]) {
    setLocal(items);
    try { localStorage.setItem(localKey(scope), JSON.stringify(items)); return true; }
    catch { return false; }
  }

  const ownerId = useDraftOwner(!!account);
  // Only reusable layout skeletons enter the private recovery queue. Neither
  // customer content nor team publication approval is recovered or replayed.
  const draft = useFormDraft({
    form: formDraft('pitchExample', 'pending'), organizationId,
    enabled: !!account && account === ownerId && displayedAccount === scope && editing,
    value: { items: local }, dirty: editing && local.length > 0, matchLoaded: true,
    onRecover: value => {
      const recovered = teamSlidesSchema.parse(value).items;
      const merged = [...new Map([...localSlides(scope), ...local, ...recovered].map(item => [item.id, item])).values()];
      if (merged.length > 60) throw new Error('待同步的范例页超过 60 页，请先处理已有内容。');
      persist(merged);
    },
  });

  async function refresh() {
    setEditing(true);
    const request = ++sequence.current;
    const response = await teamFetch(account, organizationId);
    if (sequence.current !== request) return;
    const value = response?.ok ? teamSlidesSchema.safeParse(response.payload) : undefined;
    if (sequence.current === request) setRemote(value?.success ? value.data.items : []);
  }

  async function save(source: PitchSlide, provenance?: TeamSlideSource, context?: Pick<PitchDeck, 'scenario' | 'themeId'>) {
    if (operation.current) return;
    if (isRestrictedTeamSlide(source, provenance)) return teamSourceError;
    const slide = teamSlideSkeleton(source);
    const profile = context?.scenario && !auditPitchDeck({ ...context, title: source.title, slides: [source] }).length
      ? extractPitchReference(source, context.scenario, 100) : undefined;
    if (!slide) return '请补全页面';
    const current = [...new Map([...localSlides(scope), ...local].map(item => [item.id, item])).values()];
    const matches = (item: TeamSlide) => JSON.stringify(item.slide) === JSON.stringify(slide);
    const existing = current.find(matches);
    if (existing && account && !navigator.onLine) return '离线暂存本机，联网后可同步到团队';
    if (remote.some(matches)) {
      if (existing) persist(current.filter(item => item.id !== existing.id));
      return '已收藏';
    }
    if (existing && !account) return '已收藏';
    const reference = existing ? existing.referenceProfile : profile;
    const key = JSON.stringify([scope, slide, context]);
    if (saveAttempt.current?.key !== key) saveAttempt.current = { key, id: existing?.id ?? crypto.randomUUID() };
    const { id } = saveAttempt.current;
    setEditing(true);
    const pendingItem = { id, slide, canDelete: true, referenceProfile: reference };
    // Preserve the same operation before issuing the request. A missing reply
    // can then be checked and retried without adding another team example.
    const staged = account && account === ownerId && !existing && current.length < 60;
    const durable = staged && persist([pendingItem, ...current]);
    operation.current = true;
    setBusy(true);
    sequence.current++;
    try {
      const response = await teamFetch(account, organizationId, { method: 'POST', body: JSON.stringify({ id, slide, source: provenance, ...(reference && { scenario: reference.scenario, themeId: context?.themeId, tags: reference.reference_tags }) }) });
      if (owner.current !== scope) return;
      if (!response) {
        if (existing) return '已存本机';
        saveAttempt.current = null;
        if (current.length >= 60) return '本机收藏已满';
        return (staged ? durable : persist([pendingItem, ...current])) ? '已存本机' : '仅本页暂存';
      }
      if (!response.ok) {
        if (response.status !== 408) saveAttempt.current = null;
        const error = response.payload;
        return typeof error?.error === 'string' ? error.error : '收藏失败';
      }
      const result = readTeamSlide(response.payload);
      if (!result) return '收藏失败';
      saveAttempt.current = null;
      if (staged || existing) persist(current.filter(item => item.id !== id));
      setRemote(items => [result, ...items.filter(item => item.id !== id)]);
      return '已收藏';
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (operation.current) return;
    if (local.some(item => item.id === id)) {
      persist(local.filter(item => item.id !== id));
      return '已删除';
    }
    operation.current = true;
    setBusy(true);
    sequence.current++;
    try {
      const response = await teamFetch(account, organizationId, { method: 'DELETE' }, '?id=' + encodeURIComponent(id));
      if (owner.current !== scope) return;
      if (!response?.ok) return response?.status === 403 ? '没有删除权限'
        : response?.status === 408 && typeof response.payload?.error === 'string' ? response.payload.error : '删除失败';
      setRemote(items => items.filter(item => item.id !== id));
      return '已删除';
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  const sync = account ? (id: string) => {
    const item = local.find(entry => entry.id === id);
    return item ? save(item.slide) : Promise.resolve(undefined);
  } : undefined;
  return { draft, sync, localIds: local.map(item => item.id), items: displayedAccount === scope ? [...remote, ...local] : [], busy, refresh, save, remove };
}
