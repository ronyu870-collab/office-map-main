import 'server-only';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { aiEvidenceSourceSchema } from '@/src/lib/pitch-shared/contracts/ai-evidence';
import { pitchHandoffNavigationSchema } from '@/src/lib/pitch-shared/handoff-navigation';
import { pitchLanguageSchema } from './locale';
import type { PitchOutlinePlan } from './outline-types';
import { pitchMarketSourceSchema, type PitchMarketSource } from './market-request';
import type { PitchGeneratedSources } from './planner';
import type { PitchDeck } from './types';
import { PITCH_EVIDENCE_PAGE_ID, pitchEvidenceReferenceSchema, type PitchEvidenceReference } from './evidence-contract';

import { pitchRetrievedEvidencePageId } from './retrieved-evidence-page';

const evidencePageBindingSchema = z.strictObject({
  id: z.string().min(1).max(128), signature: pitchEvidenceReferenceSchema.shape.signature,
  refined: z.boolean(), language: pitchLanguageSchema.optional(),
});
type EvidencePageBinding = z.infer<typeof evidencePageBindingSchema>;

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
  retrievedEvidence: z.array(pitchEvidenceReferenceSchema).max(80).optional(),
  evidencePages: z.array(evidencePageBindingSchema).max(80).optional(),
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
    slides: deck.slides.map(page => page.locked ? page : { ...page, sourceRecordId: source.recordId }) };
}

export function issuePitchSourceReceipt(deck: PitchDeck, plan: PitchOutlinePlan, actual: PitchGeneratedSources | undefined, actorId: string, retry?: {
  previous: SourceReceipt | undefined; slideId: string;
}) {
  if (retry) {
    const previous = retry.previous;
    if (!previous && !actual?.buildingIds.length && !actual?.topics.length && !actual?.market && !actual?.retrievedEvidence?.length) return deck;
    const recordId = previous?.recordId ?? randomUUID();
    const scope: SourceReceipt = {
      handoffPageIds: [], aiEvidence: [], language: plan.language, ...previous,
      recordId, revision: randomUUID(),
      buildingIds: [...new Set([...(previous?.buildingIds ?? []), ...(actual?.buildingIds ?? [])])],
      topics: [...new Set([...(previous?.topics ?? []), ...(actual?.topics ?? [])])],
      retrievedEvidence: mergeRetrievedEvidence(previous?.retrievedEvidence, actual?.retrievedEvidence),
      markets: [...new Map([...(previous?.markets ?? []), ...(actual?.market ? [actual.market] : [])]
        .map(market => [JSON.stringify(market), market])).values()],
    };
    return { ...deck, sourceRecordId: recordId, sourceReceipt: signedReceipt(scope, actorId),
      slides: deck.slides.map(page => page.id === retry.slideId ? { ...page, sourceRecordId: recordId } : page) };
  }
  if (!actual || !actual.buildingIds.length && !actual.topics.length && !actual.market && !plan.handoff && !plan.projectId
    && !plan.handoffFingerprint && !plan.slides.some(page => page.aiEvidence) && !actual.retrievedEvidence?.length) return deck;
  return attach(deck, {
    recordId: randomUUID(), buildingIds: actual.buildingIds, topics: actual.topics, markets: actual.market ? [actual.market] : [],
    handoff: plan.handoff, projectId: plan.projectId, handoffFingerprint: plan.handoffFingerprint,
    handoffPageIds: plan.slides.filter(item => item.handoffEvidence).map(item => item.id),
    aiEvidence: plan.slides.flatMap(item => item.aiEvidence ?? []), language: plan.language,
    retrievedEvidence: actual.retrievedEvidence?.length ? actual.retrievedEvidence : undefined,
    evidencePages: actual.retrievedEvidence?.length ? evidencePages(deck, actual.retrievedEvidence, false) : undefined,
  }, actorId);
}

export function issuePitchRegenerationReceipt(deck: PitchDeck, plan: PitchOutlinePlan, actual: PitchGeneratedSources | undefined,
  actorId: string, previous: SourceReceipt | undefined) {
  if (!previous) return issuePitchSourceReceipt(deck, plan, actual, actorId);
  const covered = <T>(values: readonly T[] = [], known: readonly T[] = []) => {
    const available = new Set(known.map(value => JSON.stringify(value)));
    return values.every(value => available.has(JSON.stringify(value)));
  };
  if (!covered(actual?.buildingIds, previous.buildingIds) || !covered(actual?.topics, previous.topics)
    || !covered(actual?.retrievedEvidence?.map(reference => reference.signature), previous.retrievedEvidence?.map(reference => reference.signature))
    || actual?.market && !coversMarketUse(actual.market, previous.markets)
    || !covered(plan.slides.flatMap(page => page.aiEvidence ?? []), previous.aiEvidence)) throw new Error('PITCH_SOURCE_CHANGED');
  return deck;
}

function coversMarketUse(request: PitchMarketSource, signed: readonly PitchMarketSource[]) {
  const matchingQuarter = signed.filter(source => source.period === request.period);
  const names = new Set(matchingQuarter.flatMap(source => source.submarkets.length ? source.submarkets : source.series.map(series => series.name)));
  return request.submarkets.every(name => names.has(name)) && request.series.every(series => {
    const periods = new Set(matchingQuarter.flatMap(source => source.series.filter(known => known.name === series.name
      && known.metric === series.metric).flatMap(known => known.periods)));
    return series.periods.every(period => periods.has(period));
  });
}

export function readPitchSourceReceipt(deck: Pick<PitchDeck, 'sourceRecordId' | 'sourceReceipt'> & { slides: { id: string; sourceRecordId?: string }[] }, actorId: string) {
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
    if (verified.evidencePages) {
      const present = new Set(deck.slides.filter(page => page.id.startsWith(PITCH_EVIDENCE_PAGE_ID)).map(page => page.id));
      if (present.size !== verified.evidencePages.length || verified.evidencePages.some(page => !present.has(page.id))) {
        throw new Error('PITCH_SOURCE_CHANGED');
      }
    }
    return verified;
  }
  catch { throw new Error('PITCH_SOURCE_CHANGED'); }
}

export function extendPitchSourceReceipt(deck: PitchDeck, previous: SourceReceipt | undefined, actorId: string,
  buildingIds: string[], market?: PitchMarketSource) {
  const markets = [...new Map([...previous?.markets ?? [], ...market ? [market] : []]
    .map(item => [JSON.stringify(item), item])).values()];
  return attach(deck, { topics: [], handoffPageIds: [], aiEvidence: [], ...previous,
    recordId: deck.slides.some(page => page.locked) ? previous?.recordId ?? randomUUID() : randomUUID(), markets,
    buildingIds: [...new Set([...(previous?.buildingIds ?? []), ...buildingIds])] }, actorId);
}

function mergeRetrievedEvidence(previous: PitchEvidenceReference[] = [], incoming: PitchEvidenceReference[] = []) {
  const references = [...new Map([...previous, ...incoming].map(reference => [reference.signature, reference])).values()];
  return references.length ? references : undefined;
}

function evidencePages(deck: PitchDeck, references: PitchEvidenceReference[], refined: boolean): EvidencePageBinding[] {
  const visible = new Set(deck.slides.map(page => page.id));
  return references.flatMap(reference => {
    const id = pitchRetrievedEvidencePageId(reference, refined);
    return visible.has(id) ? [{ id, signature: reference.signature, refined, language: deck.language }] : [];
  });
}

export function extendPitchEvidenceReceipt(deck: PitchDeck, previous: SourceReceipt | undefined, actorId: string,
  references: PitchEvidenceReference[]) {
  if (!references.length) return deck;
  const visible = evidencePages(deck, references, true);
  const merged = new Map([...previous?.evidencePages ?? [], ...visible].map(page => [page.id, page]));
  return attach({ ...deck, restrictedSource: true }, {
    buildingIds: [], topics: [], markets: [], handoffPageIds: [], aiEvidence: [], language: deck.language, ...previous,
    recordId: deck.slides.some(page => page.locked) ? previous?.recordId ?? randomUUID() : randomUUID(),
    retrievedEvidence: mergeRetrievedEvidence(previous?.retrievedEvidence, references), evidencePages: [...merged.values()],
  }, actorId);
}

/** Accumulate the verified scope of each completed page without round-tripping the entire deck. */
export function appendPitchPageReceipt(page: PitchDeck, plan: PitchOutlinePlan, actual: PitchGeneratedSources | undefined,
  actorId: string, prior?: { sourceRecordId: string; sourceReceipt: string; slideIds: string[] }) {
  const next = issuePitchSourceReceipt(page, plan, actual, actorId);
  if (!prior) return next;
  const previous = readPitchSourceReceipt({ ...prior, slides: prior.slideIds.map(id => ({ id })) }, actorId)!;
  const incoming = readPitchSourceReceipt(next, actorId);
  if (previous.handoffFingerprint !== plan.handoffFingerprint || previous.projectId !== plan.projectId
    || previous.language !== plan.language || JSON.stringify(previous.handoff) !== JSON.stringify(plan.handoff))
    throw new Error('PITCH_SOURCE_CHANGED');
  if (!incoming) return attach(next, previous, actorId);
  const merge = <T>(a: T[] = [], b: T[] = []) => [...new Map([...a, ...b].map(item => [JSON.stringify(item), item])).values()];
  return attach(next, {
    ...previous, revision: randomUUID(), buildingIds: merge(previous.buildingIds, incoming.buildingIds),
    topics: merge(previous.topics, incoming.topics), markets: merge(previous.markets, incoming.markets),
    aiEvidence: merge(previous.aiEvidence, incoming.aiEvidence), handoffPageIds: merge(previous.handoffPageIds, incoming.handoffPageIds),
    retrievedEvidence: mergeRetrievedEvidence(previous.retrievedEvidence, incoming.retrievedEvidence),
    evidencePages: merge(previous.evidencePages, incoming.evidencePages),
  }, actorId);
}
