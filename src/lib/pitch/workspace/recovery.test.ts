import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SlideContent } from "../contracts/content";
import { layoutSlides } from "../layout/engine";
import { STUDIO_THEME } from "../design/theme";
import type { PitchContext } from "../../pitch-shared/data/store";
import { readDocumentBindings } from "./documentBindings";
import { handleRecoveryCommand, recoveryCommandSchema } from "./recovery";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("../../pitch-shared/data/store", async importOriginal => ({
  ...await importOriginal<typeof import("../../pitch-shared/data/store")>(),
  pitchRpc: rpc,
}));

const id = "11111111-1111-4111-8111-111111111111";
const assetId = "22222222-2222-4222-8222-222222222222";
const slideId = "33333333-3333-4333-8333-333333333333";
const target = { projectId: id, slideId, expectedVersion: 1 };
const preview = { ...target, action: "recovery_preview" as const };
const replacement = { ...target, action: "recovery_repair" as const, mode: "replace" as const, assetId, assetVersion: 1 };
const content: SlideContent = {
  protocol: "colliers-pitch/1", locale: "zh", title: "当前许可素材", dataAsOf: "2026-09-30",
  disclosure: "internal", isTestData: false,
  sources: [{ id, kind: "record", label: "业务记录", version: "1", locator: "内部档案", dataAsOf: "2026-09-30" }],
  blocks: [{ kind: "paragraph", text: "所在地和楼宇介绍。", sourceIds: [id] }],
};
const ctx = {} as PitchContext;
const stored = { position: 2, content, theme: STUDIO_THEME, media: [] };

beforeEach(() => rpc.mockReset());

describe("撤回页面恢复", () => {
  it("returns only the authorized binding projection when the full workspace is denied", async () => {
    const asset = { id: assetId, version: 1, sha256: "a".repeat(64), dataAsOf: content.dataAsOf,
      scope: { organizationId: "test", region: "test", city: "test", businessLine: "test" },
      policy: { visibility: "private", disclosure: "internal", internalGeneration: true,
        clientExport: false, externalAi: false, isTestData: false } };
    rpc.mockRejectedValueOnce(new Error("PITCH_DENIED")).mockResolvedValueOnce({
      projectVersion: 2, materials: [{ kind: "material_receipt", slideId, asset,
        documents: [], media: [], visuals: [], hiddenContent: "revoked text" }],
    });
    const bindings = await readDocumentBindings(ctx, id);
    expect(rpc.mock.calls).toEqual([
      [ctx, { action: "workspace_get", projectId: id }],
      [ctx, { action: "workspace_document_bindings_redacted", projectId: id }],
    ]);
    expect(bindings).toEqual({ projectVersion: 2, pages: [{
      id: slideId, assetId, assetVersion: 1, disclosure: "internal", sources: [], objects: [],
      materials: { asset, documents: [], media: [], visuals: [] },
    }] });
    rpc.mockRejectedValueOnce(new Error("PITCH_DENIED")).mockRejectedValueOnce(new Error("PITCH_DENIED"));
    await expect(readDocumentBindings(ctx, id)).rejects.toThrow("PITCH_DENIED");
  });

  it("拒绝浏览器提交替换场景和放宽预览授权", () => {
    expect(recoveryCommandSchema.safeParse(replacement).success).toBe(true);
    expect(recoveryCommandSchema.safeParse({ ...replacement, scene: {} }).success).toBe(false);
    expect(recoveryCommandSchema.safeParse({ ...preview, verify: true }).success).toBe(false);
  });

  it("在返回 SVG 前重新核验所选单页和项目版本", async () => {
    const [scene] = await layoutSlides(content, STUDIO_THEME, "two-columns");
    rpc.mockResolvedValueOnce({ ...stored, scene }).mockResolvedValueOnce({});
    const result = await handleRecoveryCommand(ctx, preview);
    expect(result).toEqual({ svg: expect.stringMatching(/<svg\b/) });
    expect(rpc.mock.calls).toEqual([
      [ctx, { ...target, action: "workspace_recovery_preview" }],
      [ctx, { ...target, action: "workspace_recovery_preview", verify: true }],
    ]);
    rpc.mockResolvedValueOnce({ ...stored, scene }).mockRejectedValueOnce(new Error("PITCH_DENIED"));
    await expect(handleRecoveryCommand(ctx, preview)).rejects.toThrow("PITCH_DENIED");
  });

  it("只按服务端读取的固定素材出图并提交原版本检查", async () => {
    const resolved = { projectId: id, version: 2, title: "已恢复", status: "resolved", replacementAllowed: true, pages: [] };
    rpc.mockResolvedValueOnce(stored).mockResolvedValueOnce(resolved);
    await expect(handleRecoveryCommand(ctx, replacement)).resolves.toEqual(resolved);
    expect(rpc.mock.calls).toEqual([
      [ctx, { ...replacement, action: "workspace_recovery_asset" }],
      [ctx, { ...replacement, action: "workspace_recovery_repair", scene: expect.objectContaining({
        elements: expect.arrayContaining([expect.objectContaining({ purpose: "footer", text: "2" })]),
      }) }],
    ]);
    rpc.mockRejectedValueOnce(new Error("PITCH_DENIED"));
    await expect(handleRecoveryCommand(ctx, replacement)).rejects.toThrow("PITCH_DENIED");
    expect(rpc).toHaveBeenCalledTimes(3);
  });
});
