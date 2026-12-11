import { auditCoreResponse, type CoreAuditEvent } from "@/src/lib/audit/coreEvents";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { runAiBatch } from "../ai/workflow";
import {
  authorizePitch,
  pitchRpc,
  type PitchDependencies,
} from "../../pitch-shared/data/store";
import { readQueryBody } from "@/src/lib/intelligence/query/httpBody";
import { isQuerySameOrigin } from "@/src/lib/intelligence/query/sameOrigin";
import { LayoutError } from "../layout/metrics";
import { DocumentError } from "@/src/lib/intelligence/knowledge/safeArchive";
import { renderSharedSlide } from "./sharing";
import { workspaceReadSchema, workspaceCommandSchema } from "./protocol";
import { recoveryCommandSchema, handleRecoveryCommand } from "./recovery";
import { proposalAttemptLimit, proposalRequiresReview, proposalReviewMessage } from "./proposal-retry";
import { reviewHandoff, startHandoff } from "./handoff";
import { applyDataRefresh, previewDataRefresh, readDocumentBindings } from "./documentBindings";
import {
  getWorkspace,
  saveWorkspace,
  applyDocumentModification,
  appendWorkspace,
  customWorkspace,
  copyWorkspace,
  restoreWorkspace,
  restoreWorkspacePage,
  reviewOutlineData,
  startCanvasText,
  previewCanvasRevision,
  applyCanvasRevision,
  startWorkspaceTask,
  runWorkspaceTask,
} from "./workflow";
import type { StackingHandoffPort } from "./stacking-handoff";
const headers = {
  "Cache-Control": "private, no-store",
  Vary: "Authorization, x-colliers-impersonate-user",
  "X-Content-Type-Options": "nosniff",
};
const reply = (value: unknown, status = 200) =>
  Response.json(value, { status, headers });
const taskReceipt = z.object({
  state: z.string(),
  workflow: z.enum(["workspace", "proposal"]).optional(),
  source_project_id: z.uuid().nullish(),
  error_code: z.string().nullish(),
  attempts: z.number().int().nonnegative().optional(),
});
export async function handleWorkspaceRequest(
  request: Request,
  deps: PitchDependencies,
  schedule?: (task: () => Promise<void>) => void,
  stackingPort?: StackingHandoffPort,
) {
  let event: CoreAuditEvent | undefined;
  const finish = (response: Response) => event ? auditCoreResponse(deps.client, event, response) : response;
  try {
    const ctx = await authorizePitch(request, deps);
    const dispatchQueuedTask = (projectId: string, taskId: string, receipt: unknown) => {
      if (!schedule) return;
      const task = taskReceipt.parse(receipt);
      if (task.state !== "queued") return;
      schedule(async () => {
        const worker = { ...ctx, signal: AbortSignal.timeout(45000) };
        if (task.workflow === "proposal") {
          const { runStoredProposalTask } = await import("../ai/proposal-generation-runtime");
          await runStoredProposalTask(worker, projectId, taskId);
          return;
        }
        await runWorkspaceTask(worker, projectId, taskId, stackingPort);
      });
    };
    const verifyTaskCompletion = async (projectId: string, receipt: unknown) => {
      const task = taskReceipt.parse(receipt);
      if (task.state !== "completed" || task.workflow !== "proposal") return;
      if (!task.source_project_id) throw new Error("PITCH_INVALID");
      const { verifyProposalCompletion } = await import("../ai/proposal-generation-runtime");
      await verifyProposalCompletion(ctx, projectId, task.source_project_id);
    };
    if (!isQuerySameOrigin(request))
      return reply({ error: "请求来源不受信任。" }, 403);
    if (request.method === "GET") {
      const c = workspaceReadSchema.parse(
        Object.fromEntries(new URL(request.url).searchParams),
      );
      if (c.action === "thumbnail")
        return reply(
          await (
            await import("./thumbnail")
          ).templateThumbnail(ctx, c.templateId, c.theme),
        );
      if (c.action === "shared_slide") return reply(await renderSharedSlide(ctx, c));
      if (c.action === "document_bindings") return reply(await readDocumentBindings(ctx, c.projectId));
      const value = await pitchRpc(ctx, {
        ...c,
        action: "workspace_" + c.action,
      });
      if (c.action === "list") {
        const rows = z.array(z.unknown()).parse(value);
        return reply({
          items: rows.slice(0, 30),
          next: rows.length > 30 ? c.offset + 30 : null,
        });
      }
      return reply(value);
    }
    if (request.method !== "POST")
      return reply({ error: "不支持此方法。" }, 405);
    if (
      !/^application\/json(?:\s*;|$)/i.test(
        request.headers.get("content-type") ?? "",
      )
    )
      return reply({ error: "需要 JSON 请求。" }, 415);
    const body = await readQueryBody(request, randomBytes(32));
    if (body.rejection)
      return reply(
        { error: "本次编辑内容过大或传输中断，请分批保存。" },
        body.rejection === "body_too_large" ? 413 : 400,
      );
    let raw: unknown;
    try {
      raw = JSON.parse(body.text ?? "");
    } catch {
      return reply({ error: "JSON 格式不合法。" }, 400);
    }
    const recovery = recoveryCommandSchema.safeParse(raw);
    if (recovery.success) return reply(await handleRecoveryCommand(ctx, recovery.data));
    const c = workspaceCommandSchema.parse(raw);
    if (c.action === "share_create" || c.action === "share_revoke") {
      event = { action: c.action === "share_create" ? "PITCH_SHARE_CREATE" : "PITCH_SHARE_REVOKE", module: "pitch",
        actorId: ctx.identity.actorId, sessionId: ctx.identity.sessionId, target: "客户分享链接" };
    }
    if (c.action === "get") return reply(await getWorkspace(ctx, c.projectId));
    if (c.action === "review_handoff") return reply(await reviewHandoff(ctx, c, stackingPort));
    if (c.action === "add_to_pitch") {
      if (!schedule) throw new Error("PITCH_WORKER_UNAVAILABLE");
      const receipt = await startHandoff(ctx, c, stackingPort);
      const projectId = c.target.mode === "create" ? c.target.projectId : c.handoff.projectId!;
      dispatchQueuedTask(projectId, c.taskId, receipt);
      return reply(receipt, 202);
    }
    if (c.action === "start_canvas_text") {
      if (!schedule) throw new Error("PITCH_WORKER_UNAVAILABLE");
      const receipt = await startCanvasText(ctx, c);
      schedule(() => runAiBatch({ ...ctx, signal: AbortSignal.timeout(30000) }, c.batchId));
      return reply(receipt, 202);
    }
    if (c.action === "preview_canvas_revision") return reply(await previewCanvasRevision(ctx, c));
    if (c.action === "apply_canvas_revision") return reply(await applyCanvasRevision(ctx, c));
    if (c.action === "review_outline_data") return reply(await reviewOutlineData(ctx, c));
    if (c.action === "save") return reply(await saveWorkspace(ctx, c));
    if (c.action === "apply_modification") return reply(await applyDocumentModification(ctx, c));
    if (c.action === "preview_data_refresh") return reply(await previewDataRefresh(ctx, c));
    if (c.action === "apply_data_refresh") return reply(await applyDataRefresh(ctx, c));
    if (c.action === "append") return reply(await appendWorkspace(ctx, c));
    if (c.action === "custom") return reply(await customWorkspace(ctx, c));
    if (c.action === "copy") return reply(await copyWorkspace(ctx, c));
    if (c.action === "restore") return reply(await restoreWorkspace(ctx, c));
    if (c.action === "restore_page") return reply(await restoreWorkspacePage(ctx, c));
    if (c.action === "start") {
      if (!schedule) throw new Error("PITCH_WORKER_UNAVAILABLE");
      const receipt = await startWorkspaceTask(ctx, c);
      dispatchQueuedTask(c.projectId, c.taskId, receipt);
      return reply(receipt, 202);
    }
    if (c.action === "retry") {
      if (!schedule) throw new Error("PITCH_WORKER_UNAVAILABLE");
      const previous = taskReceipt.parse(await pitchRpc(ctx, { ...c, action: "workspace_task_status" }));
      const proposal = previous.workflow === "proposal";
      if (proposal && previous.state === "failed") {
        if (proposalRequiresReview(previous.error_code))
          return reply({ code: "PITCH_PROPOSAL_REVIEW_REQUIRED", error: proposalReviewMessage }, 409);
        if ((previous.attempts ?? 0) >= proposalAttemptLimit)
          return reply({ code: "PITCH_PROPOSAL_ATTEMPT_LIMIT", error: "已达到生成尝试上限，请重新预览并确认方案。" }, 409);
      }
      let receipt: unknown;
      try {
        receipt = await pitchRpc(ctx, { ...c, action: "workspace_task_retry" });
      } catch (error) {
        if (proposal && error instanceof Error && error.message === "PITCH_CONFLICT")
          return reply({ code: "PITCH_PROPOSAL_REVIEW_REQUIRED", error: proposalReviewMessage }, 409);
        throw error;
      }
      dispatchQueuedTask(c.projectId, c.taskId, receipt);
      await verifyTaskCompletion(c.projectId, receipt);
      return reply(receipt, 202);
    }
    if (c.action === "status" || c.action === "cancel") {
      const receipt = await pitchRpc(ctx, { ...c, action: "workspace_task_" + c.action });
      // A request may have stopped between enqueue and scheduling. Every
      // recovered worker still needs to win the original task's atomic claim.
      if (c.action === "status") dispatchQueuedTask(c.projectId, c.taskId, receipt);
      await verifyTaskCompletion(c.projectId, receipt);
      return reply(receipt);
    }
    const result = await pitchRpc(ctx, {
      ...c,
      action: "workspace_" + c.action,
    });
    if (c.action === "create")
      return reply(await getWorkspace(ctx, c.projectId));
    return reply(result);
  } catch (error) {
    return finish(workspaceFailure(error));
  }
}

function workspaceFailure(error: unknown) {
  const code = error instanceof Error ? error.message : "";
  if (code === "QUERY_UNAUTHENTICATED")
    return reply({ error: "登录已变化或正在模拟身份，请重新进入。" }, 401);
  if (["PITCH_DENIED", "QUERY_DENIED"].includes(code))
    return reply(
      { error: "素材已撤回、过期或当前权限不足，请重新选择内容。" },
      403,
    );
  if (code === "PITCH_CANVAS_REVISION_PERMISSION")
    return reply({ code, error: "本素材没有仍有效的完整文字处理授权，未启动模型。" }, 403);
  if (code === "PITCH_CANVAS_REVISION_UNAVAILABLE")
    return reply({ code, error: "当前页不是原素材的未编辑单页，或无法完整预览。可以保留为私有素材草稿。" }, 422);
  if (code === "PITCH_AI_PREVIEW_REQUIRED")
    return reply({ code, error: "修订版本已变化，请重新确认已选文字。" }, 409);
  if (code === "PITCH_BOUND_VALUE_EDIT")
    return reply({ code, error: "正式数据需从已授权来源重新绑定，或另加人工说明。" }, 422);
  if (code === "PITCH_HANDOFF_CHANGED")
    return reply({ code, error: "转入内容或数据权限已变化，请重新核对。" }, 409);
  if (code === "PITCH_LANGUAGE_UNAVAILABLE")
    return reply({ code, error: "当前历史楼层资料仅可转入中文 Pitch。" }, 422);
  if (code === "PITCH_HANDOFF_UNSUPPORTED")
    return reply({ code, error: "该查询缺少可核验的范围或转入参数。" }, 422);
  if (code === "PITCH_DATA_REFRESH_CHANGED")
    return reply({ code, error: "业务数据已更新，请重新核对预览。" }, 409);
  if (code === "PITCH_DATA_REFRESH_SCOPE")
    return reply({ code, error: "刷新会影响其他使用同一数据的页面。请核对这些页面后重新提交。" }, 409);
  if (code === "PITCH_DATA_REFRESH_REVIEW_REQUIRED")
    return reply({ code, error: "请先预览并核对正式数据的变更，再应用修改。" }, 422);
  if (code === "PITCH_DATA_REFRESH_LAYOUT" || code === "PITCH_DATA_REFRESH_UNAVAILABLE")
    return reply({ code, error: "当前页面无法保留原版式更新数据。原稿已保留。" }, 422);
  if (code === "PITCH_CONFLICT")
    return reply(
      {
        code,
        error:
          "其他窗口或后台任务已更新此 Pitch。你的编辑仍保留，请重新读取或另存副本。",
      },
      409,
    );
  if (error instanceof LayoutError || error instanceof DocumentError)
    return reply({ code: error.code, error: error.detail }, 422);
  if (
    error instanceof z.ZodError ||
    (code.startsWith("PITCH_") && !code.includes("UNAVAILABLE"))
  )
    return reply(
      {
        code,
        error:
          code === "PITCH_OUTLINE_DATA_CHANGED"
            ? "关联楼宇或季度已变化，请重新核对提纲里的正式数据。"
            : code === "PITCH_PAGINATED_EDIT"
            ? "此内容已自动分页，请修改原素材后重新生成整组页面。"
            : code === "PITCH_OBJECT_LAYOUT_RESET_REQUIRED"
              ? "此页已手动摆放对象。若要重新排版，请先明确恢复自动布局。"
            : code === "PITCH_OBJECT_HISTORY_UNAVAILABLE"
              ? "此页的原版本已不可恢复，请从项目历史核对。"
            : code === "PITCH_OBJECT_TEXT_INVALID"
              ? "这段文字不能直接修改，请检查是否为跨页或受保护的内容。"
            : code === "PITCH_OBJECT_GROUP_INVALID"
              ? "组合只能包含当前页面的可编辑对象，每个对象最多属于一个组合。"
            : code === "PITCH_OBJECT_ORDER_INVALID"
              ? "图层已变化，请重新打开页面后再调整顺序。"
            : code === "PITCH_OBJECT_LAYOUT_INVALID"
              ? "对象已变更或位置超出页面，请重试。"
            : code === "PITCH_THEME_REPAGINATION"
              ? "新设计改变了分页数量，请重新生成整组页面；旧页面已保留。"
              : "配置不完整或超过页面容量，请调整后重试。",
      },
      422,
    );
  return reply({ error: "操作未完成，已保留原页面，请重试。" }, 503);
}
