import { cancelDelivery } from '@/src/lib/audit/protectedDelivery';
import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { requireStackingPlanManagement } from '@/src/lib/business-core';
import { PITCH_EVIDENCE_PAGE_ID } from '@/src/lib/pitch-v2/evidence-contract';
import { matchesRetrievedEvidencePage, pitchRetrievedEvidencePage, refreshLegacyEvidencePage } from '@/src/lib/pitch-v2/retrieved-evidence-page';
import { assertHandoffReplay, hasPitchMarketEvidence, pitchBuildingEvidenceNames, pitchDisplayedEvidenceTopics } from '@/src/lib/pitch-v2/source-replay';
import { briefNameKey } from '@/src/lib/pitch-v2/brief-material';
import { localizedTerm } from '@/src/lib/pitch-v2/localized-copy';
import { coreFileFormat } from '@/src/lib/audit/coreEvents';
import { withAuditedStackingDelivery } from '@/src/lib/pitch-shared/visual-data/stacking-delivery';
import { resolveReferencedVisualMedia } from '@/src/lib/pitch/visual-data/resolve';
import { readPitchCandidates } from '@/src/lib/pitch-v2/planner';
import { readPitchSourceReceipt, retainVerifiedOfficialPitchPages } from '@/src/lib/pitch-v2/server-source-receipt';
import { matchesPitchMarketSource } from '@/src/lib/pitch-v2/market-request';
import { z } from 'zod';
import { pitchJson, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { MAX_PITCH_CANDIDATES, outlineEvidenceTopic, pitchOutlinePlanSchema } from '@/src/lib/pitch-v2/outline-types';
import { pitchDeckSchema } from '@/src/lib/pitch-v2/types';
import { renderPitchDownload } from '@/src/lib/pitch-v2/server-pdf-export';

const inputSchema = z.object({ edition: z.literal('internal').optional(), audience: z.literal('internal').optional(), plan: pitchOutlinePlanSchema, deck: pitchDeckSchema, format: z.enum(['pptx', 'pdf']) });
export const runtime = 'nodejs';
export const maxDuration = 60;

export const POST = withAuditOutcome('intelligence/pitch/v2/download', withPitchRequest(async (context, summarize) => {
  const input = inputSchema.safeParse(await context.request.json().catch(() => null));
  if (!input.success) return pitchJson({ error: '请检查提案内容后重试。' }, 400);
  const { plan, format } = input.data;
  const receipt = readPitchSourceReceipt(input.data.deck, context.actor.actorId);
  let deck = retainVerifiedOfficialPitchPages(input.data.deck, receipt);
  summarize({ title: deck.title, pageCount: deck.slides.length, format });
  const containsFloors = deck.slides.some(page => page.kind === 'stacking-plan' && (page.stackingReference ||
    /楼层销控来源快照|历史销控快照|floor availability snapshot|historical snapshot/i.test(page.sourceNote ?? ''))) || pitchDisplayedEvidenceTopics(deck).includes('floors');
  const confirmStacking = async () => {
    if (containsFloors) await requireStackingPlanManagement(context, context.authority.permissionRevision);
  };
  const renderInternal = async () => {
    const response = await renderPitchDownload(context, deck, format, { edition: 'internal' },
      { source: 'replay', input: input.data });
    if (response.ok) {
      try { await confirmStacking(); }
      catch (error) { await cancelDelivery(response, error); throw error; }
    }
    return response;
  };
  await confirmStacking();
  const retrievedPages = deck.slides.filter(page => page.id.startsWith(PITCH_EVIDENCE_PAGE_ID));
  if (retrievedPages.length && !receipt?.retrievedEvidence?.length) throw new Error('PITCH_SOURCE_CHANGED');
  // Retrieved pages are verified against their own signed request and exact contents below.
  const legacyDeck = { ...deck, slides: deck.slides.filter(page => !page.id.startsWith(PITCH_EVIDENCE_PAGE_ID)) };
  if (hasPitchMarketEvidence(legacyDeck) && !receipt?.markets.length) throw new Error('PITCH_SOURCE_CHANGED');
  const handoffPageIds = deck.slides.filter(page => page.id.startsWith('handoff-reference-')).map(page => page.id);
  const pins = deck.slides.flatMap(page => page.kind === 'stacking-plan' && page.stackingReference ? [page.stackingReference] : []);
  if (deck.slides.some(page => page.kind === 'stacking-plan' && !page.stackingReference
    && page.sourceNote?.includes('楼层销控来源快照'))) throw new Error('PITCH_HANDOFF_CHANGED');
  const plannedSource = plan.slides.flatMap(page => page.aiEvidence ?? []);
  const aiEvidence = [...new Map([...receipt?.aiEvidence ?? [], ...plannedSource].map(source => [JSON.stringify(source), source])).values()];
  if (deck.slides.some(page => page.id === 'ai-reference') && !aiEvidence.length) throw new Error('PITCH_SOURCE_CHANGED');
  const binding = receipt?.handoff || receipt?.projectId ? receipt : plan;
  const topics = new Set([...receipt?.topics ?? [], ...pitchDisplayedEvidenceTopics(legacyDeck)]);
  for (const draft of plan.slides) {
    const topic = outlineEvidenceTopic(draft);
    const page = legacyDeck.slides.find(item => item.id === draft.id);
    if (topic && (plan.candidates.length || draft.buildingId) && page?.kind === 'freeform'
      && page.sections.some(section => !/^(?:待补充依据|Evidence pending)/i.test(section.heading))) topics.add(topic);
  }
  const ids = [...new Set([...receipt?.buildingIds ?? [], ...plan.candidates.map(row => row.id),
    ...plan.slides.flatMap(page => page.buildingId ?? []), ...pins.flatMap(pin => pin.buildingIds)])];
  const visibleBuildings = pitchBuildingEvidenceNames(legacyDeck);
  const fingerprint = receipt?.handoffFingerprint ?? plan.handoffFingerprint;
  if (handoffPageIds.length && !fingerprint) throw new Error('PITCH_HANDOFF_CHANGED');
  if (receipt?.handoffFingerprint && plan.handoffFingerprint && receipt.handoffFingerprint !== plan.handoffFingerprint)
    throw new Error('PITCH_HANDOFF_CHANGED');
  if (!ids.length && !visibleBuildings.length && !topics.size && !aiEvidence.length && !binding.handoff && !binding.projectId
    && !fingerprint && !deck.handoffFingerprint && !receipt?.markets.length && !receipt?.retrievedEvidence?.length && !plan.slides.some(page => page.handoffEvidence)) {
    return renderInternal();
  }

  const ports = context.ports();
  if (receipt?.retrievedEvidence?.length) {
    const replay = ports.replayEvidence;
    if (!replay) throw new Error('PITCH_SOURCE_CHANGED');
    const sources = new Map<string, NonNullable<ReturnType<typeof pitchRetrievedEvidencePage>>>();
    for (const reference of receipt.retrievedEvidence) {
      const facts = await replay(reference);
      const bindings = receipt.evidencePages?.filter(page => page.signature === reference.signature) ?? [
        { refined: false, language: receipt.language ?? deck.language }, { refined: true, language: receipt.language ?? deck.language },
      ];
      for (const binding of bindings) {
        const page = pitchRetrievedEvidencePage(reference, facts, binding.language, binding.refined);
        if (page) sources.set(page.id, page);
      }
    }
    deck = { ...deck, slides: deck.slides.map(page => {
      if (!page.id.startsWith(PITCH_EVIDENCE_PAGE_ID)) return page;
      const source = sources.get(page.id);
      if (matchesRetrievedEvidencePage(page, source)) return page;
      const refreshed = refreshLegacyEvidencePage(page, source);
      if (!refreshed) throw new Error('PITCH_SOURCE_CHANGED');
      return refreshed;
    }) };
  }
  const handoff = binding.handoff || binding.projectId ? await ports.readHandoff?.(binding) : undefined;
  const replayPlan = { ...plan, handoffFingerprint: fingerprint };
  const replaySelection = { signedPageIds: receipt?.handoffPageIds, requireCompleteSelection: true };
  assertHandoffReplay(replayPlan, handoff, deck, replaySelection);
  const sourceIds = [...new Set([...ids, ...handoff?.buildingIds ?? []])];
  const verifiedNames = new Set<string>();
  const names = (name: string) => [name, localizedTerm(name, deck.language, 'building')].map(briefNameKey);
  for (let offset = 0; offset < sourceIds.length; offset += MAX_PITCH_CANDIDATES) {
    const batch = sourceIds.slice(offset, offset + MAX_PITCH_CANDIDATES);
    const rows = await readPitchCandidates(ports, batch, handoff?.period ?? receipt?.markets[0]?.period, handoff?.periods);
    const permitted = new Set(rows.map(row => row.id.toLowerCase()));
    if (batch.some(id => !permitted.has(id.toLowerCase()))) throw new Error('PITCH_BUILDING_UNAVAILABLE');
    rows.forEach(row => names(row.name).forEach(name => verifiedNames.add(name)));
  }
  for (const name of visibleBuildings) {
    if (verifiedNames.has(briefNameKey(name))) continue;
    const rows = await ports.searchBuildings({ keyword: name, limit: 4 });
    const exact = rows.filter(row => names(row.name).includes(briefNameKey(name)));
    if (exact.length !== 1) throw new Error('PITCH_BUILDING_UNAVAILABLE');
    if (!sourceIds.includes(exact[0].id)) sourceIds.push(exact[0].id);
  }
  summarize({ buildingCount: sourceIds.length });
  await Promise.all(aiEvidence.map(source => ports.readAiReference(source)));
  for (const source of receipt?.markets ?? []) {
    const { submarkets, period } = source;
    const current = await ports.getMarketTrends(submarkets, ...(period ? [period] : []));
    if (!matchesPitchMarketSource(current, source)) throw new Error('PITCH_SOURCE_CHANGED');
  }
  for (const topic of topics) {
    if (!sourceIds.length) throw new Error('PITCH_SOURCE_CHANGED');
    const current = await ports.readTopic(topic, sourceIds);
    if (!current.available) return pitchJson({ error: '专题资料已发生变化，请返回大纲重新生成。' }, 409);
  }
  const stackingContext = { client: context.client, identity: context.actor, signal: context.request.signal };
  const delivery = { audience: 'internal', format, stage: 'download' } as const;
  const prepare = async () => {
    const response = await renderInternal();
    try {
      if (fingerprint) assertHandoffReplay(replayPlan, await ports.readHandoff?.(binding), deck, replaySelection);
      return response;
    } catch (error) {
      await cancelDelivery(response, error);
      throw error;
    }
  };
  if (format !== 'pdf' || !pins.length) return withAuditedStackingDelivery(stackingContext, pins, delivery, prepare);

  const recheckSources = () => resolveReferencedVisualMedia(stackingContext, pins, [], delivery.audience);
  await recheckSources();
  const response = await prepare();
  if (!response.ok) return response;
  try {
    const fileFormat = coreFileFormat(response);
    if (response.status === 202 && !fileFormat) {
      await recheckSources();
      return response;
    }
    if (response.status !== 200 || fileFormat !== 'pdf' || !response.body
      || !/^attachment;/i.test(response.headers.get('content-disposition') ?? '')) {
      throw new Error('PITCH_INVALID_FILE_RESPONSE');
    }
    // Persist the source audit before releasing the prepared attachment.
    const audited = await withAuditedStackingDelivery(stackingContext, pins, delivery, async () => response);
    if (audited !== response) await cancelDelivery(response, undefined, 0);
    return audited;
  } catch (error) {
    await cancelDelivery(response, error);
    throw error;
  }
}, { action: 'PPT_STUDIO_EXPORT', module: 'ppt-studio', target: '提案文件', operation: 'download' }));
