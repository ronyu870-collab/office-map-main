import { slideContentSchema, type SlideContent } from '../contracts/content';
import type { SceneElement } from '../contracts/scene';

export type PageBlock = SlideContent['blocks'][number];
export type PageEvidence = readonly PageBlock[];
type Paragraph = Extract<PageBlock, { kind: 'paragraph' }>;

/** Measure each original paragraph using the same wrapping and blank lines as
 * the combined stream, keeping the source block on every visible fragment. */
export function sourcedBlockLines<T extends PageBlock>(blocks: readonly T[], textOf: (block: T) => string, wrap: (text: string) => string[]) {
  return blocks.flatMap((block, index) => [
    ...(index ? [{ text: '', block: undefined }] : []),
    ...wrap(textOf(block)).map(text => ({ text, block })),
  ]);
}

export function sourcedParagraphLines(paragraphs: readonly Paragraph[], wrap: (text: string) => string[]) {
  return sourcedBlockLines(paragraphs, block => block.text, wrap);
}

export function lineEvidence(lines: ReturnType<typeof sourcedBlockLines>): PageEvidence {
  return [...new Set(lines.flatMap(line => line.block ? [line.block] : []))];
}

export function projectPageEvidence(content: SlideContent, evidence: PageEvidence, elements: readonly SceneElement[]): SlideContent {
  const usedMedia = new Set(elements.flatMap(element => element.kind === 'image' ? [
    `${element.mediaAssetId}:${element.mediaVersion}`,
  ] : []));
  const visible = new Set(evidence);
  const blocks = content.blocks.filter(block => visible.has(block)).flatMap((block): PageBlock[] => {
    if (block.kind === 'image' && !usedMedia.has(`${block.mediaAssetId}:${block.mediaVersion}`)) return [];
    if (block.kind !== 'team') return [block];
    return [{ ...block, members: block.members.map(member => {
      if (!member.mediaAssetId || usedMedia.has(`${member.mediaAssetId}:${member.mediaVersion}`)) return member;
      const { mediaAssetId: _asset, mediaVersion: _version, ...copy } = member;
      void _asset;
      void _version;
      return copy;
    }) }];
  });
  const used = new Set(blocks.flatMap(block => block.sourceIds));
  const blockSources = new Set(content.blocks.flatMap(block => block.sourceIds));
  return slideContentSchema.parse({
    ...content,
    blocks,
    sources: content.sources.filter(source => used.has(source.id) || (!source.visual && !blockSources.has(source.id))),
  });
}
