// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { submarketSummary } from '../../model/submarketOverview';
import { createSubmarketBubble, submarketColor, SUBMARKET_NEUTRAL, SUBMARKET_PARK_COLOR, SUBMARKET_PROJECT_COLOR, SUBMARKET_VACANCY_COLORS } from '../mapSubmarketPresentation';
import { buildSubmarketBubbleEntries, summarizeBubbleMarkets } from '../mapSubmarketOverview';

const row = (name: string, grade = 'A', rent: number | null = 0, vacancy: number | null = 0) => ({ id: name, submarket: name, grade,
  metrics: [{ is_locked: true, is_draft: false, record_year: 2026, record_quarter: 2, total_area: 100, net_effective_rent: rent, vacancy_rate: vacancy }] });

const pair = (project: ReturnType<typeof row>) => [project, { ...project, id: project.id + '-2' }];

describe('submarket facts expressed in a shared circular bubble', () => {
  it.each(['通惠河传媒走廊', '望京-酒仙桥', '丰台科技园', '东城商务区'])('keeps %s complete and zero observations visible', name => {
    const summary = submarketSummary(pair(row(name)), name);
    const bubble = createSubmarketBubble({ name, summary });
    expect(bubble.querySelector('.map-submarket-bubble__name')?.textContent).toBe(name);
    expect(bubble.querySelector('.map-submarket-bubble__primary')?.textContent).toBe('¥0.0');
    expect(bubble.querySelector('.map-submarket-bubble__secondary')?.textContent).toBe('0.0%');
    expect(Boolean(bubble.querySelector('br'))).toBe(name === '通惠河传媒走廊');
    expect(bubble.title).toContain('空置率0.0%');
    expect(bubble.textContent).toContain('甲级 2 个');
    expect(bubble.tagName).toBe('BUTTON');
    expect(bubble.getAttribute('aria-label')).toContain('0.0元/平方米/月');
  });
  it('shows real park inventory without suggesting an empty office market', () => {
    const rows = [{ ...row('丰台科技园', 'BP', 100, .2), id: 'park1' }, { ...row('丰台科技园', 'BP', 200, .4), id: 'park2' }];
    const summary = summarizeBubbleMarkets(rows).get('丰台科技园');
    const bubble = createSubmarketBubble({ name: '丰台科技园', summary });
    expect(bubble.textContent).toContain('产业园 2 个');
    expect(bubble.textContent).toContain('¥150.0'); expect(bubble.textContent).toContain('30.0%');
    expect(bubble.textContent).not.toMatch(/甲乙级 0|产业园市场/);
    expect(bubble.style.getPropertyValue('--sm-accent')).toBe(SUBMARKET_PARK_COLOR);
    expect(bubble.style.getPropertyValue('--sm-foreground')).toBe('#ffffff');
    const sparse = createSubmarketBubble({ name: '丰台科技园', mode: 'rent', summary: summarizeBubbleMarkets(rows.slice(0, 1)).get('丰台科技园') });
    expect(sparse.textContent).toBe('丰台科技园产业园 1 个');
    expect(sparse.querySelector('.map-submarket-bubble__metrics')).toBeNull();
    expect(sparse.style.getPropertyValue('--sm-accent')).toBe(SUBMARKET_NEUTRAL);
    expect(sparse.title).toContain('100.0元/平方米/月（单项目观测）');
  });
  it('separates certified, negative and unknown LEED observations before using a denominator', () => {
    const rows = [null, '', 'N', '金级', 'LEED O+M v4 铂金级'].map((leed_certification, index) => ({ ...row('CBD'), id: String(index), leed_certification }));
    const summary = summarizeBubbleMarkets(rows).get('CBD');
    expect(summary?.leedFacts).toEqual({ certified: 2, negative: 1, unknown: 2, total: 5, percent: null });
    const bubble = createSubmarketBubble({ name: 'CBD', summary, mode: 'leed' });
    expect(bubble.textContent).toContain('已认证 2 个'); expect(bubble.textContent).not.toContain('%');
    const missing = createSubmarketBubble({ name: 'CBD', summary: summarizeBubbleMarkets(rows.slice(0, 2)).get('CBD'), mode: 'leed' });
    expect(missing.querySelector('.map-submarket-bubble__metrics')).toBeNull();
    expect(missing.textContent).not.toContain('未收录');
    expect(missing.title).toContain('未收录 2 个');
    expect(summarizeBubbleMarkets(rows.slice(2)).get('CBD')?.leedFacts?.percent).toBeCloseTo(200/3);
    expect(summarizeBubbleMarkets(rows.slice(2, 3)).get('CBD')?.leedFacts?.percent).toBe(0);
  });
  it('keeps a stable catalog anchor but never imports filtered-out market facts', () => {
    const a = { ...row('CBD', 'A', 100, .1), id: 'a', location_lng: 116.4, location_lat: 39.9 };
    const b = { ...row('CBD', 'A', 300, .3), id: 'b', location_lng: 116.5, location_lat: 39.95 };
    const first = buildSubmarketBubbleEntries([a], [a], [a,b])[0];
    const second = buildSubmarketBubbleEntries([b], [b], [a,b])[0];
    expect(first.center).toEqual(second.center); expect(first.summary?.rent).toBe(100); expect(second.summary?.rent).toBe(300);
  });
  it('distinguishes partial observations, unpublished fields and profile-only areas', () => {
    const missing = createSubmarketBubble({ name: 'CBD', summary: submarketSummary([row('CBD', 'A', null, null)], 'CBD') });
    expect(missing.querySelector('.map-submarket-bubble__metrics')).toBeNull();
    expect(missing.textContent).not.toMatch(/未收录|样本不足/);
    expect(missing.title).toContain('净有效租金未收录');
    expect(missing.querySelector('.map-submarket-bubble__count')?.textContent).toBe('甲级 1 个');
    expect(missing.style.getPropertyValue('--sm-accent')).toBe('#596b78');
    expect(missing.style.getPropertyValue('--sm-foreground')).toBe('#ffffff');
    const partial = createSubmarketBubble({ name: 'CBD', mode: 'vacancy', summary: submarketSummary(pair(row('CBD', 'A', null, .2)), 'CBD') });
    expect(partial.style.getPropertyValue('--sm-accent')).toBe(submarketColor('vacancy', null, 20, null));
    expect(partial.querySelector('.map-submarket-bubble__primary')?.textContent).toBe('20.0%');
    expect(partial.textContent).not.toContain('¥'); expect(partial.getAttribute('aria-label')).toContain('净有效租金未收录');
    const profile = createSubmarketBubble({ name: '玉渊潭' });
    expect(profile.textContent).toBe('玉渊潭区域资料'); expect(profile.textContent).not.toMatch(/150|¥|0 个/);
    expect(profile.classList.contains('map-submarket-bubble--name-only')).toBe(true);
    expect(profile.style.getPropertyValue('--sm-accent')).toBe(SUBMARKET_NEUTRAL);
    expect(profile.querySelector('.map-submarket-bubble__metrics')).toBeNull();
  });
  it('prioritizes the active measure and preserves full facts and selection separately from magnitude', () => {
    const summary = submarketSummary(pair(row('CBD', 'A', 205.3, .163)), 'CBD');
    const vacancy = createSubmarketBubble({ name: 'CBD', summary, mode: 'vacancy', selected: true });
    expect(vacancy.querySelector('.map-submarket-bubble__primary')?.textContent).toBe('16.3%');
    expect(vacancy.querySelector('.map-submarket-bubble__secondary')?.textContent).toBe('¥205.3');
    expect(createSubmarketBubble({ name: 'CBD', summary }).style.getPropertyValue('--sm-accent')).toBe(SUBMARKET_PROJECT_COLOR);
    expect(vacancy.getAttribute('aria-pressed')).toBe('true');
    const leed = createSubmarketBubble({ name: 'CBD', summary, mode: 'leed', leed: 60 });
    expect(leed.textContent).toContain('LEED 60%'); expect(leed.textContent).toContain('甲级 2 个');
    expect(leed.getAttribute('aria-label')).toContain('205.3元/平方米/月');
    expect(submarketColor('vacancy', 205.3, 16.3, 60)).toBe(SUBMARKET_VACANCY_COLORS[1]);
    expect(vacancy.style.getPropertyValue('--sm-accent')).toBe(submarketColor('vacancy', 205.3, 16.3, 60));
  });
});

it('keeps 16 distinct named area anchors across mode changes without using a reference estimate', () => {
  const names = ['CBD','上地','东城商务区','丽泽','中关村','丰台科技园','亚奥','亦庄','北清路','四季青','望京-酒仙桥','燕莎','玉渊潭','通州','通惠河传媒走廊','金融街'];
  const rows = names.map((name,index)=>({...row(name, ['上地','四季青'].includes(name) ? 'BP' : 'A', 120, .2), id:'region-'+index, location_lng:116.2+index*.025, location_lat:39.9+(index%4)*.05}));
  expect(buildSubmarketBubbleEntries([rows[0]], undefined, rows).map(entry => entry.name)).toEqual(['CBD']);
  const entries = buildSubmarketBubbleEntries([rows[0]],rows,rows,true);
  expect(entries.map(entry=>entry.name).sort()).toEqual([...names].sort());
  for (const entry of entries) for (const mode of ['default','rent','vacancy','leed'] as const) {
    const bubble = createSubmarketBubble({...entry,mode});
    expect(bubble.dataset.submarket).toBe(entry.name);
    expect(bubble.querySelector('.map-submarket-bubble__name')?.textContent).toBe(entry.name);
  }
});

it('keeps the mixed-market office measure separate from park inventory and discloses single samples', () => {
  const summary = summarizeBubbleMarkets([
    {...row('望京-酒仙桥','A',100,.1),id:'office'},
    {...row('望京-酒仙桥','BP',900,.8),id:'park'},
  ]).get('望京-酒仙桥');
  const bubble = createSubmarketBubble({name:'望京-酒仙桥',summary});
  expect(bubble.querySelector('.map-submarket-bubble__metrics')).toBeNull();
  expect(bubble.title).toContain('100.0元/平方米/月（单项目观测）');
  expect(bubble.title).not.toContain('900.0');
  expect(bubble.textContent).toContain('甲级 1');
  expect(bubble.textContent).toContain('园区 1');
  expect(bubble.dataset.sampleQuality).toBe('single');
  expect(bubble.getAttribute('aria-label')).toContain('单项目观测');
});

it.each([['A', 'A', '甲级'], ['B', 'B', '乙级'], ['A', 'B', '甲乙级']])('labels %s / %s as %s', (first, second, label) => {
  const summary = submarketSummary([row('CBD', first), { ...row('CBD', second), id: 'second' }], 'CBD');
  const bubble = createSubmarketBubble({ name: 'CBD', summary });
  expect(bubble.querySelector('.map-submarket-bubble__count')).toHaveTextContent(`${label} 2 个`);
});

it.each(['default', 'rent', 'vacancy', 'leed'] as const)('keeps an unrecorded %s bubble centered without a metrics row', mode => {
  const summary = summarizeBubbleMarkets(pair(row('CBD', 'B', null, null))).get('CBD');
  const bubble = createSubmarketBubble({ name: 'CBD', summary, mode });
  expect(bubble.textContent).toBe('CBD乙级 2 个');
  expect(bubble.querySelector('.map-submarket-bubble__metrics')).toBeNull();
  expect(bubble.style.getPropertyValue('--sm-accent')).toBe(SUBMARKET_NEUTRAL);
  expect(bubble.getAttribute('aria-label')).toContain('未收录');
});

it('preserves the project count and LEED results for an ungraded market', () => {
  const summary = summarizeBubbleMarkets([{ ...row('CBD', '未分级'), leed_certification: 'Gold' }]).get('CBD');
  const bubble = createSubmarketBubble({ name: 'CBD', summary, mode: 'leed' });
  expect(bubble.textContent).toContain('办公项目 1 个');
  expect(bubble.textContent).toContain('LEED 100%');
  expect(bubble).not.toHaveClass('map-submarket-bubble--name-only');
  expect(createSubmarketBubble({ name: 'CBD', mode: 'leed', summary: summary && { ...summary, otherCount: 0, projectCount: 3 } }).textContent)
    .toContain('办公项目 3 个');
});
