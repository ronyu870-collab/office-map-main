// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { POST } from '@/src/app/api/intelligence/pitch/v2/download/route';
import { createStackingVisual } from '@/src/lib/pitch/visual-data/stacking';
import { nativeHistoricalFloors } from '../stacking-source';
import { generateDeckFromOutline } from '../generator';
import { createPitchPreset } from '../sample-deck';
import { createCommercialTemplate } from '../commercial-templates';
import type { PitchDataPort } from '../server-data';

const mock = vi.hoisted(() => ({ ports: {} as PitchDataPort, audit: vi.fn(), render: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/src/lib/pitch-v2/http', () => ({
  pitchJson: Response.json,
  withPitchRequest: (handler: (context: unknown) => Promise<Response>) => (request: Request) =>
    handler({ request, client: {}, actor: {}, ports: () => mock.ports }),
}));
vi.mock('@/src/lib/pitch/visual-data/stacking-delivery', () => ({ withAuditedStackingDelivery: mock.audit }));
vi.mock('../download', () => ({ renderDownload: mock.render }));

const buildingId = '11111111-1111-4111-8111-111111111111';
const towerId = '22222222-2222-4222-8222-222222222222';
const sourceId = '33333333-3333-4333-8333-333333333333';
const floorId = '44444444-4444-4444-8444-444444444444';
const floorId2 = '55555555-5555-4555-8555-555555555555';
const pin = {
  id: floorId, kind: 'stacking-plan' as const, buildingIds: [buildingId], version: 1,
  versionHash: 'a'.repeat(64), contentHash: 'b'.repeat(64),
  origin: { type: 'stacking-snapshot' as const, buildingId, selection: { towerIds: [towerId] } },
};

function post(plan: unknown, deck: unknown) {
  return POST(new Request('https://example.test/api/intelligence/pitch/v2/download', {
    method: 'POST', body: JSON.stringify({ plan, deck, format: 'pdf' }),
  }));
}

it('原叠楼选择按真实 level_order 保留非数字楼层及空单元，审核与日期分别判断', () => {
  const building = { id: buildingId, name: '楼宇' };
  const floors = [
    { id: floorId2, tower_id: towerId, floor_code: 'M', level_order: 4, floor_area_sqm: 900, zone: null, use_type: 'office', source_id: sourceId },
    { id: floorId, tower_id: towerId, floor_code: 'Sky', level_order: 5, floor_area_sqm: 800, zone: null, use_type: 'office', source_id: sourceId },
  ];
  const snapshot = { towers: [{ id: towerId, building_id: buildingId, code: 'A', display_name: 'A 座' }], floors,
    spaces: [{ id: pin.id, floor_id: floorId, unit_code: 'S', occupancy_status: 'vacant', tenant_name: null,
      area_sqm: 800, verification_status: 'verified', source_id: sourceId, revision: 1 }],
    sources: [{ id: sourceId, building_id: buildingId, title: '核验', source_as_of: '2026-01-01', review_state: 'verified', as_of_kind: 'owner_confirmed' }],
  };
  const selected = createStackingVisual(building, snapshot, { towerIds: [towerId], levelRange: [4, 5] })!;
  expect(nativeHistoricalFloors(selected.structured)).toEqual([
    { label: 'Sky', area: 800, status: 'available' }, { label: 'M', area: 900, status: 'unconfirmed' },
  ]);
  const wrongReview = { ...snapshot, sources: snapshot.sources.map(source => ({ ...source, review_state: 'owner_confirmed' })) };
  const unconfirmed = createStackingVisual(building, wrongReview, { levelRange: [5, 5] })!;
  expect(nativeHistoricalFloors(unconfirmed.structured)).toEqual([{ label: 'Sky', area: 800, status: 'unconfirmed' }]);
});

it('下载对比生成时的交接指纹，同页号删行或旧稿也拒绝', async () => {
  const { deck, plan } = createPitchPreset('law-firm');
  const evidence = { ...plan.slides[0], handoffEvidence: true as const };
  const pinned = { ...plan, projectId: buildingId, handoffFingerprint: 'a'.repeat(64), slides: [evidence] };
  mock.ports = { readHandoff: vi.fn(async () => ({ pages: [deck.slides[0]], buildingIds: [], fingerprint: 'b'.repeat(64) })) } as unknown as PitchDataPort;
  await expect(post(pinned, { ...deck, handoffFingerprint: 'a'.repeat(64) })).rejects.toThrow('PITCH_HANDOFF_CHANGED');
  await expect(post({ ...pinned, handoffFingerprint: undefined }, deck)).rejects.toThrow('PITCH_HANDOFF_CHANGED');
});

it('原生销控记录生成所读楼宇，下载在原范围撤权时拒绝释放', async () => {
  const preset = createPitchPreset('law-firm');
  const page = { ...createCommercialTemplate('stacking-plan', 'real-stack', '楼层分布'),
    floors: [{ label: 'M', area: 900, status: 'unconfirmed' as const }], stackingReference: pin, delivery: undefined, sourceNote: '历史记录' };
  const plan = { ...preset.plan, candidates: [{ id: buildingId, name: '项目', submarket: 'CBD', matchStatus: 'pinned' as const, matchReason: '选定' }],
    slides: [{ id: page.id, kind: page.kind, variant: page.variant, title: page.title, purpose: '核对', buildingId }] };
  const building = { id: buildingId, name: '项目', submarket: 'CBD' };
  mock.ports = { searchBuildings: vi.fn(async () => [building]), searchBrochureHighlights: vi.fn(async () => []),
    getMarketTrends: vi.fn(), readTopic: vi.fn(), readAiReference: vi.fn(), readStacking: vi.fn(async () => [page]) };
  const deck = await generateDeckFromOutline(plan, mock.ports);
  expect(mock.ports.readStacking).toHaveBeenCalledWith(buildingId, plan.language);
  expect(deck.slides[0]).toMatchObject({ stackingReference: pin });
  mock.audit.mockRejectedValueOnce(new Error('QUERY_DENIED'));
  await expect(post(plan, deck)).rejects.toThrow('QUERY_DENIED');
  expect(mock.audit).toHaveBeenCalledWith(expect.any(Object), [pin], { audience: 'internal', format: 'pdf', stage: 'download' }, expect.any(Function));
  expect(mock.render).not.toHaveBeenCalled();
});
