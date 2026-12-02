import type { WorkspaceDetail } from "@/src/lib/pitch/workspace/protocol";
import {
  canScaleObject, objectId, objectOverlap, objectRotation, sceneObjectGroups, canMoveObject, textAnchors,
  type ObjectGroup, type ObjectMove, type ObjectText,
} from "@/src/lib/pitch/workspace/object-layout";
import { draftOf, type Draft } from "./client";

export type DraftEdit = (draft: Draft, base: WorkspaceDetail) => Draft;
export type CanvasChanges = { moves: ObjectMove[]; texts: ObjectText[]; order?: string[]; groups?: ObjectGroup[] };
type Page = WorkspaceDetail["slides"][number];

export function replayDraft(base: WorkspaceDetail, changes: readonly DraftEdit[]) {
  return changes.reduce((draft, change) => change(draft, base), draftOf(base));
}

export function updateDraftPage(id: string, change: Partial<Draft["pages"][number]>): DraftEdit {
  return draft => ({ ...draft, pages: draft.pages.map(page => page.id === id ? { ...page, ...change } : page) });
}

export function updateCanvasDraft(id: string, page: Page, before: CanvasChanges, after: CanvasChanges): DraftEdit {
  const entries = page.scene.elements.map((element, index) => ({ element, id: objectId(element, index) }));
  const targetMoves = entries.flatMap(({ element, id }) => {
    const old = before.moves.find(move => move.id === id);
    const next = after.moves.find(move => move.id === id);
    if (JSON.stringify(old) === JSON.stringify(next)) return [];
    return [{ id, x: next?.x ?? element.x, y: next?.y ?? element.y,
      ...(canScaleObject(element) ? { width: element.w * (next?.scale ?? 1),
        rotation: next?.rotation ?? objectRotation(element), allowOverlap: next?.allowOverlap ?? objectOverlap(element) } : {}) }];
  });
  const targets = new Map<string, string>();
  const anchors = textAnchors(page.scene, page.content);
  for (const id of new Set([...before.texts, ...after.texts].map(item => item.id))) {
    const old = before.texts.find(item => item.id === id);
    const next = after.texts.find(item => item.id === id);
    if (old?.text === next?.text) continue;
    const anchor = anchors.get(id);
    const block = anchor?.kind === "paragraph" ? page.content.blocks[anchor.block] : undefined;
    const original = anchor?.kind === "title" ? page.content.title : block?.kind === "paragraph" ? block.text : undefined;
    if (next || original !== undefined) targets.set(id, next?.text ?? original!);
  }
  const order = JSON.stringify(before.order) !== JSON.stringify(after.order)
    ? after.order ?? entries.filter(entry => canMoveObject(entry.element)).map(entry => entry.id) : undefined;
  const groups = JSON.stringify(before.groups) !== JSON.stringify(after.groups)
    ? after.groups ?? sceneObjectGroups(entries) : undefined;

  return (draft, base) => {
    const pending = draft.pages.find(slide => slide.id === id);
    const original = base.slides.find(slide => slide.id === (pending?.duplicateOf ?? id));
    if (!original || !pending) return draft;
    const geometry = new Map(original.scene.elements.map((element, index) => [objectId(element, index), element]));
    const moves = new Map(pending.objectMoves?.map(move => [move.id, move]));
    for (const { width, ...target } of targetMoves) {
      const element = geometry.get(target.id);
      if (!element) continue;
      const scale = width === undefined ? 1 : Math.round(width / element.w * 1e8) / 1e8;
      const { id, x, y, rotation, allowOverlap } = target;
      const angleChanged = rotation !== undefined && rotation !== objectRotation(element);
      const overlapChanged = allowOverlap !== undefined && allowOverlap !== objectOverlap(element);
      if (x === element.x && y === element.y && scale === 1 && !angleChanged && !overlapChanged) moves.delete(id);
      else moves.set(id, { id, x, y, ...(scale !== 1 ? { scale } : {}),
        ...(angleChanged ? { rotation } : {}), ...(overlapChanged ? { allowOverlap } : {}) });
    }
    const texts = new Map(pending.objectTexts?.map(text => [text.id, text]));
    for (const [id, text] of targets) {
      const element = geometry.get(id);
      if (element?.kind !== "text") continue;
      if (element.text === text) texts.delete(id);
      else texts.set(id, { id, text });
    }
    const baseEntries = [...geometry].map(([id, element]) => ({ id, element }));
    const originalOrder = baseEntries.filter(entry => canMoveObject(entry.element)).map(entry => entry.id);
    const originalGroups = sceneObjectGroups(baseEntries);
    return updateDraftPage(id, {
      objectMoves: moves.size ? [...moves.values()] : undefined,
      objectTexts: texts.size ? [...texts.values()] : undefined,
      objectOrder: order ? JSON.stringify(order) !== JSON.stringify(originalOrder) ? order : undefined : pending.objectOrder,
      objectGroups: groups ? JSON.stringify(groups) !== JSON.stringify(originalGroups) ? groups : undefined : pending.objectGroups,
    })(draft, base);
  };
}
