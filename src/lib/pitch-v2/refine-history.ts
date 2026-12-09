import { z } from 'zod';
import { cleanPitchText } from './intake';

export const MAX_SAVED_REFINE_TURNS = 30;
export const MAX_REFINE_CONTEXT_TURNS = 6;

export function cleanRefineHistoryText(value: string, privateNotes: readonly string[] = [], relatedText?: string) {
  const result = cleanPitchText(value, relatedText);
  return result.privateMaterial || !result.text.trim() || privateNotes.some(note => value.normalize('NFKC').includes(note.normalize('NFKC')))
    ? '已隐藏敏感内容' : result.text.trim();
}

export function sanitizeRefineTurn<T extends { instruction: string; summary: string }>(turn: T, privateNotes?: readonly string[]): T {
  return { ...turn, instruction: cleanRefineHistoryText(turn.instruction, privateNotes, turn.summary),
    summary: turn.summary ? cleanRefineHistoryText(turn.summary, privateNotes, turn.instruction) : '' };
}

const refineTurnSchema = z.object({
  instruction: z.string().trim().min(1).max(600),
  summary: z.string().trim().min(1).max(400),
  scope: z.enum(['slide', 'deck']),
  slideId: z.string().min(1).max(256),
  affectedPages: z.number().int().nonnegative(),
  undone: z.boolean().optional(),
}).transform(turn => sanitizeRefineTurn(turn));

export type PersistedRefineTurn = z.infer<typeof refineTurnSchema>;
export const persistedRefineHistorySchema = z.array(refineTurnSchema).max(MAX_SAVED_REFINE_TURNS);
