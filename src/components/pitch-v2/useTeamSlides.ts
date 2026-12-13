import { useEffect, useRef, useState } from 'react';
import { isRestrictedTeamSlide, readTeamSlide, teamSlideSkeleton, extractPitchReference, teamSourceError, teamSlidesSchema, type TeamSlide, type TeamSlideSource } from '@/src/lib/pitch-v2/team-slides';
import type { PitchDeck, PitchSlide } from '@/src/lib/pitch-v2/types';
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { auditPitchDeck } from '@/src/lib/pitch-v2/visual-audit';
import { pitchHeaders } from './client';

const path = '/api/intelligence/pitch/v2/team-slides';
const localKey = (account?: string) => 'pitch-v2-team-slides:' + (account ? encodeURIComponent(account) : 'preview');
const offline = [502, 503, 504];

function localSlides(account?: string): TeamSlide[] {
  try {
    const value = teamSlidesSchema.safeParse({ items: JSON.parse(localStorage.getItem(localKey(account)) ?? '[]') });
    return value.success ? value.data.items : [];
  } catch { return []; }
}

async function teamFetch(account: string | undefined, init?: RequestInit, query = '') {
  if (!account || navigator.onLine === false) return;
  try {
    return await withRequestTimeout(init ? 60_000 : 20_000, init?.signal, async signal => {
      const headers = await pitchHeaders();
      signal.throwIfAborted();
      const response = await fetch(path + query, {
        ...init, cache: 'no-store', signal, headers: { ...headers, ...(init?.body !== undefined && { 'Content-Type': 'application/json' }) },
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

export function useTeamSlides(account?: string) {
  const [local, setLocal] = useState<TeamSlide[]>(() => localSlides(account));
  const [remote, setRemote] = useState<TeamSlide[]>([]);
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);
  const sequence = useRef(0);
  const saveAttempt = useRef<{ key: string; id: string }>(null);

  const [displayedAccount, setDisplayedAccount] = useState(account);
  const owner = useRef(account);
  useEffect(() => {
    if (owner.current === account) return;
    owner.current = account;
    sequence.current++;
    saveAttempt.current = null;
    setDisplayedAccount(account);
    setLocal(localSlides(account));
    setRemote([]);
  }, [account]);

  function persist(items: TeamSlide[]) {
    setLocal(items);
    try { localStorage.setItem(localKey(account), JSON.stringify(items)); return true; }
    catch { return false; }
  }

  async function refresh() {
    const request = ++sequence.current;
    const response = await teamFetch(account);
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
    const current = [...new Map([...localSlides(account), ...local].map(item => [item.id, item])).values()];
    const matches = (item: TeamSlide) => JSON.stringify(item.slide) === JSON.stringify(slide);
    const existing = current.find(matches);
    if (existing && account && !navigator.onLine) return '离线暂存本机，联网后可同步到团队';
    if (remote.some(matches)) {
      if (existing) persist(current.filter(item => item.id !== existing.id));
      return '已收藏';
    }
    if (existing && !account) return '已收藏';
    const reference = existing ? existing.referenceProfile : profile;
    const key = JSON.stringify([account, slide, context]);
    if (saveAttempt.current?.key !== key) saveAttempt.current = { key, id: existing?.id ?? crypto.randomUUID() };
    const { id } = saveAttempt.current;
    operation.current = true;
    setBusy(true);
    sequence.current++;
    try {
      const response = await teamFetch(account, { method: 'POST', body: JSON.stringify({ id, slide, source: provenance, ...(reference && { scenario: reference.scenario, themeId: context?.themeId, tags: reference.reference_tags }) }) });
      if (owner.current !== account) return;
      if (!response) {
        if (existing) return '已存本机';
        saveAttempt.current = null;
        if (current.length >= 60) return '本机收藏已满';
        return persist([{ id, slide, canDelete: true, referenceProfile: reference }, ...current]) ? '已存本机' : '仅本页暂存';
      }
      if (!response.ok) {
        if (response.status !== 408) saveAttempt.current = null;
        const error = response.payload;
        return typeof error?.error === 'string' ? error.error : '收藏失败';
      }
      const result = readTeamSlide(response.payload);
      if (!result) return '收藏失败';
      saveAttempt.current = null;
      if (existing) persist(current.filter(item => item.id !== existing.id));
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
      const response = await teamFetch(account, { method: 'DELETE' }, '?id=' + encodeURIComponent(id));
      if (owner.current !== account) return;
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
  return { sync, localIds: local.map(item => item.id), items: displayedAccount === account ? [...remote, ...local] : [], busy, refresh, save, remove };
}
