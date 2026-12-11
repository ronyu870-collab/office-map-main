// @vitest-environment node
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';

vi.mock('server-only', () => ({}));

const fixtureFiles = vi.hoisted(() => new Map<string, string>());

vi.mock('node:fs/promises', async importOriginal => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...real,
    async readFile(path: string, encoding: BufferEncoding) {
      return fixtureFiles.get(path) ?? real.readFile(path, encoding);
    },
  };
});

import {
  clearQuarterlyFlagshipCacheForTests,
  loadQuarterlyFlagshipPayload,
  matchFocusProjectsToBuildings,
} from './flagshipAdapter';

const actor = {
  actorId: 'admin-actor-1',
  effectiveUserId: 'admin-actor-1',
  sessionId: 'session-test-1',
};

beforeEach(() => {
  clearQuarterlyFlagshipCacheForTests();
  fixtureFiles.clear();
});

function addPackFile(edition: string, name: string, content: string) {
  fixtureFiles.set(join(process.cwd(), 'private', 'quarterly-research', 'source', edition, '季度内容包', name), content);
}

function cityMetric(period: string, rent: number, vacancy: number) {
  return { area: '全市', period, source: `${period}:P04`, rent, vacancy };
}

describe('quarterly flagship adapter & V2 evidence packaging', () => {
  it('loads real 2026Q3 data with exact 8 core Grade A submarkets and zero altered numbers', async () => {
    const payload = await loadQuarterlyFlagshipPayload('2026Q3', actor, null);

    expect(payload.edition).toBe('2026Q3');
    expect(payload.previousId).toBe('2026Q2');
    expect(payload.sectionTitles).toEqual({
      history: '新增供应集中释放，去化速度未能同步。',
      spatial: '东部四区空置率超过 20%，金融街与中关村相对较低。',
    });
    expect(payload.coreAreas).toEqual([
      'CBD',
      '东城商务区',
      '金融街',
      '燕莎',
      '中关村',
      '望京-酒仙桥',
      '亚奥',
      '丽泽',
    ]);
    expect(payload.metrics).toHaveLength(10);
    expect(payload.citySummary.rent).toBe(199.66);
    expect(payload.citySummary.vacancy).toBe(19.8);
    expect(payload.citySummary.supply).toBe(56.9);
    expect(payload.citySummary.absorption).toBe(15.1);
    expect(payload.citySummary.absorptionYtd).toBe(35.4);
    expect(payload.citySummary.stock10kSqm).toBe(1372.5);
    expect(payload.stock.premium).toBe(264.1);
    expect(payload.stock.gradeB).toBe(889.7);

    const cbd = payload.metrics.find(m => m.area === 'CBD');
    const fs = payload.metrics.find(m => m.area === '金融街');
    expect(cbd?.vacancy).toBe(21.6);
    expect(cbd?.vacancyQoqReported).toBe('+7.8%');
    expect(cbd?.priorVacancy).toBe(13.8);
    expect(cbd?.disclosedVacancyDiffPct).toBe(7.8);
    expect(fs?.vacancy).toBe(8.4);
    expect(fs?.vacancyQoqReported).toBe('-1.8%');

    // Grade B, macro, focus projects, and unavailable LEED preserved accurately
    expect(payload.gradeB.rows.length).toBeGreaterThanOrEqual(8);
    expect(payload.macro.items.length).toBeGreaterThanOrEqual(5);
    expect(payload.projects.cbd.items).toHaveLength(14);
    expect(payload.projects.lize.items).toHaveLength(24);
    expect(payload.projects.canal.items).toHaveLength(4);
    expect(payload.availability.leed).toBe(false);

    // History strictly separates illustrative vs reported
    expect(payload.history.reportedStartPeriod).toBe('2026Q2');
    const illustrative = payload.history.citySeries.filter(p => p.status === 'illustrative');
    const reported = payload.history.citySeries.filter(p => p.status === 'reported');
    expect(illustrative.length).toBe(29);
    expect(reported.map(p => p.period)).toEqual(['2026Q2', '2026Q3']);

    // V2 EvidencePackage verified
    expect(payload.evidence.version).toBe('evidence-package/1');
    expect(payload.evidence.verified).toBe(true);
    expect(payload.evidence.packageId).toMatch(/^ep1-/);
    expect(payload.evidence.reportedCount).toBe(11);
    expect(payload.evidence.forecastTotalCount).toBe(1);
    expect(payload.evidence.illustrativeCount).toBe(1);
  });

  it('loads 2026Q2 edition cleanly from the private archive with matching history truncation', async () => {
    const payload = await loadQuarterlyFlagshipPayload('2026Q2', actor, null);
    expect(payload.edition).toBe('2026Q2');
    expect(payload.previousId).toBe('2026Q1');
    expect(payload.sectionTitles).toEqual({
      history: '净吸纳量回升，空置率降至 17.5%。',
      spatial: '燕莎空置率达 27.1%，金融街为 9.1%。',
    });
    expect(payload.citySummary.rent).toBe(208.2);
    expect(payload.citySummary.vacancy).toBe(17.5);
    expect(payload.citySummary.priorVacancyDisplay).toBe('18.5%');
    expect(payload.citySummary.priorRentDisplay).toBe('212.6');
    expect(payload.citySummary.supply).toBe(0);
    expect(payload.citySummary.absorptionPrevious).toBe(5.7);
    expect(payload.conclusions.threePoints[1].text).toContain('-1.0 个百分点');
    expect(payload.history.historyEnd).toBe('2026Q2');
    expect(payload.history.citySeries.at(-1)?.period).toBe('2026Q2');
    expect(payload.evidence.verified).toBe(true);
  });

  it('loads a new Q4 pack and uses the Q3 slice for its official comparison', async () => {
    const edition = '2026Q4';
    const city = cityMetric(edition, 190, 20);
    const prior = cityMetric('2026Q3', 200, 19);
    const older = cityMetric('2026Q2', 210, 18);
    addPackFile(edition, 'q4.json', JSON.stringify({
      pack: { title: '合成四季度样本', metrics: [city], prior_disclosed: [older, prior] },
      report: {
        id: edition,
        section_titles: { history: '四季度历史走势', spatial: '四季度市场分布' },
        city: { supply: 3, absorption: 7 },
      },
    }));
    addPackFile(edition, 'metadata.json', JSON.stringify({ section_titles: { history: '兼容标题' } }));
    addPackFile(edition, 'maps.js', `window.REPORT_MAPS = ${JSON.stringify({
      '2026Q3': { source: '合成旧区位图' },
      [edition]: { source: '合成当期区位图', paths: [{ area: 'CBD', d: 'M0 0 L1 1' }] },
    })};`);
    addPackFile(edition, 'demo.js', `window.DEMO = ${JSON.stringify({
      periods: ['2026Q2', '2026Q3', edition],
      rows: [older, prior, city].map((row, index) => ({
        ...row, stock: null, supply: null, absorption: null, status: index === 0 ? 'illustrative' : 'reported',
      })),
    })};`);

    const payload = await loadQuarterlyFlagshipPayload(edition, actor);
    expect(payload.previousId).toBe('2026Q3');
    expect(payload.previousShortTitle).toBe('2026 Q3');
    expect(payload.sectionTitles).toEqual({ history: '四季度历史走势', spatial: '四季度市场分布' });
    expect(payload.citySummary).toMatchObject({ rent: 190, priorRent: 200, priorVacancy: 19, supply: 3 });
    expect(payload.history).toMatchObject({
      historyEnd: '2026Q4', reportedStartPeriod: '2026Q3',
      provenanceNote: '2026Q2 为交互示意序列（非原件底表）；2026Q3—2026Q4 为正式披露数据。',
    });
    expect(payload.mapGeometry).toMatchObject({ source: '合成当期区位图', paths: [{ area: 'CBD' }] });
  });

  it('uses the previous year for Q1 and builds a disclosed series when support files are missing', async () => {
    const edition = '2026Q1';
    addPackFile(edition, 'q1.json', JSON.stringify({
      pack: { metrics: [cityMetric(edition, 200, 20)], prior_disclosed: [cityMetric('2025Q4', 205, 19)] },
      report: { id: edition, city: { supply: 0, absorption: 5 } },
    }));

    const payload = await loadQuarterlyFlagshipPayload(edition, actor);
    expect(payload.previousId).toBe('2025Q4');
    expect(payload.previousShortTitle).toBe('2025 Q4');
    expect(payload.citySummary).toMatchObject({ priorRent: 205, priorVacancy: 19, supply: 0 });
    expect(payload.history.periods).toEqual(['2025Q4', '2026Q1']);
    expect(payload.history.citySeries[1]).toMatchObject({ status: 'reported', supply: 0, absorption: 5 });
    expect(payload.mapGeometry.paths).toEqual([]);
  });

  it('honors the comparison edition specified by report metadata', async () => {
    const edition = '2026Q4';
    addPackFile(edition, 'q4.json', JSON.stringify({
      pack: {
        metrics: [cityMetric(edition, 190, 20)],
        prior_disclosed: [cityMetric('2026Q2', 210, 18), cityMetric('2026Q3', 200, 19)],
      },
      report: { id: edition, previous_id: '2026Q2', previous_short_title: '年中对照' },
    }));

    const payload = await loadQuarterlyFlagshipPayload(edition, actor);
    expect(payload.previousId).toBe('2026Q2');
    expect(payload.previousShortTitle).toBe('年中对照');
    expect(payload.citySummary.priorRent).toBe(210);
  });

  it('links focus projects strictly by governed exact entity resolution and rejects fuzzy near-matches', async () => {
    const photoUuid = '11111111-1111-4111-8111-111111111111';
    const buildingUuid = '22222222-2222-4222-8222-222222222222';
    const otherUuid = '33333333-3333-4333-8333-333333333333';

    const cbdRows = [
      { id: 'z5', name: 'DFC大家未来中心（CBD核心区Z5地块）（大家保险）', former_names: ['大家保险'] },
      { id: 'z8', name: 'CBD核心区Z8地块（创想大厦）', project_type: 'future' },
      { id: 'z14-high', name: '三星大厦（高区 CBD管委会）' },
      { id: 'z14-mid', name: '三星大厦 （中区+低区）' },
      { id: 'z14-1', name: 'CBD核心区Z14-1地块' },
      { id: 'z2a-tower', name: 'CBD核心区Z2a地块A座' },
    ].map(row => ({ ...row, submarket: 'CBD' }));
    const tables: Record<string, object[]> = {
      buildings: [
        ...cbdRows,
        { id: buildingUuid, name: '丽泽SOHO', project_type: 'stock', submarket: '丽泽', district: '丰台区', grade: '甲级', former_names: ['丽泽 SOHO'] },
        { id: otherUuid, name: '北京国际财富中心', submarket: '通州', district: '通州区', grade: '甲级', former_names: [] },
      ],
      lease_building_name_map: [
        ...Array.from({ length: 1030 }, (_, i) => ({ building_id: otherUuid, alias_name: '归档别名' + i })),
        { building_id: buildingUuid, alias_name: '丽泽历史项目名' },
      ],
      future_supplies: [{ id: 'future-supply-z8', building_id: 'z8' }],
      building_brochure_data: [{ building_id: buildingUuid, address: '北京市丰台区丽泽路', gfa_total: 172800 }],
      building_photos: [{ id: photoUuid, building_id: buildingUuid, caption: '外立面实景' }],
      building_sales_materials: [{ id: 'mat-1', building_id: buildingUuid, title: '丽泽SOHO 2026招租楼书', original_name: 'lize-soho.pdf', created_at: '2026-09-01T00:00:00Z' }],
    };
    const fakeClient = createClient('http://localhost.invalid', 'synthetic', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async input => {
          const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
          const table = url.pathname.split('/').at(-1) ?? '';
          if (table === 'buildings') {
            const masterColumns = ['id', 'name', 'submarket', 'district', 'grade', 'former_names', 'project_type'];
            if (url.searchParams.get('select')?.split(',').some(column => !masterColumns.includes(column))) {
              return Response.json({ message: 'unknown buildings column' }, { status: 400 });
            }
          }
          if (!(table in tables)) throw new Error('Unexpected table ' + table);
          const offset = Number(url.searchParams.get('offset') || 0);
          const limit = Number(url.searchParams.get('limit') || tables[table].length);
          return Response.json(tables[table].slice(offset, offset + limit));
        },
      },
    });

    const result = await matchFocusProjectsToBuildings(
      [
        { id: 'paged-alias', zone: 'lize', code: '0', name: '丽泽历史项目名', deliveryYear: null, linkedBuilding: null },
        { id: 'wrong-zone', zone: 'canal', code: '1', name: '丽泽 SOHO', deliveryYear: null, linkedBuilding: null },
        { id: 'partial', zone: 'canal', code: '2', name: '国际财富', deliveryYear: null, linkedBuilding: null },
        { id: 'wrong-plot', zone: 'cbd', code: 'Z-7', name: '大家保险', deliveryYear: null, linkedBuilding: null },
        { id: 'exact-plot', zone: 'cbd', code: 'Z-8', name: '创想大厦', deliveryYear: null, linkedBuilding: null },
        { id: 'z14', zone: 'cbd', code: 'Z-14', name: '三星大厦', deliveryYear: null, linkedBuilding: null },
        { id: 'z2a', zone: 'cbd', code: 'Z-2a', name: '阳光保险', deliveryYear: null, linkedBuilding: null },
        { id: 'z14-1', zone: 'cbd', code: 'Z-14-1', name: '未出售', deliveryYear: null, linkedBuilding: null },
        { id: 'lize:1:丽泽SOHO', zone: 'lize', code: '1', name: '丽泽 SOHO', deliveryYear: '2019', linkedBuilding: null },
        { id: 'canal:1:财富', zone: 'canal', code: '1', name: '财富', deliveryYear: '2026', linkedBuilding: null },
      ],
      fakeClient,
    );

    expect(result.status).toBe('linked');
    expect(result.matched.get('paged-alias')?.buildingId).toBe(buildingUuid);
    const matched = result.matched.get('lize:1:丽泽SOHO');
    expect(matched?.buildingId).toBe(buildingUuid);
    expect([...result.matched.keys()].sort()).toEqual(['exact-plot', 'lize:1:丽泽SOHO', 'paged-alias']);
    expect(result.matched.get('exact-plot')?.buildingId).toBe('z8');
    expect(result.matched.get('exact-plot')?.dossierAvailable).toBe(false);
    expect(result.matched.get('exact-plot')?.mapHref).toBe('/map?future=future-supply-z8');
    expect(matched?.mapHref).toBe('/map?building=' + buildingUuid);
    expect(matched?.dossierAvailable).toBe(true);
    expect(matched?.address).toBe('北京市丰台区丽泽路');
    expect(matched?.totalAreaSqm).toBe(172800);
    expect(matched?.photos).toHaveLength(1);
    expect(matched?.photos[0].accessUrl).toContain(`/api/map/building-photos?building_id=${buildingUuid}&photo_id=${photoUuid}`);
    expect(matched?.materials[0].title).toBe('丽泽SOHO 2026招租楼书');
    // Partial/fuzzy name must NOT match
    expect(result.matched.has('canal:1:财富')).toBe(false);
  });
});
