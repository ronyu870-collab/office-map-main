import { createContext, useContext } from 'react';
import type { PitchCanvasInput } from '@/src/lib/pitch-v2/draft-store';
import { businessKeyPart } from '@/src/lib/drafts/registry';
import { pitchChartSchema, type PitchChart } from '@/src/lib/pitch-v2/types';

type State = {
  slideId: string;
  inputs?: PitchCanvasInput[];
  change: (input: PitchCanvasInput) => void;
  moveCells?: (update: (field: string) => string | undefined) => void;
};

export const CanvasDraft = createContext<State | null>(null);

export function useCanvasInput(label: string, value: number | string | null | undefined | PitchChart) {
  const context = useContext(CanvasDraft);
  const field = /^chart:\d+:(?:\d+|xAxis|size|changes)$/.test(label) ? label : businessKeyPart('control/' + label);
  const base = businessKeyPart('base/' + (value && typeof value === 'object'
    ? JSON.stringify(pitchChartSchema.safeParse(value).data ?? value) : String(value)));
  const saved = context?.inputs?.find(item => item.slideId === context.slideId && item.field === field);
  const input = saved?.base === base ? saved : undefined;
  function set(next?: Pick<PitchCanvasInput, 'chart' | 'text'>) {
    if (context && (next || saved)) context.change({ slideId: context.slideId, field, base, ...next });
  }
  return { input, set };
}

// Row labels and series names are editable and can repeat. Keep unfinished
// numeric cells aligned with their neighbours across insertions and removals.
export function shiftChartCell(field: string, axis: 'row' | 'column', index: number, delta: 1 | -1) {
  if (!field.startsWith('chart:')) return field;
  const parts = field.split(':');
  const position = axis === 'row' ? 1 : 2;
  const previous = Number(parts[position]);
  if (!Number.isInteger(previous) || previous < index) return field;
  if (previous === index && delta < 0) return;
  parts[position] = String(previous + delta);
  return parts.join(':');
}

export function useChartCells() {
  const context = useContext(CanvasDraft);
  return (axis: 'row' | 'column', index: number, delta: 1 | -1) =>
    context?.moveCells?.(field => shiftChartCell(field, axis, index, delta));
}
