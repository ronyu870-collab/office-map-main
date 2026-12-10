import { pitchJson, pitchRefineWriting, pitchWriting, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { buildVerifiedFactLedger } from '@/src/lib/pitch-v2/fact-ledger';
import { matchesPitchMarketSource } from '@/src/lib/pitch-v2/market-request';
import { MAX_PITCH_CANDIDATES } from '@/src/lib/pitch-v2/outline-types';
import { readPitchCandidates } from '@/src/lib/pitch-v2/planner';
import { readPitchSourceReceipt } from '@/src/lib/pitch-v2/server-source-receipt';
import { refinePitchDeck, refineRequestSchema } from '@/src/lib/pitch-v2/refine';

export const runtime = 'nodejs';
export const maxDuration = 120;

export const POST = withPitchRequest(async context => {
  const request = context.request;
  const input = refineRequestSchema.safeParse(await request.json().catch(() => null));
  if (request.signal.aborted) return pitchJson({ error: '已取消改稿。' }, 499);
  if (!input.success) return pitchJson({ error: '请填写具体的调整要求，并检查当前方案内容。' }, 400);
  const signal = request.signal;
  try {
    const { deck } = input.data;
    const loadFactLedger = async () => {
      const source = readPitchSourceReceipt(deck, context.actor.actorId);
      if (!source) return;
      const ports = context.ports();
      for (let offset = 0; offset < source.buildingIds.length; offset += MAX_PITCH_CANDIDATES) {
        const batch = source.buildingIds.slice(offset, offset + MAX_PITCH_CANDIDATES);
        const rows = await readPitchCandidates(ports, batch);
        if (batch.some(id => !rows.some(row => row.id.toLowerCase() === id.toLowerCase()))) throw new Error('PITCH_SOURCE_CHANGED');
        // The receipt does not identify a building snapshot, so numeric building facts come from the original deck.
      }
      const markets = await Promise.all(source.markets.map(async market => {
        const current = await ports.getMarketTrends(market.submarkets, ...(market.period ? [market.period] : []));
        if (!current || !matchesPitchMarketSource(current, market)) throw new Error('PITCH_SOURCE_CHANGED');
        return { ...current, headlineMetrics: [], series: market.series.map(used => {
          const series = current.series.find(item => item.name === used.name && (item.metric ?? 'rent') === used.metric)!;
          return { ...series, categories: used.periods, values: used.periods.map(period => series.values[series.categories.indexOf(period)]) };
        }) };
      }));
      const ledgers = markets.map(market => buildVerifiedFactLedger({ market, language: deck.language }));
      return { office: true, propertyNames: [...new Set(ledgers.flatMap(ledger => ledger.propertyNames))],
        facts: [...new Map(ledgers.flatMap(ledger => ledger.facts.map(fact => [fact.id, fact] as const))).values()] };
    };
    const result = await refinePitchDeck(input.data, {
      write: pitchRefineWriting(context), documentWrite: input => pitchWriting(context)(input), signal, loadFactLedger,
    });
    if (result.rejected && !result.focusSlideId) return pitchJson({ error: result.summary }, 400);
    return pitchJson(result);
  } catch (error) {
    if (request.signal.aborted) return pitchJson({ error: '已取消改稿。' }, 499);
    throw error;
  }
});
