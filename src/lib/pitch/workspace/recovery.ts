import { z } from "zod";
import { slideContentSchema } from "../contracts/content";
import { slideSceneSchema } from "../contracts/scene";
import { loadMedia } from "../data/renderWorkflow";
import { mediaRowSchema, pitchRpc, type PitchContext } from "../../pitch-shared/data/store";
import { designThemeSchema } from "../design/theme";
import { LAYOUTS, layoutSlides } from "../layout/engine";
import { LayoutError } from "../layout/metrics";
import { numberDeckPages } from "../layout/pagination";
import { assertSceneQuality } from "../layout/quality";
import { sceneMediaReferences } from "../render/media";
import { fitResolvedVisualImages, getVisualPageReceipts, resolveReferencedVisualMedia } from "../visual-data/resolve";

const projectId = z.uuid();
const target = { projectId, slideId: z.uuid(), expectedVersion: z.number().int().positive() };
const repair = z.union([
  z.strictObject({ mode: z.literal("remove"), action: z.literal("recovery_repair"), ...target }),
  z.strictObject({ mode: z.literal("replace"), action: z.literal("recovery_repair"), ...target,
    assetId: z.uuid(), assetVersion: z.number().int().positive() }),
]);
export const recoveryCommandSchema = z.union([
  z.strictObject({ action: z.literal("recovery"), projectId }),
  z.strictObject({ action: z.literal("recovery_preview"), ...target }),
  z.strictObject({ action: z.literal("recovery_assets"), ...target, q: z.string().trim().max(100).optional() }),
  repair,
]);
const recoverySchema = z.object({
  projectId, version: z.number().int().positive(), title: z.string(), status: z.enum(["resolved", "repair", "blocked"]),
  replacementAllowed: z.boolean(),
  pages: z.array(z.object({ id: z.uuid(), position: z.number().int().positive(), available: z.boolean() })),
});
export type Recovery = z.infer<typeof recoverySchema>;
export type RecoveryAsset = { id: string; version: number; name: string };
const pageSchema = z.object({
  position: z.number().int().positive(), content: slideContentSchema,
  theme: designThemeSchema, media: z.array(mediaRowSchema),
});

export async function handleRecoveryCommand(ctx: PitchContext, command: z.infer<typeof recoveryCommandSchema>) {
  const input = { ...command, action: "workspace_" + command.action };
  if (command.action === "recovery_preview") {
    const { content, scene, theme, media: rows } = pageSchema.extend({ scene: slideSceneSchema }).parse(await pitchRpc(ctx, input));
    const pins = getVisualPageReceipts([content]);
    const resolved = await resolveReferencedVisualMedia(ctx, pins, sceneMediaReferences([scene]), "internal");
    const arranged = fitResolvedVisualImages(scene, resolved);
    const media = await loadMedia(ctx, rows, [arranged], { resolved });
    const { renderSceneSvg } = await import("../render/svg");
    const svg = await renderSceneSvg(arranged, theme, media);
    await resolveReferencedVisualMedia(ctx, pins, [], "internal");
    await pitchRpc(ctx, { ...input, verify: true });
    return { svg };
  }
  if (command.action === "recovery_assets") return pitchRpc(ctx, input);
  if (command.action !== "recovery_repair" || command.mode === "remove") {
    return recoverySchema.parse(await pitchRpc(ctx, input));
  }

  const { content, theme, position, media: rows } = pageSchema.parse(await pitchRpc(ctx, { ...input, action: "workspace_recovery_asset" }));
  // Try standard catalog layouts that can retain all blocks. A replacement
  // cannot silently discard pagination or truncate its approved material.
  const kinds = new Set(content.blocks.map(block => block.kind));
  const candidates = LAYOUTS.filter(layout => content.blocks.every(block => layout.kinds.includes(block.kind)));
  const preferred = kinds.size === 1 && kinds.has("paragraph") ? "two-columns" : kinds.has("image") && kinds.has("paragraph") ? "image-text" : undefined;
  candidates.sort((left, right) => Number(right.id === preferred) - Number(left.id === preferred));
  for (const layout of candidates) {
    let scene;
    try {
      const scenes = await layoutSlides(content, theme, layout.id);
      if (scenes.length !== 1) continue;
      scene = numberDeckPages([{ scene: scenes[0], theme }], position - 1)[0].scene;
      await assertSceneQuality(scene, theme, await loadMedia(ctx, rows, [scene]));
    } catch (error) {
      if (error instanceof LayoutError) continue;
      throw error;
    }
    return recoverySchema.parse(await pitchRpc(ctx, { ...input, scene }));
  }
  throw new LayoutError("PITCH_RECOVERY_LAYOUT", "所选素材无法完整排进单页。请选择更短的素材，或删除这一页。");
}
