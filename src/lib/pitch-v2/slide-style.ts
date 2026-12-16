import { safeTextWidth } from '../shared-intelligence/design/spec';
import { estimatePitchTextWidth, pitchTextLeading, wrapPitchTextRuns } from './text-layout';
import { encodePitchRuns } from './emphasis';
import { pitchCanvas, type PitchBox } from './themes';
import type { PresentationDeck } from './presentation';

export const boxStyle = ({ x, y, w, h }: PitchBox) => ({
  left: x / pitchCanvas.width * 100 + '%', top: y / pitchCanvas.height * 100 + '%',
  width: w / pitchCanvas.width * 100 + '%', height: h / pitchCanvas.height * 100 + '%',
});
export const displaySize = (size: number) => size / pitchCanvas.width * 100 + 'cqw';
export function slideTextLayout(mark: Extract<PresentationDeck['slides'][number]['marks'][number], { kind: 'text' }>) {
  const text = mark.fixedLines || mark.balanced ? wrapPitchTextRuns(mark.text, safeTextWidth(mark.box.w),
    line => estimatePitchTextWidth(line, mark.size), mark.balanced).map(encodePitchRuns).join('\n') : mark.text;
  const count = mark.fixedLines || mark.balanced ? text.split('\n').length
    : wrapPitchTextRuns(text, mark.box.w - (mark.bold ? .5 : .1), line => estimatePitchTextWidth(line, mark.size)).length;
  const leading = Math.min(pitchTextLeading, (mark.box.h / mark.size - (mark.serif ? .08 : 0)) / count);
  return { text, leading: count > 1 ? leading : Math.min(1.24, leading) };
}
