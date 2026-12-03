import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import { layoutFixture } from "@/src/lib/pitch/fixtures/layouts";
import { workspaceCommandSchema, workspaceDetailSchema, type WorkspaceDetail } from "@/src/lib/pitch/workspace/protocol";
import type { Call } from "./client";
import { DataRefresh } from "./DataRefresh";
import { DataRefreshComparison } from "./DataRefreshReview";
import { useDocumentBindings } from "./DocumentBindings";

afterEach(cleanup);

const id = "11111111-1111-4111-8111-111111111111";
const slideId = "22222222-2222-4222-8222-222222222222";
const sourceId = "33333333-3333-4333-8333-333333333333";
const stackingPage = "44444444-4444-4444-8444-444444444444";
const resultId = "55555555-5555-4555-8555-555555555555";
const fingerprint = "a".repeat(64);
const expectedVersion = 3;
const workspace = {
  project: { id, version: expectedVersion, title: "项目", theme_id: "theme", theme_version: 1,
    organization_id: "org", region: "北京", city: "北京", business_line: "office" },
  workspace: { context: {}, page_settings: {}, active_slide: null },
  slides: [], tasks: [], exports: [], history: [],
} as unknown as WorkspaceDetail;

function Inspector(props: Omit<ComponentProps<typeof DataRefresh>, "bindings">) {
  const bindings = useDocumentBindings(props.call, props.detail.project, true);
  return <DataRefresh {...props} bindings={bindings} />;
}

const object = { index: 0, kind: "metric", sourceIds: [sourceId] };

it("helps replace fixed AI evidence instead of offering a different target quarter", async () => {
  const call = vi.fn(async () => ({ projectVersion: expectedVersion, pages: [
    { id: slideId, objects: [{ ...object, valueOrigin: "business", binding: { domain: "quarter" },
      query: { period: { year: 2026, quarter: 2 }, aiEvidence: {
        kind: "ai-evidence", conversationId: id, evidenceId: "ev1-" + fingerprint, digest: fingerprint,
      } } }] },
  ] })) as unknown as Call;
  render(<Inspector call={call} detail={workspace} slideId={slideId} suggestedPeriod="2026-Q4" disabled={false} onApplied={vi.fn()} />);
  expect(await screen.findByText(/此页绑定固定研究证据/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "前往 Colliers AI 重新查询" })).toHaveAttribute("href", "/ai?new=1");
  expect(screen.queryByLabelText("目标季度")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "预览数据更新" })).not.toBeInTheDocument();
});

it("keeps the quarter field focused while typing, then applies only the reviewed quarter and fingerprint", async () => {
  const user = userEvent.setup();
  const revision = (dataAsOf: string, value: number) => ({
    dataAsOf, blocks: [
      { kind: "metric" as const, label: "平均净有效租金", unit: "元/㎡/月", value },
      { kind: "chart" as const, chartType: "line" as const, categories: ["CBD"],
        series: [{ name: "季度租金", unit: "元/㎡/月", values: [value] }] },
    ],
  });
  const reply = {
    projectVersion: expectedVersion, fingerprint, changed: true, needsConclusionReview: true,
    period: { year: 2026, quarter: 4 },
    changes: [{ slideId, changed: true, before: revision("2026-09-30", 350), after: revision("2026-12-31", 392) }],
  };
  const { before, after } = reply.changes[0];
  const base = layoutFixture("chart-insight");
  const saved = (content: typeof before, version: number) => workspaceDetailSchema.parse({
    ...workspace, project: { ...workspace.project, version },
    slides: [{ id: slideId, asset_id: sourceId, asset_version: 1, template_id: "fixture", template_version: 1,
      content: { ...base, ...content, blocks: content.blocks.map(block => ({ ...block, sourceIds: [base.sources[0].id] })) },
      scene: { protocol: "colliers-pitch/1", width: 13.333333, height: 7.5, layoutId: "chart-insight",
        themeId: "theme", themeVersion: 1, layoutVersion: 1, elements: [{ kind: "text",
          x: 1, y: 1, w: 2, h: 1, text: "正式季度", role: "title", bold: true }] } }],
  });
  let mismatchedPreview = true;
  let mismatchedSave = true;
  const call = vi.fn(async (input: Record<string, unknown>) => {
    if (input.action === "document_bindings") {
      return { projectVersion: expectedVersion, pages: [
        { id: stackingPage, objects: [{ ...object, valueOrigin: "business", binding: { domain: "business", dataAsOf: null },
          query: { kind: "stacking-plan" } }] },
        { id: slideId, objects: [{ ...object, valueOrigin: "business", binding: { domain: "quarter", dataAsOf: "2026-09-30" },
          query: { period: { year: 2026, quarter: 3 } } }] },
      ] };
    }
    if (input.action === "preview_data_refresh") return mismatchedPreview ? {
      ...reply, changes: [{ ...reply.changes[0], before: revision("2026-09-30", 351) }],
    } : reply;
    return saved(mismatchedSave ? before : after, expectedVersion + 1);
  }) as unknown as Call;
  const onApplied = vi.fn();
  const props = { call, detail: saved(before, expectedVersion), disabled: false, onApplied };
  const { rerender } = render(<Inspector {...props} slideId={slideId} />);
  const quarter = await screen.findByLabelText("目标季度");
  await user.type(quarter, "2026-Q");
  expect(quarter).toHaveFocus();
  expect(quarter).toHaveValue("2026-Q");
  expect(screen.getByRole("button", { name: "预览数据更新" })).toBeDisabled();
  await user.keyboard("4");
  expect(quarter).toHaveFocus();
  expect(quarter).toHaveValue("2026-Q4");
  rerender(<Inspector {...props} slideId={stackingPage} />);
  expect(screen.queryByRole("button", { name: "预览数据更新" })).not.toBeInTheDocument();
  rerender(<Inspector {...props} slideId={slideId} />);
  const resumedQuarter = screen.getByLabelText("目标季度");
  expect(resumedQuarter).toHaveValue("");
  expect(vi.mocked(call)).toHaveBeenCalledTimes(1);
  await user.type(resumedQuarter, "2026-Q4");
  await user.click(screen.getByRole("button", { name: "预览数据更新" }));
  expect(await screen.findByText("核对结果与当前页面或季度不一致，请重新打开项目。")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "应用数据更新" })).not.toBeInTheDocument();
  mismatchedPreview = false;
  await user.click(screen.getByRole("button", { name: "预览数据更新" }));
  await screen.findByRole("dialog", { name: "核对数据更新" });
  expect(screen.getByRole("button", { name: "关闭" })).toHaveFocus();
  expect(screen.getByText("350 元/㎡/月")).toBeInTheDocument();
  expect(screen.getByText("392 元/㎡/月")).toBeInTheDocument();
  expect(screen.getAllByRole("columnheader", { name: "季度租金（元/㎡/月）" })).toHaveLength(2);
  expect(screen.getByRole("cell", { name: "350" })).toBeInTheDocument();
  expect(screen.getByRole("cell", { name: "392" })).toBeInTheDocument();
  expect(screen.getByText("应用后请复核相关分析结论。")).toBeInTheDocument();
  expect(vi.mocked(call).mock.calls.some(([data]) => data.action === "apply_data_refresh")).toBe(false);
  await user.click(screen.getByRole("button", { name: "应用数据更新" }));
  expect(await screen.findByText("无法核对保存后的正式数据，请重新打开项目。")).toBeInTheDocument();
  expect(onApplied).not.toHaveBeenCalled();
  mismatchedSave = false;
  await user.click(screen.getByRole("button", { name: "预览数据更新" }));
  await user.click(await screen.findByRole("button", { name: "应用数据更新" }));
  expect(vi.mocked(call).mock.calls.at(-1)?.[0]).toEqual({
    action: "apply_data_refresh", projectId: id, slideId, expectedVersion,
    period: { year: 2026, quarter: 4 }, fingerprint,
  });
  expect(onApplied).toHaveBeenCalledWith(expect.objectContaining({
    project: expect.objectContaining({ version: expectedVersion + 1 }),
  }), expectedVersion);
});

it("shows a formal source revision when the page values are identical", () => {
  const data = { dataAsOf: "2026-09-30", blocks: [{ kind: "metric", label: "净有效租金", value: 350, unit: "元/㎡/月" }] };
  render(<DataRefreshComparison slides={[]} review={{
    projectVersion: expectedVersion, fingerprint, changed: true, needsConclusionReview: false,
    period: { year: 2026, quarter: 3 },
    changes: [{ slideId, changed: true, before: { ...data, dataVersion: "reviewed" }, after: { ...data, dataVersion: "corrected" } }],
  }} />);
  expect(screen.getByText("正式来源版本有更新，页面数值保持一致。")).toBeInTheDocument();
  expect(screen.queryByText("更新后")).not.toBeInTheDocument();
});

it("submits a page note with the reviewed source and every affected page version when supported", async () => {
  const user = userEvent.setup();
  const period = { year: 2026, quarter: 4 };
  const note = "个别样本需复核";
  const before = { dataAsOf: "2026-09-30", blocks: [{ kind: "metric" as const, label: "净有效租金", value: 95, unit: "元/㎡/月" }] };
  const after = { dataAsOf: "2026-12-31", blocks: [{ ...before.blocks[0], value: 98 }] };
  const reviewed = { projectVersion: expectedVersion, fingerprint, changed: true, needsConclusionReview: false, period,
    changes: [slideId, stackingPage].map(id => ({ slideId: id, changed: true, before, after })) };
  const base = layoutFixture("chart-insight");
  const detail = {
    ...workspace, workspace: { ...workspace.workspace, active_slide: slideId },
    slides: [slideId, stackingPage].map((id, index) => ({ id, version: expectedVersion - index,
      asset_id: sourceId, asset_version: 1, template_id: "fixture", template_version: 1,
      content: { ...base, locale: "zh", title: index ? "延伸信息" : "季度情况", ...before,
        blocks: before.blocks.map(block => ({ ...block, sourceIds: [base.sources[0].id] })) },
      scene: { protocol: "colliers-pitch/1", width: 13.333333, height: 7.5, layoutId: "chart-insight",
        themeId: "theme", themeVersion: 1, layoutVersion: 1, elements: [{ kind: "text",
          x: 1, y: 1, w: 2, h: 1, text: "正式季度", role: "title", bold: true }] },
    })),
  };
  const plan = { id, projectId: id, expectedVersion, basePageVersions: detail.slides.map(({ id, version }) => ({ id, version })),
    pages: [{ id: slideId, manualNote: note }], refresh: { kind: "reviewed-data", slideId, period, fingerprint } };
  const supported = workspaceCommandSchema.safeParse({ action: "apply_modification", scope: "selected", plan }).success;
  const call = vi.fn(async (input: Record<string, unknown>) => {
    if (input.action === "document_bindings") return { projectVersion: expectedVersion, pages: [{ id: slideId,
      objects: [{ ...object, valueOrigin: "business", binding: { domain: "quarter", dataAsOf: before.dataAsOf },
        query: { period: { year: 2026, quarter: 3 } } }] }] };
    if (input.action === "preview_data_refresh") return reviewed;
    return { ...detail, project: { ...detail.project, version: expectedVersion + 1 },
      workspace: { ...detail.workspace, page_settings: supported ? { [slideId]: { note: { text: note } } } : {} },
      slides: detail.slides.map((page, index) => ({ ...page, content: { ...page.content, ...after,
        ...(supported && !index ? { subtitle: `人工说明：${note}` } : {}),
        blocks: after.blocks.map(block => ({ ...block, sourceIds: [base.sources[0].id] })) } })),
    };
  }) as unknown as Call;
  const onApplied = vi.fn();
  render(<Inspector call={call} detail={workspaceDetailSchema.parse(detail)} slideId={slideId}
    suggestedPeriod="2026-Q4" disabled={false} onApplied={onApplied} />);
  await user.click(await screen.findByRole("button", { name: "预览数据更新" }));
  await screen.findByRole("dialog", { name: "核对数据更新" });
  if (supported) await user.type(screen.getByLabelText("本页人工说明（可选）"), note);
  else expect(screen.queryByLabelText("本页人工说明（可选）")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "应用数据更新" }));
  const applied = vi.mocked(call).mock.calls.at(-1)?.[0];
  expect(applied).toEqual(supported
    ? { action: "apply_modification", scope: "selected", plan: { ...plan, id: expect.any(String) } }
    : { action: "apply_data_refresh", projectId: id, expectedVersion, slideId, period, fingerprint });
  expect(onApplied).toHaveBeenCalledOnce();
});

it("shows cited formal query receipts for reviewed pages without exposing an unsupported refresh", async () => {
  const receipt = { sourceId, resultId, receiptId: "latest-formal-rent",
    binding: { dataAsOf: "2026-09-30" }, query: { operation: "aggregate", fields: ["netEffectiveRent", "vacantArea"] } };
  const source = { id: sourceId, label: "正式楼宇季度数据库" };
  const document = { ...workspace, slides: [{ id: slideId, content: { sources: [source] } }] } as WorkspaceDetail;
  const call = vi.fn(async () => ({ projectVersion: expectedVersion, pages: [{
    id: slideId, objects: [
      { ...object, valueOrigin: "business", receipts: [receipt] }, { ...object, index: 1, valueOrigin: "asset", receipts: [receipt] },
    ],
  }] })) as unknown as Call;
  render(<Inspector call={call} detail={document} slideId={slideId} disabled={false} onApplied={vi.fn()} />);
  await userEvent.click(await screen.findByText("正式查询依据"));
  expect(screen.getAllByText(source.label)).toHaveLength(1);
  expect(screen.getByText("数据截至 2026-09-30 · 仅供内部使用")).toBeVisible();
  expect(screen.getByText("净有效租金 · 季度空置面积")).toBeVisible();
  expect(screen.queryByRole("button", { name: "预览数据更新" })).not.toBeInTheDocument();
});
