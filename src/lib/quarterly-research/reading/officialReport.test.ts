// @vitest-environment node
import { createClient } from '@supabase/supabase-js';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { DataProvenance, ResearchUnit } from '@/src/lib/research-studio/researchUnit';
import { buildOfficialReport } from './officialReport';
import { rankSubmarketLevels } from './comparison';
import { parseCell, parseEmbeddedEdition, readSource, type QuarterSource } from './readSource';

const reads = vi.hoisted(() => ({ paths: [] as string[], q3: '' }));
vi.mock('node:fs/promises', async importOriginal => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...real,
    async readFile(path: string, encoding: BufferEncoding) {
      reads.paths.push(path);
      if (reads.q3 && path.endsWith('/q3.json')) return reads.q3;
      if (path.endsWith('/demo.js')) throw new Error('正式报告不应读取示意包');
      return real.readFile(path, encoding);
    },
  };
});

afterEach(() => {
  reads.q3 = '';
  reads.paths.length = 0;
});

async function editQ3(change: (source: QuarterSource) => void) {
  const source = await readSource('2026Q3');
  change(source);
  reads.q3 = JSON.stringify(source);
}

describe('正式季报的来源边界', () => {
  it('Pitch 仅接受复核通过的非示意研究单元', () => {
    type PitchUnit<S extends DataProvenance['status'], R extends DataProvenance['review']> = {
      id: string; title: string; data: number;
      provenance: DataProvenance & { status: S; review: R };
      outputs: readonly ['reading', 'pitch'];
    };
    expectTypeOf<PitchUnit<'reported', 'accepted'>>().toExtend<ResearchUnit<number>>();
    expectTypeOf<PitchUnit<'illustrative', 'accepted'>>().not.toExtend<ResearchUnit<number>>();
    expectTypeOf<PitchUnit<'reported', 'pending'>>().not.toExtend<ResearchUnit<number>>();
    expectTypeOf<PitchUnit<'reported', 'not_comparable'>>().not.toExtend<ResearchUnit<number>>();
  });

  it('静态解析 Q2 JSON，忽略其他脚本，拒绝表达式和错误期次', async () => {
    expect(parseEmbeddedEdition('<script>throw Error()</script><script>window.RESEARCH_EDITIONS={"2026Q2":{"x":2}};</script>'))
      .toEqual({ x: 2 });
    expect(() => parseEmbeddedEdition('<script>window.RESEARCH_EDITIONS={"2026Q2":1+1};</script>')).toThrow();
    await expect(readSource('../2026Q3' as '2026Q3')).rejects.toThrow();
    expect(reads.paths).toEqual([]);
    await editQ3(({ report }) => { report.id = '2026Q2'; });
    await expect(buildOfficialReport('2026Q3')).rejects.toThrow('季报期次或指标不一致');
  });

  it('原始包中的历史、示意区域份额与未审核文案在投影阶段即被剔除', async () => {
    const source = await readSource('2026Q3');
    expect(Object.keys(source.report.forecast).sort()).toEqual(['a', 'ab', 'source', 'years']);
    expect(source.pack).not.toHaveProperty('forecast');
    expect(source.pack).not.toHaveProperty('history_rent');
    expect(source.report).not.toHaveProperty('copy');
    expect(reads.paths).toHaveLength(1);
    expect(reads.paths[0]).toMatch(/2026Q3\/季度内容包\/q3\.json$/);
  });

  it.each(['2026Q2', '2026Q3'] as const)('%s 不依赖示意包，也不透传历史、占比或其他预测', async edition => {
    const report = await buildOfficialReport(edition);
    expect(JSON.stringify(report)).not.toMatch(/history|illustrative|shares_?[ab]|citySeries|submarketSeries/i);
    expect(reads.paths.some(path => path.endsWith('/demo.js'))).toBe(false);
    expect(report.coreAreas).toHaveLength(8);
    expect(report.submarketLevels).toHaveLength(8);
    expect(report.stock.gradeAIncludesPremium).toBe(true);
    expect(report.stock.note).toContain('甲级已包含超甲级');
    expect(report.gradeB.provenance).toMatchObject({ status: 'reported', review: 'not_comparable' });
    expect(report.gradeB.outputs).toEqual(['reading', 'print']);
    expect(report.gradeB.provenance.scopeStatement).toContain('统计范围本季有所调整');
    expect(report.gradeB.data.columns.slice(-2)).toEqual(['空置率环比（百分点）', '空置率同比（百分点）']);
    expect(report.projects.canal).toMatchObject({
      observationPeriod: '2026Q2末', deliveredLeasableOfficeArea10kSqm: 53,
      averageTransactionPricePerSqmDay: 3.1, vacancy: 59,
      summary: '截至 2026 年第二季度末，已交付且可租赁办公面积 53 万㎡，平均成交价格 3.1 元/㎡/天，空置率 59%。',
    });
    expect(report.macro.items.at(-1)).toMatchObject({ indicator: '常住人口', observationPeriod: '2025年末' });
    expect(report.industry.provenance.scopeStatement).toContain('不含续租');
    expect(report.industry.provenance.periodKind).toBe('year_to_date');
  });

  it('Q2 从自己的原始资料取 Q1 全市对照，不取 2025Q4、示意 Q1 或 Q3', async () => {
    const report = await buildOfficialReport('2026Q2');
    expect(reads.paths.some(path => path.includes('2026Q3'))).toBe(false);
    expect(report.cityComparison).toMatchObject({
      current: {
        period: '2026Q2', rent: 208.2, vacancy: 17.5, stock10kSqm: 1316, absorption: 14.6,
        newProjects: 0, supply: null, supplyDisplay: '无新增项目',
      },
      previous: {
        period: '2026Q1', rent: 212.6, vacancy: 18.5, absorption: 5.7,
        supply: null, newProjects: null, supplyDisplay: '—',
      },
      absorptionYtd: 20.3,
    });
    expect(report.stock.gradeA).toBe(1315.5);
    expect(report.gradeB.data.rows[0]).toMatchObject({ area: '全市', reportedVacancyQoqPp: 0 });
    expect(report.industry).toMatchObject({ title: '2026 年上半年累计成交面积占比', data: { selectedTotal: 62 } });
    expect(report.macro.items[0].observationPeriod).toBe('2026Q1');
  });

  it.each([
    ['2026Q2', 44, 0, -11, 146],
    ['2026Q3', 25, 17, -3, 151],
  ] as const)('%s 分区净吸纳取当期原表，按区名保留零、负值和其他', async (edition, cbd, wangjing, yansha, total) => {
    const { regionalAbsorption } = await buildOfficialReport(edition);
    expect(regionalAbsorption).toMatchObject({ period: edition, unit: '千㎡' });
    expect(regionalAbsorption.rows.map(row => row.area)).not.toContain('全市');
    expect(regionalAbsorption.rows).toContainEqual({ area: 'CBD', value: cbd });
    expect(regionalAbsorption.rows).toContainEqual({ area: '望京-酒仙桥', value: wangjing });
    expect(regionalAbsorption.rows).toContainEqual({ area: '燕莎', value: yansha });
    expect(regionalAbsorption.rows.reduce((sum, row) => sum + (row.value ?? 0), 0)).toBe(total);
  });

  it('缺项或重名的分区净吸纳不按位置或上期数代填', async () => {
    await editQ3(({ report }) => {
      report.demand_comparison = { q2: [['丽泽', 0], ['CBD', 2], ['CBD', 3]] };
    });
    const { regionalAbsorption } = await buildOfficialReport('2026Q3');
    expect(regionalAbsorption.rows.filter(row => row.value !== null)).toEqual([{ area: '丽泽', value: 0 }]);
  });

  it('Q3 对照 Q2 原报告，保留本季与累计指标，八区只按正式水平排名', async () => {
    const report = await buildOfficialReport('2026Q3');
    expect(report.cityComparison).toMatchObject({
      current: { period: '2026Q3', rent: 199.66, vacancy: 19.8, absorption: 15.1, supply: 56.9 },
      previous: { period: '2026Q2', rent: 208.2, vacancy: 17.5, absorption: 14.6, supply: null, supplyDisplay: '无新增项目' },
      absorptionYtd: 35.4,
    });
    expect(report.submarketLevels.map(row => row.area)).toEqual([
      '望京-酒仙桥', '燕莎', 'CBD', '东城商务区', '亚奥', '丽泽', '中关村', '金融街',
    ]);
    expect(report.submarketLevels[0]).toMatchObject({ rank: 1, vacancy: 29.1, vacancyDisplay: '29.1%' });
    expect(report.submarketLevels.every(row => !('vacancyQoqPp' in row))).toBe(true);
    expect(report.macro.items[0].observationPeriod).toBe('2026Q1—Q3');
    expect(report.gradeB.data.rows[0]).toMatchObject({
      area: '全市', rent: 138.1, reportedRentQoqPct: -3.2, vacancy: 18.4, reportedVacancyQoqPp: -0.3,
    });
    expect(report.stock).toMatchObject({ total: 2262.2, gradeA: 1372.5, premium: 264.1, gradeB: 889.7 });
  });

  it('在乱序、同值、缺值和真实零值下仍遵循正式顺序，排除全市、其他及错期行', async () => {
    const { metrics, coreAreas } = await buildOfficialReport('2026Q3');
    const rows = metrics.slice().reverse().map(row => ({
      ...row, vacancy: row.area === '中关村' ? null : row.area === '金融街' ? 0 : 10,
    }));
    rows.push({ ...rows[0], area: '上季', period: '2026Q2', isCoreSubmarket: true });
    const ranked = rankSubmarketLevels(rows, '2026Q3', 'desc', coreAreas);
    expect(ranked.map(row => row.area)).toEqual([
      'CBD', '东城商务区', '燕莎', '望京-酒仙桥', '亚奥', '丽泽', '金融街', '中关村',
    ]);
    expect(ranked.at(-1)).toMatchObject({ vacancyDisplay: '—', vacancy: null, rank: null });
    expect(ranked.at(-2)).toMatchObject({ vacancyDisplay: '0.0%', vacancy: 0, rank: 7 });
    const ascending = rankSubmarketLevels(rows, '2026Q3', 'asc', coreAreas);
    expect(ascending[0].area).toBe('金融街');
    expect(ascending.at(-1)?.area).toBe('中关村');
  });

  it('缺全市、供应、默认区或行业时留空，不取第一行、写死数值或补零', async () => {
    await editQ3(({ pack, report }) => {
      pack.metrics = pack.metrics.filter(row => row.area !== '全市');
      pack.default_regions = ['不存在'];
      report.city.supply = null;
      report.city.absorption = null;
      pack.industry.items = pack.industry.items.filter(row => row.name !== '金融');
      report.canal.stock = null;
    });
    const report = await buildOfficialReport('2026Q3');
    expect(report.defaultRegions).toEqual([]);
    expect(report.cityComparison.current).toMatchObject({
      rent: null, vacancy: null, stock10kSqm: null, supply: null, absorption: null, supplyDisplay: '—',
    });
    expect(report.industry.data.selectedTotal).toBeNull();
    expect(report.projects.canal.summary).not.toContain('53 万㎡');
    expect([null, undefined, '', '—', 'N/A', '1,2', 'Infinity', '1e3', NaN].map(parseCell)).toEqual(Array(9).fill(null));
    expect(parseCell('0.0%')).toBe(0);
  });

  it('按名称取三个成交行业并按实际期间命名，非正式的水平不会被读成披露值', async () => {
    await editQ3(({ pack }) => {
      pack.industry.items.reverse();
      pack.metrics.find(row => row.area === '金融街')!.value_status.vacancy = 'illustrative';
    });
    const report = await buildOfficialReport('2026Q3');
    expect(report.industry.title).toBe('2026 年前三季度累计成交面积占比');
    expect(report.industry.data.selected).toEqual([
      { name: '互联网科技', value: 31 }, { name: '金融', value: 20 }, { name: '专业服务', value: 15 },
    ]);
    expect(report.industry.data.selectedTotal).toBe(66);
    expect(report.submarketLevels.at(-1)).toMatchObject({ area: '金融街', vacancy: null, vacancyDisplay: '—' });
  });

  it('复用真实匹配器，同编号项目不合并，跨区同名与部分名称不匹配', async () => {
    const client = createClient('https://synthetic.invalid', 'synthetic', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async input => {
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
        return Response.json(url.pathname.endsWith('/buildings') ? [
          { id: 'exact', name: '聚杰金融大厦', submarket: '丽泽', project_type: 'stock' },
          { id: 'wrong', name: '铭丰大厦', submarket: 'CBD' },
          { id: 'part', name: '铭丰大厦北座', submarket: '丽泽' },
        ].slice(Number(url.searchParams.get('offset') ?? 0)) : []);
      } },
    });
    const { projects } = await buildOfficialReport('2026Q3', client);
    expect(projects.assetLinkStatus).toBe('linked');
    const rows = projects.lize.items.filter(row => row.code === '2');
    expect(new Set(rows.map(row => row.id)).size).toBe(2);
    expect(rows.find(row => row.name === '聚杰金融大厦')?.linkedBuilding).toMatchObject({
      buildingId: 'exact', matchReason: 'exact',
    });
    expect(rows.find(row => row.name === '铭丰大厦')?.linkedBuilding).toBeNull();
  });
});
