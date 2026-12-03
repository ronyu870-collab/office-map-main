export async function loadSubmarketCover(submarket: string, signal: AbortSignal): Promise<Blob | null> {
  try {
    const [{ getSessionFast }, { getImpersonationTargetUserId, withImpersonationHeaders }] = await Promise.all([
      import('@/src/services/Auth'), import('@/src/services/impersonationHeaders'),
    ]);
    const session = await getSessionFast();
    const token = session?.session?.access_token;
    if (!token || signal.aborted) return null;
    const target = getImpersonationTargetUserId();
    const params = new URLSearchParams({ submarket });
    const response = await fetch('/api/map/submarket-cover?' + params, {
      headers: withImpersonationHeaders({ Authorization: 'Bearer ' + token }),
      cache: 'no-store',
      signal,
    });
    if (!response.ok || !/^image\/(webp|jpeg|png)$/.test(response.headers.get('content-type') ?? '')) return null;
    const image = await response.blob();
    const current = await getSessionFast();
    if (signal.aborted || current?.session?.access_token !== token || current?.user?.id !== session.user?.id
      || getImpersonationTargetUserId() !== target) return null;
    return image.size ? image : null;
  } catch {
    return null;
  }
}
