import { createHash } from 'node:crypto';
import { z } from 'zod';
import { buildBusinessResult, businessCapabilities, loadBusinessSnapshot, recheckBusinessResults } from './business/research';
import type { businessBindingSchema, BusinessPlan, BusinessSnapshot } from './business/protocol';
import type { RecommendationAdvisoryContext, RecommendationProfile } from './recommendationAdvisory';
import type { RecommendationBuildingSource } from './recommendationEngine';
import type { requireIntelligenceAccess } from './serverContext';

const profileFields = ['metro', 'standardFloorArea', 'leed', 'well', 'greenStandard', 'delivery', 'hvac'] as const;
const buildingId = z.uuid();
const sourceDate = z.iso.date();
const unavailable = new Set(['QUERY_DENIED', 'QUERY_READ_UNAVAILABLE', 'BUSINESS_SCOPE_TOO_LARGE']);

function batches<T>(items: readonly T[], size: number) {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
  return result;
}

function verifiedOfficeUnits(snapshot: BusinessSnapshot) {
  return snapshot.records.flatMap(row => {
    const floor = row.data.find(source => source.table === 'stacking_plan_floors');
    const unit = row.data.find(source => source.table === 'stacking_plan_spaces');
    const unitSource = row.data.find(source => source.table === 'stacking_plan_sources' && Object.hasOwn(source.values, 'sourceDate'));
    const floorSource = row.data.find(source => source.table === 'stacking_plan_sources' && Object.hasOwn(source.values, 'floorSourceDate'));
    const asOf = sourceDate.safeParse(unitSource?.asOf).data;
    if (!row.buildingId || floor?.values.use !== 'office' || unit?.values.verification !== 'verified'
      || unitSource?.values.review !== 'verified' || floorSource?.values.floorReview !== 'verified'
      || !asOf || !sourceDate.safeParse(floorSource.asOf).success) return [];
    const area = Number(unit.values.unitArea);
    const validArea = Number.isFinite(area) && area > 0;
    return [{ id: row.buildingId, asOf, area: validArea ? area : 0, vacant: unit.values.status === 'vacant' && validArea }];
  });
}

export async function loadRecommendationAdvisory(
  context: Awaited<ReturnType<typeof requireIntelligenceAccess>>,
  shortlist: readonly RecommendationBuildingSource[],
  signal: AbortSignal,
) {
  const ids = shortlist.map(item => item.id).filter(id => buildingId.safeParse(id).success);
  if (!ids.length) return null;
  const { client, identity, authority } = context;
  const optionalSignal = AbortSignal.any([signal, AbortSignal.timeout(4_000)]);
  const capabilities = await businessCapabilities(client, identity, optionalSignal).catch(error => {
    signal.throwIfAborted();
    if (optionalSignal.aborted) return null;
    throw error;
  });
  if (!capabilities || !('allowed' in capabilities)) return null;

  const plans: BusinessPlan[] = [];
  const fields = profileFields.filter(field => capabilities.profileFields.includes(field));
  for (const buildingIds of batches(ids, 20)) {
    if (capabilities.modules.includes('profile') && fields.length) plans.push({ tool: 'query_building_dossier', buildingIds, fields });
    if (capabilities.modules.includes('stacking')) plans.push({ tool: 'query_stacking_plan', buildingIds });
  }
  if (authority.allBuildings && capabilities.modules.includes('supply')) {
    const markets = [...new Set(shortlist.map(item => item.submarket).filter(market => market && market.length <= 80))];
    for (const submarkets of batches(markets, 8)) plans.push({ tool: 'query_future_supply', submarkets, source: 'catalog' });
  }

  const snapshots = await Promise.all(plans.map(async plan => {
    try {
      const snapshot = await loadBusinessSnapshot(client, identity, optionalSignal, plan);
      // Keep supplemental records within the exact request scope.
      if (plan.tool === 'query_future_supply') {
        if (snapshot.records.some(row => !plan.submarkets.includes(row.data[0]?.values.submarket ?? ''))) throw new Error('QUERY_DENIED');
      } else if (plan.tool === 'query_building_dossier' || plan.tool === 'query_stacking_plan') {
        if (snapshot.records.some(row => !row.buildingId || !plan.buildingIds.includes(row.buildingId))) throw new Error('QUERY_DENIED');
      }
      return { plan, snapshot };
    } catch (error) {
      signal.throwIfAborted();
      if (optionalSignal.aborted || error instanceof Error && unavailable.has(error.message)) return null;
      throw error;
    }
  }));

  const profiles = new Map<string, RecommendationProfile>();
  const vacantUnits = new Map<string, { asOf: string; area: number }[]>();
  const futureSupply = new Map<string, number>();
  const businessBindings: z.infer<typeof businessBindingSchema>[] = [];
  for (const record of snapshots) {
    if (!record) continue;
    const { plan, snapshot } = record;
    businessBindings.push({ plan, permissionRevision: snapshot.permission_revision,
      snapshotHash: createHash('sha256').update(JSON.stringify(snapshot)).digest('hex') });
    if (plan.tool === 'query_building_dossier') {
      const result = buildBusinessResult(snapshot, plan);
      for (const { entityId, cells } of result.table.rows) {
        const text = (key: string) => {
          const cell = cells[key];
          return cell?.kind === 'text' ? cell.value : null;
        };
        profiles.set(entityId, {
          metroAccess: text('metro'), standardFloorArea: cells.standardFloorArea?.kind === 'number' ? cells.standardFloorArea.value.numeric : null,
          leedCertification: text('leed'), wellCertification: text('well'), greenBuildingStandard: text('greenStandard'),
          delivery: text('delivery'), hvac: text('hvac'),
        });
      }
    } else if (plan.tool === 'query_stacking_plan') {
      const units = verifiedOfficeUnits(snapshot).sort((a, b) => b.asOf.localeCompare(a.asOf) || b.area - a.area);
      const latestDate = new Map<string, string>();
      for (const { id, asOf, area, vacant } of units) {
        if (!latestDate.has(id)) latestDate.set(id, asOf);
        if (vacant && latestDate.get(id) === asOf) {
          const collection = vacantUnits.get(id) ?? [];
          collection.push({ asOf, area });
          vacantUnits.set(id, collection);
        }
      }
    } else if (plan.tool === 'query_future_supply') {
      const seen = new Set<string>();
      for (const row of snapshot.records) {
        const source = row.data[0];
        const market = source?.values.submarket;
        if (source?.table !== 'future_supplies' || !market || seen.has(row.id)
          || source.values.status !== 'future' || source.values.entered !== 'false') continue;
        seen.add(row.id);
        futureSupply.set(market, (futureSupply.get(market) ?? 0) + 1);
      }
    }
  }
  return {
    data: { profiles, vacantUnits, futureSupply } satisfies RecommendationAdvisoryContext,
    businessBindings,
    recheck: () => Promise.all(businessBindings.map(binding =>
      recheckBusinessResults(client, identity, signal, [{ parameters: { businessBindings: [binding] } }]))),
  };
}
