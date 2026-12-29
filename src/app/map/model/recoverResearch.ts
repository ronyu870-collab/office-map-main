import { z } from 'zod';
import { isDraftObject } from '@/src/lib/drafts/form';
import type { SubmarketProfileDraft } from './submarketProfile';

// Drafts can be half-written. Validate the editable shape without requiring
// a complete report, public source URLs or a final publishing date.
const list = z.array(z.string());
const value = z.union([z.string(), list]);
const fields = z.record(z.string(), value);
const textRow = z.record(z.string(), z.string());
const sourced = z.object({ sourceIds: list }).catchall(z.string());
const projects = z.array(z.object({ sourceIds: list.optional() }).catchall(z.string()));
const sources = z.array(z.record(z.string(), z.string().nullable()));
const guide = z.object({ location: fields, industry: fields, amenities: fields, selectionAdvice: fields });
const structure = z.discriminatedUnion('version', [
  z.looseObject({
    version: z.literal(1), sources, facts: z.array(sourced.extend({
      lines: list.optional(), measure: textRow.nullish(),
    })), observations: z.array(sourced), projects: z.array(sourced),
  }).catchall(z.string()),
  z.looseObject({
    version: z.literal(2), sources: sources.optional(), tags: list, highlights: z.array(textRow), guide, projects,
  }).catchall(z.string()),
]);
const profile = z.looseObject({
  headline: z.string(), overview: z.string(), industries: z.string(), transport: z.string(),
  demographics: z.array(textRow), policies: z.array(textRow), insights: z.array(textRow),
  research: structure.nullish(),
});

export function recoverResearch(saved: unknown, original: SubmarketProfileDraft): SubmarketProfileDraft {
  if (!isDraftObject(saved) || !Object.keys(saved).some(key => Object.hasOwn(profile.shape, key))) {
    throw new Error('该商圈草稿缺少研究内容。');
  }
  const merged = { ...original, ...saved } as SubmarketProfileDraft;
  if (!profile.safeParse(merged).success) throw new Error('暂时无法读取这份研究草稿。');
  return merged;
}
