import { z } from 'zod';

export const pitchScenarioSchema = z.enum([
  'site-selection', 'leasing-agency', 'single-building', 'quarterly-brief', 'executive-report', 'project-review',
]);
export type PitchScenario = z.infer<typeof pitchScenarioSchema>;

export function isNonOfficePitchScenario(scenario?: PitchScenario): scenario is 'executive-report' | 'project-review' {
  return scenario === 'executive-report' || scenario === 'project-review';
}

export function resolvePitchScenario(prompt: string, explicit?: PitchScenario, namedBuilding = false, guided = false): PitchScenario {
  if (explicit) return explicit;
  if (/项目.{0,4}复盘|客户.{0,6}复盘|年度复盘|经验沉淀|通用商业方案|跨条线协作|postmortem|retrospective|project (?:review|debrief)|business proposal/i.test(prompt))
    return 'project-review';
  if (/内部.{0,10}(?:汇报|季报|月报|立项)|(?:部门|团队|区域).{0,8}(?:季报|月报|经营|汇报)|管理层.{0,10}(?:汇报|立项)|资源申请|经营(?:汇报|回顾)|季度汇报|executive (?:report|briefing|update)|business (?:performance |operating )?(?:review|update)|quarterly update/i.test(prompt))
    return 'executive-report';
  if (guided && /季度(?:简报|报告|回顾)|quarterly (?:brief|report|review)/i.test(prompt)
    && !/市场|租赁|楼宇|写字楼|商圈|market|leasing|office|submarket/i.test(prompt))
    return 'executive-report';
  if (/季度(?:市场)?(?:简报|研报|报告|回顾|行情)|市场季报|写字楼(?:市场)?季报|商圈行情(?:简报|分析)|quarterly (?:market |office )?(?:brief|report|review)/i.test(prompt))
    return 'quarterly-brief';
  if (/招商代理|业主提案|招租策略|去化方案|代理提案|业主汇报|招租推广|租赁代理|leasing agency|landlord (?:pitch|mandate)/i.test(prompt))
    return 'leasing-agency';
  if (namedBuilding || /单楼|单个楼宇|一栋(?:楼|写字楼)|单栋|项目推介|single-building|building proposal/i.test(prompt))
    return 'single-building';
  if (!guided || /选址|看楼|续租|扩租|写字楼|办公楼|候选楼|商圈|楼宇(?:对比|比选|筛选)|办公(?:空间|租赁|需求)|site selection|office|renewal|relocation|lease|submarket/i.test(prompt))
    return 'site-selection';
  return 'project-review';
}
