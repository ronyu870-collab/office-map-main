import 'server-only';
import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { MAP_SUBMARKETS, MAP_SUBMARKETS_SECONDARY } from '@/src/app/map/model/mapDomain';
import { normalizeMapSubmarket, officeGrade, submarketDatabaseNames } from '@/src/app/map/model/marketIdentity';
import { classifyResearchMarket } from '@/src/app/map/model/submarketProductResearch';
import { readSubmarketProfileRow } from '@/src/app/map/model/submarketProfile';
import { coreOfficeMarkets, marketRepresentative, latestReportQuarter, readReportBuildings, readReportSupply, reportSupplyByMarket, reportQuarterStats, reportMetric, roundMetric } from './researchMarketData';
import { readPagedRows } from '@/src/utils/readPagedRows';
import { isFormalQuarterlyFact, latestFormalMetric, quarterKey, quarterLabel } from '@/src/app/map/model/quarterlyFacts';
import { BUILDING_PHOTO_TABLE, photoSummaries } from '@/src/lib/building-photos/model';
import {
  createEvidence,
  createEvidencePackage,
  verifyEvidencePackage,
  type EvidenceAccessPolicy,
  type EvidenceInput,
  type EvidenceValue,
} from '@/src/lib/business-core/evidence';
import { resolveBuildingId } from '@/src/services/buildingIdentity';
import type {
  AtlasBuildingRow,
  AtlasEvidenceSummary,
  BeijingSubmarketAtlasPayload,
  BuildingAssetDossierPayload,
  BuildingMetricHistoryPoint,
  SubmarketAtlasEntry,
} from './atlasTypes';

export const SIXTEEN_SUBMARKETS: readonly string[] = [
  ...MAP_SUBMARKETS.filter(name => name !== '其他'),
  ...MAP_SUBMARKETS_SECONDARY,
];

export type AtlasActor = Readonly<{
  actorId: string;
  effectiveUserId: string;
  sessionId: string;
}>;

type RawMetricRow = {
  id?: string;
  building_id: string;
  record_year: number;
  record_quarter: number;
  total_area?: number | null;
  net_effective_rent?: number | null;
  vacant_area?: number | null;
  vacancy_rate?: number | null;
  is_locked?: boolean | null;
  is_draft?: boolean | null;
  data_source?: string | null;
};

type RawBuildingRow = {
  id: string;
  name: string;
  former_names?: string[] | null;
  submarket?: string | null;
  district?: string | null;
  grade?: string | null;
  completion_year?: string | number | null;
  leasable_area?: number | null;
  leed_certification?: string | null;
  property_management?: string | null;
  building_metrics?: RawMetricRow[] | null;
};

function finiteNum(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function formatMetricPeriod(row: Pick<RawMetricRow, 'record_year' | 'record_quarter'>): string {
  return `${row.record_year}Q${row.record_quarter}`;
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function evidenceSafe(value: unknown): EvidenceValue {
  return JSON.parse(
    JSON.stringify(value, (_key, child: unknown) => {
      if (typeof child === 'number' && !Number.isFinite(child)) return null;
      return child;
    }),
  ) as EvidenceValue;
}

function buildEvidenceSummary(
  scopeTag: string,
  actor: AtlasActor,
  items: Array<{
    entityIds: string[];
    sourceType: string;
    metric: string;
    period: unknown;
    value: unknown;
    unit: string | null;
    quality: unknown;
  }>,
): AtlasEvidenceSummary {
  const permissionRevision = createHash('sha256')
    .update(JSON.stringify({ scopeTag, actorId: actor.actorId, effectiveUserId: actor.effectiveUserId }))
    .digest('hex')
    .slice(0, 16);

  const accessPolicy: EvidenceAccessPolicy = {
    actorId: actor.actorId,
    effectiveUserId: actor.effectiveUserId,
    sessionId: actor.sessionId,
    policyVersion: 'research-studio-atlas/1',
    permissionRevision,
    classification: 'internal',
    exportAllowedAtRead: true,
    externalModel: 'requires_disclosure_check',
  };

  const inputs: EvidenceInput[] = items.map(item => ({
    entityIds: item.entityIds.length ? item.entityIds : ['market:beijing'],
    sourceType: item.sourceType,
    sourceVersion: 'live-catalog/1',
    observedAt: new Date().toISOString().slice(0, 10),
    period: evidenceSafe(item.period),
    metric: item.metric,
    value: evidenceSafe(item.value),
    unit: item.unit,
    scope: evidenceSafe({ scopeTag }),
    quality: evidenceSafe(item.quality),
    accessPolicy,
  }));

  const bundle = createEvidencePackage(inputs.map(input => createEvidence(input)));
  return {
    version: bundle.version,
    packageId: bundle.packageId,
    digest: bundle.digest,
    verified: verifyEvidencePackage(bundle, bundle.digest),
    itemCount: bundle.evidence.length,
    permissionRevision,
  };
}

export async function loadBeijingSubmarketAtlas(
  client: SupabaseClient,
  actor: AtlasActor,
): Promise<BeijingSubmarketAtlasPayload> {
  const [catalog, profiles, supplies, photos] = await Promise.all([
    readReportBuildings(client),
    readPagedRows((from, to) => client.from('map_submarket_profiles')
      .select('submarket,headline,overview,industries,transport,policies,insights,research,is_published')
      .eq('is_published', true).order('submarket').range(from, to)),
    readReportSupply(client),
    readPagedRows((from, to) => client.from(BUILDING_PHOTO_TABLE)
      .select('id,building_id').eq('status', 'ready').order('id').range(from, to)),
  ]);
  const buildings = catalog.filter(b => SIXTEEN_SUBMARKETS.includes(normalizeMapSubmarket(b.submarket)));
  const currentPeriod = latestReportQuarter(buildings);
  const photoCountByBuilding = new Map<string, number>();
  for (const row of photos as Array<{ building_id: string }>) {
    photoCountByBuilding.set(row.building_id, (photoCountByBuilding.get(row.building_id) ?? 0) + 1);
  }
  const profileBySubmarket = new Map((profiles as Array<Record<string, unknown>>)
    .filter(row => row.is_published === true).map(row => [normalizeMapSubmarket(row.submarket), row]));

  const grouped = new Map<string, AtlasBuildingRow[]>();
  for (const name of SIXTEEN_SUBMARKETS) grouped.set(name, []);

  const allRows: AtlasBuildingRow[] = [];
  for (const raw of buildings) {
    const submarket = normalizeMapSubmarket(raw.submarket);
    if (!grouped.has(submarket)) continue;

    const formal = latestFormalMetric(raw.building_metrics ?? []);
    const gradeKind = officeGrade(raw.grade);
    const productType = gradeKind === 'park' ? 'park' : gradeKind === 'a' || gradeKind === 'b' ? 'office' : 'other';
    const { totalAreaSqm, rent, vacancyRate } = reportMetric(formal);

    const row: AtlasBuildingRow = {
      id: raw.id,
      name: raw.name,
      submarket,
      district: raw.district ?? null,
      grade: raw.grade ?? null,
      productType,
      address: null,
      completionYear: raw.completion_year != null ? String(raw.completion_year) : null,
      totalAreaSqm,
      latestPeriod: formal ? quarterLabel(quarterKey(formal)!) : null,
      rent,
      vacancyRate,
      leed: raw.leed_certification ?? null,
      photoCount: photoCountByBuilding.get(raw.id) ?? 0,
    };

    grouped.get(submarket)!.push(row);
    allRows.push(row);
  }

  const officeRows = buildings.filter(b => ['a', 'b'].includes(officeGrade(b.grade)));
  const parkRows = buildings.filter(b => officeGrade(b.grade) === 'park');
  const officeBench = reportQuarterStats(officeRows, currentPeriod);
  const parkBench = reportQuarterStats(parkRows, currentPeriod);

  const submarkets: SubmarketAtlasEntry[] = SIXTEEN_SUBMARKETS.map(name => {
    const items = (grouped.get(name) ?? []).sort((a, b) => (b.totalAreaSqm ?? 0) - (a.totalAreaSqm ?? 0));
    const classification = classifyResearchMarket(
      name,
      items.map(i => ({ id: i.id, grade: i.grade })),
    );
    const cohort = buildings.filter(b => normalizeMapSubmarket(b.submarket) === name && officeGrade(b.grade) !== 'other');
    const stats = reportQuarterStats(cohort, currentPeriod);
    const representative = marketRepresentative(stats);
    const sampleStatus: SubmarketAtlasEntry['sampleStatus'] = items.length === 0
      ? 'empty' : stats.rentSampleCount >= 2 || stats.vacancySampleCount >= 2 ? 'sufficient' : 'sparse';
    const profile = profileBySubmarket.get(name);
    const parsedProfile = profile ? readSubmarketProfileRow(profile, name) : null;
    const future = reportSupplyByMarket(supplies, name);

    return {
      submarket: name,
      marketType: classification.type,
      tier: coreOfficeMarkets.has(name) ? 'core' : 'emerging_park',
      buildingCount: items.length,
      officeCount: classification.officeCount,
      parkCount: classification.parkCount,
      totalStockSqm: stats.areaSamples ? Math.round(stats.stockArea) : null,
      latestPeriod: currentPeriod === null ? null : quarterLabel(currentPeriod),
      avgRent: representative.rent === null ? null : roundMetric(representative.rent),
      rentSampleCount: stats.rentSampleCount,
      avgVacancyRate: representative.vacancyPct === null ? null : roundMetric(representative.vacancyPct),
      vacancySampleCount: stats.vacancySampleCount,
      sampleStatus,
      futureSupplyCount: future.count,
      futureSupplySqm: future.area === null ? (future.count === 0 ? 0 : null) : Math.round(future.area),
      profilePublished: Boolean(profile),
      positioning: parsedProfile?.research?.positioning || parsedProfile?.headline || '',
      headline: parsedProfile?.headline || '',
      overview: parsedProfile?.overview || '',
      industries: parsedProfile?.industries || '',
      transport: parsedProfile?.transport || '',
      policies: (parsedProfile?.policies ?? []).slice(0, 6).map(p => ({
        title: p.title,
        issuer: p.issuer,
        summary: p.summary,
        asOf: p.asOf,
      })),
      insights: (parsedProfile?.insights ?? []).slice(0, 4).map(i => ({
        title: i.title,
        body: i.body,
        author: i.author,
        asOf: i.asOf,
      })),
      buildings: items,
    };
  });

  const evidence = buildEvidenceSummary(
    'beijing-16-submarket-atlas',
    actor,
    submarkets.map(entry => ({
      entityIds: [`submarket:${entry.submarket}`],
      sourceType: 'tracked-buildings-and-metrics',
      metric: 'submarket_atlas_snapshot',
      period: entry.latestPeriod,
      value: {
        submarket: entry.submarket,
        marketType: entry.marketType,
        buildingCount: entry.buildingCount,
        avgRent: entry.avgRent,
        avgVacancyRate: entry.avgVacancyRate,
        futureSupplyCount: entry.futureSupplyCount,
      },
      unit: 'CNY/sqm/month | % | count',
      quality: {
        sampleStatus: entry.sampleStatus,
        rentSampleCount: entry.rentSampleCount,
        vacancySampleCount: entry.vacancySampleCount,
        profilePublished: entry.profilePublished,
      },
    })),
  );

  return {
    generatedAt: new Date().toISOString(),
    totalSubmarkets: submarkets.length,
    totalBuildings: allRows.length,
    officeBenchmark: {
      avgRent: officeBench.rentSampleCount < 2 || officeBench.rent === null ? null : roundMetric(officeBench.rent),
      avgVacancyRate: officeBench.vacancySampleCount < 2 || officeBench.vacancyPct === null ? null : roundMetric(officeBench.vacancyPct),
      sampleBuildings: currentPeriod === null ? 0 : officeBench.periods[quarterLabel(currentPeriod)] ?? 0,
    },
    parkBenchmark: {
      avgRent: parkBench.rentSampleCount < 2 || parkBench.rent === null ? null : roundMetric(parkBench.rent),
      avgVacancyRate: parkBench.vacancySampleCount < 2 || parkBench.vacancyPct === null ? null : roundMetric(parkBench.vacancyPct),
      sampleBuildings: currentPeriod === null ? 0 : parkBench.periods[quarterLabel(currentPeriod)] ?? 0,
    },
    submarkets,
    evidence,
  };
}

export async function loadBuildingAssetDossier(
  client: SupabaseClient,
  requestedBuildingId: string,
  actor: AtlasActor,
): Promise<BuildingAssetDossierPayload | null> {
  const canonicalId = await resolveBuildingId(client, requestedBuildingId);

  const { data: building, error: buildingError } = await client
    .from('buildings')
    .select(
      'id,name,former_names,submarket,district,grade,completion_year,leasable_area,leed_certification,property_management',
    )
    .eq('id', canonicalId)
    .eq('is_active', true)
    .eq('tracking_scope', 'tracked')
    .or('project_type.neq.future,project_type.is.null')
    .maybeSingle();

  if (buildingError) throw new Error('DOSSIER_BUILDING_READ_FAILED');
  if (!building) return null;

  const b = building as RawBuildingRow;
  const submarket = normalizeMapSubmarket(b.submarket) || '其他';
  const gradeKind = officeGrade(b.grade);
  const productType = gradeKind === 'park' ? 'park' : gradeKind === 'a' || gradeKind === 'b' ? 'office' : 'other';

  const [metricsRes, brochureRes, photosRes, materialsRes, peersRes] = await Promise.all([
    client
      .from('building_metrics')
      .select(
        'id,building_id,record_year,record_quarter,total_area,net_effective_rent,vacant_area,vacancy_rate,is_locked,is_draft,data_source',
      )
      .eq('building_id', canonicalId)
      .eq('is_locked', true)
      .or('is_draft.is.null,is_draft.eq.false')
      .order('record_year', { ascending: true })
      .order('record_quarter', { ascending: true }),
    client
      .from('building_brochure_data')
      .select('*')
      .eq('building_id', canonicalId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    client
      .from(BUILDING_PHOTO_TABLE)
      .select('id,caption')
      .eq('building_id', canonicalId)
      .eq('status', 'ready')
      .order('is_cover', { ascending: false }).order('sort_order')
      .limit(12),
    client
      .from('building_sales_materials')
      .select('id,title,original_name,created_at')
      .eq('building_id', canonicalId)
      .eq('status', 'ready').eq('is_attachment', true)
      .order('created_at', { ascending: false })
      .limit(20),
    readPagedRows((from, to) => client.from('buildings')
      .select('id,name,submarket,grade,building_metrics(id,record_year,record_quarter,total_area,net_effective_rent,vacant_area,is_locked,is_draft)')
      .eq('is_active', true).eq('tracking_scope', 'tracked').or('project_type.neq.future,project_type.is.null')
      .in('submarket', submarketDatabaseNames(submarket)).neq('id', canonicalId).order('id').range(from, to)),
  ]);

  if (metricsRes.error) throw new Error('DOSSIER_METRICS_READ_FAILED');

  if (brochureRes.error || photosRes.error || materialsRes.error) throw new Error('DOSSIER_MATERIALS_READ_FAILED');
  const history: BuildingMetricHistoryPoint[] = ((metricsRes.data ?? []) as RawMetricRow[])
    .filter(isFormalQuarterlyFact).map(row => ({
      period: formatMetricPeriod(row), recordYear: row.record_year, recordQuarter: row.record_quarter,
      ...reportMetric(row), dataSource: row.data_source ?? null,
    }));
  const latest = history.at(-1) ?? null;
  const period = latest ? quarterKey({ record_year: latest.recordYear, record_quarter: latest.recordQuarter }) : null;
  const peers = (peersRes as Parameters<typeof reportQuarterStats>[0])
    .filter(peer => peer.id !== canonicalId && productType !== 'other'
      && (productType === 'park' ? officeGrade(peer.grade) === 'park' : ['a', 'b'].includes(officeGrade(peer.grade))));
  const peerStats = marketRepresentative(reportQuarterStats(peers, period));
  const peerCount = peers.filter(peer => peer.building_metrics?.some(m => isFormalQuarterlyFact(m) && quarterKey(m) === period)).length;
  const brochure = (!brochureRes.error && brochureRes.data ? brochureRes.data : null) as Record<string, unknown> | null;
  const photos = photoSummaries(photosRes.error ? [] : photosRes.data).map(photo => ({
    id: photo.id,
    caption: photo.caption,
    accessUrl: `/api/map/building-photos?building_id=${encodeURIComponent(canonicalId)}&photo_id=${encodeURIComponent(photo.id)}&preview=1`,
  }));

  const materials = ((!materialsRes.error && Array.isArray(materialsRes.data) ? materialsRes.data : []) as Array<{
    id: string;
    title: string | null;
    original_name: string | null;
    created_at: string | null;
  }>)
    .map(m => {
      const title = (m.title || m.original_name || '').trim();
      if (!title) return null;
      const ext = (m.original_name || '').split('.').pop()?.toUpperCase() || '资料';
      return {
        id: m.id,
        title,
        kind: ext.length <= 6 ? ext : '资料',
        createdAt: m.created_at ?? null,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const strOrNull = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

  const evidence = buildEvidenceSummary(`building-dossier:${canonicalId}`, actor, [
    {
      entityIds: [canonicalId],
      sourceType: 'buildings',
      metric: 'building_master_profile',
      period: latest?.period ?? null,
      value: {
        id: canonicalId,
        name: b.name,
        submarket,
        grade: b.grade ?? null,
        rent: latest?.rent ?? null,
        vacancyRate: latest?.vacancyRate ?? null,
      },
      unit: 'CNY/sqm/month | %',
      quality: {
        lockedHistoryCount: history.length,
        brochureAvailable: Boolean(brochure),
        photoCount: photos.length,
        materialCount: materials.length,
      },
    },
    {
      entityIds: [`submarket:${submarket}`],
      sourceType: 'building_metrics',
      metric: 'submarket_peer_benchmark',
      period: latest?.period ?? null,
      value: {
        peerCount: peerCount,
        avgRent: peerStats.rent,
        avgVacancyRate: peerStats.vacancyPct,
      },
      unit: 'CNY/sqm/month | %',
      quality: { productType },
    },
  ]);

  return {
    generatedAt: new Date().toISOString(),
    building: {
      id: canonicalId,
      name: b.name,
      nameEn: strOrNull(brochure?.name_en),
      submarket,
      district: b.district ?? null,
      grade: b.grade ?? null,
      productType,
      address: null,
      completionYear: b.completion_year != null ? String(b.completion_year) : null,
      totalAreaSqm: latest?.totalAreaSqm ?? null,
      leasableAreaSqm: finiteNum(b.leasable_area),
      leed: b.leed_certification ?? null,
      formerNames: Array.isArray(b.former_names) ? b.former_names.filter(Boolean) : [],
    },
    latestOperating: {
      period: latest?.period ?? null,
      rent: latest?.rent ?? null,
      vacancyRate: latest?.vacancyRate ?? null,
      vacantAreaSqm: latest?.vacantAreaSqm ?? null,
      totalAreaSqm: latest?.totalAreaSqm ?? null,
    },
    peerComparison: {
      submarket,
      productLabel: productType === 'park' ? '同区产业园' : productType === 'office' ? '同区写字楼' : '同区同类楼宇',
      peerCount: peerCount,
      submarketAvgRent: peerStats.rent === null ? null : roundMetric(peerStats.rent),
      submarketAvgVacancyRate: peerStats.vacancyPct === null ? null : roundMetric(peerStats.vacancyPct),
      rentDiffVsSubmarket:
        latest?.rent !== null && latest?.rent !== undefined && peerStats.rent !== null
          ? round(latest.rent - peerStats.rent, 1)
          : null,
      vacancyDiffVsSubmarketPct:
        latest?.vacancyRate !== null && latest?.vacancyRate !== undefined && peerStats.vacancyPct !== null
          ? round(latest.vacancyRate - peerStats.vacancyPct, 1)
          : null,
    },
    history,
    brochureSpecs: {
      available: Boolean(brochure),
      address: strOrNull(brochure?.address),
      completionDate: strOrNull(brochure?.completion_date),
      gfaTotalSqm: finiteNum(brochure?.gfa_total),
      gfaOfficeSqm: finiteNum(brochure?.gfa_office),
      standardFloorAreaSqm: finiteNum(brochure?.standard_floor_area),
      heightMeters: finiteNum(brochure?.building_height),
      floorsAbove: finiteNum(brochure?.floors_above),
      floorsBelow: finiteNum(brochure?.floors_below),
      parkingSpaces: finiteNum(brochure?.parking_total),
      elevators: finiteNum(brochure?.elevator_passenger),
      metro: strOrNull(brochure?.metro_access),
      propertyManagement: strOrNull(brochure?.property_management) ?? strOrNull(b.property_management),
      deliveryStandard: strOrNull(brochure?.delivery_standard),
      hvac: strOrNull(brochure?.hvac_system),
      telecom: strOrNull(brochure?.telecom_provider),
      leed: strOrNull(brochure?.leed_certification),
      well: strOrNull(brochure?.well_certification),
      greenStandard: strOrNull(brochure?.green_building_standard),
    },
    photos,
    materials,
    evidence,
  };
}
