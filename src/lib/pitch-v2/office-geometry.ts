import { layoutLimits, safeTextWidth } from '../shared-intelligence/design/spec';
import { pitchCanvas, type PitchBox, type PitchMark } from './themes';

export const officeMargin = { x: pitchCanvas.width * .1 + 1, y: pitchCanvas.height * .1 + 1 };
type Block = Extract<PitchMark, { kind: 'text' | 'image' | 'chart' | 'table' }>;
const content = (m: PitchMark): m is Block => ['text', 'image', 'chart', 'table'].includes(m.kind);

// Apply a single coordinate transform per page, including borders, diagram anchors and chart labels.
export function officeGeometry(kind: string, source: PitchMark[]) {
  const bounds = source.flatMap(mark => {
    if (mark.kind === 'line') return [{ x: Math.min(mark.x1, mark.x2), y: Math.min(mark.y1, mark.y2),
      w: Math.abs(mark.x2 - mark.x1), h: Math.abs(mark.y2 - mark.y1) }];
    if (mark.kind === 'polygon') return mark.points.map(p => ({ ...p, w: 0, h: 0 }));
    return [mark.box];
  });
  if (!Object.hasOwn(layoutLimits, kind) || !bounds.length) return { marks: source, project: (b: PitchBox) => b };
  const { width, height } = pitchCanvas;
  const left = Math.min(officeMargin.x, ...bounds.map(b => b.x));
  const top = Math.min(officeMargin.y, ...bounds.map(b => b.y));
  const right = Math.max(width - officeMargin.x, ...bounds.map(b => b.x + b.w));
  const bottom = Math.max(height - officeMargin.y, ...bounds.map(b => b.y + b.h));
  const sx = (width - 2 * officeMargin.x) / (right - left);
  const sy = (height - 2 * officeMargin.y) / (bottom - top);
  const x = (n: number) => officeMargin.x + (n - left) * sx;
  const y = (n: number) => officeMargin.y + (n - top) * sy;
  const project = (b: PitchBox) => ({ x: x(b.x), y: y(b.y), w: b.w * sx, h: b.h * sy });
  const marks = source.map((mark): PitchMark => {
    if (mark.kind === 'polygon') return { ...mark, points: mark.points.map(p => ({ x: x(p.x), y: y(p.y) })) };
    if (mark.kind === 'line') return { ...mark, x1: x(mark.x1), x2: x(mark.x2), y1: y(mark.y1), y2: y(mark.y2) };
    const box = project(mark.box);
    if (mark.kind === 'table') return { ...mark, box, rowHeight: mark.rowHeight * sy,
      columns: mark.columns.map(col => ({ ...col, width: col.width * sx })) };
    return { ...mark, box };
  });
  const blocks = marks.filter(content);
  for (const a of blocks) {
    const b = a.box;
    for (const c of blocks) {
      if (a === c || a.kind !== 'text') continue;
      const d = c.box;
      const overlapX = Math.min(b.x + b.w, d.x + d.w) - Math.max(b.x, d.x);
      const overlapY = Math.min(b.y + b.h, d.y + d.h) - Math.max(b.y, d.y);
      if (overlapX < .01 || overlapY < .01) continue;
      // Some HTML layouts intentionally share a line between left and right aligned labels.
      if (Math.abs(b.y - d.y) < 2 && c.kind === 'text' && a.align === 'left' && c.align === 'right' && d.x > b.x + 16) {
        b.w = d.x - b.x - 1;
      } else if (d.y - b.y >= 16 && overlapY < b.h * .55) b.h = d.y - b.y - .2;
      else if (d.x - b.x >= 24 && overlapX < b.w * .25) b.w = d.x - b.x - .2;
    }
    if (!Number.isFinite(b.x + b.y + b.w + b.h) || b.w <= 0 || b.h <= 0) throw Error('PITCH_INVALID_GEOMETRY');
  }
  return { marks, project };
}

export const officeTableInset = (width: number) => Math.max(2, (width - safeTextWidth(width)) / 2);
