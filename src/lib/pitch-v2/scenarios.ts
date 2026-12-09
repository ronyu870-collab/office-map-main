import { z } from 'zod';
import { hasStructuredMarkdown } from './markdown-deck';

export const pitchScenarioSchema = z.enum([
  'site-selection', 'leasing-agency', 'single-building', 'quarterly-brief', 'executive-report', 'project-review', 'general-document',
]);
export type PitchScenario = z.infer<typeof pitchScenarioSchema>;

export type NonOfficePitchScenario = 'executive-report' | 'project-review' | 'general-document';

export function isNonOfficePitchScenario(scenario?: PitchScenario): scenario is NonOfficePitchScenario {
  return scenario === 'executive-report' || scenario === 'project-review' || scenario === 'general-document';
}

export function resolvePitchScenario(prompt: string, explicit?: PitchScenario, namedBuilding = false, guided = false): PitchScenario {
  if (explicit) return explicit;
  const officeIntent = /选址|看楼|续租|扩租|候选楼|商圈|招商|业主提案|招租|租赁代理|租金|租期|空置率|办公面积|租赁面积|楼宇(?:报价|对比|比选|筛选)|单楼|单栋|项目推介|季度市场(?:简报|研报|报告)|市场季报|\b(?:site selection|office (?:leasing|market|space|relocation|rent)|commercial real estate|building (?:proposal|shortlist)|single-building|leasing agency|landlord (?:pitch|mandate)|quarterly market (?:report|brief)|lease (?:renewal|term|quote)|vacancy rate|submarket)\b/i.test(prompt);
  const generalTopic = /招聘|校招|培训|入职|绩效|薪酬|福利|行政|法务|制度宣讲|活动策划|市场传播|通用分享|自由主题|\b(?:HR|recruit(?:ing|ment)|hiring|training|onboarding|compensation|payroll|employee benefits|performance appraisal|legal policy|policy briefing|event planning|marketing communications|general topic|document to PPT)\b/i;
  const primaryBrief = prompt.trim().split(/[\r\n。；;!?！？]/, 1)[0];
  const headings = prompt.match(/^ {0,3}#{1,3}[ \t]+.+$/gm) ?? [];
  if (!officeIntent && (generalTopic.test(primaryBrief) || headings.some(title => generalTopic.test(title)))) return 'general-document';
  const officeTopic = namedBuilding || officeIntent || /写字楼|办公楼|楼宇/.test(prompt);
  if (!officeTopic && hasStructuredMarkdown(prompt)) return 'general-document';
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
  if (!officeIntent && generalTopic.test(prompt)) return 'general-document';
  if (namedBuilding || /单楼|单个楼宇|一栋(?:楼|写字楼)|单栋|项目推介|single-building|building proposal/i.test(prompt))
    return 'single-building';
  if (guided && !officeTopic && /(?:做|写|制作|生成|准备)\s*(?:(?:一份|一套|一个|个)\s*)?(?!(?:一份|一套|一个|个))[^\s\n][^\n]{2,69}(?:PPT|演示稿)|\b(?:create|make|draft|prepare) (?:a )?(?:PPT|presentation|slide deck) (?:on|about) \S/i.test(prompt))
    return 'general-document';
  if (!guided || officeIntent || /写字楼|办公楼|办公(?:空间|租赁|需求)|office|renewal|relocation|lease/i.test(prompt))
    return 'site-selection';
  return 'project-review';
}
