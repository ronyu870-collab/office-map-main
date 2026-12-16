import { themeIds } from '../shared-intelligence/design/spec';
import { isPitchClientLogo } from './client-logo';
import { pinnedVisualInput, visualSha256 } from '@/src/lib/pitch-shared/contracts/visual-reference';
import { pitchLanguageSchema, pitchToneSchema } from './locale';
import { z } from 'zod';
import { storedPitchScenarioSchema } from './scenarios';

export const MAX_PITCH_AGENDA_ITEMS = 12;
export const MAX_PITCH_COMPARISON_COLUMNS = 10;
export const PITCH_COMPARISON_HORIZONTAL_LIMIT = 6;

export const pitchThemeIds = themeIds;
// Read older stored decks without offering retired themes for new work.
const storedThemeIds = [
  'colliers-official',
  'warm-atelier', 'pine-editorial', 'obsidian-bronze', 'swiss-slate',
  'warm-editorial', 'modern-slate', 'executive-navy', 'architectural-stone', 'colliers-ink',
] as const;
export const consultingDiagramVariants = {
  'process-flow': ['stage-sequence', 'method-cycle'],
  'funnel-stages': ['stage-taper'],
  'matrix-2x2': ['strategy-quadrants'],
  'layered-architecture': ['layer-stack'],
  'pros-cons-split': ['paired-columns'],
} as const;
export type ConsultingDiagramKind = keyof typeof consultingDiagramVariants;
export function isConsultingDiagramKind(kind: string): kind is ConsultingDiagramKind {
  return Object.hasOwn(consultingDiagramVariants, kind);
}

export const pitchVariants = {
  // Keep the original variant IDs valid for saved decks.
  cover: ['colliers-editorial', 'colliers-midnight', 'colliers-horizon', 'atelier-editorial', 'editorial-split', 'full-bleed-hero', 'architectural-frame', 'minimal-center'],
  agenda: ['colliers-agenda', 'clean-index', 'narrative-index'],
  'executive-summary': ['board-brief', 'decision-split'],
  'dual-showcase': ['side-by-side', 'building-compare', 'editorial-feature'],
  'cost-waterfall': ['bridge'],
  'positioning-matrix': ['quadrants'],
  'location-schematic': ['transit'],
  'renewal-relocation': ['cash-columns', 'cash-bars'],
  'mep-esg': ['specification', 'specification-focus'],
  'monograph-spread': ['detail-pair', 'detail-pair-tall'],
  'stacking-plan': ['vertical'],
  'credentials-team': ['method-team'],
  'closing-contact': ['contact', 'colliers-signature', 'colliers-advisory'],
  'key-points': ['structured-grid', 'anchor-split', 'numbered-cards', 'numbered-brief', 'open-columns', 'photo-points'],
  'chart-insight': ['dual-split', 'kpi-band-chart', 'wide-chart'],
  spotlight: ['photo-left', 'banner-trio', 'data-only', 'photo-top'],
  comparison: ['cards-2-3', 'matrix-table', 'score-cards', 'matrix-transposed'],
  'cost-model': ['summary-breakdown', 'executive-ledger', 'assumption-ledger'],
  timeline: ['horizontal-milestones', 'milestone-track', 'phased-roadmap'],
  freeform: ['two-column-story', 'gallery-strip', 'dark-quote-split', 'photo-notes', 'dark-quote-wide', 'open-story', 'photo-essay', 'photo-comparison', 'decision-hero'],
  'chapter-divider': ['colliers-midnight', 'colliers-light', 'dark-split', 'oversized-numeral', 'chapter-progress'],
  'kpi-showcase': ['hero-four-up', 'featured-metric'],
  'property-gallery': ['three-up-cards', 'featured-plus-two'],
  'decision-matrix': ['three-pillar-verdict', 'weighted-bars'],
  'scenario-options': ['three-columns', 'decision-table'],
  'case-study': ['editorial-case', 'track-record'],
  'fee-structure': ['milestone-fees', 'incentive-tiers'],
  'workstream-roadmap': ['swimlane-gantt', 'phased-workstreams'],
  'market-overview': ['pulse-submarkets', 'trend-implications'],
  'project-highlights': ['hero-pillars', 'spec-cards'],
  'team-roster': ['advisory-grid', 'governance-split'],
  'value-proposition': ['brief-alignment', 'colliers-difference'],
  ...consultingDiagramVariants,
} as const;

export const pitchThemeIdSchema = z.enum(storedThemeIds);
export const slideKindSchema = z.enum(Object.keys(pitchVariants) as (keyof typeof pitchVariants)[]);
const text = z.string().trim().min(1);
const amount = z.number().nonnegative();
const pct = z.number().min(-100);
const note = z.object({ heading: text, body: text });
const fact = z.object({ label: text, value: text });
const metric = fact.extend({ detail: text.optional(), delta: text.optional() });
const score = z.number().min(0).max(100);
const point = z.object({ x: score, y: score });
const namedPoint = point.extend({ name: text });
export const latitudeSchema = z.number().min(-90).max(90);
export const longitudeSchema = z.number().min(-180).max(180);
const geographicPoint = z.object({
  x: score.default(50), y: score.default(50),
  lat: latitudeSchema.optional(), lng: longitudeSchema.optional(),
}).refine(({ lat, lng }) => (lat === undefined) === (lng === undefined), { message: '请同时填写经纬度' });
export const renewalCostFields = ['occupancy', 'fitOut', 'disruption', 'incentives'] as const;
export const MAX_RENEWAL_AMOUNT = 1_000_000;
const renewalAmount = amount.max(MAX_RENEWAL_AMOUNT).nullable();
const renewalPlan = z.object({
  name: text, occupancy: renewalAmount, fitOut: renewalAmount, disruption: renewalAmount, incentives: renewalAmount,
});

const chartTypes = ['bar', 'line', 'area', 'stacked-bar', 'horizontal-bar', 'donut', 'combo', 'waterfall', 'radar', 'bubble', 'scatter'] as const;
export const floorStatuses = ['available', 'negotiation', 'target', 'leased', 'unconfirmed'] as const;
export const pitchMediaSchema = z.object({
  buildingId: z.string().min(1).max(128).optional(),
  src: text,
  fallbackSrc: text.optional(),
  illustrative: z.literal(true).optional(),
  origin: z.enum(['client-upload', 'library-selection', 'auto-library']).optional(),
  alt: text,
  fit: z.enum(['cover', 'contain']).optional(),
  position: z.enum(['top', 'center', 'bottom']).optional(),
  focalX: score.optional(),
  focalY: score.optional(),
});

const summaryBar = z.object({
  name: text, sub: text.optional(), primary: amount, secondary: amount.optional(),
  totalLabel: text, note: text.optional(), muted: z.boolean().optional(),
});

export const MAX_LEASE_TERM_MONTHS = 1200;
export const MAX_LEASE_COST_SCENARIO = { areaSqm: 10_000_000, termMonths: MAX_LEASE_TERM_MONTHS, fitOutPerSqm: 1_000_000, depositMonths: 120 } as const;

export const leaseCostAssumptionsSchema = z.object({
  areaSqm: z.number().positive(),
  termMonths: z.number().positive().max(MAX_LEASE_TERM_MONTHS),
  fitOutPerSqm: amount,
  depositMonths: amount,
});

export const leaseCostScenarioSchema = z.strictObject({
  areaSqm: z.number().positive().max(MAX_LEASE_COST_SCENARIO.areaSqm).optional(),
  termMonths: z.number().positive().max(MAX_LEASE_COST_SCENARIO.termMonths).optional(),
  fitOutPerSqm: z.number().nonnegative().max(MAX_LEASE_COST_SCENARIO.fitOutPerSqm).optional(),
  depositMonths: z.number().nonnegative().max(MAX_LEASE_COST_SCENARIO.depositMonths).optional(),
}).refine(values => Object.keys(values).length > 0);

export const leaseCostCandidateSchema = z.object({
  buildingName: text,
  submarket: text,
  quoteRentPerSqmDay: amount,
  managementFeePerSqmMonth: amount,
  rentFreeMonths: amount,
  annualEscalationPct: pct,
  fitOutPerSqm: amount.optional(),
});

const chartMeasureSchema = z.object({ name: text, unit: text, values: z.array(z.number()).min(1).max(8) });

export const pitchChartSchema = z.object({
  type: z.enum(chartTypes),
  unit: text,
  categories: z.array(text).min(1).max(8),
  series: z.array(z.object({
    name: text,
    values: z.array(z.number()),
  })).min(1).max(4),
  stacked: z.boolean().optional(),
  secondaryUnit: text.optional(),
  budget: z.number().optional(),
  budgetLabel: text.optional(),
  xAxis: chartMeasureSchema.optional(),
  size: chartMeasureSchema.optional(),
  changes: chartMeasureSchema.optional(),
  labelStyle: z.literal('direct').optional(),
  focusIndex: z.number().int().min(0).optional(),
}).superRefine((chart, ctx) => {
  chart.series.forEach((series, index) => {
    if (series.values.length !== chart.categories.length) {
      ctx.addIssue({ code: 'custom', path: ['series', index, 'values'], message: '数值须与分类一一对应' });
    }
  });
  if (chart.type === 'line' && chart.stacked) {
    ctx.addIssue({ code: 'custom', path: ['stacked'], message: '仅柱状图可堆叠' });
  }
  const issue = (field: string, message: string) => ctx.addIssue({ code: 'custom', path: [field], message });
  if (chart.type === 'combo' && (chart.series.length < 2 || !chart.secondaryUnit)) issue('series', '组合图须有柱形、末组折线和两轴单位');
  if (chart.secondaryUnit && chart.type !== 'combo') issue('secondaryUnit', '仅组合图可使用第二轴单位');
  const pointChart = chart.type === 'bubble' || chart.type === 'scatter';
  if (pointChart && (!chart.xAxis || chart.series.length !== 1 || chart.categories.length < 2
    || chart.type === 'bubble' && (!chart.size || chart.size.values.some(value => value < 0) || !chart.size.values.some(value => value > 0)))) {
    issue('xAxis', '定位图须有对应的横纵指标，气泡还须有非负且非全零的大小指标');
  }
  if (!pointChart && chart.xAxis || chart.type !== 'bubble' && chart.size || chart.type !== 'horizontal-bar' && chart.changes) {
    issue('type', '附加指标须与图型匹配');
  }
  for (const name of ['xAxis', 'size', 'changes'] as const) {
    const measure = chart[name];
    if (measure && measure.values.length !== chart.categories.length) issue(name, '数值须与分类一一对应');
  }
  if (chart.type === 'radar' && (chart.categories.length < 3 || chart.series.some(series => series.values.some(value => value < 0))
    || !chart.series.some(series => series.values.some(value => value > 0)))) issue('series', '雷达图须有至少三个可比较的非负维度');
  if (chart.type === 'donut' && (chart.series.length !== 1 || chart.series[0].values.some(value => value < 0)
    || !chart.series[0].values.some(value => value > 0))) issue('series', '圆环图须有一组非负数且总和大于零');
  if (chart.type === 'waterfall') {
    const [first, ...rest] = chart.series[0].values;
    const end = rest.pop();
    const expected = rest.reduce((sum, value) => sum + value, first);
    if (chart.series.length !== 1 || !rest.length || end === undefined || !Number.isFinite(expected)
      || Math.abs(expected - end) > .5) issue('series', '瀑布图终值须等于起点与变动项之和，容差 0.5');
  }
  if (chart.budgetLabel && (chart.type !== 'waterfall' || chart.budget === undefined)) issue('budgetLabel', '参考线须对应瀑布图中的数值');
  if (chart.focusIndex !== undefined && chart.focusIndex >= chart.categories.length) issue('focusIndex', '高亮项须对应图表分类');
});

export const pitchDataProvenanceSchema = z.enum(['official_locked', 'user_quote', 'simulated', 'unverified']);
export type PitchDataProvenance = z.infer<typeof pitchDataProvenanceSchema>;

const baseSlide = z.object({
  generationStatus: z.enum(['failed', 'ready']).optional(),
  failureMessage: z.string().trim().min(1).max(300).optional(),
  id: text,
  locked: z.boolean().optional(),
  sourceRecordId: z.uuid().optional(),
  sourcePageIds: z.array(text).min(1).max(4).optional(),
  title: text,
  subtitle: text.optional(),
  sourceNote: text.optional(),
  provenance: pitchDataProvenanceSchema.optional(),
  sourcePeriods: z.array(text.max(40)).max(20).optional(),
  sourceKind: z.enum(['building', 'market']).optional(),
  speakerNotes: z.string().optional(),
});

const diagramLabel = text.max(62);
const diagramNode = z.strictObject({ heading: diagramLabel, body: text.max(132), period: diagramLabel.optional(), output: text.max(90).optional() });
const diagramNodes = z.strictObject({
  nodes: z.array(diagramNode).min(2).max(5),
  focusIndex: z.number().int().nonnegative().optional(),
});
const diagramFocus = ({ nodes, focusIndex }: z.infer<typeof diagramNodes>) =>
  focusIndex === undefined || focusIndex < nodes.length;
const diagramSteps = diagramNodes.extend({ nodes: z.array(diagramNode).min(2).max(6), startAt: z.number().int().min(1).max(5).optional() });
const matrixAxes = z.strictObject({ x: diagramLabel, y: diagramLabel });
const funnelMeasure = z.strictObject({
  label: diagramLabel, unit: text.max(20), values: z.array(z.number().min(0).max(Number.MAX_SAFE_INTEGER)).min(2).max(5),
});
const diagramSides = diagramNodes.extend({ nodes: z.array(diagramNode.extend({ body: text.max(240) })).length(2) }).refine(diagramFocus);
const diagramMatrix = diagramNodes.extend({ nodes: diagramNodes.shape.nodes.length(4), axes: matrixAxes }).refine(diagramFocus);
const diagramFunnel = diagramNodes.extend({ measure: funnelMeasure.optional() }).refine(diagramFocus).refine(({ nodes, measure }) =>
  !measure || measure.values.length === nodes.length && measure.values[0] > 0
  && measure.values.every((value, index) => !index || value <= measure.values[index - 1]),
{ path: ['measure'], message: '各阶段须有同口径且逐层递减或持平的数值' });
export const consultingDiagramInputSchema = z.union([
  diagramFunnel, diagramMatrix, diagramSides, diagramSteps.refine(diagramFocus),
]);

export const pitchSlideSchema = z.discriminatedUnion('kind', [
  baseSlide.extend({
    kind: z.literal('process-flow'), variant: z.enum(consultingDiagramVariants['process-flow']), diagram: diagramSteps.refine(diagramFocus),
  }),
  baseSlide.extend({
    kind: z.literal('funnel-stages'), variant: z.literal('stage-taper'), diagram: diagramFunnel,
  }),
  baseSlide.extend({
    kind: z.literal('matrix-2x2'), variant: z.literal('strategy-quadrants'), diagram: diagramMatrix,
  }),
  baseSlide.extend({
    kind: z.literal('layered-architecture'), variant: z.literal('layer-stack'), diagram: diagramNodes.refine(diagramFocus),
  }),
  baseSlide.extend({
    kind: z.literal('pros-cons-split'), variant: z.literal('paired-columns'), diagram: diagramSides,
  }),
  baseSlide.extend({
    kind: z.literal('cover'),
    variant: z.enum(pitchVariants.cover),
    recommendation: text,
    image: pitchMediaSchema.optional(),
    meta: z.array(fact).min(1).max(4).optional(),
  }),
  baseSlide.extend({
    kind: z.literal('agenda'),
    variant: z.enum(pitchVariants.agenda),
    items: z.array(z.object({ title: text, summary: text.optional() })).min(2).max(MAX_PITCH_AGENDA_ITEMS),
    activeIndex: z.number().int().min(0).max(MAX_PITCH_AGENDA_ITEMS - 1).optional(),
    startAt: z.number().int().min(1).max(99).optional(),
    image: pitchMediaSchema.optional(),
  }),
  baseSlide.extend({
    kind: z.literal('executive-summary'),
    variant: z.enum(pitchVariants['executive-summary']),
    verdict: text,
    partialEvidence: z.literal(true).optional(),
    metrics: z.array(metric).max(4),
    rationale: z.array(note).max(3),
    image: pitchMediaSchema.optional(),
    bars: z.array(summaryBar).min(1).max(4).optional(),
    barsUnit: text.optional(),
    barsHeading: text.optional(),
    barsLegend: z.tuple([text, text]).optional(),
    actions: z.array(note.extend({ tag: text.optional() })).max(4),
    target: fact.optional(),
  }).refine(({ partialEvidence, metrics, rationale, actions }) =>
    partialEvidence ? [metrics, rationale, actions].filter(slot => slot.length).length >= 2
      : metrics.length >= 2 && rationale.length >= 2 && actions.length >= 1,
  { message: '执行摘要须有指标、依据和行动，缺项时须保留至少两类内容' }),
  baseSlide.extend({
    kind: z.literal('dual-showcase'),
    variant: z.enum(pitchVariants['dual-showcase']),
    properties: z.array(z.object({
      name: text,
      submarket: text,
      tagline: text,
      recommended: z.boolean().optional(),
      image: pitchMediaSchema.optional(),
      facts: z.array(fact.extend({ ratio: score.optional() })).min(3).max(4),
      note: text.optional(),
      specs: text.optional(),
      headlineMetric: text.optional(),
      strength: text.optional(),
      watchout: text.optional(),
      role: text.optional(),
    })).min(1).max(3),
    takeaway: text,
    takeawayMetric: text.optional(),
  }),
  baseSlide.extend({
    kind: z.literal('cost-waterfall'), variant: z.literal('bridge'), unit: text,
    start: z.object({ label: text, value: amount }),
    adjustments: z.array(z.object({ label: text, value: z.number() })).min(1).max(5),
    endLabel: text, budget: amount.optional(), actions: z.array(note).min(1).max(4),
  }).refine(({ start, adjustments }) => Number.isFinite(adjustments.reduce((total, item) => total + item.value, start.value)), { message: '合计超出数值范围' }),
  baseSlide.extend({
    kind: z.literal('positioning-matrix'), variant: z.literal('quadrants'),
    axes: z.object({ xLow: text, xHigh: text, yLow: text, yHigh: text }),
    preferred: z.enum(['upper-left', 'upper-right', 'lower-left', 'lower-right']).default('upper-right'),
    points: z.array(namedPoint).max(6), insights: z.array(note).min(1).max(3),
  }),
  baseSlide.extend({
    kind: z.literal('location-schematic'), variant: z.literal('transit'),
    followCandidates: z.literal(true).optional(),
    routes: z.array(z.object({ name: text, catalogGenerated: z.literal(true).optional(), points: z.array(geographicPoint.safeExtend({ station: text.optional() })).min(2).max(8) })).max(4),
    properties: z.array(geographicPoint.safeExtend({ name: text, catalogGenerated: z.literal(true).optional() })).max(6),
    commuteRings: z.array(z.object({
      lat: latitudeSchema, lng: longitudeSchema,
      radiusMeters: z.number().positive().max(100_000),
      minutes: z.number().int().positive().max(180),
      mode: z.enum(['walk', 'drive', 'metro']),
    })).max(4).optional(),
    commutes: z.array(fact).max(4), insights: z.array(note).min(1).max(3),
  }),
  baseSlide.extend({
    kind: z.literal('renewal-relocation'), variant: z.enum(pitchVariants['renewal-relocation']),
    plans: z.tuple([renewalPlan, renewalPlan]),
  }),
  baseSlide.extend({
    kind: z.literal('mep-esg'), variant: z.enum(pitchVariants['mep-esg']),
    buildings: z.array(text).min(2).max(3),
    preferred: z.number().int().min(0).optional(),
    rows: z.array(z.object({ label: text, values: z.array(text).min(2).max(3) })).min(1).max(6),
    verification: text.optional(),
  }).refine(slide => slide.rows.every(row => row.values.length === slide.buildings.length)
    && (slide.preferred === undefined || slide.preferred < slide.buildings.length), { message: '规格与首选须对应候选楼宇' }),
  baseSlide.extend({
    kind: z.literal('monograph-spread'), variant: z.enum(pitchVariants['monograph-spread']),
    positioning: text.optional(), facts: z.tuple([fact, fact, fact, fact]),
    image: pitchMediaSchema.optional(), detailLeft: pitchMediaSchema.optional(), detailRight: pitchMediaSchema.optional(),
  }),
  baseSlide.extend({
    kind: z.literal('stacking-plan'), variant: z.literal('vertical'),
    floors: z.array(z.object({ label: text, area: amount.optional(), status: z.enum(floorStatuses) })).max(14),
    stackingReference: pinnedVisualInput.refine(pin => pin.kind === 'stacking-plan' && pin.origin.type === 'stacking-snapshot').optional(),
    specs: z.array(fact).max(5), delivery: fact.optional(),
  }),
  baseSlide.extend({
    kind: z.literal('credentials-team'), variant: z.literal('method-team'),
    method: z.array(note).length(4), team: z.array(z.object({ name: text, role: text, experience: text })).max(4),
    trackRecord: z.array(fact).max(4).optional(), commitment: fact.optional(),
  }),
  baseSlide.extend({
    kind: z.literal('closing-contact'), variant: z.enum(pitchVariants['closing-contact']),
    message: text.optional(), contacts: z.array(fact).max(4), image: pitchMediaSchema.optional(),
  }),
  baseSlide.extend({
    kind: z.literal('key-points'),
    variant: z.enum(pitchVariants['key-points']),
    points: z.array(note).min(1).max(6), image: pitchMediaSchema.optional(),
  }),
  baseSlide.extend({
    kind: z.literal('chart-insight'),
    variant: z.enum(pitchVariants['chart-insight']),
    chart: pitchChartSchema,
    insights: z.array(note).min(1).max(3),
    metrics: z.array(metric).min(1).max(3).optional(),
  }),
  baseSlide.extend({
    kind: z.literal('spotlight'),
    variant: z.enum(pitchVariants.spotlight),
    buildingName: text,
    facts: z.array(fact).min(1).max(6),
    highlights: z.array(note).min(1).max(3),
    image: pitchMediaSchema.optional(),
  }),
  baseSlide.extend({
    kind: z.literal('comparison'),
    variant: z.enum(pitchVariants.comparison),
    rowHeading: text.optional(),
    columns: z.array(z.object({
      key: text,
      label: text,
      numeric: z.boolean().optional(),
      commentary: z.literal(true).optional(),
    })).min(1).max(MAX_PITCH_COMPARISON_COLUMNS),
    options: z.array(z.object({
      name: text,
      values: z.record(z.string(), z.union([text, z.number()])),
      score: score.optional(),
      recommended: z.boolean().optional(),
    })).max(6),
  }).superRefine(({ columns, options, variant }, ctx) => {
    if (variant !== 'matrix-table' && options.length > 4) {
      ctx.addIssue({ code: 'custom', path: ['options'], message: '此版式最多支持四个方案' });
    }
    const columnKeys = new Set(columns.map(({ key }) => key));
    if (columnKeys.size !== columns.length) {
      ctx.addIssue({ code: 'custom', path: ['columns'], message: '对比列名称须唯一' });
    }
    const commentary = columns.filter(column => column.commentary);
    if (commentary.length > 1 || commentary.some(column => column.numeric)) {
      ctx.addIssue({ code: 'custom', path: ['columns'], message: '顾问备注只使用一列文本' });
    }
    options.forEach(({ values }, index) => {
      for (const key of Object.keys(values)) {
        if (!columnKeys.has(key)) {
          ctx.addIssue({ code: 'custom', path: ['options', index, 'values', key], message: '该字段缺少列定义' });
        }
      }
    });
  }),
  baseSlide.extend({
    kind: z.literal('cost-model'),
    variant: z.enum(pitchVariants['cost-model']),
    assumptions: leaseCostAssumptionsSchema,
    scenarioAssumptions: leaseCostScenarioSchema.optional(),
    recommendedBuilding: text.optional(),
    budget: amount.optional(),
    candidates: z.array(leaseCostCandidateSchema).min(1).max(6),
  }).refine(slide => !slide.recommendedBuilding || slide.candidates.some(candidate => candidate.buildingName === slide.recommendedBuilding),
    { path: ['recommendedBuilding'], message: '首选须为当前测算的楼宇' }),
  baseSlide.extend({
    kind: z.literal('timeline'),
    variant: z.enum(pitchVariants.timeline),
    milestones: z.array(note.extend({ period: text })).min(1).max(6),
  }),
  baseSlide.extend({
    kind: z.literal('freeform'),
    variant: z.enum(pitchVariants.freeform),
    sections: z.array(note).min(1).max(4),
    images: z.array(pitchMediaSchema).max(4).optional(),
  }),
  baseSlide.extend({
    kind: z.literal('chapter-divider'),
    variant: z.enum(pitchVariants['chapter-divider']),
    chapter: z.number().int().min(1).max(99),
    progress: z.array(text).min(1).max(MAX_PITCH_AGENDA_ITEMS).optional(),
    verdict: text,
    agenda: z.array(text).min(1).max(3),
    image: pitchMediaSchema.optional(),
  }),
  baseSlide.extend({
    kind: z.literal('kpi-showcase'),
    variant: z.enum(pitchVariants['kpi-showcase']),
    metrics: z.array(metric).min(1).max(4),
    conclusion: text,
  }),
  baseSlide.extend({
    kind: z.literal('property-gallery'),
    variant: z.enum(pitchVariants['property-gallery']),
    properties: z.array(z.object({
      name: text,
      facts: z.array(fact).min(2).max(3),
      image: pitchMediaSchema.optional(),
      recommended: z.boolean().optional(),
    })).min(2).max(4),
  }),
  baseSlide.extend({
    kind: z.literal('decision-matrix'),
    variant: z.enum(pitchVariants['decision-matrix']),
    conclusion: text,
    pillars: z.array(note).length(3).optional(),
    matrix: z.object({
      dimensions: z.array(z.object({ label: text, weight: z.number().positive().max(100) })).min(1).max(6),
      options: z.array(z.object({ name: text, scores: z.array(score).min(1).max(6) })).min(2).max(4),
    }).superRefine(({ dimensions, options }, ctx) => {
      options.forEach(({ scores }, index) => {
        if (scores.length !== dimensions.length) {
          ctx.addIssue({ code: 'custom', path: ['options', index, 'scores'], message: '得分须与评分维度一一对应' });
        }
      });
    }).optional(),
  }).superRefine(({ variant, matrix, pillars }, ctx) => {
    if (variant === 'weighted-bars' && !matrix) {
      ctx.addIssue({ code: 'custom', path: ['matrix'], message: '请填写维度、权重与候选方案得分' });
    }
    if (variant === 'three-pillar-verdict' && !pillars) {
      ctx.addIssue({ code: 'custom', path: ['pillars'], message: '请填写三项决策要点' });
    }
  }),
  baseSlide.extend({
    kind: z.literal('scenario-options'),
    variant: z.enum(pitchVariants['scenario-options']),
    scenarios: z.array(z.object({
      name: text,
      recommended: z.boolean().optional(),
      headline: text,
      metric: text,
      benefits: z.array(text).min(1).max(3),
      considerations: z.array(text).min(1).max(3),
      timing: text.optional(),
    })).min(2).max(3),
    criteria: z.array(z.object({
      label: text,
      values: z.array(text).min(2).max(3),
    })).max(5).optional(),
  }),
  baseSlide.extend({
    kind: z.literal('case-study'),
    variant: z.enum(pitchVariants['case-study']),
    client: text,
    facts: z.array(fact).max(4),
    challenge: text,
    strategy: text,
    outcome: text,
    image: pitchMediaSchema.optional(),
    records: z.array(z.object({
      client: text,
      location: text,
      service: text,
      scale: text,
      highlight: text,
    })).min(2).max(4).optional(),
  }),
  baseSlide.extend({
    kind: z.literal('fee-structure'),
    variant: z.enum(pitchVariants['fee-structure']),
    basis: text.optional(),
    rows: z.array(z.object({
      stage: text,
      deliverable: text,
      fee: text,
      trigger: text,
    })).min(2).max(5),
    totalLabel: text.optional(),
    totalValue: text.optional(),
    commitments: z.array(note).min(1).max(3),
  }),
  baseSlide.extend({
    kind: z.literal('workstream-roadmap'),
    variant: z.enum(pitchVariants['workstream-roadmap']),
    periods: z.array(text).min(3).max(6),
    streams: z.array(z.object({
      name: text,
      owner: text.optional(),
      tasks: z.array(z.object({
        label: text,
        start: z.number().int().min(0).max(5),
        span: z.number().int().min(1).max(6),
        milestone: z.boolean().optional(),
      })).min(1).max(3),
    })).min(2).max(4),
    checkpoint: fact.optional(),
  }),
  baseSlide.extend({
    kind: z.literal('market-overview'),
    variant: z.enum(pitchVariants['market-overview']),
    periodLabel: text.optional(),
    metrics: z.array(z.object({
      label: text,
      value: text,
      delta: text.optional(),
    })).min(3).max(4),
    submarkets: z.array(z.object({
      name: text,
      rent: text,
      vacancy: text,
      supply: text,
      signal: text,
    })).min(2).max(5),
    trends: z.array(z.object({
      trend: text,
      impact: text,
    })).min(2).max(4),
    takeaway: text,
  }),
  baseSlide.extend({
    kind: z.literal('project-highlights'),
    variant: z.enum(pitchVariants['project-highlights']),
    projectName: text,
    positioning: text,
    specs: z.array(fact).min(3).max(4),
    highlights: z.array(z.object({
      heading: text,
      metric: text.optional(),
      body: text,
    })).min(3).max(4),
    image: pitchMediaSchema.optional(),
  }),
  baseSlide.extend({
    kind: z.literal('team-roster'),
    variant: z.enum(pitchVariants['team-roster']),
    governanceNote: text.optional(),
    members: z.array(z.object({
      name: text,
      title: text,
      roleTag: text,
      experience: text,
      credentials: z.array(text).min(1).max(2),
      lead: z.boolean().optional(),
    })).min(1).max(4),
    supportNote: text.optional(),
  }),
  baseSlide.extend({
    kind: z.literal('value-proposition'),
    variant: z.enum(pitchVariants['value-proposition']),
    clientContext: text,
    demands: z.array(z.object({
      need: text,
      response: text,
    })).min(3).max(4),
    pillars: z.array(z.object({
      stat: text,
      heading: text,
      body: text,
    })).min(3).max(3),
    commitment: text,
  }),
]);

export const pitchClientLogoSchema = z.object({
  src: z.string().refine(isPitchClientLogo, '客户标志须为有效的小尺寸 PNG、JPEG 或 WebP'),
  alt: z.string().trim().min(1).max(120).optional(),
});

export const pitchDeckSchema = z.object({
  clientLogo: pitchClientLogoSchema.optional(),
  title: text,
  themeId: pitchThemeIdSchema.default(pitchThemeIds[0]),
  slides: z.array(pitchSlideSchema).min(1),
  language: pitchLanguageSchema.optional(),
  scenario: storedPitchScenarioSchema.optional(),
  tone: pitchToneSchema.optional(),
  restrictedSource: z.literal(true).optional(),
  sourceReceipt: z.string().max(65_536).optional(),
  sourceRecordId: z.uuid().optional(),
  privateBrief: z.literal(true).optional(),
  modelWithheld: z.literal(true).optional(),
  generation: z.object({
    engineMode: z.enum(['ai', 'structured']), enriched: z.boolean().optional(), fallback: z.boolean().optional(),
    targetPageCount: z.number().int().min(1).max(120).optional(),
    pageSources: z.record(z.string(), z.enum(['ai', 'structured'])).optional(),
    fallbackPageIds: z.array(z.string()).optional(),
  }).optional(),
  handoffFingerprint: visualSha256.optional(),
}).superRefine(({ slides }, ctx) => {
  if (new Set(slides.map(({ id }) => id)).size !== slides.length) {
    ctx.addIssue({ code: 'custom', path: ['slides'], message: '页面标识须唯一' });
  }
});

export type PitchThemeId = z.infer<typeof pitchThemeIdSchema>;
export type SlideKind = z.infer<typeof slideKindSchema>;
export type PitchSlide = z.infer<typeof pitchSlideSchema>;
export type ConsultingDiagramSlide = Extract<PitchSlide, { kind: ConsultingDiagramKind }>;
export type PitchDeck = z.infer<typeof pitchDeckSchema>;
export type PitchChart = z.infer<typeof pitchChartSchema>;
export type PitchMedia = z.infer<typeof pitchMediaSchema>;
export type LeaseCostAssumptions = z.infer<typeof leaseCostAssumptionsSchema>;
export type LeaseCostCandidate = z.infer<typeof leaseCostCandidateSchema>;

export interface ComputedCostRow extends LeaseCostCandidate {
  billableMonths: number;
  appliedFitOutPerSqm: number;
  totalRent: number;
  totalManagementFee: number;
  recurringCost: number;
  fitOutCost: number;
  totalCost: number;
  monthlyAverageCost: number;
  effectiveRentPerSqmDay: number;
  estimatedDeposit: number;
  rank: number;
  differenceToLowestWan: number;
}

export interface LeaseCostModel {
  rows: ComputedCostRow[];
  summary: {
    candidateCount: number;
    lowestCostBuilding: string | null;
    lowestTotalCost: number | null;
    highestTotalCost: number | null;
    spreadWan: number;
  };
}
