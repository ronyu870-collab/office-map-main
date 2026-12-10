import { z } from 'zod';
import { groundedDocumentCopy, verifiedAdvisoryCopy } from './copy-guard';
import { compactCatalogForScenario } from './layout-catalog';
import { pitchLanguageSchema } from './locale';
import { publicPitchModelText } from './model-input';
import { isOfficialPitchChart, isSingleBuildingOutlineKind } from './outline-copy';
import { isOutlineSourcePage, MAX_PITCH_OUTLINE_BODY_PAGES, MAX_PITCH_OUTLINE_PAGES, outlineSlideDraftSchema,
  type OutlineSlideDraft } from './outline-types';
import { readRefinePageCount } from './refine-operations';
import { isNonOfficePitchScenario, pitchScenarioSchema, type PitchScenario } from './scenarios';
import { pitchVariants, slideKindSchema, type SlideKind } from './types';

const outlinePages = z.array(outlineSlideDraftSchema).min(1).max(MAX_PITCH_OUTLINE_PAGES);

export const outlineEditRequestSchema = z.strictObject({
  instruction: z.string().trim().min(2).max(600),
  scenario: pitchScenarioSchema,
  language: pitchLanguageSchema.optional(),
  modelWithheld: z.literal(true).optional(),
  slides: outlinePages.refine(slides => new Set(slides.map(slide => slide.id)).size === slides.length),
});

const pageNumber = z.number().int().min(1).max(MAX_PITCH_OUTLINE_PAGES);
export const outlineEditProposalSchema = z.strictObject({ pages: z.array(z.strictObject({
  page: pageNumber.optional(), kind: slideKindSchema.optional(), variant: z.string().max(60).optional(),
  title: z.string().trim().min(1).max(160).optional(), purpose: z.string().trim().min(1).max(300).optional(),
})).min(1).max(MAX_PITCH_OUTLINE_PAGES) });

type OutlineEditRequest = z.infer<typeof outlineEditRequestSchema>;
export type OutlineEditResult = { slides: OutlineSlideDraft[] };

const requiresUnderlyingData = (kind: SlideKind) => isSingleBuildingOutlineKind(kind) || [
  'chart-insight', 'cost-model', 'comparison', 'dual-showcase', 'property-gallery', 'positioning-matrix',
  'location-schematic', 'market-overview',
].includes(kind);
const addsPages = /加|补|插入|新增|扩|拆|\b(?:add|insert|expand|split|include)\b/i;
const removesPages = /删|去掉|移除|剔除|精简|压缩|合并|缩减|控.{0,4}页|\b(?:delete|remove|drop|cut|condense|reduce|merge|trim)\b/i;

function editableLayouts(scenario: PitchScenario) {
  return compactCatalogForScenario(scenario).filter(({ kind }) => !requiresUnderlyingData(kind));
}

export function outlineEditBrief(input: OutlineEditRequest) {
  if (input.modelWithheld) return;
  const office = !isNonOfficePitchScenario(input.scenario);
  const clean = (value: string) => publicPitchModelText(value, office);
  const instruction = clean(input.instruction);
  if (instruction.length < 2) return;
  return JSON.stringify({ instruction, scenario: input.scenario, language: input.language,
    target: readRefinePageCount(instruction),
    layouts: editableLayouts(input.scenario).map(({ kind, variants }) => ({ kind, variants })),
    pages: input.slides.map((slide, index) => isOutlineSourcePage(slide)
      ? { page: index + 1, locked: true }
      : { page: index + 1, kind: slide.kind, variant: slide.variant, title: clean(slide.title), purpose: clean(slide.purpose),
        variants: pitchVariants[slide.kind], keepKind: Boolean(slide.buildingId || isOfficialPitchChart(slide)) }) });
}

export function applyOutlineEdit(input: OutlineEditRequest, proposal: unknown, nextId: () => string): OutlineEditResult | undefined {
  const result = outlineEditProposalSchema.safeParse(proposal);
  if (!result.success) return;
  const pages = result.data.pages;
  const target = readRefinePageCount(input.instruction);
  if (target !== undefined && pages.length !== target) return;
  const office = !isNonOfficePitchScenario(input.scenario);
  const layouts = new Map(editableLayouts(input.scenario).map(layout => [layout.kind, layout.variants]));
  const clean = (value: string) => publicPitchModelText(value, office);
  const backing = input.slides.filter(slide => !isOutlineSourcePage(slide))
    .flatMap(slide => [clean(slide.title), clean(slide.purpose), clean(slide.coreClaim ?? '')]).join('\n');
  const factLedger = { facts: [], propertyNames: [], office };
  const accept = (value: string | undefined, original: string | undefined) => {
    if (value === undefined || value === original) return true;
    return clean(value) === value && (office ? Boolean(verifiedAdvisoryCopy(value, 300, {
      propertyEvidence: backing, factLedger, language: input.language,
    })) : groundedDocumentCopy(value, backing, input.language, { factLedger }));
  };
  const sourcePages = input.slides.flatMap((slide, index) => isOutlineSourcePage(slide) ? [index + 1] : []);
  const seen = new Set<number>();
  const slides: OutlineSlideDraft[] = [];
  let sourceIndex = 0;
  for (const { page, kind, variant, title, purpose } of pages) {
    if (page === undefined && target === undefined && !addsPages.test(input.instruction)) return;
    const original = page === undefined ? undefined : input.slides[page - 1];
    if (page !== undefined) {
      if (!original || seen.has(page)) return;
      seen.add(page);
      if (isOutlineSourcePage(original)) {
        if (page !== sourcePages[sourceIndex++] || kind || variant || title || purpose) return;
        slides.push(original);
        continue;
      }
    }
    const selectedKind = kind ?? original?.kind;
    const selectedTitle = title ?? original?.title;
    const selectedPurpose = purpose ?? original?.purpose;
    if (!selectedKind || !selectedTitle || !selectedPurpose || !accept(title, original?.title) || !accept(purpose, original?.purpose)) return;
    const sameKind = selectedKind === original?.kind;
    if (original && !sameKind && (original.buildingId || isOfficialPitchChart(original))) return;
    const allowedVariants: readonly string[] | undefined = sameKind ? pitchVariants[selectedKind] : layouts.get(selectedKind);
    const selectedVariant = variant ?? (sameKind ? original.variant : allowedVariants?.[0]);
    if (!selectedVariant || !allowedVariants?.includes(selectedVariant)) return;
    const titleChanged = selectedTitle !== original?.title;
    const purposeChanged = selectedPurpose !== original?.purpose;
    slides.push({ ...(sameKind && original), id: original?.id ?? nextId(), kind: selectedKind, variant: selectedVariant,
      title: selectedTitle, purpose: selectedPurpose,
      ...(titleChanged && { manualTitle: true, coreClaim: selectedTitle }),
      ...(purposeChanged && { manualPurpose: true }),
      ...(selectedKind === 'freeform' && (titleChanged || !sameKind) && { customTopic: selectedTitle }),
    });
  }
  if (seen.size < input.slides.length && target === undefined && !removesPages.test(input.instruction)) return;
  if (sourceIndex !== sourcePages.length || slides.length <= sourceIndex || (input.scenario !== 'general-document'
    && slides.length - sourceIndex > MAX_PITCH_OUTLINE_BODY_PAGES)) return;
  if (new Set(slides.map(slide => slide.id)).size !== slides.length || !outlinePages.safeParse(slides).success) return;
  if (JSON.stringify(input.slides) !== JSON.stringify(slides)) return { slides };
}
