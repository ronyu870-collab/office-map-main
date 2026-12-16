import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompareReadSlice } from '@/src/lib/compareReadContract';

const state = vi.hoisted(() => ({ userId: 'viewer', audit:vi.fn(),photo:vi.fn(),push: vi.fn(), fetch: vi.fn(), search: '', token: '', onLayout: null as null | (() => void) }));
vi.mock('@/src/services/buildingPhotosClient', () => ({ loadStoredBuildingPhoto: state.photo }));
vi.mock('@/src/utils/audit',()=>({logAction:state.audit}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: state.push }), useSearchParams: () => new URLSearchParams(state.search) }));
vi.mock('@/src/services/mapDataClient', () => ({ fetchComparePayload: (_identity: unknown, slice?: CompareReadSlice) => state.fetch(slice) }));
vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: () => state.token
  ? { status: 'authenticated', session: { user: { id: state.userId }, role: 'viewer', session: { access_token: state.token } } }
  : { status: 'unauthenticated', session: null } }));
vi.mock('@/src/components/ErrorBoundary/PageErrorBoundary', () => ({ PageErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('../CompareHeader', async (importOriginal) => {
  const { CompareHeader } = await importOriginal<typeof import('../CompareHeader')>();
  return { CompareHeader: (props: React.ComponentProps<typeof CompareHeader>) => {
    React.useLayoutEffect(() => { state.onLayout?.(); });
    return <CompareHeader {...props} />;
  } };
});
import { invalidateCompareSnapshot } from '@/src/services/compareSnapshot';
import { PitchHandoffProvider, readPitchHandoff } from '@/src/components/pitch-shared/PitchHandoffLink';
import BuildingCompareWorkspace from '../BuildingCompareWorkspace';

const buildings = [{ id: 'target', name: 'Target', grade: 'A', submarket: 'CBD' }, ...Array.from({ length: 7 }, (_, i) => ({ id: `b${i}`, name: `Candidate ${i}`, grade: 'A', submarket: 'CBD' }))];
const catalogCalls = () => state.fetch.mock.calls.filter(([slice]) => slice?.scope === 'catalog');

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/compare');
  state.userId = 'viewer';
  state.search = 'buildingId=target&name=Target';
  state.token = 'synthetic-viewer-token';
  state.onLayout = null;
  state.fetch.mockImplementation(async (slice?: CompareReadSlice) => ({
    buildings: slice?.scope === 'selected' ? buildings.filter(row => slice.ids.includes(row.id)) : buildings,
    brochures: slice?.scope === 'catalog' ? [] : [{ building_id: 'b6', developer: '合成开发商', elevator_vip: 2 }],
  }));
});
afterEach(cleanup);

describe('building comparison mobile selection', () => {
  it('continues typing in comparison search while results change and retains the caret', async () => {
    render(<BuildingCompareWorkspace />);
    const toggle = screen.getByRole('button', { name: /选择项目与筛选/ });
    expect(await screen.findByText('3/5')).toBeVisible();
    fireEvent.click(toggle);
    const panel = within(document.getElementById(toggle.getAttribute('aria-controls')!)!);
    const input = panel.getByRole('textbox', { name: '搜索对比项目' }) as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: 'C' } });
    expect(panel.queryByRole('button', { name: /Target/ })).not.toBeInTheDocument();
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: 'Canddate 6' } });
    expect(panel.getByText('没有匹配项目')).toBeInTheDocument();
    expect(panel.getByRole('textbox', { name: '搜索对比项目' })).toBe(input);
    expect(input).toHaveFocus();
    input.setSelectionRange(4, 4);
    fireEvent.change(input, { target: { value: 'Candidate 6', selectionStart: 5, selectionEnd: 5 } });
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(5);
    expect(panel.getByRole('button', { name: /Candidate 6/ })).toBeInTheDocument();
    expect(panel.queryByRole('button', { name: /Candidate 0/ })).not.toBeInTheDocument();
  });


  it('opens the same selection state, filters candidates and restores focus when returning to results', async () => {
    render(<BuildingCompareWorkspace />);
    const toggle = screen.getByRole('button', { name: /选择项目与筛选/ });
    expect(await screen.findByText('3/5')).toBeVisible();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.change(screen.getByRole('textbox', { name: '搜索对比项目' }), { target: { value: 'Candidate 6' } });
    const panel = document.getElementById(toggle.getAttribute('aria-controls')!)!;
    expect(within(panel).queryByRole('button', { name: /Candidate 0/ })).not.toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: /Candidate 6/ }));
    fireEvent.click(screen.getByRole('button', { name: '查看对比结果' }));
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('4/5')).toBeVisible();
    expect(toggle).toHaveFocus();
    expect(within(screen.getByRole('main')).getByRole('columnheader', { name: /Candidate 6/ })).toBeInTheDocument();
    expect(catalogCalls()).toHaveLength(1);
  });
  it('preserves the target and five-competitor limit, and provides a keyboard-operable group toggle', async () => {
    render(<BuildingCompareWorkspace />);
    await screen.findByRole('button', { name: /Candidate 6/ });
    for (const i of [3, 4, 5, 6]) fireEvent.click(screen.getByRole('button', { name: new RegExp(`Candidate ${i}`) }));
    expect(screen.getByText('5/5')).toBeInTheDocument();
    const results = within(screen.getByRole('main'));
    expect(results.getAllByRole('columnheader')).toHaveLength(7);
    fireEvent.click(screen.getByRole('button', { name: /Target.*基准/ }));
    expect(results.getByRole('columnheader', { name: /Target/ })).toBeInTheDocument();
    const collapse = results.getByRole('button', { name: '收起项目定位' });
    fireEvent.click(collapse);
    expect(results.getByRole('button', { name: '展开项目定位' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps the three defaults when a candidate is clicked on the first available render', async () => {
    let clicked = false;
    state.onLayout = () => {
      const candidate = screen.queryByRole('button', { name: /Candidate 3/ });
      if (!candidate) return;
      state.onLayout = null;
      clicked = true;
      candidate.click();
    };
    render(<BuildingCompareWorkspace />);
    await screen.findByRole('button', { name: /Candidate 3/ });
    expect(clicked).toBe(true);
    expect(screen.getByText('4/5')).toBeInTheDocument();
    expect(within(screen.getByRole('main')).getAllByRole('columnheader')).toHaveLength(6);
  });

  it('changes the comparison target without requesting the same dataset again or hiding the table', async () => {
    const { rerender } = render(<BuildingCompareWorkspace />);
    const results = within(screen.getByRole('main'));
    await results.findByRole('columnheader', { name: /Target/ });
    for (const i of [3, 4]) fireEvent.click(screen.getByRole('button', { name: new RegExp(`Candidate ${i}`) }));
    state.search = 'buildingId=b6&name=Candidate+6';
    rerender(<BuildingCompareWorkspace />);
    expect(results.getByRole('columnheader', { name: /Candidate 6/ })).toBeInTheDocument();
    expect(results.getByRole('columnheader', { name: /Candidate 4/ })).toBeInTheDocument();
    expect(screen.getByText('5/5')).toBeInTheDocument();
    expect(catalogCalls()).toHaveLength(1);
  });

  it('keeps candidate name search usable while only the selected detail loads, and reads full facts only for advanced filters', async () => {
    let finishDetails!: (value: unknown) => void;
    let finishAdvanced!: (value: unknown) => void;
    state.fetch.mockImplementation(async (slice?: CompareReadSlice) => {
      if (slice?.scope === 'catalog') return { buildings, brochures: [] };
      if (slice?.scope === 'selected') return new Promise(resolve => { finishDetails = resolve; });
      return new Promise(resolve => { finishAdvanced = resolve; });
    });
    render(<BuildingCompareWorkspace />);
    const panel = screen.getByRole('complementary');
    const search = within(panel).getByRole('textbox', { name: '搜索对比项目' });
    await within(panel).findByRole('button', { name: /Candidate 6/ });
    await waitFor(() => expect(state.fetch.mock.calls.map(([slice]) => slice)).toEqual([{ scope: 'catalog' }, { scope: 'selected', ids: ['b0', 'b1', 'b2', 'target'] }]));
    expect(screen.getByText('正在读取所选楼宇详情…')).toBeInTheDocument();
    search.focus();
    fireEvent.change(search, { target: { value: 'Candidate' } });
    expect(within(panel).queryByRole('button', { name: /Target/ })).not.toBeInTheDocument();
    expect(search).toHaveFocus();
    await act(async () => finishDetails({ buildings: buildings.slice(0, 4), brochures: [] }));

    fireEvent.click(within(panel).getByRole('button', { name: '添加条件' }));
    expect(await within(panel).findByText('正在读取筛选所需的楼宇数据…')).toBeInTheDocument();
    expect(within(panel).queryByText('没有匹配项目')).not.toBeInTheDocument();
    await act(async () => finishAdvanced({ buildings, brochures: [{ building_id: 'b6', elevator_vip: 2 }] }));
    expect(within(panel).getByRole('button', { name: /Candidate 6/ })).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /Candidate 0/ })).not.toBeInTheDocument();
    expect(search).toHaveFocus();
    expect(state.fetch.mock.calls.filter(([slice]) => !slice)).toHaveLength(1);
  });

  it('labels the old read while refreshing and removes it immediately when the authenticated scope changes', async () => {
    const { rerender } = render(<BuildingCompareWorkspace />);
    await screen.findByRole('columnheader', { name: /Target/ });
    let finishOld!: (value: unknown) => void;
    state.fetch.mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }));
    act(() => invalidateCompareSnapshot());
    // The selected-detail read can legitimately expose a second live status.
    expect(screen.getByText('当前显示上次结果，联网时自动更新')).toHaveAttribute('role', 'status');
    state.fetch.mockResolvedValueOnce({ buildings: [{ id: 'target', name: 'Other account result' }], brochures: [] });
    state.token = 'another-synthetic-viewer-token';
    state.userId = 'other-viewer';
    rerender(<BuildingCompareWorkspace />);
    expect(screen.queryByRole('columnheader', { name: /^Target/ })).not.toBeInTheDocument();
    await screen.findByRole('columnheader', { name: /Other account result/ });
    await act(async () => finishOld({ buildings: [{ id: 'target', name: 'Old request' }], brochures: [] }));
    expect(screen.queryByRole('columnheader', { name: /Old request/ })).not.toBeInTheDocument();
    state.token = '';
    rerender(<BuildingCompareWorkspace />);
    expect(screen.queryByRole('columnheader', { name: /Other account result/ })).not.toBeInTheDocument();
  });

  it('clears the visible catalog when only the advanced read is denied and waits for a fresh catalog on retry', async () => {
    render(<BuildingCompareWorkspace />);
    await screen.findByRole('button', { name: /Candidate 6/ });
    state.fetch.mockRejectedValueOnce(Object.assign(new Error('权限已撤销'), { status: 403 }));
    fireEvent.click(screen.getByRole('button', { name: '添加条件' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('权限已撤销');
    expect(screen.queryByRole('button', { name: '删除筛选条件' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: /Target/ })).not.toBeInTheDocument();

    let finishCatalog!: (value: unknown) => void;
    state.fetch.mockImplementationOnce(() => new Promise(resolve => { finishCatalog = resolve; }));
    fireEvent.click(within(alert).getByRole('button', { name: '重试' }));
    expect(screen.queryByRole('columnheader', { name: /Target/ })).not.toBeInTheDocument();
    await act(async () => finishCatalog({ buildings, brochures: [] }));
    expect(await screen.findByRole('columnheader', { name: /Target/ })).toBeInTheDocument();
  });
});

it('records the completed comparison selection after data is ready without search keystrokes',async()=>{
 render(<BuildingCompareWorkspace/>);
 await waitFor(()=>expect(state.audit).toHaveBeenCalledWith(undefined,'VIEW_BUILDING_COMPARISON',expect.objectContaining({building_ids:expect.arrayContaining(['target']),observation:'comparison_displayed'})));
 state.audit.mockClear();fireEvent.click(screen.getByRole('button',{name:/选择项目与筛选/}));
 fireEvent.change(screen.getByRole('textbox',{name:'搜索对比项目'}),{target:{value:'未选择项目'}});
 await new Promise(resolve=>setTimeout(resolve,350));expect(state.audit).not.toHaveBeenCalled();
});

describe('comparison regressions', () => {
  it('uses the URL shortlist for the table and hands its current selection to Pitch', async () => {
    const [target, first, second] = [1, 2, 3].map(n => `11111111-1111-4111-8111-11111111111${n}`);
    const list = [target, first, second].map((id, i) => ({ id, name: `楼宇${i}`, grade: 'A',
      building_metrics: [{ record_year: 2026, record_quarter: i === 2 ? 2 : 3 }] }));
    state.search = new URLSearchParams({ buildingId: target, competitors: second, returnTo: '/search?q=楼宇' }).toString();
    window.history.replaceState(null, '', `/compare?${state.search}`);
    state.fetch.mockImplementation(async (slice?: CompareReadSlice) => ({
      buildings: slice?.scope === 'selected' ? list.filter(row => slice.ids.includes(row.id)) : list,
      brochures: [],
    }));
    const compare = () => <PitchHandoffProvider enabled><BuildingCompareWorkspace /></PitchHandoffProvider>;
    const view = render(compare());
    expect(await screen.findByText('1/5')).toBeVisible();
    expect(screen.getByRole('link', { name: '返回搜索' })).toHaveAttribute('href', '/search?q=楼宇');
    const main = within(screen.getByRole('main'));
    expect(main.queryByRole('columnheader', { name: /楼宇1/ })).not.toBeInTheDocument();
    const pitchIds = () => readPitchHandoff(new URL(screen.getByRole('link', { name: '加入 Pitch' }).getAttribute('href')!, window.location.href).hash)?.source;
    await waitFor(() => expect(pitchIds()).toMatchObject({ kind: 'buildings', buildingIds: [target, second],
      comparison: { targetId: target, periods: ['2026-Q3', '2026-Q2'], fields: expect.arrayContaining(['elevator_vip']) } }));
    fireEvent.click(screen.getByRole('button', { name: '收起电梯与停车' }));
    expect(pitchIds()).toMatchObject({ comparison: { fields: expect.not.arrayContaining(['elevator_vip']) } });
    fireEvent.click(screen.getByRole('button', { name: /楼宇1/ }));
    await waitFor(() => expect(pitchIds()).toMatchObject({ kind: 'buildings', buildingIds: [target, first, second],
      comparison: { targetId: target, periods: ['2026-Q3', '2026-Q3', '2026-Q2'] } }));
    expect(new URL(window.location.href).searchParams.get('competitors')).toBe(`${second},${first}`);
    view.unmount();
    state.search = window.location.search;
    const refreshed = render(compare());
    expect(await screen.findByText('2/5')).toBeVisible();
    state.search = `buildingId=${target}&competitors=`;
    refreshed.rerender(compare());
    expect(screen.getByText('0/5')).toBeVisible();
  });

  it('restores competitors, filters and display toggles after renewal and refresh within the same scope', async () => {
    const view = render(<BuildingCompareWorkspace />);
    const main = within(screen.getByRole('main'));
    await main.findByRole('columnheader', { name: /Candidate 0/ });
    fireEvent.click(screen.getByRole('button', { name: /Candidate 0/ }));
    fireEvent.click(main.getByRole('checkbox', { name: '仅看差异' }));
    fireEvent.click(main.getByRole('checkbox', { name: '隐藏空指标' }));
    fireEvent.click(screen.getByRole('button', { name: '添加条件' }));
    await screen.findByRole('button', { name: /Candidate 6/ });
    state.token = 'renewed-token';
    view.rerender(<BuildingCompareWorkspace />);
    expect(within(screen.getByRole('main')).getByRole('checkbox', { name: '仅看差异' })).toBeChecked();
    view.unmount();
    const refreshed = render(<BuildingCompareWorkspace />);
    await screen.findByRole('columnheader', { name: /Target/ });
    expect(screen.queryByRole('columnheader', { name: /Candidate 0/ })).not.toBeInTheDocument();
    expect(screen.getByText('VIP 梯 大于等于 1 台')).toBeVisible();
    expect(screen.getByRole('checkbox', { name: '仅看差异' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: '隐藏空指标' })).toBeChecked();
    state.userId = 'another-user';
    refreshed.rerender(<BuildingCompareWorkspace />);
    expect(await screen.findByRole('columnheader', { name: /Candidate 0/ })).toBeVisible();
    expect(screen.queryByText('VIP 梯 大于等于 1 台')).not.toBeInTheDocument();
  });

  it('validates reversed numeric and date ranges and labels an accepted range with its unit', async () => {
    render(<BuildingCompareWorkspace />);
    await screen.findByRole('button', { name: /Candidate 6/ });
    const add = screen.getByRole('button', { name: '添加条件' });
    const operator = screen.getByLabelText('筛选关系');
    const lower = screen.getByLabelText('筛选数值或关键词');
    fireEvent.change(operator, { target: { value: 'between' } });
    fireEvent.change(lower, { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('筛选上限'), { target: { value: '2' } });
    fireEvent.click(add);
    expect(screen.getByRole('alert')).toHaveTextContent('下限不能大于上限');
    expect(state.fetch.mock.calls.filter(([slice]) => !slice)).toHaveLength(0);
    fireEvent.change(lower, { target: { value: '1' } });
    fireEvent.click(add);
    expect(screen.getByText('VIP 梯 区间 1–2 台')).toBeVisible();
    fireEvent.change(screen.getByLabelText('筛选指标'), { target: { value: 'completion_date' } });
    fireEvent.change(operator, { target: { value: 'between' } });
    fireEvent.change(screen.getByLabelText('筛选数值或关键词'), { target: { value: '2026-09-01' } });
    fireEvent.change(screen.getByLabelText('筛选上限'), { target: { value: '2026-08-01' } });
    fireEvent.click(add);
    expect(screen.getByRole('alert')).toHaveTextContent('起始日期不能晚于结束日期');
    expect(screen.getByRole('button', { name: '删除筛选条件' })).toHaveClass('min-h-11', 'min-w-11');
  });

  it('shows one shared quarter and retains column dates when quarters differ or are missing', async () => {
    state.search += '&competitors=b0,b1';
    state.fetch.mockImplementation(async (slice?: CompareReadSlice) => ({
      buildings: slice?.scope === 'selected' ? buildings.filter(row => slice.ids.includes(row.id)).map(row => ({
        ...row, building_metrics: row.id === 'b2' ? [] : [{ record_year: 2026, record_quarter: row.id === 'b0' ? 2 : 1 }],
      })) : buildings,
      brochures: [],
    }));
    render(<BuildingCompareWorkspace />);
    const targetColumn = within(await screen.findByRole('columnheader', { name: /Target/ }));
    await targetColumn.findByText('数据期 2026 Q1');
    expect(within(screen.getByRole('columnheader', { name: /Candidate 0/ })).getByText('数据期 2026 Q2')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Candidate 0/ }));
    await waitFor(() => expect(screen.getAllByText('数据期 2026 Q1')).toHaveLength(1));
    expect(within(screen.getByRole('table')).queryByText(/数据期/)).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /Candidate 1/ })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Candidate 2/ }));
    const undated = within(screen.getByRole('columnheader', { name: /Candidate 2/ }));
    expect(await undated.findByText('数据期 —')).toBeVisible();
    expect(targetColumn.getByText('数据期 2026 Q1')).toBeVisible();
  });

  it('explains the competitor limit, keeps the target fixed and restores a table with zero visible metrics', async () => {
    state.search += '&competitors=';
    render(<BuildingCompareWorkspace />);
    await screen.findByRole('columnheader', { name: /Target/ });
    const diff = screen.getByRole('checkbox', { name: '仅看差异' });
    expect(diff).toBeDisabled();
    expect(screen.getByRole('button', { name: /Target.*基准/ })).toBeDisabled();
    expect(screen.getByRole('status', { name: '竞品选择提示' })).toBeEmptyDOMElement();
    for (let i = 0; i < 6; i++) fireEvent.click(screen.getByRole('button', { name: new RegExp(`Candidate ${i}`) }));
    expect(screen.getByRole('status', { name: '竞品选择提示' })).toHaveTextContent('最多选择 5 个竞品');
    for (let i = 1; i < 5; i++) fireEvent.click(screen.getByRole('button', { name: new RegExp(`Candidate ${i}`) }));
    await waitFor(() => expect(screen.queryByText('正在读取所选楼宇详情…')).not.toBeInTheDocument());
    fireEvent.click(diff);
    fireEvent.click(screen.getByRole('checkbox', { name: '隐藏空指标' }));
    // Names differ by definition, so collapse the remaining category to leave zero visible indicators.
    fireEvent.click(screen.getByRole('button', { name: '收起项目定位' }));
    fireEvent.click(screen.getByRole('button', { name: '恢复全部指标' }));
    expect(diff).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: '隐藏空指标' })).not.toBeChecked();
    expect(screen.getByText('净有效租金')).toBeVisible();
  });
});


it('shows the authorized building photo attribution, source and licence with safe external links', async () => {
  const photo = { id: 'b04ed43e-bf3a-4d63-919e-c44d60d4fe75', caption: '楼宇外观' };
  const source = 'https://photos.example.com/original';
  const license = 'https://photos.example.com/license';
  state.photo.mockResolvedValueOnce({
    url: 'https://photos.example.com/office.webp', source_url: source, source_name: '影像来源',
    attribution_text: '摄影者署名', license_url: license,
  });
  state.fetch.mockImplementation(async (slice?: CompareReadSlice) => ({
    buildings: slice?.scope === 'selected' ? buildings.filter(row => slice.ids.includes(row.id))
      .map(row => row.id === 'target' ? { ...row, photos: [photo] } : row) : buildings,
    brochures: [],
  }));
  render(<BuildingCompareWorkspace />);
  const image = await screen.findByRole('img', { name: photo.caption });
  const figure = within(image.closest('figure')!);
  expect(figure.getByRole('link', { name: '摄影者署名' })).toHaveAttribute('href', source);
  const link = figure.getByRole('link', { name: '许可' });
  expect(link).toHaveAttribute('href', license);
  expect(link).toHaveAttribute('target', '_blank');
  expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  const column = within(image.closest('th')!);
  fireEvent.error(image);
  const reference = column.getByText('商圈环境参考').closest('figure')?.querySelector('img');
  expect(reference?.getAttribute('src')).toMatch(/colliers-media-library\/beijing-submarkets\/.*cbd/);
  expect(column.queryByRole('link', { name: '许可' })).not.toBeInTheDocument();
});

vi.mock('@/src/lib/system-config/client', async original => ({
  ...await original<typeof import('@/src/lib/system-config/client')>(),
  usePermissionContext: () => adminPermissions,
}));
import { adminPermissions } from '@/src/lib/permissions/testing';
