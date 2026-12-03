// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

vi.mock('server-only', () => ({}));
vi.mock('@/src/services/buildingIdentity', () => ({
  resolveBuildingId: async (_client: unknown, id: string) => id,
}));

import {
  SIXTEEN_SUBMARKETS,
  loadBeijingSubmarketAtlas,
  loadBuildingAssetDossier,
} from './atlasService';

const actor = {
  actorId: 'user-1',
  effectiveUserId: 'user-1',
  sessionId: 'sess-1',
};

describe('Stage 3 research-studio atlas & building dossier service', () => {
  it('covers all 16 Beijing submarkets, classifies office/mixed/park honestly, and seals verified EvidencePackage', async () => {
    const cbdId = '11111111-1111-4111-8111-111111111111';
    const wjOfficeId = '22222222-2222-4222-8222-222222222222';
    const wjParkId = '33333333-3333-4333-8333-333333333333';
    const yzParkId = '44444444-4444-4444-8444-444444444444';

    const item = (id: string, name: string, submarket: string, grade: string, quarter: number, area: number | null, rent: number, vacant: number | null) => ({
      id, name, submarket, grade, building_metrics: [{ record_year: 2026, record_quarter: quarter, total_area: area,
        net_effective_rent: rent, vacant_area: vacant, vacancy_rate: 0.9, is_locked: true, is_draft: false }],
    });
    const tables: Record<string, object[]> = {
      buildings: [item(cbdId, '项目一', 'CBD', 'P', 3, 100, 200, 0),
        item(wjOfficeId, '项目二', '望京酒仙桥', 'A', 2, 50, 999, 20),
        item(wjParkId, '园区一', '望京-酒仙桥', 'BP', 3, 100, 100, null),
        item(yzParkId, '园区二', '亦庄', 'BP', 3, null, 500, null)],
      map_submarket_profiles: [{ submarket: 'CBD', is_published: true, headline: '总部核心资产带' },
        { submarket: '亦庄', is_published: false, headline: '未发布稿' }],
      future_supplies: [{ id: 'fs1', submarket: 'CBD', grade: 'A', total_area: null, status: 'future' }],
      building_photos: [{ id: 'p1', building_id: cbdId }],
    };
    const fakeClient = createClient('http://localhost.invalid', 'test', { auth: { persistSession: false }, global: { fetch: async input => {
      const url = new URL(String(input));
      const data = tables[url.pathname.split('/').at(-1)!];
      if (!data) return Response.json({ message: 'query failed' }, { status: 503 });
      const offset = Number(url.searchParams.get('offset'));
      return Response.json(data.slice(offset, offset + Number(url.searchParams.get('limit') || data.length)));
    } } });

    const atlas = await loadBeijingSubmarketAtlas(fakeClient, actor);
    expect(SIXTEEN_SUBMARKETS).toHaveLength(16);
    expect(atlas.totalSubmarkets).toBe(16);
    expect(atlas.totalBuildings).toBe(4);
    expect(atlas.evidence.verified).toBe(true);

    const cbd = atlas.submarkets.find(s => s.submarket === 'CBD')!;
    const wj = atlas.submarkets.find(s => s.submarket === '望京-酒仙桥')!;
    const yz = atlas.submarkets.find(s => s.submarket === '亦庄')!;
    const bql = atlas.submarkets.find(s => s.submarket === '北清路')!;

    expect(cbd.marketType).toBe('office');
    expect(cbd.profilePublished).toBe(true);
    expect(cbd.futureSupplyCount).toBe(1);
    expect(cbd.futureSupplySqm).toBeNull();
    expect(cbd.avgVacancyRate).toBeNull();
    expect(cbd.buildings[0].vacancyRate).toBe(0);
    expect(wj.buildings.find(b => b.id === wjOfficeId)?.latestPeriod).toBe('2026Q2');
    expect(wj.avgRent).toBeNull();
    expect(wj.rentSampleCount).toBe(1);
    expect(wj.avgVacancyRate).toBeNull();
    expect(yz.avgRent).toBeNull();
    expect(yz.positioning).toBe('');
    expect(yz.totalStockSqm).toBeNull();
    expect(bql.futureSupplySqm).toBe(0);
    expect(wj.marketType).toBe('mixed');
    expect(yz.marketType).toBe('park');
    // Unpopulated submarket stays honestly empty without fabricated metrics
    expect(bql.sampleStatus).toBe('empty');
    expect(bql.avgRent).toBeNull();
    expect(bql.avgVacancyRate).toBeNull();
    delete tables.future_supplies;
    await expect(loadBeijingSubmarketAtlas(fakeClient, actor)).rejects.toBeTruthy();
  });

  it('builds a complete building asset dossier with history, brochure specs, and peer benchmark', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const photoId = '55555555-5555-4555-8555-555555555555';

    const fakeClient = {
      from: (table: string) => {
        if (table === 'buildings') {
          return {
            select: (cols: string) => {
              const masterFields = cols.split('building_metrics(')[0].split(',');
              expect(masterFields).not.toContain('address');
              expect(masterFields).not.toContain('total_area');
              if (cols.includes('building_metrics')) {
                return {
                  eq: () => ({
                    eq: () => ({
                      or: () => ({
                        in: () => ({ neq: () => ({ order: () => ({
                          range: async (offset: number) => ({
                            data: offset ? [] : [
                              {
                                id,
                                name: '中国尊',
                                submarket: 'CBD',
                                grade: '超甲级',
                                total_area: 350000,
                                building_metrics: [
                                  { record_year: 2026, record_quarter: 3, total_area: 350000, net_effective_rent: 310, vacant_area: 49000, is_locked: true, is_draft: false },
                                ],
                              },
                              {
                                id: 'zen-peer',
                                name: '同区参照楼宇',
                                submarket: 'CBD',
                                grade: 'A',
                                building_metrics: [{ record_year: 2026, record_quarter: 3, total_area: 100, net_effective_rent: 260, vacant_area: 18, is_locked: true }],
                              },
                              {
                                id: '99999999-9999-4999-8999-999999999999',
                                name: '国贸大厦A座',
                                submarket: 'CBD',
                                grade: '超甲级',
                                total_area: 150000,
                                building_metrics: [
                                  { record_year: 2026, record_quarter: 3, total_area: 150000, net_effective_rent: 260, vacant_area: 27000, is_locked: true, is_draft: false },
                                ],
                              },
                            ],
                            error: null,
                          }),
                        }) }) }),
                      }),
                    }),
                  }),
                };
              }
              return {
                eq: () => ({
                  eq: () => ({
                    eq: () => ({
                      or: () => ({
                        maybeSingle: async () => ({
                          data: {
                            id,
                            name: '中国尊',
                            former_names: ['中信大厦'],
                            submarket: 'CBD',
                            district: '朝阳区',
                            grade: '超甲级',
                            address: '北京市朝阳区光华路10号院',
                            completion_year: 2018,
                            total_area: 350000,
                            leasable_area: 210000,
                            leed_certification: 'LEED Gold',
                          },
                          error: null,
                        }),
                      }),
                    }),
                  }),
                }),
              };
            },
          };
        }
        if (table === 'building_metrics') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  or: () => ({
                    order: () => ({
                      order: async () => ({
                        data: [
                          { record_year: 2026, record_quarter: 2, total_area: 350000, net_effective_rent: 320, vacant_area: 43750, is_locked: true, is_draft: false },
                          { record_year: 2026, record_quarter: 3, total_area: 350000, net_effective_rent: 310, vacant_area: 49000, is_locked: true, is_draft: false },
                        ],
                        error: null,
                      }),
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        if (table === 'building_brochure_data') {
          const data = {
            name_en: 'CITIC Tower',
            address: '北京市朝阳区光华路10号院',
            gfa_total: 437000,
            standard_floor_area: 3200,
            building_height: 528,
            floors_above: 108,
            metro_access: '地铁10号线金台夕照站',
          };
          const latestRow = { maybeSingle: async () => ({ data, error: null }) };
          return { select: () => ({ eq: () => ({ order: () => ({ limit: () => latestRow }) }) }) };
        }
        if (table === 'building_photos') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  order: () => ({
                    limit: async () => ({
                      data: [{ id: photoId, caption: '建筑立面实景' }],
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        if (table === 'building_sales_materials') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  order: () => ({
                    limit: async () => ({
                      data: [{ id: 'm1', title: '中国尊2026招租楼书', original_name: 'citic.pdf', created_at: '2026-09-01' }],
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    } as unknown as SupabaseClient;

    const dossier = await loadBuildingAssetDossier(fakeClient, id, actor);
    expect(dossier).not.toBeNull();
    expect(dossier!.building.nameEn).toBe('CITIC Tower');
    expect(dossier!.history).toHaveLength(2);
    expect(dossier!.latestOperating.rent).toBe(310);
    expect(dossier!.latestOperating.vacancyRate).toBe(14);
    expect(dossier!.peerComparison.peerCount).toBe(2);
    expect(dossier!.peerComparison.submarketAvgRent).toBe(260);
    expect(dossier!.peerComparison.rentDiffVsSubmarket).toBe(50);
    expect(dossier!.building.address).toBeNull();
    expect(dossier!.brochureSpecs.address).toBe('北京市朝阳区光华路10号院');
    expect(dossier!.brochureSpecs.heightMeters).toBe(528);
    expect(dossier!.photos).toHaveLength(1);
    expect(dossier!.materials).toHaveLength(1);
    expect(dossier!.evidence.verified).toBe(true);
  });
});
