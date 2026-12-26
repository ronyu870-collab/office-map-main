import 'server-only';

import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { getPreviousResearchEdition, researchEditions, type ResearchEditionId } from '@/src/config/quarterlyResearch';
import { baselineGrade, gradeGroups, gradeLabels } from '@/src/lib/buildings/baselineSort';
import { evaluatePermission } from '@/src/lib/permissions';
import { resolvePermissionContext } from '@/src/lib/permissions/server';
import { officialVacancyPercent } from '@/src/lib/quarterly/unitConversion';
import type { QuarterlyEditionSummary } from '@/src/lib/research-studio/aiReportTypes';
import type { EffectiveRequestIdentity } from '@/src/lib/server/impersonationAuth';
import { DEFAULT_SYSTEM_CONFIG, submarketRank } from '@/src/lib/system-config/defaults';
import { configClient } from '@/src/lib/system-config/service';
import { loadQuarterlyEditionSummaries } from './flagshipAdapter';
import type { HistoryPoint, LinkedBuildingAsset, QuarterlyFlagshipPayload, SubmarketMetricRow } from './flagshipTypes';
import type { QuarterlyReportPublication, QuarterlyReportVisibility } from './publicationTypes';

export const publicationTable = 'quarterly_research_publications';
export const coverBucket = 'quarterly-report-covers';
export const quarterKeySchema = z.string().regex(/^(?!0000)\d{4}Q[1-4]$/).transform(key => key as ResearchEditionId);
export const publicationVisibility = z.enum(['draft', 'admin_only', 'all']);

const timestamp = z.iso.datetime({ offset: true });
const nullableText = z.string().nullable();
const numberField = z.union([z.number(), z.string()]).nullable().transform(value => {
  const number = value === null || (typeof value === 'string' && value.trim() === '') ? NaN : Number(value);
  return Number.isFinite(number) ? number : null;
});
const sourceLabel = '北京已发布季度楼宇数据';
const metricRowSchema = z.object({
  building_id: z.uuid(), name: z.string(), grade: nullableText, submarket: nullableText, district: nullableText,
  total_area: numberField, net_effective_rent: numberField, vacancy_rate: numberField, vacant_area: numberField,
});
export const reportSourceSchema = z.object({
  sourceSnapshotId: z.uuid().nullable(),
  sourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  current: z.array(metricRowSchema).min(1),
  previous: z.array(metricRowSchema),
});
type ReportSource = z.infer<typeof reportSourceSchema>;
type MetricRow = z.infer<typeof metricRowSchema>;

export const publicationColumns =
  'id,quarter_key,title,subtitle,executive_summary,commentary_markdown,cover_image_url,cover_storage_path,visibility,published_at,updated_at';
export const publicationRowSchema = z.object({
  id: z.uuid(), quarter_key: quarterKeySchema, title: z.string(), subtitle: z.string(), executive_summary: z.string(),
  commentary_markdown: z.string(), cover_image_url: nullableText, cover_storage_path: nullableText,
  visibility: publicationVisibility, published_at: timestamp.nullable(), updated_at: timestamp,
});
type PublicationRow = z.infer<typeof publicationRowSchema>;
type Report = QuarterlyFlagshipPayload<ResearchEditionId>;

const format = (value: number | null) => value === null ? '—' : value.toFixed(1);
function percent(value: number | null, signed = false) {
  if (value === null) return '—';
  const rounded = Number(value.toFixed(1));
  return (signed && rounded > 0 ? '+' : '') + rounded.toFixed(1) + '%';
}

function aggregate(rows: MetricRow[]) {
  let stock = 0;
  let areaWithRent = 0;
  let weightedRent = 0;
  let areaWithVacancy = 0;
  let vacant = 0;
  for (const { total_area: area, net_effective_rent: rent, vacancy_rate: ratio, vacant_area: vacantArea } of rows) {
    if (area === null || area <= 0) continue;
    stock += area;
    if (rent !== null && rent > 0) {
      areaWithRent += area;
      weightedRent += rent * area;
    }
    // Prefer the established area-based measure. For older formal rows with no
    // recorded vacant area, use only a valid, explicit 0..1 vacancy ratio.
    if (vacantArea !== null && vacantArea >= 0 && vacantArea <= area) {
      areaWithVacancy += area;
      vacant += vacantArea;
    } else if (vacantArea === null && ratio !== null && ratio >= 0 && ratio <= 1) {
      areaWithVacancy += area;
      vacant += area * ratio;
    }
  }
  return {
    rent: areaWithRent ? weightedRent / areaWithRent : null,
    vacancy: areaWithVacancy ? officialVacancyPercent(vacant / areaWithVacancy) : null,
    stock: stock ? stock / 10_000 : null,
  };
}

function difference(a: number | null, b: number | null) {
  return a !== null && b !== null ? a - b : null;
}

function buildMetric(
  area: string,
  period: ResearchEditionId,
  current: MetricRow[],
  previous: MetricRow[],
  kind: 'city' | 'grade' | 'submarket',
): SubmarketMetricRow {
  const now = aggregate(current);
  const prior = aggregate(previous);
  const rentDelta = difference(now.rent, prior.rent);
  const vacancyDelta = difference(now.vacancy, prior.vacancy);
  return {
    area, period, source: sourceLabel, isCitywide: kind === 'city', isCoreSubmarket: kind === 'submarket',
    stock10kSqm: now.stock, stockDisplay: format(now.stock),
    rent: now.rent, rentDisplay: format(now.rent),
    rentQoqReported: percent(rentDelta !== null && prior.rent ? rentDelta / prior.rent * 100 : null, true),
    rentYoyReported: '—',
    vacancy: now.vacancy, vacancyDisplay: percent(now.vacancy),
    vacancyQoqReported: percent(vacancyDelta, true), vacancyYoyReported: '—', vacancyQoqOriginal: vacancyDelta,
    priorRent: prior.rent, priorVacancy: prior.vacancy, priorStock10kSqm: prior.stock,
    disclosedRentDiff: rentDelta, disclosedVacancyDiffPct: vacancyDelta,
    valueStatus: { rent: 'reported', vacancy: 'reported' },
  };
}

function makeHistoryPoint(row: SubmarketMetricRow): HistoryPoint {
  return {
    period: row.period, area: row.area, rent: row.rent, vacancy: row.vacancy, stock: row.stock10kSqm,
    supply: null, absorption: null, status: 'reported',
  };
}

function representativeBuildings(rows: MetricRow[]): LinkedBuildingAsset[] {
  const representatives: LinkedBuildingAsset[] = [];
  const markets = new Set<string | null>();
  const ranked = rows.filter(row => row.total_area !== null && row.total_area > 0 && row.name.trim())
    .sort((a, b) => (b.total_area ?? 0) - (a.total_area ?? 0) || a.name.localeCompare(b.name, 'zh-CN')
      || a.building_id.localeCompare(b.building_id));
  for (const row of ranked) {
    const submarket = row.submarket?.trim() || null;
    if (markets.has(submarket)) continue;
    markets.add(submarket);
    const grade = baselineGrade(row.grade);
    const gradeName = grade === 'A' ? (/^P$|超甲/i.test(row.grade?.trim() ?? '') ? '超甲级' : '甲级') : grade ? gradeLabels[grade] : null;
    representatives.push({
      buildingId: row.building_id, buildingName: row.name, submarket, district: row.district, grade: gradeName,
      address: null, totalAreaSqm: row.total_area, matchReason: 'id', dossierAvailable: false,
      photos: [], materials: [], mapHref: '/map?building=' + encodeURIComponent(row.building_id),
    });
    if (representatives.length === 6) break;
  }
  return representatives;
}

/** Build the edition using only current and preceding official building rows. */
export function buildDynamicQuarterlyPayload(
  edition: ResearchEditionId,
  source: ReportSource,
  orders = DEFAULT_SYSTEM_CONFIG.submarket_order,
): Report {
  const { current, previous } = source;
  const previousId = getPreviousResearchEdition(edition) ?? '';
  const shortTitle = edition.replace('Q', ' Q');
  const title = shortTitle + ' 北京写字楼市场季度研究';
  const city = buildMetric('全市', edition, current, previous, 'city');
  const gradeRows = gradeGroups.flatMap(grade => {
    const matches = (row: MetricRow) => baselineGrade(row.grade) === grade;
    const rows = current.filter(matches);
    return rows.length ? [buildMetric(gradeLabels[grade], edition, rows, previous.filter(matches), 'grade')] : [];
  });
  const markets = [...new Set(current.map(row => row.submarket?.trim() || '').filter(Boolean))]
    .sort((a, b) => submarketRank('A', a, orders) - submarketRank('A', b, orders) || a.localeCompare(b, 'zh-CN'));
  const submarketRows = markets.map(market => {
    const matches = (row: MetricRow) => row.submarket?.trim() === market;
    return buildMetric(market, edition, current.filter(matches), previous.filter(matches), 'submarket');
  });
  const priorDisclosed = previousId && previous.length ? [
    buildMetric('全市', previousId, previous, [], 'city'),
    ...markets.flatMap(market => {
      const rows = previous.filter(row => row.submarket?.trim() === market);
      return rows.length ? [buildMetric(market, previousId, rows, [], 'submarket')] : [];
    }),
  ] : [];
  const metrics = [city, ...submarketRows];
  const periods = priorDisclosed.length ? [previousId, edition] : [edition];
  const digest = createHash('sha256').update(JSON.stringify({ edition, source })).digest('hex');
  const brief = [
    city.rent === null ? '' : '全市净有效租金 ' + city.rentDisplay + ' 元/㎡/月',
    city.vacancy === null ? '' : '全市空置率 ' + city.vacancyDisplay,
  ].filter(Boolean);
  const intro = brief.length
    ? '本季北京已发布数据覆盖 ' + current.length + ' 栋存量楼宇。' + brief.join('，') + '。'
    : '本季北京已发布数据覆盖 ' + current.length + ' 栋存量楼宇。';
  const method = '统计范围为北京已发布的存量楼宇。净有效租金按有效总面积加权，空置率按同口径总面积加权。环比分别按本季和上季的已发布楼宇计算。';
  const projects = { source: '', note: '', items: [] };
  const blocks = representativeBuildings(current);
  return {
    edition, sectionTitles: { history: '季度对比', spatial: '分商圈表现' },
    title, shortTitle, previousId, previousShortTitle: previousId.replace('Q', ' Q'),
    scope: sourceLabel, sourceVersion: source.sourceFingerprint, sourceLabel, sourceSha256: digest,
    reportFile: '', headline: title, intro, editorialSource: sourceLabel,
    coreAreas: markets, defaultRegions: [markets[0] || '全市', markets[1] || '全市'],
    citySummary: {
      rent: city.rent, rentDisplay: city.rentDisplay, rentQoqReported: city.rentQoqReported, rentYoyReported: city.rentYoyReported,
      vacancy: city.vacancy, vacancyDisplay: city.vacancyDisplay,
      vacancyQoqReported: city.vacancyQoqReported, vacancyYoyReported: city.vacancyYoyReported,
      stock10kSqm: city.stock10kSqm, stockDisplay: city.stockDisplay,
      priorRent: city.priorRent, priorVacancy: city.priorVacancy, priorStock10kSqm: city.priorStock10kSqm,
      priorRentDisplay: city.priorRent === null ? null : format(city.priorRent),
      priorVacancyDisplay: city.priorVacancy === null ? null : percent(city.priorVacancy),
      absorption: null, absorptionPrevious: null, absorptionYtd: null, supply: null, source: sourceLabel,
    },
    stock: {
      total: city.stock10kSqm, gradeA: gradeRows.find(row => row.area === gradeLabels.A)?.stock10kSqm ?? null,
      gradeB: gradeRows.find(row => row.area === gradeLabels.B)?.stock10kSqm ?? null,
      premium: null, regular: null, unit: '万平方米', source: sourceLabel, note: '', shares: [],
    },
    metrics, priorDisclosed,
    history: {
      periods, historyEnd: edition, reportedStartPeriod: periods[0], provenanceNote: method,
      citySeries: [...priorDisclosed.filter(row => row.isCitywide), city].map(makeHistoryPoint),
      submarketSeries: Object.fromEntries(submarketRows.map(row => [
        row.area, [...priorDisclosed.filter(prior => prior.area === row.area), row].map(makeHistoryPoint),
      ])),
    },
    mapGeometry: { source: '', note: '', viewBox: '', paths: [] },
    gradeB: { headers: [], rows: [], source: '', note: '' },
    industry: { period: edition, basis: '', source: '', scopeNote: '', items: [] },
    forecast: { unit: '万平方米', years: [], seriesA: [], seriesAB: [], sharesA: [], sharesAB: [], source: '', note: '' },
    projects: {
      cbd: projects, lize: projects,
      canal: { ...projects, observationPeriod: edition, stock: null, rentDaily: null, vacancy: null },
    },
    conclusions: {
      headline: '本季市场概况', analysis: intro,
      threePoints: [
        { label: '全市', text: brief.join('，') },
        { label: '分大类', text: gradeRows.map(row => row.area).join('、') },
        { label: '分商圈', text: markets.join('、') },
      ].filter(point => point.text),
    },
    macro: { source: '', period: edition, items: [] },
    unitNotes: { rent: '元/㎡/月', vacancy: '%', vacancyChange: '百分点' },
    limitations: [method], disclaimer: '', availability: { leed: false, history: periods.length > 1 },
    evidence: {
      version: 'evidence-package/1', packageId: 'quarterly-research-' + edition, digest,
      verified: false, classification: 'internal', itemCount: current.length + previous.length,
      reportedCount: current.length + previous.length, illustrativeCount: 0, forecastTotalCount: 0,
      permissionRevision: '',
    },
    metricGroups: [{ label: '分大类', rows: gradeRows }, { label: '分商圈', rows: submarketRows }],
    representativeBuildings: blocks,
    assetLinkStatus: 'unavailable',
  };
}

export async function quarterlyReadContext(token: string, identity: EffectiveRequestIdentity, headers?: Headers) {
  const client = configClient(token, headers);
  const { data, error } = await client.rpc('unified_permission_context');
  if (error) throw error;
  if (!data) return null;
  const verified = resolvePermissionContext(data, identity.isImpersonating);
  if (verified.role !== identity.effectiveRole) return null;
  const role = identity.effectiveRole;
  if (role !== 'admin' && role !== 'editor' && role !== 'viewer') return null;
  const context = { ...verified, role };
  return {
    client,
    canRead: evaluatePermission(context, 'business_read'),
    canManage: evaluatePermission(context, 'manage'),
  };
}

export const quarterlyHeaders = {
  'Cache-Control': 'private, no-store, max-age=0',
  Vary: 'Authorization, X-Colliers-Impersonate-User',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
};

function policyVisibilities(canManage: boolean, draftPreview = false): QuarterlyReportVisibility[] {
  if (!canManage) return ['all'];
  return draftPreview ? ['all', 'admin_only', 'draft'] : ['all', 'admin_only'];
}

export async function resolveCoverUrl(row: Pick<PublicationRow, 'cover_storage_path' | 'cover_image_url'>, storage: SupabaseClient): Promise<string | null> {
  if (!row.cover_storage_path) return row.cover_image_url;
  try {
    const { data, error } = await storage.storage.from(coverBucket).createSignedUrl(row.cover_storage_path, 300);
    return error ? null : data?.signedUrl ?? null;
  } catch {
    return null;
  }
}

export async function toPublicationItem(row: PublicationRow, storage: SupabaseClient): Promise<QuarterlyReportPublication> {
  const coverKind = row.cover_storage_path ? 'uploaded' : row.cover_image_url ? 'external' : null;
  return {
    id: row.id, quarterKey: row.quarter_key, title: row.title, subtitle: row.subtitle,
    executiveSummary: row.executive_summary, commentaryMarkdown: row.commentary_markdown,
    coverImageUrl: await resolveCoverUrl(row, storage), coverKind, hasCover: coverKind !== null,
    visibility: row.visibility, publishedAt: row.published_at, updatedAt: row.updated_at,
  };
}

const detailSchema = publicationRowSchema.extend({
  // This payload is generated on the server. Verify its edition before exposing
  // the publication, including in HEAD and the directory.
  snapshot_payload: z.custom<Report>(value => !!value && typeof value === 'object'
    && 'edition' in value && quarterKeySchema.safeParse(value.edition).success
    && 'citySummary' in value && !!value.citySummary && typeof value.citySummary === 'object'),
});
const catalogSchema = publicationRowSchema.pick({
  id: true, quarter_key: true, title: true, subtitle: true, executive_summary: true,
  cover_image_url: true, cover_storage_path: true, visibility: true, published_at: true, updated_at: true,
}).extend({
  city_summary: z.object({
    rent: z.number().nullable(), rentDisplay: z.string(), vacancy: z.number().nullable(), vacancyDisplay: z.string(),
  }),
});

export function missingPublicationsTable(error: { code?: string } | null) {
  return error?.code === '42P01' || error?.code === 'PGRST205';
}

export async function loadVisibleDynamicPublication(
  client: SupabaseClient, edition: string, canManage: boolean, draftPreview: boolean,
) {
  if (draftPreview && !canManage) return null;
  const { data, error } = await client.from(publicationTable)
    .select(publicationColumns + ',snapshot_payload')
    .eq('quarter_key', edition).in('visibility', policyVisibilities(canManage, draftPreview)).maybeSingle();
  if (error && !missingPublicationsTable(error)) throw error;
  if (!data) return null;
  const parsed = detailSchema.parse(data);
  return parsed.snapshot_payload.edition === parsed.quarter_key ? parsed : null;
}

export async function formatDynamicPublication(
  row: NonNullable<Awaited<ReturnType<typeof loadVisibleDynamicPublication>>>,
  storage: SupabaseClient,
): Promise<Report> {
  return {
    ...row.snapshot_payload,
    title: row.title,
    headline: row.title,
    intro: row.executive_summary,
    publication: {
      subtitle: row.subtitle,
      executiveSummary: row.executive_summary,
      commentaryMarkdown: row.commentary_markdown,
      coverImageUrl: await resolveCoverUrl(row, storage),
    },
  };
}

export async function loadMergedQuarterlyEditionSummaries(
  client: SupabaseClient | null, storage: SupabaseClient, canManage: boolean,
): Promise<QuarterlyEditionSummary[]> {
  const editions: QuarterlyEditionSummary[] = canManage ? await loadQuarterlyEditionSummaries() : [];
  if (!client) return editions;
  const { data, error } = await client.from(publicationTable)
    .select('id,quarter_key,title,subtitle,executive_summary,cover_image_url,cover_storage_path,visibility,published_at,updated_at,city_summary:snapshot_payload->citySummary')
    .in('visibility', policyVisibilities(canManage)).order('quarter_key', { ascending: false });
  if (error && !missingPublicationsTable(error)) throw error;
  const rows = (data ?? []).flatMap(entry => {
    const parsed = catalogSchema.safeParse(entry);
    if (!parsed.success || researchEditions.some(edition => edition === parsed.data.quarter_key)) return [];
    return [parsed.data];
  });
  const merged = await Promise.all(rows.map(async (row): Promise<QuarterlyEditionSummary> => {
    const { city_summary: city } = row;
    const metrics = [];
    if (city.rent !== null) metrics.push({ label: '净有效租金', value: city.rentDisplay + ' 元/㎡/月' });
    if (city.vacancy !== null) metrics.push({ label: '空置率', value: city.vacancyDisplay });
    return {
      edition: row.quarter_key, periodLabel: row.quarter_key.replace('Q', ' Q'),
      headline: row.title, title: row.title, summary: row.executive_summary, metrics, publicationSource: 'dynamic',
      coverImageUrl: await resolveCoverUrl(row, storage),
    };
  }));
  return [...editions, ...merged].sort((a, b) => b.edition.localeCompare(a.edition));
}
