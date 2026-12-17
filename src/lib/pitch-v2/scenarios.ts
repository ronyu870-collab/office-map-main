import { z } from 'zod';
import { markdownOpening } from './markdown-structure';

export const coreScenarios = ['site-selection', 'landlord-leasing', 'quarterly-brief', 'general-business'] as const;
export type CoreScenario = typeof coreScenarios[number];
const aliases = {
  'leasing-agency': 'landlord-leasing', 'single-building': 'landlord-leasing',
  'executive-report': 'general-business', 'project-review': 'general-business', 'general-document': 'general-business',
} as const;
// Older drafts and API clients can still submit the original identifiers.
export type PitchScenario = CoreScenario | keyof typeof aliases;
export function coreScenario(id: PitchScenario): CoreScenario {
  return Object.hasOwn(aliases, id) ? aliases[id as keyof typeof aliases] : id as CoreScenario;
}
export const storedPitchScenarioSchema = z.enum([...coreScenarios, 'leasing-agency', 'single-building',
  'executive-report', 'project-review', 'general-document']);
export const pitchScenarioSchema = Object.assign(
  storedPitchScenarioSchema.transform((id): PitchScenario => coreScenario(id)), { options: coreScenarios },
);

export type NonOfficePitchScenario = 'general-business' | 'general-document' | 'executive-report' | 'project-review';
export function isNonOfficePitchScenario(scenario?: PitchScenario): scenario is NonOfficePitchScenario {
  return !!scenario && coreScenario(scenario) === 'general-business';
}

export function resolvePitchScenario(prompt: string, explicit?: PitchScenario, namedBuilding = false, guided = false): PitchScenario {
  if (explicit) return coreScenario(explicit);
  const generalTopic = /招聘|校招|培训|入职|绩效|薪酬|福利|行政|法务|制度|合规|团建|活动策划|市场传播|通用分享|自由主题|\b(?:HR|recruit(?:ing|ment)|hiring|training|onboarding|compensation|payroll|employee benefits|performance appraisal|legal policy|policy briefing|compliance|team building|event planning|marketing communications|general topic|document to PPT)\b/i;
  const document = markdownOpening(prompt);
  if (document) {
    const officeCore = /看楼|续租|扩租|退租|候选楼|招商|业主(?:提案|汇报)|招租|租赁代理|去化方案|代理提案|楼宇(?:名称|报价|对比|比选|筛选)|单楼|单栋|单个楼宇|一栋(?:楼|写字楼)|项目推介|办公(?:选址|租赁|搬迁)|(?:写字楼|办公楼|商圈|租赁)(?:市场|行情|季报|租金走势)|(?:写字楼|办公楼)租赁|季度市场(?:简报|研报|报告|行情)|市场季报|\b(?:office (?:site selection|leasing|market|relocation)|building (?:name|proposal|shortlist)|single-building|leasing agency|landlord (?:pitch|mandate)|quarterly (?:market|office) (?:report|brief|review)|lease renewal)\b/i;
    const hasOfficeCore = (text: string) => officeCore.test(text)
      || !generalTopic.test(text) && /选址|\bsite selection\b/i.test(text);
    if (hasOfficeCore(document.core)) prompt = document.core;
    else if (!generalTopic.test(document.core) && hasOfficeCore(document.opening)) prompt = document.opening;
    else return 'general-business';
    namedBuilding = namedBuilding && /楼宇名称|楼名|物业名称|building name|property name|subject property/i.test(prompt);
  }
  const officeIntent = /选址|看楼|续租|扩租|候选楼|商圈|招商|业主提案|招租|租赁代理|租金|租期|空置率|办公面积|租赁面积|楼宇(?:报价|对比|比选|筛选)|单楼|单栋|项目推介|季度市场(?:简报|研报|报告)|市场季报|\b(?:site selection|office (?:leasing|market|space|relocation|rent)|commercial real estate|building (?:proposal|shortlist)|single-building|leasing agency|landlord (?:pitch|mandate)|quarterly market (?:report|brief)|lease (?:renewal|term|quote)|vacancy rate|submarket)\b/i.test(prompt);
  const primaryBrief = prompt.trim().split(/[\r\n。；;!?！？]/, 1)[0];
  if (!document && !officeIntent && generalTopic.test(primaryBrief)) return 'general-business';
  const officeTopic = namedBuilding || officeIntent || /写字楼|办公楼|楼宇/.test(prompt);
  if (/项目.{0,4}复盘|客户.{0,6}复盘|年度复盘|经验沉淀|通用商业方案|跨条线协作|postmortem|retrospective|project (?:review|debrief)|business proposal/i.test(prompt))
    return 'general-business';
  if (/内部.{0,10}(?:汇报|季报|月报|立项)|(?:部门|团队|区域).{0,8}(?:季报|月报|经营|汇报)|管理层.{0,10}(?:汇报|立项)|资源申请|经营(?:汇报|回顾)|季度汇报|executive (?:report|briefing|update)|business (?:performance |operating )?(?:review|update)|quarterly update/i.test(prompt))
    return 'general-business';
  if (guided && /季度(?:简报|报告|回顾)|quarterly (?:brief|report|review)/i.test(prompt)
    && !/市场|租赁|楼宇|写字楼|商圈|market|leasing|office|submarket/i.test(prompt))
    return 'general-business';
  const explicitSiteSelection = /选址(?:比选|方案|提案|建议|评估|决策)?|看楼|候选楼|换签|(?:升级|原商圈)?搬迁|扩租|退租|续租(?:与|还是|或)搬迁|\bsite selection\b|\boffice relocation\b|\bbuilding shortlist\b/i.test(prompt);
  const explicitLandlord = /招商|业主提案|招租策略|去化方案|代理提案|业主汇报|招租推广|租赁代理|leasing agency|landlord (?:pitch|mandate)/i.test(prompt);
  const explicitQuarterlyReport = /(?:做|写|制作|生成|准备|输出|一份|一套|本季|季度).{0,10}(?:季度(?:市场)?(?:简报|研报|报告|回顾)|市场季报|写字楼(?:市场)?季报)|^(?:北京)?(?:甲级)?写字楼(?:季度)?(?:市场)?(?:简报|研报|报告|回顾|行情)|quarterly (?:market |office )?(?:brief|report|review)/i.test(prompt);
  if (/季度(?:市场)?(?:简报|研报|报告|回顾|行情)|市场季报|(?:写字楼|办公楼|商圈)(?:市场|行情|季报|租金走势)|quarterly (?:market |office )?(?:brief|report|review)|\boffice market\b/i.test(prompt)
    && (explicitQuarterlyReport || !explicitSiteSelection && !explicitLandlord))
    return 'quarterly-brief';
  if (explicitLandlord)
    return 'landlord-leasing';
  if (!document && !officeIntent && generalTopic.test(prompt)) return 'general-business';
  if (namedBuilding || /单楼|单个楼宇|一栋(?:楼|写字楼)|单栋|项目推介|single-building|building proposal/i.test(prompt))
    return 'landlord-leasing';
  if (guided && !officeTopic && /(?:做|写|制作|生成|准备)\s*(?:(?:一份|一套|一个|个)\s*)?(?!(?:一份|一套|一个|个))[^\s\n][^\n]{2,69}(?:PPT|演示稿)|\b(?:create|make|draft|prepare) (?:a )?(?:PPT|presentation|slide deck) (?:on|about) \S/i.test(prompt))
    return 'general-business';
  if (document || officeIntent || /办公方案|写字楼|栋楼|楼层销控|每平|元\/㎡|\bCBD\b/i.test(prompt) || /写字楼|办公楼|办公(?:空间|租赁|需求)|office|renewal|relocation|lease/i.test(prompt))
    return 'site-selection';
  return 'general-business';
}
