export const commercialAdvisory = {
  'site-selection': '租户选址：按客户行业和硬条件说明首选、备选及淘汰逻辑。咨询、律所等专业服务优先看接待形象、访客与员工动线、私密性和进驻审批；科技研发优先核机房配电负荷、楼板承重与整层效率；有搬迁硬期限时倒排审批、装修验收和现金安排。用同口径可比成交、正式商圈净有效租金或可替代楼的实际报价说明压价依据，再写免租、装修补贴和加时空调包时或封顶条款。写清看楼时由谁核验什么，以及无法满足时的取舍。',
  'single-building': '单楼推介：先回应客户最可能否决项目的异议。早高峰按员工通勤和访客路线实走，复测落客与安检；用同口径方案解释租金溢价，拆开租金、物业、空调和改造成本，按计费单元、时段及使用情景算清经常支出，谈包时或封顶及超额规则；交付改造由物业和工程团队现场复尺，书面确认交付范围、改造与恢复责任。',
  'leasing-agency': '业主招商代理：用同商圈、同期间、相近等级及交付标准的竞品校准定价与空置压力。结合项目条件描画优先邀约行业、典型扩租或搬迁动因及淘汰条件；分楼层、空间和客群设置免租、交付及分割弹性，写清用什么带看与报价反馈调整策略。禁止承诺保底去化、必成租金或签约时点。',
  'quarterly-brief': '季度市场简报：先写同期间、同口径观察到的量价同向或背离，区分空置率、净吸纳、供应和成交覆盖。将供应、需求、样本构成和租金让利列为有待验证的成因，并交代核对证据。入市时点未锁定的供应分“按期入市”和“延期入市”推演，各写对租户议价窗口、业主调价或去化的影响及触发条件；预测供应不得计入已交付存量。',
};

/** @type {[keyof typeof commercialAdvisory, RegExp][]} */
const scenarioIntents = [
  ['leasing-agency', /招商(?:代理|提案|竞标|策略|方案|定位)|业主.{0,12}(?:去化|定价|招租)|leasing agency/i],
  ['quarterly-brief', /(?:季度|市场|[一二三四1-4]季度|Q[1-4]).{0,14}(?:简报|季报|快报)|季度市场简报|量价(?:背离|同向)|quarterly (?:market )?(?:brief|report)/i],
  ['single-building', /(?:单楼|楼宇|项目).{0,8}推介|做推介|写.{0,16}推介|卖点.{0,10}异议|成本风险.{0,12}先谈|财务评估.{0,12}入驻|building pitch/i],
  ['site-selection', /选址|短名单|首推谁|有候选吗|(?:直接签|优先看)哪[栋座]|合格候选|比较.{0,18}适合哪类客户|(?:扩租|搬迁).{0,24}(?:通勤|面积|预算|\d)|连续.{0,14}(?:租金|预算|步行|地铁)|(?:租金|预算).{0,18}(?:比较|至少.{0,7}平)|site selection|shortlist/i],
];

export function selectAdvisoryScenarios(queryText) {
  const query = queryText.normalize('NFKC');
  return scenarioIntents.filter(([, intent]) => intent.test(query)).slice(0, 2).map(([scenario]) => scenario);
}

export function buildScopedAdvisoryPrompt(queryText) {
  return selectAdvisoryScenarios(queryText).map(scenario => commercialAdvisory[scenario]).join('\n');
}

export const evidenceNumberRule = '业务数字只能来自本轮工具、用户原题条件，或两者同口径数据的直接加减与涨跌幅。原题条件注明由用户给定；计算写明口径并标注全部输入来源。建议中的免租期限、折扣、节省比例、预算等如无依据，使用不带数字的谈判措辞，例如争取免租与装修补贴、按包时或封顶计费。缺值待核，零值照实。';
