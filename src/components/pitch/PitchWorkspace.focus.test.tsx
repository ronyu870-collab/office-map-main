import * as React from "react";
import { applyObjectMoves, applyObjectOrder, applyObjectGroups, applyObjectTexts, objectId, type ObjectMove, type ObjectText, type ObjectGroup } from "@/src/lib/pitch/workspace/object-layout";
import { slideContentSchema } from "@/src/lib/pitch/contracts/content";
import { slideSceneSchema, type SlideScene } from "@/src/lib/pitch/contracts/scene";
import { BUSINESS_RECIPES } from "@/src/lib/pitch/business/recipes";
import { Manager } from "./workspace/Manager";
import type { Catalog, Call } from "./workspace/client";
import type { AuthSessionResult } from "@/src/services/Auth";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
const state = vi.hoisted(() => ({
  id: "11111111-1111-4111-8111-111111111111",
  role: "editor",
  other: false,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/src/components/SessionProvider", () => ({
  useAppSession: () => ({
    status: "authenticated",
    session: {
      user: { id: state.id },
      session: { user: { id: state.id }, access_token: "synthetic-token" },
      role: state.role,
    },
  }),
}));
vi.mock("@/src/services/supabaseClient", () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: {
          session: {
            user: { id: state.other ? "changed" : state.id },
            access_token: "synthetic-token",
          },
        },
      }),
    },
  },
}));
vi.mock("@/src/components/layout", () => ({
  WorkspaceShell: ({ children, header }: { children: React.ReactNode; header?: React.ReactElement<{
    onHomeNavigate?: (event: { preventDefault(): void }) => void;
  }> }) => (
    <><button type="button" onClick={header?.props.onHomeNavigate}>主页</button>{children}</>
  ),
}));
import { PitchWorkspace } from "./PitchWorkspace";
const projectId = "22222222-2222-4222-8222-222222222222",
  pageId = "33333333-3333-4333-8333-333333333333",
  assetId = "44444444-4444-4444-8444-444444444444",
  sourceId = "55555555-5555-4555-8555-555555555555";
const catalog = {
  scopes: [
    {
      organizationId: "test",
      region: "test",
      city: "test",
      businessLine: "test",
      canGenerate: true,
      canMaintain: false,
      canAdmin: false,
      canClientExport: false,
    },
  ],
  categories: [],
  themes: [{ id: "colliers-default-v1", current_version: 2 }],
};
const content = {
  protocol: "colliers-pitch/1",
  locale: "zh",
  title: "隔离页面",
  blocks: [{ kind: "paragraph", text: "原始正文", sourceIds: [sourceId] }],
  sources: [
    {
      id: sourceId,
      kind: "record",
      label: "隔离测试来源",
      recordId: "test",
      locator: "1",
      version: "1",
      dataAsOf: "2026-01-01",
    },
  ],
  dataAsOf: "2026-01-01",
  disclosure: "internal",
  isTestData: true,
};
const scene: SlideScene = {
  protocol: "colliers-pitch/1",
  rendererVersion: "pitch-scene/2",
  width: 13.333333,
  height: 7.5,
  layoutId: "two-columns",
  layoutVersion: 2,
  themeId: "colliers-default-v1",
  themeVersion: 2,
  elements: [
    {
      kind: "text",
      x: 1,
      y: 1,
      w: 10,
      h: 1,
      text: "隔离页面",
      role: "title",
      bold: true,
    },
  ],
};
const initial = () => ({
  project: {
    id: projectId,
    title: "隔离测试 Pitch",
    version: 1,
    theme_id: "colliers-default-v1",
    theme_version: 2,
    organization_id: "test",
    region: "test",
    city: "test",
    business_line: "test",
  },
  workspace: {
    context: {
      language: "zh",
      buildingIds: [] as string[],
      client: "",
      business: "",
      period: "",
      notes: "",
    },
    page_settings: {},
    active_slide: pageId,
  },
  slides: [
    {
      id: pageId,
      asset_id: assetId,
      asset_version: 1,
      template_id: "studio-content",
      template_version: 1,
      content,
      scene,
    },
  ],
  history: [],
  tasks: [],
  exports: [],
});
let detail: ReturnType<typeof initial>,
  writes: Record<string, unknown>[],
  revisions: Map<number, ReturnType<typeof initial>>,
  failTaskPoll = false,
  beforeTaskPoll: ((signal?: AbortSignal | null) => Promise<void>) | undefined,
  unrenderableLayoutPage: number | undefined,
  failCompletedRead = false,
  completedTask = false,
  rejectSave = false,
  beforeSave: (() => Promise<void>) | undefined,
  loseSaveReceipt = false,
  expandedCatalog = false,
  workspaceBuildingLookup = false,
  templateCapabilities: string[] = [],
  promotionPlanBuilding: string | undefined,
  sitePlanBuildingIds: string[] | undefined,
  readyProposal = false,
  dropProposalCreateResponse = false,
  clientWildcard = false,
  clientWildcardOnly = false,
  defaultAdminScope = false,
  proposalRetry = false,
  revokedPage = false,
  bindingResponse: (() => unknown) | undefined,
  proposalSource: { id: string; detail: unknown } | undefined;
const proposalId = "66666666-6666-4666-8666-666666666666";
const defaultBuilding = { id: assetId, name: "工作台核对楼宇" };
let workspaceBuildings: (typeof defaultBuilding)[];
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
function fixtureLayout(scene: SlideScene, layoutId?: string, variant?: string) {
  return slideSceneSchema.parse({ ...scene, layoutId: layoutId ?? scene.layoutId,
    ...(variant ? { variant } : {}), elements: layoutId ? scene.elements.map(element => ({ ...element, x: 2 })) : scene.elements });
}
beforeEach(() => {
  window.history.replaceState(null, "", "/intelligence/pitch");
  sessionStorage.clear();
  state.role = "editor";
  state.other = false;
  rejectSave = false;
  beforeSave = undefined;
  loseSaveReceipt = false;
  expandedCatalog = false;
  workspaceBuildingLookup = false;
  workspaceBuildings = [defaultBuilding];
  templateCapabilities = [];
  promotionPlanBuilding = undefined;
  sitePlanBuildingIds = undefined;
  failTaskPoll = false;
  beforeTaskPoll = undefined;
  unrenderableLayoutPage = undefined;
  failCompletedRead = false;
  completedTask = false;
  readyProposal = false;
  dropProposalCreateResponse = false;
  clientWildcard = false;
  clientWildcardOnly = false;
  defaultAdminScope = false;
  proposalRetry = false;
  revokedPage = false;
  bindingResponse = undefined;
  proposalSource = undefined;
  detail = clone(initial());
  writes = [];
  revisions = new Map();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = new URL(url, "http://localhost"),
        c =
          init?.method === "POST"
            ? JSON.parse(String(init.body))
            : Object.fromEntries(u.searchParams),
        path = u.pathname.split("/").pop();
      let body: unknown = {};
      let status = 200;
      if (init?.method === "POST") writes.push(c);
      if (c.action === "catalog")
        body = path === "business" ? {
          recipes: expandedCatalog ? BUSINESS_RECIPES.map(r => ({...r, revision: 1, categoryId: sourceId, enabled: true})) : [],
          dynamic: ["competition-map", "stacking-plan", "lease-representatives", "lease-industry-distribution", "building-profile", "project-comparison"]
            .map(id => ({ id, name: id, status: "available", reason: "" })),
        } : defaultAdminScope ? { ...catalog, scopes: [{
          organizationId: "colliers-china", region: null, city: null, businessLine: null,
          canGenerate: true, canClientExport: true, canMaintain: true, canAdmin: true, canExternalAi: true,
        }] } : clientWildcard ? { ...catalog, scopes: [
          ...(clientWildcardOnly ? [] : catalog.scopes),
          { ...catalog.scopes[0], city: null, businessLine: null, canClientExport: true },
        ] } : catalog;
      else if (c.action === "capabilities")
        body = { allowedDynamic: templateCapabilities, buildingSearch: workspaceBuildingLookup };
      else if (c.action === "buildings")
        body = { items: workspaceBuildings.filter(building => building.name.includes(c.q ?? "")), next: null };
      else if (path === "library" && c.action === "search")
        body = { items: [{ id: sourceId, version: 2, alt: "替代外观图" }] };
      else if (c.action === "shares") body = [];
      else if (c.action === "preferences") body = { favorites: [], recent: [] };
      else if (c.action === "client_plan") body = { projectVersion: 1, materials: [], excluded: { not_approved: 2 }, next: null };
      else if (path === "ai" && c.action === "prepare") body = { status: "edit", operation: "export", message: "可以导出" };
      else if (c.action === "document_bindings") {
        if (bindingResponse) body = bindingResponse();
        else { status = 400; body = { error: "不支持此命令" }; }
      }
      else if (c.action === "list")
        body = {
          items: [
            {
              ...detail.project,
              page_count: detail.slides.length,
              updated_at: "2026-11-26T01:00:00Z",
              deleted_at: null,
              recovery_required: revokedPage,
            },
          ],
          next: null,
        };
      else if (c.action === "get") {
        if (init?.method !== "POST") return { ok: false, status: 405, json: async () => ({ error: "仅支持 POST" }) };
        if (failCompletedRead && writes.some((c) => c.action === "status"))
          throw new Error("新页面暂时读取失败");
        if (revokedPage) { status = 403; body = { error: "当前无权读取项目" }; }
        else body = proposalSource && c.projectId === proposalSource.id ? proposalSource.detail
          : c.projectId === proposalId ? { ...detail, project: { ...detail.project, id: proposalId, title: "CBD 选址方案" } }
            : detail;
      } else if (c.action === "recovery") {
        body = { projectId, title: detail.project.title, version: 1, status: "repair", replacementAllowed: true,
          pages: [{ id: sourceId, position: 1, available: false }, { id: pageId, position: 2, available: true }] };
      } else if (c.action === "recovery_preview") {
        body = { svg: "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>" };
      } else if (c.action === "recovery_repair") {
        revokedPage = false;
        body = { projectId, title: detail.project.title, version: 2, status: "resolved", replacementAllowed: true, pages: [] };
      } else if (c.action === "create") {
        const created = {...detail, project: {...detail.project, id: c.projectId, title: c.title, theme_id: c.themeId, theme_version: c.themeVersion, organization_id: c.scope.organizationId, region: c.scope.region, city: c.scope.city, business_line: c.scope.businessLine}, workspace: {...detail.workspace, context: c.context, active_slide: null}, slides: [], tasks: []};
        body = created;
        if (readyProposal) {
          proposalSource = { id: c.projectId, detail: created };
          if (dropProposalCreateResponse) throw new Error("建项响应中断");
        }
      } else if (c.action === "proposal_plan") {
        body = sitePlanBuildingIds ? {
          status: "ready", selection: "explicit",
          plan: { id: sourceId, version: 1, title: "办公选址方案", contextFingerprint: "a".repeat(64),
            theme: { id: "colliers-default-v1", version: 3 }, slides: [{ id: pageId, title: "候选项目正式参数" }], gaps: [] },
          brief: { city: "test", scenario: "site-selection", submarkets: [], period: c.input.period ?? "2026-Q3",
            language: "zh", buildingIds: sitePlanBuildingIds },
        } : promotionPlanBuilding ? {
          status: "ready", selection: "explicit",
          plan: { id: sourceId, version: 1, title: "已选楼宇推介", contextFingerprint: "a".repeat(64),
            theme: { id: "colliers-default-v1", version: 3 }, slides: [{ id: pageId, title: "写字楼项目介绍" }], gaps: [] },
          brief: { city: "test", scenario: "building-promotion", submarkets: [], period: c.input.period ?? "2026-Q3",
            language: "zh", buildingIds: [promotionPlanBuilding] },
        } : readyProposal ? {
          status: "ready", selection: "scoped-sample",
          plan: { id: sourceId, version: 1, title: "CBD 选址方案", contextFingerprint: "a".repeat(64),
            theme: { id: "colliers-default-v1", version: 3 },
            slides: [{ id: pageId, title: "楼宇参数对比" }], gaps: [] },
          brief: { city: "北京", submarkets: ["CBD"], period: "2026-Q3", language: "zh", buildingIds: [assetId] },
        } : { status: "clarification", message: "请确认选址范围。" };
      } else if (c.action === "proposal_generate") {
        body = { state: "completed", taskId: c.confirmation.taskId, projectId: proposalId };
      } else if (c.action === "review_handoff") {
        const lease = c.handoff.source.kind === "lease-search" ? c.handoff.source : undefined;
        body = lease ? {
          status: "ready", fingerprint: "f".repeat(64), period: "", submarkets: [], buildingIds: [assetId],
          binding: { dataAsOf: lease.to }, parameters: { from: lease.from, to: lease.to, direction: lease.direction,
            leaseSource: lease.dataset, templateId: "lease-industry-distribution", chart: "bar", measure: "area" },
          pages: [{ title: "已选楼宇成交面积", sources: [{ label: "获权历史成交" }] }],
        } : {
          status: "ready", fingerprint: "f".repeat(64), period: "2026-Q3", submarkets: [], buildingIds: [assetId],
          binding: { dataAsOf: "2026-09-30" },
          pages: [{ title: "楼宇正式季度参数", sources: [{ label: "获权季度库" }],
            blocks: [{ kind: "table", columns: ["楼宇", "净有效租金"], rows: [["工作台核对楼宇", 95]],
              sourceIds: [sourceId] }] }],
        };
      } else if (c.action === "add_to_pitch") {
        body = { state: "queued" };
      } else if (c.action === "retry" && proposalRetry) {
        body = { id: c.taskId, state: "queued", attempts: 1, workflow: "proposal" };
      } else if (c.action === "status") {
        if (beforeTaskPoll) await beforeTaskPoll(init?.signal);
        if (failTaskPoll) throw new Error("生成进度网络中断");
        body = proposalRetry ? { id: c.taskId, state: "completed", attempts: 2, workflow: "proposal", source_project_id: proposalId } : {
          id: c.taskId,
          state: completedTask ? "completed" : "failed",
          attempts: 1,
          error_code: "PITCH_WORKER_TIMEOUT",
        };
      } else if (c.action === "preview") {
        const page = detail.slides[Number(c.page ?? 0)] ?? detail.slides[0];
        if (c.layoutId && Number(c.page) === unrenderableLayoutPage) {
          status = 422;
          body = { error: "页面容量不合适" };
        } else body = {
          svg: c.editorSlideId
            ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720"><rect width="1280" height="720"/>${page.scene.elements.map((element, index) => `<g data-pitch-object="${objectId(element, index)}"/>`).join("")}</svg>`
            : '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><text>实际测试场景</text></svg>',
          scene: fixtureLayout(page.scene, c.layoutId, c.variant),
          pageCount: 1,
        };
      } else if (c.action === "restore_page") {
        const old = revisions.get(c.revision)?.slides.find(slide => slide.id === c.slideId);
        if (!old || c.expectedVersion !== detail.project.version) {
          status = 409;
          body = { error: "版本已变化" };
        } else {
          revisions.set(detail.project.version, clone(detail));
          detail = { ...detail, project: { ...detail.project, version: detail.project.version + 1 },
            slides: detail.slides.map(slide => slide.id === c.slideId ? clone(old) : slide) };
          body = detail;
        }
      }
      else if (c.action === "save") {
        await beforeSave?.();
        if (revokedPage) {
          status = 403;
          body = { error: "原稿已失去素材授权" };
        } else if (rejectSave || c.expectedVersion !== detail.project.version || c.pages.some((page: { id: string; duplicateOf?: string }) =>
          page.duplicateOf && detail.slides.some(slide => slide.id === page.id))) {
          status = 409;
          body = { error: "其他窗口已更新，编辑保留。" };
        } else {
          revisions.set(detail.project.version, clone(detail));
          detail = {
            ...detail,
            project: {
              ...detail.project,
              title: c.title,
              version: detail.project.version + 1,
            },
            workspace: {
              ...detail.workspace,
              context: c.context,
              active_slide: c.activeSlide,
            },
            slides: c.pages.map(
              (p: {
                id: string;
                duplicateOf?: string;
                title?: string;
                paragraphs?: string[];
                layoutId?: string;
                variant?: string;
                objectMoves?: ObjectMove[];
                objectTexts?: ObjectText[];
                objectOrder?: string[];
                objectGroups?: ObjectGroup[];
              }) => {
                const original = detail.slides.find(
                  (s) => s.id === (p.duplicateOf ?? p.id),
                )!;
                const patchedText = p.objectTexts && applyObjectTexts(slideSceneSchema.parse(original.scene), slideContentSchema.parse(original.content), p.objectTexts);
                const patchedScene = patchedText ? patchedText.scene : fixtureLayout(original.scene, p.layoutId, p.variant);
                const positioned = p.objectMoves ? applyObjectMoves(patchedScene, p.objectMoves) : patchedScene;
                const ordered = p.objectOrder ? applyObjectOrder(positioned, p.objectOrder) : positioned;
                return {
                  ...original,
                  id: p.id,
                  scene: p.objectGroups ? applyObjectGroups(ordered, p.objectGroups) : ordered,
                  content: {
                    ...original.content,
                    title: p.title ?? (patchedText ? patchedText.content.title : original.content.title),
                    blocks: p.paragraphs
                      ? original.content.blocks.map((b, i) => ({
                          ...b,
                          text: p.paragraphs![i],
                        }))
                      : original.content.blocks,
                  },
                };
              },
            ),
          };
          if (loseSaveReceipt) throw new TypeError("connection interrupted");
          body = detail;
        }
      } else body = { items: [], next: null };
      return { ok: status < 400, status, json: async () => clone(body) };
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
async function menuAction(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole("button", { name: "更多项目操作" }));
  await user.click(within(screen.getByRole("group", { name: "项目操作" })).getByRole("button", { name }));
}

async function enter() {
  const user = userEvent.setup();
  const direct = new URLSearchParams(location.search).has("project");
  render(<PitchWorkspace />);
  if (!direct) {
    await user.click(await screen.findByRole("button", { name: "我的 Pitch" }));
    await user.click(await screen.findByRole("button", { name: /隔离测试 Pitch/ }));
  }
  await screen.findByLabelText("页面标题");
  return user;
}
describe("Pitch project opening races", () => {
  async function listWithPendingProjects(recentOnly = false) {
    const projectA = { ...detail.project, title: "项目 A" };
    const projectB = { ...detail.project, id: proposalId, title: "项目 B" };
    const requestA = Promise.withResolvers<Response>();
    const requestB = Promise.withResolvers<Response>();
    const reads = new Map<string, RequestInit>();
    const fallback = fetch;
    vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
      const action = init?.body ? JSON.parse(String(init.body)).action : new URL(url, window.location.origin).searchParams.get("action");
      if (action === "list") return Promise.resolve(Response.json({
        items: [projectA, projectB].map(project => ({ ...project, page_count: 1, updated_at: "2026-11-26T01:00:00Z", deleted_at: null })),
        next: null,
      }));
      if (action === "get" && init) {
        const { projectId: id } = JSON.parse(String(init.body));
        reads.set(id, init);
        return id === projectA.id ? requestA.promise : requestB.promise;
      }
      return fallback(url, init);
    }));
    render(<PitchWorkspace />);
    if (!recentOnly) fireEvent.click(screen.getByRole("button", { name: "我的 Pitch" }));
    const first = await screen.findByRole("button", { name: /项目 A/ });
    return { first, projectA, projectB, requestA, requestB, reads };
  }

  it.each(["resolve", "reject"] as const)("keeps B and its unsaved name when A settles late (%s)", async result => {
    const { first, projectA, projectB, requestA, requestB, reads } = await listWithPendingProjects();
    await act(async () => fireEvent.click(first));
    expect(reads.has(projectA.id)).toBe(true);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /项目 B/ })));
    expect(reads.has(projectB.id)).toBe(true);
    await act(async () => requestB.resolve(Response.json({ ...detail, project: projectB })));
    const name = screen.getByRole("textbox", { name: "项目名称" });
    expect(name).toHaveValue("项目 B");
    expect(new URLSearchParams(location.search).get("project")).toBe(projectB.id);
    fireEvent.change(name, { target: { value: "项目 B 未保存修改" } });

    // The deferred transport deliberately allows A to settle even after abort.
    await act(async () => {
      if (result === "resolve") requestA.resolve(Response.json({ ...detail, project: projectA }));
      else requestA.reject(new Error("项目 A 读取失败"));
    });

    expect(screen.getByRole("textbox", { name: "项目名称" })).toHaveValue("项目 B 未保存修改");
    expect(screen.getByText("待保存")).toBeInTheDocument();
    expect(writes.some(write => write.action === "save")).toBe(false);
    expect(screen.queryByText("项目 A 读取失败")).not.toBeInTheDocument();
    expect(reads.get(projectA.id)?.signal?.aborted).toBe(true);
    expect(new URLSearchParams(location.search).get("project")).toBe(projectB.id);
  });

  it("keeps a superseded error silent while the next project is still loading", async () => {
    const { first, projectB, requestA, requestB } = await listWithPendingProjects();
    await act(async () => fireEvent.click(first));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /项目 B/ })));
    await act(async () => requestA.reject(new Error("项目 A 读取失败")));

    expect(screen.queryByText("项目 A 读取失败")).not.toBeInTheDocument();

    await act(async () => requestB.resolve(Response.json({ ...detail, project: projectB })));
    expect(screen.getByRole("textbox", { name: "项目名称" })).toHaveValue("项目 B");
  });

  it("stays on the full list when an abandoned recent project resolves", async () => {
    const { first, projectA, requestA, reads } = await listWithPendingProjects(true);
    await act(async () => fireEvent.click(first));
    fireEvent.click(screen.getByRole("button", { name: "查看全部" }));
    await act(async () => requestA.resolve(Response.json({ ...detail, project: projectA })));

    expect(screen.getByRole("searchbox", { name: "搜索 Pitch" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "项目名称" })).not.toBeInTheDocument();
    expect(reads.get(projectA.id)?.signal?.aborted).toBe(true);
  });
});

describe("Pitch workspace continuous editing", () => {
  it("protects a formally bound paragraph in the inspector and canvas while submitting only the new manual text", async () => {
    const page = detail.slides[0];
    const manualId = "99999999-9999-4999-8999-999999999999";
    const official = "正式净有效租金为 145 元／平方米／月";
    const manual = "联络说明";
    page.content.blocks = [
      { kind: "paragraph", text: official, sourceIds: [sourceId] },
      { kind: "paragraph", text: manual, sourceIds: [manualId] },
    ];
    page.content.sources.push({ ...page.content.sources[0], id: manualId, recordId: "workspace:" + projectId, label: "人工说明" });
    page.scene.elements.push(
      { kind: "text", x: 1, y: 2, w: 9, h: 1, text: official, role: "body", bold: false },
      { kind: "text", x: 1, y: 4, w: 9, h: 1, text: manual, role: "body", bold: false },
    );
    bindingResponse = () => ({ projectVersion: detail.project.version, pages: [{ id: pageId, materials: { incompatible: true }, objects: [
      { index: 0, kind: "paragraph", sourceIds: [sourceId], valueOrigin: "business", receipts: [{
        sourceId, receiptId: "formal-rent", resultId: assetId,
        binding: { dataAsOf: "2026-01-01" }, query: { fields: ["netEffectiveRent"] },
      }] },
      { index: 1, kind: "paragraph", sourceIds: [manualId], valueOrigin: "manual" },
    ] }] });
    const user = await enter();
    const formal = await screen.findByRole("region", { name: "正式正文" });
    expect(within(formal).queryByRole("textbox")).not.toBeInTheDocument();
    const summary = within(formal).getByText("查看正式正文（1 段）");
    expect(summary.closest("details")).not.toHaveAttribute("open");
    await user.click(summary);
    expect(summary.closest("details")).toHaveAttribute("open");
    expect(screen.getByLabelText("正文 2")).not.toHaveAttribute("readonly");
    await user.click(screen.getByRole("button", { name: "查看数据与来源" }));
    expect(await screen.findByText("正式查询依据")).toBeInTheDocument();
    expect(screen.getByText("数据与来源", { selector: "summary" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "属性" }));
    await user.click(screen.getByRole("button", { name: "调整画布对象" }));
    await user.click(await screen.findByRole("button", { name: `对象 2：${official}` }));
    expect(screen.queryByRole("button", { name: "编辑所选文字" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: `对象 3：${manual}` }));
    expect(screen.getByRole("button", { name: "编辑所选文字" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "返回预览" }));
    const bindingReads = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes("document_bindings"));
    expect(bindingReads()).toHaveLength(1);
    const notes = screen.getByLabelText("正文 2");
    await user.clear(notes);
    await user.type(notes, "已核对联络安排");
    await menuAction(user, "保存");
    await waitFor(() => expect(writes.find(entry => entry.action === "save")).toMatchObject({
      pages: [{ id: pageId, paragraphs: [official, "已核对联络安排"] }],
    }));
    await waitFor(() => expect(bindingReads()).toHaveLength(2));
  });
  it("opens the exact bound visual receipt from the canvas and omits unmatched versions", async () => {
    const page = detail.slides[0];
    const imageId = "66666666-6666-4666-8666-666666666666";
    const documentId = "77777777-7777-4777-8777-777777777777";
    const documentSourceId = "88888888-8888-4888-8888-888888888888";
    const otherImageId = "99999999-9999-4999-8999-999999999999";
    const digest = "a".repeat(64), version = "b".repeat(64), documentDigest = "c".repeat(64);
    const date = "2026-06-15";
    page.content = { ...page.content, blocks: [
      { kind: "image", mediaAssetId: imageId, mediaVersion: 2, alt: "已选楼宇外观", sourceIds: [sourceId] },
      { kind: "image", mediaAssetId: otherImageId, mediaVersion: 1, alt: "其他成稿图片", sourceIds: [documentSourceId] },
    ], sources: [
      { ...page.content.sources[0], label: "图库已核对来源", locator: "外立面", version, sha256: digest, dataAsOf: date },
      { id: documentSourceId, kind: "document", documentId, label: "获权历史案例", locator: "第 8 页", version: "4",
        sha256: documentDigest, dataAsOf: "2026-01-01" },
    ] } as unknown as typeof page.content;
    page.scene.elements.push(
      { kind: "image", x: 1, y: 2, w: 4, h: 3, mediaAssetId: imageId, mediaVersion: 2, fit: "contain", alt: "已选楼宇外观" },
      { kind: "image", x: 7, y: 2, w: 4, h: 3, mediaAssetId: otherImageId, mediaVersion: 1, fit: "contain", alt: "其他成稿图片" },
    );
    bindingResponse = () => ({ projectVersion: detail.project.version, pages: [{ id: pageId, objects: [
      { index: 0, kind: "image", valueOrigin: "asset", sourceIds: [sourceId], mediaRefs: [{ id: imageId, version: 2 }] },
      { index: 1, kind: "image", valueOrigin: "asset", sourceIds: [documentSourceId], mediaRefs: [{ id: otherImageId, version: 1 }] },
    ], materials: { asset: { id: assetId, version: 1 },
      documents: [{ sourceId: documentSourceId, documentId, pageId: null, version: 4, sha256: documentDigest, dataAsOf: null }],
      media: [{ id: otherImageId, version: 2, documentId, pageId, documentVersion: 4, sha256: digest, dataAsOf: null }],
      visuals: [{ id: imageId, version: 2, sourceId, kind: "photo", sha256: digest, versionHash: version, sourceDate: date,
        dataAsOf: null, buildingIds: [assetId] }],
    } }] });
    const user = await enter();
    await user.click(screen.getByRole("button", { name: "调整画布对象" }));
    await user.click(await screen.findByRole("button", { name: "对象 3：其他成稿图片" }));
    expect(screen.queryByRole("button", { name: "查看素材来源" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "对象 2：已选楼宇外观" }));
    await user.click(await screen.findByRole("button", { name: "查看素材来源" }));
    expect(screen.getByText("素材来源", { selector: "summary" })).toHaveFocus();
    expect(screen.getByText(`图库登记日 ${date}`)).toBeVisible();
    expect(screen.queryByText("获权历史案例")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "查看本页全部来源" }));
    expect(screen.getByText("第 8 页 · 原件版本 4")).toBeVisible();
    expect(screen.getByText("业务日期待确认")).toBeVisible();
    expect(screen.queryByText("素材图片版本 2 · 原件版本 4")).not.toBeInTheDocument();
  });
  it("keeps paragraph editing locked until bindings for the current revision arrive", async () => {
    let fresh = false;
    bindingResponse = () => ({ projectVersion: fresh ? detail.project.version : detail.project.version + 1,
      pages: [{ id: pageId, objects: [{ index: 0, kind: "paragraph", sourceIds: [sourceId], valueOrigin: "asset" }] }] });
    const user = await enter();
    expect(await screen.findByText("项目版本已变化，请重新打开项目检查数据绑定。")).toBeInTheDocument();
    expect(screen.queryByLabelText("正文 1")).not.toBeInTheDocument();
    expect(screen.getByLabelText("页面标题")).not.toHaveAttribute("readonly");
    fresh = true;
    await user.click(screen.getByRole("button", { name: "重试读取绑定" }));
    await waitFor(() => expect(screen.getByLabelText("正文 1")).not.toHaveAttribute("readonly"));
    expect(writes.some(entry => entry.action === "save")).toBe(false);
  });
  it("plans a workbench brief before writes and opens the project assistant when settings are needed", async () => {
    const user = userEvent.setup();
    render(<PitchWorkspace />);
    const brief = await screen.findByLabelText("你想制作什么？");
    await user.type(brief, "为科技企业制作选址提案");
    await user.click(screen.getByRole("button", { name: "进入提案助手" }));
    await screen.findByText("请确认选址范围。");
    expect(writes.find(entry => entry.action === "proposal_plan")?.input).not.toHaveProperty("projectId");
    expect(writes.some((entry) => entry.action === "create" || entry.action === "prepare")).toBe(false);
    await user.click(screen.getByRole("button", { name: "打开项目设置" }));
    const projectTitle = screen.getByLabelText("Pitch 名称");
    expect(projectTitle).toHaveValue("为科技企业制作选址提案");
    await user.clear(projectTitle);
    await user.type(projectTitle, "选址项目");
    await user.click(screen.getByRole("button", { name: /^创建$/ }));
    const question = await screen.findByLabelText("需要制作什么页面？", {}, { timeout: 10000 });
    expect(question).toHaveValue("为科技企业制作选址提案");
    await screen.findByText("请确认选址范围。");
    expect(writes.filter((entry) => entry.action === "create")).toHaveLength(1);
    expect(writes.filter((entry) => entry.action === "proposal_plan")).toHaveLength(2);
    expect(writes.some((entry) => entry.action === "proposal_generate")).toBe(false);
  }, 60000);
  it("routes each flagship entry through a business plan review without creating a project", async () => {
    const user = userEvent.setup();
    render(<PitchWorkspace />);
    const scenarios = [
      ["招商代理", "为霄云路33号制作招商代理提案。"],
      ["办公选址对比", "制作CBD五个甲级写字楼的选址对比。"],
      ["季度市场报告", "用最新正式季度制作北京写字楼市场报告。"],
      ["单楼项目推介", "为五矿广场制作项目推介。"],
    ];
    for (const [label, question] of scenarios) {
      await user.click(await screen.findByRole("button", { name: label }));
      await screen.findByText("请确认选址范围。");
      expect(writes.at(-1)).toMatchObject({ action: "proposal_plan", input: { question, audience: "internal" } });
      await user.click(screen.getByRole("button", { name: "关闭" }));
    }
    expect(writes.map(entry => entry.action)).toEqual(scenarios.map(() => "proposal_plan"));
  });
  it("creates the reviewed home proposal only after confirmation and recovers the same project after a lost create response", async () => {
    readyProposal = true;
    dropProposalCreateResponse = true;
    const user = userEvent.setup();
    render(<PitchWorkspace />);
    expect(await screen.findByRole("heading", { name: "按业务场景创建", level: 3 })).toBeVisible();
    await user.click(await screen.findByRole("button", { name: "办公选址对比" }));
    await screen.findByText("楼宇参数对比");
    expect(writes.filter(entry => entry.action === "create" || entry.action === "proposal_generate")).toHaveLength(0);
    const plan = writes.find(entry => entry.action === "proposal_plan")!;
    expect(plan.input).toEqual(expect.objectContaining({
      question: "制作CBD五个甲级写字楼的选址对比。", audience: "internal",
    }));
    await user.click(screen.getByRole("button", { name: "确认并生成 Pitch" }));
    await screen.findByLabelText("页面标题");
    const creates = writes.filter(entry => entry.action === "create");
    expect(creates).toHaveLength(1);
    expect(creates[0]).toMatchObject({ themeId: "colliers-default-v1", themeVersion: 3 });
    expect(creates[0].context).toMatchObject({ buildingIds: [assetId], period: "2026-Q3" });
    expect(writes.find(entry => entry.action === "proposal_generate")?.confirmation).toEqual(expect.objectContaining({
      projectId: creates[0].projectId, expectedVersion: 1, contextFingerprint: "a".repeat(64),
      request: { ...(plan.input as object), projectId: creates[0].projectId },
    }));
    expect(writes.find(entry => entry.action === "get" && entry.projectId === proposalId)).toBeDefined();
  }, 60000);
  it("reviews selected buildings in the data inspector and appends exactly the reviewed scope to the current project", async () => {
    workspaceBuildingLookup = true;
    detail.workspace.context.period = "2026-Q3";
    const user = await enter();
    await user.click(screen.getByRole("button", { name: "数据" }));
    await user.click(screen.getByText("查找楼宇数据", { selector: "summary" }));
    await user.type(await screen.findByLabelText("搜索楼宇"), "工作台核对");
    await user.click(await screen.findByRole("button", { name: "工作台核对楼宇" }));
    expect(within(screen.getByRole("banner")).getByRole("status")).toHaveTextContent("已保存");
    await user.click(screen.getByRole("button", { name: "核对季度数据" }));
    await screen.findByText("追加到 隔离测试 Pitch");
    expect(screen.queryByLabelText("目标项目")).not.toBeInTheDocument();
    expect(await screen.findByRole("cell", { name: "95" })).toBeInTheDocument();
    expect(screen.getByText("获权季度库")).toBeInTheDocument();
    expect(writes.some(entry => entry.action === "add_to_pitch")).toBe(false);
    const review = writes.find(entry => entry.action === "review_handoff");
    expect(review).toEqual({ action: "review_handoff", handoff: {
      projectId, source: { kind: "buildings", buildingIds: [assetId] }, period: "2026-Q3", language: "zh",
    } });
    await user.click(screen.getByRole("button", { name: "确认并追加" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "加入 Pitch" })).not.toBeInTheDocument());
    expect(writes.filter(entry => entry.action === "add_to_pitch")).toEqual([{
      action: "add_to_pitch", handoff: review?.handoff, target: { mode: "append", expectedVersion: 1 },
      fingerprint: "f".repeat(64), taskId: expect.any(String),
    }]);
    expect(writes.some(entry => entry.action === "save")).toBe(false);
    expect(detail.workspace.context.buildingIds).toEqual([]);
    await user.click(screen.getByRole("button", { name: "数据" }));
    await user.click(screen.getByText("查找楼宇数据", { selector: "summary" }));
    await user.click(screen.getByText("项目设置", { selector: "summary" }));
    const settings = await screen.findByRole("group", { name: "关联项目" });
    await user.type(within(settings).getByLabelText("搜索楼宇"), "工作台核对");
    await user.click(await within(settings).findByRole("button", { name: "工作台核对楼宇" }));
    await menuAction(user, "保存");
    await waitFor(() => expect(detail.workspace.context.buildingIds).toEqual([assetId]));
  });
  it("opens a photo-backed promotion with the exact picked building and confirms a separate project", async () => {
    workspaceBuildingLookup = true;
    templateCapabilities = ["building-profile"];
    promotionPlanBuilding = pageId;
    const user = await enter();
    await user.click(screen.getByRole("button", { name: "数据" }));
    await user.click(screen.getByText("查找楼宇数据", { selector: "summary" }));
    await user.type(await screen.findByLabelText("搜索楼宇"), "工作台核对");
    await user.click(await screen.findByRole("button", { name: "工作台核对楼宇" }));
    await user.click(screen.getByText("楼宇资料页", { selector: "summary" }));
    await user.click(screen.getByRole("button", { name: "新建楼宇推介" }));
    const dialog = await screen.findByRole("dialog", { name: "新建楼宇推介" });
    expect(await within(dialog).findByText("推介方案与所选楼宇或季度不一致，请重新核对。")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "确认并生成 Pitch" })).not.toBeInTheDocument();
    expect(writes.find(entry => entry.action === "proposal_plan")).toEqual({ action: "proposal_plan", input: {
      question: "为所选楼宇制作项目推介", city: "test", audience: "internal", buildingIds: [assetId], language: "zh",
    } });
    promotionPlanBuilding = assetId;
    await user.click(within(dialog).getByText("调整正式季度", { selector: "summary" }));
    await user.type(within(dialog).getByLabelText("正式季度"), "2026-Q2");
    await user.click(within(dialog).getByRole("button", { name: "按此季度核对" }));
    await within(dialog).findByText("写字楼项目介绍");
    const input = writes.filter(entry => entry.action === "proposal_plan").at(-1)?.input;
    expect(input).toMatchObject({ period: "2026-Q2", buildingIds: [assetId] });
    expect(writes.some(entry => entry.action === "create")).toBe(false);
    await user.click(within(dialog).getByRole("button", { name: "确认并生成 Pitch" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "新建楼宇推介" })).not.toBeInTheDocument());
    const created = writes.find(entry => entry.action === "create")!;
    expect(created.projectId).not.toBe(projectId);
    expect(created).toMatchObject({ scope: { organizationId: "test", region: "test", city: "test", businessLine: "test" },
      context: { buildingIds: [assetId], period: "2026-Q2" } });
    expect(writes.find(entry => entry.action === "proposal_generate")?.confirmation).toMatchObject({
      projectId: created.projectId, request: { ...(input as object), projectId: created.projectId },
    });
    expect(writes.some(entry => entry.action === "save")).toBe(false);
  });
  it("forwards a building-detail handoff to a new pitch with the original quarter and exact workspace scope", async () => {
    templateCapabilities = ["building-profile"];
    promotionPlanBuilding = assetId;
    const user = userEvent.setup();
    const original = window.location.href;
    const source = { source: { kind: "buildings", buildingIds: [assetId] }, period: "2026-Q2" };
    window.history.replaceState(null, "", "#add-to-pitch=" + encodeURIComponent(JSON.stringify(source)));
    try {
      render(<PitchWorkspace />);
      const handoff = await screen.findByRole("dialog", { name: "加入 Pitch" });
      await user.click(within(handoff).getByRole("button", { name: "新建楼宇推介" }));
      const promotion = await screen.findByRole("dialog", { name: "新建楼宇推介" });
      await within(promotion).findByText("写字楼项目介绍");
      expect(writes.find(entry => entry.action === "proposal_plan")?.input).toMatchObject({
        buildingIds: [assetId], period: "2026-Q2",
      });
      expect(writes.some(entry => entry.action === "create" || entry.action === "add_to_pitch")).toBe(false);
      await user.click(within(promotion).getByRole("button", { name: "确认并生成 Pitch" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "新建楼宇推介" })).not.toBeInTheDocument());
      const created = writes.find(entry => entry.action === "create")!;
      expect(created.scope).toEqual({ organizationId: "test", region: "test", city: "test", businessLine: "test" });
      expect(created.context).toMatchObject({ buildingIds: [assetId], period: "2026-Q2" });
    } finally {
      window.history.replaceState(null, "", original);
    }
  });
  it("takes the exact ordered map selection into a complete site proposal and keeps the source after closing the preview", async () => {
    templateCapabilities = ["project-comparison"];
    const selected = [assetId, pageId];
    sitePlanBuildingIds = [assetId, sourceId];
    const user = userEvent.setup();
    const original = window.location.href;
    const source = { source: { kind: "buildings", buildingIds: selected }, period: "2026-Q2" };
    window.history.replaceState(null, "", "#add-to-pitch=" + encodeURIComponent(JSON.stringify(source)));
    try {
      render(<PitchWorkspace />);
      const handoff = await screen.findByRole("dialog", { name: "加入 Pitch" });
      expect(within(handoff).getByText("已选 2 栋楼宇")).toBeInTheDocument();
      await user.click(within(handoff).getByRole("button", { name: "新建办公选址方案" }));
      const firstPreview = await screen.findByRole("dialog", { name: "新建办公选址方案" });
      await within(firstPreview).findByText("选址方案与所选楼宇或季度不一致，请重新核对。");
      expect(within(firstPreview).queryByRole("button", { name: "确认并生成 Pitch" })).not.toBeInTheDocument();
      await user.keyboard("{Escape}");
      const restored = await screen.findByRole("dialog", { name: "加入 Pitch" });
      expect(within(restored).getByLabelText("正式季度")).toHaveValue("2026-Q2");
      expect(within(restored).getByText("已选 2 栋楼宇")).toBeInTheDocument();

      sitePlanBuildingIds = selected;
      await user.click(within(restored).getByRole("button", { name: "新建办公选址方案" }));
      const preview = await screen.findByRole("dialog", { name: "新建办公选址方案" });
      await within(preview).findByText("候选项目正式参数");
      const input = writes.filter(entry => entry.action === "proposal_plan").at(-1)?.input;
      expect(input).toEqual({ question: "为所选楼宇制作办公选址方案", city: "test", audience: "internal",
        language: "zh", buildingIds: selected, period: "2026-Q2" });
      expect(writes.some(entry => entry.action === "create" || entry.action === "add_to_pitch")).toBe(false);
      await user.click(within(preview).getByRole("button", { name: "确认并生成 Pitch" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "新建办公选址方案" })).not.toBeInTheDocument());
      expect(screen.queryByRole("dialog", { name: "加入 Pitch" })).not.toBeInTheDocument();
      const created = writes.find(entry => entry.action === "create")!;
      expect(created.context).toMatchObject({ buildingIds: selected, period: "2026-Q2" });
      expect(writes.find(entry => entry.action === "proposal_generate")?.confirmation).toMatchObject({
        projectId: created.projectId, request: { ...(input as object), projectId: created.projectId },
      });
    } finally {
      window.history.replaceState(null, "", original);
    }
  });
  it("plans office site selection from the data inspector without changing the current proposal", async () => {
    workspaceBuildingLookup = true;
    templateCapabilities = ["project-comparison"];
    detail.workspace.context.buildingIds = [pageId];
    detail.workspace.context.period = "2026-Q2";
    sitePlanBuildingIds = [pageId, assetId];
    const user = await enter();
    await user.click(screen.getByRole("button", { name: "数据" }));
    await user.click(screen.getByText("查找楼宇数据", { selector: "summary" }));
    await user.type(await screen.findByLabelText("搜索楼宇"), "工作台核对");
    await user.click(await screen.findByRole("button", { name: "工作台核对楼宇" }));
    await user.click(screen.getByText("楼宇资料页", { selector: "summary" }));
    await user.click(screen.getByRole("button", { name: "新建办公选址方案" }));
    const preview = await screen.findByRole("dialog", { name: "新建办公选址方案" });
    await within(preview).findByText("候选项目正式参数");
    expect(writes.find(entry => entry.action === "proposal_plan")?.input).toMatchObject({
      buildingIds: [pageId, assetId], period: "2026-Q2",
    });
    expect(writes.some(entry => ["create", "add_to_pitch", "save"].includes(String(entry.action)))).toBe(false);
    expect(detail.workspace.context.buildingIds).toEqual([pageId]);
  });
  it.each([
    ["competition-map", "添加区位图", "添加历史堆叠图"],
    ["stacking-plan", "添加历史堆叠图", "添加区位图"],
  ])("appends %s for the exact selected buildings with the required server capability", async (templateId, label, unavailableLabel) => {
    workspaceBuildingLookup = true;
    templateCapabilities = [templateId];
    detail.workspace.context.period = "2026-Q3";
    const user = await enter();
    await user.click(screen.getByRole("button", { name: "数据" }));
    await user.click(screen.getByText("查找楼宇数据", { selector: "summary" }));
    await user.type(await screen.findByLabelText("搜索楼宇"), "工作台核对");
    await user.click(await screen.findByRole("button", { name: "工作台核对楼宇" }));
    await user.click(await screen.findByText("楼宇资料页", { selector: "summary" }));
    expect(screen.queryByRole("button", { name: unavailableLabel })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: label }));
    await waitFor(() => expect(writes.find(entry => entry.action === "start")).toMatchObject({
      projectId, expectedVersion: 1, replaceIds: [],
      part: { mode: "dynamic", parameters: {
        templateId, buildingIds: [assetId], period: { year: 2026, quarter: 3 },
      } },
    }));
    expect(writes.some(entry => entry.action === "save")).toBe(false);
    expect(detail.workspace.context.buildingIds).toEqual([]);
  });
  it("regenerates the reviewed visual page even after navigating to another page", async () => {
    templateCapabilities = ["stacking-plan"];
    workspaceBuildingLookup = true;
    const otherPageId = "77777777-7777-4777-8777-777777777777";
    detail.slides.push({ ...detail.slides[0], id: otherPageId,
      content: { ...detail.slides[0].content, title: "另一页" },
    });
    const period = { year: 2026, quarter: 3 };
    detail.workspace.page_settings = { [pageId]: { origin: "data", manual: false, part: { mode: "dynamic", parameters: {
      templateId: "stacking-plan", buildingIds: [assetId], submarkets: [], inventory: "tracked", period, start: period, end: period,
      fields: ["totalArea"], direction: "desc", chart: "table", from: "2026-01-01", to: "2026-09-30", leaseSource: "combined", measure: "count",
    } } } };
    const user = await enter();
    await user.click(screen.getByRole("button", { name: "数据" }));
    await user.click(screen.getByRole("button", { name: "调整参数并重新生成" }));
    expect(screen.queryByLabelText("统计季度")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("图表形式")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "打开第 2 页：另一页" }));
    await user.click(screen.getByRole("button", { name: "重新生成页面" }));
    await waitFor(() => expect(writes.find(entry => entry.action === "start")).toMatchObject({
      projectId, replaceIds: [pageId],
      part: { mode: "dynamic", parameters: { templateId: "stacking-plan", buildingIds: [assetId] } },
    }));
  });
  it("reviews lease evidence for the selected building with the chosen dates, source and permitted aggregation", async () => {
    workspaceBuildingLookup = true;
    templateCapabilities = ["lease-industry-distribution"];
    detail.workspace.context.period = "2026-Q3";
    const user = await enter();
    await user.click(screen.getByRole("button", { name: "数据" }));
    await user.click(screen.getByText("查找楼宇数据", { selector: "summary" }));
    expect(screen.queryByText("租赁成交", { selector: "summary" })).not.toBeInTheDocument();
    await user.type(await screen.findByLabelText("搜索楼宇"), "工作台核对");
    await user.click(await screen.findByRole("button", { name: "工作台核对楼宇" }));
    await user.click(screen.getByText("租赁成交", { selector: "summary" }));
    const startDate = screen.getByLabelText("成交开始日期");
    expect(startDate).toHaveValue("2026-07-01");
    expect(screen.getByLabelText("成交结束日期")).toHaveValue("2026-09-30");
    expect(screen.queryByRole("option", { name: "成交明细" })).not.toBeInTheDocument();
    await user.click(startDate);
    fireEvent.change(startDate, { target: { value: "2026-10-01" } });
    expect(startDate).toHaveFocus();
    expect(screen.getByRole("button", { name: "核对成交资料" })).toBeDisabled();
    fireEvent.change(startDate, { target: { value: "2026-08-01" } });
    expect(startDate).toHaveFocus();
    await user.selectOptions(screen.getByLabelText("成交来源"), "history");
    await user.selectOptions(screen.getByLabelText("成交内容"), "industry-area");
    await user.click(screen.getByRole("button", { name: "核对成交资料" }));
    expect(await screen.findByText("获权历史成交")).toBeInTheDocument();
    expect(writes.filter(entry => entry.action === "review_handoff")).toEqual([{ action: "review_handoff", handoff: {
      projectId, language: "zh", source: { kind: "lease-search", dataset: "history", from: "2026-08-01", to: "2026-09-30",
        buildingIds: [assetId], submarkets: [], view: "industry-area", direction: "desc" },
    } }]);
    expect(writes.some(entry => entry.action === "add_to_pitch")).toBe(false);
    await user.click(screen.getByRole("button", { name: "确认并追加" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "加入 Pitch" })).not.toBeInTheDocument());
    expect(writes.find(entry => entry.action === "add_to_pitch")).toMatchObject({
      handoff: writes.find(entry => entry.action === "review_handoff")?.handoff,
      target: { mode: "append", expectedVersion: 1 }, fingerprint: "f".repeat(64),
    });
    expect(writes.some(entry => entry.action === "save")).toBe(false);
  });
  it("saves pending edits before creating a separate demo and inherits the newly saved project context", async () => {
    expandedCatalog = true;
    const user = await enter();
    await user.click(screen.getByRole("button", { name: "数据" }));
    await user.click(screen.getByText("项目设置", { selector: "summary" }));
    fireEvent.change(screen.getByLabelText("默认季度"), {target: {value: "2026-Q4"}});
    await menuAction(user, "示例与套装");
    await user.click(await screen.findByRole("tab", {name: "提案套装"}));
    await user.click(screen.getByRole("button", {name: "创建演示 Pitch"}));
    await waitFor(() => expect(writes.some(c => c.action === "create")).toBe(true));
    const created = writes.find(c => c.action === "create")!;
    expect(created.context).toMatchObject({period: "2026-Q4"});
    expect(created.projectId).not.toBe(projectId);
    const saveAt = writes.findIndex(c => c.action === "save"), createAt = writes.findIndex(c => c.action === "create");
    expect(saveAt).toBeGreaterThanOrEqual(0); expect(saveAt).toBeLessThan(createAt);
  });
  it("resizes the editor divider with the keyboard without writing project content", async () => {
    await enter();
    const divider = screen.getByRole("separator", { name: "调整左栏宽度" });
    const inspector = screen.getByRole("separator", { name: "调整右栏宽度" });
    const before = writes.filter((entry) => entry.action === "save").length;
    fireEvent.keyDown(divider, { key: "ArrowRight" });
    expect(divider).toHaveAttribute("aria-valuenow", "220");
    fireEvent.keyDown(divider, { key: "End" });
    expect(divider).toHaveAttribute("aria-valuenow", "288");
    fireEvent.keyDown(inspector, { key: "ArrowLeft" });
    expect(inspector).toHaveAttribute("aria-valuenow", "316");
    fireEvent.keyDown(inspector, { key: "Home" });
    expect(inspector).toHaveAttribute("aria-valuenow", "260");
    expect(writes.filter((entry) => entry.action === "save")).toHaveLength(before);
  });
  it("keeps the assistant draft and page search when returning from the focused canvas", async () => {
    const user = await enter();
    const search = screen.getByRole("searchbox", { name: "搜索页面" });
    await user.type(search, "隔离");
    await menuAction(user, "提案助手");
    const question = await screen.findByLabelText("需要制作什么页面？");
    await user.type(question, "保留我的提案需求");
    await user.click(screen.getByRole("button", { name: "设计" }));
    expect(screen.getByLabelText("整套设计主题")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "专注画布" }));
    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "页面预览" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "退出专注画布" }));
    expect(search).toHaveValue("隔离");
    await menuAction(user, "提案助手");
    expect(question).toHaveValue("保留我的提案需求");
    expect(writes.some((entry) => entry.action === "save")).toBe(false);
  });
  it("previews a shared layout, then saves only the selected pages in one versioned edit", async () => {
    const thirdId = "77777777-7777-4777-8777-777777777777";
    const first = detail.slides[0];
    detail.slides.push(
      { ...clone(first), id: sourceId, content: { ...first.content, title: "保留版式页面" } },
      { ...clone(first), id: thirdId, content: { ...first.content, title: "第三页" } },
    );
    const before = clone(detail.slides);
    const user = await enter();
    await user.click(screen.getByLabelText("选择第 1 页"));
    await user.click(screen.getByLabelText("选择第 3 页"));
    await user.click(screen.getByRole("button", { name: "设计" }));
    const batch = screen.getByRole("region", { name: "所选页面的布局" });
    await user.selectOptions(within(batch).getByLabelText("批量页面布局"), "section-divider");
    await user.click(within(batch).getByRole("button", { name: "预览批量布局" }));
    const dialog = await screen.findByRole("dialog", { name: "核对批量布局" });
    expect(within(dialog).getByRole("img", { name: "第 1 页新布局预览" })).toBeInTheDocument();
    expect(within(dialog).getByRole("img", { name: "第 3 页新布局预览" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("img", { name: "第 2 页新布局预览" })).not.toBeInTheDocument();
    expect(writes.some(entry => entry.action === "save")).toBe(false);
    await user.click(within(dialog).getByRole("button", { name: "应用批量布局" }));
    await screen.findByText("所选页面的布局已更新。");
    expect(writes.filter(entry => entry.action === "save")).toEqual([expect.objectContaining({
      expectedVersion: 1, pages: [{ id: pageId, layoutId: "section-divider", variant: "standard" },
        { id: sourceId }, { id: thirdId, layoutId: "section-divider", variant: "standard" }],
    })]);
    expect(detail.slides.map(slide => slide.content)).toEqual(before.map(slide => slide.content));
    expect(detail.slides[1]).toEqual(before[1]);
    expect(screen.getByRole("button", { name: "撤销上次修改" })).toBeEnabled();
  });

  it("keeps the batch unapplied when a selected page cannot render the chosen layout", async () => {
    detail.slides.push({ ...clone(detail.slides[0]), id: sourceId });
    unrenderableLayoutPage = 1;
    const user = await enter();
    await user.click(screen.getByLabelText("选择第 1 页"));
    await user.click(screen.getByLabelText("选择第 2 页"));
    await user.click(screen.getByRole("button", { name: "设计" }));
    const batch = screen.getByRole("region", { name: "所选页面的布局" });
    await user.selectOptions(within(batch).getByLabelText("批量页面布局"), "image-text");
    await user.click(within(batch).getByRole("button", { name: "预览批量布局" }));
    expect(await within(batch).findByRole("alert")).toHaveTextContent("第 2 页无法使用该布局保留现有内容");
    expect(screen.queryByRole("button", { name: "应用批量布局" })).not.toBeInTheDocument();
    expect(writes.some(entry => entry.action === "save")).toBe(false);
    unrenderableLayoutPage = undefined;
    await user.click(within(batch).getByRole("button", { name: "预览批量布局" }));
    expect(await screen.findByRole("dialog", { name: "核对批量布局" })).toBeInTheDocument();
    expect(writes.some(entry => entry.action === "save")).toBe(false);
  });

  it("moves an actual canvas layer with the keyboard and saves the same coordinates after reopening", async () => {
    const user = await enter();
    await user.click(screen.getByRole("button", { name: "调整画布对象" }));
    const layer = await screen.findByRole("button", { name: "对象 1：隔离页面" }, { timeout: 3000 });
    layer.focus();
    fireEvent.keyDown(layer, { key: "ArrowRight" });
    expect(screen.getByText("横向 1.05 英寸 · 纵向 1.00 英寸")).toBeInTheDocument();
    expect(writes.some(entry => entry.action === "save")).toBe(false);
    expect(screen.getByText("待保存")).toBeInTheDocument();
    await waitFor(() => expect(detail.slides[0].scene.elements[0].x).toBe(1.05), { timeout: 3000 });
    expect(writes.find(entry => entry.action === "save")?.pages).toEqual([
      { id: pageId, objectMoves: [{ id: "object-1", x: 1.05, y: 1 }] },
    ]);
    cleanup();
    await enter();
    await user.click(screen.getByRole("button", { name: "调整画布对象" }));
    await user.click(await screen.findByRole("button", { name: "对象 1：隔离页面" }));
    expect(screen.getByText("横向 1.05 英寸 · 纵向 1.00 英寸")).toBeInTheDocument();
  });
  it("shows the nearest drag guide and saves its exact position for every member of the moved group", async () => {
    const group = "88888888-8888-4888-8888-888888888888";
    const scene = detail.slides[0].scene;
    scene.elements.push(...[2, 4].map((x, index) => ({
      kind: "shape" as const, x, y: 4 + index, w: 1, h: 1, fill: "primary" as const,
      background: false, shape: "rect" as const, editorId: `object-${index + 2}`, editorGroup: group,
    })));
    const user = await enter();
    await user.click(screen.getByRole("button", { name: "调整画布对象" }));
    const layer = await screen.findByRole("button", { name: "对象 2：形状" });
    const board = layer.parentElement!;
    vi.spyOn(board, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, scene.width * 100, scene.height * 100));
    Object.defineProperty(layer, "setPointerCapture", { value: vi.fn() });

    fireEvent.pointerDown(layer, { pointerId: 1, clientX: 200, clientY: 400, button: 0 });
    fireEvent.pointerMove(layer, { pointerId: 1, clientX: 103, clientY: 400 });
    expect(board.querySelector('[data-axis="x"]')).toBeInTheDocument();
    expect(screen.getByText("横向 1.00 英寸 · 纵向 4.00 英寸")).toBeInTheDocument();
    expect(writes.some(entry => entry.action === "save")).toBe(false);
    fireEvent.pointerUp(layer, { pointerId: 1, clientX: 103, clientY: 400 });
    expect(board.querySelector('[data-axis="x"]')).not.toBeInTheDocument();

    await waitFor(() => expect(detail.slides[0].scene.elements.slice(1).map(element => element.x)).toEqual([1, 3]), { timeout: 3000 });
    expect(writes.find(entry => entry.action === "save")?.pages).toEqual([
      { id: pageId, objectMoves: [{ id: "object-2", x: 1, y: 4 }, { id: "object-3", x: 3, y: 5 }] },
    ]);
    expect(detail.slides[0].scene.elements.slice(1).every(element => element.editorGroup === group)).toBe(true);
  });

  it("aligns the edges of checked objects as one undoable change and persists only changed positions", async () => {
    detail.slides[0].scene.elements.push({
      kind: "shape", x: 2, y: 4, w: 1, h: 1, fill: "primary", background: false, shape: "rect",
    });
    const user = await enter();
    await user.click(screen.getByRole("button", { name: "调整画布对象" }));
    const shape = await screen.findByRole("button", { name: "对象 2：形状" });
    await user.click(shape);
    await user.click(screen.getByText("图层（从上到下）"));
    await user.click(screen.getByRole("checkbox", { name: "多选对象：形状" }));
    expect(screen.queryByLabelText("对齐所选对象")).not.toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "多选对象：隔离页面" }));
    await user.selectOptions(screen.getByLabelText("对齐所选对象"), "left");
    expect(screen.getByText("横向 1.00 英寸 · 纵向 4.00 英寸")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "撤销画布操作" }));
    expect(screen.getByText("横向 2.00 英寸 · 纵向 4.00 英寸")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "重做画布操作" }));
    expect(writes.some(entry => entry.action === "save")).toBe(false);
    await menuAction(user, "保存");
    await waitFor(() => expect(detail.slides[0].scene.elements[1].x).toBe(1));
    expect(writes.find(entry => entry.action === "save")?.pages).toEqual([
      { id: pageId, objectMoves: [{ id: "object-2", x: 1, y: 4 }] },
    ]);
  });

  it("edits a real title inside the canvas, undoing and redoing before applying", async () => {
    const user = await enter();
    await user.click(screen.getByRole("button", { name: "调整画布对象" }));
    const layer = await screen.findByRole("button", { name: "对象 1：隔离页面" });
    fireEvent.doubleClick(layer);
    const input = screen.getByRole("textbox", { name: "画布文字" });
    fireEvent.change(input, { target: { value: "画布新标题" } });
    await user.click(screen.getByRole("button", { name: "完成文字编辑" }));
    expect(screen.getByRole("button", { name: "对象 1：画布新标题" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "撤销画布操作" }));
    expect(screen.getByRole("button", { name: "对象 1：隔离页面" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "重做画布操作" }));
    expect(screen.getByRole("button", { name: "对象 1：画布新标题" })).toBeInTheDocument();
    expect(writes.some(entry => entry.action === "save")).toBe(false);
    expect(screen.getByLabelText("页面标题")).toHaveValue("画布新标题");
    await waitFor(() => expect(detail.slides[0].content.title).toBe("画布新标题"), { timeout: 3000 });
    expect(writes.find(entry => entry.action === "save")?.pages).toEqual([
      { id: pageId, objectTexts: [{ id: "object-1", text: "画布新标题" }] },
    ]);
  });
  it("rescales a shape in the canvas and saves proportional dimensions", async () => {
    detail.slides[0].scene.elements.push({
      kind: "shape", x: 2, y: 4, w: 3, h: 1, fill: "primary", background: false, shape: "rect",
    });
    const user = await enter();
    await user.click(screen.getByRole("button", { name: "调整画布对象" }));
    await user.click(await screen.findByRole("button", { name: "对象 2：形状" }));
    await user.click(screen.getByRole("button", { name: "缩小所选" }));
    expect(screen.getByLabelText("所选对象缩放")).toHaveTextContent("90%");
    const control = screen.getByRole("button", { name: "缩放所选对象" });
    fireEvent.keyDown(control, { key: "ArrowLeft", shiftKey: true });
    expect(screen.getByLabelText("所选对象缩放")).toHaveTextContent("80%");
    await user.click(screen.getByRole("button", { name: "右转 15°" }));
    expect(screen.getByLabelText("所选对象角度")).toHaveTextContent("15°");
    const angle = screen.getByRole("spinbutton", { name: "旋转角度" });
    fireEvent.change(angle, { target: { value: "25" } });
    fireEvent.blur(angle);
    expect(screen.getByLabelText("所选对象角度")).toHaveTextContent("25°");
    await menuAction(user, "保存");
    await waitFor(() => expect(detail.slides[0].scene.elements[1].w).toBeCloseTo(2.4), { timeout: 3000 });
    expect(writes.find(entry => entry.action === "save")?.pages).toEqual([
      { id: pageId, objectMoves: [{ id: "object-2", x: 2, y: 4, scale: .8, rotation: 25 }] },
    ]);
    expect(detail.slides[0].scene.elements[1].h).toBeCloseTo(.8);
    expect(detail.slides[0].scene.elements[1]).toMatchObject({ rotation: 25 });
    await user.click(await screen.findByRole("button", { name: "撤销已保存的调整" }));
    await waitFor(() => expect(detail.slides[0].scene.elements[1].w).toBe(3));
    await user.click(screen.getByRole("button", { name: "重做已保存的调整" }));
    await waitFor(() => expect(detail.slides[0].scene.elements[1].w).toBeCloseTo(2.4));
    expect(writes.filter(entry => entry.action === "restore_page").map(entry => entry.revision)).toEqual([1, 2]);
  });
  it("saves layer order and preserves stable IDs when the page is reopened", async () => {
    detail.slides[0].scene.elements.push({
      kind: "shape", x: 2, y: 4, w: 3, h: 1, fill: "primary", background: false, shape: "rect",
    });
    const user = await enter();
    await user.click(screen.getByRole("button", { name: "调整画布对象" }));
    await user.click(await screen.findByRole("button", { name: "对象 2：形状" }));
    await user.click(screen.getByText("图层（从上到下）"));
    await user.click(screen.getByRole("button", { name: "下移一层" }));
    await menuAction(user, "保存");
    await waitFor(() => expect(detail.slides[0].scene.elements.map(el => el.editorId)).toEqual(["object-2", "object-1"]), { timeout: 3000 });
    expect(writes.find(entry => entry.action === "save")?.pages).toEqual([
      { id: pageId, objectOrder: ["object-2", "object-1"] },
    ]);
    cleanup();
    await enter();
    await user.click(screen.getByRole("button", { name: "调整画布对象" }));
    expect(await screen.findByRole("button", { name: "对象 1：形状" })).toBeInTheDocument();
  });
  it("persists the same equal spacing applied on the real object canvas", async () => {
    detail.slides[0].scene.elements.push(...[1, 4, 10].map(x => ({
      kind: "shape" as const, x, y: 4, w: 1, h: 1, fill: "primary" as const,
      background: false, shape: "rect" as const,
    })));
    const user = await enter();
    await user.click(screen.getByRole("button", { name: "调整画布对象" }));
    await screen.findByRole("button", { name: "对象 2：形状" });
    await user.click(screen.getByText("图层（从上到下）"));
    for (const item of screen.getAllByRole("checkbox", { name: "多选对象：形状" })) await user.click(item);
    await user.click(screen.getByRole("button", { name: "水平等距分布" }));
    await menuAction(user, "保存");
    await waitFor(() => expect(detail.slides[0].scene.elements[2].x).toBe(5.5), { timeout: 3000 });
    expect(writes.find(entry => entry.action === "save")?.pages).toEqual([
      { id: pageId, objectMoves: [{ id: "object-3", x: 5.5, y: 4 }] },
    ]);
    expect(detail.slides[0].scene.elements.slice(1).map(element => element.x)).toEqual([1, 5.5, 10]);
  });
  it("moves a persistent canvas group together and can dissolve it without moving any member", async () => {
    detail.slides[0].scene.elements.push({
      kind: "shape", x: 2, y: 4, w: 3, h: 1, fill: "primary", background: false, shape: "rect",
    });
    const user = await enter();
    await user.click(screen.getByRole("button", { name: "调整画布对象" }));
    await screen.findByRole("button", { name: "对象 2：形状" }, { timeout: 15000 });
    await user.click(screen.getByText("图层（从上到下）"));
    await user.click(screen.getByRole("checkbox", { name: "多选对象：形状" }));
    await user.click(screen.getByRole("checkbox", { name: "多选对象：隔离页面" }));
    await user.click(screen.getByRole("button", { name: "组合所选对象" }));
    fireEvent.keyDown(screen.getByRole("button", { name: "对象 2：形状" }), { key: "ArrowRight" });
    await menuAction(user, "保存");
    await waitFor(() => expect(detail.slides[0].scene.elements[1].x).toBeCloseTo(2.05), { timeout: 3000 });
    const saved = detail.slides[0].scene.elements;
    expect(saved[0].x).toBeCloseTo(1.05);
    expect(saved[0].editorGroup).toBeDefined();
    expect(saved[0].editorGroup).toBe(saved[1].editorGroup);
    await user.click(await screen.findByRole("button", { name: "对象 2：形状" }, { timeout: 15000 }));
    const layers = screen.getByText("图层（从上到下）");
    if (!layers.closest("details")?.open) await user.click(layers);
    await user.click(screen.getByRole("button", { name: "取消所选组合" }));
    await menuAction(user, "保存");
    await waitFor(() => expect(detail.slides[0].scene.elements.every(el => !el.editorGroup)).toBe(true), { timeout: 3000 });
    expect(detail.slides[0].scene.elements[1].x).toBeCloseTo(2.05);
  }, 60000);
  it("tracks the active mobile pane for canvas-only tools", async () => {
    const user = await enter();
    const tabs = within(screen.getByRole("tablist", { name: "工作区面板" }));
    const toolbar = screen.getByRole("group", { name: "画布控制" });
    for (const [label, pane] of [["页面", "pages"], ["添加内容", "add"], ["页面编辑", "edit"], ["页面预览", "preview"]]) {
      await user.click(tabs.getByRole("tab", { name: label }));
      expect(toolbar).toHaveAttribute("data-mobile", pane);
    }
  });

  it("keeps delivery in one project bar and returns focus from sharing to the more trigger", async () => {
    const user = await enter();
    const project = screen.getByRole("banner");
    const more = within(project).getByRole("button", { name: "更多项目操作" });
    expect(within(project).queryByRole("group", { name: "项目操作" })).not.toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "PPT Studio 板块" })).not.toBeInTheDocument();
    expect(within(project).getByRole("status")).toHaveTextContent("已保存");
    expect(within(project).getByRole("button", { name: "演示" })).toBeInTheDocument();
    expect(within(project).getByRole("button", { name: "导出" })).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "画布控制" }))
      .getByRole("button", { name: "调整画布对象" })).toBeInTheDocument();
    await user.click(more);
    const menu = within(project).getByRole("group", { name: "项目操作" });
    await user.click(within(menu).getByRole("button", { name: "共享" }));
    const sharing = await screen.findByRole("dialog", { name: "共享演示" });
    await user.click(within(sharing).getByRole("button", { name: "关闭" }));
    expect(more).toHaveFocus();
  });

  it("offers replacement only for the selected library image and saves it before geometry edits", async () => {
    const page = detail.slides[0];
    page.content = { ...page.content,
      sources: [{ ...page.content.sources[0], kind: "document", documentId: assetId, pageId } ],
      blocks: [{ kind: "image", mediaAssetId: assetId, mediaVersion: 1, alt: "现有外观图", sourceIds: [sourceId] }],
    } as unknown as typeof page.content;
    page.scene.elements.push({ kind: "image", x: 1, y: 2, w: 4, h: 3,
      mediaAssetId: assetId, mediaVersion: 1, fit: "contain", alt: "现有外观图" });
    const user = await enter();
    expect(screen.queryByText("更换图片", { selector: "summary" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "调整画布对象" }));
    await user.click(await screen.findByRole("button", { name: "对象 2：现有外观图" }));
    const property = screen.getByRole("region", { name: "所选对象属性" });
    expect(within(property).getByText("现有外观图")).toBeVisible();
    const replacement = screen.getByText("更换图片", { selector: "summary" });
    expect(replacement.closest("details")).not.toHaveAttribute("open");
    await user.click(replacement);
    const picker = await screen.findByRole("combobox", { name: "所选图片 · 现有外观图" });
    await screen.findByRole("option", { name: "替代外观图" });
    await user.selectOptions(picker, `${sourceId}:2`);
    expect(screen.queryByRole("region", { name: "画布对象编辑" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "调整画布对象" })).toBeDisabled();
    await waitFor(() => expect(screen.getByRole("button", { name: "调整画布对象" })).toBeEnabled(), { timeout: 3000 });
    expect(detail.project.version).toBe(2);
    await user.click(screen.getByRole("button", { name: "调整画布对象" }));
    fireEvent.keyDown(await screen.findByRole("button", { name: "对象 1：隔离页面" }), { key: "ArrowRight" });
    await waitFor(() => expect(detail.project.version).toBe(3), { timeout: 3000 });
    const saves = writes.filter(entry => entry.action === "save").map(entry => (entry.pages as object[])[0]);
    expect(saves).toEqual([
      { id: pageId, images: [{ id: sourceId, version: 2, alt: "替代外观图" }] },
      { id: pageId, objectMoves: [{ id: "object-1", x: 1.05, y: 1 }] },
    ]);
  });

  it("switches between one primary creation or revision action without losing the input", async () => {
    const user = await enter();
    await menuAction(user, "提案助手");
    const input = await screen.findByLabelText("需要制作什么页面？");
    await user.type(input, "调整标题与正文");
    expect(screen.getByRole("button", { name: "规划正式提案" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "预览修改" })).not.toBeInTheDocument();
    expect(screen.getByText("推荐提纲", { selector: "summary" }).closest("details")).not.toHaveAttribute("open");
    await user.click(screen.getByRole("button", { name: /^修改$/ }));
    expect(screen.getByLabelText("想怎样修改当前提案？")).toBe(input);
    expect(input).toHaveValue("调整标题与正文");
    expect(screen.getByRole("button", { name: "预览修改" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "规划正式提案" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "新建" }));
    expect(screen.getByLabelText("需要制作什么页面？")).toBe(input);
  });

  it("switches slides without saving or changing the project version", async () => {
    detail.slides.push({ ...clone(detail.slides[0]), id: sourceId });
    const user = await enter();
    await user.click(screen.getByRole("button", { name: /打开第 2 页/ }));
    expect(screen.getByRole("button", { name: /打开第 2 页/ })).toHaveAttribute("aria-current", "page");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 1000)); });
    expect(writes.filter(entry => entry.action === "save")).toHaveLength(0);
    expect(detail.project.version).toBe(1);
  });

  it.each(["封面先改", "附页先改"])("saves both titles through navigation and autosave (%s)", async order => {
    const appendix = clone(detail.slides[0]);
    appendix.id = sourceId;
    appendix.content.title = "历史楼层附页";
    appendix.content.disclosure = "restricted";
    detail.slides.push(appendix);
    const user = await enter();
    const cover = screen.getByRole("button", { name: /^打开第 1 页：/ });
    const openAppendix = () => user.click(screen.getByRole("button", { name: "打开第 2 页：历史楼层附页" }));
    const editTitle = (value: string) => fireEvent.change(screen.getByLabelText("页面标题"), { target: { value } });

    let acknowledge!: () => void;
    beforeSave = () => new Promise<void>(resolve => { acknowledge = resolve; });
    if (order === "封面先改") editTitle("验收封面");
    await openAppendix();
    expect(screen.getByLabelText("页面标题")).toHaveValue("历史楼层附页");
    editTitle("历史楼层附页 · 待补");
    await user.click(cover);
    if (order === "附页先改") editTitle("验收封面");
    await waitFor(() => expect(acknowledge).toBeTypeOf("function"));
    expect(writes.filter(entry => entry.action === "save")).toEqual([
      expect.objectContaining({ expectedVersion: 1, activeSlide: order === "封面先改" ? sourceId : pageId }),
    ]);
    beforeSave = undefined;
    await act(async () => acknowledge());
    const bar = within(screen.getByRole("banner"));
    await waitFor(() => expect(bar.getByRole("status")).toHaveTextContent(/^已保存$/));
    expect(detail.project.version).toBe(3);
    expect(detail.workspace.active_slide).toBe(pageId);
    expect(detail.slides.map(slide => slide.content.title)).toEqual(["验收封面", "历史楼层附页 · 待补"]);
    expect(detail.slides[1].content).toMatchObject({
      disclosure: "restricted", dataAsOf: appendix.content.dataAsOf, blocks: appendix.content.blocks,
    });
    await user.click(bar.getByRole("button", { name: "更多项目操作" }));
    expect(bar.getByRole("button", { name: "保存" })).toBeDisabled();
  });

  it("autosaves the exact replacement after a removal-only request is already in flight", async () => {
    workspaceBuildingLookup = true;
    const replacement = { id: proposalId, name: "备选办公楼" };
    workspaceBuildings.push(replacement);
    detail.workspace.context.buildingIds = [sourceId, defaultBuilding.id, pageId];
    const user = await enter();
    await user.click(screen.getByRole("button", { name: "数据" }));
    await user.click(screen.getByText("项目设置", { selector: "summary" }));
    const buildings = within(await screen.findByRole("group", { name: "关联项目" }));
    const search = buildings.getByLabelText("搜索楼宇");
    fireEvent.change(search, { target: { value: defaultBuilding.name } });

    let acknowledge!: () => void;
    beforeSave = () => new Promise<void>(resolve => { acknowledge = resolve; });
    await user.click(await buildings.findByRole("button", { name: "移除" + defaultBuilding.name }));
    await waitFor(() => expect(acknowledge).toBeTypeOf("function"), { timeout: 3000 });
    expect(writes.filter(entry => entry.action === "save")).toEqual([
      expect.objectContaining({ expectedVersion: 1, context: expect.objectContaining({ buildingIds: [sourceId, pageId] }) }),
    ]);
    fireEvent.change(search, { target: { value: replacement.name } });
    await user.click(await buildings.findByRole("button", { name: replacement.name }));
    beforeSave = undefined;
    await act(async () => acknowledge());

    const expected = [sourceId, pageId, replacement.id];
    await waitFor(() => expect(detail.workspace.context.buildingIds).toEqual(expected), { timeout: 3000 });
    expect(revisions.get(2)?.workspace.context.buildingIds).toEqual([sourceId, pageId]);
    expect(writes.filter(entry => entry.action === "save").slice(1)).toEqual([
      expect.objectContaining({ expectedVersion: 2, context: expect.objectContaining({ buildingIds: expected }) }),
    ]);
    expect(screen.getByLabelText("搜索楼宇")).toBe(search);
  });

  it("rebases edits made during a save without replaying an acknowledged page duplication", async () => {
    const user = await enter();
    let acknowledge!: () => void;
    beforeSave = () => new Promise<void>(resolve => { acknowledge = resolve; });
    await user.click(screen.getByLabelText("选择第 1 页"));
    await user.click(screen.getByRole("button", { name: "复制选中" }));
    await menuAction(user, "保存");
    await waitFor(() => expect(acknowledge).toBeTypeOf("function"));
    expect(within(screen.getByRole("banner")).getByRole("status")).toHaveTextContent("正在保存");
    fireEvent.change(screen.getByLabelText("页面标题"), { target: { value: "保存期间继续改稿" } });
    beforeSave = undefined;
    acknowledge();
    await waitFor(() => expect(detail.slides[0].content.title).toBe("保存期间继续改稿"), { timeout: 3000 });
    const saves = writes.filter(entry => entry.action === "save");
    expect(saves).toHaveLength(2);
    expect(saves[1]).toMatchObject({ expectedVersion: 2, pages: [
      { id: pageId, title: "保存期间继续改稿" }, { id: detail.slides[1].id },
    ] });
    expect((saves[1].pages as object[])[1]).not.toHaveProperty("duplicateOf");
  });

  it("retains an uncertain save as a conflict after checking an advanced server version", async () => {
    const user = await enter();
    loseSaveReceipt = true;
    const from = writes.length;
    fireEvent.change(screen.getByLabelText("页面标题"), { target: { value: "回执丢失的修改" } });
    await menuAction(user, "保存");
    expect(await screen.findByText("版本冲突")).toBeInTheDocument();
    expect(screen.getByLabelText("页面标题")).toHaveValue("回执丢失的修改");
    expect(writes.filter(entry => entry.action === "save")).toHaveLength(1);
    expect(detail.project.version).toBe(2);
    expect(writes.slice(from).map(entry => entry.action)).toEqual(["save", "get"]);
  });

  it("cancels the pending home navigation when the dirty project cannot be saved", async () => {
    await enter();
    beforeSave = async () => { throw new TypeError("connection interrupted"); };
    const guard = vi.fn();
    window.addEventListener("navigation-progress-guard", guard, { once: true });
    try {
      fireEvent.change(screen.getByLabelText("页面标题"), { target: { value: "留在本页" } });
      expect(fireEvent.click(screen.getByRole("button", { name: "主页" }))).toBe(false);
      await screen.findByText("保存失败");
      expect(screen.getByLabelText("页面标题")).toHaveValue("留在本页");
      expect(guard).toHaveBeenCalledOnce();
      await expect(guard.mock.calls[0][0].detail).resolves.toBe(false);
    } finally {
      window.removeEventListener("navigation-progress-guard", guard);
    }
  });

  it("checks the saved version with POST before retrying an interrupted request that did not commit", async () => {
    const user = await enter();
    const from = writes.length;
    beforeSave = async () => { beforeSave = undefined; throw new TypeError("connection interrupted"); };
    fireEvent.change(screen.getByLabelText("页面标题"), { target: { value: "重试后保存" } });
    await menuAction(user, "保存");
    expect(await screen.findByText("保存失败")).toBeInTheDocument();
    expect(detail.project.version).toBe(1);
    await menuAction(user, "重试保存");
    await waitFor(() => expect(detail.slides[0].content.title).toBe("重试后保存"));
    expect(writes.slice(from).map(entry => entry.action)).toEqual(["save", "get", "get", "save"]);
  });

  it("commits canvas text on composition end after blur, and saves before returning to preview", async () => {
    const user = await enter();
    await user.click(screen.getByRole("button", { name: "调整画布对象" }));
    fireEvent.doubleClick(await screen.findByRole("button", { name: "对象 1：隔离页面" }));
    const input = screen.getByRole("textbox", { name: "画布文字" });
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "zhong" } });
    fireEvent.blur(input);
    expect(screen.getByLabelText("页面标题")).toHaveValue("隔离页面");
    expect(writes.filter(entry => entry.action === "save")).toHaveLength(0);
    fireEvent.change(input, { target: { value: "中文标题" } });
    fireEvent.compositionEnd(input);
    expect(screen.getByLabelText("页面标题")).toHaveValue("中文标题");
    await user.click(screen.getByRole("button", { name: "返回预览" }));
    await screen.findByRole("region", { name: "页面预览" });
    expect(detail.slides[0].content.title).toBe("中文标题");
  });

  it("keeps project name focused through continuous typing and cursor edits", async () => {
    const user = await enter(),
      input = screen.getByLabelText("项目名称") as HTMLInputElement;
    await user.clear(input);
    await user.type(input, "Alpha Beta 2026");
    expect(input).toHaveFocus();
    expect(screen.getByLabelText("项目名称")).toBe(input);
    input.setSelectionRange(6, 10);
    fireEvent.change(input, { target: { value: "Alpha 修改 2026" } });
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "Alpha 修改中文 2026" } });
    fireEvent.compositionEnd(input);
    expect(input).toHaveFocus();
    await waitFor(
      () =>
        expect(
          writes.some(
            (c) => c.action === "save" && c.title === "Alpha 修改中文 2026",
          ),
        ).toBe(true),
      { timeout: 3000 },
    );
    expect(screen.getByLabelText("项目名称")).toBe(input);
    expect(input).toHaveFocus();
  });
  it("keeps page text focused through autosave and restores real server edits after remount", async () => {
    const user = await enter(),
      field = screen.getByLabelText("正文 1");
    await user.clear(field);
    await user.type(field, "中文 and English edit");
    expect(field).toHaveFocus();
    await waitFor(
      () =>
        expect(detail.slides[0].content.blocks[0].text).toBe(
          "中文 and English edit",
        ),
      { timeout: 3000 },
    );
    expect(screen.getByLabelText("正文 1")).toBe(field);
    expect(field).toHaveFocus();
    cleanup();
    await enter();
    expect(await screen.findByLabelText("正文 1")).toHaveValue(
      "中文 and English edit",
    );
  });
  it("combines duplicate, keyboard reorder, selection and deletion without losing unaffected content", async () => {
    const user = await enter();
    await user.click(screen.getByLabelText("选择第 1 页"));
    await user.click(screen.getByRole("button", { name: "复制选中" }));
    expect(screen.getByText("2 页")).toBeInTheDocument();
    const second = screen.getByRole("button", { name: /打开第 2 页/ });
    fireEvent.keyDown(second, { key: "ArrowLeft", altKey: true });
    await user.click(screen.getByLabelText("选择第 2 页"));
    await user.click(screen.getByRole("button", { name: "删除选中" }));
    expect(screen.getByText("1 页")).toBeInTheDocument();
    await waitFor(() => expect(detail.slides).toHaveLength(1), {
      timeout: 3000,
    });
    expect(detail.slides[0].content.blocks[0].text).toBe("原始正文");
  });
  it("retains conflicting draft and hides privileged navigation from an ordinary account", async () => {
    const user = await enter();
    expect(
      screen.queryByRole("button", { name: "管理中心" }),
    ).not.toBeInTheDocument();
    rejectSave = true;
    await user.type(screen.getByLabelText("页面标题"), " · 本地未保存");
    await waitFor(
      () =>
        expect(
          screen.getByRole("button", { name: "将编辑另存副本" }),
        ).toBeInTheDocument(),
      { timeout: 3000 },
    );
    expect(screen.getByLabelText("页面标题")).toHaveValue(
      "隔离页面 · 本地未保存",
    );
    expect(detail.slides[0].content.title).toBe("隔离页面");
  });
  it("refuses an API write when authentication identity changes instead of leaking a cached draft", async () => {
    const user = await enter();
    state.other = true;
    await user.type(screen.getByLabelText("页面标题"), " changed");
    await waitFor(
      () =>
        expect(
          screen.getByText("账号已切换，请重新进入工作台。"),
        ).toBeInTheDocument(),
      { timeout: 3000 },
    );
    expect(writes.filter((c) => c.action === "save")).toHaveLength(0);
  });
  it("keeps project search stable through delayed empty results, middle edits and IME", async () => {
    const user = userEvent.setup();
    render(<PitchWorkspace />);
    await screen.findByRole("button", { name: "我的 Pitch" });
    await user.click(screen.getByRole("button", { name: "我的 Pitch" }));
    const field = screen.getByLabelText("搜索 Pitch") as HTMLInputElement;
    await user.type(field, "ABC 中文");
    field.setSelectionRange(1, 3);
    fireEvent.change(field, { target: { value: "A修改中文" } });
    fireEvent.compositionStart(field);
    fireEvent.change(field, { target: { value: "A上海修改" } });
    fireEvent.compositionEnd(field);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /隔离测试 Pitch/ }),
      ).toBeInTheDocument(),
    );
    expect(screen.getByLabelText("搜索 Pitch")).toBe(field);
    expect(field).toHaveFocus();
  });
});

it("opens client planning for the selected creation scope covered by a separate wildcard grant", async () => {
  clientWildcard = true;
  const user = userEvent.setup();
  render(<PitchWorkspace />);
  await user.type(await screen.findByLabelText("你想制作什么？"), "楼宇推介");
  await user.click(screen.getByRole("checkbox", { name: "对客使用" }));
  await user.click(screen.getByRole("button", { name: "进入提案助手" }));
  expect(screen.getByLabelText("提案用途")).toHaveValue("client");
  await user.click(screen.getByRole("button", { name: "创建" }));
  expect(await screen.findByRole("dialog", { name: "核对对客提案" })).toBeVisible();
  await user.click(await screen.findByText("未纳入的素材", { selector: "summary" }));
  expect(screen.getByText("素材未获对客许可 · 2 份")).toBeVisible();
  expect(writes.find(action => action.action === "create")).toMatchObject({
    title: "楼宇推介",
    scope: { organizationId: "test", region: "test", city: "test", businessLine: "test" },
  });
  expect(writes.some(action => action.action === "proposal_plan")).toBe(false);
});

it("creates a project for the default administrator and opens its client proposal", async () => {
  defaultAdminScope = true;
  state.role = "admin";
  const user = userEvent.setup();
  render(<PitchWorkspace />);
  await user.type(await screen.findByLabelText("你想制作什么？"), "楼宇推介");
  await user.click(screen.getByRole("checkbox", { name: "对客使用" }));
  await user.click(screen.getByRole("button", { name: "进入提案助手" }));
  await user.click(screen.getByRole("button", { name: "创建" }));
  expect(await screen.findByRole("dialog", { name: "核对对客提案" })).toBeVisible();
  expect(writes.find(action => action.action === "create")).toMatchObject({
    title: "楼宇推介", scope: { organizationId: "colliers-china", region: "华北", city: "北京", businessLine: "研究" },
  });
});

it("offers existing projects client planning and export with a regional wildcard grant", async () => {
  clientWildcard = true;
  clientWildcardOnly = true;
  const user = await enter();
  await menuAction(user, "提案助手");
  await user.type(await screen.findByLabelText("需要制作什么页面？"), "对客推介");
  await user.click(screen.getByRole("checkbox", { name: "对客使用" }));
  expect(await screen.findByRole("button", { name: "规划对客提案" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: "规划正式提案" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "导出" }));
  expect(within(await screen.findByRole("dialog", { name: "导出 Pitch" }))
    .getByRole("option", { name: "对客使用" })).toBeInTheDocument();
});

it("carries the picked building scope and brief into client planning under a wildcard grant", async () => {
  clientWildcard = true;
  clientWildcardOnly = true;
  workspaceBuildingLookup = true;
  templateCapabilities = ["building-profile"];
  promotionPlanBuilding = assetId;
  detail.workspace.context.period = "2026-Q3";
  const user = await enter();
  await menuAction(user, "工作台");
  await user.type(await screen.findByLabelText("你想制作什么？"), "旧的首页策划");
  await user.click(screen.getByRole("button", { name: "我的 Pitch" }));
  await user.click(await screen.findByRole("button", { name: /隔离测试 Pitch/ }));
  await user.click(screen.getByRole("button", { name: "数据" }));
  await user.click(screen.getByText("查找楼宇数据", { selector: "summary" }));
  await user.type(await screen.findByLabelText("搜索楼宇"), "工作台核对");
  await user.click(await screen.findByRole("button", { name: "工作台核对楼宇" }));
  await user.click(screen.getByText("楼宇资料页", { selector: "summary" }));
  await user.click(screen.getByRole("button", { name: "新建楼宇推介" }));
  const building = await screen.findByRole("dialog", { name: "新建楼宇推介" });
  await within(building).findByText("写字楼项目介绍");
  await user.click(within(building).getByRole("button", { name: "规划对客提案" }));
  const creation = await screen.findByRole("dialog", { name: "新建 Pitch" });
  expect(within(creation).getByLabelText("提案用途")).toHaveValue("client");
  await user.click(within(creation).getByRole("button", { name: "创建" }));
  const review = await screen.findByRole("dialog", { name: "核对对客提案" });
  await user.click(within(review).getByText("查看提案需求", { selector: "summary" }));
  expect(within(review).getByText("为所选楼宇制作项目推介")).toBeVisible();
  expect(within(review).queryByText("旧的首页策划")).not.toBeInTheDocument();
  expect(writes.find(action => action.action === "create")).toMatchObject({
    title: "为所选楼宇制作项目推介",
    scope: { organizationId: "test", region: "test", city: "test", businessLine: "test" },
    context: { buildingIds: [assetId], period: "2026-Q3" },
  });
});

it("keeps an unsaved draft on cancel and opens recovery only after confirmation when saving returns 403", async () => {
  const user = await enter();
  await user.type(screen.getByLabelText("页面标题"), "未保存编辑");
  revokedPage = true;
  await user.click(screen.getByRole("button", { name: "返回我的 Pitch" }));
  const reopen = async () => {
    await user.click(await screen.findByRole("button", { name: /隔离测试 Pitch/ }));
    return screen.findByRole("dialog", { name: "放弃未保存编辑并打开修复？" });
  };
  const confirmation = await reopen();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(confirmation).not.toBeInTheDocument());
  expect(screen.queryByText(sourceId)).not.toBeInTheDocument();
  const next = await reopen();
  expect(writes.filter(action => action.action === "save").at(-1)?.pages).toEqual(
    expect.arrayContaining([expect.objectContaining({ title: expect.stringContaining("未保存编辑") })]),
  );
  await user.click(within(next).getByRole("button", { name: "继续" }));
  expect(await screen.findByText(sourceId)).toBeVisible();
  expect(screen.queryByText("原稿已失去素材授权")).not.toBeInTheDocument();
});

it("does not carry an export popup requested by the assistant into the generated child", async () => {
  Object.assign(detail, { tasks: [{ id: sourceId, workflow: "proposal", state: "completed", source_project_id: proposalId }] });
  const user = await enter();
  await menuAction(user, "提案助手");
  await user.type(screen.getByLabelText("需要制作什么页面？"), "导出");
  await user.click(screen.getByText("更多页面与素材工具", { selector: "summary" }));
  await user.click(screen.getByRole("button", { name: "识别页面需求" }));
  await user.click(await screen.findByRole("button", { name: "打开导出" }));
  const dialog = await screen.findByRole("dialog", { name: "导出 Pitch" });
  expect(dialog).toBeVisible();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  await user.click(screen.getByRole("button", { name: "打开生成的提案" }));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "项目名称" })).toHaveValue("CBD 选址方案"));
  expect(screen.queryByRole("dialog", { name: "导出 Pitch" })).not.toBeInTheDocument();
});

it("opens the author's recovery view from a direct link and previews only the permitted page", async () => {
  const original = window.location.href;
  window.history.replaceState(null, "", `?project=${projectId}`);
  revokedPage = true;
  const user = userEvent.setup();
  try {
    render(<PitchWorkspace />);
    expect(await screen.findByText(sourceId)).toBeVisible();
    expect(screen.queryByText("原始正文")).not.toBeInTheDocument();
    expect(writes.some(action => action.action === "recovery_preview")).toBe(false);
    const picker = screen.getByLabelText("选择页面");
    await user.selectOptions(picker, pageId);
    await waitFor(() => expect(writes).toContainEqual({ action: "recovery_preview", projectId, expectedVersion: 1, slideId: pageId }));
    await user.selectOptions(picker, sourceId);
    await user.click(screen.getByRole("button", { name: "删除该页" }));
    await user.click(screen.getByRole("button", { name: "确认删除" }));
    expect(await screen.findByRole("textbox", { name: "项目名称" })).toHaveValue("隔离测试 Pitch");
    expect(writes).toContainEqual({ action: "recovery_repair", mode: "remove", projectId, expectedVersion: 1, slideId: sourceId });
  } finally {
    window.history.replaceState(null, "", original);
  }
});

it("retries a reopened proposal with its original ID and opens the completed child explicitly", async () => {
  const taskId = "99999999-9999-4999-8999-999999999999";
  proposalRetry = true;
  Object.assign(detail, { tasks: [{ id: taskId, workflow: "proposal", state: "failed", attempts: 1, error_code: "PITCH_WORKER_TIMEOUT" }] });
  const user = await enter();
  await user.click(screen.getByRole("button", { name: "重试生成" }));
  const completed = await screen.findByRole("button", { name: "打开生成的提案" });
  expect(writes.filter(action => action.action === "retry")).toEqual([{ action: "retry", projectId, taskId }]);
  expect(writes.some(action => action.action === "get" && action.projectId === proposalId)).toBe(false);
  await user.click(completed);
  await waitFor(() => expect(screen.getByRole("textbox", { name: "项目名称" })).toHaveValue("CBD 选址方案"));
});

it("recovers progress after a network failure without duplicating generation or losing the old page", async () => {
  Object.assign(detail, {
    tasks: [
      {
        id: "99999999-9999-4999-8999-999999999999",
        state: "processing",
        attempts: 1,
      },
    ],
  });
  failTaskPoll = true;
  const user = await enter();
  const retry = await screen.findByRole(
    "button",
    { name: "重新查询生成进度" },
    { timeout: 3000 },
  );
  expect(screen.getByLabelText("页面标题")).toHaveValue(
    initial().slides[0].content.title,
  );
  expect(
    screen.queryByRole("button", { name: "重试生成" }),
  ).not.toBeInTheDocument();
  const requested = Promise.withResolvers<AbortSignal | null | undefined>();
  const release = Promise.withResolvers<void>();
  beforeTaskPoll = signal => {
    requested.resolve(signal);
    return release.promise;
  };
  await user.click(retry);
  expect(screen.getByText("正在重新查询生成进度")).toBeVisible();
  expect(retry).toBeDisabled();
  await user.click(retry);
  const signal = await requested.promise;
  await user.click(retry);
  expect(signal?.aborted).toBe(false);
  expect(writes.filter((c) => c.action === "status")).toHaveLength(2);
  await act(async () => release.resolve());
  expect(retry).toBeEnabled();
  expect(screen.getByText("暂时无法读取生成进度")).toBeVisible();
  failTaskPoll = false;
  await user.click(retry);
  await screen.findByRole("button", { name: "重试生成" }, { timeout: 3000 });
  expect(writes.filter((c) => c.action === "start")).toHaveLength(0);
  expect(writes.filter((c) => c.action === "status")).toHaveLength(3);
});

it("keeps the old page until a completed generation can actually be read, then recovers without a second generation", async () => {
  Object.assign(detail, {
    tasks: [
      {
        id: "99999999-9999-4999-8999-999999999999",
        state: "processing",
        attempts: 1,
      },
    ],
  });
  failCompletedRead = true;
  completedTask = true;
  const user = await enter();
  const retry = await screen.findByRole(
    "button",
    { name: "重新查询生成进度" },
    { timeout: 3000 },
  );
  expect(screen.getByLabelText("页面标题")).toHaveValue(
    initial().slides[0].content.title,
  );
  expect(screen.getByRole("button", { name: "导出" })).toBeDisabled();
  expect(screen.getByText("页面已生成，暂时无法读取结果")).toBeVisible();
  expect(screen.queryByText("页面已生成，正在读取结果")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "取消生成" }),
  ).not.toBeInTheDocument();
  failCompletedRead = false;
  detail.slides[0].content.title = "已读取的实际新页面";
  await user.click(retry);
  await waitFor(() =>
    expect(screen.getByLabelText("页面标题")).toHaveValue("已读取的实际新页面"),
  );
  expect(screen.getByRole("button", { name: "导出" })).toBeEnabled();
  expect(writes.filter((c) => c.action === "start")).toHaveLength(0);
});

it("keeps category fields focused while editing and switching static filters", async () => {
  const user = userEvent.setup(),
    catalog: Catalog = {
      scopes: [
        {
          organizationId: "test",
          region: "test",
          city: "test",
          businessLine: "test",
          canGenerate: true,
          canMaintain: true,
          canAdmin: true,
          canClientExport: false,
        },
      ],
      categories: [],
      themes: [],
    };
  render(
    <Manager
      call={(async () => ({ items: [], next: null })) as Call}
      catalog={catalog}
      session={
        {
          user: { id: state.id },
          session: { user: { id: state.id } },
        } as AuthSessionResult
      }
      onProject={async () => {}}
    />,
  );
  await user.click(screen.getByRole("button", { name: "分类与主题" }));
  const field = screen.getByLabelText("分类名称"),
    code = screen.getByLabelText("稳定标识");
  await user.type(field, "团队内容");
  expect(field).toHaveFocus();
  await user.type(code, "team-new");
  expect(code).toHaveFocus();
  fireEvent.compositionStart(field);
  fireEvent.change(field, { target: { value: "企业素材" } });
  fireEvent.compositionEnd(field);
  expect(screen.getByLabelText("分类名称")).toBe(field);
});

it("updates the project URL on open and clears it on returning to the list", async () => {
  window.history.replaceState(null, "", "?keep=yes");
  const user = await enter();
  expect(new URLSearchParams(location.search).get("project")).toBe(projectId);
  expect(new URLSearchParams(location.search).get("keep")).toBe("yes");
  cleanup();
  render(<PitchWorkspace />);
  await screen.findByLabelText("页面标题");
  await user.click(screen.getByRole("button", { name: "返回我的 Pitch" }));
  await screen.findByRole("button", { name: /隔离测试 Pitch/ });
  expect(new URLSearchParams(location.search).has("project")).toBe(false);
  expect(new URLSearchParams(location.search).get("keep")).toBe("yes");
});

it("keeps an unconfirmed handoff after refresh, isolates accounts and clears after cancel", async () => {
  const previousId = state.id;
  const hash = "#add-to-pitch=" + encodeURIComponent(JSON.stringify({ source: { kind: "buildings", buildingIds: [assetId] } }));
  window.history.replaceState(null, "", hash);
  try {
    const first = render(<PitchWorkspace />);
    await screen.findByRole("dialog", { name: "加入 Pitch" });
    expect(location.hash).toBe("");
    first.unmount();
    state.id = "99999999-9999-4999-8999-999999999999";
    const other = render(<PitchWorkspace />);
    await screen.findByRole("button", { name: "我的 Pitch" });
    expect(screen.queryByRole("dialog", { name: "加入 Pitch" })).not.toBeInTheDocument();
    other.unmount();
    state.id = previousId;
    const resumed = render(<PitchWorkspace />);
    const dialog = await screen.findByRole("dialog", { name: "加入 Pitch" });
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    resumed.unmount();
    render(<PitchWorkspace />);
    await screen.findByRole("button", { name: "我的 Pitch" });
    expect(screen.queryByRole("dialog", { name: "加入 Pitch" })).not.toBeInTheDocument();
  } finally {
    state.id = previousId;
  }
});

it("loads a linked project during a preferences failure and offers a local retry", async () => {
  window.history.replaceState(null, "", `?project=${projectId}`);
  const fetcher = vi.mocked(fetch);
  const base = fetcher.getMockImplementation()!;
  let preferenceReads = 0;
  fetcher.mockImplementation((url, init) => {
    if (String(url).includes("action=preferences") && ++preferenceReads === 1)
      return Promise.reject(new Error("偏好暂时不可用"));
    return base(url, init);
  });
  render(<PitchWorkspace />);
  await screen.findByLabelText("页面标题");
  const retry = await screen.findByRole("button", { name: /^重试$/ });
  await userEvent.click(retry);
  await waitFor(() => expect(retry).not.toBeInTheDocument());
  expect(preferenceReads).toBe(2);
  expect(writes.filter(entry => entry.action === "get")).toHaveLength(1);
  expect(screen.getByLabelText("页面标题")).toBeVisible();
});

it.each([
  ["catalog", 403, "当前账号没有使用 PPT Studio 的权限"],
  ["catalog", 401, "登录已失效"],
  ["preferences", 403, "当前账号没有使用 PPT Studio 的权限"],
] as const)("旧版 %s 拒绝时保留访问状态和返回入口", async (action, status, message) => {
  const fetcher = vi.mocked(fetch);
  const base = fetcher.getMockImplementation()!;
  fetcher.mockImplementation((url, init) =>
    new URL(String(url), window.location.origin).searchParams.get("action") === action
      ? Promise.resolve(new Response(null, { status }))
      : base(url, init));
  render(<PitchWorkspace />);
  expect(await screen.findByRole("alert")).toHaveTextContent(message);
  expect(screen.getByRole("link", { name: "返回首页" })).toHaveAttribute("href", "/");
  expect(screen.queryByText(/工作台设置未能加载|功能暂时不可用/)).not.toBeInTheDocument();
});
