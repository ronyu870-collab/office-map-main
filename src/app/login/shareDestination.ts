import { pitchSharePath, pitchShareQueryKey } from '@/src/lib/pitch/workspace/shareLink';

export function shareDestination(page: '/login' | '/settings?required=1' | '/', search: string) {
  const id = new URLSearchParams(search).get(pitchShareQueryKey);
  const path = pitchSharePath(id);
  if (!id || !path) return page;
  if (page === '/') return path;
  return `${page}${page.includes('?') ? '&' : '?'}${pitchShareQueryKey}=${encodeURIComponent(id)}`;
}
