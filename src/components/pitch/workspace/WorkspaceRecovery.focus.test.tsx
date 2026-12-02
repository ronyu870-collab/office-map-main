import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { Recovery, RecoveryAsset } from "@/src/lib/pitch/workspace/recovery";
import { WorkspaceRecovery } from "./WorkspaceRecovery";
import type { Call } from "./client";

afterEach(cleanup);

it("keeps replacement search focused through Chinese composition, delayed results and no matches", async () => {
  const user = userEvent.setup();
  const projectId = "11111111-1111-4111-8111-111111111111";
  const slideId = "22222222-2222-4222-8222-222222222222";
  const asset = { id: "33333333-3333-4333-8333-333333333333", version: 3, name: "北京楼宇外景" };
  const recovery: Recovery = {
    projectId, version: 2, title: "办公楼宇推介", status: "repair", replacementAllowed: true,
    pages: [{ id: slideId, position: 1, available: false }],
  };
  const initial = Promise.withResolvers<RecoveryAsset[]>();
  const empty = Promise.withResolvers<RecoveryAsset[]>();
  const call = vi.fn<Call>()
    .mockReturnValueOnce(initial.promise)
    .mockReturnValueOnce(empty.promise)
    .mockResolvedValueOnce([asset]);
  render(<WorkspaceRecovery recovery={recovery} call={call as unknown as Call} onResolved={vi.fn()} onBack={vi.fn()} />);

  await user.click(screen.getByRole("button", { name: "替换素材" }));
  const label = "搜索可用于本项目的素材";
  const field = screen.getByRole<HTMLInputElement>("textbox", { name: label });
  const search = (q: string) => ({ action: "recovery_assets", projectId, slideId, expectedVersion: 2, q });
  expect(call).toHaveBeenCalledExactlyOnceWith(search(""), true, "workspace");
  expect(screen.getByRole("status")).toHaveTextContent("正在处理");
  await user.type(field, "外");
  field.setSelectionRange(0, 0);
  fireEvent.compositionStart(field);
  field.setRangeText("北", 0, 0, "end");
  fireEvent.input(field, { data: "北", inputType: "insertCompositionText", isComposing: true });
  await act(async () => initial.resolve([asset]));
  expect(screen.getByRole("option", { name: "北京楼宇外景 · 版本 3" })).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: label })).toBe(field);
  expect(field).toHaveFocus();
  expect(field).toHaveValue("北外");
  expect(field.selectionStart).toBe(1);
  expect(field.selectionEnd).toBe(1);

  field.setRangeText("北京", 0, 1, "end");
  fireEvent.input(field, { data: "北京", inputType: "insertCompositionText", isComposing: true });
  fireEvent.compositionEnd(field, { data: "北京" });
  await user.keyboard("旧");
  expect(field).toHaveValue("北京旧外");
  expect(call).toHaveBeenCalledTimes(1);
  await user.keyboard("{Enter}");
  expect(call).toHaveBeenLastCalledWith(search("北京旧外"), true, "workspace");
  expect(screen.getByRole("status")).toHaveTextContent("正在处理");
  expect(field).toHaveFocus();
  field.setSelectionRange(2, 3);
  await act(async () => empty.resolve([]));
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  expect(screen.getByRole("option", { name: "当前没有可用素材" })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "北京楼宇外景 · 版本 3" })).not.toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: label })).toBe(field);
  expect(field).toHaveFocus();
  expect(field).toHaveValue("北京旧外");
  expect(field.selectionStart).toBe(2);
  expect(field.selectionEnd).toBe(3);

  await user.keyboard("{Backspace}{End}景{Enter}");
  expect(call).toHaveBeenLastCalledWith(search("北京外景"), true, "workspace");
  expect(await screen.findByRole("option", { name: "北京楼宇外景 · 版本 3" })).toBeInTheDocument();
  expect(field).toHaveFocus();
  expect(field).toHaveValue("北京外景");
});
