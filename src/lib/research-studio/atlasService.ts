import 'server-only';
import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { MAP_SUBMARKETS, MAP_SUBMARKETS_SECONDARY } from '@/src/app/map/model/mapDomain';
import { normalizeMapSubmarket, officeGrade, submarketDatabaseNames } from '@/src/app/map/model/marketIdentity';
import { classifyResearchMarket } from '@/src/app/map/model/submarketProductResearch';
import { readSubmarketProfileRow } from '@/src/app/map/model/submarketProfile';
import { latestFormalMetric } from '@/src/app/map/model/quarterlyFacts';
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

const CORE_SUBMARKET_SET = new Set(MAP_SUBMARKETS.filter(name => name !== '其他'));

// Authentic positioning defaults strictly describing each submarket's structural role (no fabricated numbers)
const SUBMARKET_POSITIONING_DEFAULTS: Record<string, string> = {
  CBD: '高端写字楼核心区，总部经济、跨国企业与超甲级资产集聚',
  金融街: '金融机构核心集聚区，供给稀缺且租金与空置韧性突出',
  中关村: '科技研发与高校创新策源地，头部互联网与硬科技企业集中',
  东城商务区: '核心区商务枢纽，央国企与专业服务办公底盘稳固',
  燕莎: '涉外使馆区与机场走廊节点，兼顾跨国总部与中高端办公',
  亚奥: '北中轴大型综合商务片区，体量充裕且承接科技与体育文创需求',
  '望京-酒仙桥': '写字楼与产业园商办混合走廊，互联网、汽车科技与跨国研发并存',
  丽泽: '西南新兴金融商务区，次新甲级集中入市并以高性价比承接外溢',
  通州: '城市副中心运河商务区，后续新增供应体量集中，处于培育去化期',
  上地: '海淀北部成熟软件与互联网研发产业园区集群',
  亦庄: '北京经济技术开发区，先进制造、生物医药与智能网联研发基地',
  北清路: '海淀北部科创产业带，硬科技、人工智能与生命科学园区集中',
  通惠河传媒走廊: '朝阳东部文化传媒与创意产业园区带',
  丰台科技园: '西南成熟科技与轨道交通、航天军工产业园片区',
  玉渊潭: '西三环政商与科教混合办公片区',
  四季青: '西四环低密生态与研发办公园区片区',
};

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
  address?: string | null;
  completion_year?: string | number | null;
  total_area?: number | null;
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

function normalizeVacancyPct(rawRate: number | null, vacantArea: number | null, totalArea: number | null): number | null {
  if (rawRate !== null) {
    // Store rates consistently as 0–100 percentage points
    return round(rawRate > 0 && rawRate <= 1 ? rawRate * 100 : rawRate, 1);
  }
  if (vacantArea !== null && totalArea !== null && totalArea > 0) {
    return round((vacantArea / totalArea) * 100, 1);
  }
  return null;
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

function computeWeightedStats(rows: AtlasBuildingRow[]) {
  let rentWeightedSum = 0;
  let rentWeightTotal = 0;
  let rentCount = 0;
  let simpleRentSum = 0;

  let vacWeightedSum = 0;
  let vacWeightTotal = 0;
  let vacCount = 0;
  let simpleVacSum = 0;

  let latestYear = 0;
  let latestQuarter = 0;

  for (const row of rows) {
    const weight = row.totalAreaSqm && row.totalAreaSqm > 0 ? row.totalAreaSqm : 0;
    if (row.rent !== null && row.rent > 0) {
      rentCount += 1;
      simpleRentSum += row.rent;
      if (weight > 0) {
        rentWeightedSum += row.rent * weight;
        rentWeightTotal += weight;
      }
    }
    if (row.vacancyRate !== null && row.vacancyRate >= 0) {
      vacCount += 1;
      simpleVacSum += row.vacancyRate;
      if (weight > 0) {
        vacWeightedSum += row.vacancyRate * weight;
        vacWeightTotal += weight;
      }
    }
    if (row.latestPeriod) {
      const m = row.latestPeriod.match(/^(\d{4})Q([1-4])$/);
      if (m) {
        const y = Number(m[1]);
        const q = Number(m[2]);
        if (y > latestYear || (y === latestYear && q > latestQuarter)) {
          latestYear = y;
          latestQuarter = q;
        }
      }
    }
  }

  const avgRent =
    rentCount === 0
      ? null
      : round(rentWeightTotal > 0 ? rentWeightedSum / rentWeightTotal : simpleRentSum / rentCount, 1);
  const avgVacancyRate =
    vacCount === 0
      ? null
      : round(vacWeightTotal > 0 ? vacWeightedSum / vacWeightTotal : simpleVacSum / vacCount, 1);
  const latestPeriod = latestYear > 0 ? `${latestYear}Q${latestQuarter}` : null;

  return { avgRent, rentCount, avgVacancyRate, vacCount, latestPeriod };
}

export async function loadBeijingSubmarketAtlas(
  client: SupabaseClient,
  actor: AtlasActor,
): Promise<BeijingSubmarketAtlasPayload> {
  const [buildingsRes, profilesRes, futureRes, photosRes] = await Promise.all([
    client
      .from('buildings')
      .select(
        'id,name,submarket,district,grade,address,completion_year,total_area,leed_certification,building_metrics(record_year,record_quarter,total_area,net_effective_rent,vacant_area,vacancy_rate,is_locked,is_draft)',
      )
      .eq('is_active', true)
      .eq('tracking_scope', 'tracked')
      .or('project_type.neq.future,project_type.is.null')
      .limit(1200),
    client.from('map_submarket_profiles').select('*').limit(100),
    client.from('future_supplies').select('id,submarket,office_area,total_area,status').limit(500),
    client.from(BUILDING_PHOTO_TABLE).select('id,building_id').eq('status', 'ready').limit(2000),
  ]);

  if (buildingsRes.error) {
    throw new Error('ATLAS_BUILDINGS_READ_FAILED');
  }

  const photoCountByBuilding = new Map<string, number>();
  if (!photosRes.error && Array.isArray(photosRes.data)) {
    for (const row of photosRes.data as Array<{ building_id: string }>) {
      photoCountByBuilding.set(row.building_id, (photoCountByBuilding.get(row.building_id) ?? 0) + 1);
    }
  }

  const profileBySubmarket = new Map<string, { published: boolean; raw: Record<string, unknown> }>();
  if (!profilesRes.error && Array.isArray(profilesRes.data)) {
    for (const row of profilesRes.data as Array<Record<string, unknown>>) {
      const normalized = normalizeMapSubmarket(row.submarket);
      if (normalized) {
        profileBySubmarket.set(normalized, { published: row.is_published === true, raw: row });
      }
    }
  }

  const futureBySubmarket = new Map<string, { count: number; area: number }>();
  if (!futureRes.error && Array.isArray(futureRes.data)) {
    for (const row of futureRes.data as Array<Record<string, unknown>>) {
      const status = String(row.status ?? '').toLowerCase();
      if (status === 'entered' || status === 'cancelled') continue;
      const sm = normalizeMapSubmarket(row.submarket);
      if (!sm) continue;
      const cur = futureBySubmarket.get(sm) ?? { count: 0, area: 0 };
      const sqm = finiteNum(row.office_area) ?? finiteNum(row.total_area) ?? 0;
      cur.count += 1;
      cur.area += sqm;
      futureBySubmarket.set(sm, cur);
    }
  }

  const grouped = new Map<string, AtlasBuildingRow[]>();
  for (const name of SIXTEEN_SUBMARKETS) grouped.set(name, []);

  const allRows: AtlasBuildingRow[] = [];
  for (const raw of (buildingsRes.data ?? []) as RawBuildingRow[]) {
    const submarket = normalizeMapSubmarket(raw.submarket);
    if (!grouped.has(submarket)) continue;

    const formal = latestFormalMetric(raw.building_metrics ?? []);
    const gradeKind = officeGrade(raw.grade);
    const productType = gradeKind === 'park' ? 'park' : gradeKind === 'a' || gradeKind === 'b' ? 'office' : 'other';
    const totalAreaSqm = finiteNum(formal?.total_area) ?? finiteNum(raw.total_area);
    const rent = finiteNum(formal?.net_effective_rent);
    const vacancyRate = normalizeVacancyPct(
      finiteNum(formal?.vacancy_rate),
      finiteNum(formal?.vacant_area),
      totalAreaSqm,
    );

    const row: AtlasBuildingRow = {
      id: raw.id,
      name: raw.name,
      submarket,
      district: raw.district ?? null,
      grade: raw.grade ?? null,
      productType,
      address: raw.address ?? null,
      completionYear: raw.completion_year != null ? String(raw.completion_year) : null,
      totalAreaSqm,
      latestPeriod: formal ? formatMetricPeriod(formal) : null,
      rent: rent !== null ? round(rent, 1) : null,
      vacancyRate,
      leed: raw.leed_certification ?? null,
      photoCount: photoCountByBuilding.get(raw.id) ?? 0,
    };

    grouped.get(submarket)!.push(row);
    allRows.push(row);
  }

  const officeRows = allRows.filter(r => r.productType === 'office');
  const parkRows = allRows.filter(r => r.productType === 'park');
  const officeBench = computeWeightedStats(officeRows);
  const parkBench = computeWeightedStats(parkRows);

  const submarkets: SubmarketAtlasEntry[] = SIXTEEN_SUBMARKETS.map(name => {
    const items = (grouped.get(name) ?? []).sort((a, b) => (b.totalAreaSqm ?? 0) - (a.totalAreaSqm ?? 0));
    const classification = classifyResearchMarket(
      name,
      items.map(i => ({ id: i.id, grade: i.grade })),
    );
    const stats = computeWeightedStats(items);
    const totalStockSqm = items.reduce((sum, item) => sum + (item.totalAreaSqm ?? 0), 0);
    const sampleStatus: SubmarketAtlasEntry['sampleStatus'] =
      items.length === 0
        ? 'empty'
        : stats.rentCount >= 2 || stats.vacCount >= 2
          ? 'sufficient'
          : 'sparse';

    const rawProfileRecord = profileBySubmarket.get(name);
    const published = rawProfileRecord?.published === true;
    const parsedProfile = published ? readSubmarketProfileRow(rawProfileRecord.raw, name) : null;
    const future = futureBySubmarket.get(name) ?? { count: 0, area: 0 };

    return {
      submarket: name,
      marketType: classification.type,
      tier: CORE_SUBMARKET_SET.has(name) ? 'core' : 'emerging_park',
      buildingCount: items.length,
      officeCount: classification.officeCount,
      parkCount: classification.parkCount,
      totalStockSqm: Math.round(totalStockSqm),
      latestPeriod: stats.latestPeriod,
      avgRent: stats.avgRent,
      rentSampleCount: stats.rentCount,
      avgVacancyRate: stats.avgVacancyRate,
      vacancySampleCount: stats.vacCount,
      sampleStatus,
      futureSupplyCount: future.count,
      futureSupplySqm: Math.round(future.area),
      profilePublished: published,
      positioning:
        parsedProfile?.research?.positioning
        || parsedProfile?.headline
        || SUBMARKET_POSITIONING_DEFAULTS[name]
        || '北京重点办公片区',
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
      avgRent: officeBench.avgRent,
      avgVacancyRate: officeBench.avgVacancyRate,
      sampleBuildings: officeRows.length,
    },
    parkBenchmark: {
      avgRent: parkBench.avgRent,
      avgVacancyRate: parkBench.avgVacancyRate,
      sampleBuildings: parkRows.length,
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
      .order('sort_order')
      .limit(12),
    client
      .from('building_sales_materials')
      .select('id,title,original_name,created_at')
      .eq('building_id', canonicalId)
      .eq('status', 'ready')
      .order('created_at', { ascending: false })
      .limit(20),
    client
      .from('buildings')
      .select(
        'id,name,submarket,grade,building_metrics(record_year,record_quarter,total_area,net_effective_rent,vacant_area,vacancy_rate,is_locked,is_draft)',
      )
      .eq('is_active', true)
      .eq('tracking_scope', 'tracked')
      .or('project_type.neq.future,project_type.is.null')
      .in('submarket', submarketDatabaseNames(submarket))
      .limit(300),
  ]);

  if (metricsRes.error) throw new Error('DOSSIER_METRICS_READ_FAILED');

  const history: BuildingMetricHistoryPoint[] = ((metricsRes.data ?? []) as RawMetricRow[]).map(row => {
    const area = finiteNum(row.total_area);
    const rent = finiteNum(row.net_effective_rent);
    const vacantAreaSqm = finiteNum(row.vacant_area);
    return {
      period: formatMetricPeriod(row),
      recordYear: row.record_year,
      recordQuarter: row.record_quarter,
      rent: rent !== null ? round(rent, 1) : null,
      vacancyRate: normalizeVacancyPct(finiteNum(row.vacancy_rate), vacantAreaSqm, area),
      vacantAreaSqm,
      totalAreaSqm: area,
      dataSource: row.data_source ?? null,
    };
  });

  const latest = history[history.length - 1] ?? null;

  // Compute same-submarket peer benchmark (matching product type: office vs park)
  const peerRows: AtlasBuildingRow[] = [];
  if (!peersRes.error && Array.isArray(peersRes.data)) {
    for (const peer of peersRes.data as RawBuildingRow[]) {
      const peerGrade = officeGrade(peer.grade);
      const peerProduct = peerGrade === 'park' ? 'park' : peerGrade === 'a' || peerGrade === 'b' ? 'office' : 'other';
      if (productType !== 'other' && peerProduct !== productType) continue;
      const peerLatest = latestFormalMetric(peer.building_metrics ?? []);
      const peerArea = finiteNum(peerLatest?.total_area);
      const peerRent = finiteNum(peerLatest?.net_effective_rent);
      const peerVac = normalizeVacancyPct(
        finiteNum(peerLatest?.vacancy_rate),
        finiteNum(peerLatest?.vacant_area),
        peerArea,
      );
      peerRows.push({
        id: peer.id,
        name: peer.name,
        submarket,
        district: null,
        grade: peer.grade ?? null,
        productType: peerProduct,
        address: null,
        completionYear: null,
        totalAreaSqm: peerArea,
        latestPeriod: peerLatest ? formatMetricPeriod(peerLatest) : null,
        rent: peerRent !== null ? round(peerRent, 1) : null,
        vacancyRate: peerVac,
        leed: null,
        photoCount: 0,
      });
    }
  }
  const peerStats = computeWeightedStats(peerRows);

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
      period: peerStats.latestPeriod,
      value: {
        peerCount: peerRows.length,
        avgRent: peerStats.avgRent,
        avgVacancyRate: peerStats.avgVacancyRate,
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
      productLabel: productType === 'park' ? '同区产业园' : '同区写字楼',
      peerCount: peerRows.length,
      submarketAvgRent: peerStats.avgRent,
      submarketAvgVacancyRate: peerStats.avgVacancyRate,
      rentDiffVsSubmarket:
        latest?.rent !== null && latest?.rent !== undefined && peerStats.avgRent !== null
          ? round(latest.rent - peerStats.avgRent, 1)
          : null,
      vacancyDiffVsSubmarketPct:
        latest?.vacancyRate !== null && latest?.vacancyRate !== undefined && peerStats.avgVacancyRate !== null
          ? round(latest.vacancyRate - peerStats.avgVacancyRate, 1)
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
