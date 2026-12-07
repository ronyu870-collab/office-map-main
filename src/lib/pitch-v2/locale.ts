import { z } from 'zod';

export const pitchLanguageSchema = z.enum(['zh', 'en', 'bilingual']);
export const pitchToneSchema = z.enum(['professional-services', 'corporate-finance', 'technology', 'owner-capital']);
export type PitchLanguage = z.infer<typeof pitchLanguageSchema>;
export type PitchTone = z.infer<typeof pitchToneSchema>;

export const pitchTones = {
  'professional-services': { label: '律所与专业服务', en: 'Legal & professional services', focus: 'Prioritize discreet client arrival, confidentiality, and continuity of service.', zh: '优先核验客户接待动线、保密边界和业务连续性。' },
  'corporate-finance': { label: '金融与外企总部', en: 'Finance & multinational HQ', focus: 'Lead with approval gates, committed spend, risk owners and handover dates.', zh: '先交代审批节点、承诺支出、风险负责人及交付日期。' },
  technology: { label: '科技与研发企业', en: 'Technology & R&D', focus: 'Prioritize expansion flexibility, power and connectivity, and phased cutover.', zh: '优先核验扩租弹性、用电网络和分批切换。' },
  'owner-capital': { label: '业主与资管比稿', en: 'Landlords & asset managers', focus: 'Lead with take-up, target occupiers, quoting discipline and leasing milestones.', zh: '先讲去化、目标租户、报价底线及招商节点。' },
} as const;

export const pitchLanguageLabels = { zh: '中文', en: 'English', bilingual: '中英双语' } as const;

export function pitchCopy(language: PitchLanguage | undefined, zh: string, en: string) {
  if (language === 'en') return en;
  if (language === 'bilingual' && zh !== en) return `${zh} / ${en}`;
  return zh;
}

export function pitchWritingStyle(language: PitchLanguage = 'zh', tone?: PitchTone) {
  const instruction = {
    zh: 'Write in concise Simplified Chinese.',
    en: 'Write in idiomatic commercial real estate English.',
    bilingual: 'Write short paired Simplified Chinese and idiomatic English fragments separated by “ / ”. State shared numbers once.',
  }[language];
  return tone ? `${instruction} ${pitchTones[tone].focus}` : instruction;
}

export function inferPitchTone(text: string): PitchTone | undefined {
  if (/律所|专业服务|law firm|professional services/i.test(text)) return 'professional-services';
  if (/业主|资管|招商代理|landlord|asset manag/i.test(text)) return 'owner-capital';
  if (/科技|研发|technology|tech company|R&D/i.test(text)) return 'technology';
  if (/金融|外企|总部|finance|bank|multinational|headquarters|executive/i.test(text)) return 'corporate-finance';
}
