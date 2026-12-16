const sentenceSegmenter = new Intl.Segmenter(['zh-CN', 'en'], { granularity: 'sentence' });

/** Keep whole sentences, or omit the summary when even its first sentence cannot fit. */
export function leadPitchSentences(value: string | undefined, limit: number): string | undefined {
  const copy = value?.trim();
  if (!copy) return;
  if (copy.length <= limit) return copy;
  let end = 0;
  for (const { index, segment } of sentenceSegmenter.segment(copy)) {
    const boundary = index + segment.trimEnd().length;
    if (boundary > limit) break;
    // A line break may just be a wrap in the source. Require terminal punctuation.
    if (/[。！？.!?][”’"'」』）)]*$/u.test(segment.trimEnd())) end = boundary;
  }
  return end ? copy.slice(0, end) : undefined;
}

/** Cover and executive summary use the decision paragraph before supporting detail. */
export function pitchOpeningSummary(value: string | undefined, limit: number): string | undefined {
  return leadPitchSentences(value?.trim().split(/\r?\n\s*\r?\n/u, 1)[0], limit);
}
