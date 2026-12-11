import { pitchSharePath, pitchShareQueryKey } from '@/src/lib/pitch-shared/workspace/shareLink';

import { getLeaseResume } from '../lease-submission/leaseResume';

export function shareDestination(page: '/login' | '/settings?required=1' | '/', search: string, userId?: string) {
  const id = new URLSearchParams(search).get(pitchShareQueryKey);
  const path = pitchSharePath(id);
  if (!id || !path) return page === '/' && getLeaseResume(userId) ? '/lease-submission' : page;
  if (page === '/') return path;
  return `${page}${page.includes('?') ? '&' : '?'}${pitchShareQueryKey}=${encodeURIComponent(id)}`;
}
