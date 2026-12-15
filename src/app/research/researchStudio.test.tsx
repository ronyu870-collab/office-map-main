import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PitchHandoffProvider, readPitchHandoff } from '@/src/components/pitch-shared/PitchHandoffLink';
import type {
  BeijingSubmarketAtlasPayload,
  BuildingAssetDossierPayload,
} from '@/src/lib/research-studio/atlasTypes';
import { SubmarketAtlasPage } from './submarkets/SubmarketAtlasPage';
import { BuildingAssetDossier } from './buildings/[id]/BuildingAssetDossier';

const photoClient = vi.hoisted(() => vi.fn());
vi.mock('@/src/services/buildingPhotosClient', () => ({ loadStoredBuildingPhoto: photoClient }));

let queryString = '';
const ctx = {
  status: 'authenticated' as 'authenticated' | 'unauthenticated' | 'loading',
  session: {
    role: 'viewer',
    user: { id: 'viewer-1', app_metadata: { must_change_password: false } },
    session: { access_token: 'synthetic-token' },
  },
};

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(queryString),
}));
vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: () => ctx }));
vi.mock('@/src/services/impersonationHeaders', () => ({
  withImpersonationHeaders: (headers: Record<string, string>) => headers,
}));
vi.mock('@/src/utils/audit', () => ({ logAction: vi.fn() }));

const BUILDING_ID = '22222222-2222-4222-8222-222222222222';

const atlasFixture: BeijingSubmarketAtlasPayload = {
  generatedAt: '2026-12-02T10:00:00Z',
  totalSubmarkets: 2,
  totalBuildings: 2,
  officeBenchmark: { avgRent: 215, avgVacancyRate: 18.2, sampleBuildings: 1 },
  parkBenchmark: { avgRent: 98, avgVacancyRate: 16.0, sampleBuildings: 1 },
  submarkets: [
    {
      submarket: 'CBD',
      marketType: 'office',
      tier: 'core',
      buildingCount: 1,
      officeCount: 1,
      parkCount: 0,
      totalStockSqm: 350000,
      latestPeriod: '2026Q3',
      avgRent: 310,
      rentSampleCount: 1,
      avgVacancyRate: 14.0,
      vacancySampleCount: 1,
      sampleStatus: 'sparse',
      futureSupplyCount: 2,
      futureSupplySqm: 120000,
      profilePublished: true,
      positioning: '高端写字楼核心区',
      headline: '总部核心资产带',
      overview: '超甲级总部资产集中。',
      industries: '金融与专业服务为主。',
      transport: '多条地铁交汇。',
      policies: [],
      insights: [],
      buildings: [
        {
          id: BUILDING_ID,
          name: '中国尊',
          submarket: 'CBD',
          district: '朝阳区',
          grade: '超甲级',
          productType: 'office',
          address: '北京市朝阳区光华路10号院',
          completionYear: '2018',
          totalAreaSqm: 350000,
          latestPeriod: '2026Q3',
          rent: 310,
          vacancyRate: 14.0,
          leed: 'LEED Gold',
          photoCount: 1,
        },
      ],
    },
    {
      submarket: '亦庄',
      marketType: 'park',
      tier: 'emerging_park',
      buildingCount: 1,
      officeCount: 0,
      parkCount: 1,
      totalStockSqm: 90000,
      latestPeriod: '2026Q3',
      avgRent: 98,
      rentSampleCount: 1,
      avgVacancyRate: 16.0,
      vacancySampleCount: 1,
      sampleStatus: 'sparse',
      futureSupplyCount: 0,
      futureSupplySqm: 0,
      profilePublished: false,
      positioning: '北京经济技术开发区产业基地',
      headline: '',
      overview: '',
      industries: '',
      transport: '',
      policies: [],
      insights: [],
      buildings: [],
    },
  ],
  evidence: {
    version: 'evidence-package/1',
    packageId: 'ep1-atlas123456789',
    digest: 'atlas123456789',
    verified: true,
    itemCount: 16,
    permissionRevision: 'rev1',
  },
};

const dossierFixture: BuildingAssetDossierPayload = {
  generatedAt: '2026-12-02T10:00:00Z',
  building: {
    id: BUILDING_ID,
    name: '中国尊',
    nameEn: 'CITIC Tower',
    submarket: 'CBD',
    district: '朝阳区',
    grade: '超甲级',
    productType: 'office',
    address: '北京市朝阳区光华路10号院',
    completionYear: '2018',
    totalAreaSqm: 350000,
    leasableAreaSqm: 210000,
    leed: 'LEED Gold',
    formerNames: ['中信大厦'],
  },
  latestOperating: {
    period: '2026Q3',
    rent: 310,
    vacancyRate: 14.0,
    vacantAreaSqm: 49000,
    totalAreaSqm: 350000,
  },
  peerComparison: {
    submarket: 'CBD',
    productLabel: '同区写字楼',
    peerCount: 12,
    submarketAvgRent: 240,
    submarketAvgVacancyRate: 19.5,
    rentDiffVsSubmarket: 70,
    vacancyDiffVsSubmarketPct: -5.5,
  },
  history: [
    { period: '2026Q2', recordYear: 2026, recordQuarter: 2, rent: 320, vacancyRate: 12.5, vacantAreaSqm: 43750, totalAreaSqm: 350000, dataSource: 'quarterly' },
    { period: '2026Q3', recordYear: 2026, recordQuarter: 3, rent: 310, vacancyRate: 14.0, vacantAreaSqm: 49000, totalAreaSqm: 350000, dataSource: 'quarterly' },
  ],
  brochureSpecs: {
    available: true,
    address: '光华路10号院',
    completionDate: '2018-12',
    gfaTotalSqm: 437000,
    gfaOfficeSqm: 350000,
    standardFloorAreaSqm: 3200,
    heightMeters: 528,
    floorsAbove: 108,
    floorsBelow: 7,
    parkingSpaces: 1400,
    elevators: 52,
    metro: '地铁10号线金台夕照站',
    propertyManagement: '中信物业',
    deliveryStandard: '网络地板与吊顶',
    hvac: '四管制中央空调',
    telecom: '三大运营商覆盖',
    leed: 'LEED Gold',
    well: null,
    greenStandard: '绿建三星',
  },
  photos: [
    { id: 'p1', caption: '建筑立面实景', accessUrl: '/api/map/building-photos?building_id=x&photo_id=p1&preview=1' },
  ],
  materials: [
    { id: 'm1', title: '中国尊2026招租楼书', kind: 'PDF', createdAt: '2026-09-01' },
    { id: 'm2', title: '中国尊2026招租楼书', kind: 'PDF', createdAt: '2026-10-01' },
  ],
  evidence: {
    version: 'evidence-package/1',
    packageId: 'ep1-dossier123456789',
    digest: 'dossier123456789',
    verified: true,
    itemCount: 2,
    permissionRevision: 'rev2',
  },
};

const fetcher = vi.fn();

beforeEach(() => {
  ctx.status = 'authenticated';
  queryString = '';
  photoClient.mockReset().mockImplementation(async (_building, _id, _signal, mode) => ({
    url: mode === 'original' ? '/original-example.webp' : '/preview-example.webp',
    is_preview: mode !== 'original', source_url: '/licensed-source', source_name: '照片来源',
  }));
  fetcher.mockReset().mockImplementation(async (input: string) => {
    const payload = input.includes('/api/research/buildings/') ? dossierFixture : atlasFixture;
    return new Response(JSON.stringify({ payload }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetcher);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Stage 3: 16-Submarket Market Atlas & Building Asset Dossier', () => {
  it('renders SubmarketAtlasPage, filters by product type, switches submarkets, and exposes dossier + Pitch links', async () => {
    render(
      <PitchHandoffProvider enabled>
        <SubmarketAtlasPage />
      </PitchHandoffProvider>,
    );

    expect(await screen.findByRole('heading', { name: 'CBD' })).toBeInTheDocument();
    expect(screen.getByText('高端写字楼核心区')).toBeInTheDocument();
    const benchmarks = screen.getByRole('region', { name: '图鉴内同类市场参考' });
    expect(within(benchmarks).getByText('2026Q3')).toBeInTheDocument();
    expect(screen.getByText(/较图鉴内同类高 95 元/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /查看资产档案/ })).toHaveAttribute(
      'href',
      `/research/buildings/${BUILDING_ID}`,
    );

    const pitchLink = screen.getByRole('link', { name: '将 CBD 加入 Pitch' });
    const handoff = readPitchHandoff(new URL(pitchLink.getAttribute('href')!, window.location.origin).hash);
    expect(handoff).toEqual({ source: { kind: 'submarket', key: 'CBD' } });

    fireEvent.click(screen.getByRole('button', { name: '产业园' }));
    expect(screen.getByRole('heading', { name: '亦庄' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '将 CBD 加入 Pitch' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '商办混合' }));
    expect(screen.getByRole('button', { name: '商办混合' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('combobox', { name: '选择片区' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '阅读CBD片区研究' }));
    expect(screen.getByRole('heading', { name: 'CBD' })).toBeInTheDocument();
  });

  it('resolves incoming submarket links, displays the selected metric and distinguishes missing area from zero', async () => {
    queryString = 'submarket=亦庄';
    const fixture = structuredClone(atlasFixture);
    fixture.submarkets[0].totalStockSqm = null;
    fixture.submarkets[1].totalStockSqm = 0;
    fixture.submarkets[1].profilePublished = true;
    fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ payload: fixture })));
    const { rerender } = render(<SubmarketAtlasPage />);
    expect(await screen.findByRole('heading', { name: '亦庄' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: '比较指标' }), { target: { value: 'stock' } });
    expect(screen.getByRole('button', { name: '亦庄，披露面积 0 万㎡' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'CBD，披露面积 —' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: '选择片区' }), { target: { value: 'CBD' } });
    expect(screen.getByRole('heading', { name: 'CBD' })).toBeInTheDocument();
    queryString = '';
    rerender(<SubmarketAtlasPage />);
    queryString = 'submarket=亦庄';
    rerender(<SubmarketAtlasPage />);
    expect(screen.getByRole('heading', { name: '亦庄' })).toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('hides the previous asset when a different building fails to load', async () => {
    const { rerender } = render(<BuildingAssetDossier buildingId={BUILDING_ID} />);
    expect(await screen.findByRole('heading', { name: '中国尊' })).toBeInTheDocument();
    fetcher.mockResolvedValueOnce(new Response('{}', { status: 404 }));
    rerender(<BuildingAssetDossier buildingId="missing" />);
    expect(screen.queryByRole('heading', { name: '中国尊' })).not.toBeInTheDocument();
    expect(await screen.findByText(/未找到该楼宇/)).toBeInTheDocument();
  });

  it('renders BuildingAssetDossier with dual-source specs, peer benchmark, photos/materials, and Pitch handoff', async () => {
    render(
      <PitchHandoffProvider enabled>
        <BuildingAssetDossier buildingId={BUILDING_ID} />
      </PitchHandoffProvider>,
    );

    expect(await screen.findByRole('heading', { name: '中国尊' })).toBeInTheDocument();
    expect(screen.getByText('CITIC Tower')).toBeInTheDocument();
    expect(screen.getByText('310', { selector: 'b' })).toBeInTheDocument();
    expect(screen.getByText('-5.5 个百分点')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '空置率' }));
    expect(within(screen.getByRole('list', { name: '季度空置率' })).getByText('12.5')).toBeInTheDocument();
    expect((await screen.findByRole('img', { name: '建筑立面实景' })).getAttribute('src')).toContain('preview-example.webp');
    fireEvent.click(screen.getByRole('button', { name: '查看原图' }));
    expect(await screen.findByRole('link', { name: /打开原图/ })).toHaveAttribute('href', '/original-example.webp');
    expect(screen.getByRole('link', { name: /在楼宇资料库中查看/ })).toHaveAttribute('href', `/map?building=${BUILDING_ID}&section=brochure`);
    expect(screen.getByText(/地铁10号线金台夕照站/)).toBeInTheDocument();
    expect(screen.getByText('中国尊2026招租楼书')).toBeInTheDocument();
    expect(screen.getByText('PDF · 2 份同名资料')).toBeInTheDocument();

    const pitchLinks = screen.getAllByRole('link', { name: /加入 Pitch/ });
    const handoff = readPitchHandoff(new URL(pitchLinks[0].getAttribute('href')!, window.location.origin).hash);
    expect(handoff).toEqual({ source: { kind: 'buildings', buildingIds: [BUILDING_ID] } });
  });
});

vi.mock('@/src/lib/system-config/client', async original => ({
  ...await original<typeof import('@/src/lib/system-config/client')>(),
  usePermissionContext: () => adminPermissions,
}));
import { adminPermissions } from '@/src/lib/permissions/testing';
