import { loadBusinessSnapshot, recheckBusinessResults } from "@/src/lib/intelligence/business/research";
import { BUSINESS_DOMAIN } from "@/src/lib/intelligence/business/protocol";
import { recheckLeaseResults } from "@/src/lib/intelligence/lease/research";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { generationSchema } from "../business/protocol";
import { captureReviewedQuery } from "../../pitch-shared/business/document-version";
import { checkGenerationSize, prepareBusinessPages, prepareBusinessProject } from "../business/workflow";
import { studioRegistry } from "../data/renderWorkflow";
import { pitchRpc, type PitchContext } from "../../pitch-shared/data/store";
import { fitResolvedVisualImages, getVisualPageReceipts, resolveReferencedVisualMedia, resolveVisualPageMedia } from "../visual-data/resolve";
import { projectContextSchema, type WorkspaceDetail } from "../workspace/protocol";
import { commitPayload, getWorkspace } from "../workspace/workflow";
import { reviewProposalEdition } from "../workspace/proposal-edition-review";
import { carryPageGeometry, prepareProposalEdition, readEditionBaseline } from "../workspace/proposal-edition";
import { layoutSlides } from "../layout/engine";
import { LayoutError } from "../layout/metrics";
import { assertSceneQuality } from "../layout/quality";
import { numberDeckPages } from "../layout/pagination";
import { readProposalPageMedia } from "./proposal-canvas-services";
import { lookupProposalTask, runProposalTask, startProposalTask } from "../workspace/proposal-tasks";
import type { ConfirmedProposal } from "./proposal-brief";
import { authorizedProposalModel } from "./proposal-model";
import { runConfirmedProposalTask, scheduleConfirmedProposal, type ProposalGenerationLease } from "./proposal-generation-lease";
import { createProposalDirectorPorts, proposalEvidenceVersion } from "./proposal-runtime";
import { proposalInventorySnapshots, proposalMatchingPageKind } from "./proposal-matching-page";
import type { ReviewedProposal } from "./proposal-workflow";
import { STUDIO_THEME, type DesignTheme } from "../design/theme";
import type { SlideContent, SourceReference } from "../contracts/content";
import type { SlideScene } from "../contracts/scene";
import {
  buildProposalPageReview, proposalMaterialBindingsForPages, proposalSourceMatchesReceipt, selectedProposalPageIndexes,
} from "./proposal-page-selection";
import type { ProposalPageSelection } from "./proposal-page-protocol";

type ProposalParent = Pick<ConfirmedProposal, "projectId" | "expectedVersion">;

const receiptBinding = z.object({
  domain: z.enum(['quarter', 'lease', 'business']), dataVersion: z.string(), dataAsOf: z.iso.date().nullable(),
  permissionRevision: z.string(), policyVersion: z.string(), disclosure: z.literal('internal'),
});

async function prepareReviewedPages(ctx: PitchContext, command: ProposalParent, reviewed: ReviewedProposal, projectId: string, projectPages: boolean) {
  const { snapshot, plan, queryReceipts } = reviewed;
  if (snapshot.brief.audience !== 'internal' || !queryReceipts?.length || !plan.theme)
    throw new Error('PITCH_PROPOSAL_GENERATION_UNAVAILABLE');
  const { id: themeId, version: themeVersion } = plan.theme;
  const { theme } = await studioRegistry(ctx, themeId, themeVersion);
  const pages = reviewed.pages.map(page => {
    if (!page.layoutId) throw new Error('PITCH_PROPOSAL_RECIPE_BINDING_MISMATCH');
    return { content: page.content, layoutId: page.layoutId, variant: 'standard' as const };
  });
  const { generated, slides, changes, slideGroups } = await prepareBusinessPages(ctx, pages, theme.definition, [], projectPages);
  const kinds = new Map(plan.slides.map(page => [page.id, page.pageKind]));
  const occurrences = new Map<string, number>();
  const groups = reviewed.pages.map(page => {
    const kind = kinds.get(page.id);
    if (!kind) throw new Error("PITCH_PROPOSAL_RECIPE_BINDING_MISMATCH");
    const occurrence = occurrences.get(kind) ?? 0;
    occurrences.set(kind, occurrence + 1);
    return `${kind}:${occurrence}`;
  });
  const pageCounts = new Map<number, number>();
  const reviewedSlideKeys = Object.fromEntries(slides.map(({ slideId }, index) => {
    const group = slideGroups[index];
    const pageIndex = pageCounts.get(group) ?? 0;
    pageCounts.set(group, pageIndex + 1);
    return [slideId, `${groups[group]}:${pageIndex}`];
  }));
  const bindings = [...new Map(plan.slides.flatMap(page => page.materialReferences).map(binding => [binding.id, binding])).values()];
  const snapshots = queryReceipts.map(({ id, entityId, binding: unverified, result }) => {
    const binding = receiptBinding.parse(unverified);
    return { id, entityId, binding, dataVersion: binding.dataVersion, dataAsOf: binding.dataAsOf,
      results: [captureReviewedQuery(result)] };
  });
  const pins = getVisualPageReceipts(slides.map(page => page.content));
  for (const pin of new Map(pins.map(pin => [pin.id, pin])).values()) {
    if (pin.origin.type !== 'stacking-snapshot') continue;
    const buildingId = pin.origin.buildingId;
    const approved = await loadBusinessSnapshot(ctx.client, ctx.identity, ctx.signal, { tool: 'query_stacking_plan', buildingIds: [buildingId] });
    if (!approved.export) throw new Error('QUERY_DENIED');
    const binding = receiptBinding.parse({ domain: 'business', dataVersion: pin.versionHash, dataAsOf: null,
      permissionRevision: approved.permission_revision, policyVersion: BUSINESS_DOMAIN, disclosure: 'internal' });
    snapshots.push({ id: 'historical-stacking-appendix', entityId: buildingId, binding,
      dataVersion: binding.dataVersion, dataAsOf: null, results: [] });
  }
  const input = {
    action: 'business_generate_commit', projectId, parentProjectId: command.projectId, expectedParentVersion: command.expectedVersion,
    title: plan.title, scope: snapshot.scope, language: snapshot.brief.language, themeId, themeVersion,
    proposalBrief: snapshot.brief, reviewedPlanId: plan.id, reviewedSlideKeys, requestKey: plan.contextFingerprint,
    proposalContext: proposalContext(snapshot.brief),
    generated, slides, changes, snapshots: [...snapshots, ...proposalInventorySnapshots(reviewed.selectionReview, slides)], bindings, recipes: [],
  };
  checkGenerationSize(input);
  await Promise.all([
    recheckBusinessResults(ctx.client, ctx.identity, ctx.signal, queryReceipts.map(receipt => receipt.result), true),
    recheckLeaseResults(ctx.client, ctx.identity, ctx.signal, queryReceipts.filter(receipt => receipt.binding.domain === "lease").map(receipt => receipt.result), true),
  ]);
  await resolveReferencedVisualMedia(ctx, pins, [], 'internal');
  ctx.signal.throwIfAborted();
  return {
    input,
    groups: slides.map((slide, index) => ({ slideId: slide.slideId, kind: kinds.get(reviewed.pages[slideGroups[index]].id)!, index: slideGroups[index],
      bindings: plan.slides.find(page => page.id === reviewed.pages[slideGroups[index]].id)?.materialReferences ?? [] })),
    captures: [],
    stableSources: new Map(queryReceipts.map(({ id, entityId, binding, result }) => [result.resultId,
      createHash("sha256").update(JSON.stringify([id, entityId, binding, result.operation, result.scopeFingerprint, result.registryVersion])).digest("hex")])),
  };
}

function proposalContext(brief: ReviewedProposal["snapshot"]["brief"]) {
  return projectContextSchema.parse({ buildingIds: brief.buildingIds, client: brief.targetClient ?? "",
    business: brief.scenario, language: brief.language, period: brief.period ?? "" });
}

async function prepareFreshGeneration(ctx: PitchContext, command: ProposalParent, reviewed: ReviewedProposal, projectId: string,
  project: Pick<WorkspaceDetail["project"], "theme_id" | "theme_version"> | undefined, projectPages = false,
) {
  if (!reviewed.generation?.length) return prepareReviewedPages(ctx, command, reviewed, projectId, projectPages);
  const generation = generationSchema.parse({ action: "generate", projectId, parentProjectId: command.projectId,
    title: reviewed.plan.title, scope: reviewed.snapshot.scope, language: reviewed.snapshot.brief.language,
    themeId: reviewed.plan.theme?.id ?? project?.theme_id ?? STUDIO_THEME.id,
    themeVersion: reviewed.plan.theme?.version ?? project?.theme_version ?? STUDIO_THEME.version,
    parts: reviewed.generation.map(entry => entry.part) });
  const { input, snapshotsByPart, capturedAssets, slideGroups } = await prepareBusinessProject(ctx,
    { ...generation, expectedParentVersion: command.expectedVersion }, undefined, undefined, false, undefined, undefined, projectPages);
  const expectedEvidence = reviewed.generation.map(item => item.evidenceVersion);
  if (JSON.stringify(snapshotsByPart.map(item => proposalEvidenceVersion(item.results))) !== JSON.stringify(expectedEvidence)) {
    throw new Error("PITCH_PROPOSAL_REVIEW_REQUIRED");
  }
  const reviewPageIds = new Set(reviewed.plan.slides.filter(slide => slide.pageKind === proposalMatchingPageKind).map(slide => slide.id));
  const selectionPages = reviewed.pages.filter(page => reviewPageIds.has(page.id));
  const result = selectionPages.length ? await appendMatchingPages(ctx, reviewed, input, selectionPages, projectPages) : input;
  await resolveReferencedVisualMedia(ctx, getVisualPageReceipts(result.slides.map(page => page.content)), [], "internal");
  const snapshotByAsset = new Map(capturedAssets.map(capture => [capture.assetId, input.snapshots[capture.snapshotIndex]]));
  const kinds: Record<string, string> = {
    "building-profile": "profile", "project-comparison": "comparison", "rent-comparison": "rent", "vacancy-comparison": "vacancy",
    "building-submarket": "balance", "rent-trend": "rentTrend", "vacancy-trend": "vacancyTrend",
  };
  return {
    input: { ...result, reviewedPlanId: reviewed.plan.id, reviewedSlideKeys: undefined, proposalBrief: reviewed.snapshot.brief,
      proposalContext: proposalContext(reviewed.snapshot.brief) },
    groups: projectPages ? result.slides.map((slide, index) => {
      const snapshot = snapshotByAsset.get(slide.assetId);
      return { slideId: slide.slideId,
        kind: snapshot?.parameters ? (kinds[snapshot.parameters.templateId] ?? snapshot.parameters.templateId) : index >= input.slides.length
          ? proposalMatchingPageKind : slide.scene.layoutId, index: slideGroups[index] ?? index, bindings: input.bindings };
    }) : [],
    captures: capturedAssets,
    stableSources: new Map(snapshotsByPart.flatMap(snapshot => snapshot.results.map(result => [result.resultId, proposalEvidenceVersion([result])] as const))),
  };
}

async function appendMatchingPages(
  ctx: PitchContext, reviewed: ReviewedProposal, input: Awaited<ReturnType<typeof prepareBusinessProject>>["input"],
  pages: ReviewedProposal["pages"], projectPages: boolean,
) {
  const { theme } = await studioRegistry(ctx, input.themeId, input.themeVersion);
  const extra = await prepareBusinessPages(ctx, pages.map(page => {
    if (!page.layoutId) throw new Error("PITCH_PROPOSAL_RECIPE_BINDING_MISMATCH");
    return { content: page.content, layoutId: page.layoutId, variant: "standard" };
  }), theme.definition, [], projectPages);
  const slides = [...input.slides, ...numberDeckPages(extra.slides.map(slide => ({ ...slide, theme: theme.definition })), input.slides.length)
    .map(({ slideId, assetId, assetVersion, content, scene }) => ({ slideId, assetId, assetVersion, content, scene }))];
  if (slides.length > 50) throw new Error("PITCH_PAGE_LIMIT");
  const result = {
    ...input,
    requestKey: reviewed.plan.contextFingerprint,
    slides,
    generated: [...input.generated, ...extra.generated],
    changes: [...input.changes, ...extra.changes.map(change => ({ ...change, group: change.group + input.slides.length }))],
    snapshots: [...input.snapshots, ...proposalInventorySnapshots(reviewed.selectionReview, extra.slides)],
  };
  checkGenerationSize(result);
  return result;
}

type FreshProposal = Awaited<ReturnType<typeof prepareFreshGeneration>>;
type GenerationInput = FreshProposal["input"];

export async function layoutMarketEditionPage(content: SlideContent, previous: SlideScene, fresh: SlideScene,
  original: SlideContent, theme: DesignTheme, projectPages: boolean) {
  const sameLayout = previous.layoutId === fresh.layoutId &&
    (previous.variant ?? "standard") === (fresh.variant ?? "standard");
  const candidates = projectPages && sameLayout && JSON.stringify(content) === JSON.stringify(original)
    ? [fresh] : await layoutSlides(content, theme, previous.layoutId, previous.variant);
  const pagination = projectPages ? fresh.pagination : previous.pagination;
  const isolated = projectPages && candidates.length === 1;
  if (!isolated && candidates.length !== (pagination?.count ?? 1)) throw new Error("PITCH_EDITION_LAYOUT");
  const candidate = candidates[isolated ? 0 : pagination?.index ?? 0];
  if (!candidate) throw new Error("PITCH_EDITION_LAYOUT");
  return carryPageGeometry(previous, projectPages ? { ...candidate, pagination: fresh.pagination } : candidate);
}

async function prepareMarketEdition(ctx: PitchContext, current: WorkspaceDetail, reviewed: ReviewedProposal,
  input: GenerationInput, projectPages: boolean,
) {
  const prior = current.workspace.context;
  const next = input.proposalContext;
  if (prior.business !== "market-report" || next.business !== prior.business || !prior.period || !next.period ||
    prior.period === next.period || prior.client !== next.client || prior.language !== next.language ||
    prior.buildingIds.join() !== next.buildingIds.join() || !current.slides.length) return;

  const baseline = await readEditionBaseline(ctx, current);
  const submarkets = (items: string[]) => [...items].sort().join("|");
  if (baseline.submarkets && submarkets(baseline.submarkets) !== submarkets(reviewed.snapshot.brief.submarkets)) return;
  const overlay = await prepareProposalEdition({
    current, baseline, nextPeriod: next.period, recipeKeys: input.reviewedSlideKeys ?? {},
    fresh: input.slides.map(({ slideId, assetId, assetVersion, content, scene }) => ({
      id: slideId, asset_id: assetId, asset_version: assetVersion, template_id: "business-content", template_version: 1, content, scene,
    })),
    async render(content, previous, fresh, original) {
      const { theme } = await studioRegistry(ctx, fresh.themeId, fresh.themeVersion);
      try {
        const arranged = await layoutMarketEditionPage(content, previous, fresh, original, theme.definition, projectPages);
        const resolved = await resolveVisualPageMedia(ctx, [{ content, scene: arranged }], "internal");
        const scene = fitResolvedVisualImages(arranged, resolved);
        await assertSceneQuality(scene, theme.definition, await readProposalPageMedia(ctx, current.project.id, { scene, content }, resolved));
        return scene;
      } catch (error) {
        if (error instanceof LayoutError) throw new Error("PITCH_EDITION_LAYOUT");
        throw error;
      }
    },
  });
  const title = baseline.title && current.project.title !== baseline.title ? current.project.title : input.title;
  return { ...overlay, title };
}

type Snapshot = GenerationInput["snapshots"][number];
type DynamicSnapshot = Extract<Snapshot, { content: SlideContent[] }>;
type SelectedSnapshot = Snapshot | (Omit<DynamicSnapshot, "content"> & { content: (SlideContent | null)[] });

function snapshotCites(snapshot: Snapshot, source: SourceReference) {
  if ("inventory" in snapshot) {
    const { materialId, rowIndex, version } = snapshot.inventory;
    return source.locator === `building_sales_materials/${materialId}/${rowIndex}` && source.version === version;
  }
  if ("id" in snapshot && snapshot.id === "historical-stacking-appendix")
    return source.visual?.origin.type === "stacking-snapshot" && source.visual.versionHash === snapshot.dataVersion;
  return snapshot.results.some(result => proposalSourceMatchesReceipt(source, result));
}

export function proposalSnapshotsForPages(
  snapshots: GenerationInput["snapshots"], pages: readonly { content: { sources: SourceReference[] } }[],
  includedCapture?: ReadonlyMap<number, ReadonlySet<number>>,
) {
  const sources = pages.flatMap(page => page.content.sources);
  return snapshots.flatMap<SelectedSnapshot>((snapshot, snapshotIndex) => {
    if (!sources.some(source => snapshotCites(snapshot, source))) return [];
    if ("content" in snapshot) return [{
      ...snapshot,
      results: snapshot.results.filter(result => sources.some(source => proposalSourceMatchesReceipt(source, result))),
      // The refresh reader replays this original adapter index; preserve it
      // while withholding both content and references from unchecked groups.
      content: snapshot.content.map((content, index) => (includedCapture?.get(snapshotIndex)?.has(index) ?? !includedCapture)
        && content.sources.some(source => sources.some(kept => kept.id === source.id)) ? content : null),
    }];
    return [snapshot];
  });
}

type EditionOverlay = NonNullable<Awaited<ReturnType<typeof prepareMarketEdition>>>;

function actualPhysicalPages(prepared: FreshProposal, overlay: EditionOverlay | undefined) {
  const byId = new Map<string, FreshProposal["groups"][number]>(prepared.groups.map(group => [group.slideId, group]));
  const fresh = new Map<string, GenerationInput["slides"][number]>(prepared.input.slides.map(page => [page.slideId, page]));
  const pages = overlay?.pages ?? prepared.input.slides.map(page => ({ ...page, id: page.slideId }));
  return pages.map(page => {
    const source = fresh.get(page.id);
    const formalEvidence = !!source && prepared.input.snapshots.some(snapshot =>
      source.content.sources.some(ref => snapshotCites(snapshot, ref)) || page.content.sources.some(ref => snapshotCites(snapshot, ref)));
    return { ...page, pageKind: byId.get(page.id)?.kind ?? page.scene.layoutId, formalEvidence };
  });
}

export async function previewProposalGeneration(ctx: PitchContext, reviewed: ReviewedProposal, parentId?: string, knownParent?: WorkspaceDetail) {
  if (!reviewed.generation?.length && (!reviewed.queryReceipts?.length || !reviewed.plan.theme)) return;
  const current = knownParent ?? (parentId ? await getWorkspace(ctx, parentId) : undefined);
  const command = { projectId: current?.project.id ?? randomUUID(), expectedVersion: current?.project.version ?? 1 };
  const prepared = await prepareFreshGeneration(ctx, command, reviewed, randomUUID(), current?.project, true);
  const { input } = prepared;
  const overlay = current && await prepareMarketEdition(ctx, current, reviewed, input, true);
  const actual = actualPhysicalPages(prepared, overlay);
  if (!actual.some(page => page.formalEvidence)) throw new Error("PITCH_PROPOSAL_GENERATION_UNAVAILABLE");
  if (overlay) await resolveReferencedVisualMedia(ctx, getVisualPageReceipts(actual.map(page => page.content)), [], "internal");
  const pageReview = buildProposalPageReview(`${reviewed.plan.contextFingerprint}:${command.expectedVersion}`, actual, prepared.stableSources);
  const narrativeKinds = new Set(reviewed.plan.slides.filter(slide => slide.businessIntent !== "fact").map(slide => slide.pageKind));
  const analyticalPages = new Set(prepared.groups.filter(group => narrativeKinds.has(group.kind)).map(group => group.slideId));
  const editionReview = current && overlay ? reviewProposalEdition(current, overlay.pages, overlay.preserved, input.proposalContext.period, analyticalPages) : undefined;
  return { pageReview, ...(editionReview ? { editionReview } : {}) };
}

async function withSelectedPages(
  ctx: PitchContext, prepared: FreshProposal, overlay: EditionOverlay | undefined, reviewed: ReviewedProposal, selection: ProposalPageSelection,
) {
  const { input } = prepared;
  const actual = actualPhysicalPages(prepared, overlay);
  const pageReview = buildProposalPageReview(`${reviewed.plan.contextFingerprint}:${input.expectedParentVersion}`, actual, prepared.stableSources);
  const positions = selectedProposalPageIndexes(pageReview, selection);
  const selected = positions.map(index => actual[index]);
  const ids = new Set(selected.map(page => page.id));
  const groups = prepared.groups.filter(group => ids.has(group.slideId));
  const groupIndexes = new Set(groups.map(group => group.index));
  const slides = input.slides.filter(slide => ids.has(slide.slideId));
  const assets = new Set<string>(slides.map(slide => slide.assetId));
  const includedCapture = new Map<number, Set<number>>();
  for (const capture of prepared.captures) {
    if (!assets.has(capture.assetId)) continue;
    const indexes = includedCapture.get(capture.snapshotIndex) ?? new Set<number>();
    indexes.add(capture.contentIndex);
    includedCapture.set(capture.snapshotIndex, indexes);
  }
  const reviewedSelectedSlides = Object.fromEntries(selected.map((page, index) => [page.id, selection.pageKeys[index]]));
  const reviewedSlideKeys = input.reviewedSlideKeys && Object.fromEntries(Object.entries(input.reviewedSlideKeys).filter(([id]) => ids.has(id)));
  const snapshots = proposalSnapshotsForPages(input.snapshots, [...slides, ...selected], includedCapture);
  if (!slides.length || !snapshots.length) throw new Error("PITCH_PROPOSAL_REVIEW_REQUIRED");
  const { theme } = await studioRegistry(ctx, input.themeId, input.themeVersion);
  return {
    ...input,
    slides: numberDeckPages(slides.map(slide => ({ ...slide, theme: theme.definition }))).map(({ slideId, assetId, assetVersion, content, scene }) =>
      ({ slideId, assetId, assetVersion, content, scene })),
    generated: input.generated.filter(asset => assets.has(asset.id)),
    changes: input.changes.filter(change => groupIndexes.has(change.group)),
    bindings: proposalMaterialBindingsForPages(groups.flatMap(group => group.bindings), selected),
    snapshots, reviewedSlideKeys, requestKey: selection.selectionFingerprint,
    reviewedPageSelection: selection, reviewedPageKeys: selection.pageKeys, reviewedSelectedSlides,
  };
}

export async function prepareGeneration(ctx: PitchContext, command: ConfirmedProposal, reviewed: ReviewedProposal, projectId: string) {
  const current = await getWorkspace(ctx, command.projectId);
  if (current.project.version !== command.expectedVersion) throw new Error("PITCH_CONFLICT");
  const selected = command.pageSelection;
  const prepared = await prepareFreshGeneration(ctx, command, reviewed, projectId, current.project, !!selected);
  const overlay = await prepareMarketEdition(ctx, current, reviewed, prepared.input, !!selected);
  const selectedInput = selected ? await withSelectedPages(ctx, prepared, overlay, reviewed, selected) : undefined;
  const input = selectedInput ?? prepared.input;
  if (!overlay) {
    checkGenerationSize(input);
    return input;
  }
  const selectedIds = selectedInput ? new Set(Object.keys(selectedInput.reviewedSelectedSlides)) : null;
  const pages = selectedIds ? overlay.pages.filter(page => selectedIds.has(page.id)) : overlay.pages;
  if (selected) await resolveReferencedVisualMedia(ctx, getVisualPageReceipts(pages.map(page => page.content)), [], "internal");
  const editionSave = await commitPayload(ctx, {
    ...current, project: { ...current.project, id: projectId, version: 1 },
  }, pages, overlay.settings, {
    title: overlay.title,
    themeId: input.themeId,
    themeVersion: input.themeVersion,
    context: input.proposalContext,
    activeSlide: pages.some(page => page.id === overlay.activeSlide) ? overlay.activeSlide : pages[0].id,
  });
  const result = { ...input, editionSave };
  checkGenerationSize(result);
  ctx.signal.throwIfAborted();
  return result;
}

export async function verifyProposalCompletion(ctx: PitchContext, parentId: string, projectId: string) {
  const existing = await getWorkspace(ctx, projectId);
  if (!existing.slides.length || existing.project.parent_project_id !== parentId) throw new Error("PITCH_INVALID");
  await pitchRpc(ctx, { action: "business_generation", projectId });
}

const workspaceLease: ProposalGenerationLease = {
  lookup: async (ctx, input, projectId) => {
    const receipt = await lookupProposalTask(ctx, input, projectId);
    if (receipt) return receipt;
    if (input.pageSelection) return null;
    // Recover the same completed project from before generation leases were installed.
    try {
      await verifyProposalCompletion(ctx, input.projectId, projectId);
      return { taskId: input.taskId, projectId, state: "completed" };
    } catch (error) {
      if (!(error instanceof Error) || !["PITCH_DENIED", "PITCH_INVALID"].includes(error.message)) throw error;
      return null;
    }
  },
  start: startProposalTask,
  run: runProposalTask,
  prepare: prepareGeneration,
  verifyCompletion: verifyProposalCompletion,
};

export function runStoredProposalTask(ctx: PitchContext, projectId: string, taskId: string) {
  return runConfirmedProposalTask(ctx, projectId, taskId, createProposalDirectorPorts, workspaceLease, authorizedProposalModel);
}

export function generateConfirmedProposal(ctx: PitchContext, input: ConfirmedProposal, schedule?: (worker: () => Promise<void>) => void) {
  return scheduleConfirmedProposal(ctx, input, createProposalDirectorPorts, workspaceLease, schedule, authorizedProposalModel);
}
