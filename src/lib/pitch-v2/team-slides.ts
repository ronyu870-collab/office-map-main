import { isMediaImageUrl } from '@/src/lib/media-library/urls';
import { z } from 'zod';
import { pitchBudgetText, privatePitchPattern } from './brief-material';
import { isBusinessSlideKind } from './business-slides';
import { pitchMediaCatalog, pitchPhotos } from './media-catalog';
import { pitchSlideSchema, type PitchSlide } from './types';

const publicPhotos = new Set(pitchMediaCatalog.map(photo => photo.src));
const propertyPhotos = new Set([
  ...pitchMediaCatalog.filter(photo => ['market', 'interior', 'industry'].includes(photo.category)),
  pitchPhotos.dawn, pitchPhotos.twilight, pitchPhotos.headquarters, pitchPhotos.colliersAtrium,
  pitchPhotos.colliersTowers, pitchPhotos.colliersSkyline, pitchPhotos.colliersLandmark, pitchPhotos.colliersHarbour,
].map(photo => photo.src));
const privateKeys = new Set([
  'speakernotes', 'clientlogo', 'stackingreference', 'handofffingerprint', 'restrictedsource', 'privatebrief', 'briefmaterial',
  'sourcenote', 'cataloggenerated', 'budget', 'monthlybudget', 'rentbudget', 'clientbudget', 'clientbottomline', 'privatenotes', 'privatefields', 'handoff', 'contacts',
]);
const contactDetails = /(?:[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?<!\d)1[3-9]\d{9}(?!\d))/i;
const sensitiveLabel = /客户(?:名称|全称|公司|联系人)|手机|电话|邮箱|微信|客户预算|client name|contact|phone|email/i;
const pinnedSourceNote = /私有|受限|销控快照|楼层销控来源快照|项目快照|受权原件|内部原件|高力(?:国际)?正式季度数据|高力季度楼宇资料|高力(?:国际北京写字楼)?正式季度统计|成交汇总|restricted source|private project|floor availability snapshot|(?:transaction|deal) (?:summary|evidence)|Colliers (?:Beijing office data|quarterly data|building data|market statistics)/i;
const officeContent = /写字楼|商办(?:市场|租赁|项目|选址)|办公(?:选址|租赁|楼宇)|净有效租金|目标迁入|业主(?:报价|直租)|物业费|空置率|免租期|楼层销控|可租(?:面积|楼层|单元)|租赁(?:成本|条款|代理)|招商(?:代理|去化)|续租(?:或|与|对比|方案)|\b(?:office (?:leasing|market|rent|relocation|buildings?)|commercial real estate|rent(?:[- ]free| per)|(?:net effective|asking) rent|lease (?:costs?|terms?|renewal)|(?:office )?vacancy rate|landlord quot(?:e|ing)|floor availability)\b/i;
const propertyCampaign = /(?:\bCBD\b|国贸|金融街|丽泽|望京|楼宇|楼盘|大厦|商务中心)[^。！？；;\n]{0,12}(?:招商|报价)|(?:招商|报价)[^。！？；;\n]{0,12}(?:\bCBD\b|国贸|金融街|丽泽|望京|楼宇|楼盘|大厦|商务中心)|\b(?:CBD|central business district)\s+(?:leasing|tenant(?:ing)?|rental)\b|\b(?:property|building)\s+(?:lease\s+)?(?:quot(?:e|es|ation|ations)|leasing plan)\b/i;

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
    if (typeof fields.sourceNote === 'string' && pinnedSourceNote.test(fields.sourceNote)) return true;
    return Object.entries(fields).some(([key, item]) =>
      Boolean(item) && /^(?:stackingReference|restrictedSource|projectSource|handoffFingerprint|handoffEvidence|aiEvidence|sourceProject|sourceReference|sourceRecordId|sourceReceipt|reference|handoff)$/i.test(key)
      || restricted(item));
  }
  return restricted(input);
}

export function canInsertTeamSlide(slide: PitchSlide, business: boolean) {
  if (isRestrictedTeamSlide(slide)) return false;
  if (!business) return true;
  if (!isBusinessSlideKind(slide.kind) && slide.kind !== 'chart-insight') return false;
  function containsOfficeContent(value: unknown): boolean {
    if (typeof value === 'string') {
      const text = value.normalize('NFKC');
      return propertyPhotos.has(value) || officeContent.test(text) || propertyCampaign.test(text);
    }
    if (Array.isArray(value)) return value.some(containsOfficeContent);
    if (!value || typeof value !== 'object') return false;
    const fields = value as Record<string, unknown>;
    if (typeof fields.heading === 'string' && typeof fields.body === 'string'
      && propertyCampaign.test(`${fields.heading} ${fields.body}`.normalize('NFKC'))) return true;
    return Object.entries(fields).some(([key, item]) => !['id', 'kind', 'variant', 'speakerNotes'].includes(key) && containsOfficeContent(item));
  }
  return !containsOfficeContent(slide);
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
      const { src, fallbackSrc, alt, ...framing } = fields;
      if (typeof src !== 'string') return;
      const cloud = isMediaImageUrl(src);
      if (!cloud && !publicPhotos.has(src)) return;
      return {
        ...framing, src, alt: typeof alt === 'string' && !sensitive(alt) ? alt : '商业配图',
        ...(cloud && { illustrative: true, ...(typeof fallbackSrc === 'string' && publicPhotos.has(fallbackSrc) && { fallbackSrc }) }),
      };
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
export function readTeamSlide(input: unknown): TeamSlide | undefined {
  if (isRestrictedTeamSlide(input)) return;
  const parsed = teamSlideSchema.safeParse(input);
  return parsed.success ? parsed.data : undefined;
}
export const teamSlidesSchema = z.object({
  items: z.array(z.unknown()).max(60).transform(items => items.flatMap(item => readTeamSlide(item) ?? [])),
});
export const teamSlideWriteSchema = z.strictObject({ id: z.uuid(), slide: z.unknown(), source: sourceSchema.optional() });
