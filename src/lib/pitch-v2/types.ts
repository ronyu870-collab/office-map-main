import { z } from 'zod';

export const pitchThemeIds = ['warm-editorial', 'modern-slate', 'executive-navy'] as const;
export const pitchVariants = {
  cover: ['editorial-split', 'minimal-center'],
  'key-points': ['structured-grid', 'numbered-brief'],
  'chart-insight': ['dual-split', 'wide-chart'],
  spotlight: ['photo-left', 'photo-top', 'data-only'],
  comparison: ['cards-2-3', 'matrix-table'],
  'cost-model': ['summary-breakdown', 'assumption-ledger'],
  timeline: ['horizontal-milestones', 'phased-roadmap'],
  freeform: ['two-column-story', 'photo-notes'],
} as const;

export const pitchThemeIdSchema = z.enum(pitchThemeIds);
export const slideKindSchema = z.enum(Object.keys(pitchVariants) as (keyof typeof pitchVariants)[]);
const text = z.string().trim().min(1);
const amount = z.number().nonnegative();
const pct = z.number().min(-100);
const note = z.object({ heading: text, body: text });
const fact = z.object({ label: text, value: text });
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
    images: z.array(media).max(2).optional(),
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
