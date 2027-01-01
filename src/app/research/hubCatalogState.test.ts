import { describe, expect, it } from 'vitest';
import { buildResearchPublications } from '@/src/lib/research-studio/publicationCatalog';
import type { AiReportListItem, QuarterlyEditionSummary, ResearchPublicationItem } from '@/src/lib/research-studio/aiReportTypes';
import {
  PAGE_SIZE, QUERY_LIMIT, buildCatalogEntries, catalogPage, deriveCatalogCounts, hubHref,
  parseHubState, resolvePublicationEdition, resolvePublicationVersion, searchPublicationEditions,
  searchSubmarkets, visiblePublications,
} from './hubCatalogState';

const quarterRows: QuarterlyEditionSummary[] = [
  {
    edition: '2026Q2', periodLabel: '2026 年第二季度', title: '二季度去化观察', headline: '去化加快',
    summary: '中关村与 CBD 是主要需求来源。', metrics: [{ label: '甲级空置率', value: '17.5%' }],
    coverImageUrl: '/covers/spring.webp', keywords: ['蓝筹租户'],
  },
  {
    edition: '2026Q3', periodLabel: '2026 年第三季度', title: '三季度办公楼观察', headline: '集中供应',
    summary: '新增供应约 56.9 万平方米。', metrics: [{ label: '甲级空置率', value: '19.8%' }],
    coverImageUrl: '/covers/summer.webp',
  },
  {
    edition: '2027Q1', periodLabel: '2027 Q1', publicationSource: 'dynamic', title: '北部产业园观察',
    headline: '北部产业园观察', summary: '在管项目租金回落。', metrics: [{ label: '空置率', value: '12.6%' }],
    coverImageUrl: '/covers/north.webp', keywords: ['北清路'],
  },
];

function report(id: string, mine = false): AiReportListItem {
  return {
    id, sourceKind: mine ? 'v2_conversation' : 'live_benchmark', composition: 'submarket_comparison',
    compositionLabel: '片区对比', title: '对比研究 ' + id, tag: '子市场', question: '租金与空置情况',
    updatedAt: '2026-12-26T10:00:00Z',
  };
}

const payload = {
  latestOfficialQuarter: '2026Q3',
  aiReports: [report('benchmark'), report('mine', true), { ...report('future'), composition: 'supply_outlook' as const }],
};
const publications = buildResearchPublications({ canAccessQuarterly: true, quarterlyEditions: quarterRows });
const [quarterly, insights] = publications;
const quarterlyId = 'beijing-office-quarterly';
const base = parseHubState(new URLSearchParams());
const search = (q: string, edition = '') => buildCatalogEntries(payload, publications, {
  q, series: quarterlyId, edition,
});

describe('系列、期次、阅读版本', () => {
  it('按期次排序、去重，默认当前网页，动态期不使用任何历史对照', () => {
    const [item] = buildResearchPublications({
      canAccessQuarterly: true,
      quarterlyEditions: [
        ...quarterRows, quarterRows[0], { ...quarterRows[2], edition: '2027FY' },
        { ...quarterRows[2], edition: '2026Q2' }, { ...quarterRows[0], edition: '2028Q2' },
      ],
    });
    expect(item.editions?.map(ed => ed.id)).toEqual(['2027Q1', '2026Q3', '2026Q2']);
    expect(item.archiveLinks).toHaveLength(2);
    expect(resolvePublicationEdition(item, '2028Q2')).toMatchObject({
      id: '2027Q1', versions: [{ id: 'current' }], compareOptions: [], defaultVersionId: 'current',
    });
    expect(item.href).toBe('/quarterly-research/v2?edition=2027Q1');
    expect(resolvePublicationEdition(item)?.compareHref).toBeUndefined();
    expect(search('北部产业园')[0].readingLinks).toEqual([]);
  });

  it('只解析目录返回的开放版本，未开放项、错别名和不存在的版本不会越过默认入口', () => {
    const q2 = resolvePublicationEdition(quarterly, '2026Q2')!;
    const edition = {
      ...q2, versions: [...q2.versions!, { id: 'reading' as const, label: '新版阅读稿', href: '/review', reviewOnly: true }],
    };
    expect(resolvePublicationVersion(edition, 'classic')?.id).toBe('classic');
    for (const name of [undefined, 'reading', 'unknown', 'v3']) {
      expect(resolvePublicationVersion(edition, name)).toMatchObject({ id: 'current', href: q2.href });
    }
    expect(resolvePublicationVersion({ ...edition, versions: [] })).toBeUndefined();
    expect(resolvePublicationVersion({ ...edition, versions: undefined })?.href).toBe(q2.href);
    const released = { ...edition, versions: edition.versions.map(v => ({ ...v, reviewOnly: false })), defaultVersionId: 'reading' as const };
    expect(resolvePublicationVersion(released)?.id).toBe('reading');
  });

  it('焦点和目录复用整条已选期次，不混入最新期封面、摘要、指标或链接', () => {
    const entries = search('', '2026Q2');
    const lead = catalogPage(entries, base);
    expect(lead.spotlight).toMatchObject({
      title: '二季度去化观察', periodLabel: '2026 年第二季度', metrics: quarterRows[0].metrics,
      summary: '去化加快。中关村与 CBD 是主要需求来源。', coverImage: '/covers/spring.webp',
      href: '/quarterly-research/v2?edition=2026Q2',
    });
    expect(lead.spotlight?.readingLinks.map(link => link.href)).toEqual([
      '/quarterly-research/compare?edition=2026Q2', '/quarterly-research/compare?reader=classic&edition=2026Q2',
    ]);
    expect(lead.visible.some(item => item.isSpotlight)).toBe(false);
    const direct = catalogPage(entries, { ...base, tab: 'publications' });
    expect(direct.spotlight).toBeUndefined();
    expect(direct.visible[0]).toBe(lead.spotlight);
    expect(search('', '2026Q3')[0].coverImage).toBe('/covers/summer.webp');
    expect(search('', '2027Q1')[0].metrics).toEqual(quarterRows[2].metrics);
  });

  it('保留只有系列和链接的旧刊物，期次字段为空时仍可检索和打开', () => {
    const old: ResearchPublicationItem = {
      id: 'special', category: 'special', categoryLabel: '行业报告', title: '绿色建筑', summary: '年度研究',
      href: '/research/submarkets', periodLabel: '2026', keywords: ['低碳'],
    };
    const [entry] = buildCatalogEntries(payload, [old], { ...base, q: '低碳' });
    expect(entry).toMatchObject({ title: old.title, href: old.href, metrics: [] });
  });
});

describe('跨期检索与计数', () => {
  it.each(['Q2', 'q2', '2026Q2', '2026 Q2', '２０２６　Ｑ２', '2026 Q2 ·', '2026Q2-', '2026二季度', '2026年2季度', '２０２６年第２季度', '第2季度', '第二季度', '2026 年第二季度', '去化加快', '主要需求来源', '蓝筹租户', '17.5%'])(
    '用「%s」查到第二季度，不需要先切期', q => {
      expect(searchPublicationEditions(quarterly, q).map(ed => ed.id)).toEqual(['2026Q2']);
      expect(search(q, '2027Q1')[0].edition?.id).toBe('2026Q2');
    },
  );

  it.each(['2026年二季度空置率', '空置率2026Q2', '2026 Q2 空置率', '空置率 2026二季度', '２０２６年２季度　17.5%', 'Q2 季报', '2026年Q2 蓝筹租户'])(
    '期次与指标或关键词必须落在同一份季报「%s」', q => {
      const entries = search(q, '2026Q3');
      expect(entries).toHaveLength(1);
      expect(entries[0].matchingEditions.map(item => item.id)).toEqual(['2026Q2']);
      expect(entries[0].href).toBe('/quarterly-research/v2?edition=2026Q2');
    },
  );

  it.each(['2026年2季度 集中供应', '2027年一季度 17.5%', '2026Q5 季报', '2026Q20', '2025Q2 空置率'])(
    '期次、年份或关键词不对应时不拼接别期内容「%s」', q => {
      expect(searchPublicationEditions(quarterly, q)).toEqual([]);
    },
  );

  it('同系列命中多期只显示一次，保留已命中期次，否则取最新命中，不改写原选择', () => {
    const entries = search('季报', '2026Q2');
    expect(entries).toHaveLength(1);
    expect(entries[0].matchingEditions.map(ed => ed.id)).toEqual(['2027Q1', '2026Q3', '2026Q2']);
    expect(entries[0].edition?.id).toBe('2026Q2');
    expect(search('甲级空置率', '2027Q1')[0].edition?.id).toBe('2026Q3');
    expect(search('三季度办公楼观察')[0].matchingEditions.map(ed => ed.id)).toEqual(['2026Q3']);
    expect(search('北部产业园观察')[0].matchingEditions.map(ed => ed.id)).toEqual(['2027Q1']);
    expect(search('', '2027Q1')[0].edition?.id).toBe('2027Q1');
  });

  it('第 4 个指标按标签或数值命中后进入前三项，原始指标和默认顺序不变', () => {
    const metrics = [
      { label: '新增供应', value: '56.9 万㎡' }, { label: '净吸纳量', value: '15.1 万㎡' },
      { label: '甲级空置率', value: '19.8%' }, { label: '净有效租金', value: '199.66 元/㎡/月' },
    ];
    const catalog = buildResearchPublications({ canAccessQuarterly: true, quarterlyEditions: [{ ...quarterRows[1], metrics }] });
    const shown = (q: string) => buildCatalogEntries(payload, catalog, { ...base, q })[0].metrics;
    for (const q of ['净有效租金', '199.66', '2026年三季度 净有效租金']) {
      expect(shown(q)).toHaveLength(3);
      expect(shown(q)).toContainEqual(metrics[3]);
    }
    expect(shown('')).toEqual(metrics.slice(0, 3));
    expect(catalog[0].editions?.[0].metrics.map(item => item.label)).toEqual(['新增供应', '净吸纳量', '甲级空置率', '净有效租金']);
  });

  it('专题检索词不替换受访者范围、原选项或北京看楼建议', () => {
    for (const q of ['办公整合', '空间优化', '企业办公需求', '看楼', '2026-11']) {
      const [result] = search(q);
      expect(result.publication?.id).toBe('occupier-insights');
      expect(result.summary).toBe('受访企业中，71.6% 处于优化或整合阶段。报告另列三类行业在北京看楼时的核查要点。');
      expect(result.metrics.map(item => item.label + ' ' + item.value)).toEqual([
        '优化阶段 45.7%', '整合阶段 25.9%', '北京看楼建议 3 类行业',
      ]);
    }
  });

  it('无权期次不进入结果、数量、切换选项或对照，切换角色后同样生效', () => {
    const viewer = visiblePublications(publications, true, false);
    const restricted = visiblePublications(publications, false, false);
    expect(viewer[0].editions?.map(ed => ed.id)).toEqual(['2027Q1']);
    expect(viewer[0].archiveLinks).toEqual([]);
    expect(restricted).toEqual([insights]);
    for (const list of [viewer, restricted]) {
      for (const q of ['Q2', 'Q3', '2026年二季度 空置率', '2026 Q3 季报', '蓝筹租户', '甲级空置率', '新增供应']) {
        const entries = buildCatalogEntries(payload, list, { ...base, q });
        expect(deriveCatalogCounts(entries)).toEqual({ all: 0, publications: 0, featured: 0, mine: 0 });
      }
    }
    expect(buildCatalogEntries(payload, viewer, base)[0].readingLinks).toEqual([]);
  });

  it('搜索所有子市场名称，未输入时只返回常用项；快捷入口不增加研报数', () => {
    const atlas = { quickSubmarkets: ['CBD'], submarkets: ['CBD', '望京-酒仙桥', '四季青'] };
    expect(searchSubmarkets(atlas, '')).toEqual(['CBD']);
    expect(searchSubmarkets(atlas, '望京酒仙桥')).toEqual(['望京-酒仙桥']);
    expect(searchSubmarkets(atlas, '四季青')).toEqual(['四季青']);
    expect(searchSubmarkets(atlas, 'cbd')).toEqual(['CBD']);
    expect(search('四季青')).toHaveLength(0);
    expect(search('金融街')[0].matchingEditions.map(ed => ed.id)).toEqual(['2026Q3', '2026Q2']);
    expect(search('北清路')[0].matchingEditions.map(ed => ed.id)).toEqual(['2027Q1']);
  });

  it('全部等于三类之和，按授权、搜索、系列去重后和分页前计数，焦点一次', () => {
    const unique = visiblePublications([quarterly, quarterly, insights], true, true);
    const entries = buildCatalogEntries(payload, unique, base);
    expect(deriveCatalogCounts(entries)).toEqual({ all: 5, publications: 2, featured: 2, mine: 1 });
    expect(deriveCatalogCounts(search('季报'))).toEqual({ all: 1, publications: 1, featured: 0, mine: 0 });
    expect(deriveCatalogCounts(search('片区对比'))).toEqual({ all: 3, publications: 0, featured: 2, mine: 1 });
    expect(catalogPage(entries, base).visible).toHaveLength(4);
  });

  it.each([[9, ''], [10, '再显示 1 项'], [17, '再显示 8 项'], [18, '再显示 9 项'], [23, '再显示 9 项']])(
    '%i 项时按下一批实际数量提示，展开后不改计数', (count, label) => {
      const entries = buildCatalogEntries({ aiReports: Array.from({ length: count }, (_, index) => report(String(index))) }, [], base);
      expect(catalogPage(entries, base).visible).toHaveLength(9);
      expect(catalogPage(entries, base).moreLabel).toBe(label);
      expect(catalogPage(entries, { ...base, expanded: 18 }).moreLabel).toBe(count === 23 ? '再显示 5 项' : '');
      expect(catalogPage(entries, { ...base, expanded: 27 }).moreLabel).toBe('');
      expect(deriveCatalogCounts(entries).all).toBe(count);
    },
  );
});

describe('正式数据期间和目录网址', () => {
  it('正式季度只随楼宇指标，未来供应不贴季度，个人研报保留日期', () => {
    const entries = search('', '2026Q2');
    expect(entries.find(e => e.id === 'benchmark')?.periodLabel).toBe('最新正式季度 · 2026 年第三季度');
    expect(entries.find(e => e.id === 'future')?.periodLabel).toBe('');
    expect(entries.find(e => e.id === 'mine')?.periodLabel).toBe('2026-12-26');
    expect(entries[0].periodLabel).toBe('2026 年第二季度');
    expect(search('2026Q3').map(entry => entry.group)).toEqual(['publications']);
  });

  it.each([null, '2026Q0', '2026Q5', '0000Q1', '2026FY', '2026Q1x', '2026  Q1'])(
    '无合法正式季度 %s 时省略，不能回填刊期或过期旧字段', value => {
      const entries = buildCatalogEntries({ ...payload, latestOfficialQuarter: value, latestDataPeriod: '2026 Q2' }, [], base);
      expect(entries[0].periodLabel).toBe('');
    },
  );

  it('网址往返保留筛选、画廊或列表、期次、对照、分页和已知锚点，去掉无关项', () => {
    const query = 'q=CBD&tab=publications&view=list&series=beijing-office-quarterly&edition=2026Q2&archive=1&expanded=18';
    const state = parseHubState(new URLSearchParams(query + '&next=/map&preview=1'), '#hub-catalog', publications);
    expect(hubHref(state)).toBe('/research?' + query + '#hub-catalog');
    const url = new URL(hubHref(state), 'https://example.invalid');
    expect(parseHubState(url.searchParams, url.hash, publications)).toEqual(state);
    expect(hubHref(parseHubState(new URLSearchParams(), '#hub-submarkets', publications))).toBe('/research#hub-submarkets');
    expect(parseHubState(new URLSearchParams('edition=2026-11'), '', publications).series).toBe('occupier-insights');
    expect(parseHubState(new URLSearchParams('edition=2027Q1&archive=1'), '', publications)).toMatchObject({
      series: quarterlyId, edition: '2027Q1', archive: false,
    });
  });

  it.each([
    'q=a&q=b&tab=mine&tab=all&view=card&edition=2026Q8&archive=on&expanded=-1',
    'series=missing&edition=2026Q2&tab=all&archive=1&expanded=10000000000',
    'series=../a&edition=Q2&next=https://example.invalid&expanded=9.2',
    'series=not-allowed&edition=2026Q2&archive=1&expanded=5',
    'series=occupier-insights&series=beijing-office-quarterly&edition=2026Q2&archive=1',
    'edition=2026Q6&archive=1',
    'edition=2026Q2&edition=2026Q3&archive=1',
  ])('非法或重复值安全回到默认目录 %s', query => {
    expect(hubHref(parseHubState(new URLSearchParams(query), '#hub-catalog-other', publications))).toBe('/research');
  });

  it('按搜索实际命中期校验对照，原选期与默认期都不能代替搜索结果', () => {
    const archived = (q: string, edition?: string) => parseHubState(
      new URLSearchParams({ q, archive: '1', ...(edition && { edition }) }), '', publications,
    ).archive;
    expect(archived('Q2')).toBe(true);
    expect(archived('Q2', '2027Q1')).toBe(true);
    expect(archived('2027 Q1', '2026Q2')).toBe(false);
    expect(archived('不存在的标题', '2026Q2')).toBe(false);
  });

  it('校验系列与期次的配对，权限变化后不保留旧期或对照开关', () => {
    const mismatched = new URLSearchParams('series=occupier-insights&edition=2026Q2&archive=1');
    expect(parseHubState(mismatched, '', publications)).toMatchObject({ series: 'occupier-insights', edition: '', archive: false });
    const invalid = new URLSearchParams('series=beijing-office-quarterly&edition=2026Q2&archive=1');
    expect(hubHref(parseHubState(invalid, '', [insights]))).toBe('/research');
    expect(parseHubState(invalid, '', visiblePublications(publications, true, false))).toMatchObject({ edition: '', archive: false });
    const state = parseHubState(new URLSearchParams({ q: '\n' + '中'.repeat(QUERY_LIMIT + 12) }), '#hub-spotlight');
    expect(state.q).toBe('中'.repeat(QUERY_LIMIT));
    expect(state.expanded).toBe(PAGE_SIZE);
    expect(state.anchor).toBe('hub-catalog');
  });
});
