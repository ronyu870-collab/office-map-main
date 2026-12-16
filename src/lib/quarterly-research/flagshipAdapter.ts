import 'server-only';
import { readPagedRows } from '@/src/utils/readPagedRows';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getPreviousResearchEdition, isResearchEditionId, researchEditions, type ResearchEditionId } from '@/src/config/quarterlyResearch';
import type { QuarterlyEditionSummary } from '@/src/lib/research-studio/aiReportTypes';
import {
  normalizeSubmarket,
  resolveBuildingEntity,
  type BuildingIdentity,
} from '@/src/lib/business-core/entities';
import {
  createEvidence,
  createEvidencePackage,
  verifyEvidencePackage,
  type EvidenceAccessPolicy,
  type EvidenceInput,
  type EvidencePackage,
  type EvidenceValue,
} from '@/src/lib/business-core/evidence';
import { BUILDING_PHOTO_TABLE, photoSummaries } from '@/src/lib/building-photos/model';
import { formatVacancyChange } from './formatVacancyChange';
import type {
  FocusProjectItem,
  HistoryPoint,
  LinkedBuildingAsset,
  MapPathShape,
  QuarterlyFlagshipPayload,
  ResearchDataStatus,
  SubmarketMetricRow,
} from './flagshipTypes';

type RawMetric = {
  area: string;
  period: string;
  source?: string;
  stock_10k_sqm?: string | number | null;
  rent?: string | number | null;
  rent_qoq_reported?: string | null;
  rent_yoy_reported?: string | null;
  vacancy?: string | number | null;
  vacancy_qoq_reported?: string | null;
  vacancy_yoy_reported?: string | null;
  vacancy_qoq_original?: number | null;
  value_status?: Record<string, string>;
};

type RawEditionBundle = {
  pack: {
    id: string;
    title: string;
    status?: string;
    scope?: string;
    source_version?: string;
    observation_period?: string;
    areas?: string[];
    default_regions?: string[];
    headline?: string;
    intro?: string;
    editorial_source?: string;
    metrics?: RawMetric[];
    prior_disclosed?: RawMetric[];
    industry?: {
      period?: string;
      basis?: string;
      source?: string;
      scope_note?: string;
      items?: Array<{ name: string; value: number; status?: string }>;
    };
    forecast?: {
      unit?: string;
      years?: string[];
      a?: Record<string, number[]>;
      ab?: Record<string, number[]>;
      source?: string;
      shares_a?: Array<[string, number]>;
      shares_ab?: Array<[string, number]>;
    };
    leed?: {source?:string;sample_date_note?:string;rows?:Array<{area:string;rent_premium_percent?:string;certified_vacancy_percent?:string;noncertified_vacancy_percent?:string}>};
    unit_notes?: Record<string, string>;
    limitations?: string[];
  };
  report: {
    id: string;
    title?: string;
    short_title?: string;
    previous_id?: string;
    previous_short_title?: string;
    section_titles?: RawSectionTitles;
    source_sha256?: string;
    source_label?: string;
    report_file?: string;
    city?: {
      absorption?: number | null;
      absorption_previous?: number | null;
      absorption_ytd?: number | null;
      supply?: number | null;
      new_projects?: number | null;
      source?: string;
    };
    stock?: {
      total?: number | null;
      grade_a?: number | null;
      premium?: number | null;
      regular?: number | null;
      grade_b?: number | null;
      unit?: string;
      source?: string;
      note?: string;
      shares?: Array<[string, number]>;
    };
    grade_b?: {
      headers?: string[];
      rows?: string[][];
      source?: string;
      note?: string;
    };
    cbd?: {
      source?: string;
      note?: string;
      projects?: Array<[string, string]>;
    };
    lize?: {
      source?: string;
      note?: string;
      headers?: string[];
      rows?: Array<[string, string, string]>;
    };
    canal?: {
      source?: string;
      note?: string;
      observation_period?: string;
      stock?: number | null;
      rent_daily?: number | null;
      vacancy?: number | null;
      projects?: Array<[string, string]>;
    };
    forecast?: {
      unit?: string;
      years?: string[];
      a?: Record<string, number[]>;
      ab?: Record<string, number[]>;
      source?: string;
      shares_a?: Array<[string, number]>;
      shares_ab?: Array<[string, number]>;
    };
    macro?: {
      source?: string;
      period?: string;
      items?: Array<[string, string, string, string]>;
    };
    demand_comparison?: Partial<Record<'q1'|'q2',Array<[string,number|null]>>>;
    demand_comparison_note?: string;
    rail?: {source?:string;items?:Array<[string,string]|{label:string;title:string;description:string}>};
    copy?: Record<string, { title?: string[]; analysis?: string }>;
    disclaimer?: string;
    availability?: Record<string, boolean>;
  };
};

type RawSectionTitles = Partial<{ history: string; spatial: string }>;

type RawEditionMetadata = {
  supporting_data_edition?: ResearchEditionId;
  section_titles?: RawSectionTitles;
  history_provenance_note?: string;
  canal_observation_period?: string;
};

type RawDemoData = {
  periods: string[];
  history_end?: string;
  rows: Array<{
    area: string;
    period: string;
    rent: number | null;
    vacancy: number | null;
    stock: number | null;
    supply: number | null;
    absorption: number | null;
    status: 'illustrative' | 'reported';
  }>;
  provenance?: { note?: string } | string;
};

type RawMapsData = Record<
  string,
  {
    source?: string;
    note?: string;
    crop?: [number, number, number, number];
    paths?: MapPathShape[];
  }
>;

export type FlagshipAccessActor = Readonly<{
  actorId: string;
  effectiveUserId: string;
  sessionId: string;
}>;

export type BuildingAssetLookupResult = {
  matched: Map<string, LinkedBuildingAsset>;
  status: 'linked' | 'unavailable';
};

const SOURCE_ROOT = join(process.cwd(), 'private', 'quarterly-research');

const editionCache = new Map<ResearchEditionId, RawEditionBundle & { metadata: RawEditionMetadata }>();
const supportingDataCache = new Map<ResearchEditionId, { demo: RawDemoData | null; maps: RawMapsData }>();

function packDirectory(edition: ResearchEditionId) {
  if (!isResearchEditionId(edition)) throw new Error(`QUARTERLY_EDITION_INVALID:${edition}`);
  return join(SOURCE_ROOT, 'source', edition, '季度内容包');
}

async function readOptionalFile(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return null;
  }
}

function parseNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[,%\s]+/g, '').trim();
  if (!cleaned || cleaned === '—' || cleaned === '-' || cleaned === 'N/A') return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function roundTo(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function parseWindowJson<T>(source: string, globalName: string): T {
  const pattern = new RegExp(`^\\s*window\\.${globalName}\\s*=\\s*`);
  const stripped = source.trim().replace(pattern, '').replace(/;\s*$/, '');
  return JSON.parse(stripped) as T;
}

async function loadSupportingData(edition: ResearchEditionId) {
  const cached = supportingDataCache.get(edition);
  if (cached) return cached;

  const dir = packDirectory(edition);
  const [demoSource, mapsSource] = await Promise.all([
    readOptionalFile(join(dir, 'demo.js')),
    readOptionalFile(join(dir, 'maps.js')),
  ]);
  const supportingData = {
    demo: demoSource === null ? null : parseWindowJson<RawDemoData>(demoSource, 'DEMO'),
    maps: mapsSource === null ? {} : parseWindowJson<RawMapsData>(mapsSource, 'REPORT_MAPS'),
  };
  supportingDataCache.set(edition, supportingData);
  return supportingData;
}

async function loadRawEdition(edition: ResearchEditionId) {
  const cached = editionCache.get(edition);
  if (cached) return cached;

  const dir = packDirectory(edition);
  const [metadataSource, contentSource] = await Promise.all([
    readOptionalFile(join(dir, 'metadata.json')),
    readOptionalFile(join(dir, `${edition.slice(4).toLowerCase()}.json`)),
  ]);
  const metadata: RawEditionMetadata = metadataSource === null ? {} : JSON.parse(metadataSource);
  let bundle: RawEditionBundle;
  if (contentSource !== null) {
    bundle = JSON.parse(contentSource);
  } else {
    const html = await readFile(join(SOURCE_ROOT, `${edition}.html`), 'utf8');
    const match = html.match(/window\.RESEARCH_EDITIONS\s*=\s*(\{[\s\S]*?\});\s*<\/script>/);
    if (!match) throw new Error(`QUARTERLY_EDITION_PARSE_FAILED:${edition}`);
    bundle = (JSON.parse(match[1]) as Record<string, RawEditionBundle>)[edition];
  }

  if (!bundle?.pack || bundle.report?.id !== edition) {
    throw new Error(`QUARTERLY_EDITION_MISSING:${edition}`);
  }
  const loaded = { ...bundle, metadata };
  editionCache.set(edition, loaded);
  return loaded;
}

export async function loadClassicResearchDetails(edition: ResearchEditionId) {
  const {pack,report}=await loadRawEdition(edition);
  return {leed:pack.leed,demand:report.demand_comparison,demandNote:report.demand_comparison_note,rail:report.rail};
}

export async function loadQuarterlyEditionSummaries(): Promise<QuarterlyEditionSummary[]> {
  const summaries: QuarterlyEditionSummary[] = [];
  for (const edition of researchEditions) {
    try {
      const { pack, report } = await loadRawEdition(edition);
      const cityRow = (pack.metrics ?? []).find(row => row.area === '全市');
      const supplyNum = report.city?.supply;
      const newProjects = report.city?.new_projects;
      const absorptionNum = report.city?.absorption;
      const metrics: Array<{ label: string; value: string }> = [];

      if (typeof supplyNum === 'number') {
        metrics.push({ label: '新增供应', value: `${supplyNum} 万㎡` });
      } else if (newProjects === 0) {
        metrics.push({ label: '新增供应', value: '无新增项目' });
      }
      if (typeof absorptionNum === 'number') {
        metrics.push({ label: '净吸纳量', value: `${absorptionNum} 万㎡` });
      }
      if (cityRow?.vacancy != null && String(cityRow.vacancy).trim() !== '') {
        const rawVacancy = String(cityRow.vacancy).trim();
        metrics.push({ label: '甲级空置率', value: rawVacancy.endsWith('%') ? rawVacancy : `${rawVacancy}%` });
      }
      if (cityRow?.rent != null && String(cityRow.rent).trim() !== '') {
        metrics.push({ label: '净有效租金', value: `${String(cityRow.rent).trim()} 元/㎡/月` });
      }

      summaries.push({
        edition,
        periodLabel: pack.title || edition.replace('Q', ' Q'),
        headline: pack.headline || '北京写字楼市场季度研究',
        summary: pack.intro || '',
        metrics,
      });
    } catch {
      // Skip unreadable edition in partial test environments
    }
  }
  return summaries;
}

function toDataStatus(value: string | undefined, fallback: ResearchDataStatus = 'reported'): ResearchDataStatus {
  if (value === 'reported' || value === 'illustrative' || value === 'forecast_total') return value;
  return fallback;
}

function normalizeMetricRow(
  raw: RawMetric,
  coreSet: Set<string>,
  priorByArea: Map<string, RawMetric>,
): SubmarketMetricRow {
  const prior = priorByArea.get(raw.area);
  const rent = parseNumber(raw.rent);
  const vacancy = parseNumber(raw.vacancy);
  const stock10kSqm = parseNumber(raw.stock_10k_sqm);
  const priorRent = prior ? parseNumber(prior.rent) : null;
  const priorVacancy = prior ? parseNumber(prior.vacancy) : null;
  const priorStock10kSqm = prior ? parseNumber(prior.stock_10k_sqm) : null;

  return {
    area: raw.area,
    isCitywide: raw.area === '全市',
    isCoreSubmarket: coreSet.has(raw.area),
    period: raw.period,
    source: raw.source || '',
    stock10kSqm,
    stockDisplay: raw.stock_10k_sqm != null && String(raw.stock_10k_sqm).trim() !== '' ? String(raw.stock_10k_sqm) : '—',
    rent,
    rentDisplay: raw.rent != null && String(raw.rent).trim() !== '' ? String(raw.rent) : '—',
    rentQoqReported: raw.rent_qoq_reported || '—',
    rentYoyReported: raw.rent_yoy_reported || '—',
    vacancy,
    vacancyDisplay: raw.vacancy != null && String(raw.vacancy).trim() !== '' ? String(raw.vacancy) : '—',
    vacancyQoqReported: raw.vacancy_qoq_reported || '—',
    vacancyYoyReported: raw.vacancy_yoy_reported || '—',
    vacancyQoqOriginal: typeof raw.vacancy_qoq_original === 'number' ? raw.vacancy_qoq_original : parseNumber(raw.vacancy_qoq_reported),
    priorRent,
    priorVacancy,
    priorStock10kSqm,
    disclosedRentDiff: rent !== null && priorRent !== null ? roundTo(rent - priorRent, 2) : null,
    disclosedVacancyDiffPct: vacancy !== null && priorVacancy !== null ? roundTo(vacancy - priorVacancy, 2) : null,
    valueStatus: {
      rent: toDataStatus(raw.value_status?.rent, 'reported'),
      vacancy: toDataStatus(raw.value_status?.vacancy, 'reported'),
    },
  };
}

function buildFocusProjects(report: RawEditionBundle['report']): {
  cbd: FocusProjectItem[];
  lize: FocusProjectItem[];
  canal: FocusProjectItem[];
} {
  const cbd = (report.cbd?.projects ?? []).map(([code, name], index) => ({
    id: `cbd:${code || index}:${name}`,
    zone: 'cbd' as const,
    code: code || null,
    name,
    deliveryYear: null,
    linkedBuilding: null,
  }));
  const lize = (report.lize?.rows ?? []).map(([code, name, deliveryYear], index) => ({
    id: `lize:${code || index}:${name}`,
    zone: 'lize' as const,
    code: code || null,
    name,
    deliveryYear: deliveryYear || null,
    linkedBuilding: null,
  }));
  const canal = (report.canal?.projects ?? []).map(([name, deliveryYear], index) => ({
    id: `canal:${index + 1}:${name}`,
    zone: 'canal' as const,
    code: String(index + 1),
    name,
    deliveryYear: deliveryYear || null,
    linkedBuilding: null,
  }));
  return { cbd, lize, canal };
}

function evidenceSafe(value: unknown): EvidenceValue {
  return JSON.parse(
    JSON.stringify(value, (_key, child: unknown) => {
      if (typeof child === 'number' && !Number.isFinite(child)) return null;
      return child;
    }),
  ) as EvidenceValue;
}

export function buildQuarterlyEvidencePackage(
  payload: Omit<QuarterlyFlagshipPayload<ResearchEditionId>, 'evidence'>,
  actor: FlagshipAccessActor,
): { bundle: EvidencePackage; summary: QuarterlyFlagshipPayload['evidence'] } {
  const permissionRevision = createHash('sha256')
    .update(JSON.stringify({ edition: payload.edition, actorId: actor.actorId, scope: 'quarterly-research:admin' }))
    .digest('hex')
    .slice(0, 16);

  const accessPolicy: EvidenceAccessPolicy = {
    actorId: actor.actorId,
    effectiveUserId: actor.effectiveUserId,
    sessionId: actor.sessionId,
    policyVersion: 'quarterly-research-flagship/1',
    permissionRevision,
    classification: 'confidential',
    exportAllowedAtRead: true,
    externalModel: 'requires_disclosure_check',
  };

  const inputs: EvidenceInput[] = [];
  let reportedCount = 0;
  let illustrativeCount = 0;
  let forecastTotalCount = 0;

  for (const row of payload.metrics) {
    reportedCount += 1;
    inputs.push({
      entityIds: [`submarket:${row.area}`],
      sourceType: 'quarterly-research-report',
      sourceVersion: payload.sourceVersion,
      observedAt: payload.edition,
      period: payload.edition,
      metric: 'grade_a_submarket_metrics',
      value: evidenceSafe({
        area: row.area,
        stock10kSqm: row.stock10kSqm,
        rent: row.rent,
        rentQoqReported: row.rentQoqReported,
        rentYoyReported: row.rentYoyReported,
        vacancy: row.vacancy,
        vacancyQoqReported: row.vacancyQoqReported,
        vacancyYoyReported: row.vacancyYoyReported,
        disclosedRentDiff: row.disclosedRentDiff,
        disclosedVacancyDiffPct: row.disclosedVacancyDiffPct,
      }),
      unit: 'CNY/sqm/month | % | 10k sqm',
      scope: evidenceSafe({ scope: payload.scope, isCoreSubmarket: row.isCoreSubmarket }),
      quality: evidenceSafe({
        dataStatus: 'reported',
        source: row.source,
        sourceSha256: payload.sourceSha256,
      }),
      accessPolicy,
    });
  }

  reportedCount += 1;
  inputs.push({
    entityIds: ['market:北京甲级写字楼'],
    sourceType: 'quarterly-research-report',
    sourceVersion: payload.sourceVersion,
    observedAt: payload.edition,
    period: payload.industry.period || payload.edition,
    metric: 'demand_industry_share',
    value: evidenceSafe(payload.industry.items),
    unit: '%',
    scope: evidenceSafe({ basis: payload.industry.basis, scopeNote: payload.industry.scopeNote }),
    quality: evidenceSafe({ dataStatus: 'reported', source: payload.industry.source }),
    accessPolicy,
  });

  forecastTotalCount += 1;
  inputs.push({
    entityIds: ['market:北京写字楼未来供应'],
    sourceType: 'quarterly-research-report',
    sourceVersion: payload.sourceVersion,
    observedAt: payload.edition,
    period: evidenceSafe(payload.forecast.years),
    metric: 'future_supply_forecast_totals',
    value: evidenceSafe({
      years: payload.forecast.years,
      seriesA: payload.forecast.seriesA,
      seriesAB: payload.forecast.seriesAB,
    }),
    unit: payload.forecast.unit,
    scope: evidenceSafe({ scope: payload.scope }),
    quality: evidenceSafe({
      dataStatus: 'forecast_total',
      source: payload.forecast.source,
      regionalSplitStatus: 'illustrative',
    }),
    accessPolicy,
  });

  illustrativeCount += 1;
  inputs.push({
    entityIds: payload.coreAreas.map(area => `submarket:${area}`),
    sourceType: 'quarterly-research-history-series',
    sourceVersion: payload.sourceVersion,
    observedAt: payload.history.historyEnd,
    period: evidenceSafe({
      start: payload.history.periods[0] || null,
      end: payload.history.historyEnd,
      reportedStart: payload.history.reportedStartPeriod,
    }),
    metric: 'historical_supply_demand_rent_vacancy',
    value: evidenceSafe({
      illustrativePeriods: payload.history.citySeries.filter(p => p.status === 'illustrative').length,
      reportedPeriods: payload.history.citySeries.filter(p => p.status === 'reported').length,
    }),
    unit: 'mixed',
    scope: evidenceSafe({ scope: payload.scope }),
    quality: evidenceSafe({
      dataStatus: 'illustrative',
      note: payload.history.provenanceNote,
    }),
    accessPolicy,
  });

  const bundle = createEvidencePackage(inputs.map(input => createEvidence(input)));
  const verified = verifyEvidencePackage(bundle, bundle.digest);

  return {
    bundle,
    summary: {
      version: bundle.version,
      packageId: bundle.packageId,
      digest: bundle.digest,
      verified,
      classification: accessPolicy.classification,
      itemCount: bundle.evidence.length,
      reportedCount,
      illustrativeCount,
      forecastTotalCount,
      permissionRevision,
    },
  };
}

export async function matchFocusProjectsToBuildings(
  projects: FocusProjectItem[],
  client: SupabaseClient | null,
): Promise<BuildingAssetLookupResult> {
  const matched = new Map<string, LinkedBuildingAsset>();
  if (!client || projects.length === 0) return { matched, status: 'unavailable' };

  try {
    const [buildings, nameAliases] = await Promise.all([
      readPagedRows((from, to) => client.from('buildings')
        .select('id,name,submarket,district,grade,former_names,project_type')
        .eq('is_active', true).eq('tracking_scope', 'tracked').order('id').range(from, to)),
      readPagedRows((from, to) => client.from('lease_building_name_map')
        .select('building_id,alias_name').eq('market_code', 'BJ')
        .in('verification_status', ['AUTO_VERIFIED', 'MANUAL_VERIFIED']).order('alias_name').range(from, to)),
    ]);

    type BuildingRow = {
      id: string;
      name: string;
      submarket: string | null;
      district: string | null;
      grade: string | null;
      project_type: string | null;
      former_names?: string[] | null;
    };

    const rows = buildings as BuildingRow[];
    const aliasesByBuilding = new Map<string, string[]>();
    if (nameAliases.length) {
      for (const row of nameAliases as Array<{ building_id: string; alias_name: string }>) {
        if (!row.building_id || !row.alias_name) continue;
        const list = aliasesByBuilding.get(row.building_id) ?? [];
        list.push(row.alias_name);
        aliasesByBuilding.set(row.building_id, list);
      }
    }

    const catalog: BuildingIdentity[] = rows.map(row => ({
      id: row.id,
      name: row.name,
      submarket: row.submarket,
      aliases: [...(row.former_names ?? []), ...(aliasesByBuilding.get(row.id) ?? [])],
    }));
    const rowById = new Map(rows.map(row => [row.id, row]));

    const zoneSubmarket = { cbd: 'CBD', lize: '丽泽', canal: '通州' } as const;
    // CBD plot codes belong to the edition. The other sections use row numbers.
    function cbdPlotCodes(name: string): string[] {
      const normalized = name.normalize('NFKC').toUpperCase().replace(/[–—]/g, '-');
      return Array.from(normalized.matchAll(/(?<![A-Z0-9])Z-?(\d+[A-Z]?(?:-\d+[A-Z]?)?)(?![A-Z0-9-])/g), match => match[1]);
    }

    const resolvedPairs: Array<{ projectId: string; building: BuildingRow }> = [];
    for (const project of projects) {
      if (!project.name.trim() || /未出售|待出让/.test(project.name)) continue;
      const scoped = catalog.filter(row => normalizeSubmarket(row.submarket) === zoneSubmarket[project.zone]);
      const nameHit = resolveBuildingEntity({ name: project.name }, scoped);
      let hit = nameHit.unique;

      if (project.zone === 'cbd' && project.code) {
        const [code] = cbdPlotCodes(project.code);
        if (code) {
          const plotRows = scoped.filter(row => cbdPlotCodes(row.name).includes(code));
          const namedPlots = hit ? cbdPlotCodes(hit.name) : [];
          if (namedPlots.length && !namedPlots.includes(code)) continue;
          if (plotRows.length) {
            const namedId = hit?.id;
            if (namedId && !plotRows.some(row => row.id === namedId)) continue;
            // A split tower/ownership or several buildings on one plot need their own identity.
            if (!hit && plotRows.length === 1 && nameHit.reason !== 'ambiguous') {
              const row = plotRows[0];
              const unitScoped = /[A-Z0-9一二三四五六七八九十东南西北]+(?:座|栋|号楼|塔楼)|[高中低]区|产权|[东西南北]塔/i.test(row.name);
              if (!unitScoped && cbdPlotCodes(row.name).length === 1) hit = row;
            }
          }
        }
      }

      const building = hit && rowById.get(hit.id);
      if (building) resolvedPairs.push({ projectId: project.id, building });
    }

    const matchedIds = [...new Set(resolvedPairs.map(item => item.building.id))];
    const futureIds = resolvedPairs.filter(({ building }) => building.project_type === 'future').map(({ building }) => building.id);
    const futureSupplyByBuilding = new Map<string, string>();
    const brochureByBuilding = new Map<string, { address: string | null; gfa_total: number | null }>();
    const photosByBuilding = new Map<string, Array<{ id: string; caption: string; accessUrl: string }>>();
    const materialsByBuilding = new Map<string, Array<{ id: string; title: string; kind: string; updatedAt: string | null }>>();

    if (matchedIds.length > 0) {
      const [suppliesResult, brochureResult, photosResult, materialsResult] = await Promise.all([
        futureIds.length
          ? client.from('future_supplies').select('building_id,id').in('building_id', futureIds)
              .or('is_entered_market.is.null,is_entered_market.eq.false')
          : Promise.resolve({ data: [] }),
        client
          .from('building_brochure_data')
          .select('building_id,address,gfa_total')
          .in('building_id', matchedIds)
          .order('created_at', { ascending: false })
          .limit(1000),
        client
          .from(BUILDING_PHOTO_TABLE)
          .select('id,building_id,caption')
          .in('building_id', matchedIds)
          .eq('status', 'ready')
          .order('is_cover', { ascending: false }).order('sort_order')
          .limit(200),
        client
          .from('building_sales_materials')
          .select('id,building_id,title,original_name,created_at')
          .in('building_id', matchedIds)
          .eq('status', 'ready').eq('is_attachment', true)
          .order('created_at', { ascending: false })
          .limit(200),
      ]);

      for (const row of suppliesResult.data ?? []) futureSupplyByBuilding.set(row.building_id, row.id);
      for (const row of brochureResult.data ?? []) {
        if (!brochureByBuilding.has(row.building_id)) brochureByBuilding.set(row.building_id, row);
      }

      if (!photosResult.error && Array.isArray(photosResult.data)) {
        const grouped = new Map<string, unknown[]>();
        for (const row of photosResult.data as Array<{ building_id: string }>) {
          const list = grouped.get(row.building_id) ?? [];
          list.push(row);
          grouped.set(row.building_id, list);
        }
        for (const [buildingId, items] of grouped.entries()) {
          const valid = photoSummaries(items).slice(0, 4).map(photo => ({
            id: photo.id,
            caption: photo.caption,
            accessUrl: `/api/map/building-photos?building_id=${encodeURIComponent(buildingId)}&photo_id=${encodeURIComponent(photo.id)}&preview=1`,
          }));
          if (valid.length) photosByBuilding.set(buildingId, valid);
        }
      }

      if (!materialsResult.error && Array.isArray(materialsResult.data)) {
        for (const row of materialsResult.data as Array<{
          id: string;
          building_id: string;
          title: string | null;
          original_name: string | null;
          created_at: string | null;
        }>) {
          const list = materialsByBuilding.get(row.building_id) ?? [];
          if (list.length >= 4) continue;
          const title = (row.title || row.original_name || '').trim();
          if (!title) continue;
          const ext = (row.original_name || '').split('.').pop()?.toUpperCase() || '资料';
          list.push({
            id: row.id,
            title,
            kind: ext.length <= 6 ? ext : '资料',
            updatedAt: row.created_at ?? null,
          });
          materialsByBuilding.set(row.building_id, list);
        }
      }
    }

    for (const pair of resolvedPairs) {
      const b = pair.building;
      const brochure = brochureByBuilding.get(b.id);
      const dossierAvailable = b.project_type === null || (typeof b.project_type === 'string' && b.project_type !== 'future');
      const futureId = futureSupplyByBuilding.get(b.id);
      matched.set(pair.projectId, {
        buildingId: b.id,
        buildingName: b.name,
        submarket: b.submarket,
        district: b.district,
        grade: b.grade,
        address: brochure?.address ?? null,
        totalAreaSqm: parseNumber(brochure?.gfa_total),
        matchReason: 'exact',
        dossierAvailable,
        photos: photosByBuilding.get(b.id) ?? [],
        materials: materialsByBuilding.get(b.id) ?? [],
        mapHref: dossierAvailable ? `/map?building=${encodeURIComponent(b.id)}` : futureId ? `/map?future=${encodeURIComponent(futureId)}` : null,
      });
    }

    return { matched, status: 'linked' };
  } catch {
    return { matched, status: 'unavailable' };
  }
}

function historyFromMetrics(
  metrics: SubmarketMetricRow[],
  currentPeriod: string,
  current: RawEditionBundle['report']['city'],
): RawDemoData {
  const rows: HistoryPoint[] = metrics.map(row => ({
    period: row.period,
    area: row.area,
    rent: row.rent,
    vacancy: row.vacancy,
    stock: row.stock10kSqm,
    supply: row.isCitywide && row.period === currentPeriod ? current?.supply ?? null : null,
    absorption: row.isCitywide && row.period === currentPeriod ? current?.absorption ?? null : null,
    status: row.valueStatus.rent === 'reported' && row.valueStatus.vacancy === 'reported' ? 'reported' : 'illustrative',
  }));
  return { periods: [...new Set(rows.map(row => row.period))], rows };
}

function describeHistory(citySeries: HistoryPoint[]) {
  const describe = (status: HistoryPoint['status'], label: string) => {
    const periods = citySeries.filter(point => point.status === status).map(point => point.period);
    if (!periods.length) return null;
    const range = periods.length === 1 ? periods[0] : `${periods[0]}—${periods.at(-1)}`;
    return `${range} 为${label}`;
  };
  const parts = [
    describe('illustrative', '交互示意序列（非原件底表）'),
    describe('reported', '正式披露数据'),
  ].filter(Boolean);
  return parts.length ? `${parts.join('；')}。` : '暂无可用的历史序列。';
}

export async function loadQuarterlyFlagshipPayload<Edition extends ResearchEditionId>(
  edition: Edition,
  actor: FlagshipAccessActor,
  client: SupabaseClient | null = null,
): Promise<QuarterlyFlagshipPayload<Edition>> {
  const { pack, report, metadata } = await loadRawEdition(edition);
  const supportingDataPromise = loadSupportingData(metadata.supporting_data_edition || edition);
  const coreAreas = (pack.areas && pack.areas.length > 0)
    ? [...pack.areas]
    : ['CBD', '东城商务区', '金融街', '燕莎', '中关村', '望京-酒仙桥', '亚奥', '丽泽'];
  const coreSet = new Set(coreAreas);

  const previousId = report.previous_id || getPreviousResearchEdition(edition) || '';
  const priorRaw = pack.prior_disclosed ?? [];
  const priorByArea = new Map(priorRaw.filter(row => row.period === previousId).map(row => [row.area, row]));

  const metrics = (pack.metrics ?? []).map(row => normalizeMetricRow(row, coreSet, priorByArea));
  const priorDisclosed = priorRaw.map(row => normalizeMetricRow(row, coreSet, new Map()));
  const cityRow = metrics.find(row => row.isCitywide) ?? metrics[0];
  const priorCityRow = priorDisclosed.find(row => row.isCitywide && row.period === previousId) ?? null;

  const { demo: supportingHistory, maps } = await supportingDataPromise;
  const demo = supportingHistory ?? historyFromMetrics([
    ...priorDisclosed.filter(row => row.period === previousId),
    ...metrics.filter(row => row.period === edition),
  ], edition, report.city);
  const editionPeriodIndex = demo.periods.indexOf(edition);
  const effectivePeriods = editionPeriodIndex >= 0
    ? demo.periods.slice(0, editionPeriodIndex + 1)
    : demo.periods.filter(period => period <= edition);
  const periodSet = new Set(effectivePeriods);

  const filteredDemoRows: HistoryPoint[] = demo.rows
    .filter(row => periodSet.has(row.period))
    .map(row => ({
      period: row.period,
      area: row.area,
      rent: row.rent,
      vacancy: row.vacancy,
      stock: row.stock,
      supply: row.supply,
      absorption: row.absorption,
      status: row.status === 'reported' ? 'reported' : 'illustrative',
    }));

  const citySeries = filteredDemoRows.filter(row => row.area === '全市');
  const currentReportedPoint = citySeries.find(row => row.period === edition && row.status === 'reported');
  const currentSupply = report.city?.supply ?? currentReportedPoint?.supply ?? null;
  const firstReported = citySeries.find(row => row.status === 'reported')?.period ?? '';
  const submarketSeries: Record<string, HistoryPoint[]> = {};
  for (const area of coreAreas) {
    submarketSeries[area] = filteredDemoRows.filter(row => row.area === area);
  }

  const mapEntry = maps[edition] ?? maps[previousId] ?? Object.values(maps)[0];
  const mapPaths = (mapEntry?.paths ?? []).map(item => ({
    area: item.area,
    d: item.d,
    ...(item.transform ? { transform: item.transform } : {}),
    ...(item.shape ? { shape: item.shape } : {}),
  }));

  const rawForecast = report.forecast ?? pack.forecast;
  const forecastKey = rawForecast?.a?.[edition] ? edition : Object.keys(rawForecast?.a ?? {})[0] || edition;
  const seriesA = rawForecast?.a?.[forecastKey] ?? [];
  const seriesAB = rawForecast?.ab?.[forecastKey] ?? [];

  const focusGroups = buildFocusProjects(report);
  const allProjects = [...focusGroups.cbd, ...focusGroups.lize, ...focusGroups.canal];
  const assetLookup = await matchFocusProjectsToBuildings(allProjects, client);

  const attachAssets = (items: FocusProjectItem[]) =>
    items.map(item => ({
      ...item,
      linkedBuilding: assetLookup.matched.get(item.id) ?? null,
    }));

  const defaultFirst = pack.default_regions?.[0] && coreSet.has(pack.default_regions[0]) ? pack.default_regions[0] : 'CBD';
  const defaultSecond = pack.default_regions?.[1] && coreSet.has(pack.default_regions[1]) && pack.default_regions[1] !== defaultFirst
    ? pack.default_regions[1]
    : (defaultFirst === '金融街' ? 'CBD' : '金融街');

  const conclusionTitle = report.copy?.conclusion?.title?.join('') || pack.headline || '';
  const conclusionAnalysis = report.copy?.conclusion?.analysis || pack.intro || '';
  const threePoints = [
    {
      label: '本期已发生',
      text: `本季净吸纳 ${report.city?.absorption ?? '—'} 万㎡${report.city?.absorption_ytd != null ? `（年内累计 ${report.city.absorption_ytd} 万㎡）` : ''}，新增供应 ${currentSupply ?? '—'} 万㎡。`,
    },
    {
      label: '当前压力',
      text: `全市甲级净有效租金 ${cityRow?.rentDisplay ?? '—'} 元/㎡/月（环比 ${cityRow?.rentQoqReported ?? '—'}），空置率 ${cityRow?.vacancyDisplay ?? '—'}（环比 ${formatVacancyChange(cityRow?.vacancyQoqReported ?? '—')}）。`,
    },
    {
      label: '未来供应',
      text: `甲级写字楼预计 ${(rawForecast?.years ?? []).map((year, idx) => `${year} ${seriesA[idx] ?? '—'}万㎡`).join('、')}，主要集中在通州、丽泽与 CBD。`,
    },
  ];

  const basePayload: Omit<QuarterlyFlagshipPayload<Edition>, 'evidence'> = {
    edition,
    sectionTitles: {
      history: report.section_titles?.history || metadata.section_titles?.history || report.copy?.history?.title?.join('') || '市场历史走势',
      spatial: report.section_titles?.spatial || metadata.section_titles?.spatial || report.copy?.spatial?.title?.join('') || '子市场分布',
    },
    title: pack.title || report.title || edition,
    shortTitle: report.short_title || edition.replace('Q', ' Q'),
    previousId,
    previousShortTitle: report.previous_short_title || previousId.replace('Q', ' Q'),
    scope: pack.scope || '北京甲级写字楼市场',
    sourceVersion: pack.source_version || edition,
    sourceLabel: report.source_label || `${edition}研究报告`,
    sourceSha256: report.source_sha256 || '',
    reportFile: report.report_file || '',
    headline: pack.headline || report.copy?.overview?.title?.join('') || '',
    intro: pack.intro || '',
    editorialSource: pack.editorial_source || '',
    coreAreas,
    defaultRegions: [defaultFirst, defaultSecond],
    citySummary: {
      absorption: report.city?.absorption ?? null,
      absorptionPrevious: report.city?.absorption_previous ?? null,
      absorptionYtd: report.city?.absorption_ytd ?? null,
      supply: currentSupply,
      source: report.city?.source || '',
      rent: cityRow?.rent ?? null,
      rentDisplay: cityRow?.rentDisplay ?? '—',
      rentQoqReported: cityRow?.rentQoqReported ?? '—',
      rentYoyReported: cityRow?.rentYoyReported ?? '—',
      vacancy: cityRow?.vacancy ?? null,
      vacancyDisplay: cityRow?.vacancyDisplay ?? '—',
      vacancyQoqReported: cityRow?.vacancyQoqReported ?? '—',
      vacancyYoyReported: cityRow?.vacancyYoyReported ?? '—',
      stock10kSqm: cityRow?.stock10kSqm ?? report.stock?.grade_a ?? null,
      stockDisplay: cityRow?.stockDisplay ?? (report.stock?.grade_a != null ? String(report.stock.grade_a) : '—'),
      priorRent: cityRow?.priorRent ?? priorCityRow?.rent ?? null,
      priorVacancy: cityRow?.priorVacancy ?? priorCityRow?.vacancy ?? null,
      priorStock10kSqm: cityRow?.priorStock10kSqm ?? priorCityRow?.stock10kSqm ?? null,
      priorRentDisplay: priorCityRow?.rentDisplay ?? (cityRow?.priorRent != null ? String(cityRow.priorRent) : null),
      priorVacancyDisplay: priorCityRow?.vacancyDisplay ?? (cityRow?.priorVacancy != null ? `${cityRow.priorVacancy}%` : null),
    },
    stock: {
      total: report.stock?.total ?? null,
      gradeA: report.stock?.grade_a ?? null,
      premium: report.stock?.premium ?? null,
      regular: report.stock?.regular ?? null,
      gradeB: report.stock?.grade_b ?? null,
      unit: report.stock?.unit || '万平方米',
      source: report.stock?.source || '',
      note: report.stock?.note || '',
      shares: (report.stock?.shares ?? []).map(([area, sharePct]) => ({ area, sharePct })),
    },
    metrics,
    priorDisclosed,
    history: {
      periods: effectivePeriods,
      historyEnd: effectivePeriods[effectivePeriods.length - 1] || edition,
      reportedStartPeriod: firstReported,
      citySeries,
      submarketSeries,
      provenanceNote: metadata.history_provenance_note
        || (typeof demo.provenance === 'string' ? demo.provenance : demo.provenance?.note)
        || describeHistory(citySeries),
    },
    mapGeometry: {
      source: mapEntry?.source || '原报告区位示意',
      note: mapEntry?.note || '按原报告位置与形状提取的区位示意，不是精确 GIS 边界。',
      viewBox: '210 -15 710 705',
      paths: mapPaths,
    },
    gradeB: {
      headers: report.grade_b?.headers ?? [],
      rows: report.grade_b?.rows ?? [],
      source: report.grade_b?.source || '',
      note: report.grade_b?.note || '',
    },
    industry: {
      period: pack.industry?.period || '',
      basis: pack.industry?.basis || '',
      source: pack.industry?.source || '',
      scopeNote: pack.industry?.scope_note || '',
      items: (pack.industry?.items ?? []).map(item => ({
        name: item.name,
        value: item.value,
        status: toDataStatus(item.status, 'reported'),
      })),
    },
    forecast: {
      unit: rawForecast?.unit || '万平方米',
      years: rawForecast?.years ?? [],
      seriesA,
      seriesAB,
      sharesA: (rawForecast?.shares_a ?? []).map(([area, pct]) => ({ area, pct })),
      sharesAB: (rawForecast?.shares_ab ?? []).map(([area, pct]) => ({ area, pct })),
      source: rawForecast?.source || '',
      note: '年度供应总量来自报告预测；右侧区域占比为结构示意，不作为精确分项底表导出。',
    },
    projects: {
      cbd: {
        source: report.cbd?.source || '',
        note: report.cbd?.note || '',
        items: attachAssets(focusGroups.cbd),
      },
      lize: {
        source: report.lize?.source || '',
        note: report.lize?.note || '',
        items: attachAssets(focusGroups.lize),
      },
      canal: {
        source: report.canal?.source || '',
        note: report.canal?.note || '',
        observationPeriod: report.canal?.observation_period || metadata.canal_observation_period || '',
        stock: report.canal?.stock ?? null,
        rentDaily: report.canal?.rent_daily ?? null,
        vacancy: report.canal?.vacancy ?? null,
        items: attachAssets(focusGroups.canal),
      },
    },
    conclusions: {
      headline: conclusionTitle,
      analysis: conclusionAnalysis,
      threePoints,
    },
    macro: {
      source: report.macro?.source || '',
      period: report.macro?.period || '',
      items: (report.macro?.items ?? []).map(([indicator, value, change, period]) => ({
        indicator,
        value,
        change,
        period,
      })),
    },
    unitNotes: pack.unit_notes ?? {},
    limitations: pack.limitations ?? [],
    disclaimer: report.disclaimer || '',
    availability: report.availability ?? { leed: false },
    assetLinkStatus: assetLookup.status,
  };

  const { summary } = buildQuarterlyEvidencePackage(basePayload, actor);
  return { ...basePayload, evidence: summary };
}

export function clearQuarterlyFlagshipCacheForTests(): void {
  editionCache.clear();
  supportingDataCache.clear();
}
