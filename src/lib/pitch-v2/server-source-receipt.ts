import 'server-only';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { aiEvidenceSourceSchema } from '@/src/lib/pitch/contracts/ai-evidence';
import { pitchHandoffNavigationSchema } from '@/src/lib/pitch/handoff-navigation';
import { pitchLanguageSchema } from './locale';
import type { PitchOutlinePlan } from './outline-types';
import { pitchMarketSourceSchema, type PitchMarketSource } from './market-request';
import type { PitchGeneratedSources } from './planner';
import type { PitchDeck } from './types';

const schema = z.object({
  recordId: z.uuid(),
  revision: z.uuid().optional(),
  buildingIds: z.array(z.string().min(1).max(128)).max(120),
  topics: z.array(z.enum(['transactions', 'floors'])).max(2),
  markets: z.array(pitchMarketSourceSchema).max(120),
  handoff: pitchHandoffNavigationSchema.optional(),
  projectId: z.uuid().optional(),
  handoffFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  handoffPageIds: z.array(z.string()).max(120),
  language: pitchLanguageSchema.optional(),
  aiEvidence: z.array(aiEvidenceSourceSchema).max(30),
});
type SourceReceipt = z.infer<typeof schema>;

function signature(payload: string, actorId: string) {
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!secret) throw new Error('QUERY_AUTHORITY_UNAVAILABLE');
  return createHmac('sha256', secret).update('pitch-v2:source:v1\0').update(actorId).update('\0').update(payload).digest();
}

function signedReceipt(source: SourceReceipt, actorId: string) {
  const payload = Buffer.from(JSON.stringify(schema.parse(source))).toString('base64url');
  return payload + '.' + signature(payload, actorId).toString('base64url');
}

function attach(deck: PitchDeck, source: SourceReceipt, actorId: string): PitchDeck {
  return { ...deck, sourceRecordId: source.recordId, sourceReceipt: signedReceipt(source, actorId),
    slides: deck.slides.map(page => ({ ...page, sourceRecordId: source.recordId })) };
}

export function issuePitchSourceReceipt(deck: PitchDeck, plan: PitchOutlinePlan, actual: PitchGeneratedSources | undefined, actorId: string, retry?: {
  previous: SourceReceipt | undefined; slideId: string;
}) {
  if (retry) {
    const previous = retry.previous;
    if (!previous && !actual?.buildingIds.length && !actual?.topics.length && !actual?.market) return deck;
    const recordId = previous?.recordId ?? randomUUID();
    const scope: SourceReceipt = {
      handoffPageIds: [], aiEvidence: [], language: plan.language, ...previous,
      recordId, revision: randomUUID(),
      buildingIds: [...new Set([...(previous?.buildingIds ?? []), ...(actual?.buildingIds ?? [])])],
      topics: [...new Set([...(previous?.topics ?? []), ...(actual?.topics ?? [])])],
      markets: [...new Map([...(previous?.markets ?? []), ...(actual?.market ? [actual.market] : [])]
        .map(market => [JSON.stringify(market), market])).values()],
    };
    return { ...deck, sourceRecordId: recordId, sourceReceipt: signedReceipt(scope, actorId),
      slides: deck.slides.map(page => page.id === retry.slideId ? { ...page, sourceRecordId: recordId } : page) };
  }
  if (!actual || !actual.buildingIds.length && !actual.topics.length && !actual.market && !plan.handoff && !plan.projectId
    && !plan.handoffFingerprint && !plan.slides.some(page => page.aiEvidence)) return deck;
  return attach(deck, {
    recordId: randomUUID(), buildingIds: actual.buildingIds, topics: actual.topics, markets: actual.market ? [actual.market] : [],
    handoff: plan.handoff, projectId: plan.projectId, handoffFingerprint: plan.handoffFingerprint,
    handoffPageIds: plan.slides.filter(item => item.handoffEvidence).map(item => item.id),
    aiEvidence: plan.slides.flatMap(item => item.aiEvidence ?? []), language: plan.language,
  }, actorId);
}

export function readPitchSourceReceipt(deck: PitchDeck, actorId: string) {
  const receipt = deck.sourceReceipt;
  if (receipt === undefined) {
    if (deck.sourceRecordId || deck.slides.some(page => page.sourceRecordId)) throw new Error('PITCH_SOURCE_CHANGED');
    return undefined;
  }
  const match = /^([\w-]+)\.([\w-]{43})$/.exec(receipt);
  if (!match) throw new Error('PITCH_SOURCE_CHANGED');
  const [, payload, mac] = match;
  const received = Buffer.from(mac, 'base64url');
  const expected = signature(payload, actorId);
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) throw new Error('PITCH_SOURCE_CHANGED');
  try {
    const verified = schema.parse(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as unknown);
    if (deck.sourceRecordId !== verified.recordId
      || deck.slides.some(page => page.sourceRecordId && page.sourceRecordId !== verified.recordId)) throw new Error('PITCH_SOURCE_CHANGED');
    return verified;
  }
  catch { throw new Error('PITCH_SOURCE_CHANGED'); }
}

export function extendPitchSourceReceipt(deck: PitchDeck, previous: SourceReceipt | undefined, actorId: string,
  buildingIds: string[], market?: PitchMarketSource) {
  const markets = [...new Map([...previous?.markets ?? [], ...market ? [market] : []]
    .map(item => [JSON.stringify(item), item])).values()];
  return attach(deck, { topics: [], handoffPageIds: [], aiEvidence: [], ...previous, recordId: randomUUID(), markets,
    buildingIds: [...new Set([...(previous?.buildingIds ?? []), ...buildingIds])] }, actorId);
}
