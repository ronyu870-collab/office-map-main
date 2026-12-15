const comparison = /对比|比较|并列|分列|分开给|哪栋|哪个.{0,12}(?:更|已经)|谁.{0,18}更|多栋|两栋|各自|分别|差距|走势|向哪边|环比|同比|跨区|跨季|[一二三四](?:、|[到至])?[一二三四]季度|\b(?:compare|trade.?offs?|versus|quarter.over.quarter)\b/i;
const analysis = /选址|短名单|候选|扩租|搬迁|首推|提案|推介|招商(?:代理|竞标|策略)|简报|归因|谈判|取舍|成本风险|财务评估|能否直接|为什么|怎么处理|租约到期|分位|离群|相关性|量价背离|抗跌|\b(?:shortlist|site selection|proposal|pitch|briefing|negotiat\w*|due diligence)\b/i;
const boundary = /冲突|矛盾|缺口|缺失|待核|未授权|不(?:知道|确定|同口径)|没(?:填|有).{0,12}(?:零|品牌)|查无|算零|报零|(?:今日|今天|实时).{0,12}(?:报价|底价)|承诺|标准楼书.{0,12}补充|全市场|市场(?:份额|占有率)|供应.{0,20}存量|\b(?:conflict\w*|unauthori[sz]ed|missing data|live quot\w*)\b/i;
const scopeChange = /改(?:成|为|期|到)|更换|换|删|去掉|不(?:再)?限|取消|其余|其他不动|只看|沿用|保持|接着|再查|那.{0,12}呢|\b(?:instead|same|change|switch|remove|keep|drop|exclude)\b/i;
const leasingConstraints = /(?:连(?:续|租)|整层|步行|地铁|通勤).{0,50}(?:租金|预算|平|地铁|通勤)|(?:租金|预算).{0,50}(?:连(?:续|租)|整层|步行|地铁)/i;
const commercialProposal = /(?:选址|搬迁)(?:提案|方案)|(?:单楼)?推介|招商(?:代理|竞标|策略|方案|提案)|(?:市场|季度|商圈|甲级|乙级).{0,12}简报|季报|\b(?:site.selection proposal|building pitch|leasing proposal|quarterly (?:market )?brief)\b/i;
const drafting = /起草|撰写|写(?!字楼|到|入|进|在|过)|改稿|改写|重做|拟定|生成|编制|做.{0,8}推介|(?:出|给).{0,10}一(?:份|版|套)|\b(?:draft|write|rewrite|revise|prepare)\b/i;
const proposalSection = /(?:提案|推介|简报|竞标)(?:的|里)?(?:开头|开篇|首页|交付页|未来供应页|供应页|市场依据|决策顺序)|选址提案.{0,50}(?:先决定|先定什么|为什么暂不递交|按.{0,12}讲)|推介.{0,14}(?:卖点|异议)/i;
const specificProposal = /提案|\b(?:proposal|pitch)\b/i;
const depthOrRevision = /深度|深入|完整|详细|整稿|全稿|整份|重写|改稿|重做|(?:改写|调整|重构|修改|优化).{0,22}策略|\b(?:in.depth|full|comprehensive|rewrite)\b/i;
const proposalLookup = /(?:查|找|读|看|检索|引用|下载|打开|对比|比较|总结|核对)(?:(?!起草|写(?!字楼)|改稿|重做|生成|编制)[^，。；？！!?;\n]){0,24}(?:提案|选址方案|推介|招商代理|简报|季报)|(?:提案|简报)(?:原文)?(?:在哪|在哪里|查一下|有吗|下载)|\b(?:find|open|download|look up|compare|summari[sz]e)\b(?:(?!\b(?:draft|write|rewrite|revise|prepare)\b)[^.!?]){0,32}\b(?:proposal|pitch|brief)\b/i;
const skipsDraft = /(?:不用|无需|不必|不要|别|暂不|先不)(?:写|起草|撰写|改稿|改写|编制|生成|做)/;

/**
 * Phase 3 Flash control arm. Preserve the original thinking triggers for A/B runs.
 * @param {string} text
 * @param {{hasPriorScope?: boolean, selectedBuildings?: number}} [context]
 * @returns {{mode: 'fast'} | {mode: 'slow', reasoningEffort: 'low' | 'high'}}
 */
export function routeFlashComplexity(text, context) {
  return legacyComplexity(text.normalize('NFKC'), context);
}

/** @param {string} query @param {{hasPriorScope?: boolean, selectedBuildings?: number}} [context] */
function legacyComplexity(query, { hasPriorScope = false, selectedBuildings = 0 } = {}) {
  if (boundary.test(query) || /归因|代理.{0,16}(?:策略|竞标)|招商竞标|跨区.{0,12}提案/.test(query)) {
    return { mode: 'slow', reasoningEffort: 'high' };
  }
  if (selectedBuildings > 1 || (hasPriorScope && scopeChange.test(query))
    || comparison.test(query) || analysis.test(query) || leasingConstraints.test(query)) {
    return { mode: 'slow', reasoningEffort: 'low' };
  }
  return { mode: 'fast' };
}

/**
 * @param {string} text
 * @param {{hasPriorScope?: boolean, selectedBuildings?: number}} context
 * @returns {{mode: 'fast'} | {mode: 'slow' | 'deep', reasoningEffort: 'low' | 'high'}}
 */
export function routeComplexity(text, context = {}) {
  const query = text.normalize('NFKC');
  const businessAnalysis = /成本|试算|测算|精算|免租|租期|装修期|成交|到期|微信|邮件|双语|文案|润色|筛楼|找楼|找房|筛选|走势|趋势|行情|大单|分布|供应|空置单元|房源|楼书.{0,12}条款|\b(?:tco|costs?|rent.free|fit.out|lease term|deals?|transactions?|expir\w+|wechat|e-?mail|bilingual|message|market analysis|trends?|supply|yoy|qoq|vs\.?|vacancies|lease economics|compare|comparison)\b/i;
  const filters = [/地铁|步行|metro|subway/i, /LEED|WELL|绿色|绿建/i, /[0-9一二两三四五六七八九十百千]+\s*(?:平方|平米|平|m2|㎡|sqm)/i,
    /预算|租金|元|rent|budget/i, /交付|精装|装修|delivery/i, /车位|停车|parking/i, /整层|连层|连续|空置|vacant/i];
  if (businessAnalysis.test(query) || filters.filter(pattern => pattern.test(query)).length >= 2) {
    return { mode: 'deep', reasoningEffort: 'high' };
  }
  const clauses = query.split(/[，。；？！!?;\n]+/);
  if (clauses.some(clause => !proposalLookup.test(clause) && !skipsDraft.test(clause) && (
    commercialProposal.test(clause) && (drafting.test(clause) || proposalSection.test(clause))
    || specificProposal.test(clause) && depthOrRevision.test(clause)
  )) || commercialProposal.test(query) && proposalSection.test(query) && !proposalLookup.test(query) && !skipsDraft.test(query)) {
    return { mode: 'deep', reasoningEffort: 'high' };
  }
  return legacyComplexity(query, context).mode === 'fast' ? { mode: 'fast' } : { mode: 'deep', reasoningEffort: 'high' };
}
