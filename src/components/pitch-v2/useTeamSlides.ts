import { useRef, useState } from 'react';
import { isRestrictedTeamSlide, reusablePitchSlide, teamSourceError, teamSlideSchema, teamSlidesSchema, type TeamSlide, type TeamSlideSource } from '@/src/lib/pitch-v2/team-slides';
import type { PitchSlide } from '@/src/lib/pitch-v2/types';
import { pitchHeaders } from './client';

const path = '/api/intelligence/pitch/v2/team-slides';
const localKey = (account?: string) => 'pitch-v2-team-slides:' + (account ? encodeURIComponent(account) : 'preview');
const offline = [401, 502, 503, 504];

function localSlides(account?: string): TeamSlide[] {
  try {
    const value = teamSlidesSchema.safeParse({ items: JSON.parse(localStorage.getItem(localKey(account)) ?? '[]') });
    return value.success ? value.data.items.filter(item => !isRestrictedTeamSlide(item.slide)) : [];
  } catch { return []; }
}

async function teamFetch(account: string | undefined, init?: RequestInit, query = ''): Promise<Response | undefined> {
  if (!account || navigator.onLine === false) return;
  try {
    const headers = await pitchHeaders();
    const response = await fetch(path + query, {
      ...init, cache: 'no-store', headers: { ...headers, ...(init?.body !== undefined && { 'Content-Type': 'application/json' }) },
    });
    if (offline.includes(response.status)) return;
    return response;
  } catch { return undefined; }
}

export function useTeamSlides(account?: string) {
  const [local, setLocal] = useState<TeamSlide[]>(() => localSlides(account));
  const [remote, setRemote] = useState<TeamSlide[]>([]);
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);
  const sequence = useRef(0);

  function persist(items: TeamSlide[]) {
    setLocal(items);
    try { localStorage.setItem(localKey(account), JSON.stringify(items)); return true; }
    catch { return false; }
  }

  async function refresh() {
    const request = ++sequence.current;
    const response = await teamFetch(account);
    if (sequence.current !== request) return;
    const value = response?.ok ? teamSlidesSchema.safeParse(await response.json().catch(() => null)) : undefined;
    if (sequence.current === request) setRemote(value?.success ? value.data.items : []);
  }

  async function save(source: PitchSlide, provenance?: TeamSlideSource) {
    if (operation.current) return;
    if (isRestrictedTeamSlide(source, provenance)) return teamSourceError;
    const slide = reusablePitchSlide(source);
    if (!slide) return '请补全页面';
    const current = [...new Map([...localSlides(account), ...local].map(item => [item.id, item])).values()];
    if ([...remote, ...current].some(item => JSON.stringify(item.slide) === JSON.stringify(slide))) return '已收藏';
    const id = crypto.randomUUID();
    operation.current = true;
    setBusy(true);
    sequence.current++;
    try {
      const response = await teamFetch(account, { method: 'POST', body: JSON.stringify({ id, slide, source: provenance }) });
      if (!response) {
        if (current.length >= 60) return '本机收藏已满';
        return persist([{ id, slide, canDelete: true }, ...current]) ? '已存本机' : '仅本页暂存';
      }
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        return typeof error?.error === 'string' ? error.error : '收藏失败';
      }
      const result = teamSlideSchema.safeParse(await response.json().catch(() => null));
      if (!result.success) return '收藏失败';
      setRemote(items => [result.data, ...items.filter(item => item.id !== id)]);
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
      if (!response?.ok) return response?.status === 403 ? '没有删除权限' : '删除失败';
      setRemote(items => items.filter(item => item.id !== id));
      return '已删除';
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  return { items: [...remote, ...local], busy, refresh, save, remove };
}
