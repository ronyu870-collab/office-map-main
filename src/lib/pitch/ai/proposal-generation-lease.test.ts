import { beforeEach, expect, it, vi } from "vitest";
import type { PitchContext, PitchDependencies } from "../../pitch-shared/data/store";
import { stableId } from "../library/extract";
import { confirmedProposalSchema } from "./proposal-brief";
import type { ProposalDirectorPorts } from "./proposal-director";
import { proposalGeneratedProjectId, runConfirmedProposalTask, type ProposalGenerationLease } from "./proposal-generation-lease";
import type { ProposalGenerationReceipt } from "./proposal-workflow";
import { handleAiRequest } from "./http";
import { handleWorkspaceRequest } from "../workspace/http";
import { runProposalTask } from "../workspace/proposal-tasks";

const fixtures = vi.hoisted(() => ({
  identity: vi.fn(), rpc: vi.fn(), direct: vi.fn(), model: vi.fn(), runStoredProposalTask: vi.fn(),
  verifyProposalCompletion: vi.fn(),
}));
vi.mock("../../pitch-shared/data/store", async original => ({ ...await original<typeof import("../../pitch-shared/data/store")>(),
  authorizePitch: fixtures.identity, pitchRpc: fixtures.rpc }));
vi.mock("./proposal-director", async original => ({ ...await original<typeof import("./proposal-director")>(), directProposal: fixtures.direct }));
vi.mock("./proposal-model", () => ({ authorizedProposalModel: fixtures.model }));
vi.mock("./proposal-generation-runtime", () => ({
  runStoredProposalTask: fixtures.runStoredProposalTask,
  verifyProposalCompletion: fixtures.verifyProposalCompletion,
}));

const projectId = "cdb16d01-e756-4d5d-a904-a15e7acf4840", taskId = "e6cfc62a-0183-49e1-9f43-2b0475ca8a57";
const contextFingerprint = "f".repeat(64);
const confirmation = confirmedProposalSchema.parse({
  projectId, taskId, expectedVersion: 8, planId: stableId("pitch-proposal/1:" + contextFingerprint),
  contextFingerprint, request: { projectId, question: "为霄云路33号制作招商代理提案" },
});
const plan = { id: confirmation.planId, contextFingerprint };
const director = {} as ProposalDirectorPorts;
const dependencies = { enabled: true } as PitchDependencies;

function taskSetup() {
  const request = new AbortController();
  const ctx = { identity: { actorId: projectId }, signal: request.signal } as PitchContext;
  const generatedId = proposalGeneratedProjectId(ctx, confirmation);
  let state: ProposalGenerationReceipt | null = null;
  let callbacks: (() => Promise<void>)[] = [];
  const lease = {
    lookup: vi.fn<ProposalGenerationLease["lookup"]>(async () => state),
    start: vi.fn<ProposalGenerationLease["start"]>(async () => state = { taskId, state: "queued" }),
    run: vi.fn<ProposalGenerationLease["run"]>(async (worker, _projectId, _taskId, prepare) => {
      if (state?.state !== "queued") return;
      state = { taskId, state: "running" };
      try {
        await prepare(worker, confirmation, generatedId, assemble);
        state = { taskId, state: "completed", projectId: generatedId };
      } catch (error) {
        state = { taskId, state: "failed" };
        throw error;
      }
    }),
    prepare: vi.fn<ProposalGenerationLease["prepare"]>(async (_ctx, input, _, targetId) => ({
      action: "business_generate_commit", projectId: targetId, parentProjectId: input.projectId,
      expectedParentVersion: input.expectedVersion, reviewedPlanId: input.planId,
    })),
    verifyCompletion: vi.fn<ProposalGenerationLease["verifyCompletion"]>(async () => undefined),
  } satisfies ProposalGenerationLease;
  const assemble = vi.fn(async () => undefined);
  fixtures.identity.mockResolvedValue(ctx);
  const command = (value = confirmation, schedule = true) => handleAiRequest(
    new Request("https://pitch.test/api/intelligence/pitch/ai", { method: "POST",
      headers: { "content-type": "application/json", origin: "https://pitch.test" },
      body: JSON.stringify({ action: "proposal_generate", confirmation: value }) }),
    dependencies, schedule ? work => callbacks.push(work) : undefined, () => ({ director, lease }),
  );
  return { request, generatedId, lease, assemble, command, setState: (receipt: ProposalGenerationReceipt) => { state = receipt; },
    drain: async () => { const queue = callbacks; callbacks = []; await Promise.all(queue.map(work => work())); } };
}

beforeEach(async () => {
  await import("./proposal-generation-runtime");
  fixtures.identity.mockReset();
  fixtures.rpc.mockReset().mockResolvedValue({});
  fixtures.direct.mockReset();
  fixtures.model.mockReset().mockResolvedValue(undefined);
  fixtures.runStoredProposalTask.mockReset().mockResolvedValue(undefined);
  fixtures.verifyProposalCompletion.mockReset().mockResolvedValue(undefined);
});

it("uses the registered lease through the normal AI route and prepares the exact reviewed plan once", async () => {
  const verifySources = vi.fn(async () => undefined);
  fixtures.direct.mockResolvedValue({ status: "ready", plan, verifySources });
  const { request, command, lease, assemble, drain, generatedId } = taskSetup();
  const first = await command();
  expect(first.status).toBe(200);
  expect(await first.json()).toEqual({ taskId, state: "queued" });
  await command();
  expect(lease.start).toHaveBeenCalledOnce();
  expect(fixtures.model).not.toHaveBeenCalled();
  request.abort();
  await drain();
  expect(fixtures.model).toHaveBeenCalledOnce();
  expect(fixtures.direct).toHaveBeenCalledWith(confirmation.request, director, expect.any(AbortSignal), undefined, undefined);
  expect(assemble).toHaveBeenCalledOnce();
  expect(lease.prepare).toHaveBeenCalledWith(expect.anything(), confirmation, expect.objectContaining({ plan }), generatedId);
  expect(verifySources).toHaveBeenCalledOnce();
  expect(assemble.mock.invocationCallOrder[0]).toBeLessThan(lease.prepare.mock.invocationCallOrder[0]);
  expect(lease.prepare.mock.invocationCallOrder[0]).toBeLessThan(verifySources.mock.invocationCallOrder[0]);
});

it("reopens the original completed receipt after an authorization check without a model or scheduler", async () => {
  const { command, drain, lease, setState, generatedId } = taskSetup();
  const completion = { taskId, state: "completed", projectId: generatedId } as const;
  setState(completion);
  expect(await (await command(confirmation, false)).json()).toEqual(completion);
  expect(lease.verifyCompletion).toHaveBeenCalledWith(expect.anything(), projectId, generatedId);
  lease.verifyCompletion.mockRejectedValueOnce(new Error("PITCH_DENIED"));
  expect((await command(confirmation, false)).status).toBe(403);
  await drain();
  expect(fixtures.model).not.toHaveBeenCalled();
  expect(lease.run).not.toHaveBeenCalled();
});

it("does not assemble a cancelled generation and refuses a changed review on recovery", async () => {
  const { command, drain, lease, assemble, setState } = taskSetup();
  await command();
  setState({ taskId, state: "cancelled" });
  await drain();
  expect(await (await command()).json()).toEqual({ taskId, state: "cancelled" });
  expect(fixtures.model).not.toHaveBeenCalled();
  setState({ taskId, state: "queued" });
  fixtures.direct.mockResolvedValue({ status: "ready", plan: { ...plan, contextFingerprint: "0".repeat(64) } });
  await command();
  await expect(drain()).rejects.toThrow("PITCH_PROPOSAL_REVIEW_REQUIRED");
  expect(assemble).not.toHaveBeenCalled();
  expect(lease.prepare).not.toHaveBeenCalled();
});

it("refuses a prepared write that uses a different parent revision or reviewed plan", async () => {
  fixtures.direct.mockResolvedValue({ status: "ready", plan });
  const { command, drain, lease, generatedId } = taskSetup();
  lease.prepare.mockResolvedValueOnce({
    action: "business_generate_commit", projectId: generatedId, parentProjectId: projectId,
    expectedParentVersion: confirmation.expectedVersion - 1, reviewedPlanId: confirmation.planId,
  });
  await command();
  await expect(drain()).rejects.toThrow("PITCH_INVALID");
  expect(await (await command()).json()).toEqual({ taskId, state: "failed" });
});

it("requires a valid review receipt before touching the lease and skips scheduling without an available worker", async () => {
  const { command, lease } = taskSetup();
  expect((await command({ ...confirmation, planId: taskId })).status).toBe(409);
  expect(lease.lookup).not.toHaveBeenCalled();
  expect((await command(confirmation, false)).status).toBe(503);
  expect(lease.start).not.toHaveBeenCalled();
  expect(lease.run).not.toHaveBeenCalled();
});

function workspaceTaskRequest(action: "retry" | "status", signal?: AbortSignal) {
  return new Request("https://pitch.test/api/intelligence/pitch/workspace", {
    method: "POST", signal, headers: { "content-type": "application/json", origin: "https://pitch.test" },
    body: JSON.stringify({ action, projectId, taskId }),
  });
}

function resumedTask(stored: unknown = confirmation, changed = false) {
  const { request, generatedId, lease } = taskSetup();
  fixtures.direct.mockResolvedValue({ status: "ready", plan: changed ? { ...plan, contextFingerprint: "0".repeat(64) } : plan });
  let task = { id: taskId, state: "failed", workflow: "proposal", source_project_id: generatedId,
    attempts: 1, error_code: null as string | null };
  let activeToken: string | null = null;
  fixtures.rpc.mockImplementation(async (_ctx, command) => {
    switch (command.action) {
      case "workspace_task_status": return task;
      case "workspace_task_retry":
        if (task.state === "failed") task = { ...task, state: "queued" };
        return task;
      case "workspace_proposal_claim":
        if (task.state !== "queued") return { claimed: false };
        activeToken = command.token;
        task = { ...task, state: "processing", attempts: task.attempts + 1 };
        return { claimed: true, task: { source_project_id: generatedId, command: stored } };
      case "workspace_proposal_assemble":
        expect(command.token).toBe(activeToken);
        return task;
      case "workspace_proposal_complete":
        expect(command.token).toBe(activeToken);
        task = { ...task, state: "completed" };
        return task;
      case "workspace_proposal_fail":
        expect(command.token).toBe(activeToken);
        task = { ...task, state: "failed", error_code: command.errorCode };
        return task;
      default: throw new Error("Unexpected task command");
    }
  });
  fixtures.runStoredProposalTask.mockImplementation((ctx, parentId, id) => runConfirmedProposalTask(
    ctx, parentId, id, () => director, { ...lease, run: runProposalTask }, fixtures.model,
  ));
  const queue: (() => Promise<void>)[] = [];
  const schedule = (work: () => Promise<void>) => { queue.push(work); };
  return { request, generatedId, lease, schedule, queue, current: () => task };
}

it("dispatches concurrent clicks and queued polling to one claim of the original proposal task", async () => {
  const { request, generatedId, lease, schedule, queue, current } = resumedTask({ confirmation });
  const responses = await Promise.all([1, 2].map(() =>
    handleWorkspaceRequest(workspaceTaskRequest("retry", request.signal), dependencies, schedule)));
  for (const resumed of responses) {
    expect(resumed.status).toBe(202);
    expect(await resumed.json()).toMatchObject({ id: taskId, state: "queued" });
  }
  expect((await handleWorkspaceRequest(workspaceTaskRequest("status", request.signal), dependencies, schedule)).status).toBe(200);
  expect(queue).toHaveLength(3);
  request.abort();
  await Promise.all(queue.map(work => work()));
  const claims = fixtures.rpc.mock.calls.filter(([, command]) => command.action === "workspace_proposal_claim");
  expect(claims).toHaveLength(3);
  for (const [worker, { projectId: parentId, taskId: id }] of claims) {
    expect(worker.signal.aborted).toBe(false);
    expect([parentId, id]).toEqual([projectId, taskId]);
  }
  expect(lease.prepare).toHaveBeenCalledOnce();
  expect(current()).toMatchObject({ id: taskId, state: "completed", source_project_id: generatedId, attempts: 2 });
  const status = await handleWorkspaceRequest(workspaceTaskRequest("status"), dependencies);
  expect(await status.json()).toMatchObject({ source_project_id: generatedId });
  expect(fixtures.verifyProposalCompletion).toHaveBeenCalledWith(expect.anything(), projectId, generatedId);
});

it.each([
  ["missing confirmation", {}, false],
  ["invalid signature", { confirmation: { ...confirmation, interpretationReceipt: "bad." + "r".repeat(43) } }, false],
  ["changed evidence", { confirmation }, true],
])("requires fresh planning for %s in a persisted proposal", async (_reason, stored, changed) => {
  const { schedule, queue, lease, current } = resumedTask(stored, changed);
  expect((await handleWorkspaceRequest(workspaceTaskRequest("retry"), dependencies, schedule)).status).toBe(202);
  await queue.shift()?.();
  expect(current()).toMatchObject({ state: "failed", error_code: "PITCH_PROPOSAL_REVIEW_REQUIRED" });
  expect(lease.prepare).not.toHaveBeenCalled();
  const retry = await handleWorkspaceRequest(workspaceTaskRequest("retry"), dependencies, schedule);
  expect(retry.status).toBe(409);
  expect(await retry.json()).toMatchObject({ code: "PITCH_PROPOSAL_REVIEW_REQUIRED" });
  expect(queue).toHaveLength(0);
});

it("preserves the attempt cap and sends stale parent revisions back for review", async () => {
  taskSetup();
  const failed = { id: taskId, workflow: "proposal", state: "failed" };
  const schedule = vi.fn();
  fixtures.rpc.mockResolvedValueOnce({ ...failed, attempts: 3 });
  const exhausted = await handleWorkspaceRequest(workspaceTaskRequest("retry"), dependencies, schedule);
  expect(exhausted.status).toBe(409);
  expect(await exhausted.json()).toMatchObject({ code: "PITCH_PROPOSAL_ATTEMPT_LIMIT" });
  fixtures.rpc.mockResolvedValueOnce({ ...failed, attempts: 1 }).mockRejectedValueOnce(new Error("PITCH_CONFLICT"));
  const stale = await handleWorkspaceRequest(workspaceTaskRequest("retry"), dependencies, schedule);
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({ code: "PITCH_PROPOSAL_REVIEW_REQUIRED" });
  expect(schedule).not.toHaveBeenCalled();
});

it("verifies the stored completed proposal before returning its child ID", async () => {
  const { generatedId } = taskSetup();
  const completed = { id: taskId, state: "completed", workflow: "proposal", source_project_id: generatedId };
  fixtures.rpc.mockResolvedValue(completed);
  expect(await (await handleWorkspaceRequest(workspaceTaskRequest("status"), dependencies)).json()).toEqual(completed);
  expect(fixtures.verifyProposalCompletion).toHaveBeenCalledWith(expect.anything(), projectId, generatedId);
  fixtures.verifyProposalCompletion.mockRejectedValueOnce(new Error("PITCH_DENIED"));
  const denied = await handleWorkspaceRequest(workspaceTaskRequest("status"), dependencies);
  expect(denied.status).toBe(403);
  expect(await denied.json()).not.toHaveProperty("source_project_id");
});
