// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('server-only', () => ({}));

import {
  BENCHMARK_SCENARIOS,
  listAiWebReports,
  loadAiWebReport,
  selectAiReportComposition,
} from './aiReportService';

const actor = {
  actorId: 'u1',
  effectiveUserId: 'u1',
  sessionId: 's1',
  role: 'admin',
};

const fakeClient = {
  from: (table: string) => {
    if (table === 'buildings') {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              or: () => ({
                limit: async () => ({
                  data: [
                    {
                      id: '22222222-2222-4222-8222-222222222222',
                      name: '中国尊',
                      submarket: 'CBD',
                      grade: '超甲级',
                      total_area: 350000,
                      building_metrics: [
                        { record_year: 2026, record_quarter: 3, total_area: 350000, net_effective_rent: 310, vacancy_rate: 14.2, is_locked: true, is_draft: false },
                      ],
                    },
                    {
                      id: '22222222-2222-4222-8222-222222222226',
                      name: '望京SOHO',
                      submarket: '望京-酒仙桥',
                      grade: '甲级',
                      total_area: 210000,
                      building_metrics: [
                        { record_year: 2026, record_quarter: 3, total_area: 210000, net_effective_rent: 142, vacancy_rate: 28.4, is_locked: true, is_draft: false },
                      ],
                    },
                    {
                      id: '22222222-2222-4222-8222-222222222229',
                      name: '亦庄生物医药园',
                      submarket: '亦庄',
                      grade: '产业园',
                      total_area: 145000,
                      building_metrics: [
                        { record_year: 2026, record_quarter: 3, total_area: 145000, net_effective_rent: 96, vacancy_rate: 15.6, is_locked: true, is_draft: false },
                      ],
                    },
                  ],
                  error: null,
                }),
              }),
            }),
          }),
        }),
      };
    }
    if (table === 'future_supplies') {
      return {
        select: () => ({
          limit: async () => ({
            data: [
              { id: 'fs1', name: '运河商务区核心地块', submarket: '通州', office_area: 180000, expected_delivery_year: 2027, grade: '甲级', status: 'pending' },
              { id: 'fs2', name: '丽泽北区商务塔楼', submarket: '丽泽', office_area: 120000, expected_delivery_year: 2026, grade: '甲级', status: 'pending' },
            ],
            error: null,
          }),
        }),
      };
    }
    throw new Error(`Unexpected table ${table}`);
  },
} as unknown as SupabaseClient;

describe('Stage 4 AI web publication service', () => {
  it('selects distinct adaptive compositions based on research question rather than one fixed template', () => {
    expect(selectAiReportComposition('分析北京未来办公供应的区域分布与时间结构')).toBe('supply_outlook');
    expect(selectAiReportComposition('为科技企业筛选预算 180 元内的选址候选方案')).toBe('site_selection');
    expect(selectAiReportComposition('对比三个重点办公项目的资产条件', 3)).toBe('asset_comparison');
    expect(selectAiReportComposition('对比北京 CBD 与望京-酒仙桥最近四个季度租金与空置率')).toBe('submarket_comparison');
  });

  it('lists all 5 canonical real-data benchmark publications and seals verified EvidencePackages for each', async () => {
    const list = await listAiWebReports(fakeClient, actor);
    expect(list.length).toBeGreaterThanOrEqual(BENCHMARK_SCENARIOS.length);

    const cbdVsWj = await loadAiWebReport(fakeClient, 'benchmark-cbd-vs-wangjing', actor);
    expect(cbdVsWj?.composition).toBe('submarket_comparison');
    expect(cbdVsWj?.evidence.verified).toBe(true);
    expect(cbdVsWj?.citedBuildings.map(b => b.name)).toEqual(['中国尊', '望京SOHO']);
    expect(cbdVsWj?.pitchTarget?.kind).toBe('buildings');

    const supply = await loadAiWebReport(fakeClient, 'benchmark-future-supply', actor);
    expect(supply?.composition).toBe('supply_outlook');
    expect(supply?.chart.items[0].label).toBe('通州');
    expect(supply?.evidence.verified).toBe(true);

    const parks = await loadAiWebReport(fakeClient, 'benchmark-park-comparison', actor);
    expect(parks?.citedBuildings).toHaveLength(1);
    expect(parks?.citedBuildings[0].submarket).toBe('亦庄');
  });
});
