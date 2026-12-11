import { z } from "zod";
import { visualReferenceReceiptSchema } from "../../pitch-shared/contracts/visual-reference";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const pageKey = z.string().regex(/^page-(?:0[1-9]|[1-4][0-9]|50)$/);
const percent = z.number().min(0).max(1);
const photoPreview = visualReferenceReceiptSchema.safeExtend({
  caption: z.string().min(1).max(240),
  source: z.strictObject({
    id: z.uuid(), kind: z.literal("record"), label: z.string().min(1).max(300), sha256: hash,
    version: hash, recordId: z.uuid(), visual: visualReferenceReceiptSchema,
  }),
});
const reviewedPageSchema = z.strictObject({
  key: pageKey,
  layoutId: z.string().min(1).max(100),
  pageKind: z.string().min(1).max(100),
  title: z.string().min(1).max(160),
  summary: z.string().max(500),
  sources: z.array(z.strictObject({ label: z.string().min(1).max(300), asOf: z.iso.date().nullable() })).max(100),
  photos: z.array(z.strictObject({ id: z.uuid(), version: z.number().int().positive(), label: z.string().min(1).max(240),
    preview: photoPreview.optional() })).max(30),
  elements: z.array(z.strictObject({ kind: z.string().min(1).max(24), x: percent, y: percent, width: percent, height: percent })).max(30),
  formalEvidence: z.literal(true).optional(),
  lockedReason: z.string().min(1).max(240).optional(),
});
export const proposalPageReviewSchema = z.strictObject({
  paginationFingerprint: hash,
  pages: z.array(reviewedPageSchema).min(1).max(50),
}).refine(value => new Set(value.pages.map(page => page.key)).size === value.pages.length);
export type ProposalPageReview = z.infer<typeof proposalPageReviewSchema>;
export type ReviewedPhysicalPage = z.infer<typeof reviewedPageSchema>;

export const proposalPageSelectionSchema = z.strictObject({
  paginationFingerprint: hash,
  pageKeys: z.array(pageKey).min(1).max(50).refine(keys => new Set(keys).size === keys.length),
  selectionFingerprint: hash,
});
export type ProposalPageSelection = z.infer<typeof proposalPageSelectionSchema>;

export function proposalPageSelectionText(paginationFingerprint: string, pageKeys: readonly string[]) {
  return JSON.stringify(["pitch-proposal-pages/1", paginationFingerprint, pageKeys]);
}

export async function createProposalPageSelection(paginationFingerprint: string, pageKeys: readonly string[]) {
  const input = new TextEncoder().encode(proposalPageSelectionText(paginationFingerprint, pageKeys));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", input);
  const selectionFingerprint = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
  return proposalPageSelectionSchema.parse({ paginationFingerprint, pageKeys, selectionFingerprint });
}
