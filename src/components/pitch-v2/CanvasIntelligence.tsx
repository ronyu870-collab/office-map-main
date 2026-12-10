import { Sparkles } from 'lucide-react';
import { createContext, useContext, type MouseEvent } from 'react';
import type { PitchMedia } from '@/src/lib/pitch-v2/types';
import styles from './pitch-v2.module.css';

export type CanvasBlock = { path: string; label: string; kind: 'text' | 'chart' | 'image'; edit?: () => void };
export type CanvasBlockAction = 'concise' | 'strengthen' | 'relayout' | 'replace-image';

export const CanvasIntelligence = createContext<{
  disabled: boolean;
  selectedPath?: string;
  imagePaths?: ReadonlyMap<PitchMedia, string>;
  select: (block: CanvasBlock, trigger: HTMLButtonElement) => void;
  replace: (path: string) => void;
} | undefined>(undefined);

export function useCanvasTouchSelection() {
  const intelligence = useContext(CanvasIntelligence);
  return (event: MouseEvent<HTMLElement>, block: CanvasBlock) => {
    const touch = (event.nativeEvent as PointerEvent).pointerType === 'touch' || window.matchMedia?.('(pointer: coarse)').matches;
    if (!touch || !intelligence || intelligence.disabled) return;
    const trigger = event.currentTarget.querySelector<HTMLButtonElement>('[data-canvas-command]');
    if (!trigger) return;
    intelligence.select(block, trigger);
    return true;
  };
}

export function CanvasBlockTrigger({ path, label, kind = 'text' }: { path: string; label: string; kind?: CanvasBlock['kind'] }) {
  const intelligence = useContext(CanvasIntelligence);
  if (!intelligence) return null;
  const expanded = intelligence.selectedPath === path;
  return <button type="button" className={styles.canvasBlockTrigger} aria-expanded={expanded} data-canvas-command
    aria-label={`AI 调整${label}`} title={`AI 调整${label}`} disabled={intelligence.disabled}
    onClick={event => {
      event.stopPropagation();
      intelligence.select({ path, label, kind }, event.currentTarget);
    }}>
    <Sparkles size={15} aria-hidden="true" />
  </button>;
}
