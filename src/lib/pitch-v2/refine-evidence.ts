import { z } from 'zod';
import { pitchEvidenceRequestSchema, type PitchEvidenceRequest, type PitchEvidenceResult, type PitchEvidenceReference } from './evidence-contract';
import { pitchRetrievedEvidencePage } from './retrieved-evidence-page';
import { pitchIntent } from './planner';
import { requestedPitchQuarter } from './market-request';
import type { PitchDeck, PitchSlide } from './types';
import type { PitchLanguage } from './locale';

type Topic = 'building' | 'transactions' | 'floors' | 'quarterly' | 'research' | 'brochure';

export const pitchRefineEvidenceSelectionSchema = z.strictObject({
  buildingName: z.string().trim().min(2).max(120).optional(),
  submarkets: z.array(z.string().trim().min(2).max(40)).max(4).optional(),
  query: z.string().trim().min(2).max(180).optional(),
});

export type RefineEvidenceSelection = (input: { instruction: string; topic: Topic; buildingNames: string[];
  language?: PitchLanguage; signal?: AbortSignal }) => Promise<unknown>;
export type RefineEvidenceReader = (request: PitchEvidenceRequest) => Promise<PitchEvidenceResult>;

export function refineEvidenceTopic(command: string): Topic | undefined {
  const lookup = /补(?:充|上|入)|拉取|读取|查询|核对|检索|查(?:一下|找)|\b(?:fetch|look up|find|retrieve|add|include|supplement|verify)\b/i;
  if (!lookup.test(command)) return;
  if (/成交(?:实证|证据|案例|数据|记录|汇总)|同楼成交|\b(?:deal|transaction) (?:evidence|data|records?|comparables?)\b/i.test(command)) return 'transactions';
  if (/销控|可租楼层|\bfloor availability\b/i.test(command)) return 'floors';
  if (/楼书|交付条款|\b(?:brochure|handover specification)\b/i.test(command)) return 'brochure';
  if (/研报|研究(?:观点|结论)|租户洞察|报告(?:观点|结论)|\b(?:research findings|(?:market|occupier) report|occupier insights?)\b/i.test(command)) return 'research';
  if (/季度行情|商圈(?:行情|季度数据)|(?:北京|全市)(?:最新)?季度数据|\b(?:market trends|submarket data|quarterly market data)\b/i.test(command)) return 'quarterly';
  if (/季度(?:楼宇)?数据|最新报价|最新(?:有效)?租金|最新(?:季度)?空置(?:率|面积)|\b(?:latest (?:quarterly )?(?:building data|quote|rent|vacancy)|quarterly building data)\b/i.test(command)) return 'building';
}

function activeBuildingNames(slide: PitchSlide): string[] {
  switch (slide.kind) {
    case 'spotlight': return [slide.buildingName];
    case 'property-gallery': case 'dual-showcase': return slide.properties.map(property => property.name);
    case 'cost-model': return slide.candidates.map(candidate => candidate.buildingName);
    case 'comparison': return slide.options.map(option => option.name);
    default: return [];
  }
}

const comparableName = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[\p{Z}\s]/gu, '');
const buildingMetrics = {
  effectiveRent: /(?:净有效)?租金|\beffective rent\b/i,
  askingRent: /报价|\b(?:quote|asking rent)\b/i,
  managementFee: /物业费|\bmanagement fees?\b/i,
  vacantArea: /空置面积|\bvacant area\b/i,
  vacancyRate: /空置率|\bvacancy(?: rate)?\b/i,
  totalArea: /总面积|\btotal (?:floor )?area\b/i,
} as const;

export async function fetchRefineEvidence(input: { deck: PitchDeck; active: PitchSlide; instruction: string; topic: Topic;
  read: RefineEvidenceReader; select?: RefineEvidenceSelection; signal?: AbortSignal }) {
  const { deck, active, instruction, topic, read, signal } = input;
  const buildingNames = activeBuildingNames(active);
  const query = instruction.replace(/[\r\n]+/g, ' ').trim().slice(0, 180);
  const choice = pitchRefineEvidenceSelectionSchema.safeParse(await input.select?.({ instruction: query, topic, buildingNames,
    language: deck.language, signal })).data;
  signal?.throwIfAborted();
  const period = requestedPitchQuarter(query);
  const fromRequest = (name: string) => comparableName(query).includes(comparableName(name));
  const explicitNames = buildingNames.filter(fromRequest).sort((a, b) => b.length - a.length);
  const onActiveBuilding = buildingNames.length === 1 && /(?:本|该|这)栋|(?:本|这|当前)页(?:的)?楼宇|\b(?:this|the current) (?:building|property)\b/i.test(query);
  const explicitName = choice?.buildingName && fromRequest(choice.buildingName) ? choice.buildingName : explicitNames.at(0);
  const quotedName = /[「“](.{2,120}?)[」”]/u.exec(query)?.[1]?.trim();
  const trimmedName = /^(?:请)?\s*(?:补充|查询|查一下|检索|补上)\s*(.{2,50}?)(?:的)?(?=最新|20\d{2}[ -]?Q|同楼成交|成交(?:案例|实证|数据|记录)|季度(?:楼宇)?数据|可租楼层|销控|楼书)/i.exec(query)?.[1]?.trim();
  const name = explicitName ?? quotedName ?? (onActiveBuilding ? buildingNames[0] : trimmedName);
  let request: PitchEvidenceRequest;
  if (topic === 'quarterly') {
    const specified = pitchIntent(query, undefined, 'site-selection', true).submarkets;
    const submarkets = specified.length ? specified : choice?.submarkets?.filter(fromRequest);
    if (!submarkets?.length && !/全市|北京|citywide|beijing/i.test(query)) return { status: 'selection' as const };
    request = { tool: 'quarterly_market', submarkets, period };
  } else if (topic === 'research') {
    const reportType = /租户洞察|occupier/i.test(query) ? 'occupier' : 'quarterly';
    request = { tool: 'search_research', query: choice?.query && fromRequest(choice.query) ? choice.query : query,
      reportType, period };
  } else {
    if (!name || explicitNames.some(candidate => candidate !== explicitNames[0] && !comparableName(explicitNames[0]).includes(comparableName(candidate)))) {
      return { status: 'selection' as const };
    }
    const metrics = (Object.keys(buildingMetrics) as (keyof typeof buildingMetrics)[]).filter(metric => buildingMetrics[metric].test(query));
    const selectors = topic === 'building' ? { period, metrics: metrics.length ? metrics : undefined } : {};
    const found = await read({ tool: 'search_buildings', query: name, limit: 4, ...selectors });
    signal?.throwIfAborted();
    if (found.status !== 'ok') return { status: found.status };
    const rows = found.buildings?.filter(building => comparableName(building.name) === comparableName(name)) ?? [];
    if (rows.length !== 1) return { status: 'selection' as const };
    const buildingIds = [rows[0].id];
    request = topic === 'transactions' ? { tool: 'same_building_transactions', buildingIds }
      : topic === 'floors' ? { tool: 'floor_availability', buildingIds }
        : topic === 'brochure' ? { tool: 'search_brochures', buildingIds, query }
          : { tool: 'search_buildings', buildingIds, ...selectors };
    if (topic === 'building' && found.buildings?.length === 1 && found.facts.every(fact => fact.subject === rows[0].name)) {
      return assembleEvidence(deck, found);
    }
  }
  const parsed = pitchEvidenceRequestSchema.safeParse(request);
  if (!parsed.success) return { status: 'selection' as const };
  const result = await read(parsed.data);
  signal?.throwIfAborted();
  return assembleEvidence(deck, result);
}

function assembleEvidence(deck: PitchDeck, { status, facts, reference }: PitchEvidenceResult):
  { status: 'ok'; page: PitchSlide; reference: PitchEvidenceReference } | { status: 'empty' | 'denied' | 'error' } {
  if (status !== 'ok') return { status };
  if (!reference || !facts.length) return { status: 'empty' };
  const page = pitchRetrievedEvidencePage(reference, facts, deck.language, true);
  return page ? { status: 'ok', page, reference } : { status: 'empty' };
}
