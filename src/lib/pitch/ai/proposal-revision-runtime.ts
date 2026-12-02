import { randomUUID } from "node:crypto";
import { z } from "zod";
import { quarterSchema } from "@/src/lib/intelligence/query/contracts";
import { layoutIdSchema } from "../contracts/scene";
import { studioRegistry } from "../data/renderWorkflow";
import { pitchRpc, type PitchContext } from "../data/store";
import { layoutSlides } from "../layout/engine";
import { LayoutError } from "../layout/metrics";
import { objectId, textAnchors } from "../workspace/object-layout";
import { pageEditSchema, workspaceCommandSchema, workspaceDetailSchema, type WorkspaceSave } from "../workspace/protocol";
import { proposalRequestSchema, readProposalBrief, type ProposalPriority, type ProposalRequest } from "./proposal-brief";
import { installedLanguageCanvasServices, type CanvasServices } from "./proposal-canvas-services";
import { compileProposalChartEdits, type ProposalChartChange } from "./proposal-chart-revision";
import { previewProposalCompetitor, type ProposalCompetitorData, type ReviewProposalHandoff } from "./proposal-competitor-revision";
import { reviewProposalPhotoReplacement, type ProposalPhotoServices } from "./proposal-photo-revision";
import { reviewProposalLanguage } from "./proposal-language-revision";
import { registeredProposalTheme } from "./proposal-theme";
import { resolveQuarterRevision } from "./proposal-quarter-revision";
import type { ProposalEditionReview } from "../workspace/proposal-edition-review";
import type { ProposalScenario } from "../integration-contracts";
import { readProposalEdit, type ProposalRevisionRequest } from "./proposal-edit-intent";
import { prepareProposal } from "./proposal-runtime";
import { previewProposalRevision, type ProposalRevisionPort } from "./proposal-workflow";

const versionedWorkspace = workspaceDetailSchema.extend({
  slides: z.array(workspaceDetailSchema.shape.slides.element.extend({ version: z.number().int().positive() })),
});
const formattedNumber = /[-+]?[0-9]+(?:[,.][0-9]+)*/g;
const numbers = (text: string) => JSON.stringify(text.normalize("NFKC").match(formattedNumber) ?? []);
const scenarioQuestions: Record<Exclude<ProposalScenario, "analysis-briefing">, string> = {
  "leasing-agency": "为所选楼宇制作招商代理提案",
  "office-comparison": "对比所选写字楼",
  "market-report": "制作写字楼市场报告",
  "building-promotion": "为所选楼宇制作项目推介",
  "site-selection": "为所选楼宇制作选址方案",
};
const focusTerms: Record<ProposalPriority, string> = {
  cost: "租金与成本", availability: "面积与可租条件", commute: "通勤交通",
  "leasing-strategy": "招商策略", "market-trend": "市场趋势", "building-quality": "楼宇设施",
};
const quoted = /(?:改为|改成|换成|替换为|replace (?:it )?with|change (?:it )?to)\s*(?:《([^》]+)》|「([^」]+)」|[“"＂]([^”"＂]+)[”"＂])/i;

const quarterReviewSchema = z.object({
  projectVersion: z.number().int().positive(),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  changes: z.array(z.object({ slideId: z.uuid() }).passthrough()).min(1).max(50),
  period: quarterSchema,
  changed: z.boolean(),
  needsConclusionReview: z.boolean(),
});

export type PreviewProposalQuarter = (ctx: PitchContext, command: {
  action: "preview_data_refresh"; projectId: string; slideId: string; expectedVersion: number;
  period: z.infer<typeof quarterSchema>;
}) => Promise<unknown>;

export type ProposalRevisionServices = {
  previewQuarter?: PreviewProposalQuarter;
  reviewHandoff?: ReviewProposalHandoff;
  competitorData?: ProposalCompetitorData;
  prepareReplan?: typeof prepareProposal;
  photo?: ProposalPhotoServices;
  language?: CanvasServices;
};

export async function planProposalRevision(ctx: PitchContext, input: ProposalRevisionRequest,
  providers?: PreviewProposalQuarter | ProposalRevisionServices, confirmation?: { kind: "photo" | "language"; fingerprint: string },
) {
  const services = typeof providers === "function" ? { previewQuarter: providers } : providers;
  const previewQuarter = services?.previewQuarter;
  const current = versionedWorkspace.parse(await pitchRpc(ctx, { action: "workspace_get", projectId: input.projectId }));
  const { project, workspace, slides } = current;
  if (project.version !== input.expectedVersion) throw new Error("PITCH_CONFLICT");
  const catalog = await pitchRpc(ctx, { action: "catalog" });
  const intention = readProposalEdit(input);
  const operation = intention.kind === "intent" && intention.operations.length === 1 ? intention.operations[0] : undefined;
  if (intention.kind === "intent" && operation?.kind === "replace-photo" && services?.photo && confirmation?.kind !== "language") {
    return reviewProposalPhotoReplacement(ctx, current, input, intention.target, operation.category, services.photo, confirmation?.fingerprint);
  }
  if (intention.kind === "intent" && operation?.kind === "set-language" && confirmation?.kind !== "photo") {
    const manual = slides.some(slide => workspace.page_settings[slide.id]?.manual === true ||
      workspace.page_settings[slide.id]?.origin === "user" || slide.scene.elements.some(element => element.editorId !== undefined));
    const requested = Boolean(confirmation || input.languageTexts || input.languageReceipts ||
      intention.target.kind !== "deck" || (!services?.prepareReplan && manual));
    const language = requested ? services?.language ?? await installedLanguageCanvasServices() : undefined;
    if (language) return reviewProposalLanguage(ctx, current, input, intention.target, operation.language, language, confirmation?.fingerprint);
  }
  if (confirmation || input.languageTexts || input.languageReceipts) throw new Error("PITCH_INVALID");
  if (intention.kind === "intent" && intention.operations.length === 1 && intention.operations[0].kind === "add-competitor") {
    if (intention.target.kind === "pages" && intention.target.pageIds.some(id => !slides.some(slide => slide.id === id))) {
      throw new Error("PITCH_INVALID");
    }
    return previewProposalCompetitor(ctx, current, input, intention.operations[0], services?.reviewHandoff, services?.competitorData);
  }
  let scope: "selected" | "document" = "selected";
  let theme: { id: string; version: number } | undefined;
  let chartPreview: ({ pageId: string } & ProposalChartChange)[] | undefined;
  let shorteningPreview: { originalPageCount: number; pageCount: number; removed: { pageId: string; title: string }[] } | undefined;
  let refreshPlan: Extract<Awaited<ReturnType<typeof prepareProposal>>, { status: "ready" }> | undefined;
  let regeneration: ProposalRequest | undefined;
  let editionReview: ProposalEditionReview | undefined;
  let quarterTransaction: { review: z.infer<typeof quarterReviewSchema>; command: {
    action: "apply_data_refresh"; projectId: string; slideId: string; expectedVersion: number;
    period: z.infer<typeof quarterSchema>; fingerprint: string;
  } } | undefined;
  const port: ProposalRevisionPort = {
    read: async () => ({ version: project.version, pages: slides.map(slide => ({ id: slide.id, version: slide.version,
      objectIds: slide.scene.elements.map(objectId), manual: workspace.page_settings[slide.id]?.manual === true
        || workspace.page_settings[slide.id]?.origin === "user" || slide.scene.elements.some(element => !!element.editorId) })) }),
    compile: async ({ selected, target, current: base }, signal) => {
      ctx = { ...ctx, signal };
      scope = target.target.kind === "deck" ? "document" : "selected";
      const pageEdits = new Map<string, WorkspaceSave["pages"][number]>(base.map(page => [page.id, { id: page.id }]));
      for (const operation of target.operations) {
        signal.throwIfAborted();
        if (operation.kind === "set-language" || operation.kind === "retarget") {
          const reorient = operation.kind === "retarget";
          const manualPages = base.filter(page => page.manual);
          if (scope !== "document" || target.operations.length !== 1 || (!reorient && manualPages.length > 0)
            || slides.some(slide => slide.content.disclosure === "restricted")) return null;
          const prior = workspace.context;
          const scenario = reorient && /选址|site selection/i.test(input.question) ? "site-selection" : prior.business;
          if (!Object.hasOwn(scenarioQuestions, scenario) || (reorient && scenario !== "site-selection")) return null;
          const savedScenario = scenario as keyof typeof scenarioQuestions;
          const language = reorient ? prior.language : operation.language;
          const client = reorient ? operation.targetClient : prior.client;
          if ((reorient && client === prior.client) || (!reorient && language === prior.language)
            || (client && !/^[\p{L}\p{N} ()（）·&\-]{2,80}$/u.test(client))
            || !prior.period || (savedScenario !== "market-report" && !prior.buildingIds.length)) return null;
          const priorTitle = readProposalBrief(proposalRequestSchema.parse({ question: project.title }));
          const stated = reorient ? readProposalBrief(proposalRequestSchema.parse({ question: input.question })) : null;
          const attention = stated?.requestedPriorities.map(priority => focusTerms[priority]).join("、");
          const question = [
            client ? `面向「${client}」` : "", scenarioQuestions[savedScenario], prior.period,
            priorTitle.submarkets.join("、"), ...(stated?.clientRequirements.map(requirement => requirement.text) ?? []),
            attention ? `优先关注${attention}` : "",
          ].filter(Boolean).join("，");
          const request = proposalRequestSchema.safeParse({ question, projectId: project.id, city: project.city,
            language, period: prior.period, buildingIds: prior.buildingIds });
          if (!request.success) return null;
          const draft = services?.prepareReplan ? await services.prepareReplan(ctx, request.data)
            : await prepareProposal(ctx, request.data, undefined, undefined, async reviewed => {
              const { previewProposalGeneration } = await import("./proposal-generation-runtime");
              return previewProposalGeneration(ctx, reviewed, current.project.id, current);
            });
          if (draft.status !== "ready" || draft.generationAvailable === false || draft.brief.scenario !== savedScenario
            || draft.brief.language !== language || draft.brief.period !== prior.period
            || draft.brief.targetClient !== (client || null)
            || draft.brief.buildingIds.join() !== prior.buildingIds.join()
            || draft.brief.submarkets.join() !== priorTitle.submarkets.join()
            || (reorient && !draft.plan.slides.some(page => page.pageKind === "requirements"))) return null;
          refreshPlan = draft;
          regeneration = request.data;
          const gaps = draft.plan.gaps.map(gap => gap.reason);
          if (manualPages.length) gaps.push(language === "en"
            ? `${manualPages.length} manually edited pages stay in the source project with their history. The related project uses the reviewed brief for the new client.`
            : `原项目保留 ${manualPages.length} 页人工编辑及其历史。关联项目按本次审阅的新客户需求生成。`);
          return {
            id: randomUUID(), pages: [...pageEdits.values()],
            refresh: { id: draft.plan.id, version: draft.plan.version, contextFingerprint: draft.plan.contextFingerprint },
            gaps,
          };
        }
        if (operation.kind === "set-chart") {
          if (target.operations.length !== 1 || !("chartPresentation" in pageEditSchema.shape)) return null;
          if (slides.some(slide => slide.scene.themeId !== project.theme_id || slide.scene.themeVersion !== project.theme_version)) return null;
          const selectedIds = new Set(selected.map(page => page.id));
          const changes = compileProposalChartEdits(target.target, operation, slides.filter(slide => selectedIds.has(slide.id)));
          if (!changes) return null;
          const registry = await studioRegistry(ctx, project.theme_id, project.theme_version);
          for (const { slide, changes: charts } of changes) {
            signal.throwIfAborted();
            const types = new Map(charts.map(chart => [chart.blockIndex, chart.type]));
            const blocks = slide.content.blocks.map((block, index) => block.kind === "chart"
              ? { ...block, chartType: types.get(index) ?? block.chartType } : block);
            const layout = layoutIdSchema.safeParse(slide.scene.layoutId);
            if (!layout.success) return null;
            try {
              const preview = await layoutSlides({ ...slide.content, blocks }, registry.theme.definition, layout.data, slide.scene.variant);
              const count = preview[0]?.elements.filter(element => element.kind === "chart").length;
              if (preview.length !== 1 || count !== blocks.filter(block => block.kind === "chart").length) return null;
            } catch (error) {
              if (error instanceof LayoutError) return null;
              throw error;
            }
            pageEdits.set(slide.id, pageEditSchema.parse({ id: slide.id,
              chartPresentation: charts.map(({ blockIndex, type }) => ({ blockIndex, type })) }));
          }
          chartPreview = changes.flatMap(({ slide, changes: charts }) => charts.map(chart => ({ pageId: slide.id, ...chart })));
          continue;
        }
        if (operation.kind === "set-period") {
          if (target.operations.length !== 1) return null;
          if (previewQuarter) {
            const resolved = await resolveQuarterRevision(ctx, current, selected.map(page => page.id), scope === "document", operation.period);
            if (resolved) {
              const { period, slideId, pageIds } = resolved;
              const command = { action: "preview_data_refresh" as const, projectId: project.id, slideId, expectedVersion: project.version, period };
              const review = quarterReviewSchema.parse(await previewQuarter(ctx, command));
              if (review.projectVersion !== project.version) throw new Error("PITCH_CONFLICT");
              if (review.period.year !== period.year || review.period.quarter !== period.quarter) return null;
              const ids = new Set(review.changes.map(change => change.slideId));
              if (ids.size !== review.changes.length || ids.size !== pageIds.length || pageIds.some(id => !ids.has(id))) return null;
              const id = randomUUID();
              quarterTransaction = { review, command: { ...command, action: "apply_data_refresh", fingerprint: review.fingerprint } };
              return { id, pages: [...pageEdits.values()], refresh: { id, version: 1, contextFingerprint: review.fingerprint } };
            }
            if (scope !== "document" || workspace.context.business !== "market-report") return null;
          }
          const projectQuestion = `${workspace.context.business} ${project.title}`.trim();
          const brief = readProposalBrief(proposalRequestSchema.parse({ question: projectQuestion }));
          const scenario = workspace.context.business === "market-report" ? "market-report" : brief.scenario;
          if (!scenario || scenario === "analysis-briefing") return null;
          if (scenario !== "market-report" && !workspace.context.buildingIds.length) return null;
          const period = operation.period;
          const location = brief.submarkets.join("、");
          const question = [period ?? "最新正式季度", location, scenarioQuestions[scenario]].filter(Boolean).join("，");
          const request = proposalRequestSchema.parse({ question, projectId: input.projectId, city: project.city,
            buildingIds: workspace.context.buildingIds, language: workspace.context.language, period: period ?? undefined });
          const isEdition = scope === "document" && workspace.context.business === "market-report";
          const proposal = await prepareProposal(ctx, request, undefined, undefined, isEdition ? async reviewed => {
            const { previewProposalGeneration } = await import("./proposal-generation-runtime");
            const preview = await previewProposalGeneration(ctx, reviewed, current.project.id, current);
            editionReview = preview?.editionReview;
            return preview;
          } : undefined);
          if (proposal.status !== "ready") return null;
          refreshPlan = proposal;
          if (isEdition) regeneration = request;
          continue;
        }
        if (operation.kind === "set-style") {
          if (scope !== "document" || base.some(page => page.manual)) return null;
          theme = registeredProposalTheme(catalog, operation.style);
          if (!theme) return null;
          continue;
        }
        if (operation.kind === "shorten") {
          if (scope !== "document" || (operation.pages ?? 0) >= base.length
            || target.operations.some(item => item.kind !== "shorten" && item.kind !== "set-style")) return null;
          const desired = operation.pages ?? Math.min(base.length - 1, Math.ceil(base.length * 0.75));
          const candidateIds = new Set(base.slice(1, -1).filter(page => !page.manual).map(page => page.id));
          const cited = slides.map(slide => ({
            slide,
            sources: new Set(slide.content.blocks.flatMap(block => block.sourceIds)),
          }));
          const references = new Map<string, number>();
          for (const { sources } of cited) for (const id of sources) references.set(id, (references.get(id) ?? 0) + 1);
          const removed: { pageId: string; title: string }[] = [];
          for (const { slide, sources } of cited.reverse()) {
            if (pageEdits.size <= desired) break;
            if (!candidateIds.has(slide.id) || slide.content.disclosure === "restricted"
              || (slide.scene.pagination?.count ?? 1) !== 1
              || slide.content.blocks.some(block => block.kind !== "paragraph")
              || [...sources].some(id => references.get(id) === 1)) continue;
            for (const id of sources) references.set(id, references.get(id)! - 1);
            removed.unshift({ pageId: slide.id, title: slide.content.title });
            pageEdits.delete(slide.id);
          }
          if (!removed.length || operation.pages !== null && pageEdits.size !== desired) return null;
          shorteningPreview = { originalPageCount: base.length, pageCount: pageEdits.size, removed };
          continue;
        }
        if (operation.kind !== "revise-text") return null;
        const match = quoted.exec(operation.request);
        const replacement = match && (match[1] ?? match[2] ?? match[3]).trim();
        if (!replacement || !match) return null;
        const instruction = operation.request.slice(0, match.index);
        for (const page of selected) {
          const slide = slides.find(slide => slide.id === page.id)!;
          if (slide.content.disclosure === "restricted" || (slide.scene.pagination?.count ?? 1) !== 1) return null;
          const boundDataPage = workspace.page_settings[page.id]?.origin === "data";
          if (target.target.kind === "objects") {
            const anchors = textAnchors(slide.scene, slide.content, !boundDataPage);
            const edits: NonNullable<WorkspaceSave["pages"][number]["objectTexts"]> = [];
            for (const id of target.target.objectIds) {
              const anchor = anchors.get(id);
              if (!anchor || replacement.length > anchor.maxLength) return null;
              const old = anchor.kind === "title" ? slide.content.title : slide.content.blocks[anchor.block];
              const previous = typeof old === "string" ? old : old?.kind === "paragraph" ? old.text : null;
              if (previous === null || numbers(previous) !== numbers(replacement)) return null;
              edits.push({ id, text: replacement });
            }
            pageEdits.set(page.id, { id: page.id, objectTexts: edits });
          } else {
            if (page.manual) return null;
            if (/标题|\btitle\b/i.test(instruction)) {
              if (replacement.length > 160 || numbers(slide.content.title) !== numbers(replacement)) return null;
              pageEdits.set(page.id, { id: page.id, title: replacement });
            } else {
              const paragraphs = slide.content.blocks.filter(block => block.kind === "paragraph");
              if (boundDataPage || !/正文|段落|\bbody\b|\bparagraph\b/i.test(instruction) || paragraphs.length !== 1
                || replacement.length > 4000 || numbers(paragraphs[0].text) !== numbers(replacement)) return null;
              pageEdits.set(page.id, { id: page.id, paragraphs: [replacement] });
            }
          }
        }
      }
      return { id: randomUUID(), pages: [...pageEdits.values()],
        ...(refreshPlan ? { refresh: { id: refreshPlan.plan.id, version: refreshPlan.plan.version, contextFingerprint: refreshPlan.plan.contextFingerprint },
          gaps: refreshPlan.plan.gaps.map(gap => gap.reason) } : {}) };
    },
  };
  const outcome = await previewProposalRevision(input, port, ctx.signal, intention);
  if (outcome.status !== "ready") return outcome;
  if (quarterTransaction) return { ...outcome, scope, ...quarterTransaction };
  // Agent 06's document transaction accepts reviewed page edits. A refreshed
  // proposal has its own source review and can't be applied as a page edit.
  if (refreshPlan) return { ...outcome, status: "refresh-review" as const, scope, ...(theme ? { theme } : {}), refreshPlan,
    ...(regeneration ? { regeneration } : {}), ...(editionReview ? { editionReview } : {}) };
  const command = { action: "apply_modification" as const, plan: outcome.plan, scope, ...(theme ? { theme } : {}) };
  if (chartPreview) workspaceCommandSchema.parse(command);
  return { ...outcome, scope, ...(theme ? { theme } : {}), ...(chartPreview ? { chartPreview } : {}),
    ...(shorteningPreview ? { shorteningPreview } : {}), command };
}
