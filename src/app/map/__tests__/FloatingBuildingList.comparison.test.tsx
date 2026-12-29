vi.mock('@/src/utils/criticalExport', () => ({ authorizeCriticalExport: vi.fn().mockResolvedValue(undefined) }));
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SearchBar } from '@/src/components/SearchBar';
import { PitchHandoffProvider, readPitchHandoff } from '@/src/components/pitch-shared/PitchHandoffLink';
import FloatingBuildingList from '../components/FloatingBuildingList';

const exports = vi.hoisted(() => ({ download: vi.fn(), isDemo: false }));
vi.mock('@/src/components/demo', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/src/components/demo')>(),
  useIsDemo: () => exports.isDemo,
}));
vi.mock('../components/buildingComparisonExport', () => ({
  downloadBuildingComparisonPng: exports.download,
}));
vi.mock('@/src/utils/audit', () => ({ logAction: vi.fn() }));
vi.mock('../components/BuildingBasicCard', () => ({
  BuildingBasicCard: ({ building }: { building: { name: string } }) => <div>{building.name}资料卡片</div>,
}));

const ALL = Array.from({ length: 60 }, (_, index) => ({
  id: 'b' + index, name: '项目' + String(index).padStart(2, '0'), district: '朝阳区',
  _dataType: 'existing', metrics: [],
}));

function Fixture() {
  const [term, setTerm] = React.useState('');
  const [selected, setSelected] = React.useState<typeof ALL>([]);
  const filtered = ALL.filter(building => building.name.includes(term));
  const changeSelection = (buildings: typeof ALL, checked: boolean) => {
    setSelected(previous => {
      const next = new Map(previous.map(building => [building.id, building]));
      for (const building of buildings) {
        if (checked) next.set(building.id, building);
        else next.delete(building.id);
      }
      return Array.from(next.values());
    });
  };
  return (
    <>
      <SearchBar inputLabel="搜索地图项目" debounceMs={0} value={term} onChange={setTerm} onSearch={vi.fn()} />
      <FloatingBuildingList buildings={filtered} onClose={vi.fn()}
        selectedComparisonBuildings={selected} onComparisonSelectionChange={changeSelection} />
    </>
  );
}

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
  exports.download.mockReset();
  exports.download.mockResolvedValue(undefined);
  exports.isDemo = false;
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('floating map building list comparison', () => {
  it('keeps the map search input focused through list result updates and Chinese composition', () => {
    render(<Fixture />);
    const search = screen.getByRole('searchbox', { name: '搜索地图项目' }) as HTMLInputElement;
    search.focus();
    fireEvent.change(search, { target: { value: '项' } });
    expect(document.activeElement).toBe(search);
    fireEvent.change(search, { target: { value: '项目' } });
    expect(document.activeElement).toBe(search);
    search.setSelectionRange(1, 1);
    expect(search.selectionStart).toBe(1);
    fireEvent.compositionStart(search);
    fireEvent.change(search, { target: { value: '项目0' } });
    fireEvent.compositionEnd(search, { data: '0' });
    expect(document.activeElement).toBe(search);
    expect(search.value).toBe('项目0');
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  });

  it('keeps selected buildings while switching list modes and filtering without losing unchecked rows', async () => {
    render(<Fixture />);
    fireEvent.click(screen.getByRole('button', { name: '选择项目' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '选择项目00' }));
    expect(screen.getByText('已选 1 栋')).toBeInTheDocument();
    fireEvent.click(screen.getByText('更多'));
    fireEvent.click(await screen.findByRole('button', { name: '详情' }));
    expect(screen.getByRole('checkbox', { name: '选择项目00' })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: '全选当前结果' }));
    expect(screen.getByText('已选 60 栋')).toBeInTheDocument();
    const search = screen.getByRole('searchbox', { name: '搜索地图项目' });
    fireEvent.change(search, { target: { value: '项目59' } });
    expect(screen.getByText('已选 60 栋')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: '选择项目59' })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: '移除结果外已选项目（59）' }));
    expect(screen.getByText('已选 1 栋')).toBeVisible();
    expect(screen.getByRole('checkbox', { name: '选择项目59' })).toBeChecked();
  });

  it('disables PNG export before opening the export dialog in simulation', () => {
    sessionStorage.setItem('__impersonation_state', JSON.stringify({ targetUserId: 'staff', sessionId: 'simulation' }));
    try {
      render(<Fixture />);
      fireEvent.click(screen.getByRole('button', { name: '选择项目' }));
      fireEvent.click(screen.getByRole('checkbox', { name: '选择项目00' }));
      const button = screen.getByRole('button', { name: '模拟期间不可导出对比图' });
      expect(button).toBeDisabled();
      fireEvent.click(button);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(exports.download).not.toHaveBeenCalled();
    } finally { sessionStorage.removeItem('__impersonation_state'); }
  });

  it('downloads only chosen buildings with the user-selected B layout', async () => {
    render(<Fixture />);
    fireEvent.click(screen.getByRole('button', { name: '选择项目' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '选择项目00' }));
    fireEvent.click(screen.getByRole('button', { name: '导出对比图 PNG' }));
    fireEvent.click(screen.getByRole('button', { name: '每栋楼一列' }));
    fireEvent.click(screen.getByRole('button', { name: '下载 PNG' }));
    await waitFor(() => expect(exports.download).toHaveBeenCalledWith([ALL[0]], 'columns', undefined));
  });

  it('explains the demo export limit only when requested without opening the export dialog', () => {
    exports.isDemo = true;
    render(<Fixture />);
    fireEvent.click(screen.getByRole('button', { name: '选择项目' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '选择项目00' }));
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    fireEvent.click(screen.getByRole('button', { name: '导出对比图 PNG' }));
    expect(screen.getByRole('status')).toHaveTextContent('演示账号暂不支持导出');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(exports.download).not.toHaveBeenCalled();
  });

  it('carries an agreed formal quarter with the real selection and leaves mixed periods for review', () => {
    const buildings = [3, 3, 2].map((quarter, index) => ({
      id: `11111111-1111-4111-8111-11111111111${index}`, name: `楼宇${index}`,
      metrics: [
        { record_year: 2026, record_quarter: 4, is_locked: true, is_draft: true },
        { record_year: 2026, record_quarter: quarter, is_locked: true, is_draft: false },
      ],
    }));
    function Selection() {
      const [selected, setSelected] = React.useState<typeof buildings>([]);
      return <PitchHandoffProvider enabled>
        <FloatingBuildingList buildings={buildings} onClose={vi.fn()} selectedComparisonBuildings={selected}
          onComparisonSelectionChange={(items, checked) => setSelected(current => checked
            ? [...current, ...items] : current.filter(item => !items.some(other => other.id === item.id)))} />
      </PitchHandoffProvider>;
    }
    render(<Selection />);
    fireEvent.click(screen.getByRole('button', { name: '选择项目' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '选择楼宇0' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '选择楼宇1' }));
    const href = () => screen.getByRole('link', { name: '将所选楼宇加入 Pitch' }).getAttribute('href')!;
    const handoff = () => readPitchHandoff(new URL(href(), window.location.origin).hash);
    expect(handoff()).toEqual({ source: { kind: 'buildings', buildingIds: buildings.slice(0, 2).map(building => building.id) },
      period: '2026-Q3' });
    fireEvent.click(screen.getByRole('checkbox', { name: '选择楼宇2' }));
    expect(handoff()).toEqual({ source: { kind: 'buildings', buildingIds: buildings.map(building => building.id) } });
  });
});

it('opens comparison with the active stock project and the other checked stock projects', () => {
  const selected = [ALL[0], { ...ALL[1], _dataType: 'future' }, ALL[2], ALL[3]];
  const request = vi.fn();
  window.addEventListener('map-building-compare-request', request);
  try {
    render(<FloatingBuildingList buildings={selected} onClose={vi.fn()} targetBuildingId={ALL[2].id}
      selectedComparisonBuildings={selected} onComparisonSelectionChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '选择项目（4）' }));
    fireEvent.click(screen.getByRole('button', { name: '楼宇对比' }));
    expect(request.mock.calls[0][0].detail).toMatchObject({
      buildingId: ALL[2].id, competitorIds: [ALL[0].id, ALL[3].id],
    });
  } finally {
    window.removeEventListener('map-building-compare-request', request);
  }
});

it('counts the first 20 stock projects for handoff and responds to a future-only attempt', () => {
  const stock = ALL.slice(0, 21).map((building, i) => ({
    ...building, id: `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`,
  }));
  const future = { ...ALL[22], _dataType: 'future' };
  const view = (selected: typeof stock) => <PitchHandoffProvider enabled>
    <FloatingBuildingList buildings={[future, ...stock]} selectedComparisonBuildings={selected}
      onClose={vi.fn()} onComparisonSelectionChange={vi.fn()} />
  </PitchHandoffProvider>;
  const { rerender } = render(view([future, ...stock]));
  fireEvent.click(screen.getByRole('button', { name: '选择项目（22）' }));
  const pitchLink = screen.getByRole('link', { name: '加入 Pitch（20 栋存量楼宇）' });
  expect(pitchLink).toHaveTextContent('加入 Pitch（20 栋）');
  expect(pitchLink).toHaveAccessibleDescription('仅带入前 20 栋存量楼宇，不含未来供应。');
  const href = pitchLink.getAttribute('href')!;
  expect(readPitchHandoff(new URL(href, window.location.origin).hash)?.source).toEqual({
    kind: 'buildings', buildingIds: stock.slice(0, 20).map(building => building.id),
  });
  rerender(view(stock));
  expect(screen.getByRole('link', { name: '加入 Pitch（20 栋存量楼宇）' }))
    .toHaveAccessibleDescription('仅带入前 20 栋存量楼宇。');
  rerender(view([future, ...stock.slice(0, 20)]));
  expect(screen.getByRole('link', { name: '加入 Pitch（20 栋存量楼宇）' }))
    .toHaveAccessibleDescription('仅带入存量楼宇，不含未来供应。');
  rerender(view(stock.slice(0, 20)));
  expect(screen.getByRole('link', { name: '将所选楼宇加入 Pitch' })).not.toHaveAccessibleDescription();
  expect(screen.queryByText(/仅带入/)).not.toBeInTheDocument();
  rerender(view([future]));
  expect(screen.getByRole('status')).toBeEmptyDOMElement();
  fireEvent.click(screen.getByRole('button', { name: '加入 Pitch' }));
  expect(screen.getByRole('status')).toHaveTextContent('请选择存量楼宇加入 Pitch');
  expect(screen.queryByRole('link', { name: /加入 Pitch/ })).not.toBeInTheDocument();
});

vi.mock('@/src/lib/system-config/client', async original => ({
  ...await original<typeof import('@/src/lib/system-config/client')>(),
  usePermissionContext: () => adminPermissions,
}));
import { adminPermissions } from '@/src/lib/permissions/testing';
