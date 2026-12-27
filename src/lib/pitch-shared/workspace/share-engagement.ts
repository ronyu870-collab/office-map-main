import 'server-only';
import { projectionDenial } from '@/src/lib/server/impersonationGuard';
import { randomBytes } from 'node:crypto';
import { readQueryBody } from '@/src/lib/intelligence/query/httpBody';
import { isQuerySameOrigin } from '@/src/lib/intelligence/query/sameOrigin';
import { shareTelemetrySchema, tourRequestSchema } from '@/src/lib/pitch-v2/client-share';
import { pitchDependencies } from '../data/store';
import { accessShare } from './share-access';
import { pitchSharePath } from './shareLink';

const noStore = { 'Cache-Control': 'private, no-store' };
const empty = (status: number) => new Response(null, { status, headers: noStore });

export async function postShareEngagement(request: Request, shareId: string, kind: 'telemetry' | 'tour-request') {
  if (!pitchSharePath(shareId)) return empty(404);
  if (!isQuerySameOrigin(request) || await projectionDenial(request)) return empty(403);
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) return empty(415);
  try {
    const body = await readQueryBody(request, randomBytes(32), 3500, 2048);
    if (body.rejection) return empty(body.rejection === 'body_too_large' ? 413 : 400);
    let raw: unknown;
    try { raw = JSON.parse(body.text ?? ''); }
    catch { return empty(400); }
    const common = { p_share: shareId.toLowerCase() };
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(4500)]);
    const data = kind === 'telemetry' ? shareTelemetrySchema.safeParse(raw) : tourRequestSchema.safeParse(raw);
    if (!data.success) return empty(400);
    const access = await accessShare(common.p_share, request);
    if (access?.status !== 'ready') return empty(403);
    const { client } = pitchDependencies();
    const rpc = 'visitId' in data.data
      ? client.rpc('pitch_v2_share_telemetry', {
        ...common, p_visit: data.data.visitId, p_request: data.data.requestId, p_page: data.data.page, p_seconds: data.data.seconds,
      })
      : client.rpc('pitch_v2_tour_request', {
        ...common, p_request: data.data.requestId, p_buildings: data.data.buildings, p_slot: data.data.slot,
        p_company: data.data.company ?? null, p_name: data.data.name, p_contact: data.data.contact,
      });
    const { error } = await rpc.abortSignal(signal);
    if (!error) return empty(204);
    if (error.code === 'P0002') return empty(404);
    if (error.code === '42501') return empty(403);
    if (error.code === '22023') return empty(400);
    if (error.code === '23505') return empty(409);
    if (error.code === 'PT429') return empty(429);
    return empty(503);
  } catch {
    return empty(503);
  }
}
