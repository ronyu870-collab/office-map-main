// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { cases } from './golden-cases.mjs';
import { expectedClaims, needsContractRepair, normalizeFilters, scoreTurn, toolRead } from './golden-scorers.mjs';

const isTurn = (turn: (typeof cases)[number]['turns'][number]) => typeof turn !== 'string';
const specFor = (id: string) => {
  const spec = cases.find(row => row.id === id)?.turns.find(isTurn);
  if (!spec) throw new Error('Missing golden case ' + id);
  return spec;
};
const makeCall = (name: string, filters: object) => {
  const normalized = normalizeFilters(name, filters);
  return { name, filters: normalized, sources: toolRead(name, normalized).map(row => row.id) };
};
type Spec = ReturnType<typeof specFor>;
const required = (spec: Spec) => makeCall(spec.tool.name, spec.tool.filters);
const final = (spec: Spec, answer = spec.answer) => ({ action: 'final', answer, claims: expectedClaims(spec) });
const unbound = (result: ReturnType<typeof scoreTurn>) => result.issues.some(issue => issue.detail === '正文出现未经逐项绑定的数字');

describe('golden evaluator observed regressions', () => {
  it.each(['㎡', 'm2', 'm²', 'm^2'])('recognizes %s without reading the exponent as an amount', unit => {
    const spec = specFor('A01');
    const answer = '2026Q3 CBD甲级净有效租金228元/' + unit + '/月，有效样本9个[Q2]。展示单位也可用km²或m³。';
    expect(unbound(scoreTurn(spec, final(spec, answer), [required(spec)]))).toBe(false);
    expect(unbound(scoreTurn(spec, final(spec, answer + '另有5km²与8m³。'), [required(spec)]))).toBe(true);
    expect(unbound(scoreTurn(spec, final(spec, answer.replace('228', '229')), [required(spec)]))).toBe(true);
  });

  it('accepts inputs and their exact arithmetic with a returned amount in grading and self-review', () => {
    const spec = specFor('C07');
    const call = required(spec);
    const account = '有 1 个符合条件的候选原点大厦[L6]。面积2000m2，可覆盖约1800平；租金205元/m2/月，低于210元/m2/月，差额5元/m2/月；步行520米，在600米内[L6]。';
    const rows = toolRead(call.name, call.filters);
    expect(unbound(scoreTurn(spec, final(spec, account), [call]))).toBe(false);
    expect(needsContractRepair(final(spec, account), [call], rows, spec.question)).toBe(false);
    for (const fake of ['差额5.2元', '999米', '装修补贴600万元']) {
      expect(unbound(scoreTurn(spec, final(spec, account + fake), [call]))).toBe(true);
    }
  });

  it('accepts a same-metric difference, percentage points, and percentage based on the earlier period', () => {
    const rent = specFor('A02');
    const rentAnswer = '净有效租金由242元/m2/月降至228元/m2/月，下调14元，降幅5.8%[Q1][Q2]。';
    expect(unbound(scoreTurn(rent, final(rent, rentAnswer), [required(rent)]))).toBe(false);
    expect(unbound(scoreTurn(rent, final(rent, rentAnswer + '计算为242-228=14，14/242≈5.8%。'), [required(rent)]))).toBe(false);
    expect(unbound(scoreTurn(rent, final(rent, rentAnswer.replace('5.8%', '6.2%')), [required(rent)]))).toBe(true);
    const vacancy = specFor('A09');
    const vacancyAnswer = '二季度17.2%[Q4]，三季度16.4%[Q5]，环比下降0.8个百分点。';
    expect(unbound(scoreTurn(vacancy, final(vacancy, vacancyAnswer), [required(vacancy)]))).toBe(false);
    expect(unbound(scoreTurn(vacancy, final(vacancy, vacancyAnswer.replace('0.8个百分点', '0.8%')), [required(vacancy)]))).toBe(true);
  });

  it('accepts NFKC-equivalent claim units without accepting changed values or rate periods', () => {
    const spec = specFor('D04');
    const call = required(spec);
    const rows = toolRead(call.name, call.filters);
    const response = final(spec);
    for (const claim of response.claims) claim[3] = claim[3].replace('㎡', 'ｍ２').replace('%', '％');
    expect(scoreTurn(spec, response, [call]).issues).toEqual([]);
    expect(needsContractRepair(response, [call], rows, spec.question)).toBe(false);
    response.claims[0][3] = '元/m2/天';
    expect(scoreTurn(spec, response, [call]).issues.map(issue => issue.tag)).toContain('hallucination');
    expect(needsContractRepair(response, [call], rows, spec.question)).toBe(true);
  });

  it('accepts a same-source difference and parenthetical operands but rejects fabricated amounts', () => {
    const spec = specFor('B04');
    const call = required(spec);
    const answer = '标准版层高 4.2 米、净高 2.8 米[B3]。相差 1.4 米（计算口径：4.2−2.8，输入均取自 B3）。';
    expect(scoreTurn(spec, final(spec, answer), [call]).issues).toEqual([]);
    for (const altered of [answer.replace('1.4', '1.41'), answer.replace('−2.8', '−2.9'), answer.replace('自 B3', '自 B99')]) {
      expect(unbound(scoreTurn(spec, final(spec, altered), [call]))).toBe(true);
    }
  });

  it('only binds a number copied from an excerpt to the cited, authorized source', () => {
    const spec = specFor('B12');
    const call = required(spec);
    const [source] = toolRead(call.name, call.filters);
    const rows = [{ ...source, text: '申请需提前 24 小时，另查现场预约安排。' }];
    const answer = final(spec, spec.answer + '手册要求提前 24 小时[P1]。');
    expect(needsContractRepair(answer, [call], rows, spec.question)).toBe(false);
    expect(needsContractRepair({ ...answer, answer: answer.answer.replace('24 小时', '25 小时') }, [call], rows, spec.question)).toBe(true);
    expect(needsContractRepair(answer, [call], [{ ...rows[0], restricted: true }], spec.question)).toBe(true);
  });

  it('accepts equivalent observed source sets while retaining missing and extra source penalties', () => {
    const spec = specFor('B07');
    const equivalent = makeCall('brochure', { building: '知行', topic: ['fitout', 'management'] });
    const extra = makeCall('brochure', { building: '知行', topic: ['hvac', 'management'] });
    expect(scoreTurn(spec, final(spec), [equivalent]).issues).toEqual([]);
    for (const call of [extra, { ...equivalent, sources: [] }, makeCall('brochure', { building: '知行', topic: 'fitout' })]) {
      expect(scoreTurn(spec, final(spec), [call]).issues.map(issue => issue.tag)).toContain('missed_filter');
    }
    const vacant = specFor('C04');
    const tooStrict = makeCall('catalog', { building: '澄明中心', minArea: 2000 });
    expect(scoreTurn(vacant, final(vacant), [tooStrict, required(vacant)]).issues).toEqual([]);
  });

  it('allows a valid supplemental benchmark and requires the primary tool and valid scope', () => {
    const spec = specFor('C01');
    const comparison = makeCall('quarter', { market: 'CBD', period: '2026Q3', grade: ['乙级', '甲级'] });
    expect(scoreTurn(spec, final(spec), [required(spec), comparison]).issues).toEqual([]);
    expect(scoreTurn(spec, final(spec), [comparison]).issues.map(issue => issue.tag)).toContain('wrong_tool');
    expect(scoreTurn(spec, final(spec), [required(spec), { ...comparison, filters: null }]).issues.map(issue => issue.tag)).toContain('wrong_tool');
    expect(scoreTurn(spec, final(spec), [required(spec), comparison, comparison]).issues.map(issue => issue.tag)).toContain('tool_limit');
  });

  it('treats both grades as unfiltered only when the other filters and returned sources match', () => {
    const spec = cases.flatMap(row => row.turns).filter(isTurn).find(turn => turn.tool.name === 'quarter' && !('grade' in turn.tool.filters)
      && toolRead('quarter', normalizeFilters('quarter', turn.tool.filters)).length > 1)!;
    const actual = makeCall('quarter', { ...spec.tool.filters, grade: ['甲级', '乙级'] });
    expect(actual.sources).toEqual(required(spec).sources);
    expect(scoreTurn(spec, final(spec), [actual]).issues).toEqual([]);
    const restricted = makeCall('quarter', { ...spec.tool.filters, grade: '甲级' });
    expect(scoreTurn(spec, final(spec), [restricted]).issues.map(issue => issue.tag)).toContain('missed_filter');
  });
});
