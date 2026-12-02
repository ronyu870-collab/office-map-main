import { createHash } from "node:crypto";
import type { SlideContent, SourceReference } from "../contracts/content";
import type { SceneElement, SlideScene } from "../contracts/scene";
import { cellText } from "../render/format";
import {
  proposalPageReviewSchema, proposalPageSelectionText, type ProposalPageReview, type ProposalPageSelection, type ReviewedPhysicalPage,
} from "./proposal-page-protocol";

type PhysicalPage = { id: string; pageKind: string; content: SlideContent; scene: SlideScene; formalEvidence?: boolean };

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function assertProposalPageSelectionFingerprint(selection: ProposalPageSelection) {
  if (selection.selectionFingerprint !== hash(proposalPageSelectionText(selection.paginationFingerprint, selection.pageKeys)))
    throw new Error("PITCH_PROPOSAL_REVIEW_REQUIRED");
}

function tableSummary(table: Extract<SceneElement, { kind: "table" }>, locale: string) {
  const english = locale.startsWith("en");
  const labels = table.rows.map(row => cellText(row[0] ?? "").trim().replace(/\s+/g, " ").slice(0, 80)).filter(Boolean);
  const first = labels[0];
  const last = labels.at(-1);
  const range = first && last && first !== last ? [first, last].join(english ? " to " : "至")
    : [...new Set(labels)].slice(0, 3).join(" / ") || `${table.rows.length}${english ? " rows" : " 行"}`;
  return `${range} · ${table.columns.join(" / ")}`;
}

function physicalSummary(scene: SlideScene, content: SlideContent) {
  const tables = scene.elements.filter(element => element.kind === "table").map(table => tableSummary(table, content.locale));
  const texts = scene.elements.flatMap(element => element.kind === "text" && element.role === "body"
    && element.purpose !== "source" && element.purpose !== "footer" ? [element.text.trim()] : []);
  const visuals = scene.elements.flatMap(element => {
    if (element.kind === "chart") return [element.series.map(series => series.name).join(" / ")];
    if (element.kind === "map") return [element.points.map(point => point.label).join(" / ")];
    if (element.kind === "image") return [element.alt];
    return [];
  });
  return [...new Set([...tables, ...texts, ...visuals])].filter(Boolean).slice(0, 4).join(" · ").replace(/\s+/g, " ").slice(0, 500)
    || content.subtitle?.slice(0, 500) || content.title;
}

function physicalPhotos(scene: SlideScene, content: SlideContent) {
  return [...new Map(scene.elements.flatMap(element => {
    if (element.kind !== "image") return [];
    const matching = content.sources.find(source => source.visual?.id === element.mediaAssetId && source.visual.version === element.mediaVersion);
    if (matching?.visual && matching.visual.kind !== "photo") return [];
    if (!matching && content.blocks.some(block => block.kind === "map")) return [];
    const label = (element.alt || matching?.label || (content.locale === "en" ? "Image" : "图片")).slice(0, 240);
    const pin = matching?.visual;
    const preview = matching?.kind === "record" && pin?.kind === "photo" && pin.origin.type === "building-photo"
      && pin.buildingIds.length === 1 && pin.buildingIds[0] === pin.origin.buildingId && matching.recordId === pin.origin.photoId
      && matching.sha256 === pin.contentHash && matching.version === pin.versionHash
      ? { ...pin, caption: label, source: { id: matching.id, kind: matching.kind, label: matching.label, recordId: matching.recordId,
        sha256: matching.sha256, version: matching.version, visual: pin } } : undefined;
    return [[`${element.mediaAssetId}:${element.mediaVersion}`, { id: element.mediaAssetId, version: element.mediaVersion, label,
      ...(preview ? { preview } : {}) }]] as const;
  })).values()].slice(0, 30);
}

function describePhysicalPage(page: PhysicalPage, index: number, singleEvidence: boolean): ReviewedPhysicalPage {
  const { scene, content } = page;
  const key = `page-${String(index + 1).padStart(2, "0")}`;
  const cover = page.pageKind === "cover" || scene.layoutId === "cover";
  const lockedReason = cover ? (content.locale === "en" ? "The cover identifies the proposal." : "封面标明提案名称。")
    : singleEvidence && page.formalEvidence ? (content.locale === "en" ? "This is the only page with required formal evidence." : "本页是唯一带正式来源的内容，需保留。")
      : undefined;
  const elements = scene.elements.filter(element => !(element.kind === "shape" && element.background)
    && !(element.kind === "text" && element.purpose === "footer")).slice(0, 30);
  const fraction = (position: number, total: number) => Number(Math.min(1, Math.max(0, position / total)).toFixed(4));
  return {
    key, pageKind: page.pageKind, layoutId: scene.layoutId, title: content.title, summary: physicalSummary(scene, content),
    sources: [...new Map(content.sources.map(source => [JSON.stringify([source.label, source.dataAsOf]),
      { label: source.label, asOf: source.dataAsOf }])).values()],
    photos: physicalPhotos(scene, content),
    elements: elements.map(element => ({ kind: element.kind, x: fraction(element.x, scene.width), y: fraction(element.y, scene.height),
      width: fraction(element.w, scene.width), height: fraction(element.h, scene.height) })),
    ...(page.formalEvidence ? { formalEvidence: true } : {}),
    ...(lockedReason ? { lockedReason } : {}),
  };
}

function canonicalContent(content: SlideContent, stableRecordSources: ReadonlyMap<string, string>) {
  const indices = new Map(content.sources.map((source, index) => [source.id, index]));
  const sources = content.sources.map(source => {
    // Query receipt identifiers, timestamps and transport versions change on
    // every read. Use the authorized business receipt/evidence hash instead.
    const key = !source.visual && source.recordId && stableRecordSources.get(source.recordId);
    if (!key) return source;
    const { id, locator, recordId, version: _version, ...stable } = source;
    void id;
    void _version;
    return { ...stable, locator: locator.replaceAll(recordId ?? "", key), recordId: key, version: key };
  });
  return { ...content, sources, blocks: content.blocks.map(block => ({ ...block, sourceIds: block.sourceIds.map(id => indices.get(id)) })) };
}

export function buildProposalPageReview(
  fingerprint: string, actual: readonly PhysicalPage[], stableRecordSources: ReadonlyMap<string, string> = new Map(),
) {
  const singleEvidence = actual.filter(page => page.formalEvidence).length === 1;
  const pages = actual.map((page, index) => describePhysicalPage(page, index, singleEvidence));
  const paginationFingerprint = hash(JSON.stringify(["pitch-proposal-pagination/1", fingerprint, actual.map((page, index) => [
    pages[index].key, page.pageKind, pages[index].lockedReason, pages[index].formalEvidence, canonicalContent(page.content, stableRecordSources), page.scene,
  ])]));
  return proposalPageReviewSchema.parse({ paginationFingerprint, pages });
}

export function selectedProposalPageIndexes(review: ProposalPageReview, selection: ProposalPageSelection) {
  assertProposalPageSelectionFingerprint(selection);
  const requested = new Set(selection.pageKeys);
  const positions = review.pages.flatMap((page, index) => requested.has(page.key) ? [index] : []);
  if (review.paginationFingerprint !== selection.paginationFingerprint || positions.length !== selection.pageKeys.length
    || review.pages.some(page => page.lockedReason && !requested.has(page.key))
    || (review.pages.some(page => page.formalEvidence) && !positions.some(position => review.pages[position].formalEvidence))
    || positions.some((position, index) => review.pages[position].key !== selection.pageKeys[index]))
    throw new Error("PITCH_PROPOSAL_REVIEW_REQUIRED");
  return positions;
}

export function proposalSourceMatchesReceipt(source: SourceReference, result: {
  resultId: string;
  sourceKeys?: readonly { table: string; recordId: string; recordVersion: string; field: string }[];
}) {
  return source.kind === "record" && (source.recordId === result.resultId || !!result.sourceKeys?.some(key =>
    source.recordId === key.recordId && source.version === key.recordVersion && source.locator === `${key.table}/${key.recordId}/${key.field}`));
}

export function proposalMaterialBindingsForPages(
  bindings: readonly { id: string; version: number }[], pages: readonly { content: { sources: SourceReference[] } }[],
) {
  const cited = new Set(pages.flatMap(page => page.content.sources.flatMap(source => source.kind === "record"
    && source.locator === `Pitch Library v${source.version}` ? [`${source.recordId}:${source.version}`] : [])));
  const checked = new Map(bindings.filter(binding => cited.has(`${binding.id}:${binding.version}`))
    .map(binding => [`${binding.id}:${binding.version}`, binding]));
  return [...checked.values()];
}
