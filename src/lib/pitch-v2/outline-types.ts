import { pitchDirectorProfileSchema } from './director-profile';
import { briefMaterialSchema } from './brief-material';
import { visualSha256 } from '@/src/lib/pitch-shared/contracts/visual-reference';
import { pitchLanguageSchema, pitchToneSchema } from './locale';
import { pitchHandoffNavigationSchema } from '@/src/lib/pitch-shared/handoff-navigation';
import { aiEvidenceSourceSchema } from '@/src/lib/pitch-shared/contracts/ai-evidence';
import { z } from 'zod';
import { isConsultingDiagramKind, latitudeSchema, longitudeSchema, leaseCostAssumptionsSchema, pitchDataProvenanceSchema, pitchDeckSchema, pitchThemeIdSchema, pitchVariants, slideKindSchema } from './types';
import { pitchScenarioSchema } from './scenarios';
import { MAX_PITCH_BRIEF_LENGTH, pitchIntakeSchema } from './intake';
import { pitchMarketRequestSchema } from './market-request';
import { PITCH_EVIDENCE_MAX_REFERENCES, PITCH_EVIDENCE_PAGE_ID, pitchEvidenceReferenceSchema } from './evidence-contract';

export const MAX_PITCH_CANDIDATES = 20;
export const MAX_PITCH_OUTLINE_BODY_PAGES = 30;
export const MAX_PITCH_OUTLINE_PAGES = 120;
export const PITCH_COMPACT_HANDOFF_PAGE_ID = 'handoff-reference-compact-';
export { isNonOfficePitchScenario, pitchScenarioSchema } from './scenarios';
export type { PitchScenario } from './scenarios';
const text = (max: number) => z.string().trim().min(1).max(max);
const id = text(128);
const quarterLabel = text(40);
const amount = z.number().nonnegative().nullish();
export const pitchDocumentModeSchema = z.enum(['enrich', 'faithful']);
export type PitchDocumentMode = z.infer<typeof pitchDocumentModeSchema>;
const intakeFields = {
  scenario: pitchScenarioSchema.optional(),
  authoring: z.literal('guided').optional(),
  pageCount: z.number().int().min(1).max(MAX_PITCH_OUTLINE_BODY_PAGES).optional(),
  intake: pitchIntakeSchema.optional(),
  documentMode: pitchDocumentModeSchema.optional(),
};

export const outlineBuildingCandidateSchema = z.object({
  id,
  name: text(200),
  submarket: text(100),
  grade: text(60).optional(),
  effectiveRent: amount.describe('季度净有效租金，元/㎡/月'),
  rentPerSqmDay: amount.describe('同季度业主报价，元/㎡/天'),
  managementFee: amount.describe('同季度物业费，元/㎡/月'),
  vacancyRate: z.number().min(0).max(1).nullish().describe('季度空置率，以 0–1 比例表示'),
  totalArea: amount.describe('季度总面积，㎡'),
  vacantArea: amount.describe('季度空置面积，㎡'),
  completionYear: z.number().int().positive().nullish(),
  lat: latitudeSchema.optional(),
  lng: longitudeSchema.optional(),
  metroSummary: text(240).optional(),
  matchStatus: z.enum(['matched', 'relaxed', 'pinned']),
  matchReason: text(400),
  photoSrc: text(4_000_000).optional(),
  quarterLabel: quarterLabel.optional(),
  provenance: pitchDataProvenanceSchema.optional(),
});

export const outlineVisualIntentSchema = z.enum(['chart', 'table', 'diagram', 'photo', 'metrics', 'cards', 'timeline', 'text']);
const outlineMarketMetricSchema = z.enum(['rent', 'vacancy']);
export type OutlineMarketMetric = z.infer<typeof outlineMarketMetricSchema>;
const outlineSlideContent = z.object({
  id,
  kind: slideKindSchema,
  variant: text(60),
  title: text(160),
  purpose: text(300),
  coreClaim: text(180).optional(),
  evidenceIds: z.array(id).max(12).optional(),
  sectionIds: z.array(id).max(8).optional(),
  visualIntent: outlineVisualIntentSchema.optional(),
  marketMetric: outlineMarketMetricSchema.optional(),
  marketView: z.enum(['trend', 'cross-section']).optional(),
  businessTopic: z.enum(['terms', 'tenants', 'channels', 'pricing', 'pipeline', 'outlook', 'demand', 'supply']).optional(),
  customTopic: text(300).optional(),
  buildingId: id.optional(),
});

export const outlineSlideDraftSchema = outlineSlideContent.extend({
  continuationOf: id.optional(),
  locked: z.literal(true).optional(),
  manualPurpose: z.literal(true).optional(),
  manualTitle: z.literal(true).optional(),
  aiEvidence: aiEvidenceSourceSchema.optional(),
  handoffEvidence: z.literal(true).optional(),
  copySource: z.literal('ai').optional(),
}).refine(({ kind, variant }) => (pitchVariants[kind] as readonly string[]).includes(variant), {
  path: ['variant'], message: '请选择该页面类型支持的版式。',
});

const outlineCopyBase = z.object({ title: z.string(), summary: z.string() });
export const outlineCopySchema = z.union([
  outlineCopyBase.extend({ titles: z.array(z.string()), slides: z.never().optional() }),
  outlineCopyBase.extend({
    slides: z.array(outlineSlideContent.partial({ id: true, purpose: true }).extend({
      visualIntent: outlineVisualIntentSchema.optional().catch(undefined),
    })).min(1).max(MAX_PITCH_OUTLINE_BODY_PAGES),
    directorProfile: pitchDirectorProfileSchema.optional(),
    titles: z.never().optional(),
  }),
]);

const marketSeriesSchema = z.object({
  name: text(120),
  categories: z.array(quarterLabel).min(1).max(8),
  values: z.array(z.number()).min(1).max(8),
  metric: outlineMarketMetricSchema.optional(),
}).refine(({ categories, values }) => categories.length === values.length, {
  path: ['values'], message: '每个季度须与一个数值对应。',
});

export const pitchMarketSnapshotSchema = z.object({
  quarterLabel,
  provenance: pitchDataProvenanceSchema.optional(),
  series: z.array(marketSeriesSchema).max(8),
  headlineMetrics: z.array(z.object({ label: text(120), value: text(120), detail: text(160) })).max(8),
  sourceNote: text(300),
});

export const pitchKnowledgeHighlightSchema = z.object({
  buildingId: id.optional(),
  buildingName: text(200),
  title: text(160),
  excerpt: text(600),
  source: text(220),
});

export const pitchOutlinePlanSchema = z.object({
  ...intakeFields,
  directorProfile: pitchDirectorProfileSchema.optional(),
  handoffFingerprint: visualSha256.optional(),
  language: pitchLanguageSchema.optional(),
  tone: pitchToneSchema.optional(),
  handoff: pitchHandoffNavigationSchema.optional(),
  projectId: z.uuid().optional(),
  commercialSources: z.boolean().optional(),
  privateBrief: z.literal(true).optional(),
  modelWithheld: z.literal(true).optional(),
  generationFallback: z.literal(true).optional(),
  briefMaterial: briefMaterialSchema.optional(),
  title: text(160),
  manualTitle: z.literal(true).optional(),
  prompt: text(MAX_PITCH_BRIEF_LENGTH),
  clientSummary: text(800),
  aiSummary: text(90).optional(),
  handoffEconomics: z.literal(true).optional(),
  themeId: pitchThemeIdSchema,
  quarterLabel: quarterLabel.optional(),
  assumptions: leaseCostAssumptionsSchema,
  areaEstimate: z.strictObject({ headcount: z.number().int().positive().max(10_000), sqmPerPerson: z.number().min(1).max(100) }).optional(),
  confirmedCostFields: z.array(z.enum(['areaSqm', 'termMonths'])).max(2).optional(),
  candidates: z.array(outlineBuildingCandidateSchema).max(MAX_PITCH_CANDIDATES),
  slides: z.array(outlineSlideDraftSchema).min(1).max(MAX_PITCH_OUTLINE_PAGES),
  marketSnapshot: pitchMarketSnapshotSchema.optional(),
  marketRequest: pitchMarketRequestSchema.optional(),
  knowledgeHighlights: z.array(pitchKnowledgeHighlightSchema).max(24).optional(),
  retrievedEvidence: z.array(pitchEvidenceReferenceSchema).max(PITCH_EVIDENCE_MAX_REFERENCES).optional(),
  optionalHints: z.array(text(400)).max(20).optional(),
  dataNotes: z.array(text(400)).max(20),
  engineMode: z.enum(['ai', 'structured']),
}).superRefine(({ slides, candidates, scenario }, ctx) => {
  // Only the continuation pages required by a real comparison or cost table are outside the editorial budget.
  const body = slides.filter(page => !isOutlineSourcePage(page));
  const capacity = new Map(body.filter(page => !page.continuationOf &&
    (page.kind === 'comparison' || page.kind === 'cost-model')).map(page => [page.id,
    { kind: page.kind, remaining: Math.ceil(candidates.length / (page.kind === 'comparison' ? 4 : 6)) - 1 }]));
  const authored = body.filter(page => {
    const root = page.continuationOf && capacity.get(page.continuationOf);
    if (!root || root.kind !== page.kind || root.remaining <= 0) return true;
    root.remaining--;
    return false;
  });
  if (scenario !== 'general-business' && authored.length > MAX_PITCH_OUTLINE_BODY_PAGES)
    ctx.addIssue({ code: 'custom', path: ['slides'], message: '正文最多 30 页，来源页单独计数。' });
  for (const [key, values] of [['slides', slides], ['candidates', candidates]] as const) {
    if (new Set(values.map(({ id }) => id)).size !== values.length) {
      ctx.addIssue({ code: 'custom', path: [key], message: '标识须唯一。' });
    }
  }
});

export const planRequestSchema = z.strictObject({
  ...intakeFields,
  language: pitchLanguageSchema.optional(),
  tone: pitchToneSchema.optional(),
  handoff: pitchHandoffNavigationSchema.optional(),
  projectId: z.uuid().optional(),
  commercialSources: z.boolean().optional(),
  prompt: text(MAX_PITCH_BRIEF_LENGTH),
  privateBrief: z.literal(true).optional(),
  modelWithheld: z.literal(true).optional(),
  generationFallback: z.literal(true).optional(),
  briefMaterial: briefMaterialSchema.optional(),
  aiEvidence: aiEvidenceSourceSchema.optional(),
  pinnedBuildingIds: z.array(id).max(MAX_PITCH_CANDIDATES).optional(),
  themeId: pitchThemeIdSchema.optional(),
  handoffSummary: text(1600).optional(),
});

export const generateRequestSchema = z.union([
  z.strictObject({ jobId: z.uuid().optional(), plan: pitchOutlinePlanSchema, deck: pitchDeckSchema, retrySlideId: id }),
  z.strictObject({ jobId: z.uuid().optional(), plan: pitchOutlinePlanSchema, deck: pitchDeckSchema, regenerateLocked: z.literal(true), applyEditedOutline: z.literal(true).optional() }),
  z.strictObject({ jobId: z.uuid().optional(), deck: pitchDeckSchema, retrySlideId: id }),
  z.strictObject({ jobId: z.uuid().optional(), deck: pitchDeckSchema, regenerateLocked: z.literal(true) }),
  z.strictObject({ jobId: z.uuid().optional(), plan: pitchOutlinePlanSchema }),
  z.strictObject({ jobId: z.uuid().optional(), brief: planRequestSchema }),
]);
export type PlanPitchRequest = z.infer<typeof planRequestSchema>;
export type PitchOutlinePlan = z.infer<typeof pitchOutlinePlanSchema>;
export type OutlineBuildingCandidate = z.infer<typeof outlineBuildingCandidateSchema>;
export type OutlineSlideDraft = z.infer<typeof outlineSlideDraftSchema>;
export type PitchMarketSnapshot = z.infer<typeof pitchMarketSnapshotSchema>;
export type PitchKnowledgeHighlight = z.infer<typeof pitchKnowledgeHighlightSchema>;

export function outlineVisualIntent(slide: Pick<OutlineSlideDraft, 'kind' | 'visualIntent'>) {
  return isConsultingDiagramKind(slide.kind) ? 'diagram' as const : slide.visualIntent;
}

export function isOutlineSourcePage(slide: OutlineSlideDraft) {
  return Boolean(slide.aiEvidence || slide.handoffEvidence || slide.id.startsWith(PITCH_EVIDENCE_PAGE_ID));
}

export function outlineEvidenceTopic(slide: OutlineSlideDraft) {
  if (slide.kind !== 'freeform') return;
  const topic = slide.customTopic ?? slide.title;
  if (/成交|租赁案例/.test(topic)) return 'transactions';
  if (/销控|楼层|单元状态/.test(topic)) return 'floors';
}
