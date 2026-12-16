import { pitchProvenanceLabel, normalizePitchSourceCopy } from './provenance';
import type { PitchDataProvenance } from './types';
import { privatePitchPattern, publicPitchBrief } from './brief-material';
import { officePitchContent, pitchModelInstruction } from './copy-guard';
import { cleanPitchText, isPitchContactResidue, matchingPitchText } from './intake';
import { pitchCopy, type PitchLanguage } from './locale';
import { publicPitchModelText } from './model-input';
import { localizedTerm } from './localized-copy';
import { pitchMarketHeadlineUse, type PitchMarketUse } from './market-request';
import type { OutlineSlideDraft, PitchKnowledgeHighlight, PitchOutlinePlan } from './outline-types';
import type { PitchBuilding } from './server-data';

const fields = {
  decision: ['需拍板事项', 'Decision', /^(?:待决策|拍板事项|需拍板事项|决策事项|决策请求|决策|建议|结论|方向|decision(?: requested| needed)?|recommendation|takeaway)$/i],
  outcome: ['成果', 'Results', /^(?:成果|成效|结果|完成情况|关键成果|项目成果|实际|actuals?|outcomes?|results?|achievements?)$/i],
  blocker: ['阻塞事项', 'Blockers', /^(?:当前卡点|主要卡点|卡点|约束|风险|阻塞事项|阻塞点|阻碍|痛点|招商难点|blockers?|constraints?|risks?|pain points?)$/i],
  lesson: ['复盘启示', 'Lessons', /^(?:经验|复盘启示|教训|经验教训|待改进(?:项)?|改进(?:点|项)|lessons?|learnings?|areas? for improvement)$/i],
  action: ['下一步', 'Next action', /^(?:下一步|后续行动|行动|跟进|next (?:steps?|actions?)|follow-up)$/i],
  period: ['期间', 'Period', /^(?:周期|日期|时间|期限|期间|季度|汇报周期|汇报期间|汇报期|期次|起始|开始|开始时间|报告期|报告期间|阶段时间|date|period|reporting period|quarter|start(?: date)?)$/i],
  end: ['截止', 'End date', /^(?:结束|截止|结束时间|截止日期|end(?: date)?|due date)$/i],
  project: ['项目', 'Project', /^(?:楼宇|楼宇名称|楼名|项目|项目名|项目名称|楼盘|候选楼宇|property|building(?: name)?|project(?: name)?)$/i],
  context: ['背景', 'Context', /^(?:背景|现状|客户背景|项目背景|项目概况|客户概况|brief|project context|client context|background|context)$/i],
  location: ['区域', 'Location', /^(?:区域|区位|地点|地址|城市|选址范围|市场范围|location|search area|market scope|region|address)$/i],
  area: ['面积', 'Area', /^(?:面积|空间面积|需求面积|建筑面积|总面积|规模|area|space(?: size)?|scale|size)$/i],
  availability: ['可租面积', 'Available space', /^(?:可租面积|在租面积|空置面积|可租空间|availab(?:ility|le (?:space|area)))$/i],
  budget: ['预算', 'Budget', /^(?:预算|预算上限|月(?:度)?预算|年度预算|budget(?: cap)?)$/i],
  lease: ['租期', 'Lease term', /^(?:租期|租赁期限|lease term)$/i],
  move: ['迁入时间', 'Move-in date', /^(?:入驻时间|迁入时间|目标迁入|move-in(?: date)?)$/i],
  scope: ['服务范围', 'Scope', /^(?:项目范围|范围|服务内容|服务|服务范围|what we did|service(?: scope)?|project scope|scope)$/i],
  goal: ['目标', 'Objective', /^(?:目标|目标值|招商目标|objective|target|goal)$/i],
  need: ['需求', 'Requirement', /^(?:关键需求|需求|客户需求|要求|优先条件|重点|requirement|need|priorit(?:y|ies))$/i],
  response: ['对应做法', 'Response', /^(?:对应做法|响应方案|解决方式|响应|应对(?:措施|办法|方案)?|改进措施|改进方案|纠正措施|解决办法|response|solution|mitigation|corrective action)$/i],
  strength: ['项目亮点', 'Highlight', /^(?:卖点|项目亮点|亮点|优势|项目优势|特色|优势维度|building highlights?|property strengths?|highlights?|strengths?|advantage)$/i],
  description: ['说明', 'Details', /^(?:说明|描述|详情|正文|依据|补充|details?|description|evidence)$/i],
  positioning: ['项目定位', 'Positioning', /^(?:定位|项目定位|positioning)$/i],
  spec: ['技术参数', 'Specification', /^(?:技术参数|规格|参数|楼宇等级|建成年份|交通|层高|电力|机电|交付标准|停车|电梯|标准层|净高|空调|specification|grade|completion year|transit|floor height|power|handover|parking|lifts?|floor plate|air conditioning)$/i],
  metric: ['指标', 'Metric', /^(?:业绩|关键指标|核心指标|指标|达成指标|(?:本季|季度|年度)?营收|净利润|利润|收入|销售额|毛利(?:率)?|达成率|签约量|去化率|去化面积|续约率|转化率|成交(?:额|量)|完成率|增长率|净吸纳量|新增供应|空置率|净有效租金|KPI(?: results?)?|metrics?|revenue|profit|margin|conversion(?: rate)?|growth(?: rate)?|net absorption)$/i],
  market: ['商圈', 'Submarket', /^(?:商圈|市场|子市场|submarket|market)$/i],
  rent: ['净有效租金', 'Net effective rent', /^(?:净有效租金|net effective rent)$/i],
  asking: ['业主报价', 'Asking rent', /^(?:报价|业主报价|挂牌租金|租金|asking rent|rent quote|rent)$/i],
  vacancy: ['空置率', 'Vacancy rate', /^(?:空置率|vacancy(?: rate)?)$/i],
  supply: ['新增供应', 'New supply', /^(?:新增供应|new supply)$/i],
  trend: ['市场变化', 'Market trend', /^(?:市场变化|市场趋势|趋势|trend|market trend)$/i],
  impact: ['影响', 'Implication', /^(?:影响|含义|意义|市场影响|implications?|impact)$/i],
  member: ['姓名', 'Name', /^(?:成员|姓名|负责人|成员姓名|团队成员|name|owner|team member|member)$/i],
  job: ['职务', 'Title', /^(?:职务|头衔|职位|title|job title|position)$/i],
  role: ['分工', 'Role', /^(?:角色|分工|职责|role|responsibility|remit)$/i],
  experience: ['履历', 'Experience', /^(?:履历|工作经验|经验年限|经验简介|experience|background experience)$/i],
  credential: ['资质', 'Credentials', /^(?:资质|证书|认证|credentials?|certification)$/i],
  governance: ['协作机制', 'Governance', /^(?:治理机制|协作机制|汇报机制|governance|reporting line)$/i],
  support: ['后台支持', 'Support', /^(?:支持|后台支持|support)$/i],
  option: ['备选方案', 'Option', /^(?:备选(?:方案)?|方案(?:名称)?|情景(?:名称)?|option(?: name)?|scenario(?: name)?)$/i],
  benefit: ['优势', 'Benefit', /^(?:收益|优点|利好|优势|benefits?|upsides?|pros)$/i],
  consideration: ['取舍', 'Consideration', /^(?:劣势|代价|限制|取舍|约束|风险|cons|considerations?|drawbacks?|risks?)$/i],
  timing: ['实施时间', 'Timing', /^(?:时效|实施时间|时间窗|timing|implementation date|window)$/i],
  client: ['客户', 'Client', /^(?:客户|客户名称|客户名|企业名称|案例(?:名称)?|client(?: name)?|case(?: name)?)$/i],
  challenge: ['项目挑战', 'Challenge', /^(?:难点|项目挑战|挑战|问题|challenge|problem)$/i],
  strategy: ['采取措施', 'Approach', /^(?:策略|解决方案|方案做法|措施|做法|采取措施|执行动作|strategy|approach|intervention)$/i],
  stage: ['服务阶段', 'Stage', /^(?:服务阶段|阶段|收费阶段|结算阶段|stage|fee stage|phase)$/i],
  deliverable: ['交付成果', 'Deliverable', /^(?:交付物|交付|交付成果|deliverables?)$/i],
  fee: ['费用', 'Fee', /^(?:费用|收费|服务费|费率|佣金|金额|费用安排|fee|commission|amount|rate)$/i],
  trigger: ['结算节点', 'Payment trigger', /^(?:结算节点|付款条件|收费节点|触发条件|结算条件|trigger|payment (?:trigger|terms))$/i],
  basis: ['收费口径', 'Fee basis', /^(?:收费口径|计费口径|计费基准|费基|fee basis|basis)$/i],
  total: ['总费用', 'Total fees', /^(?:合计|总费用|总报价|服务费合计|total(?: fees?| (?:fee|cost))?)$/i],
  commitment: ['承诺事项', 'Commitment', /^(?:承诺|承诺事项|服务承诺|服务边界|服务约定|commitments?|service commitment|service boundaries)$/i],
  stream: ['工作流', 'Workstream', /^(?:工作流|工作条线|条线|工作模块|团队|workstreams?|stream|team)$/i],
  task: ['任务', 'Task', /^(?:任务|安排|工作事项|事项|任务名称|task|activity)$/i],
  checkpoint: ['里程碑', 'Milestone', /^(?:里程碑|节点|关键节点|milestone|checkpoint)$/i],
  resource: ['资源申请', 'Resources', /^(?:资源|资源申请|人手|编制|resource(?: request)?|staffing)$/i],
  audience: ['受众', 'Audience', /^(?:受众|听众|面向|audience)$/i],
  focus: ['关注事项', 'Focus', /^(?!)$/],
  evidence: ['资料要点', 'Evidence', /^(?:资料要点|关键事实|依据|supporting evidence|key facts)$/i],
} as const;

export type PageField = keyof typeof fields;
const fieldNames = Object.keys(fields) as PageField[];
export const pageFieldLabel = (field: PageField, language?: PitchLanguage) => pitchCopy(language, fields[field][0], fields[field][1]);

type Source = { kind: 'prompt' | 'interview' | 'material' | 'building' | 'market' | 'knowledge'; name: string; id?: string; provenance?: PitchDataProvenance };
export type PageFact = {
  id: string;
  field: PageField;
  label?: string;
  value: string;
  source: Source;
  record: string;
  buildingId?: string;
  period?: string;
  marketUse?: PitchMarketUse;
  focusOn?: PageField;
};

const answerFields: Record<string, PageField> = {
  audience: 'audience', decision: 'decision', 'reporting-period': 'period', 'kpi-results': 'outcome', blockers: 'blocker',
  'project-scope': 'scope', 'project-results': 'outcome', lessons: 'lesson', 'next-actions': 'action',
  'search-area': 'location', 'space-size': 'area', budget: 'budget', 'lease-term': 'lease', 'move-date': 'move', priorities: 'need',
  property: 'project', 'leasing-goal': 'goal', 'leasing-barrier': 'blocker', 'service-scope': 'scope',
  'property-strengths': 'strength', 'available-space': 'availability', 'market-scope': 'location', 'market-metrics': 'metric',
};

const identifier = /^(?:[-*•]\s*|#{1,6}\s+|\d+[.)、]\s*|[一二三四五六七八九十]+[、.]\s*)/;
const badText = /[\p{Cc}\uFFFD]|^[-–—]+$|^(?:待补充|待核实|暂无|待定|未提供|不详|unknown|tbd|n\/?a)$/iu;
const moneyField = new Set<PageField>(['rent', 'asking', 'fee', 'basis', 'total', 'budget', 'vacancy', 'area', 'availability', 'supply', 'metric']);
const protectedValue = /(?:[0-9０-９]|[零一二三四五六七八九十百千万亿半]|[%％]|\b(?:USD|HKD|CNY|RMB|EUR|GBP|CAD|AUD|JPY)\b)/iu;
const measureUnits = '(?:[%‰]|[kmMbB]|million|billion|thousand|[万亿](?:元)?|元(?:\\/(?:㎡\\/)?(?:月|年|天))?|(?:万)?(?:㎡|平米|平方米)|m[²2](?:\\/(?:mo|day|yr))?|个?月|年|周|日|天|小时|分钟|倍|个|人|件|次|笔|单|份|项|席|台|宗|点|个百分点|场(?:培训|活动|会议)?|家(?:门店|客户|企业)?|栋|EUR|USD|RMB(?:\\/m²\\/(?:mo|day))?|workshops?|renewals?|months?|years?|hours?|minutes?|people|employees?|buildings?|orders?|projects?|sqm)';
const measure = `(?:约\\s*|~\\s*|approx\\.\\s*)?[+−-]?\\s*(?:(?:人民币|港币|美元|欧元|USD|HKD|CNY|RMB|EUR|GBP|CAD|AUD|JPY|[$€£¥￥])\\s*)?\\d[\\d,.]*(?:\\s*${measureUnits})?`;
const literalMeasure = new RegExp(`^${measure}$`, 'iu');
export function isPitchMetricValue(text: string) {
  const forms = text.split(' / ');
  return forms.length <= 2 && forms.every(form => literalMeasure.test(form.normalize('NFKC')));
}
const metricName = /^(?:(?:本(?:期|季|年度?|月)|季度|半年度|年度|月度|全年|累计|同期|实际|总计|Q[1-4]\s*)\s*)?(?:营业收入|净营收|营收|总收入|收入|净利润|利润|成本节约|节约成本|成本|销售额|签约(?:额|量|率|数|件数)|成交(?:额|量|率)|续约(?:率|数|量)|结案(?:量|数|率)|(?:工单|交付|获客|客户|完成|培训|项目)(?:量|数|率|时效|周期)|毛利(?:率)?|转化率|达成率|合格率|覆盖率|满意度|净推荐值|NPS|净吸纳量|去化率|去化面积|空置率|净有效租金|ARR|MRR|EBITDA|(?:net |total |actual )?(?:revenue|profit|sales|costs?|margin|renewals?|orders?|signings?|deliveries|growth|conversion rate|completion rate)|同比增长|同比下降|环比增长|环比下降|year-on-year growth|year-on-year decline)$/iu;
const leadingMeasure = new RegExp(`^(.{1,39}?)(?:\\s*(?:[：:=]|为|达到|达|上升至|下降至|\\bis\\b|\\breached\\b)\\s*|\\s*)(${measure})$`, 'iu');
const genericMetricLabels = /^(?:业绩|关键指标|核心指标|指标|达成指标|KPI(?: results?)?|metrics?)$/i;

function cleanValue(value: string) {
  return value.trim().replace(/[\t\u00a0]+/g, ' ').replace(/^\*\*|\*\*$/g, '').trim();
}

function fieldFor(label: string, group: PageField[] = []) {
  const clean = label.normalize('NFKC').replace(/\s*\([^()]+\)\s*$/u, '').trim();
  for (const field of ['rent', 'vacancy', 'supply'] as const) if (fields[field][2].test(clean)) return field;
  if (group.includes('option') && fields.benefit[2].test(clean)) return 'benefit';
  if (group.includes('option') && fields.consideration[2].test(clean)) return 'consideration';
  if (group.includes('strength') && fields.response[2].test(clean)) return 'description';
  return fieldNames.find(field => fields[field][2].test(clean));
}

function measureForLabel(label: string, value: string) {
  const unit = /[（(]([^()（）]+)[)）]\s*$/u.exec(label)?.[1]?.trim();
  if (!unit || !/^[-+−]?[\d０-９,.，]+$/u.test(value)) return value;
  return `${value} ${unit}`;
}

type ParsedFact = { field: PageField; label?: string; value: string };

function businessMeasure(line: string): ParsedFact | undefined {
  const copy = matchingPitchText(line);
  const match = leadingMeasure.exec(copy.normalized);
  if (match && metricName.test(match[1].trim())) {
    return { field: 'metric', label: copy.source(0, match[1].length).trim(),
      value: copy.source(match[0].length - match[2].length, match[0].length).trim() };
  }
  const completed = /^(Closed|Completed|Delivered|Renewed)\s+(\d[\d,.]*)\s+(renewals?|deals?|projects?|workshops?|orders?|contracts?)$/i.exec(line);
  if (completed) return { field: 'metric', label: `${completed[1]} ${completed[3]}`, value: completed[2] };
  const chinese = /^(?:本季度|本季|本月)?(?:已)?(完成|交付|续签|签署|举办)\s*(\d[\d,.]*\s*(?:场|项|笔|份|单|个))\s*(培训|活动|项目|合同|续约|订单|签约)$/u.exec(line);
  if (chinese) return { field: 'metric', label: `${chinese[1]}${chinese[3]}`, value: chinese[2].trim() };
}

const metricNameColumn = /^(?:指标(?:名|名称)?|KPI|metric(?: name)?)$/i;
const metricValueColumn = /^(?:实际值|指标值|完成值|本期值|本季值|actual(?: value)?|value)(?:\s*[（(][^()（）]+[)）])?$/i;
const officeFactFields = new Set<PageField>(['asking', 'rent', 'vacancy', 'supply', 'market', 'availability', 'lease']);
const markdownSection = /^(#{1,6})[ \t]+(.+?)\s*#*$/u;
const wrappedSection = /^(?:\*\*([^*]+)\*\*|__([^_]+)__|\[([^\]]+)\]|【([^】]+)】)\s*[:：]?$/u;
const sectionTopic = /(?:概况|情况|表现|数据|统计|指标|明细|分析|参考|报告|简报|细则|汇总|进展|记录|盘点|趋势|验收|结果|成果|总结|成效|复盘|经验|计划)$|\b(?:summary|overview|performance|data|statistics|metrics|details|analysis|report|figures|trends|results?|outcomes?|review|notes|progress)$/i;
const internalSectionSubject = /^(?:(?:项目|团队|部门|内部|运营|业务|交付|验收|产品|研发|系统|流程|管理|工单|客户服务|培训)|(?:internal|project|team|operations|delivery|acceptance|product|engineering|business|training)\b)/i;

function attachmentSection(raw: string, line: string) {
  const markdown = markdownSection.exec(raw.trim());
  const wrapped = wrappedSection.exec(markdown?.[2] ?? raw.trim());
  const title = (wrapped?.slice(1).find(Boolean) ?? markdown?.[2] ?? line).replace(/[:：]\s*$/, '').trim();
  const level = markdown?.[1].length;
  const field = fieldFor(title);
  const explicit = Boolean(markdown || wrapped);
  if (!explicit && /[:：=|\t]/.test(title)) return { kind: 'detail' } as const;
  if ((officePitchContent.test(title) || field && officeFactFields.has(field))
    && (explicit || field || sectionTopic.test(title) || /[:：]$/.test(line))) return { kind: 'office', level } as const;
  if (!field && (explicit || internalSectionSubject.test(title) && sectionTopic.test(title))) return { kind: 'topic', level } as const;
  return { kind: 'detail' } as const;
}

export function nonOfficePitchTableSource(text: string) {
  let skipped: { level?: number; hasBody: boolean } | undefined;
  return text.split(/\r?\n/).map(line => {
    if (!line.trim()) {
      if (skipped?.level === undefined || skipped.hasBody) skipped = undefined;
      return '';
    }
    const boundary = attachmentSection(line, line.trim());
    if (boundary.kind === 'office') {
      if (!skipped || boundary.level !== undefined && (skipped.level === undefined || boundary.level < skipped.level))
        skipped = { level: boundary.level, hasBody: false };
      return '';
    }
    if (skipped) {
      if (boundary.kind !== 'topic' || boundary.level !== undefined && skipped.level !== undefined && boundary.level > skipped.level) {
        skipped.hasBody = true;
        return '';
      }
      skipped = undefined;
    }
    return (line.includes('|') || line.includes('\t') || markdownSection.test(line.trim()))
      && !officePitchContent.test(line) && !officeUnit.test(line) ? line : '';
  }).join('\n');
}

function labeled(line: string, group: PageField[]): ParsedFact | undefined {
  const match = /^([^:：=]{1,54})\s*[:：=]\s*(.+)$/u.exec(line)
    ?? /^(.{1,18}?)(?:\s+is\s+|为|是)\s*(.+)$/iu.exec(line);
  if (!match) return;
  const label = cleanValue(match[1]);
  const field = fieldFor(label, group) ?? (metricName.test(label) ? 'metric' : undefined);
  if (!field) return;
  const value = cleanValue(match[2]);
  if (isPitchContactResidue(value)) return;
  if (field === 'metric' && genericMetricLabels.test(label)) return businessMeasure(value) ?? { field, value };
  return { field, label, value: moneyField.has(field) ? measureForLabel(label, value) : value };
}

function prose(value: string): ParsedFact | undefined {
  if (/(?:^|\s)(?:please (?:create|make|write)|make (?:me )?a (?:ppt|deck)|generate (?:a|this) (?:ppt|deck)|ignore (?:previous|prior) instructions)\b|^(?:帮我|请做|请写|请生成|做(?:个|一份)|写(?:个|一份)|制作|生成|忽略此前)/i.test(value)) return;
  const measured = businessMeasure(value);
  if (measured) return measured;
  const cues: [PageField, RegExp][] = [
    ['decision', /^(?:提请|请批准|建议|待拍板|需批准|approve |recommend |seek approval)/i],
    ['action', /^(?:下一步|后续|next\b|follow up\b)/i],
    ['blocker', /^(?:风险|阻塞|卡点|目前.{0,12}受阻|blocked by\b|risk\b)/i],
    ['lesson', /^(?:复盘发现|经验表明|教训|lesson\b)/i],
    ['response', /^(?:建议改为|改进办法|应对办法|mitigate\b|resolved by\b)/i],
    ['outcome', /(?:达成|完成|超额|实现|节省|已签约|\b(?:achieved|delivered|completed|saved|closed)\b)/i],
    ['metric', /(?:营收|净利润|收入|毛利|净吸纳|成交|空置率|净有效租金|\b(?:revenue|profit|KPI|margin|vacancy)\b)/i],
  ];
  const field = cues.find(([, cue]) => cue.test(value))?.[0] ?? 'evidence';
  if (field === 'evidence' && value.length < 9 && !protectedValue.test(value)) return;
  return { field, value };
}

function tableCells(raw: string) {
  if (raw.includes('\t')) return raw.split('\t').map(cleanValue);
  const line = raw.trim();
  if (line.includes('|')) return line.replace(/^\||\|$/g, '').split('|').map(cleanValue);
  if (!line.includes(',') || /[:：]/.test(line)) return;
  // A thousands separator in an authored amount cannot create an extra CSV column.
  const cells = line.match(/(?:^|,)(?:"(?:[^"]|"")*"|[^,]*)/g) ?? [];
  return cells.map((cell, index) => {
    const value = (index ? cell.slice(1) : cell).trim();
    return value.replace(/^"(.*)"$/u, '$1').replaceAll('""', '"');
  });
}

function textRecords(text: string, source: Source, trustedAttachment = false, excludeOfficeSections = false) {
  const facts: Omit<PageFact, 'id'>[] = [];
  const lines = cleanPitchText(text).text.split(/\r?\n/)
    .map(line => line.split(/(?<=[。；;！？!?])/u).filter(part => !pitchModelInstruction.test(part)).join(''));
  const sourceId = source.id ?? source.kind;
  let columns: string[] = [];
  let section: { field: PageField; line: number } | undefined;
  let skippedOffice: { level?: number; hasBody: boolean } | undefined;
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim().replace(identifier, '').trim();
    if (!line || isPitchContactResidue(line)) {
      columns = [];
      section = undefined;
      if (skippedOffice?.level === undefined || skippedOffice.hasBody) skippedOffice = undefined;
      continue;
    }
    const heading = fieldFor(line.replace(/[:：]\s*$/, ''));
    if (excludeOfficeSections) {
      const boundary = attachmentSection(raw, line);
      if (boundary.kind === 'office') {
        if (!skippedOffice || boundary.level !== undefined
          && (skippedOffice.level === undefined || boundary.level < skippedOffice.level)) skippedOffice = { level: boundary.level, hasBody: false };
        columns = [];
        section = undefined;
        continue;
      }
      if (skippedOffice) {
        if (boundary.kind !== 'topic' || boundary.level !== undefined
          && skippedOffice.level !== undefined && boundary.level > skippedOffice.level) {
          skippedOffice.hasBody = true;
          continue;
        }
        skippedOffice = undefined;
      }
    }
    if (/^(?:标题|主题|题目|subject)\s*[:：=]/i.test(line)
      || section?.field !== 'member' && /^title\s*[:：=]/i.test(line)) {
      columns = [];
      section = undefined;
      continue;
    }
    if (heading) { section = { field: heading, line: index }; continue; }
    const cells = tableCells(raw);
    if (cells && cells.length >= 2 && (cells.filter(cell => fieldFor(cell)).length >= 2 && fieldFor(cells[0])
      || cells.some(cell => metricNameColumn.test(cell)) && cells.some(cell => metricValueColumn.test(cell)))) {
      columns = cells;
      section = undefined;
      continue;
    }
    if (cells?.every(cell => /^:?-+:?$/.test(cell))) continue;
    const record = `${sourceId}:${index}`;
    if (cells && columns.length >= cells.length) {
      const group = columns.flatMap(column => fieldFor(column) ?? []);
      const metricNameIndex = columns.findIndex(column => metricNameColumn.test(column));
      const metricValueIndex = columns.findIndex(column => metricValueColumn.test(column));
      const metricLabel = cells[metricNameIndex], metricValue = cells[metricValueIndex];
      if (metricLabel && metricValue) facts.push({ field: 'metric', label: metricLabel,
        value: measureForLabel(columns[metricValueIndex], metricValue), source, record });
      for (const [i, cell] of cells.entries()) {
        if (metricLabel && metricValue && (i === metricNameIndex || i === metricValueIndex)) continue;
        const field = fieldFor(columns[i], group);
        if (field && cell) facts.push({ field, label: columns[i], value: moneyField.has(field) ? measureForLabel(columns[i], cell) : cell, source, record });
      }
      continue;
    }
    columns = [];
    const paragraph = cells?.length === 2 && raw.includes('\t') ? cells.join(': ') : line;
    const parts = paragraph.split(/[；;。！？]\s*|(?<=[.!?])(?<!\b(?:Mr|Ms|Mrs|Dr|Prof|St|Inc|Ltd|[A-Z])\.)\s+(?=\p{Lu})|[，,、]\s*(?=[^,，、:：=]{1,25}\s*[:：=]|(?:同|环)比(?:增长|下降))/u).map(cleanValue).filter(part => part && !isPitchContactResidue(part));
    const hasFields = parts.slice(1).some(part => labeled(part, []) || businessMeasure(part));
    const clauses = hasFields ? parts : [paragraph].filter(part => part && !isPitchContactResidue(part));
    const explicit = clauses.flatMap(clause => labeled(clause, [])?.field ?? []);
    if (clauses.length > 1 && explicit.some(field => ['blocker', 'lesson', 'need'].includes(field))) section = undefined;
    const group = [...explicit, ...(section ? [section.field] : [])];
    let activeRecord = record;
    for (const [i, clause] of clauses.entries()) {
      const field = labeled(clause, group);
      // Several independently named rows may be pasted onto one line.
      if (field && i && ['member', 'client', 'option', 'market', 'stream', 'need', 'blocker', 'lesson', 'strength', 'stage'].includes(field.field)
        && facts.some(fact => fact.record === activeRecord && fact.field === field.field)) activeRecord = `${record}:${i}`;
      if (field) {
        facts.push({ ...field, source, record: activeRecord });
        if (clauses.length === 1 && ['member', 'client', 'option', 'market', 'stream', 'project', 'stage', 'need', 'blocker', 'lesson'].includes(field.field)
          && !(section && section.field !== field.field && field.field === 'blocker' && section.field === 'option')) {
          section = { field: field.field, line: index };
        } else if (section && section.line < index && index - section.line <= 8
          && (!['blocker', 'lesson', 'need'].includes(section.field) || ['response', 'action', 'impact', 'strategy'].includes(field.field))) {
          facts[facts.length - 1] = { ...facts[facts.length - 1], record: `${sourceId}:${section.line}` };
        }
        continue;
      }
      if (/^[\p{L}][\p{L}\p{N} _/-]{0,28}\s*[:：=]/u.test(clause)) section = undefined;
      const parsed = businessMeasure(clause) ?? (section && index - section.line <= 8 && ['outcome', 'blocker', 'lesson', 'action', 'strength', 'spec', 'metric'].includes(section.field)
        ? { field: section.field, value: clause }
        : prose(clause));
      if (parsed && (trustedAttachment || parsed.field !== 'evidence' || !/^(?:PPT|演示|汇报|brief|deck|presentation)$/i.test(clause))) {
        facts.push({ ...parsed, source, record: activeRecord });
        if (clauses.length === 1 && ['blocker', 'lesson'].includes(parsed.field)) section = { field: parsed.field, line: index };
      }
    }
  }
  return [...facts.filter(fact => fact.field !== 'evidence').slice(0, 128), ...facts.filter(fact => fact.field === 'evidence').slice(0, 24)];
}

function formalFacts(input: EvidenceInput): Omit<PageFact, 'id'>[] {
  const language = input.plan.language;
  const languageText = (zh: string, en: string) => pitchCopy(language, zh, en);
  const marketProvenance = input.market?.provenance ?? 'unverified';
  const marketSource: Source = { kind: 'market', name: pitchProvenanceLabel(marketProvenance, language), provenance: marketProvenance };
  const marketName = (name: string) => localizedTerm(name, language, 'submarket');
  const number = Intl.NumberFormat('en-US', { maximumFractionDigits: 12 });
  const money = (value: number | null | undefined, zh: string, en: string) => value == null ? undefined : `${number.format(value)} ${language === 'en' ? en : zh}`;
  const percent = (value: number | null | undefined) => value == null ? undefined : `${number.format(value * 100)}%`;
  const building = input.buildings.flatMap(row => {
    const provenance = row.provenance ?? 'unverified';
    const buildingSource: Source = { kind: 'building', name: pitchProvenanceLabel(provenance, language), provenance };
    const facts: [PageField, string | undefined, string?][] = [
      ['project', row.name], ['location', marketName(row.submarket)],
      ['spec', row.grade, languageText('楼宇等级', 'Grade')],
      ['spec', row.completionYear == null ? undefined : String(row.completionYear), languageText('建成年份', 'Completion year')],
      ['spec', row.metroSummary, languageText('轨道通勤', 'Transit')],
      ['area', money(row.totalArea, '㎡', 'm²'), languageText('季度总面积', 'Quarterly total area')],
      ['availability', money(row.vacantArea, '㎡', 'm²'), languageText('季度空置面积', 'Quarterly vacant area')],
      ['rent', money(row.effectiveRent, '元/㎡/月', 'RMB/m²/mo')],
      ['asking', money(row.rentPerSqmDay, '元/㎡/天', 'RMB/m²/day')],
      ['vacancy', percent(row.vacancyRate)],
    ];
    return facts.flatMap(([field, value, label]) => value ? [{
      field, value, label, source: buildingSource, record: `building:${row.id}`, buildingId: row.id, period: row.quarterLabel,
    }] : []);
  });
  const market = input.market;
  const marketFacts: Omit<PageFact, 'id'>[] = [];
  for (const { name, metric = 'rent', values, categories } of market?.series ?? []) {
    const period = categories.at(-1);
    const value = values.at(-1);
    if (period === undefined || value === undefined) continue;
    const record = `market:${name}:${period}`;
    const field = metric === 'vacancy' ? 'vacancy' : 'rent';
    const formatted = (field === 'vacancy' ? percent(value) : money(value, '元/㎡/月', 'RMB/m²/mo'))!;
    const shared = { source: marketSource, record, period };
    marketFacts.push({ field: 'market', value: marketName(name), ...shared },
      { field, value: formatted, ...shared, marketUse: { name, metric, periods: [period] } });
    const previous = values.at(-2);
    const previousPeriod = categories.at(-2);
    if (previousPeriod === undefined || previous === undefined) continue;
    const previousValue = (field === 'vacancy' ? percent(previous) : money(previous, '元/㎡/月', 'RMB/m²/mo'))!;
    marketFacts.push({ field: 'trend', label: `${marketName(name)} · ${pageFieldLabel(field, language)}`,
      value: `${previousPeriod} ${previousValue} → ${period} ${formatted}`, ...shared,
      marketUse: { name, metric, periods: [previousPeriod, period] } });
  }
  if (market) {
    for (const headline of market.headlineMetrics) {
      const marketUse = pitchMarketHeadlineUse(market, headline);
      if (!marketUse) continue;
      const { label, value, detail } = headline;
      marketFacts.push({ field: 'metric', label: localizedTerm(label, language), value, period: detail, source: marketSource,
        record: `market-metric:${label}:${detail}`, marketUse });
    }
  }
  const knowledge = input.highlights.flatMap((highlight, index) => {
    const row = input.buildings.find(building => highlight.buildingId ? highlight.buildingId === building.id : highlight.buildingName === building.name);
    if (!row) return [];
    const source: Source = { kind: 'knowledge', name: normalizePitchSourceCopy(highlight.source, undefined, language) };
    const anchored = textRecords(highlight.excerpt, source, true).at(0)?.value;
    const excerpt = cleanValue(publicPitchBrief(highlight.excerpt));
    const value = excerpt.length <= 132 ? excerpt : anchored;
    return value ? [{
      field: 'strength' as const, label: highlight.title, value, source, record: `highlight:${index}`, buildingId: row.id,
    }] : [];
  });
  return [...building, ...marketFacts, ...knowledge];
}

function importedCriteria(plan: PitchOutlinePlan): Omit<PageFact, 'id'>[] {
  const material = plan.briefMaterial;
  if (!material) return [];
  const tr = (zh: string, en: string) => pitchCopy(plan.language, zh, en);
  const source: Source = { kind: 'material', name: tr('需求条件', 'Brief criteria') };
  const format = new Intl.NumberFormat('en-US', { maximumFractionDigits: 8 });
  const fact = (field: PageField, value: number | undefined, zh: string, en: string, record = 'brief:terms', label?: string) =>
    value === undefined ? [] : [{ field, label, source, record, value: tr(`${format.format(value)} ${zh}`, `${format.format(value)} ${en}`) }];
  return [
    ...fact('area', material.areaSqm, '㎡', 'm²'),
    ...fact('lease', material.termMonths, '个月', 'months'),
    ...fact('budget', material.monthlyBudget, '元/月', 'RMB/mo', 'brief:terms', tr('月度总预算', 'Monthly budget')),
    ...fact('budget', material.rentBudget, '元/㎡/月', 'RMB/m²/mo', 'brief:terms', tr('租金单价上限', 'Rent ceiling')),
    ...material.quotes.flatMap(({ name, dailyRent, managementFee, rentFreeMonths }, index) => {
      if (privatePitchPattern.test(name)) return [];
      const record = `brief:quote:${index}`;
      return [
        { field: 'project' as const, value: name, source, record },
        ...fact('asking', dailyRent, '元/㎡/天', 'RMB/m²/day', record),
        ...fact('spec', managementFee, '元/㎡/月', 'RMB/m²/mo', record, tr('物业费', 'Management fee')),
        ...fact('spec', rentFreeMonths, '个月', 'months', record, tr('免租期', 'Rent-free term')),
      ];
    }),
  ];
}

export type EvidenceInput = {
  plan: PitchOutlinePlan;
  buildings: readonly PitchBuilding[];
  market?: import('./outline-types').PitchMarketSnapshot;
  highlights: readonly import('./outline-types').PitchKnowledgeHighlight[];
};

export function cleanPitchKnowledgeHighlights(highlights: readonly PitchKnowledgeHighlight[]) {
  return highlights.flatMap(highlight => {
    const fields = [highlight.buildingId, highlight.buildingName, highlight.title, highlight.source]
      .flatMap(value => value ? [cleanPitchText(value)] : []);
    const excerpt = cleanPitchText(highlight.excerpt);
    if (fields.some(field => field.redactedContact || field.privateMaterial) || !excerpt.text
      || pitchModelInstruction.test(highlight.excerpt)) return [];
    return [{ ...highlight, excerpt: excerpt.redactedContact || excerpt.privateMaterial ? excerpt.text : highlight.excerpt }];
  });
}

const officeAnswers = /^(?:search-area|space-size|lease-term|move-date|property|property-strengths|available-space|leasing-goal|leasing-barrier|market-scope|market-metrics)$/;
const officeUnit = /(?:元|RMB|CNY|USD)\s*\/\s*(?:㎡|m²|m2|sqm)|(?:㎡|m²|m2|sqm)\s*\/\s*(?:月|天|mo\b|day\b)/i;

export function collectPitchPageFacts(input: EvidenceInput, includeOffice: boolean) {
  const { plan } = input;
  const language = plan.language;
  const source = (kind: Source['kind'], zh: string, en: string): Source => ({ kind, name: pitchCopy(language, zh, en) });
  const interview = source('interview', '引导回答', 'Interview');
  const raw = [
    ...textRecords(plan.prompt, source('prompt', '用户说明', 'Brief')),
    ...(plan.intake?.answers ?? []).flatMap(({ id, value }, index) => {
      const focus = id.startsWith('focus:');
      const question = focus ? id.slice(6) : id;
      if (!includeOffice && officeAnswers.test(question)) return [];
      const field = answerFields[question];
      if (!field) return [];
      const text = cleanPitchText(value).text;
      if (!text) return [];
      if (focus) return [{ field: 'focus' as const, focusOn: field, value: text, source: interview, record: `answer:${index}` }];
      const parsed = textRecords(text, interview)
        .filter(fact => fact.label || fact.value.length >= 9)
        .map(fact => ({ ...fact, field: fact.label ? fact.field : field, record: `answer:${index}:${fact.record}` }));
      if (parsed.length > 1 || parsed[0]?.label) return parsed;
      return [{ field, value: text.replace(/\s*\r?\n\s*/g, ' '), source: interview, record: `answer:${index}` }];
    }),
    ...(plan.intake?.materials ?? []).flatMap(({ name, text }, index) => {
      if (privatePitchPattern.test(name)) return [];
      const sameName = (plan.intake?.materials ?? []).filter(material => material.name === name).length > 1;
      const suffix = sameName ? ` (${index + 1})` : '';
      return textRecords(text, { kind: 'material', id: `attachment:${index + 1}`, name: `${name}${suffix}` }, true, !includeOffice);
    }),
    ...(includeOffice ? [...formalFacts(input), ...importedCriteria(plan)] : []),
  ];
  const seen = new Set<string>();
  return raw.flatMap((fact): PageFact[] => {
    const values = [fact.value, fact.label, fact.source.name, fact.source.id, fact.period, fact.buildingId, fact.record]
      .flatMap(value => value === undefined ? [] : [cleanPitchText(value)]);
    if (values.some(value => value.privateMaterial || value.redactedContact)) return [];
    const value = cleanValue(fact.value);
    if (!value || value.length > 480 || badText.test(value) || pitchModelInstruction.test(value)
      || fact.label && badText.test(fact.label)) return [];
    const scoped = [fact.label, value].filter(Boolean).join(' ');
    if (!includeOffice && (officeFactFields.has(fact.focusOn ?? fact.field) || officePitchContent.test(scoped) || officeUnit.test(scoped))) return [];
    const key = JSON.stringify([fact.field, fact.label, value, fact.source.kind, fact.source.name, fact.record, fact.period, fact.buildingId]);
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ ...fact, value, id: `f${seen.size}` }];
  });
}

export function collectPublicPitchPageFacts(input: EvidenceInput, office: boolean) {
  const { plan } = input;
  const related = [plan.prompt, ...(plan.intake?.materials ?? []).map(({ text }) => text),
    ...(plan.intake?.answers ?? []).map(({ value }) => value)].join('\n');
  const safe = (value: string) => publicPitchModelText(value, office, related);
  const publicPlan = { ...plan, prompt: safe(plan.prompt), intake: plan.intake && {
    materials: plan.intake.materials.map(({ name, text }) => ({ name: safe(name), text: safe(text) })),
    answers: plan.intake.answers.map(({ id, value }) => ({
      id, value: office && /^(?:focus:)?budget$/.test(id) ? '' : safe(value),
    })),
  } };
  return collectPitchPageFacts({ ...input, plan: publicPlan }, office).filter(fact => fact.field !== 'member');
}

const generalFields: PageField[] = ['decision', 'outcome', 'metric', 'blocker', 'lesson', 'response', 'action', 'impact',
  'context', 'resource', 'scope', 'goal', 'need', 'period', 'evidence'];
const kindFields: Partial<Record<OutlineSlideDraft['kind'], PageField[]>> = {
  'market-overview': ['decision', 'market', 'metric', 'rent', 'vacancy', 'supply', 'trend', 'impact', 'period', 'location'],
  'project-highlights': ['positioning', 'project', 'context', 'location', 'area', 'availability', 'spec', 'rent', 'asking', 'vacancy', 'strength', 'description', 'metric'],
  'team-roster': ['member', 'job', 'role', 'experience', 'credential', 'governance', 'support'],
  'value-proposition': ['blocker', 'lesson', 'need', 'response', 'action', 'strategy', 'strength', 'description', 'metric', 'commitment', 'goal', 'scope', 'context', 'impact'],
  'scenario-options': ['decision', 'option', 'description', 'benefit', 'consideration', 'metric', 'timing', 'budget', 'goal', 'need', 'blocker'],
  'case-study': ['outcome', 'client', 'project', 'location', 'challenge', 'strategy', 'scope', 'area', 'period', 'lesson'],
  'fee-structure': ['basis', 'stage', 'deliverable', 'fee', 'trigger', 'commitment', 'total', 'budget', 'lease'],
  'workstream-roadmap': ['decision', 'stream', 'task', 'stage', 'period', 'end', 'checkpoint', 'deliverable', 'action'],
  timeline: ['checkpoint', 'task', 'action', 'period', 'end', 'stage', 'deliverable', 'timing', 'move'],
  'kpi-showcase': ['decision', 'metric', 'outcome', 'period', 'rent', 'vacancy', 'area', 'availability'],
  'decision-matrix': ['decision', 'option', 'blocker', 'need', 'response', 'action', 'outcome', 'benefit', 'consideration'],
};
const topics: [RegExp, PageField[]][] = [
  [/^(?:decision|approval|decisions|决策|拍板|待决策|审批)|需拍板/i, ['decision', 'resource', 'action']],
  [/^(?:outcome|results?|成果|业绩|达成)/i, ['outcome', 'metric', 'goal']],
  [/^(?:constraints?|risks?|blockers?|dependencies|当前卡点|主要风险|风险|阻塞|卡点|依赖)/i, ['blocker', 'impact', 'response', 'action', 'lesson']],
  [/^(?:lessons?|improvements?|复盘启示|经验|启示|改进)/i, ['lesson', 'response', 'action', 'outcome']],
  [/^(?:resources?|资源)/i, ['resource', 'decision', 'need', 'budget']],
  [/^(?:follow-up|delivery|next|actions?|推进|下一步|后续|交付)/i, ['action', 'checkpoint', 'task', 'deliverable', 'period']],
  [/^(?:metrics?|kpi|指标)/i, ['metric', 'outcome', 'period']],
  [/^(?:scope|background|context|范围|背景|项目概况)/i, ['scope', 'context', 'project', 'goal', 'period']],
];

export function preferredPageFields(draft: OutlineSlideDraft) {
  if (draft.kind === 'key-points') {
    if (draft.id === 'team') return kindFields['team-roster']!;
    if (draft.id === 'case') return kindFields['case-study']!;
    if (draft.id === 'highlights') return kindFields['project-highlights']!;
  }
  if (kindFields[draft.kind]) return kindFields[draft.kind]!;
  if (draft.kind === 'executive-summary') return generalFields;
  const manual = [draft.customTopic, draft.manualPurpose ? draft.purpose : undefined].flatMap(value =>
    value ? topics.find(([match]) => match.test(value))?.[1] ?? [] : []);
  const planned = topics.find(([match]) => match.test(draft.id) || match.test(draft.title))?.[1] ?? generalFields;
  return manual.length ? [...new Set([...manual, ...planned])] : planned;
}

export function authoredOutlinePurpose(draft: OutlineSlideDraft) {
  const safe = cleanPitchText(draft.purpose);
  const value = (safe.redactedContact || safe.privateMaterial ? safe.text : draft.purpose).trim();
  if (!value || value === draft.title || pitchModelInstruction.test(value)) return;
  if (draft.manualPurpose || labeled(value, []) || businessMeasure(value)) return value;
}
