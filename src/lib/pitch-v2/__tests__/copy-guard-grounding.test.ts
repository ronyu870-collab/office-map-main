// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { advisoryCopy, groundedDocumentCopy, refineTitleCopy, verifiedAdvisoryCopy } from '../copy-guard';
import { buildVerifiedFactLedger } from '../fact-ledger';

const market = {
  quarterLabel: '2026-Q2',
  series: [
    { name: 'CBD', metric: 'rent' as const, categories: ['2025-Q4', '2026-Q1', '2026-Q2'], values: [250, 225, 180] },
    { name: 'CBD', metric: 'vacancy' as const, categories: ['2026-Q1', '2026-Q2'], values: [0.1, 0.12] },
    { name: '中关村', metric: 'rent' as const, categories: ['2026-Q1', '2026-Q2'], values: [200, 180] },
  ],
  headlineMetrics: [],
  sourceNote: '正式季度数据',
};
const factLedger = buildVerifiedFactLedger({ market });

describe('quantified wording and market evidence', () => {
  it('distinguishes checks from assertions and verifies a known tenant against the same building', () => {
    const title = '国贸三期的租金与空置率';
    const source = '国贸三期净有效租金 265 元/㎡/月。国贸三期空置率 8%。';
    const ledger = { ...buildVerifiedFactLedger({ sourceText: source }), propertyNames: ['国贸三期', '北京银泰中心'], office: true };
    const check = '国贸三期：看房先核对同层面积与交付';
    expect(refineTitleCopy(check, title, 85, source, ledger)).toBe(check);
    for (const unsupported of ['国贸三期：腾讯入驻', '国贸三期：业主破产', '国贸三期：已租罄']) {
      expect(refineTitleCopy(unsupported, title, 85, source, ledger)).toBeUndefined();
    }
    const verified = source + '\n北京银泰中心：腾讯入驻。';
    expect(refineTitleCopy('国贸三期：腾讯入驻', title, 85, verified, ledger)).toBeUndefined();
    expect(refineTitleCopy('北京银泰中心｜腾讯入驻', title, 85, verified, ledger)).toBe('北京银泰中心｜腾讯入驻');
  });

  it('rejects changing a completion rate into customer satisfaction, including an unseen measure name', () => {
    const source = '完成率：92%\n交付日期：2026年6月30日';
    const factLedger = buildVerifiedFactLedger({ sourceText: source });
    expect(groundedDocumentCopy('按 92% 的完成率安排交接', source, 'zh', { factLedger })).toBe(true);
    expect(advisoryCopy('完成率为 92%', 90, { factLedger })).toBe('完成率为 92%');
    for (const changed of ['客户满意率为 92%', '复购意向为 92%', '分部完成率为 92%', '完成率与客户满意率同为 92%']) {
      expect(groundedDocumentCopy(changed, source, 'zh', { factLedger }), changed).toBe(false);
      expect(advisoryCopy(changed, 90, { factLedger }), changed).toBeUndefined();
    }
  });

  it('keeps a rate, its reporting period and its subject together when the original has several rows', () => {
    const source = '2025-Q4 线上渠道完成率：92%\n2026-Q1 线上渠道完成率：97%\n2026-Q1 线下渠道完成率：92%';
    const factLedger = buildVerifiedFactLedger({ sourceText: source });
    expect(groundedDocumentCopy('2026-Q1 线下渠道完成率为 92%', source, 'zh', { factLedger })).toBe(true);
    expect(groundedDocumentCopy('2026-Q1 线上渠道完成率为 92%', source, 'zh', { factLedger })).toBe(false);
    expect(groundedDocumentCopy('2026-Q1 线上渠道完成率为 92% 或 97%', source, 'zh', { factLedger })).toBe(false);
    const inline = '线上渠道完成率 2025-Q4 92% 2026-Q1 97%';
    expect(groundedDocumentCopy('2026-Q1 线上渠道完成率为 92%', inline, 'zh',
      { factLedger: buildVerifiedFactLedger({ sourceText: inline }) })).toBe(false);
  });

  it('requires a stated threshold or pair comparison to support an inequality', () => {
    const source = '完成率：92%';
    const exact = buildVerifiedFactLedger({ sourceText: source });
    for (const claim of ['完成率高于 92%', '完成率低于 92%', '完成率 > 92%', '完成率至少 92%', 'Completion rate was below 92%']) {
      expect(advisoryCopy(claim, 90, { factLedger: exact }), claim).toBeUndefined();
    }
    expect(groundedDocumentCopy('完成率高于 92%', source, 'zh', { factLedger: exact })).toBe(false);
    const threshold = buildVerifiedFactLedger({ sourceText: '完成率超过 92%' });
    expect(advisoryCopy('完成率高于 92%', 90, { factLedger: threshold })).toBe('完成率高于 92%');
    expect(advisoryCopy('完成率低于 92%', 90, { factLedger: threshold })).toBeUndefined();
    expect(advisoryCopy('完成率为 92%', 90, { factLedger: threshold })).toBeUndefined();
    expect(verifiedAdvisoryCopy('CBD 净有效租金高于 180 元/㎡/月', 90, { factLedger })).toBeUndefined();
    expect(verifiedAdvisoryCopy('CBD 净有效租金环比下降 -20%', 90, { factLedger })).toBeUndefined();
    expect(verifiedAdvisoryCopy('CBD net effective rent fell to 20% QoQ', 90, { factLedger })).toBeUndefined();
    expect(verifiedAdvisoryCopy('CBD 净有效租金环比 -20%', 90, { factLedger })?.marketUses)
      .toEqual([{ name: 'CBD', metric: 'rent', periods: ['2026-Q1', '2026-Q2'] }]);
  });

  it('does not reinterpret net effective rent as signed rent, an asking rate, or a more specific tax basis', () => {
    expect(verifiedAdvisoryCopy('CBD 2026-Q2 净有效租金为 180 元/㎡/月', 90, { factLedger })).toEqual({
      text: 'CBD 2026-Q2 净有效租金为 180 元/㎡/月',
      marketUses: [{ name: 'CBD', metric: 'rent', periods: ['2026-Q2'] }],
    });
    for (const changed of ['CBD 2026-Q2 实际成交租金为 180 元/㎡/月', 'CBD 2026-Q2 挂牌租金为 180 元/㎡/月',
      'CBD 2026-Q2 净有效租金含税为 180 元/㎡/月', 'CBD 2026-Q2 净有效租金为 225 元/㎡/月',
      '中关村 2026-Q1 净有效租金为 225 元/㎡/月', 'CBD 在 2026-Q2 的净有效租金是 12%']) {
      expect(verifiedAdvisoryCopy(changed, 90, { factLedger }), changed).toBeUndefined();
    }
  });

  it('returns only the cited series and periods for each accepted market statement', () => {
    const text = 'CBD 净有效租金环比下降 20%，建议重新询价';
    expect(verifiedAdvisoryCopy(text, 90, { factLedger })).toEqual({
      text, marketUses: [{ name: 'CBD', metric: 'rent', periods: ['2026-Q1', '2026-Q2'] }],
    });
    expect(verifiedAdvisoryCopy('CBD 空置率为 12%，中关村净有效租金为 180 元/㎡/月', 90, { factLedger })?.marketUses)
      .toEqual([{ name: 'CBD', metric: 'vacancy', periods: ['2026-Q2'] }, { name: '中关村', metric: 'rent', periods: ['2026-Q2'] }]);
    expect(verifiedAdvisoryCopy('建议统一询价', 90, { factLedger })?.marketUses).toEqual([]);
  });

  it('keeps the same grounding and provenance when a formal rate is expressed in English', () => {
    const text = 'CBD net effective rent was RMB 180/m²/mo in Q2 2026';
    expect(verifiedAdvisoryCopy(text, 100, { language: 'en', factLedger })).toEqual({
      text, marketUses: [{ name: 'CBD', metric: 'rent', periods: ['2026-Q2'] }],
    });
    expect(advisoryCopy('CBD achieved rent was RMB 180/m²/mo in Q2 2026', 100, { language: 'en', factLedger })).toBeUndefined();
  });

  it('revalidates a current lease cost even when the obsolete amount is quoted verbatim in the brief', () => {
    const propertyEvidence = '全租期成本差额为 73 万元';
    const factLedger = {
      office: true, propertyNames: [],
      facts: [
        { id: 'brief-cost', source: 'brief' as const, label: '全租期成本差额', value: '73 万元' },
        { id: 'current-cost', source: 'comparison' as const, label: '全租期成本差额', value: '146 万元' },
      ],
    };
    expect(advisoryCopy(propertyEvidence, 90, { propertyEvidence, factLedger })).toBe(propertyEvidence);
    const boundary = { propertyEvidence, factLedger, requireCalculatedCost: true };
    expect(advisoryCopy(propertyEvidence, 90, boundary)).toBeUndefined();
    expect(advisoryCopy('全租期成本差额为 146 万元', 90, boundary)).toBe('全租期成本差额为 146 万元');
  });
});
