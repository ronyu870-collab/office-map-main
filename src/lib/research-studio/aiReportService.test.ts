// @vitest-environment node
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { formatResearchGrade } from './researchGrade';
import { BENCHMARK_SCENARIOS, listAiWebReports, loadAiWebReport, selectAiReportComposition } from './aiReportService';

const actor = { actorId: 'u1', effectiveUserId: 'u1', sessionId: 's1', role: 'admin' };
function metric(rent: number | null, vacant: number | null, quarter = 3) {
  return { record_year: 2026, record_quarter: quarter, total_area: 100, net_effective_rent: rent, vacant_area: vacant,
    is_locked: true, is_draft: false };
}
function row(id: string, submarket: string, grade: string, ...metrics: ReturnType<typeof metric>[]) {
  return { id, name: id, submarket, grade, building_metrics: metrics };
}
function client(tables: Record<string, object[]>) {
  return createClient('http://local.invalid', 'test', { auth: { persistSession: false }, global: { fetch: async input => {
    const url = new URL(String(input));
    const data = tables[url.pathname.split('/').at(-1)!];
    if (!data) return Response.json({ message: 'relation unavailable' }, { status: 503 });
    const offset = Number(url.searchParams.get('offset'));
    return Response.json(data.slice(offset, offset + Number(url.searchParams.get('limit') || data.length)));
  } } });
}

describe('AI research report services', () => {
  it('labels catalogue grades in Chinese without changing the stored code', () => {
    expect(['P', 'A ', 'B', 'BP', '超甲级', '未分类', null].map(formatResearchGrade))
      .toEqual(['超甲级', '甲级', '乙级', '产业园', '超甲级', '未分类', null]);
  });
  it('selects the report composition from the question', () => {
    expect(selectAiReportComposition('分析未来供应')).toBe('supply_outlook');
    expect(selectAiReportComposition('选址')).toBe('site_selection');
    expect(selectAiReportComposition('多个资产比较')).toBe('asset_comparison');
    expect(selectAiReportComposition('比较片区')).toBe('submarket_comparison');
  });
  it('uses the latest formal quarter, excludes other products and responds to reversed gaps', async () => {
    const db = client({ buildings: [
      row('核心一', 'CBD', 'A', metric(100, 0), { ...metric(999, 20, 4), is_draft: true }),
      row('核心三', 'CBD', 'A', metric(100, 0)),
      row('望京二', '望京酒仙桥', 'B', metric(200, 20)),
      row('核心二', 'CBD', 'P', metric(200, 10, 2)),
      row('望京一', '望京酒仙桥', 'B', metric(200, 20)),
      row('园区一', '望京酒仙桥', 'BP', metric(999, 88)),
    ] });
    expect(await listAiWebReports(db, actor)).toHaveLength(BENCHMARK_SCENARIOS.length);
    const report = await loadAiWebReport(db, 'benchmark-cbd-vs-wangjing', actor);
    expect(report?.headline).toContain('低 100');
    expect(report?.chart.items.map(i => [i.primaryValue, i.secondaryValue])).toEqual([[100, 0], [200, 20]]);
    expect(report?.citedBuildings.map(b => b.name).sort()).toEqual(['核心一', '核心三', '望京一', '望京二'].sort());
    expect(report?.evidence.sources.at(-1)?.period).toBe('2026Q3');
    expect(report?.table.rows[0].cells.grade).toBe('甲级');
    expect(report?.citedBuildings[0].grade).toBe('A');
    expect(report?.evidence.verified).toBe(true);
    const site = await loadAiWebReport(db, 'benchmark-site-selection', actor);
    expect(site?.citedBuildings.map(b => b.name).sort()).toEqual(['望京一', '望京二'].sort());
    const assets = await loadAiWebReport(db, 'benchmark-asset-comparison', actor);
    expect(assets?.citedBuildings).toHaveLength(4);
  });
  it('shows enough precision to reproduce the vacancy gap without rounding either input first', async () => {
    const office = (name: string, market: string, vacant: number) => row(name, market, 'A', metric(100, vacant));
    const db = client({ buildings: [
      office('CBD一', 'CBD', 16.324821943), office('CBD二', 'CBD', 16.324821943),
      office('望京一', '望京-酒仙桥', 17.566850510), office('望京二', '望京-酒仙桥', 17.566850510),
    ] });
    const report = await loadAiWebReport(db, 'benchmark-cbd-vs-wangjing', actor);
    expect(report?.chart.items.map(item => item.secondaryValue)).toEqual([16.325, 17.567]);
    expect(report?.keyMetrics.find(metric => metric.label === '空置率差额')?.value).toBe('-1.2 个百分点');
  });
  it('compares every park before truncating the representative building list', async () => {
    const buildings = Array.from({ length: 10 }, (_, i) => row('园区' + i, i === 9 ? '上地' : '亦庄', 'BP', metric(90 + i, 10)));
    const report = await loadAiWebReport(client({ buildings }), 'benchmark-park-comparison', actor);
    expect(report?.citedBuildings).toHaveLength(8);
    expect(report?.chart.items).toHaveLength(2);
    expect(report?.keyMetrics[0].value).toBe('10 栋');
  });
  it('reads only confirmed office / park future supply, distinguishes unknown area and year, and reports query failures', async () => {
    const supply = { id: 'a', grade: 'A', name: '项目', status: 'future', submarket: '通州', total_area: null, launch_year: null };
    const db = client({ future_supplies: [supply, { ...supply, id: 'b', is_entered_market: true }, { ...supply, id: 'c', status: 'pending' },
      { ...supply, id: 'd', type: '商业' }, { ...supply, id: 'e', submarket: '丽泽', launch_year: '2027', total_area: 120000 }] });
    const report = await loadAiWebReport(db, 'benchmark-future-supply', actor);
    expect(report?.chart.items.map(i => i.primaryValue)).toEqual([12, null]);
    expect(report?.table.rows).toHaveLength(2);
    expect(report?.keyMetrics.at(-1)?.value).toBe('2027');
    expect(report?.table.rows.at(-1)?.cells.area).toBeNull();
    await expect(loadAiWebReport(client({}), 'benchmark-future-supply', actor)).rejects.toBeTruthy();
    await expect(loadAiWebReport(client({}), 'benchmark-asset-comparison', actor)).rejects.toBeTruthy();
    const empty = await loadAiWebReport(client({ buildings: [] }), 'benchmark-cbd-vs-wangjing', actor);
    expect(empty?.headline).toContain('不足以比较');
    expect(empty?.chart.items.every(i => i.primaryValue === null && i.secondaryValue === null)).toBe(true);
  });
});
