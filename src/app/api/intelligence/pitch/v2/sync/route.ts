import { z } from 'zod';
import { syncDeckWithCandidates } from '@/src/lib/pitch-v2/deck-sync';
import { pitchJson, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { MAX_PITCH_CANDIDATES } from '@/src/lib/pitch-v2/outline-types';
import { pitchDeckSchema } from '@/src/lib/pitch-v2/types';

const syncSchema = z.object({
  deck: pitchDeckSchema,
  buildingIds: z.array(z.string().trim().min(1).max(120)).min(1).max(MAX_PITCH_CANDIDATES),
});

export const runtime = 'nodejs';
export const maxDuration = 60;

export const POST = withPitchRequest(async context => {
  const parsed = syncSchema.safeParse(await context.request.json().catch(() => null));
  if (!parsed.success) return pitchJson({ error: '请至少选择 1 栋获权楼宇后再同步方案。' }, 400);
  const ports = context.ports();
  const ids = [...new Set(parsed.data.buildingIds)];
  const rows = await ports.searchBuildings({ buildingIds: ids, limit: ids.length });
  if (rows.length !== ids.length) throw new Error('PITCH_BUILDING_UNAVAILABLE');
  const submarkets = [...new Set(rows.map(row => row.submarket).filter(s => s !== '待核实'))];
  const market = await ports.getMarketTrends(submarkets);
  const synced = await syncDeckWithCandidates(parsed.data.deck, rows, market);
  return pitchJson({
    deck: synced.deck,
    candidates: rows.map(row => ({ ...row, matchStatus: 'pinned' as const, matchReason: '工作台已同步楼宇。' })),
    summary: synced.summary,
  });
});
