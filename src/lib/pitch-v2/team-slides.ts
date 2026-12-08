import { z } from 'zod';
import { pitchBudgetText, privatePitchPattern } from './brief-material';
import { pitchMediaCatalog } from './media-catalog';
import { pitchSlideSchema, type PitchSlide } from './types';

const publicPhotos = new Set(pitchMediaCatalog.map(photo => photo.src));
const privateKeys = new Set([
  'speakernotes', 'clientlogo', 'stackingreference', 'handofffingerprint', 'restrictedsource', 'privatebrief', 'briefmaterial',
  'sourcenote', 'cataloggenerated', 'budget', 'monthlybudget', 'rentbudget', 'clientbudget', 'clientbottomline', 'privatenotes', 'privatefields', 'handoff', 'contacts',
]);
const contactDetails = /(?:[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?<!\d)1[3-9]\d{9}(?!\d))/i;
const sensitiveLabel = /客户(?:名称|全称|公司|联系人)|手机|电话|邮箱|微信|客户预算|client name|contact|phone|email/i;

export const teamSourceError = '受限来源或私有销控页无法收藏到团队页';
export const teamCapacityError = '团队收藏已达 60 页上限，请先移除旧页再收藏';
const sourceSchema = z.strictObject({
  restrictedSource: z.literal(true).optional(),
  projectSource: z.literal(true).optional(),
});
export type TeamSlideSource = z.infer<typeof sourceSchema>;

export function isRestrictedTeamSlide(input: unknown, source?: TeamSlideSource): boolean {
  if (source?.restrictedSource || source?.projectSource) return true;
  function restricted(value: unknown): boolean {
    if (Array.isArray(value)) return value.some(restricted);
    if (!value || typeof value !== 'object') return false;
    const fields = value as Record<string, unknown>;
    if (fields.kind === 'stacking-plan' || (typeof fields.id === 'string' && /^(?:handoff|ai-reference|workspace-reference)(?:-|$)/i.test(fields.id))) return true;
    if (typeof fields.sourceNote === 'string' && /私有|受限|销控快照|项目快照|受权原件|内部原件|restricted source|private project/i.test(fields.sourceNote)) return true;
    return Object.entries(fields).some(([key, item]) =>
      Boolean(item) && /^(?:stackingReference|restrictedSource|handoffFingerprint|handoffEvidence|aiEvidence|sourceProject|sourceReference|reference|handoff)$/i.test(key)
      || restricted(item));
  }
  return restricted(input);
}

export function reusablePitchSlide(input: unknown): PitchSlide | undefined {
  if (isRestrictedTeamSlide(input)) return;
  const parsed = pitchSlideSchema.safeParse(input);
  if (!parsed.success) return;
  const original = parsed.data;
  const note = original.speakerNotes?.trim();
  const sensitive = (value: string) => privatePitchPattern.test(value) || pitchBudgetText.test(value) || contactDetails.test(value)
    || Boolean(note && value.includes(note));

  function scrub(value: unknown): unknown {
    if (typeof value === 'string') return sensitive(value) ? '—' : value;
    if (Array.isArray(value)) return value.map(scrub).filter(item => item !== undefined);
    if (!value || typeof value !== 'object') return value;
    const fields = value as Record<string, unknown>;
    if ('src' in fields) {
      if (typeof fields.src !== 'string' || !publicPhotos.has(fields.src)) return undefined;
      return { ...fields, alt: typeof fields.alt === 'string' && !sensitive(fields.alt) ? fields.alt : '楼宇照片' };
    }
    if (typeof fields.label === 'string' && sensitiveLabel.test(fields.label)) {
      return { ...Object.fromEntries(Object.entries(fields).filter(([key]) => !privateKeys.has(key.toLowerCase())).map(([key, item]) => [key, scrub(item)])),
        label: '—', ...('value' in fields && { value: '—' }) };
    }
    return Object.fromEntries(Object.entries(fields).filter(([key]) => !privateKeys.has(key.toLowerCase())).map(([key, item]) => [key, scrub(item)]));
  }

  const cleaned = scrub(original) as Record<string, unknown>;
  if (original.kind === 'location-schematic') {
    if (original.sourceNote && !sensitive(original.sourceNote)) cleaned.sourceNote = original.sourceNote;
    delete cleaned.followCandidates;
  }
  if (original.kind === 'closing-contact') cleaned.contacts = [];
  if (cleaned.title === '—') cleaned.title = '团队常用页';
  // The shared row carries a new page identifier, never a binding to its original proposal.
  cleaned.id = 'team-template';
  const result = pitchSlideSchema.safeParse(cleaned);
  if (result.success) return result.data;
}

export const teamSlideSchema = z.object({
  id: z.uuid(),
  slide: pitchSlideSchema,
  canDelete: z.boolean(),
});
export type TeamSlide = z.infer<typeof teamSlideSchema>;
export const teamSlidesSchema = z.object({ items: z.array(teamSlideSchema).max(60) });
export const teamSlideWriteSchema = z.strictObject({ id: z.uuid(), slide: z.unknown(), source: sourceSchema.optional() });
