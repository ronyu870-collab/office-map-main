import { visionReadinessValues } from '@/src/lib/intelligence/control/visionReadiness';
import { z } from 'zod';
import { pitchCopy, type PitchLanguage } from './locale';
import { pitchSlideSchema } from './types';

export const pitchVisualInspectionKinds = ['text-wall', 'imbalance', 'isolated-whitespace', 'low-contrast', 'overlap', 'edge'] as const;
export type PitchVisualInspectionKind = typeof pitchVisualInspectionKinds[number];

const slideId = z.string().min(1);
const findingSchema = z.strictObject({
  slideId,
  kind: z.enum(pitchVisualInspectionKinds),
  patch: z.strictObject({ slideId, slides: z.array(pitchSlideSchema).min(1).max(2) }).optional(),
}).refine(({ slideId, patch }) => !patch || patch.slideId === slideId && patch.slides[0].id === slideId);

export const pitchVisualInspectionResultSchema = z.strictObject({
  status: z.enum(['reviewed', 'withheld', 'unavailable', 'no-eligible-slides', 'failed']),
  reason: z.enum(visionReadinessValues).exclude(['ready']).optional(),
  inspectedSlideIds: z.array(slideId).max(4),
  findings: z.array(findingSchema).max(12),
});

export type PitchVisualInspectionFinding = z.infer<typeof findingSchema>;
export type PitchVisualInspectionResult = z.infer<typeof pitchVisualInspectionResultSchema>;

const labels: Record<PitchVisualInspectionKind, readonly [string, string]> = {
  'text-wall': ['正文过密', 'Dense text'],
  imbalance: ['视觉重心失衡', 'Unbalanced composition'],
  'isolated-whitespace': ['留白割裂正文', 'Isolated whitespace'],
  'low-contrast': ['图文对比度不足', 'Low image–text contrast'],
  overlap: ['元素相互遮挡', 'Overlapping elements'],
  edge: ['元素过于贴边', 'Elements too close to edge'],
};

export function pitchVisualInspectionLabel(kind: PitchVisualInspectionKind, language?: PitchLanguage) {
  return pitchCopy(language, ...labels[kind]);
}
