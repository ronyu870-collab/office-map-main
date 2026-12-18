import * as React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MarketBuilding, MarketMetric } from '../model/marketStatistics';
import { selectRepresentativeProjects, SubmarketRepresentativeProjects } from '../components/SubmarketRepresentativeProjects';

const { loadPhoto } = vi.hoisted(() => ({ loadPhoto: vi.fn() }));
vi.mock('@/src/services/buildingPhotosClient', () => ({ loadStoredBuildingPhoto: loadPhoto }));
vi.mock('@/src/utils/businessReadingAudit', () => ({ observeBusinessReading: vi.fn() }));

const metric = (area: number, rent: number, more: Partial<MarketMetric> = {}): MarketMetric => ({
  record_year: 2026, record_quarter: 2, is_locked: true, total_area: area, net_effective_rent: rent, ...more,
});
const building = (id: string, grade: string, metrics: MarketMetric[], extra: Partial<MarketBuilding> = {}): MarketBuilding => ({
  id, name: id, grade, metrics, submarket: '望京—酒仙桥', location_lng: 116.4, location_lat: 39.9, ...extra,
});

const visible = [
  building('规模项目', 'P', [metric(90_000, 440)]),
  building('中部租金', 'A', [metric(24_000, 300), metric(24_000, 800, { record_quarter: 3, is_draft: true })]),
  building('最低租金', 'A', [metric(12_000, 10)]),
  building('较早季度', 'A', [metric(10_000, 60, { record_quarter: 1 })]),
  building('乙级项目', 'B', [metric(18_000, 80)]),
  building('产业园', 'BP', [metric(900_000, 999)]),
  building('异地项目', 'A', [metric(100_000, 999)], { submarket: 'CBD' }),
  building('错误坐标', 'A', [metric(900_000, 999)], { location_lng: 116.4, location_lat: 100 }),
];

describe('SubmarketRepresentativeProjects', () => {
  it('preserves comparable quarterly product coverage including industrial parks and projects without valid coordinates', () => {
    const examples = selectRepresentativeProjects([...visible, visible[1]], ' 望京/酒仙桥 ');
    expect(examples.find(({ role }) => role === '甲级租金参照')?.detailReason).toContain('中位数 370 元/㎡/月');
    expect(examples.some(({ project }) => project.id === '产业园')).toBe(true);
    expect(examples.some(({ project }) => project.id === '乙级项目')).toBe(true);
    expect(examples.some(({ project }) => project.id === '异地项目')).toBe(false);
    expect(new Set(examples.map(({ project }) => project.id)).size).toBe(examples.length);
    expect(selectRepresentativeProjects([visible[7]], '望京-酒仙桥')[0].project.id).toBe('错误坐标');
  });

  it('prefers a locatable project among tied central rents without dropping unlocated observations or curated projects', () => {
    const rows = [
      building('未定位楼', 'A', [metric(1000, 146.1)], { submarket: 'CBD', location_lng: null, location_lat: null }),
      building('坐标越界楼', 'A', [metric(1000, 146.1)], { submarket: 'CBD', location_lat: 116 }),
      building('CBD甲楼', 'A', [metric(1000, 146.1)], { submarket: 'CBD' }),
      building('较早楼宇', 'A', [metric(1000, 146.1, { record_quarter: 1 })], { submarket: 'CBD' }),
    ];
    for (const order of [rows, [...rows].reverse()]) {
      const examples = selectRepresentativeProjects(order, 'CBD');
      const central = examples.find(({ role }) => role === '甲级租金参照');
      expect(central?.project.id).toBe('CBD甲楼');
      expect(central?.detailReason).toContain('3 个同级有效项目，中位数 146.1');
    }
    const curated = selectRepresentativeProjects([rows[0]], 'CBD')[0];
    expect(selectRepresentativeProjects(rows, 'CBD', [curated])[0].project.id).toBe('未定位楼');
    expect(selectRepresentativeProjects(rows.slice(0, 2), 'CBD')).toHaveLength(1);
    expect(selectRepresentativeProjects([rows[0]], 'CBD')[0].project.id).toBe('未定位楼');
  });

  it('uses official eligible rent samples for reference, not zero or drafts', () => {
    const buildings = [0, 100, 200].map(rent => building(`项目 ${rent}`, 'A', [metric(1000, rent)]));
    expect(selectRepresentativeProjects(buildings, '望京-酒仙桥').some(({ role }) => role.includes('租金参照'))).toBe(false);
    const draft = building('仅草稿', 'A', [metric(30_000, 0, { is_draft: true })]);
    expect(selectRepresentativeProjects([draft], '望京-酒仙桥')[0].reason).toContain('暂无已发布季度记录');
    expect(selectRepresentativeProjects([visible[5], visible[6], visible[7]], '望京-酒仙桥').map(({ project }) => project.id)).toEqual(['错误坐标','产业园']);
  });

  it('shows comparable genuine values in compact and detail modes and supplements curated projects', () => {
    const props = { submarket: '望京-酒仙桥', onOpen: vi.fn(), buildings: [
      building('指定项目', 'A', [metric(24_000, 900, { record_quarter: 1 }), metric(24_000, 300, { vacant_area: 2400 }), metric(24_000, 800, { record_quarter: 3, is_draft: true })]),
      building('乙级项目', 'B', [metric(18_000, 0, { vacancy_rate: 0 })]),
      building('园区项目', 'BP', [metric(90_000, 440, { vacancy_rate: '0.1234' })]),
    ] };
    const { rerender } = render(<SubmarketRepresentativeProjects {...props} compact />);
    function expectProjectMetrics() {
      for (const [name, rent, vacancy] of [
        ['指定项目', '300', '10%'], ['乙级项目', '0', '0%'], ['园区项目', '440', '12.34%'],
      ]) {
        const card = within(screen.getByRole('button', { name }).closest('li')!);
        expect(card.getByText('2026Q2')).toBeVisible();
        expect(card.getByText('净有效租金').nextElementSibling).toHaveTextContent(new RegExp(`^${rent} 元/㎡/月$`));
        expect(card.getByText('空置率').nextElementSibling).toHaveTextContent(new RegExp(`^${vacancy}$`));
        expect(card.queryByText('800')).not.toBeInTheDocument();
      }
    }
    expectProjectMetrics();
    expect(screen.queryByText('市场深度分析与区域比较')).not.toBeInTheDocument();
    rerender(<SubmarketRepresentativeProjects {...props} />);
    expectProjectMetrics();
    expect(screen.getByText('市场深度分析与区域比较').closest('details')).not.toHaveAttribute('open');
    const curated = [{ ...selectRepresentativeProjects(props.buildings, props.submarket)[0], role: '研究指定' }];
    const supplemented = selectRepresentativeProjects(props.buildings, props.submarket, curated);
    expect(supplemented[0].role).toBe('研究指定');
    expect(supplemented.map(({ project }) => project.id)).toEqual(['指定项目', '乙级项目', '园区项目']);
  });

  it('falls back to eligible visible projects when filters exclude every guide pick', () => {
    const onOpen = vi.fn();
    const stock = { submarket: 'CBD' };
    const picks = ['精选一号', '精选二号', '精选三号'].map(name => building(name, 'A', [metric(1000, 250)], stock));
    const other = building('可见乙级楼宇', 'B', [metric(1000, 165)], stock);
    const curated = picks.map(({ id }) => ({ buildingId: id!, role: '精选', reason: '研究项目' }));
    const props = { submarket: 'CBD', guideProjects: true, curated, onOpen };
    const { rerender } = render(<SubmarketRepresentativeProjects {...props} buildings={[...picks, other]} />);
    expect(screen.getByRole('button', { name: '精选一号' })).toBeVisible();
    expect(screen.queryByRole('button', { name: '可见乙级楼宇' })).not.toBeInTheDocument();
    rerender(<SubmarketRepresentativeProjects {...props} buildings={[other, visible[0]]} />);
    expect(screen.queryByRole('button', { name: /精选/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: visible[0].name! })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '可见乙级楼宇' }));
    expect(onOpen).toHaveBeenCalledWith(other.id);
  });

  it('opens real projects by ID and loads only authorized photo metadata when visible', async () => {
    const photoId = '11111111-1111-1111-1111-111111111111';
    const withPhoto = { ...visible[0], photos: [{ id: photoId, caption: '大楼外立面' }] };
    const other = { ...visible[4], photos: [{ id: 'placeholder', caption: '假图' }] };
    const onOpen = vi.fn();
    loadPhoto.mockResolvedValue({ url: 'https://example.com/building.jpg' });
    const projects = { buildings: [withPhoto, other], submarket: '望京-酒仙桥', onOpen };
    const { container, rerender } = render(<SubmarketRepresentativeProjects {...projects} compact />);
    fireEvent.click(screen.getByRole('button', { name: '规模项目' }));
    expect(onOpen).toHaveBeenCalledWith('规模项目');
    expect(container.querySelector('.submarket-project-grid')).toHaveAttribute('data-compact');
    expect(loadPhoto).not.toHaveBeenCalled();
    rerender(<SubmarketRepresentativeProjects {...projects} />);
    await waitFor(() => expect(loadPhoto).toHaveBeenCalledWith('规模项目', photoId, expect.any(AbortSignal), 'preview', expect.anything()));
    expect(await screen.findByRole('img', { name: '规模项目实景' })).toBeVisible();
    const preview = screen.getByRole('img', { name: '规模项目实景' });
    const readingContext = loadPhoto.mock.calls[0][4];
    loadPhoto.mockResolvedValueOnce({ url: 'https://example.com/original.jpg' });
    fireEvent.error(preview);
    await waitFor(() => expect(loadPhoto).toHaveBeenCalledWith('规模项目', photoId, expect.any(AbortSignal), 'original', readingContext));
    const original = await screen.findByRole('img', { name: '规模项目实景' });
    expect(original).toHaveAttribute('src', 'https://example.com/original.jpg');
    fireEvent.error(original);
    expect(screen.queryByRole('img', { name: '规模项目实景' })).not.toBeInTheDocument();
    const refs = screen.getAllByText('商圈环境参考');
    expect(refs).toHaveLength(2);
    const refSrcs = refs.map(caption => caption.closest('figure')?.querySelector('img')?.src ?? '');
    for (const src of refSrcs) expect(src).toMatch(/beijing-submarkets\/.*(?:wangjing|jiuxianqiao)/);
    expect(new Set(refSrcs).size).toBe(2);
    expect(screen.queryByRole('button', { name: '收起图片' })).not.toBeInTheDocument();
    expect(loadPhoto).toHaveBeenCalledTimes(2);
  });

  it('displays licensed building photos with compact hyperlinked author credits and distinct Dongcheng references for photo-less buildings', async () => {
    loadPhoto.mockReset();
    const licensedPhotoId = 'f1b7298e-b831-5946-89e9-58f9e3bc10b0';
    const minmetals = {
      ...building('334cbbeb-ab66-4233-b4e2-8e1f927df843', 'A', [metric(56_000, 275)], { name: '五矿广场', submarket: '东城商务区' }),
      photos: [{ id: licensedPhotoId, caption: '五矿广场建筑群外观及街景' }],
    };
    const cinda = building('c3a22c0d-d654-408a-bd77-609ee4eb9193', 'P', [metric(138_444, 293.33)], { name: '信达中心', submarket: '东城商务区' });
    const oriental = building('6e996a64-7a22-4cd6-b435-1e0433555c99', 'A', [metric(100_000, 260)], { name: '东方广场东区', submarket: '东城商务区' });
    loadPhoto.mockResolvedValueOnce({
      url: 'https://photos.example.com/minmetals.jpg',
      source_url: 'https://commons.wikimedia.org/wiki/File:Minmetals_Plaza_(20230419093638).jpg',
      source_name: 'Wikimedia Commons／N509FZ',
      attribution_text: 'N509FZ / Wikimedia Commons / CC BY-SA 4.0',
      license_url: 'https://creativecommons.org/licenses/by-sa/4.0/',
    });
    const onOpen = vi.fn();
    render(<SubmarketRepresentativeProjects buildings={[cinda, minmetals, oriental]} submarket="东城商务区" onOpen={onOpen} />);

    expect(await screen.findByRole('img', { name: '五矿广场实景' })).toBeVisible();
    const minmetalsCard = within(screen.getByRole('button', { name: '五矿广场' }).closest('li')!);
    const authorLink = minmetalsCard.getByRole('link', { name: 'N509FZ' });
    expect(authorLink).toHaveAttribute('href', 'https://commons.wikimedia.org/wiki/File:Minmetals_Plaza_(20230419093638).jpg');
    expect(authorLink).toHaveAttribute('rel', 'noopener noreferrer');
    const licenseLink = minmetalsCard.getByRole('link', { name: 'CC BY-SA 4.0' });
    expect(licenseLink).toHaveAttribute('href', 'https://creativecommons.org/licenses/by-sa/4.0/');
    expect(minmetalsCard.queryByText(/Wikimedia Commons|来源：|商圈环境参考/)).not.toBeInTheDocument();

    fireEvent.click(authorLink);
    expect(onOpen).not.toHaveBeenCalled();

    const refImages = screen.getAllByText('商圈环境参考').map(node => node.closest('figure')?.querySelector('img')?.getAttribute('src'));
    expect(refImages).toHaveLength(2);
    expect(refImages[0]).toMatch(/beijing-submarkets\/.*dong/);
    expect(refImages[1]).toMatch(/beijing-submarkets\/.*dong/);
    expect(refImages[0]).not.toBe(refImages[1]);
  });
});
