import { z } from 'zod';

export const pitchThemeIds = [
  'warm-editorial', 'modern-slate', 'executive-navy', 'architectural-stone', 'colliers-ink',
] as const;
export const pitchVariants = {
  // Keep the original variant IDs valid for saved decks.
  cover: ['editorial-split', 'full-bleed-hero', 'architectural-frame', 'minimal-center'],
  'key-points': ['structured-grid', 'anchor-split', 'numbered-cards', 'numbered-brief'],
  'chart-insight': ['dual-split', 'kpi-band-chart', 'wide-chart'],
  spotlight: ['photo-left', 'banner-trio', 'data-only', 'photo-top'],
  comparison: ['cards-2-3', 'matrix-table', 'score-cards'],
  'cost-model': ['summary-breakdown', 'executive-ledger', 'assumption-ledger'],
  timeline: ['horizontal-milestones', 'milestone-track', 'phased-roadmap'],
  freeform: ['two-column-story', 'gallery-strip', 'dark-quote-split', 'photo-notes'],
  'chapter-divider': ['dark-split', 'oversized-numeral'],
  'kpi-showcase': ['hero-four-up', 'featured-metric'],
  'property-gallery': ['three-up-cards', 'featured-plus-two'],
  'decision-matrix': ['three-pillar-verdict', 'weighted-bars'],
} as const;

export const pitchThemeIdSchema = z.enum(pitchThemeIds);
export const slideKindSchema = z.enum(Object.keys(pitchVariants) as (keyof typeof pitchVariants)[]);
const text = z.string().trim().min(1);
const amount = z.number().nonnegative();
const pct = z.number().min(-100);
const note = z.object({ heading: text, body: text });
const fact = z.object({ label: text, value: text });
const metric = fact.extend({ detail: text.optional() });
const score = z.number().min(0).max(100);
const media = z.object({
  src: text,
  alt: text,
  fit: z.enum(['cover', 'contain']).optional(),
});

export const MAX_LEASE_TERM_MONTHS = 1200;

export const leaseCostAssumptionsSchema = z.object({
  areaSqm: z.number().positive(),
  termMonths: z.number().positive().max(MAX_LEASE_TERM_MONTHS),
  fitOutPerSqm: amount,
  depositMonths: amount,
});

export const leaseCostCandidateSchema = z.object({
  buildingName: text,
  submarket: text,
  quoteRentPerSqmDay: amount,
  managementFeePerSqmMonth: amount,
  rentFreeMonths: amount,
  annualEscalationPct: pct,
  fitOutPerSqm: amount.optional(),
});

export const pitchChartSchema = z.object({
  type: z.enum(['bar', 'line']),
  unit: text,
  categories: z.array(text).min(1).max(8),
  series: z.array(z.object({
    name: text,
    values: z.array(z.number()),
  })).min(1).max(4),
  stacked: z.boolean().optional(),
}).superRefine((chart, ctx) => {
  chart.series.forEach((series, index) => {
    if (series.values.length !== chart.categories.length) {
      ctx.addIssue({ code: 'custom', path: ['series', index, 'values'], message: '数值须与分类一一对应' });
    }
  });
  if (chart.type === 'line' && chart.stacked) {
    ctx.addIssue({ code: 'custom', path: ['stacked'], message: '仅柱状图可堆叠' });
  }
});

const baseSlide = z.object({
  id: text,
  title: text,
  subtitle: text.optional(),
  sourceNote: text.optional(),
});

export const pitchSlideSchema = z.discriminatedUnion('kind', [
  baseSlide.extend({
    kind: z.literal('cover'),
    variant: z.enum(pitchVariants.cover),
    recommendation: text,
    image: media.optional(),
  }),
  baseSlide.extend({
    kind: z.literal('key-points'),
    variant: z.enum(pitchVariants['key-points']),
    points: z.array(note).min(1).max(6),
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
    image: media.optional(),
  }),
  baseSlide.extend({
    kind: z.literal('comparison'),
    variant: z.enum(pitchVariants.comparison),
    columns: z.array(z.object({
      key: text,
      label: text,
      numeric: z.boolean().optional(),
    })).min(1).max(6),
    options: z.array(z.object({
      name: text,
      values: z.record(z.string(), z.union([text, z.number()])),
      score: score.optional(),
      recommended: z.boolean().optional(),
    })).min(2).max(4),
  }).superRefine(({ columns, options }, ctx) => {
    const columnKeys = new Set(columns.map(({ key }) => key));
    if (columnKeys.size !== columns.length) {
      ctx.addIssue({ code: 'custom', path: ['columns'], message: '对比列名称须唯一' });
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
    candidates: z.array(leaseCostCandidateSchema).min(1).max(6),
  }),
  baseSlide.extend({
    kind: z.literal('timeline'),
    variant: z.enum(pitchVariants.timeline),
    milestones: z.array(note.extend({ period: text })).min(1).max(6),
  }),
  baseSlide.extend({
    kind: z.literal('freeform'),
    variant: z.enum(pitchVariants.freeform),
    sections: z.array(note).min(1).max(4),
    images: z.array(media).max(3).optional(),
  }),
  baseSlide.extend({
    kind: z.literal('chapter-divider'),
    variant: z.enum(pitchVariants['chapter-divider']),
    chapter: z.number().int().min(1).max(99),
    verdict: text,
    agenda: z.array(text).min(1).max(3),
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
      image: media.optional(),
      recommended: z.boolean().optional(),
    })).min(2).max(4),
  }),
  baseSlide.extend({
    kind: z.literal('decision-matrix'),
    variant: z.enum(pitchVariants['decision-matrix']),
    conclusion: text,
    pillars: z.array(note).length(3).optional(),
    matrix: z.object({
      dimensions: z.array(z.object({ label: text, weight: z.number().positive().max(100) })).min(1).max(5),
      options: z.array(z.object({ name: text, scores: z.array(score).min(1).max(5) })).min(2).max(4),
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
]);

export const pitchDeckSchema = z.object({
  title: text,
  themeId: pitchThemeIdSchema.default('warm-editorial'),
  slides: z.array(pitchSlideSchema).min(1),
}).superRefine(({ slides }, ctx) => {
  if (new Set(slides.map(({ id }) => id)).size !== slides.length) {
    ctx.addIssue({ code: 'custom', path: ['slides'], message: '页面标识须唯一' });
  }
});

export type PitchThemeId = z.infer<typeof pitchThemeIdSchema>;
export type SlideKind = z.infer<typeof slideKindSchema>;
export type PitchSlide = z.infer<typeof pitchSlideSchema>;
export type PitchDeck = z.infer<typeof pitchDeckSchema>;
export type PitchChart = z.infer<typeof pitchChartSchema>;
export type PitchMedia = z.infer<typeof media>;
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
