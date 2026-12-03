import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { ClientProposal } from "./ClientProposal";
import { WorkspaceError, type Call } from "./client";

afterEach(cleanup);
const projectId = "11111111-1111-4111-8111-111111111111";
const asset = { id: "22222222-2222-4222-8222-222222222222", version: 3, sha256: "a".repeat(64), title: "已核验案例" };
const childId = "33333333-3333-4333-8333-333333333333";
const plan = { materials: [asset], projectVersion: 2, excluded: { media: 1 }, next: null };

it("shows disclosure exclusions and opens the approved child with exact selected pins", async () => {
  const user = userEvent.setup();
  const request = vi.fn(async (input: Record<string, unknown>) => input.action === "client_plan" ? plan : { projectId: childId });
  const onGenerated = vi.fn(async () => {});
  render(<ClientProposal call={request as unknown as Call} projectId={projectId} onGenerated={onGenerated} question="内部会议需求" />);

  const checkbox = await screen.findByRole("checkbox", { name: /已核验案例/ });
  await user.click(screen.getByText("未纳入的素材", { selector: "summary" }));
  expect(screen.getByText(/附图未获对客许可/)).toBeVisible();
  expect(screen.getByRole("button", { name: /生成对客副本/ })).toBeDisabled();
  await user.click(checkbox);
  await user.click(screen.getByRole("button", { name: /生成对客副本/ }));
  await waitFor(() => expect(onGenerated).toHaveBeenCalledWith(childId));
  expect(request).toHaveBeenCalledWith({
    action: "client_generate", projectId, expectedVersion: 2, childId: expect.any(String),
    materials: [{ id: asset.id, version: asset.version, sha256: asset.sha256 }],
  }, true, "business");
});

it("requires a fresh review and confirmation after source approval changes", async () => {
  const user = userEvent.setup();
  const request = vi.fn(async (input: Record<string, unknown>) => {
    if (input.action === "client_plan") return plan;
    throw new WorkspaceError("素材已撤回", 403);
  });
  const onGenerated = vi.fn(async () => {});
  render(<ClientProposal call={request as unknown as Call} projectId={projectId} onGenerated={onGenerated} />);
  await user.click(await screen.findByRole("checkbox", { name: /已核验案例/ }));
  await user.click(screen.getByRole("button", { name: /生成对客副本/ }));
  expect(await screen.findByRole("alert")).toHaveTextContent("重新加载并核对");
  expect(onGenerated).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "重新加载" }));
  expect(await screen.findByRole("checkbox", { name: /已核验案例/ })).not.toBeChecked();
  expect(screen.getByRole("button", { name: /生成对客副本/ })).toBeDisabled();
});
