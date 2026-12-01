import { createHash, webcrypto } from "node:crypto";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { readPitchHandoff } from "../PitchHandoffLink";
import { HandoffReview } from "./HandoffReview";
import { ProposalPreview } from "./ProposalPreview";
import { WorkspaceError, type Call } from "./client";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const id = "11111111-1111-4111-8111-111111111111";
const buildingId = "22222222-2222-4222-8222-222222222222";
const secondBuildingId = "33333333-3333-4333-8333-333333333333";
const newId = "44444444-4444-4444-8444-444444444444";
const fingerprint = "f".repeat(64);
const scope = { organizationId: "test", region: "北京", city: "北京", businessLine: "office" };

it("uses the actual proposal review and reuses the generation task after a lost response", async () => {
  const user = userEvent.setup();
  const requests: Record<string, unknown>[] = [];
  let fail = true;
  const call = vi.fn(async (request: Record<string, unknown>) => {
    requests.push(request);
    if (request.action === "proposal_plan") {
      return { status: "ready", plan: { id, title: "CBD 写字楼选址", version: 1, contextFingerprint: fingerprint,
        slides: [{ id: newId, title: "办公楼宇对比" }], gaps: [{ pageKind: "visuals", reason: "没有可披露照片。" }] },
        brief: { city: "北京", submarkets: ["CBD"], period: "2026-Q3", buildingIds: [buildingId] },
        selection: "explicit" };
    }
    if (fail) { fail = false; throw new Error("响应中断"); }
    return { taskId: (request.confirmation as { taskId: string }).taskId, projectId: newId, state: "completed" };
  }) as unknown as Call;
  const onGenerated = vi.fn(async () => {});
  const question = "制作CBD五个甲级写字楼的选址对比。";
  render(<ProposalPreview call={call} projectId={id} projectVersion={2} question={question}
    city="北京" language="zh" period="2026-Q3" buildingIds={[buildingId]}
    initialQuestion={question} disabled={false} onGenerated={onGenerated} />);
  await screen.findByText("办公楼宇对比", {}, { timeout: 5000 });
  expect(requests).toHaveLength(1);
  await user.click(screen.getByRole("button", { name: "确认并生成 Pitch" }));
  await screen.findByText("响应中断");
  await user.click(screen.getByRole("button", { name: "重新查询或继续生成" }));
  await waitFor(() => expect(onGenerated).toHaveBeenCalledWith(newId));
  expect(requests[2]).toEqual(requests[1]);
  expect(requests[1]).toEqual({ action: "proposal_generate", confirmation: expect.objectContaining({
    projectId: id, expectedVersion: 2, planId: id, contextFingerprint: fingerprint, request: requests[0].input,
  }) });
});

it("shows the shortlist basis and replans a hard limit only after the user edits it", async () => {
  const user = userEvent.setup();
  const question = "CBD 办公选址，约 500 ㎡，月基础租金不得超过 5 万元";
  const revised = "CBD 办公选址，约 500 ㎡，月基础租金不得超过 6 万元";
  const unit = { label: "1201", asOf: "2026-11-24", sourceLabel: "业主销控", sourceVersion: "inventory/2",
    sourceRow: "1201", areaSqm: 500, quoteLabel: "月基础租金 55,000 元", budget: 55000, areaDelta: 0, budgetDelta: 5000 };
  const call = vi.fn(async ({ action, input }: { action: string; input: { question: string } }) => {
    if (action !== "proposal_plan") throw new Error("Unexpected write");
    if (input.question === question) return {
      status: "clarification", message: "当前硬上限内无可核验候选。", selectionShortfall: 2,
      candidateReviews: [{ id: buildingId, name: "甲座", explicit: false, status: "outside", tier: null,
        reason: "月基础租金 55,000 元，超过预算 5,000 元 · 业主销控 · 截至 2026-11-24", unit }],
    };
    expect(input.question).toBe(revised);
    return { status: "ready", plan: { id, title: "CBD 办公选址", version: 1, contextFingerprint: fingerprint,
      slides: [{ id: newId, title: "楼宇对比" }], gaps: [] },
      brief: { city: "北京", submarkets: ["CBD"], period: "2026-Q3", buildingIds: [buildingId, secondBuildingId] },
      selection: "scoped-sample", candidateReviews: [
        { id: buildingId, name: "甲座", explicit: false, status: "exact", tier: 0,
          reason: "月基础租金 55,000 元，预算以内。", unit: { ...unit, budgetDelta: 0 } },
        { id: secondBuildingId, name: "乙座", explicit: false, status: "relaxed", tier: 5,
          reason: "同一单元 520 ㎡，超出目标面积 20 ㎡。", unit: { ...unit, areaSqm: 520, areaDelta: 20, budgetDelta: 0 } },
      ] };
  });
  render(<ProposalPreview call={call as unknown as Call} projectId={id} projectVersion={2} question={question}
    city="北京" language="zh" period="2026-Q3" buildingIds={[]}
    initialQuestion={question} disabled={false} onGenerated={vi.fn()} />);
  await screen.findByText("当前硬上限内无可核验候选。");
  expect(screen.getByText(/超出要求/)).toBeVisible();
  expect(screen.getByText("月基础租金 55,000 元，超过预算 5,000 元 · 业主销控 · 截至 2026-11-24")).toBeVisible();
  expect(screen.getByText("符合筛选规则的候选少 2 栋。")).toBeVisible();
  expect(screen.queryByRole("button", { name: "确认并生成 Pitch" })).not.toBeInTheDocument();
  await user.click(screen.getByText("修改选址需求"));
  const request = screen.getByRole("textbox", { name: "选址需求" });
  await user.clear(request);
  await user.type(request, revised);
  expect(call).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("button", { name: "按修改后的需求核对" }));
  expect(await screen.findByText(/精确匹配/)).toBeVisible();
  expect(screen.getByText(/放宽备选 · 5% 放宽/)).toBeVisible();
  expect(screen.getByRole("button", { name: "确认并生成 Pitch" })).toBeEnabled();
  expect(call).toHaveBeenCalledTimes(2);
});

it("keeps the handoff quarter focused while projects load and confirms the reviewed selection once", async () => {
  const user = userEvent.setup();
  const source = { kind: "buildings" as const, buildingIds: [buildingId, secondBuildingId] };
  const transfer = JSON.stringify({ source, period: "2026-Q3", ignored: "client content" });
  const item = readPitchHandoff("#add-to-pitch=" + encodeURIComponent(transfer));
  expect(item).toEqual({ source, period: "2026-Q3" });
  const requests: Record<string, unknown>[] = [];
  let finishList!: (reply: { items: { id: string; title: string }[] }) => void;
  const projectList = new Promise<{ items: { id: string; title: string }[] }>(resolve => { finishList = resolve; });
  let scopeMatches = false;
  const call = vi.fn(async (request: Record<string, unknown>) => {
    requests.push(request);
    if (request.action === "list") return projectList;
    if (request.action === "review_handoff") return {
      status: "ready", fingerprint, period: "2026-Q3", submarkets: [], buildingIds: scopeMatches ? source.buildingIds : [buildingId],
      binding: { dataAsOf: "2026-09-30" }, pages: [{ title: "已选楼宇对比", sources: [{ label: "正式季度数据" }] }],
    };
    return { state: "queued" };
  }) as unknown as Call;
  const onOpen = vi.fn(async () => {});
  const onClose = vi.fn();
  const onPlanBuilding = vi.fn();
  render(<HandoffReview source={item!} call={call} grants={[scope]}
    theme={{ id: "colliers-default-v1", current_version: 2 }} buildingProposals={{ scenarios: ["building-promotion"], open: onPlanBuilding }} onOpen={onOpen} onClose={onClose} />);
  expect(screen.queryByRole("button", { name: "新建楼宇推介" })).not.toBeInTheDocument();
  const quarter = screen.getByLabelText("正式季度");
  await user.clear(quarter);
  await user.type(quarter, "2026-Q");
  finishList({ items: [{ id: newId, title: "已存项目" }] });
  await screen.findByRole("option", { name: "已存项目" });
  expect(quarter).toHaveFocus();
  expect(quarter).toHaveValue("2026-Q");
  expect(screen.getByRole("button", { name: "核对来源" })).toBeDisabled();
  await user.keyboard("3");
  expect(quarter).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "核对来源" }));
  await screen.findByText("返回的范围或季度与所选来源不一致，请重新核对。");
  expect(screen.queryByRole("button", { name: "确认并创建" })).not.toBeInTheDocument();
  scopeMatches = true;
  await user.click(screen.getByRole("button", { name: "核对来源" }));
  expect(await screen.findByText("正式季度数据")).toBeInTheDocument();
  expect(requests.find(entry => entry.action === "review_handoff")).toEqual({ action: "review_handoff", handoff: { source, period: "2026-Q3" } });
  expect(requests.some(entry => entry.action === "add_to_pitch")).toBe(false);
  await user.click(screen.getByRole("button", { name: "确认并创建" }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(requests.filter(entry => entry.action === "add_to_pitch")).toHaveLength(1);
  const command = requests.find(entry => entry.action === "add_to_pitch")!;
  expect(command).toEqual({ action: "add_to_pitch", fingerprint, taskId: expect.any(String), handoff: { source, period: "2026-Q3" },
    target: { mode: "create", title: "已选楼宇对比", projectId: expect.any(String), scope,
      themeId: "colliers-default-v1", themeVersion: 2 } });
  expect(onOpen).toHaveBeenCalledWith((command.target as { projectId: string }).projectId);
});

it("carries the exact building and formal quarter from a single-building handoff to promotion planning", async () => {
  const user = userEvent.setup();
  const source = readPitchHandoff("#add-to-pitch=" + encodeURIComponent(JSON.stringify({
    source: { kind: "buildings", buildingIds: [buildingId] }, period: "2026-Q2", language: "en",
  })))!;
  const call = vi.fn(async () => ({ items: [{ id, title: "现有项目", city: scope.city }] }));
  const onPlanBuilding = vi.fn();
  render(<HandoffReview source={source} call={call as unknown as Call} grants={[scope]}
    theme={{ id: "colliers-default-v1", current_version: 2 }} buildingProposals={{ scenarios: ["building-promotion"], open: onPlanBuilding }} onOpen={vi.fn()} onClose={vi.fn()} />);
  await screen.findByRole("option", { name: "现有项目" });
  await user.selectOptions(screen.getByLabelText("目标项目"), id);
  expect(screen.queryByRole("button", { name: "新建楼宇推介" })).not.toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText("目标项目"), "");
  await user.click(screen.getByRole("button", { name: "新建楼宇推介" }));
  expect(onPlanBuilding).toHaveBeenCalledExactlyOnceWith({ buildingIds: [buildingId], scenario: "building-promotion", scope, period: "2026-Q2", language: "en" });
  expect(call).toHaveBeenCalledExactlyOnceWith({ action: "list", filter: "active" }, false, "workspace", expect.any(AbortSignal));
});

it("prevents confirming a lease handoff when the returned dataset or dates differ from the source", async () => {
  const user = userEvent.setup();
  const source = { kind: "lease-search", dataset: "history", from: "2026-04-01", to: "2026-06-30",
    buildingIds: [buildingId], submarkets: [], view: "transactions", direction: "desc" } as const;
  let sameDataset = false;
  const call = vi.fn(async (request: Record<string, unknown>) => {
    if (request.action === "list") return { items: [] };
    return {
      status: "ready", fingerprint, period: "", buildingIds: [buildingId], submarkets: [],
      binding: { dataAsOf: source.to }, parameters: { templateId: "lease-representatives", chart: "table", measure: "count",
        from: source.from, to: source.to, leaseSource: sameDataset ? source.dataset : "combined", direction: source.direction },
      pages: [{ title: "历史成交", sources: [{ label: "获权来源" }] }],
    };
  }) as unknown as Call;
  render(<HandoffReview source={{ source: { ...source, buildingIds: [buildingId], submarkets: [] } }} call={call} grants={[scope]}
    theme={{ id: "colliers-default-v1", current_version: 2 }} onOpen={vi.fn()} onClose={vi.fn()} />);
  await user.click(screen.getByRole("button", { name: "核对来源" }));
  await screen.findByText("返回的成交日期、来源或统计口径与所选条件不一致，请重新核对。");
  expect(screen.queryByRole("button", { name: "确认并创建" })).not.toBeInTheDocument();
  sameDataset = true;
  await user.click(screen.getByRole("button", { name: "核对来源" }));
  expect(await screen.findByRole("button", { name: "确认并创建" })).toBeEnabled();
});

it("verifies a trusted analysis against its archived quarter without sending a period override", async () => {
  const user = userEvent.setup();
  const source = { kind: "analysis-result", id } as const;
  let period = "2026-Q3";
  const call = vi.fn(async (request: Record<string, unknown>) => {
    if (request.action === "list") return { items: [] };
    if (request.action === "review_handoff") return {
      status: "ready", fingerprint, period, buildingIds: [], submarkets: ["CBD"],
      binding: { dataAsOf: "2026-06-30" },
      pages: [{ title: "子市场正式分析", sources: [{ label: "归档结果的获权来源" }] }],
    };
    return { state: "queued" };
  });
  const onOpen = vi.fn(async () => {});
  render(<HandoffReview source={{ source, period: "2026-Q2" }} call={call as unknown as Call} grants={[scope]}
    theme={{ id: "colliers-default-v1", current_version: 2 }} onOpen={onOpen} onClose={() => {}} />);
  expect(screen.getByText("2026-Q2")).toBeInTheDocument();
  expect(screen.queryByLabelText("正式季度")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "核对来源" }));
  await screen.findByText("返回的范围或季度与所选来源不一致，请重新核对。");
  period = "2026-Q2";
  await user.click(screen.getByRole("button", { name: "核对来源" }));
  await screen.findByText("归档结果的获权来源");
  await user.click(screen.getByRole("button", { name: "确认并创建" }));
  await waitFor(() => expect(onOpen).toHaveBeenCalledTimes(1));
  const commands = call.mock.calls.map(([command]) => command);
  expect(commands.filter(command => command.action === "review_handoff")).toEqual([
    { action: "review_handoff", handoff: { source } }, { action: "review_handoff", handoff: { source } },
  ]);
  expect(commands.find(command => command.action === "add_to_pitch")?.handoff).toEqual({ source });
});

it("reviews the historical stacking selection with its observed date and confirmed city", async () => {
  const user = userEvent.setup();
  const source = { kind: "stacking-plan" as const, buildingId, selection: { towerIds: [secondBuildingId] } };
  const call = vi.fn(async (input: Record<string, unknown>) => {
    if (input.action === "list") return { items: [] };
    if (input.action === "review_handoff") return {
      status: "ready", period: "", sourceCity: "北京", stackingSource: source, fingerprint, submarkets: [], buildingIds: [buildingId],
      binding: { dataAsOf: null, disclosure: "restricted", observedOn: "2026-09-30" },
      pages: [{ title: "A 座历史堆叠图", sources: [{ label: "受限历史来源" }] }],
    };
    return { state: "queued" };
  });
  const onOpen = vi.fn(async () => {});
  render(<HandoffReview source={{ source, language: "zh" }} call={call as unknown as Call}
    grants={[{ ...scope, city: "上海" }, scope]} theme={{ id: "colliers-default-v1", current_version: 2 }} onOpen={onOpen} onClose={() => {}} />);
  expect(screen.queryByLabelText("正式季度")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "核对来源" }));
  expect(await screen.findByText("来源日期待确认 · 观察日期 2026-09-30 · 受限来源")).toBeInTheDocument();
  expect(screen.getByRole("option", { name: "上海 · office" })).toBeDisabled();
  expect(screen.getByLabelText("所属区域")).toHaveValue("1");
  await user.click(screen.getByRole("button", { name: "确认并创建" }));
  await waitFor(() => expect(onOpen).toHaveBeenCalledTimes(1));
  const sent = call.mock.calls.filter(([command]) => command.action !== "list").map(([command]) => command);
  expect(sent[0]).toEqual({ action: "review_handoff", handoff: { source, language: "zh" } });
  expect(sent[1]).toMatchObject({ action: "add_to_pitch", handoff: { source, language: "zh" }, fingerprint,
    target: { mode: "create", scope } });
});

it("keeps the pinned analysis result and shows both original quarters before applying", async () => {
  const user = userEvent.setup();
  const source = { kind: "analysis-result", id, resultId: newId } as const;
  let returned = secondBuildingId;
  const call = vi.fn(async (request: Record<string, unknown>) => {
    if (request.action === "list") return { items: [] };
    if (request.action === "review_handoff") return {
      status: "ready", fingerprint, period: "2026-Q3", buildingIds: [], submarkets: ["CBD"],
      binding: { dataAsOf: "2026-09-30" },
      parameters: { analysisResult: { requestId: id, resultId: returned, plan: {
        operation: "compare", base: { year: 2026, quarter: 2 }, current: { year: 2026, quarter: 3 },
      } } },
      pages: [{ title: "跨季比较", sources: [{ label: "已授权分析" }] }],
    };
    return { state: "queued" };
  });
  const onOpen = vi.fn(async () => {});
  render(<HandoffReview source={{ source, period: "2026-Q3" }} call={call as unknown as Call} grants={[scope]}
    theme={{ id: "colliers-default-v1", current_version: 2 }} onOpen={onOpen} onClose={() => {}} />);
  await user.click(screen.getByRole("button", { name: "核对来源" }));
  await screen.findByText("返回的归档与所选分析结果不一致，请重新打开分析结果。");
  expect(screen.queryByRole("button", { name: "确认并创建" })).not.toBeInTheDocument();
  returned = newId;
  await user.click(screen.getByRole("button", { name: "核对来源" }));
  await screen.findByText(/2026-Q2 至 2026-Q3/);
  await user.click(screen.getByRole("button", { name: "确认并创建" }));
  await waitFor(() => expect(onOpen).toHaveBeenCalledTimes(1));
  const commands = call.mock.calls.map(([command]) => command);
  expect(commands.filter(command => command.action === "review_handoff")).toEqual([
    { action: "review_handoff", handoff: { source } }, { action: "review_handoff", handoff: { source } },
  ]);
  expect(commands.find(command => command.action === "add_to_pitch")?.handoff).toEqual({ source });
});

it("uses the research edition's fixed quarter and confirms only the reviewed Beijing sample", async () => {
  const user = userEvent.setup();
  const source = { kind: "quarterly-research", edition: "2026Q2" } as const;
  const hash = (input: object) => "#add-to-pitch=" + encodeURIComponent(JSON.stringify(input));
  const item = readPitchHandoff(hash({ source }));
  expect(item).toEqual({ source });
  expect(readPitchHandoff(hash({ source, period: "2026-Q3" }))).toBeNull();
  expect(readPitchHandoff(hash({ source: { ...source, edition: "2026Q4" } }))).toBeNull();
  let period = "2026-Q3";
  const call = vi.fn(async (input: Record<string, unknown>) => {
    if (input.action === "list") return { items: [
      { id, city: "上海", title: "上海选址" }, { id: newId, city: "北京", title: "北京写字楼" },
    ] };
    if (input.action === "review_handoff") return {
      status: "ready", period, sourceCity: "北京", fingerprint, submarkets: [], buildingIds: [],
      binding: { dataAsOf: "2026-06-30" },
      pages: [{ title: "北京甲级写字楼季度指标", sources: [{ label: "获权跟踪样本来源" }] }],
    };
    return { state: "queued" };
  });
  const onOpen = vi.fn(async () => {});
  render(<HandoffReview source={item!} call={call as unknown as Call}
    grants={[{ ...scope, city: "上海" }, scope]} theme={{ id: "colliers-default-v1", current_version: 2 }}
    onOpen={onOpen} onClose={() => {}} />);
  await screen.findByRole("option", { name: "北京写字楼" });
  expect(screen.queryByRole("option", { name: "上海选址" })).not.toBeInTheDocument();
  expect(screen.getByLabelText("所属区域")).toHaveValue("1");
  expect(screen.queryByLabelText("正式季度")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "核对来源" }));
  await screen.findByText("返回的季度研究范围与所选版次不一致，请重新核对。");
  expect(screen.queryByRole("button", { name: "确认并创建" })).not.toBeInTheDocument();

  period = "2026-Q2";
  await user.click(screen.getByRole("button", { name: "核对来源" }));
  expect(await screen.findByText("获权跟踪样本来源")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "确认并创建" }));
  await waitFor(() => expect(onOpen).toHaveBeenCalledTimes(1));
  const commands = call.mock.calls.map(([command]) => command);
  expect(commands.filter(command => command.action === "review_handoff")).toEqual([
    { action: "review_handoff", handoff: { source } }, { action: "review_handoff", handoff: { source } },
  ]);
  expect(commands.find(command => command.action === "add_to_pitch")).toMatchObject({
    handoff: { source }, fingerprint, target: { mode: "create", scope },
  });
});

it("rechecks the same home project version when confirming a newly reviewed plan", async () => {
  const user = userEvent.setup();
  let version = 1;
  const createProject = vi.fn(async ({ id }: { id: string }) => ({ id, version }));
  const onGenerated = vi.fn(async () => {});
  const call = vi.fn(async (entry: Record<string, unknown>) => {
    if (entry.action === "proposal_plan") {
      return { status: "ready", selection: "explicit",
        plan: { id, title: "楼宇推介", version: 1, contextFingerprint: fingerprint,
          slides: [{ id: newId, title: "楼宇概况" }], gaps: [] },
        brief: { city: "北京", submarkets: [], period: "2026-Q3", buildingIds: [buildingId] } };
    }
    const confirmation = entry.confirmation as { taskId: string; expectedVersion: number };
    if (confirmation.expectedVersion === 1) {
      version = 2;
      throw new WorkspaceError("项目版本已变化。", 409);
    }
    return { taskId: confirmation.taskId, projectId: newId, state: "completed" };
  }) as unknown as Call;
  render(<ProposalPreview call={call} question="为五矿广场制作项目推介" language="zh" period=""
    buildingIds={[]} createProject={createProject} disabled={false} onGenerated={onGenerated} />);
  for (let attempt = 0; attempt < 2; attempt++) {
    await user.click(screen.getByRole("button", { name: "规划正式提案" }));
    await user.click(await screen.findByRole("button", { name: "确认并生成 Pitch" }));
    if (attempt === 0) await screen.findByText("项目或资料已更新，请重新规划正式提案。");
  }
  await waitFor(() => expect(onGenerated).toHaveBeenCalledWith(newId));
  expect(createProject).toHaveBeenCalledTimes(2);
  expect(createProject.mock.calls[1][0].id).toBe(createProject.mock.calls[0][0].id);
  expect(createProject).toHaveBeenLastCalledWith(expect.objectContaining({ buildingIds: [buildingId] }));
});

it("preserves only requested building IDs in the newly created parent of a ranked shortlist", async () => {
  const user = userEvent.setup();
  const createProject = vi.fn(async ({ id }: { id: string }) => ({ id, version: 1 }));
  const onGenerated = vi.fn(async () => {});
  const call = vi.fn(async (entry: Record<string, unknown>) => {
    if (entry.action === "proposal_plan") return {
      status: "ready", selection: "scoped-sample",
      plan: { id, title: "办公选址", version: 1, contextFingerprint: fingerprint,
        slides: [{ id: newId, title: "楼宇对比" }], gaps: [] },
      brief: { city: "北京", submarkets: ["CBD"], period: "2026-Q3", buildingIds: [buildingId, secondBuildingId] },
      candidateReviews: [
        { id: buildingId, name: "甲座", explicit: true, status: "reference", tier: null, reason: "季度参考" },
        { id: secondBuildingId, name: "乙座", explicit: false, status: "exact", tier: 0, reason: "核验面积及预算" },
      ],
    };
    const confirmation = entry.confirmation as { taskId: string; projectId: string; request: { buildingIds: string[] } };
    expect(confirmation.request.buildingIds).toEqual([buildingId]);
    return { taskId: confirmation.taskId, projectId: newId, state: "completed" };
  }) as unknown as Call;
  render(<ProposalPreview call={call} question="北京 CBD 办公选址，约 500 ㎡" language="zh" period="2026-Q3"
    buildingIds={[buildingId]} createProject={createProject} disabled={false} onGenerated={onGenerated} />);
  await user.click(screen.getByRole("button", { name: "规划正式提案" }));
  await user.click(await screen.findByRole("button", { name: "确认并生成 Pitch" }));
  await waitFor(() => expect(onGenerated).toHaveBeenCalledWith(newId));
  expect(createProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ buildingIds: [buildingId] }));
});

it("follows the original task automatically and resumes after an interrupted progress request", async () => {
  const user = userEvent.setup();
  const interpretationReceipt = "reviewed-slots." + "r".repeat(43);
  const confirmations: { taskId: string; interpretationReceipt?: string }[] = [];
  const onGenerated = vi.fn(async () => {});
  const call = vi.fn(async (entry: Record<string, unknown>) => {
    if (entry.action === "proposal_plan") {
      return { status: "ready", selection: "none", interpretationReceipt,
        plan: { id, title: "季度市场报告", version: 1, contextFingerprint: fingerprint,
          slides: [{ id: newId, title: "北京市场" }], gaps: [] },
        brief: { city: "北京", submarkets: [], period: "2026-Q3", buildingIds: [] } };
    }
    const confirmation = entry.confirmation as (typeof confirmations)[number];
    confirmations.push(confirmation);
    if (confirmations.length === 2) throw new Error("进度查询中断");
    const state = ["queued", null, "running", "cancelled", "completed"][confirmations.length - 1];
    return { taskId: confirmation.taskId, state, ...(state === "completed" ? { projectId: newId } : {}) };
  }) as unknown as Call;
  render(<ProposalPreview call={call} projectId={id} projectVersion={1} question="北京季度写字楼市场报告"
    language="zh" period="" buildingIds={[]} disabled={false} onGenerated={onGenerated} />);
  await user.click(screen.getByRole("button", { name: "规划正式提案" }));
  await user.click(await screen.findByRole("button", { name: "确认并生成 Pitch" }));
  await screen.findByText("等待生成提案…");
  await screen.findByText("进度查询中断", {}, { timeout: 4000 });
  expect(confirmations).toHaveLength(2);
  await user.click(screen.getByRole("button", { name: "重新查询生成进度" }));
  await screen.findByText("正在生成提案…", {}, { timeout: 4000 });
  await screen.findByText("生成已取消。可以重新生成。", {}, { timeout: 4000 });
  expect(confirmations[0].interpretationReceipt).toBe(interpretationReceipt);
  expect(confirmations).toEqual(Array(4).fill(confirmations[0]));
  expect(onGenerated).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "确认并生成 Pitch" }));
  await waitFor(() => expect(onGenerated).toHaveBeenCalledWith(newId));
  expect(confirmations[4].taskId).not.toBe(confirmations[0].taskId);
}, 15000);

it("retries the same failed proposal task and opens its completed child", async () => {
  const user = userEvent.setup();
  const onGenerated = vi.fn(async () => {});
  let originalTaskId: string | undefined;
  let retried = false;
  const call = vi.fn(async (entry: Record<string, unknown>, _write?: boolean, endpoint?: string) => {
    if (entry.action === "proposal_plan") return {
      status: "ready", selection: "none",
      plan: { id, title: "季度市场报告", version: 1, contextFingerprint: fingerprint,
        slides: [{ id: newId, title: "北京市场" }], gaps: [] },
      brief: { city: "北京", submarkets: [], period: "2026-Q3", buildingIds: [] },
    };
    if (entry.action === "retry") {
      expect(endpoint).toBe("workspace");
      expect(entry).toEqual({ action: "retry", taskId: originalTaskId, projectId: id });
      retried = true;
      return { state: "queued" };
    }
    const { taskId } = entry.confirmation as { taskId: string };
    originalTaskId ??= taskId;
    expect(taskId).toBe(originalTaskId);
    return retried ? { taskId, projectId: newId, state: "completed" } : { taskId, state: "failed", attempts: 1 };
  }) as unknown as Call;
  render(<ProposalPreview call={call} projectId={id} projectVersion={1} question="北京季度写字楼市场报告"
    language="zh" period="" buildingIds={[]} disabled={false} onGenerated={onGenerated} />);
  await user.click(screen.getByRole("button", { name: "规划正式提案" }));
  await user.click(await screen.findByRole("button", { name: "确认并生成 Pitch" }));
  await user.click(await screen.findByRole("button", { name: "重试生成" }));
  await waitFor(() => expect(onGenerated).toHaveBeenCalledWith(newId));
});

it("reviews actual page details, preserves the cover, and retries the same ordered selection", async () => {
  vi.stubGlobal("crypto", webcrypto);
  const user = userEvent.setup();
  const paginationFingerprint = "e".repeat(64);
  const source = { label: "正式季度库", asOf: "2026-09-30" };
  const page = { pageKind: "profile", layoutId: "data-table", summary: "对照正式报告期内的楼宇数据。", formalEvidence: true,
    sources: [source], photos: [], elements: [{ kind: "table", x: .05, y: .2, width: .9, height: .65 }] };
  const confirmed: unknown[] = [];
  const onGenerated = vi.fn(async () => {});
  const call = vi.fn(async (entry: Record<string, unknown>, _write?: boolean, endpoint?: string) => {
    if (entry.action === "proposal_plan") return {
      status: "ready", selection: "explicit",
      plan: { id, title: "办公选址", version: 1, contextFingerprint: fingerprint,
        slides: [{ id: newId, title: "选址对比" }], gaps: [] },
      brief: { city: "北京", submarkets: ["CBD"], period: "2026-Q3", buildingIds: [] },
      pageReview: { paginationFingerprint, pages: [
        { ...page, key: "page-01", title: "项目封面", layoutId: "cover", sources: [], formalEvidence: undefined, lockedReason: "封面用于标识提案" },
        { ...page, key: "page-02", title: "楼宇参数" },
        { ...page, key: "page-03", title: "指标口径", summary: "交代样本覆盖范围。" },
      ] },
    };
    if (entry.action === "retry") {
      expect(endpoint).toBe("workspace");
      expect(entry).toMatchObject({ action: "retry", taskId: (confirmed[0] as { taskId: string }).taskId, projectId: id });
      return { state: "queued" };
    }
    confirmed.push(entry.confirmation);
    const { taskId } = entry.confirmation as { taskId: string };
    return confirmed.length === 1 ? { taskId, state: "failed", attempts: 1 } : { taskId, state: "completed", projectId: newId };
  }) as unknown as Call;
  render(<ProposalPreview call={call} projectId={id} projectVersion={1} question="制作办公选址方案"
    language="zh" period="2026-Q3" buildingIds={[]} disabled={false} onGenerated={onGenerated} />);
  await user.click(screen.getByRole("button", { name: "规划正式提案" }));
  const cover = await screen.findByRole("checkbox", { name: "项目封面" });
  const profile = screen.getByRole("checkbox", { name: "楼宇参数" });
  const methodology = screen.getByRole("checkbox", { name: "指标口径" });
  expect(cover).toBeChecked();
  expect(cover).toBeDisabled();
  expect(cover).toHaveAccessibleDescription(/封面用于标识提案/);
  expect(screen.getAllByText("数据表格")).toHaveLength(2);
  expect(screen.queryByText("正式季度库 · 2026-09-30")).not.toBeInTheDocument();
  await user.click(screen.getAllByText("数据来源")[0]);
  expect(await screen.findByText("正式季度库 · 2026-09-30")).toBeVisible();
  await user.click(profile);
  expect(profile).not.toBeChecked();
  expect(screen.getByText("已选 2 / 3 页")).toBeInTheDocument();
  await user.click(methodology);
  expect(screen.getByText("至少保留一页带正式来源的内容。")).toBeVisible();
  expect(screen.getByRole("button", { name: "确认并生成 Pitch" })).toBeDisabled();
  await user.click(methodology);
  await user.click(screen.getByRole("button", { name: "确认并生成 Pitch" }));
  const retry = await screen.findByRole("button", { name: "重试生成" });
  expect(methodology).toBeChecked();
  expect(methodology).toBeDisabled();
  expect(profile).toBeDisabled();
  const pageKeys = ["page-01", "page-03"];
  const selectionFingerprint = createHash("sha256").update(JSON.stringify(["pitch-proposal-pages/1", paginationFingerprint, pageKeys])).digest("hex");
  expect(confirmed[0]).toMatchObject({ pageSelection: { paginationFingerprint, pageKeys, selectionFingerprint } });
  await user.click(retry);
  await waitFor(() => expect(onGenerated).toHaveBeenCalledWith(newId));
  expect(confirmed[1]).toEqual(confirmed[0]);
});
