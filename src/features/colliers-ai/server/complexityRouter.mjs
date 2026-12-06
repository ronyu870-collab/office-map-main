const comparison = /对比|比较|并列|分列|分开给|哪栋|哪个.{0,12}(?:更|已经)|谁.{0,18}更|多栋|两栋|各自|分别|差距|走势|向哪边|环比|同比|跨区|跨季|[一二三四](?:、|[到至])?[一二三四]季度|\b(?:compare|trade.?offs?|versus|quarter.over.quarter)\b/i;
const analysis = /选址|短名单|候选|扩租|搬迁|首推|提案|推介|招商(?:代理|竞标|策略)|简报|归因|谈判|取舍|成本风险|财务评估|能否直接|为什么|怎么处理|租约到期|分位|离群|相关性|量价背离|抗跌|\b(?:shortlist|site selection|proposal|pitch|briefing|negotiat\w*|due diligence)\b/i;
const boundary = /冲突|矛盾|缺口|缺失|待核|未授权|不(?:知道|确定|同口径)|没(?:填|有).{0,12}(?:零|品牌)|查无|算零|报零|(?:今日|今天|实时).{0,12}(?:报价|底价)|承诺|标准楼书.{0,12}补充|全市场|市场(?:份额|占有率)|供应.{0,20}存量|\b(?:conflict\w*|unauthori[sz]ed|missing data|live quot\w*)\b/i;
const scopeChange = /改(?:成|为|期|到)|更换|换|删|去掉|不(?:再)?限|取消|其余|其他不动|只看|沿用|保持|接着|再查|那.{0,12}呢|\b(?:instead|same|change|switch|remove|keep|drop|exclude)\b/i;
const leasingConstraints = /(?:连(?:续|租)|整层|步行|地铁|通勤).{0,50}(?:租金|预算|平|地铁|通勤)|(?:租金|预算).{0,50}(?:连(?:续|租)|整层|步行|地铁)/i;

/**
 * Uses only the current request and already observed conversation context.
 * @param {string} text
 * @param {{hasPriorScope?: boolean, selectedBuildings?: number}} context
 * @returns {{mode: 'fast'} | {mode: 'slow', reasoningEffort: 'low' | 'high'}}
 */
export function routeComplexity(text, { hasPriorScope = false, selectedBuildings = 0 } = {}) {
  const query = text.normalize('NFKC');
  if (boundary.test(query) || /归因|代理.{0,16}(?:策略|竞标)|招商竞标|跨区.{0,12}提案/.test(query)) {
    return { mode: 'slow', reasoningEffort: 'high' };
  }
  if (selectedBuildings > 1 || (hasPriorScope && scopeChange.test(query))
    || comparison.test(query) || analysis.test(query) || leasingConstraints.test(query)) {
    return { mode: 'slow', reasoningEffort: 'low' };
  }
  return { mode: 'fast' };
}
