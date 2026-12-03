/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import { MAP_SUBMARKETS, MAP_SUBMARKETS_SECONDARY } from './mapDomain';
import { readSubmarketIntelligence, submarketGuideV2Schema, submarketIntelligenceV1Schema, type SubmarketIntelligenceV1 } from './submarketIntelligence';
import { readSubmarketProfileRow } from './submarketProfile';
import { publicBriefReviewErrors, visibleSubmarketProfile } from './submarketPublication';
import { computeSubmarketTrends } from './submarketMarketTrend';
import { submarketResearchSignal } from './submarketResearchSignal';

const edition = Object.values(import.meta.glob('../../../../data/submarket-research/2026-11-27/*.json',
  { eager: true, import: 'default' })).map(entry => submarketIntelligenceV1Schema.parse(entry));
const guides = Object.values(import.meta.glob('../../../../data/submarket-research/2026-12-03/*.json',
  { eager: true, import: 'default' })).map(entry => submarketGuideV2Schema.parse(entry));
const namedMarkets = [...MAP_SUBMARKETS, ...MAP_SUBMARKETS_SECONDARY].filter(market => market !== '其他').sort();
const cbd = edition.find(item => item.market === 'CBD')!;
const lize = edition.find(item => item.market === '丽泽')!;

describe('structured submarket research edition', () => {
  it('covers every named map market with a valid public profile and preserves scope', () => {
    expect(edition.map(item => item.market).sort()).toEqual(namedMarkets);
    for (const research of edition) {
      const profile = readSubmarketProfileRow({ headline: '内部核验材料', research }, research.market);
      expect(visibleSubmarketProfile(profile, true)).toMatchObject({ overview: '', headline: research.positioning, research });
      expect(visibleSubmarketProfile(profile, false).research).toBeUndefined();
    }
    expect(readSubmarketIntelligence(cbd, '丽泽')).toBeNull();
  });

  it('rejects dangling citations, unsupported figures, future verification and invalid links', () => {
    const invalid = (patch: Partial<SubmarketIntelligenceV1>) => submarketIntelligenceV1Schema.safeParse({ ...cbd, ...patch }).success;
    const [head, ...rest] = cbd.facts;
    expect(invalid({ facts: [{ ...head, sourceIds: ['wrong'] }, ...rest] })).toBe(false);
    expect(invalid({ facts: [{ ...head, measure: { value: '987654', unit: '家' } }, ...rest] })).toBe(false);
    expect(invalid({ facts: [{ ...head, status: 'planned' }, ...rest] })).toBe(false);
    const [first, ...sources] = cbd.sources;
    expect(invalid({ sources: [{ ...first, verifiedOn: '2027-01-01' }, ...sources] })).toBe(false);
    expect(invalid({ sources: [{ ...first, url: 'anything' }, ...sources] })).toBe(false);
    expect(invalid({ sources: [{ ...first, url: 'https://app.example.com/private?token=private' }, ...sources] })).toBe(false);
    const profile = readSubmarketProfileRow({ research: { ...cbd, positioning: '客户草稿' } }, 'CBD');
    expect(publicBriefReviewErrors(profile)).toHaveLength(1);
    expect(visibleSubmarketProfile(profile, true).research).toBeUndefined();
    expect(submarketIntelligenceV1Schema.safeParse(lize).success).toBe(true);
  });

  it('publishes complete V2 guides for every named market without exposing citation fields', () => {
    expect(guides.map(guide => guide.market).sort()).toEqual(namedMarkets);
    for (const guide of guides) {
      const { market, sources, ...publicGuide } = guide;
      const baseline = edition.find(item => item.market === market)!;
      const profile = readSubmarketProfileRow({ research: guide }, market);
      expect(publicBriefReviewErrors(profile), market).toEqual([]);
      expect(profile.research?.sources, market).toEqual(sources);
      const visible = visibleSubmarketProfile(profile, true).research;
      expect(visible, market).not.toHaveProperty('sources');
      expect(visible, market).toEqual({
        market,
        ...publicGuide,
        projects: guide.projects.map(({ buildingId, role, reason }) => ({ buildingId, role, reason })),
      });
      expect(guide.projects.map(project => project.buildingId), market).toEqual(baseline.projects.map(project => project.buildingId));
    }
  });

  it('keeps scoped official figures and rejects evidence copy', () => {
    const guide = guides.find(item => item.market === 'CBD')!;
    const profile = readSubmarketProfileRow({ research: guide }, 'CBD');
    expect(publicBriefReviewErrors(profile)).toEqual([]);
    expect(guide.guide.industry.summary).toContain('据 2026 年 6 月官方统计，北京 CBD 功能区汇集全市约半数跨国公司地区总部');
    expect(publicBriefReviewErrors({ ...profile, research: { ...guide, summary: '北京CBD功能区汇集跨国公司地区总部。' } })).toEqual([]);

    for (const summary of ['研究报告指出需求回升。', '监测数据显示需求回升。', '据某机构报告，需求回升。']) {
      expect(publicBriefReviewErrors({ ...profile, research: { ...guide, summary } })).toHaveLength(1);
    }
    expect(publicBriefReviewErrors({ ...profile, research: { ...guide, summary: '汇丰银行和正大集团在此办公。' } })).toHaveLength(0);
    const attributed = { ...profile, research: { ...guide, summary: '公开市场研究显示租金上涨。' } };
    expect(publicBriefReviewErrors(attributed)).toHaveLength(1);
    expect(visibleSubmarketProfile(attributed, true).research).toBeUndefined();
  });
});

describe('quarterly research signal', () => {
  const buildings = [{ id: 'a', grade: 'P' }, { id: 'b', grade: 'A' }, { id: 'c', grade: 'B' }, { id: 'd', grade: 'B' }];
  const rows = [1, 2].flatMap(quarter => buildings.map(({ id }, index) => ({
    building_id: id, record_year: 2026, record_quarter: quarter, total_area: 250, is_locked: true,
    net_effective_rent: (200 - index * 30) * (quarter === 2 ? 0.9 : 1),
    // Formal quarter observations require recorded physical vacancy area.
    vacant_area: 25 + quarter * 2.5,
    vacancy_rate: 0.1 + quarter * 0.01,
  })));
  it('recomputes weighted gaps and same-cohort changes after the next quarter is formally released', () => {
    const pending = { ...rows[0], record_quarter: 3, net_effective_rent: 999, is_locked: false };
    const trend = computeSubmarketTrends(buildings, [...rows, pending]);
    expect(submarketResearchSignal('grade-rent', trend, 'ready')?.text).toContain('2026Q2 甲级减乙级 +54');
    expect(submarketResearchSignal('matched-rent', trend, 'ready')?.text).toContain('2026Q2 -10%');
    expect(trend.all.at(-1)).toMatchObject({ vacancyPct: 12, vacancySamples: 4, vacancyArea: 1000 });
    expect(submarketResearchSignal('matched-vacancy', trend, 'ready')?.text).toContain('2026Q2 +1 个百分点');
    const release = computeSubmarketTrends(buildings, [...rows, ...rows.slice(4).map(row => ({ ...row, record_quarter: 3 }))]);
    expect(submarketResearchSignal('matched-rent', release, 'ready')?.text).toContain('2026Q3 0%');
    expect(submarketResearchSignal('matched-rent', release, 'error')).toBeNull();
  });

  it('excludes rate-only observations from formal same-cohort vacancy signals', () => {
    const rateOnly = computeSubmarketTrends(buildings, rows.map(row => ({ ...row, vacant_area: null })));
    expect(rateOnly.all.at(-1)).toMatchObject({ vacancyPct: null, vacancySamples: 0, vacancyArea: 0 });
    expect(submarketResearchSignal('matched-vacancy', rateOnly, 'ready')?.text).toContain('缺少连续两季的可比项目');
    // The rent cohort is still valid; missing vacancy never excludes a valid rent observation.
    expect(submarketResearchSignal('matched-rent', rateOnly, 'ready')?.text).toContain('2026Q2 -10%');
  });

  it('avoids using an earlier period, a single building or a filtered office proxy', () => {
    const sparse = computeSubmarketTrends(buildings, [...rows, { ...rows[0], record_quarter: 3 }]);
    expect(submarketResearchSignal('grade-rent', sparse, 'ready')?.text).toContain('缺少足够');
    expect(submarketResearchSignal('matched-rent', sparse, 'ready')?.text).toContain('缺少连续两季');
    expect(submarketResearchSignal('stock', sparse, 'ready')).toBeNull();
  });
});
