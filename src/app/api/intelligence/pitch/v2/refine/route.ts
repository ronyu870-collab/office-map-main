import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { isPublicationHandoff } from '@/src/lib/pitch-shared/handoff-navigation';
import { startAiTrace } from '@/src/lib/intelligence/aiTrace';
import { pitchFailure, pitchJson, pitchRefineCoordinating, pitchRefineEvidenceSelection, pitchRefineWriting, pitchVisualWriting, pitchWriting, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { loadMediaCatalog } from '@/src/lib/media-library/catalog';
import { configuredMediaPrefix } from '@/src/lib/media-library/urls';
import { pitchMediaBlock, recommendPitchBlockMedia } from '@/src/lib/pitch-v2/deck-media';
import { buildVerifiedFactLedger } from '@/src/lib/pitch-v2/fact-ledger';
import { matchesPitchMarketSource } from '@/src/lib/pitch-v2/market-request';
import { MAX_PITCH_CANDIDATES } from '@/src/lib/pitch-v2/outline-types';
import { readPitchCandidates } from '@/src/lib/pitch-v2/planner';
import { extendPitchEvidenceReceipt, readPitchSourceReceipt } from '@/src/lib/pitch-v2/server-source-receipt';
import { refinePitchDeck, refineRequestSchema } from '@/src/lib/pitch-v2/refine';
import { checkPitchAuthority, type PitchBuilding } from '@/src/lib/pitch-v2/server-data';
import type { PitchRefineEvent, PitchRefineProgress } from '@/src/lib/pitch-v2/refine-stream';
import type { PitchEvidenceReference } from '@/src/lib/pitch-v2/evidence-contract';
import { refineEvidenceTopic } from '@/src/lib/pitch-v2/refine-evidence';
import { noteBuildingNameKey, noteBuildingPeriods } from '@/src/lib/pitch-v2/refine-notes-evidence';
import type { PitchSlide } from '@/src/lib/pitch-v2/types';

export const runtime = 'nodejs';
export const maxDuration = 130;

export const POST = withAuditOutcome('intelligence/pitch/v2/refine', withPitchRequest(async context => {
  const request = context.request;
  const input = refineRequestSchema.safeParse(await request.json().catch(() => null));
  if (request.signal.aborted) return pitchJson({ error: '已取消改稿。' }, 499);
  if (!input.success) return pitchJson({ error: '请填写具体的调整要求，并检查当前方案内容。' }, 400);
  const { deck, block, visualRepair } = input.data;
  const source = readPitchSourceReceipt(deck, context.actor.actorId);
  if (isPublicationHandoff(source?.handoff) && (!deck.modelWithheld || !deck.restrictedSource)) {
    return pitchJson({ error: '季报单图仅供内部使用，不能发送给外部 AI。' }, 403);
  }
  const trace = context.trace = startAiTrace(context, 'ppt_refine');
  const target = input.data.scope === 'slide' ? input.data.activeSlideId : undefined;
  trace.target(deck.slides, target);
  const completed = (result: Awaited<ReturnType<typeof refinePitchDeck>>) => {
    if (!result.rejected) {
      trace.target(result.deck.slides, result.appliedScope === 'deck' ? undefined : target);
      // Pre-existing generation failures are not failures of this refinement.
    }
    trace.finish(result.rejected ? 'failed' : 'ok');
  };
  const run = async (signal: AbortSignal, onProgress?: (event: PitchRefineProgress) => Promise<void>) => {
    const references: PitchEvidenceReference[] = [];
    const loadFactLedger = async (options?: { noteSlides: readonly PitchSlide[] }) => {
      if (!source) return;
      const ports = context.ports(signal);
      const confirmedBuildings: PitchBuilding[] = [];
      if (options) await checkPitchAuthority(context, signal);
      for (let offset = 0; offset < source.buildingIds.length; offset += MAX_PITCH_CANDIDATES) {
        const batch = source.buildingIds.slice(offset, offset + MAX_PITCH_CANDIDATES);
        const rows = await readPitchCandidates(ports, batch);
        if (batch.some(id => !rows.some(row => row.id.toLowerCase() === id.toLowerCase()))) throw new Error('PITCH_SOURCE_CHANGED');
        confirmedBuildings.push(...rows);
      }
      if (options && confirmedBuildings.length) {
        const requested = noteBuildingPeriods(options.noteSlides);
        const historical = new Map<string, string[]>();
        for (const row of confirmedBuildings) {
          const periods = requested.get(noteBuildingNameKey(row.name, deck.language));
          for (const period of periods ?? []) {
            if (period === row.quarterLabel) continue;
            historical.set(period, [...historical.get(period) ?? [], row.id]);
          }
        }
        for (const [period, ids] of [...historical].slice(0, 8)) {
          for (let offset = 0; offset < ids.length; offset += MAX_PITCH_CANDIDATES) {
            const rows = await readPitchCandidates(ports, ids.slice(offset, offset + MAX_PITCH_CANDIDATES), period);
            confirmedBuildings.push(...rows.filter(row => row.quarterLabel === period));
          }
        }
      }
      const markets = await Promise.all(source.markets.map(async market => {
        const current = await ports.getMarketTrends(market.submarkets, ...(market.period ? [market.period] : []));
        if (!current || !matchesPitchMarketSource(current, market)) throw new Error('PITCH_SOURCE_CHANGED');
        return { ...current, headlineMetrics: [], series: market.series.map(used => {
          const series = current.series.find(item => item.name === used.name && (item.metric ?? 'rent') === used.metric)!;
          return { ...series, categories: used.periods, values: used.periods.map(period => series.values[series.categories.indexOf(period)]) };
        }) };
      }));
      const retrievedFacts = (await Promise.all((source.retrievedEvidence ?? []).map(reference => {
        if (!ports.replayEvidence) throw new Error('PITCH_SOURCE_CHANGED');
        return ports.replayEvidence(reference);
      }))).flat().filter(fact => fact.modelAllowed);
      const ledgers = markets.map(market => buildVerifiedFactLedger({ market, language: deck.language }));
      for (const building of confirmedBuildings) ledgers.push(buildVerifiedFactLedger({ buildings: [building], language: deck.language }));
      if (retrievedFacts.length) ledgers.push(buildVerifiedFactLedger({ retrievedFacts, language: deck.language }));
      if (options) await checkPitchAuthority(context, signal);
      return { office: true, propertyNames: [...new Set(ledgers.flatMap(ledger => ledger.propertyNames))],
        facts: [...new Map(ledgers.flatMap(ledger => ledger.facts.map(fact => [fact.id, fact] as const))).values()] };
    };
    const evidencePorts = !block && !visualRepair && refineEvidenceTopic(input.data.instruction) ? context.ports(signal) : undefined;
    const visual = deck.modelWithheld ? undefined : pitchVisualWriting(context, deck.scenario);
    const result = await refinePitchDeck(input.data, {
      write: pitchRefineWriting(context), documentWrite: input => pitchWriting(context)(input),
      writeVisualCompression: visual?.compress, splitVisualPage: visual?.split,
      replaceImage: async (slide, path) => {
        const target = pitchMediaBlock(slide, path);
        if (!target) return;
        const assets = configuredMediaPrefix() ? loadMediaCatalog() : Promise.resolve([]);
        const photos = !target.building ? [] : await (async () => {
          const ports = context.ports(signal);
          if (!ports.readBuildingPhotos) return [];
          const name = target.building!.normalize('NFKC').trim().toLowerCase();
          const rows = await ports.searchBuildings({ keyword: target.building, limit: MAX_PITCH_CANDIDATES });
          const ids = rows.filter(row => row.name.normalize('NFKC').trim().toLowerCase() === name
            && (!source?.buildingIds.length || source.buildingIds.includes(row.id))).map(row => row.id);
          if (ids.length !== 1) return [];
          return (await ports.readBuildingPhotos(ids)).filter(photo => ids.includes(photo.buildingId))
            .map(photo => ({ src: photo.dataUrl, alt: photo.caption, buildingId: photo.buildingId }));
        })();
        signal.throwIfAborted();
        await checkPitchAuthority(context, signal);
        return recommendPitchBlockMedia(deck, slide, path, await assets, photos);
      },
      coordinate: pitchRefineCoordinating(context), signal, loadFactLedger, onProgress,
      onBatchPlan: ids => {
        trace.target(deck.slides, ids.length === 1 ? ids[0] : undefined);
        trace.schedule(ids);
      },
      onBatchStart: trace.started, onPageFailure: trace.fail, onPageRetry: trace.retry,
      selectEvidence: pitchRefineEvidenceSelection(context), fetchEvidence: evidencePorts?.readEvidence,
      captureEvidence: reference => { references.push(reference); },
    });
    signal.throwIfAborted();
    if (!references.length || result.rejected) return result;
    if (references.some(reference => reference.permissionRevision !== context.authority.permissionRevision)) throw new Error('PITCH_SOURCE_CHANGED');
    return { ...result, deck: extendPitchEvidenceReceipt(result.deck, source, context.actor.actorId, references) };
  };

  const acceptsStream = request.headers.get('accept')?.split(',').some(value =>
    value.split(';', 1)[0].trim().toLowerCase() === 'text/event-stream');
  if (!acceptsStream) {
    try {
      const result = await run(request.signal);
      completed(result);
      if (result.rejected && !result.focusSlideId) return pitchJson({ error: result.summary }, 400);
      return pitchJson(result);
    } catch (error) {
      trace.finish('failed');
      if (request.signal.aborted) return pitchJson({ error: '已取消改稿。' }, 499);
      throw error;
    }
  }

  const disconnected = new AbortController();
  const signal = AbortSignal.any([request.signal, disconnected.signal, AbortSignal.timeout(110_000)]);
  const { readable, writable } = new TransformStream<Uint8Array>();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  const send = async (event: PitchRefineEvent) => {
    await writer.write(encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`));
  };
  void writer.closed.catch(error => disconnected.abort(error));
  const disconnect = () => { void writer.abort(request.signal.reason).catch(() => undefined); };
  request.signal.addEventListener('abort', disconnect, { once: true });

  void (async () => {
    try {
      signal.throwIfAborted();
      const result = await run(signal, send);
      await checkPitchAuthority(context, signal);
      signal.throwIfAborted();
      if (result.rejected && !result.focusSlideId) await send({ type: 'error', error: result.summary, status: 400 });
      else await send({ type: 'done', result });
      completed(result);
    } catch (error) {
      trace.finish('failed');
      if (!request.signal.aborted && !disconnected.signal.aborted) {
        const failure = pitchFailure(error);
        const body = await failure.json();
        await send({ type: 'error', ...body, status: failure.status }).catch(() => undefined);
      }
    } finally {
      request.signal.removeEventListener('abort', disconnect);
      await writer.close().catch(() => undefined);
    }
  })();
  return new Response(readable, { headers: {
    'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'private, no-store, no-transform',
    'X-Accel-Buffering': 'no', Vary: 'Authorization, X-Colliers-Impersonate-User, Accept',
  } });
}));
