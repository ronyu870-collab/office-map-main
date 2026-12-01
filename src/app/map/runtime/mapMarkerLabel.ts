const MAX_LABEL_GRAPHEMES = 16;

export const MAP_BUILDING_LABEL_STYLE = {
  fontSize: 12,
  fontWeight: '600',
  fillColor: '#26394d',
  strokeColor: '#f8fafc',
  strokeWidth: 2,
  padding: '1, 2',
  fold: false,
} as const;

const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' });

// Full names remain in the detail/hover record. Map labels must never become
// a tall text column or split an emoji/combining character at the cut.
export function mapBuildingLabel(name: string): string {
  const compact = name.trim().replace(/\s+/g, ' ');
  const parts = Array.from(segmenter.segment(compact), part => part.segment);
  return parts.length <= MAX_LABEL_GRAPHEMES ? compact : parts.slice(0, MAX_LABEL_GRAPHEMES - 1).join('') + '…';
}
