import 'server-only';
import { readPitchStackingPlan } from '@/src/lib/pitch-shared/visual-data/derived-assets';
import type { PitchContext } from '@/src/lib/pitch-shared/data/store';
import type { StackingSelection } from '@/src/lib/pitch-shared/visual-data/stacking';
import { pinnedVisualInput } from '@/src/lib/pitch-shared/contracts/visual-reference';
import { createCommercialTemplate } from './commercial-templates';
import { historicalFloorPagePrefix } from './stacking-draft';
import { pitchCopy, type PitchLanguage } from './locale';

type Document = NonNullable<Awaited<ReturnType<typeof readPitchStackingPlan>>>['document'];

export function nativeHistoricalFloors(document: Document) {
  const sources = new Map(document.sources.map(source => [source.id, source]));
  return document.towers.flatMap(tower => tower.floors.map(floor => {
    // A floor is known only if every listed unit agrees on a verified, dated status.
    const states = new Set(floor.units.map(unit => {
      const source = sources.get(unit.sourceId);
      const verified = unit.verification === 'verified' && source?.reviewState === 'verified';
      const dated = source?.businessDate && ['source_data_as_of', 'owner_confirmed'].includes(source.dateKind);
      return verified && dated ? unit.sourceStatus : 'unknown';
    }));
    const status = states.size === 1 && states.has('vacant') ? 'available'
      : states.size === 1 && states.has('occupied') ? 'leased' : 'unconfirmed';
    return { label: document.towers.length > 1 ? `${tower.name} · ${floor.code}` : floor.code,
      area: floor.areaSqm ?? undefined, status } as const;
  }));
}

export async function readNativeStacking(ctx: PitchContext, buildingId: string, selection: StackingSelection, language?: PitchLanguage) {
  const visual = await readPitchStackingPlan(ctx, buildingId, selection);
  if (!visual) return [];
  const floors = nativeHistoricalFloors(visual.document);
  const title = pitchCopy(language, '历史楼层分布', 'Historical floor schedule');
  const sourceNote = pitchCopy(language, '历史销控快照 · 当前可得性须向业主复核', 'Historical snapshot · verify current availability with the landlord');
  const stackingReference = pinnedVisualInput.parse(visual.reference);
  return Array.from({ length: Math.ceil(floors.length / 9) }, (_, index) => ({
    ...createCommercialTemplate('stacking-plan', `${historicalFloorPagePrefix}${index + 1}`, title),
    delivery: undefined, specs: [{ label: pitchCopy(language, '楼宇', 'Building'), value: visual.document.building.name }],
    floors: floors.slice(index * 9, (index + 1) * 9), sourceNote, stackingReference,
  }));
}
