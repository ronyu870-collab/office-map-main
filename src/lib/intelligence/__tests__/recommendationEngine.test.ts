import { describe, expect, it } from 'vitest';

import type { RequirementParseResult } from '../requirementSchema';
import {
  addRecommendationAdvisory,
  buildRecommendationPlan,
  type RecommendationBuildingSource,
} from '../recommendationEngine';
import type { RecommendationAdvisoryContext } from '../recommendationAdvisory';

const result: RequirementParseResult = {
  parsed: {
    city: '北京',
    locations: [
      { raw: '望京', kind: 'submarket', normalizedDistrict: '朝阳区', normalizedSubmarket: '望京-酒仙桥' },
      { raw: '酒仙桥', kind: 'submarket', normalizedDistrict: '朝阳区', normalizedSubmarket: '望京-酒仙桥' },
    ],
    area: { minSqm: 800, maxSqm: 1200 },
    rent: { minDailyRmbSqm: null, maxDailyRmbSqm: 7, basis: 'unspecified' },
    moveInMonth: '2026-11',
    grades: ['A'],
    metro: { preferred: true, maxDistanceMeters: null },
    greenCertifications: [],
    otherPreferences: [],
    unresolved: [],
  },
  capabilities: [
    { key: 'location', label: '区域', value: '望京-酒仙桥', status: 'supported', explanation: '', dataBasis: 'buildings.submarket' },
    { key: 'area', label: '面积', value: '800–1200㎡', status: 'unsupported', explanation: '', dataBasis: null },
    { key: 'rent', label: '预算', value: '≤7元/㎡/天', status: 'partial', explanation: '', dataBasis: 'building_metrics.net_effective_rent' },
    { key: 'moveIn', label: '入住时间', value: '2026-11', status: 'unsupported', explanation: '', dataBasis: null },
    { key: 'grade', label: '项目等级', value: 'A', status: 'supported', explanation: '', dataBasis: 'buildings.grade' },
    { key: 'metro', label: '交通', value: '地铁优先', status: 'partial', explanation: '', dataBasis: 'building_brochure_data.metro_access' },
  ],
  meta: { model: 'deepseek-v4-flash', durationMs: 800, inputTokens: 100, outputTokens: 100 },
};

function building(id: string, grade: string, rentMonthly: number, metroAccess: string | null): RecommendationBuildingSource {
  return {
    id,
    name: `项目${id}`,
    grade,
    district: '朝阳区',
    submarket: '望京-酒仙桥',
    metricPeriod: '2026 Q2',
    metrics: {
      netEffectiveRentMonthly: rentMonthly,
      askingRentMonthly: rentMonthly + 20,
      vacancyRate: 0.12,
      managementFee: 30,
    },
    brochure: {
      address: '测试路1号',
      developer: null,
      metroAccess,
      standardFloorArea: 2000,
      propertyManagement: null,
      leedCertification: null,
      wellCertification: null,
      greenBuildingStandard: null,
      completionDate: null,
    },
  };
}

describe('recommendationEngine', () => {
  it('treats “优先甲级” as ranking preference instead of a hard filter', () => {
    const plan = buildRecommendationPlan(
      result,
      '望京或酒仙桥，800-1200平方米，预算7元以内，11月入住，优先甲级项目、地铁便利',
      [building('a', 'A', 190, '地铁步行5分钟'), building('b', 'B', 180, '地铁步行4分钟')],
    );

    expect(plan.gradeIsHard).toBe(false);
    expect(plan.candidateCount).toBe(2);
    expect(plan.recommendations[0]?.id).toBe('a');
    expect(plan.preferenceCriteria.join(' ')).toContain('优先，不硬过滤');
  });

  it('uses net effective rent as an explicit recommendation-stage assumption when rent basis is omitted', () => {
    const plan = buildRecommendationPlan(
      result,
      '望京，预算7元以内',
      [building('inside', 'A', 200, null), building('outside', 'A', 230, null)],
    );

    expect(plan.effectiveResult.parsed.rent.basis).toBe('net_effective');
    expect(plan.assumptions.join(' ')).toContain('暂按净有效租金理解');
    expect(plan.recommendations.map(item => item.id)).toEqual(['inside']);
  });

  it('respects an explicit grade hard constraint without double-counting it in ranking score', () => {
    const plan = buildRecommendationPlan(
      result,
      '望京，只考虑甲级项目，预算7元以内',
      [building('a', 'A', 200, null), building('b', 'B', 180, null)],
    );

    expect(plan.gradeIsHard).toBe(true);
    expect(plan.recommendations.map(item => item.id)).toEqual(['a']);
    expect(plan.recommendations[0]?.scoreBreakdown.map(item => item.key)).not.toContain('grade');
    expect(plan.recommendations[0]?.scoreBreakdown.map(item => item.key)).not.toContain('location');
  });

  it('keeps unavailable unit area and move-in timing as verification items rather than scoring facts', () => {
    const plan = buildRecommendationPlan(result, '望京，800-1200平方米，11月入住', [building('a', 'A', 190, null)]);
    const verification = plan.verificationRequired.join(' ');

    expect(verification).toContain('实时可租单元面积');
    expect(verification).toContain('实时销控');
    expect(plan.recommendations[0]?.cautions.join(' ')).toContain('不代表当前有对应可租单元');
  });

  it('returns an evidence-based relaxation hint instead of padding an empty shortlist', () => {
    const constrainedResult: RequirementParseResult = {
      ...result,
      parsed: {
        ...result.parsed,
        rent: {
          ...result.parsed.rent,
          maxDailyRmbSqm: 5,
        },
      },
    };
    const plan = buildRecommendationPlan(
      constrainedResult,
      '望京，预算5元以内',
      [building('a', 'A', 190, '地铁步行5分钟'), building('b', 'A', 210, '地铁步行8分钟')],
    );

    expect(plan.candidateCount).toBe(0);
    expect(plan.relaxationHints.join(' ')).toContain('最低约');
    expect(plan.relaxationHints.join(' ')).toContain('当前预算上限会过滤全部项目');
  });

  it('compares same-quarter authorized market samples and turns price, vacancy and supply into negotiation actions', () => {
    const target = building('target', 'A', 190, '地铁站步行约 420 米');
    target.metrics = { ...target.metrics, totalArea: 1000, vacancyRate: 0.2 };
    const peer = building('peer', 'A', 210, '地铁步行780米');
    peer.metrics = { ...peer.metrics, totalArea: 3000, vacancyRate: 0.2 };
    const outside = { ...building('outside', 'A', 400, null), submarket: 'CBD',
      metrics: { netEffectiveRentMonthly: 400, totalArea: 4000, vacancyRate: 0 } };
    const stale = { ...peer, id: 'old', metricPeriod: '2025 Q4', metrics: { netEffectiveRentMonthly: 900, totalArea: 100_000 } };
    const universe = [target, peer, outside, stale];
    const request = { ...result, parsed: { ...result.parsed, metro: { preferred: true, maxDistanceMeters: 500 },
      otherPreferences: ['客户接待形象', '晚间值班'] } };
    const base = buildRecommendationPlan(request, '望京，尽量靠近地铁', universe);
    const context: RecommendationAdvisoryContext = {
      profiles: new Map(),
      vacantUnits: new Map([['target', [{ area: 1500, asOf: '2026-06-09' }, { area: 1000, asOf: '2026-06-09' }]]]),
      futureSupply: new Map([['望京-酒仙桥', 2]]),
    };
    const [first, ...rest] = addRecommendationAdvisory(base, base.recommendations, universe, context).recommendations;
    expect(first.id).toBe('target');
    expect(first.advisorySummary).toEqual(expect.arrayContaining([
      expect.stringMatching(/低于片区样本 15 元\/㎡\/月.*205 元\/㎡\/月（2 栋）/),
      expect.stringContaining('较面积下限多 200㎡'),
      expect.stringContaining('步行 420 米'),
    ]));
    expect(first.negotiationLevers?.join(' ')).toMatch(/报价参考 210 元.*空置率 20%.*整体 10%.*2 个未入市.*封顶/);
    expect(first.siteVisitChecklist?.join(' ')).toMatch(/连续面积.*有效报价.*荷载.*来访路线/);
    expect(rest.find(item => item.id === 'peer')?.tradeoffNotes?.join(' ')).toContain('移出短名单');
  });

  it('does not turn quarterly vacancy or standard floors into available space and keeps unknown terms pending', () => {
    const candidate = building('a', 'A', 190, null);
    candidate.metrics.totalArea = 27_000;
    const universe = [candidate];
    const base = buildRecommendationPlan(result, '望京写字楼', universe);
    const [item] = addRecommendationAdvisory(base, base.recommendations, universe).recommendations;
    expect(item.tradeoffNotes?.join(' ')).toMatch(/对标样本不足.*标准层 2,000㎡.*连续可租面积和余量待核.*步行路线/);
    expect(item.negotiationLevers).toEqual(['请业主同时报租金、免租和装修补贴，按可比租期折算净有效成本后比价。']);
    expect(item.siteVisitChecklist?.join(' ')).toMatch(/即时可租单元.*书面有效报价.*空调加时/);
    expect(item.advisorySummary?.join(' ')).not.toMatch(/27,000|20%|2,000/);
  });
});
