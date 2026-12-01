import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { SlideContent, SourceReference } from "../contracts/content";
import type { SlideScene } from "../contracts/scene";
import { STUDIO_THEME } from "../design/theme";
import { layoutSlides } from "../layout/engine";
import { id } from "../proposals/__tests__/fixture";
import { proposalPageSelectionText } from "./proposal-page-protocol";
import { buildProposalPageReview, proposalMaterialBindingsForPages, selectedProposalPageIndexes } from "./proposal-page-selection";

const source: SourceReference = { id: id(1), kind: "record", label: "合成正式指标", locator: `隔离结果 ${id(1)}`, recordId: id(1),
  version: "transport-1", dataAsOf: "2026-06-30" };
const content: SlideContent = { protocol: "colliers-pitch/1", title: "合成季度结果", locale: "zh", dataAsOf: source.dataAsOf,
  disclosure: "internal", isTestData: true, sources: [source], blocks: [{ kind: "paragraph", text: "合成数据口径", sourceIds: [source.id] }] };
const scene: SlideScene = { protocol: "colliers-pitch/1", width: 13.333333, height: 7.5, layoutId: "two-columns", layoutVersion: 2,
  themeId: "test", themeVersion: 1, elements: [{ kind: "text", text: "可见片段", role: "body", bold: false, x: 1, y: 2, w: 5, h: 1 }] };
const select = (paginationFingerprint: string, pageKeys: string[]) => ({
  paginationFingerprint, pageKeys,
  selectionFingerprint: createHash("sha256").update(proposalPageSelectionText(paginationFingerprint, pageKeys)).digest("hex"),
});

describe("physical proposal review", () => {
  it("summarizes distinct visible row ranges from a single multi-page table", async () => {
    const contentWithTable: SlideContent = { ...content, blocks: [{
      kind: "table", columns: ["楼宇", "租金"], sourceIds: [source.id],
      rows: Array.from({ length: 24 }, (_, index) => [`样本楼宇 ${String(index + 1).padStart(2, "0")}`, 170 + index]),
    }] };
    const scenes = await layoutSlides(contentWithTable, STUDIO_THEME, "data-table");
    expect(scenes.length).toBeGreaterThan(1);
    const review = buildProposalPageReview("table/1", scenes.map((scene, index) => ({
      id: id(20 + index), pageKind: "comparison", content: contentWithTable, scene,
    })));
    expect(new Set(review.pages.map(page => page.summary)).size).toBe(scenes.length);
    for (const [index, physical] of scenes.entries()) {
      const table = physical.elements.find(element => element.kind === "table")!;
      const first = table.rows[0][0];
      const last = table.rows.at(-1)?.[0];
      const expected = first === last ? first : `${first}至${last}`;
      expect(review.pages[index].summary).toBe(`${expected} · 楼宇 / 租金`);
    }
  });

  it("keeps reviewed physical order, cover and real evidence; rejects a stale or forged selection", () => {
    const review = buildProposalPageReview("parent-version/4", [
      { id: id(8), pageKind: "cover", content, scene },
      { id: id(9), pageKind: "facts", content, scene, formalEvidence: true },
      { id: id(10), pageKind: "facts", content, scene, formalEvidence: true },
      { id: id(11), pageKind: "photo", content, scene },
    ]);
    const verify = (keys: string[], hash = review.paginationFingerprint) => selectedProposalPageIndexes(review, select(hash, keys));
    expect(verify(["page-01", "page-03"])).toEqual([0, 2]);
    for (const bad of [["page-02"], ["page-01", "page-04"], ["page-03", "page-01"], ["page-01", "page-03", "page-49"]]) {
      expect(() => verify(bad)).toThrow("PITCH_PROPOSAL_REVIEW_REQUIRED");
    }
    expect(() => verify(["page-01", "page-03"], "5".repeat(64))).toThrow("PITCH_PROPOSAL_REVIEW_REQUIRED");
    expect(review.pages[0]).toMatchObject({ lockedReason: expect.any(String), summary: "可见片段", elements: [expect.objectContaining({ kind: "text" })] });
  });

  it("ignores ephemeral query IDs and binds actual physical arrangement and scoped evidence", () => {
    const nextId = id(2);
    const nextSource = { ...source, id: nextId, recordId: nextId, locator: `隔离结果 ${nextId}`, version: "transport-2" };
    const nextContent: SlideContent = { ...content, sources: [nextSource], blocks: [{ kind: "paragraph", text: "合成数据口径", sourceIds: [nextId] }] };
    const first = buildProposalPageReview("same", [{ id: id(8), pageKind: "scope", content, scene }], new Map([[id(1), "binding"]]));
    const next = (nextScene: SlideScene, key: string) => buildProposalPageReview("same",
      [{ id: id(9), pageKind: "scope", content: nextContent, scene: nextScene }], new Map([[nextId, key]])).paginationFingerprint;
    expect(next(scene, "binding")).toBe(first.paginationFingerprint);
    expect(next(scene, "changed-binding")).not.toBe(first.paginationFingerprint);
    expect(next({ ...scene, elements: [{ ...scene.elements[0], x: 3 }] }, "binding")).not.toBe(first.paginationFingerprint);
  });

  it("retains only versioned library bindings cited by selected actual content", () => {
    const kept = { ...source, kind: "record" as const, recordId: id(3), version: "4", locator: "Pitch Library v4" };
    const candidates = [{ id: id(3), version: 4 }, { id: id(3), version: 3 }, { id: id(4), version: 4 }];
    expect(proposalMaterialBindingsForPages(candidates, [{ content: { sources: [kept] } }])).toEqual([candidates[0]]);
  });
});
