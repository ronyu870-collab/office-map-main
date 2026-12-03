import { createHash, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';

export const DAILY_TASK = 'ai-audit-daily';
export const dailyInput = z.strictObject({ day: z.iso.date() });
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const claimed = z.strictObject({ state: z.literal('claimed'), id: z.uuid(), capturedAt: z.iso.datetime({ offset: true }),
  counts: z.strictObject({ succeeded: count, failed: count, denied: count, cancelled: count, meanDurationMs: count.nullable() }) });
const state = z.discriminatedUnion('state', [claimed, z.strictObject({ state: z.literal('busy') }),
  z.strictObject({ state: z.literal('delivered') }), z.strictObject({ state: z.literal('released') })]);
const otlpReply = z.strictObject({ partialSuccess: z.strictObject({
  rejectedSpans: z.union([z.literal('0'), z.literal(0)]).optional(), errorMessage: z.string().optional(),
}).optional() });
type Env = Readonly<Record<string, string | undefined>>;

export function serviceUrl(value: string | undefined) {
  if (!value) throw new Error('OPS_MISSING_ENDPOINT');
  const url = new URL(value);
  const loopback = ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:') || url.username || url.password || url.search || url.hash)
    throw new Error('OPS_INVALID_ENDPOINT');
  return url.href.replace(/\/+$/, '');
}

function otlp(day: string, receipt: z.infer<typeof claimed>) {
  const traceId = receipt.id.replaceAll('-', '');
  const at = (BigInt(Date.parse(receipt.capturedAt)) * BigInt(1000000)).toString();
  const attributes = [{ key: 'langfuse.observation.metadata.day', value: { stringValue: day } },
    ...Object.entries(receipt.counts).flatMap(([key, value]) => value === null ? [] : [
      { key: 'langfuse.observation.metadata.' + key, value: { intValue: String(value) } },
    ])];
  return { resourceSpans: [{ resource: { attributes: [{ key: 'service.name', value: { stringValue: 'colliers-ai' } }] },
    scopeSpans: [{ scope: { name: 'ai-audit' }, spans: [{ traceId, spanId: traceId.slice(0,16), name: DAILY_TASK,
      kind: 1, startTimeUnixNano: at, endTimeUnixNano: at, attributes }] }] }] };
}

export async function deliverDaily(input: unknown, env: Env = process.env) {
  const { day } = dailyInput.parse(input);
  const endpoint = serviceUrl(env.LANGFUSE_BASE_URL) + '/api/public/otel/v1/traces';
  const pub = env.LANGFUSE_PUBLIC_KEY, secret = env.LANGFUSE_SECRET_KEY;
  if (!pub || !secret || !env.SUPABASE_SECRET_KEY) throw new Error('OPS_MISSING_CREDENTIAL');
  const client = createClient(serviceUrl(env.NEXT_PUBLIC_SUPABASE_URL), env.SUPABASE_SECRET_KEY,
    { auth: { autoRefreshToken: false, persistSession: false } });
  const destination = createHash('sha256').update(endpoint).update('\0').update(pub).digest('hex');
  const attempt = randomUUID();
  async function receipt(action: 'claim' | 'release' | 'ack') {
    const result = await client.rpc('ai_ops_daily_delivery', { p_day: day, p_destination: destination, p_attempt: attempt, p_action: action })
      .abortSignal(AbortSignal.timeout(6000));
    if (result.error) throw new Error('OPS_RECEIPT_UNAVAILABLE');
    return state.parse(result.data);
  }
  const entry = await receipt('claim');
  if (entry.state === 'delivered') return { day, delivered: true };
  if (entry.state !== 'claimed') throw new Error('OPS_DELIVERY_BUSY');
  try {
    const response = await fetch(endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { 'content-type': 'application/json', authorization: 'Basic ' + Buffer.from(pub + ':' + secret).toString('base64'),
        'x-langfuse-ingestion-version': '4' }, body: JSON.stringify(otlp(day, entry)) });
    if (response.status !== 200 || !otlpReply.safeParse(await response.json()).success) throw new Error('OPS_TRACE_REJECTED');
    if ((await receipt('ack')).state !== 'delivered') throw new Error('OPS_ACK_FAILED');
  } catch (error) {
    // An ambiguous acknowledgement can cause a resend. Both trace identifiers and the payload stay fixed.
    await receipt('release').catch(() => undefined);
    throw error;
  }
  return { day, delivered: true };
}
