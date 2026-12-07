const comparison = /对比|比较|并列|分列|分开给|哪栋|哪个.{0,12}(?:更|已经)|谁.{0,18}更|多栋|两栋|各自|分别|差距|走势|向哪边|环比|同比|跨区|跨季|[一二三四](?:、|[到至])?[一二三四]季度|\b(?:compare|trade.?offs?|versus|quarter.over.quarter)\b/i;
const analysis = /选址|短名单|候选|扩租|搬迁|首推|提案|推介|招商(?:代理|竞标|策略)|简报|归因|谈判|取舍|成本风险|财务评估|能否直接|为什么|怎么处理|租约到期|分位|离群|相关性|量价背离|抗跌|\b(?:shortlist|site selection|proposal|pitch|briefing|negotiat\w*|due diligence)\b/i;
const boundary = /冲突|矛盾|缺口|缺失|待核|未授权|不(?:知道|确定|同口径)|没(?:填|有).{0,12}(?:零|品牌)|查无|算零|报零|(?:今日|今天|实时).{0,12}(?:报价|底价)|承诺|标准楼书.{0,12}补充|全市场|市场(?:份额|占有率)|供应.{0,20}存量|\b(?:conflict\w*|unauthori[sz]ed|missing data|live quot\w*)\b/i;
const scopeChange = /改(?:成|为|期|到)|更换|换|删|去掉|不(?:再)?限|取消|其余|其他不动|只看|沿用|保持|接着|再查|那.{0,12}呢|\b(?:instead|same|change|switch|remove|keep|drop|exclude)\b/i;
const leasingConstraints = /(?:连(?:续|租)|整层|步行|地铁|通勤).{0,50}(?:租金|预算|平|地铁|通勤)|(?:租金|预算).{0,50}(?:连(?:续|租)|整层|步行|地铁)/i;
const proposal = /提案|选址方案|推介|招商(?:代理|竞标|策略|方案)|简报|季报|\b(?:proposal|building pitch|quarterly (?:market )?brief)\b/i;
const drafting = /起草|写|改稿|优化|拟定|生成|做|编制|出一(?:份|版|套)|给.{0,20}一(?:份|版|套)|\b(?:draft|write|rewrite|revise|prepare)\b/i;
const proposalStrategy = /招商(?:竞标|策略)|招商代理.{0,16}(?:竞品|策略)|(?:推介|提案|简报).{0,18}(?:卖点|异议|策略)|(?:调整|修改|重做).{0,18}(?:去化|竞品|议价)策略/i;
const siting = /选址|短名单|候选|搬迁|扩租|首选|首推|\b(?:site selection|shortlist|relocation)\b/i;
const tradeoff = /综合|权衡|取舍|决策|优先级|淘汰|推荐理由|风险.{0,16}(?:排序|建议|对策)|\b(?:weigh|trade.?offs?|prioriti[sz]\w*)\b/i;
const conflictingSources = /冲突|矛盾|对不上|不一致|\b(?:conflict\w*|discrepanc\w*)\b/i;
const sourceJudgment = /多源|联合研判|综合|怎么判断|以.{0,12}为准|核对两份|核对.{0,12}冲突|交叉核验|(?:楼书|台账|销控|报价|原件|资料|文件|数据|报告).{0,18}(?:楼书|台账|销控|报价|原件|资料|文件|数据|报告)|\b(?:reconcile|cross.check)\b/i;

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
  if (proposal.test(query) && drafting.test(query) || proposalStrategy.test(query) || siting.test(query) && tradeoff.test(query)
    || conflictingSources.test(query) && sourceJudgment.test(query)) {
    return { mode: 'deep', reasoningEffort: 'high' };
  }
  return legacyComplexity(query, context).mode === 'fast' ? { mode: 'fast' } : { mode: 'slow', reasoningEffort: 'low' };
}
