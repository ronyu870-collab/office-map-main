import { randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { readQueryBody } from '@/src/lib/intelligence/query/httpBody';
import { isQuerySameOrigin } from '@/src/lib/intelligence/query/sameOrigin';
import { accessShare, shareCookie } from '@/src/lib/pitch-shared/workspace/share-access';
import { pitchSharePath } from '@/src/lib/pitch-shared/workspace/shareLink';

const attempts = new Map<string, { count: number; until: number }>();
const empty = (status: number) => new NextResponse(null, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function POST(request: Request, { params }: { params: Promise<{ shareId: string }> }) {
  const id = (await params).shareId.toLowerCase();
  if (!pitchSharePath(id) || !isQuerySameOrigin(request) || !request.headers.get('content-type')?.startsWith('application/json')) return empty(403);
  try {
    const body = await readQueryBody(request, randomBytes(32), 3500, 1024);
    const password = !body.rejection && JSON.parse(body.text ?? '{}').password;
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) return empty(400);
    const now = Date.now();
    for (const [key, entry] of attempts) if (entry.until <= now) attempts.delete(key);
    const limit = attempts.get(id) ?? { count: 0, until: now + 60_000 };
    if (++limit.count > 8 || attempts.size >= 4096) return empty(429);
    attempts.set(id, limit);
    const result = await accessShare(id, request, password);
    if (result?.status !== 'unlocked') return empty(403);
    attempts.delete(id);
    const response = empty(204);
    response.cookies.set(shareCookie(id), result.value, { httpOnly: true, sameSite: 'strict', secure: new URL(request.url).protocol === 'https:',
      path: '/', expires: new Date(Number(result.expires)) });
    return response;
  } catch (error) { return empty(error instanceof SyntaxError ? 400 : 503); }
}
