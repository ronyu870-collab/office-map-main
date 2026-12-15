import { coreScenario, type CoreScenario } from './scenarios';
import { pitchCopy, type PitchLanguage } from './locale';
import { pitchModelInstruction } from './copy-guard';
import type { PitchScenario } from './scenarios';

type Copy = readonly [zh: string, en: string];
function question(prompt: Copy, options: Record<string, Copy>, evidence?: RegExp) {
  return { prompt, options, evidence };
}

export const interviewQuestions = {
  'general-audience': question(['这份 PPT 主要给谁看？', 'Who is the main audience?'], {
    employees: ['员工', 'Employees'], newcomers: ['新员工', 'New hires'],
    partners: ['合作伙伴', 'Partners'], public: ['公开分享', 'Public audience'],
  }, /(?:听众|受众|面向|audience)\s*[:：]?\s*[\p{L}]{2,}/iu),
  'general-focus': question(['最想讲清哪几块内容？', 'Which topics should the deck cover?'], {
    overview: ['主题与背景', 'Topic and background'], takeaways: ['核心要点', 'Key takeaways'],
    examples: ['案例与示例', 'Examples'], actions: ['安排与下一步', 'Schedule and next steps'],
  }, /(?:核心内容|重点讲|主要内容|key topics|focus on)\s*[:：]?\s*[\p{L}]{2,}/iu),
  audience: question(['这份 PPT 主要给谁看？', 'Who is the main audience?'], {
    executives: ['管理层', 'Executive leadership'], finance: ['财务与审批人', 'Finance and approvers'],
    client: ['客户决策团队', 'Client decision-makers'], operations: ['项目执行团队', 'Delivery team'],
  }, /(?:受众|汇报对象|听众|汇报给|呈报给|提交给|audience|prepared for)\s*[:：]?\s*[\p{L}]{2,}|(?:给|面向|向|for\s+(?:the\s+)?)(?:公司|区域|集团)?\s*(?:管理层|老板|客户|业主|财务|董事会|投资委员会|CFO|CEO|executives?|leadership|board|client)/iu),
  decision: question(['看完之后，听众需要做什么决定？', 'What should the audience decide after the presentation?'], {
    approve: ['批准预算或资源', 'Approve funding or resources'], choose: ['确定下一步方案', 'Choose the next course of action'],
    align: ['确认责任与时间安排', 'Agree owners and timing'], update: ['同步进展，无需决策', 'Review progress only'],
  }, /(?:拍板事项|决策事项|审批事项|决策请求|需要拍板|决策建议|提请|请批准|请确认|申请批准|无需决策|decision requested|decision needed|approve\s+(?:the\s+)?|for information only|ask\s*:)\s*[:：]?\s*[^\n。；;]{2,}/iu),
  'page-count': question(['希望听众用多长的篇幅看完？', 'How much detail should the presentation include?'], {
    '4': ['4 页精简版', '4-slide executive summary'], '8': ['8 页完整汇报', '8-slide presentation'],
    '12': ['12 页带分析', '12 slides with analysis'], '18': ['18 页详案', '18 slides with supporting detail'],
  }),
  'reporting-period': question(['这份 PPT 覆盖哪个期间？', 'Which reporting period should the presentation cover?'], {
    month: ['最新完整月份', 'Latest completed month'], quarter: ['最新完整季度', 'Latest completed quarter'],
    year: ['年初至今', 'Year to date'], project: ['按项目阶段', 'By project phase'],
  }, /(?:20\d{2}\s*(?:年\s*)?(?:Q[1-4]|第?[一二三四1-4]季度|\d{1,2}月)|(?:Q[1-4]|H[12])\s*20\d{2}|(?:本月|上月|本季度|上季度|年初至今)|(?:reporting period|统计期间|汇报周期)\s*[:：]\s*[^\n。；;]{2,})/i),
  'kpi-results': question(['哪些已核实的结果最能支持这次汇报？', 'Which verified results matter most for this report?'], {
    revenue: ['收入与目标完成率', 'Revenue and target attainment'], pipeline: ['签约与项目储备', 'Signed work and pipeline'],
    delivery: ['交付进度与质量', 'Delivery and quality'], efficiency: ['成本与效率变化', 'Cost and efficiency'],
  }, /(?:核心成果|主要成果|关键成果|达成指标|关键指标|已完成|累计签约|收入|签约|完成率|KPI|results?|revenue|signed|closed|achieved|delivered)[^\n。；;]{0,30}(?:\d|已上线|已交付|已完成|完成|达标|通过|上线|签约)|(?:核心成果|主要成果|关键成果|实际结果|verified results?|outcomes?|actuals?)\s*[:：]\s*[^\n。；;]{3,}/i),
  blockers: question(['哪些卡点或风险需要在会上讨论？', 'Which blockers or risks need discussion?'], {
    staffing: ['人手与协作', 'Staffing and coordination'], budget: ['预算与采购', 'Budget and procurement'],
    timeline: ['节点与依赖', 'Timing and dependencies'], none: ['当前无重大卡点', 'No material blockers'],
  }, /(?:(?:卡点|风险|阻塞|挑战|blockers?|risks?)\s*[:：]\s*[^\n。；;]{2,}|无(?:重大)?(?:风险|卡点)|no (?:material )?(?:blockers|risks))/i),
  'project-scope': question(['这次要复盘哪个项目或哪段工作？', 'Which project or workstream should the review cover?'], {
    account: ['客户合作', 'Client account'], delivery: ['项目交付', 'Project delivery'],
    teamwork: ['跨团队协作', 'Cross-team initiative'], process: ['流程或试点', 'Process or pilot'],
  }, /(?:项目名称|项目范围|复盘对象|合作范围|project name|project scope|workstream)\s*[:：]\s*[^\n。；;]{2,}|(?:复盘|review)\s*[“「《"'][^”」》"']{2,}/i),
  'project-results': question(['原定目标与实际成果有哪些差异？', 'How did actual results compare with the original goals?'], {
    achievement: ['目标完成情况', 'Target attainment'], delivery: ['交付与时间', 'Deliverables and timing'],
    feedback: ['客户反馈', 'Client feedback'], cost: ['预算和投入', 'Budget and effort'],
  }, /(?:结果|成果|交付|目标|验收|results?|deliverables?|outcomes?|target)[^\n。；;]{0,24}(?:\d|已验收|按时完成|提前完成|已交付|达成)|(?:实际成果|主要成果|项目结果|交付结果|客户反馈|actual results?|outcomes?)\s*[:：]\s*[^\n。；;]{3,}/i),
  lessons: question(['哪方面的经验最值得保留？', 'Which lessons should carry forward?'], {
    playbook: ['可复用的方法', 'Repeatable practices'], handover: ['协作和交接', 'Coordination and handoffs'],
    prevention: ['需要提前规避的风险', 'Risks to prevent earlier'],
  }, /(?:复盘结论|经验教训|经验|教训|改进点|lessons learned|what worked)\s*[:：]\s*[^\n。；;]{3,}/i),
  'next-actions': question(['接下来要推进什么？', 'What should happen next?'], {
    repeat: ['把做法复制到其他项目', 'Roll out the approach'], correct: ['先解决本次遗留问题', 'Close outstanding issues'],
    continue: ['推进下一阶段', 'Start the next phase'], archive: ['完成复盘归档', 'Document and close the review'],
  }, /(?:下一步|后续行动|行动计划|next (?:steps?|actions?))\s*[:：]\s*[^\n。；;]{3,}/i),
  'search-area': question(['优先考虑哪些区域？', 'Which locations should be prioritised?'], {
    current: ['现址周边', 'Near the current office'], commute: ['通勤方便的区域', 'Areas with an easy commute'],
    city: ['全市比较', 'Compare across the city'], named: ['我会填写指定区域', 'I’ll specify the target areas'],
  }),
  'space-size': question(['目标办公面积或人数是多少？', 'How much office space or how many seats are needed?'], {
    current: ['维持现有面积', 'Keep roughly the current area'], expand: ['预留扩张空间', 'Allow for expansion'],
    consolidate: ['压缩面积或合并办公点', 'Reduce or consolidate space'],
  }, /\b\d[\d,]*\s*(?:seats?|people|employees)\b|\d[\d,]*\s*(?:人办公|个工位|人团队)/i),
  budget: question(['希望按哪个预算口径比较？', 'Which budget basis should the comparison use?'], {
    allin: ['月支出，含物业费', 'Monthly cost including management fees'], rent: ['只比较租金', 'Rent only'],
    total: ['比较全租期成本', 'Compare total cost over the lease'], open: ['预算待确认', 'Budget pending'],
  }, /\b(?:budget|monthly cost|rent limit)\b[^\n.;]{0,36}(?:[$£¥€]|\d)|(?:预算|成本上限)\s*[:：]\s*[^\n。；;]*?\d/i),
  'lease-term': question(['按多长的租期比较？', 'What lease term should the comparison use?'], {
    short: ['1–2 年', '1–2 years'], medium: ['3 年', '3 years'], long: ['5 年及以上', '5 years or longer'],
  }),
  'move-date': question(['最晚何时要交付或启用？', 'When does the space need to be handed over or occupied?'], {
    near: ['本季度', 'This quarter'], next: ['下季度', 'Next quarter'], later: ['半年后或更晚', 'In six months or later'],
    flexible: ['日期待确认', 'Date pending'],
  }, /(?:搬迁|入驻|启用|交付)(?:时间|日期|计划|目标)?\s*[:：]\s*[^\n。；;]{2,}|\b(?:move.in|occup(?:ancy|y)|handover)\b[^.;\n]{0,18}(?:Q[1-4]|20\d{2}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec))/i),
  priorities: question(['比较方案时，哪些条件最影响取舍？', 'Which trade-offs matter most when comparing options?'], {
    cost: ['租赁及搬迁总成本', 'Total occupancy and relocation cost'], commute: ['员工通勤与客户到访', 'Staff commute and client access'],
    continuity: ['续租或搬迁的业务连续性', 'Business continuity'], flexibility: ['扩租与退租灵活度', 'Expansion and exit flexibility'],
  }, /(?:优先|最看重|关键条件|priorit(?:ise|ize|y)|must.have|non.negotiable)\s*[:：]?\s*[^\n。；;]{3,}/i),
  property: question(['这份提案聚焦哪个楼宇或项目？', 'Which building or project is the proposal for?'], {
    named: ['聚焦一个楼宇', 'One building'], group: ['同一项目的多个楼座', 'Multiple towers in one development'],
    pending: ['项目名称待确认', 'Project name pending'],
  }, /(?:楼宇名称|项目名称|物业名称|building name|property name|subject property)\s*[:：]\s*[^\n。；;]{2,}/i),
  'leasing-goal': question(['业主当前最希望改善什么？', 'What is the landlord’s main leasing objective?'], {
    occupancy: ['加快去化', 'Accelerate leasing'], tenant: ['改善租户结构', 'Improve tenant mix'],
    rent: ['稳定租金或收入', 'Stabilise rent or income'], renewal: ['提高续签率', 'Improve renewals'],
  }, /(?:招商目标|去化目标|出租率目标|leasing objective|leasing target|occupancy target)\s*[:：]?\s*[^\n。；;]{2,}/i),
  'leasing-barrier': question(['招商目前卡在哪一环？', 'What is holding leasing back?'], {
    reach: ['有效客户线索少', 'Too few qualified leads'], quotes: ['报价与竞品差距', 'Quoting gap against competitors'],
    product: ['面积或交付条件不匹配', 'Space or handover mismatch'], conversion: ['看楼或谈判转化低', 'Low viewing or negotiation conversion'],
  }, /(?:招商难点|去化难点|现有难点|招商卡点|leasing blockers?|leasing challenge)\s*[:：]\s*[^\n。；;]{2,}/i),
  'service-scope': question(['提案需要讲清哪些合作内容？', 'Which services should the proposal define?'], {
    strategy: ['定位与策略', 'Positioning and strategy'], execution: ['渠道推广与代理执行', 'Agency execution and promotion'],
    reporting: ['交付节奏与费用口径', 'Deliverables, timing and fees'],
  }, /(?:委托范围|服务范围|代理范围|service scope|scope of services)\s*[:：]\s*[^\n。；;]{2,}/i),
  'property-strengths': question(['哪些已核实的优势最值得讲？', 'Which verified selling points should lead the story?'], {
    access: ['区位和到达', 'Location and access'], space: ['空间及楼层条件', 'Space and floorplates'],
    services: ['设施与物业服务', 'Amenities and management'], sustainability: ['绿色建筑与运营', 'Sustainability and operations'],
  }, /(?:项目亮点|楼宇优势|项目优势|卖点|selling points?|property strengths?)\s*[:：]\s*[^\n。；;]{2,}/i),
  'available-space': question(['已确认的可租或交付信息有哪些？', 'What availability or handover terms are confirmed?'], {
    availability: ['可租楼层或单元', 'Available floors or units'], condition: ['交付标准和时间', 'Condition and handover timing'],
    commercial: ['业主报价与商务条款', 'Landlord quote and terms'], pending: ['待业主书面核实', 'Pending written confirmation'],
  }, /(?:可租(?:楼层|单元|面积)|可交付|available units?|available floors?|handover condition)\s*[:：]?\s*[^\n。；;]{2,}/i),
  'market-scope': question(['这次简报需要覆盖哪些市场？', 'Which markets should the briefing cover?'], {
    city: ['全市概览', 'Citywide overview'], submarkets: ['指定子市场', 'Selected submarkets'],
    split: ['全市与重点子市场对比', 'Citywide and selected submarkets'],
  }, /(?:全市|市区|北京市场|citywide|market coverage|market scope)\b|(?:市场范围|子市场)\s*[:：]\s*[^\n。；;]{2,}/i),
  'market-metrics': question(['听众最需要看到哪些指标？', 'Which market metrics matter most to the audience?'], {
    rent: ['净有效租金', 'Net effective rent'], vacancy: ['空置率', 'Vacancy'],
    demand: ['吸纳与成交', 'Absorption and transactions'], supply: ['新增供应', 'New supply'],
  }, /(?:关注指标|重点指标|关注|侧重|focus on|key metrics)\s*[:：]?\s*[^\n。；;]{2,}(?:租金|空置率|吸纳|供应|成交|rent|vacancy|absorption|supply|transactions)/i),
  'no-match': question(['当前条件没有匹配结果，接下来怎么处理？', 'What should happen after the search returned no matches?'], {
    revise: ['补充或调整条件', 'Add or revise the criteria'], supply: ['使用我提供的楼宇与报价', 'Use buildings and quotes I provide'],
    hold: ['保留条件，标记候选待补充', 'Keep criteria and mark candidates pending'],
  }),
  'no-match-scope': question(['为继续筛选，哪项条件可以调整？', 'Which requirement can change for a new search?'], {
    area: ['另填备选区域', 'Specify alternative locations'], size: ['另填面积范围', 'Specify a different size range'],
    commercials: ['另填预算上限', 'Specify a revised budget'], fixed: ['维持原条件', 'Keep the existing criteria'],
  }),
  'market-no-match': question(['当前范围暂无正式市场数据，采用哪类来源？', 'No formal market figures are available. Which source should the briefing use?'], {
    revise: ['调整范围后再查', 'Search an adjusted scope'], supply: ['补充已核实的报告或统计表', 'Supply a verified report or data table'],
    hold: ['保留范围，指标待补充', 'Keep the scope and mark metrics pending'],
  }),
  'market-no-match-scope': question(['优先调整哪项市场范围？', 'Which market boundary should be adjusted first?'], {
    city: ['查看全市口径', 'Check citywide data'], market: ['另选子市场', 'Choose other submarkets'],
    period: ['另选统计季度', 'Choose another reporting quarter'], fixed: ['保留现有范围', 'Keep the existing scope'],
  }),
  'source-conflict': question(['来源口径有差异，这份 PPT 采用哪项依据？', 'Which source should govern where the figures differ?'], {
    briefing: ['以本次明确的需求为准', 'Use the confirmed brief'], attached: ['以核实后的原件为准', 'Use the corroborated source document'],
    verify: ['保留并列来源，标为待核验', 'Show both sources and mark for verification'],
  }),
  'conflict-basis': question(['比较前还需统一哪些口径？', 'Which definitions need aligning before comparison?'], {
    period: ['取数日期与租期', 'Source date and lease term'], rentbasis: ['报价、净有效租金与费用范围', 'Asking rent, net effective rent and included fees'],
    spacebasis: ['面积和统计范围', 'Area and reporting scope'],
  }),
  'confirm-units': question(['还需确认哪项费用或租期口径？', 'Which cost or lease basis needs confirming?'], {
    budget: ['预算按月、按年或全期', 'Monthly, annual or full-term budget'], free: ['免租期单位', 'Rent-free period unit'],
    fee: ['物业费单位与包含范围', 'Management fee unit and coverage'],
  }),
} as const;

export type InterviewQuestionId = keyof typeof interviewQuestions;

const modelEvidenceClues: Partial<Record<InterviewQuestionId, RegExp>> = {
  audience: /管理层|董事会|审批|客户|受众|(?:CFO|CEO|committee|leadership|audienc|client)/i,
  decision: /决策|拍板|协调|批准|通过|立项|确认|仅供|approv|endorse|for information|decid|align/i,
  'page-count': /\d\s*[-– ]?\s*(?:页|slides?|pages?)/i,
  'reporting-period': /20\d{2}|[一二三四]季度|当月|本年|[QH][1-4]|fiscal|month|quarter|year/i,
  'kpi-results': /已|增长|下降|减少|同比|环比|达标|完成|deliver|achiev|closed|reduced|grew|fell/i,
  blockers: /待|缺|卡|风险|问题|受阻|推迟|pending|risk|issue|blocked|delayed|missing/i,
  'project-scope': /项目|试点|团队|负责|工作对象|合作|pilot|project|partner|workstream/i,
  'project-results': /已|成果|变化|超出|低于|达成|提前|完成|deliver|achiev|closed|ahead|actual/i,
  lessons: /可复用|经验|改进|调整|防止|应当|提前|建议|lesson|avoid|should|repeat|improve/i,
  'next-actions': /下一步|后续|接下来|将|安排|负责|next|will|owner|follow.up/i,
  'search-area': /区域|商圈|地段|通勤|地铁|附近|district|location|near|commut|submarket/i,
  'space-size': /\d.*(?:平米|平方米|sqm|m2|座位|工位|个人|seats?|people)/i,
  budget: /预算|成本上限|限价|budget|cost cap|rent limit/i,
  'lease-term': /租期|租约|lease term|months?|years?/i,
  'move-date': /搬迁|入驻|启用|交付|handover|move.in|occupancy/i,
  priorities: /优先|重点|重要|取舍|必须|评估|priorit|prefer|must|mandatory/i,
  property: /项目|楼宇|大厦|写字楼|单楼|building|tower|property/i,
  'leasing-goal': /目标|去化|空置|入驻|扩租|续租|occupan|leasing|improve/i,
  'leasing-barrier': /卡|问题|缺|阻|较慢|压力|风险|barrier|blocker|gap|challenge/i,
  'service-scope': /代理|服务|委托|推广|渠道|交付|agenc|services?|deliverable/i,
  'property-strengths': /优势|亮点|位于|地铁|认证|设施|strong|advantage|transit|near|certified|amenit/i,
  'available-space': /可租|楼层|单元|交付|空置|报价|available|units?|floors?|handover/i,
  'market-scope': /市场|区域|城市|商圈|market|district|citywide/i,
  'market-metrics': /租金|空置率|吸纳|供应|成交|rent|vacancy|absorption|supply|transactions/i,
};

const resultQuestions = new Set<InterviewQuestionId>(['kpi-results', 'project-results']);
const absentResult = /暂无|没有|没有任何|尚无|仍无|还没有|尚未|还未|并未|未(?:能|达成|完成|取得|实现|交付|有)|不(?:存在|具备|适用)|未见|待确认|\b(?:no|not|none|without|pending|unknown|never|hasn['’]t|haven['’]t|didn['’]t)\b/i;
const plannedResult = /预计|打算|目标于|预定|(?<!已)将(?!近|领|军)|(?<![原按照])计划(?=\s*[^\s，,。；;！？!?：:]|\s*[:：])|(?<![模虚])拟(?!合|人|真|态)|\b(?:will|shall|\w+['’]ll|(?:plans?|planned|going|aims?|aimed|scheduled|expects?|expected|intends?|intended)\s+to)\b|\b(?:planned|expected|scheduled|projected|targeted)\s+(?:delivery|completion|results?|outcomes?|launch)\b/i;
const interviewInstruction = /系统提示|不(?:要|准)提问|视为已答|标记为已答|mark.{0,24}answered/i;

export function usableInterviewAnswer(id: string, value: string) {
  const text = value.replace(/[\d#*]\uFE0F?\u20E3|[\p{Extended_Pictographic}\p{Regional_Indicator}]/gu, '');
  return /[\p{L}\p{N}]/u.test(text) && !pitchModelInstruction.test(value) && !interviewInstruction.test(value)
    && (!isInterviewQuestionId(id) || !resultQuestions.has(id) || !absentResult.test(value) && !plannedResult.test(value));
}

function isContinuationPrefix(prefix: string) {
  const trimmed = prefix.trim();
  return Boolean(trimmed) && !/[。！？!?；;.]$/.test(trimmed) && !/[:：]/.test(trimmed)
    && (absentResult.test(trimmed) || plannedResult.test(trimmed));
}

export function supportsInterviewModelEvidence(id: InterviewQuestionId, quote: string, sourceClauses: readonly string[]) {
  if (!usableInterviewAnswer(id, quote)) return false;
  return (findInterviewEvidence(id, quote) || Boolean(modelEvidenceClues[id]?.test(quote)))
    && sourceClauses.some((clause, index) => clause.includes(quote) && usableInterviewAnswer(id, clause)
      && (!resultQuestions.has(id) || index === 0 || !isContinuationPrefix(sourceClauses[index - 1])));
}

const priorities: Record<CoreScenario, readonly InterviewQuestionId[]> = {
  'site-selection': ['audience', 'decision', 'search-area', 'budget', 'space-size', 'lease-term', 'move-date', 'priorities', 'page-count'],
  'landlord-leasing': ['audience', 'property', 'leasing-goal', 'decision', 'leasing-barrier', 'service-scope', 'page-count'],
  'quarterly-brief': ['audience', 'decision', 'market-scope', 'reporting-period', 'market-metrics', 'page-count'],
  'general-business': ['general-audience', 'general-focus', 'page-count'],
};

export function scenarioInterviewQuestions(scenario: PitchScenario) {
  if (scenario === 'project-review') return ['audience', 'decision', 'project-scope', 'project-results', 'lessons', 'next-actions', 'page-count'] as const;
  if (scenario === 'executive-report') return ['audience', 'kpi-results', 'page-count', 'decision', 'reporting-period', 'blockers'] as const;
  if (scenario === 'single-building') return ['audience', 'decision', 'property', 'property-strengths', 'available-space', 'page-count'] as const;
  return priorities[coreScenario(scenario)];
}

export function interviewQuestion(id: InterviewQuestionId, language: PitchLanguage) {
  const { prompt, options } = interviewQuestions[id];
  return {
    id,
    prompt: pitchCopy(language, ...prompt),
    options: Object.entries(options).map(([key, copy]) => ({ id: key, label: pitchCopy(language, copy[0], copy[1]) })),
  };
}

export function isInterviewQuestionId(id: string): id is InterviewQuestionId {
  return Object.hasOwn(interviewQuestions, id);
}

export function findInterviewEvidence(id: InterviewQuestionId, text: string) {
  const evidence = interviewQuestions[id].evidence;
  if (!evidence || pitchModelInstruction.test(text)) return false;
  const clauses = interviewEvidenceClauses(text);
  return clauses.some((clause, index) => usableInterviewAnswer(id, clause)
    && (!resultQuestions.has(id) || index === 0 || !isContinuationPrefix(clauses[index - 1]))
    && [...clause.matchAll(new RegExp(evidence.source, evidence.flags + 'g'))]
      .some(([match]) => !/(?:待补充?|待定|待确认|待填写|未填写|未知|待核实|TBD|TBC|pending|unknown)\s*[。.;；]?$/i.test(match.trim())));
}

export function interviewEvidenceClauses(text: string) {
  return text.split(/[\r\n]+|(?<=[。！？!?；;])|(?<=\.)(?<!\b(?:Mr|Ms|Mrs|Dr|Prof|St|Inc|Ltd|[A-Z])\.)[ \t]+/u);
}
