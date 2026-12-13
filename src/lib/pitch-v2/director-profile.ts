import { z } from 'zod';

export const pitchDirectorProfileSchema = z.object({
  domain: z.enum(['site-selection', 'leasing-agency', 'market-research', 'business-review',
    'people-organization', 'product-technology', 'sales-pitch', 'general-report']),
  framework: z.enum(['SCQA', 'PREP', 'STAR', 'AIDA']),
});
export type PitchDirectorProfile = z.infer<typeof pitchDirectorProfileSchema>;

const profiles = [
  ['people-organization', 'STAR', /校招|招聘|人才盘点|组织(?:架构|发展|调整|变革)|组织与人事|人力|雇主品牌|\b(?:HR|recruitment|hiring|onboarding)\b/i],
  ['sales-pitch', 'AIDA', /售前|比稿|讲标|投标|标书|客户赢单|\b(?:sales pitch|pre-sales|RFP)\b/i],
  ['leasing-agency', 'AIDA', /招商|去化|代理提案|\b(?:landlord|leasing agency)\b/i],
  ['site-selection', 'SCQA', /选址|搬迁|续租|租赁决策|办公场所|\b(?:site selection|relocation)\b/i],
  ['market-research', 'SCQA', /市场(?:研究|分析|趋势|报告|调研)|季报|行业研究|\b(?:market research|market outlook)\b/i],
  ['business-review', 'PREP', /财务|盈利|损益|经营|业绩|营收|利润|现金流|复盘|\b(?:financial|business review|profit|revenue|P&L)\b/i],
  ['product-technology', 'SCQA', /产品|技术架构|系统架构|技术方案|微服务|数据平台|\b(?:architecture|product roadmap|technical)\b/i],
] as const;

export function inferDirectorProfile(brief: string, materials: string): PitchDirectorProfile {
  const found = profiles.find(([, , pattern]) => pattern.test(brief.slice(0, 240)))
    ?? profiles.find(([, , pattern]) => pattern.test(materials));
  return found ? { domain: found[0], framework: found[1] } : { domain: 'general-report', framework: 'PREP' };
}
