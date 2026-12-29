import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { z } from 'zod';
import { syncDeckWithCandidates } from '@/src/lib/pitch-v2/deck-sync';
import { pitchJson, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { MAX_PITCH_CANDIDATES } from '@/src/lib/pitch-v2/outline-types';
import { pitchDeckSchema } from '@/src/lib/pitch-v2/types';
import { extendPitchSourceReceipt, readPitchSourceReceipt, retainVerifiedOfficialPitchPages } from '@/src/lib/pitch-v2/server-source-receipt';
import { hasPitchMarketEvidence } from '@/src/lib/pitch-v2/source-replay';
import { pitchMarketSource, type PitchMarketUse } from '@/src/lib/pitch-v2/market-request';

const syncSchema = z.object({
  deck: pitchDeckSchema,
  buildingIds: z.array(z.string().trim().min(1).max(120)).min(1).max(MAX_PITCH_CANDIDATES),
});

export const runtime = 'nodejs';
export const maxDuration = 60;

export const POST = withAuditOutcome('intelligence/pitch/v2/sync', withPitchRequest(async context => {
  const parsed = syncSchema.safeParse(await context.request.json().catch(() => null));
  if (!parsed.success) return pitchJson({ error: '请至少选择 1 栋获权楼宇后再同步方案。' }, 400);
  const previous = readPitchSourceReceipt(parsed.data.deck, context.actor.actorId);
  if (hasPitchMarketEvidence(parsed.data.deck) && !previous?.markets.length)
    return pitchJson({ error: '稿件中的正式市场资料需要重新核验。请从原大纲重新生成后再同步。' }, 409);
  const ports = context.ports();
  const ids = [...new Set(parsed.data.buildingIds)];
  const rows = await ports.searchBuildings({ buildingIds: ids, limit: ids.length });
  if (rows.length !== ids.length) throw new Error('PITCH_BUILDING_UNAVAILABLE');
  const submarkets = [...new Set(rows.map(row => row.submarket).filter(s => s !== '待核实'))].slice(0, 8);
  const market = await ports.getMarketTrends(submarkets);
  const marketUses: PitchMarketUse[] = [];
  const synced = await syncDeckWithCandidates(retainVerifiedOfficialPitchPages(parsed.data.deck, previous),
    rows, market, use => { marketUses.push(use); });
  return pitchJson({
    deck: extendPitchSourceReceipt(synced.deck, previous, context.actor.actorId, rows.map(row => row.id),
      market && pitchMarketSource(submarkets, marketUses, market.quarterLabel)),
    candidates: rows.map(row => ({ ...row, matchStatus: 'pinned' as const, matchReason: '工作台已同步楼宇。' })),
    summary: synced.summary,
  });
}));
