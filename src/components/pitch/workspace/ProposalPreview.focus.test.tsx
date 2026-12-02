import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { ProposalPreview } from "./ProposalPreview";
import type { Call } from "./client";

afterEach(cleanup);

it("keeps site requirements focused through delayed candidate results and Chinese composition", async () => {
  const user = userEvent.setup();
  const projectId = "11111111-1111-4111-8111-111111111111";
  const buildingId = "22222222-2222-4222-8222-222222222222";
  const question = "CBD 选址";
  const revised = `${question}，预算 6 万`;
  const match = { id: buildingId, explicit: false, tier: null, status: "outside", reason: "超过原预算。" };
  const review = Promise.withResolvers<unknown>();
  const call = vi.fn<Call>()
    .mockResolvedValueOnce({
      status: "clarification", message: "原需求暂无匹配。", candidateReviews: [{ ...match, name: "原候选楼宇" }],
    })
    .mockReturnValueOnce(review.promise)
    .mockResolvedValueOnce({ status: "clarification", message: "更新后的需求暂无匹配。" });
  render(<ProposalPreview call={call as unknown as Call} projectId={projectId} projectVersion={2} question={question}
    city="北京" language="zh" period="2026-Q3" buildingIds={[]} disabled={false} onGenerated={vi.fn()} />);

  await user.click(screen.getByRole("button", { name: "规划正式提案" }));
  await screen.findByText("原候选楼宇");
  await user.click(screen.getByText("修改选址需求"));
  const field = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "选址需求" });
  await user.click(field);
  await user.keyboard("{End}，预算 6 万");
  expect(field).toHaveValue(revised);
  expect(call).toHaveBeenCalledTimes(1);
  const submit = screen.getByRole("button", { name: "按修改后的需求核对" });
  await user.click(submit);
  expect(call).toHaveBeenLastCalledWith({
    action: "proposal_plan",
    input: { question: revised, projectId, language: "zh", buildingIds: [], city: "北京", period: "2026-Q3", audience: "internal" },
  }, true, "ai", expect.any(AbortSignal));
  expect(submit).toBeDisabled();
  expect(field).toBeEnabled();

  await user.click(field);
  field.setSelectionRange(0, 3);
  fireEvent.compositionStart(field);
  field.setRangeText("北", 0, 3, "end");
  fireEvent.input(field, { data: "北", inputType: "insertCompositionText", isComposing: true });
  await act(async () => review.resolve({
    status: "ready", selection: "scoped-sample",
    plan: { id: projectId, title: "选址核对", version: 1, contextFingerprint: "f".repeat(64), slides: [], gaps: [] },
    brief: { city: "北京", submarkets: ["CBD"], period: "2026-Q3", buildingIds: [buildingId] },
    candidateReviews: [{ ...match, name: "新候选楼宇", status: "exact", tier: 0, reason: "符合预算。" }],
  }));
  expect(screen.queryByText("原候选楼宇")).not.toBeInTheDocument();
  expect(screen.getByText("新候选楼宇")).toBeVisible();
  expect(screen.getByRole("textbox", { name: "选址需求" })).toBe(field);
  expect(field).toHaveFocus();
  expect(field).toHaveValue("北 选址，预算 6 万");
  expect(field.selectionStart).toBe(1);
  expect(field.selectionEnd).toBe(1);

  field.setRangeText("北京", 0, 1, "end");
  fireEvent.input(field, { data: "北京", inputType: "insertCompositionText", isComposing: true });
  fireEvent.compositionEnd(field, { data: "北京" });
  await user.keyboard("地区");
  expect(field).toHaveValue("北京地区 选址，预算 6 万");
  expect(call).toHaveBeenCalledTimes(2);
  await user.click(submit);
  expect(call).toHaveBeenLastCalledWith(expect.objectContaining({
    action: "proposal_plan", input: expect.objectContaining({ question: "北京地区 选址，预算 6 万" }),
  }), true, "ai", expect.any(AbortSignal));
  expect(await screen.findByText("更新后的需求暂无匹配。")).toBeVisible();
  expect(screen.queryByText("新候选楼宇")).not.toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "选址需求" })).toBe(field);
});
