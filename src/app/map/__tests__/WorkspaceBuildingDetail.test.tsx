import * as React from 'react';
import { readFileSync } from 'node:fs';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { WorkspaceBuildingDetail } from '../components/WorkspaceBuildingDetail';
import type { WorkspaceBuildingDetail as Detail } from '../workspace/buildingDetail';
import { WorkspacePanelContext } from '../components/WorkspacePanelHeader';
import { MapReadingContext } from '../workspace/continuity';
import { PitchHandoffProvider, readPitchHandoff } from '@/src/components/pitch-shared/PitchHandoffLink';

const base: Detail = { building: { id: 'stock-a', name: '甲楼', _dataType: 'existing', submarket: 'CBD', location_lng: null, location_lat: null, metrics: [], owner: '业主' }, metric: null, photos: [], canEdit: false, isDemo: false, overrides: {} };
const actions = () => ({ onClose: vi.fn(), onAction: vi.fn(), onDisposeTrend: vi.fn() });
it('keeps the photo trigger bound after a same-project parent render', () => {
  const detail = { ...base, canEdit: true, photos: [{ id: 'b04ed43e-bf3a-4d63-919e-c44d60d4fe75', caption: '楼宇外观' }] };
  const callbacks = actions();
  const view = render(<WorkspaceBuildingDetail detail={detail} {...callbacks} />);
  view.rerender(<WorkspaceBuildingDetail detail={{ ...detail }} {...callbacks} />);
  expect(screen.queryByText('商圈环境参考')).not.toBeInTheDocument();
  const trigger = view.container.querySelector<HTMLButtonElement>('[data-building-photo-trigger]')!;
  expect(trigger).not.toHaveAttribute('hidden');
  expect(view.container.querySelector('[data-building-photo-enlarge]')).toHaveAttribute('aria-label', '查看大图');
  expect(trigger).toHaveAttribute('aria-expanded', 'true');
  fireEvent.keyDown(view.container.querySelector('[data-building-photo-gallery]')!, { key: 'Escape' });
  expect(trigger).not.toHaveAttribute('hidden');
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(trigger);
  expect(trigger).toHaveAttribute('aria-expanded', 'true');
  expect(view.container.querySelector('[data-building-photo-gallery]')).not.toHaveAttribute('hidden');
  expect(screen.getByText('正在加载图片…')).toBeVisible();
});
it('preserves missing metrics as unknown and offers readable details without a false location', () => {
  const callbacks = actions();
  render(<WorkspaceBuildingDetail detail={base} {...callbacks} />);
  const metrics = document.querySelector('.workspace-building-metrics')!;
  expect(metrics).not.toHaveClass('workspace-building-facts');
  expect(Array.from(metrics.querySelectorAll('dt'), item => item.textContent)).toEqual(['净有效租金','空置率','统计面积']);
  expect(screen.getByRole('status')).toHaveTextContent('未提供有效坐标');
  expect(screen.getByText('商圈环境参考').closest('figure')?.querySelector('img')?.src).toContain('/beijing-submarkets/');
  expect(screen.getAllByText('未提供').length).toBeGreaterThanOrEqual(3);
  fireEvent.click(screen.getByRole('tab', { name: '行情' }));
  expect(screen.getByRole('button', { name: '周边项目对比' })).toBeDisabled();
  expect(document.querySelector('[data-map-action="building-ai"]')).toHaveAttribute('hidden');
  screen.getByRole('tabpanel').querySelectorAll('.workspace-business-action').forEach(row => {
    expect(row.querySelectorAll('svg')).toHaveLength(2);
  });
  expect(screen.queryByRole('button', { name: '编辑指标' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '季度趋势' }));
  expect(callbacks.onAction).toHaveBeenCalledWith('trend', expect.objectContaining({ onChange: expect.any(Function) }));
});
it('allows a target with floor-plan access to open the plan without enabling metric editing', () => {
  const id = '9ee3e3ff-4845-41a1-a78f-390c11b1917a';
  const detail = { ...base, building: { ...base.building, id }, canEdit: false };
  const view = render(<WorkspaceBuildingDetail detail={detail} canViewStackingPlan {...actions()} />);
  fireEvent.click(screen.getByRole('tab', { name: '行情' }));
  expect(screen.queryByRole('button', { name: '编辑指标' })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '成交与资料' }));
  expect(screen.getByRole('link', { name: 'Stacking Plan' })).toHaveAttribute('href', '/stacking-plan/' + id);
  view.rerender(<WorkspaceBuildingDetail detail={detail} canViewStackingPlan={false} {...actions()} />);
  expect(screen.queryByRole('link', { name: 'Stacking Plan' })).toBeNull();
});

it('retains stock business bridge identities, admin editing and the dedicated Stacking page', () => {
  const callbacks = actions();
  const id = '9ee3e3ff-4845-41a1-a78f-390c11b1917a';
  const { unmount } = render(<WorkspaceBuildingDetail detail={{ ...base, building: { ...base.building, id }, canEdit: true }} {...callbacks} />);
  fireEvent.click(screen.getByRole('tab', { name: '行情' }));
  fireEvent.click(screen.getByRole('button', { name: '编辑指标' }));
  expect(callbacks.onAction).toHaveBeenCalledWith('edit');
  expect(screen.getByRole('tabpanel').querySelectorAll('.workspace-primary-action')).toHaveLength(1);
  expect(screen.getByRole('button', { name: '季度趋势' })).toHaveClass('workspace-primary-action');
  expect(screen.getByRole('button', { name: '楼宇对比' })).toHaveAttribute('data-map-action', 'building-compare');
  fireEvent.click(screen.getByRole('tab', { name: '成交与资料' }));
  expect(screen.getByRole('button', { name: '关联成交' })).toHaveAttribute('data-map-action', 'related-leases');
  expect(screen.getByRole('tabpanel').querySelectorAll('.workspace-primary-action')).toHaveLength(1);
  expect(screen.getByRole('button', { name: '销控' })).toHaveClass('workspace-primary-action');
  expect(screen.getByRole('button', { name: '销控' })).toHaveAttribute('data-building-id', id);
  expect(screen.queryByRole('button', { name: /佣金/ })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Stacking Plan' })).toHaveAttribute('href', `/stacking-plan/${id}`);
  unmount();
  expect(callbacks.onDisposeTrend).toHaveBeenCalledOnce();
});
it('hands the current property and its formal quarter to Pitch from the building detail', () => {
  const id = '9ee3e3ff-4845-41a1-a78f-390c11b1917a';
  const metric: NonNullable<Detail['metric']> = { id, building_id: id, record_year: 2026, record_quarter: 2,
    is_locked: true, total_area: 10000, asking_rent: 100, management_fee: 20, face_rent: 110, rent_free_period: 1,
    net_effective_rent: 95, vacancy_rate: 15, vacant_area: 1500 };
  render(<PitchHandoffProvider enabled><WorkspaceBuildingDetail detail={{ ...base, building: { ...base.building, id }, metric }}
    {...actions()} /></PitchHandoffProvider>);
  fireEvent.click(screen.getByRole('tab', { name: '行情' }));
  expect(screen.getByText('2026 Q2 经营指标')).toBeVisible();
  const link = screen.getByRole('link', { name: '将楼宇概况加入 Pitch' });
  expect(link.querySelectorAll('svg')).toHaveLength(2);
  expect(readPitchHandoff(new URL(link.getAttribute('href')!, 'https://fixture.test').hash)).toEqual({
    source: { kind: 'buildings', buildingIds: [id] }, period: '2026-Q2',
  });
});
it('uses the linked master building for future materials and excludes stock-only actions', () => {
  render(<WorkspaceBuildingDetail detail={{ ...base, building: { ...base.building, id: 'future-row', _dataType: 'future', building_id: 'master' } }} {...actions()} />);
  fireEvent.click(screen.getByRole('tab', { name: '项目资料' }));
  expect(screen.getByRole('button', { name: '销控' })).toHaveAttribute('data-building-id', 'master');
  expect(screen.queryByRole('button', { name: '关联成交' })).not.toBeInTheDocument();
});
it('keeps demo identity and ownership masked and removes admin-only access', () => {
  render(<WorkspaceBuildingDetail detail={{ ...base, isDemo: true, canEdit: false }} {...actions()} />);
  expect(screen.queryByText('甲楼')).not.toBeInTheDocument();
  expect(screen.queryByText('业主')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: '行情' }));
  expect(screen.queryByRole('button', { name: '编辑指标' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: '成交与资料' }));
  expect(screen.queryByRole('link', { name: 'Stacking Plan' })).not.toBeInTheDocument();
});

it('keeps an opened trend confined to the market tab and restores it on return', () => {
  render(<WorkspaceBuildingDetail detail={base} {...actions()} />);
  fireEvent.click(screen.getByRole('tab', { name: '行情' }));
  fireEvent.click(screen.getByRole('button', { name: '季度趋势' }));
  const panel = document.getElementById('info-chart-panel')!;
  // Match the imperative controller opening its stable chart element.
  panel.style.display = 'block';
  expect(panel).toBeVisible();
  fireEvent.click(screen.getByRole('tab', { name: '成交与资料' }));
  expect(panel).not.toBeVisible();
  fireEvent.click(screen.getByRole('tab', { name: '行情' }));
  expect(panel).toBeVisible();
  expect(screen.getByRole('button', { name: '季度趋势' })).toHaveAttribute('aria-expanded', 'true');
});

it('restores the building reading tab and reports further reading state without changing facts', () => {
  const change = vi.fn();
  const { container } = render(<WorkspaceBuildingDetail detail={base} {...actions()} readingState={{ tab: 'materials', scrollTop: 90 }} onReadingChange={change} />);
  expect(screen.getByRole('tab', { name: '成交与资料' })).toHaveAttribute('aria-selected', 'true');
  const scroll = container.querySelector('.workspace-scroll') as HTMLElement;
  expect(scroll.scrollTop).toBe(90);
  fireEvent.click(screen.getByRole('tab', { name: '行情' }));
  expect(change).toHaveBeenLastCalledWith({ tab: 'market', scrollTop: 0, scrolls: { materials: 90 } });
});

it('does not pull a changed tab back to the previous restored scroll when content resizes', () => {
  let resize!: () => void;
  vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { resize = callback; } observe() {} disconnect() {} });
  try {
    const { container, unmount } = render(<MapReadingContext.Provider value={{}}><WorkspaceBuildingDetail detail={base} {...actions()} readingState={{ tab: 'materials', scrollTop: 90 }} /></MapReadingContext.Provider>);
    const scroll = container.querySelector('.workspace-scroll') as HTMLElement;
    expect(scroll.scrollTop).toBe(90);
    fireEvent.click(screen.getByRole('tab', { name: '行情' }));
    act(() => resize());
    expect(scroll.scrollTop).toBe(0);
    // Clicking the active tab should also preserve the current reading position.
    fireEvent.wheel(scroll); scroll.scrollTop = 45; fireEvent.scroll(scroll);
    fireEvent.click(screen.getByRole('tab', { name: '行情' }));
    act(() => resize());
    expect(scroll.scrollTop).toBe(45);
    unmount();
  } finally { vi.unstubAllGlobals(); }
});

it('shows missing text for empty and whitespace-only facts instead of blank rows', () => {
  const { container } = render(<WorkspaceBuildingDetail detail={{ ...base, building: { ...base.building,
    owner: '   ', property_management: '', leed_certification: '', completion_year: '',
  } }} {...actions()} />);
  const facts = [...container.querySelectorAll('.workspace-building-facts dd')];
  expect(facts.length).toBeGreaterThan(0);
  expect(facts.every(cell => Boolean(cell.textContent?.trim()))).toBe(true);
});

it('lets the reader reveal the complete long project name and resets expansion for another project', () => {
  const title = '中关村项目及楼座信息'.repeat(6);
  const callbacks = actions();
  const { rerender } = render(<WorkspaceBuildingDetail detail={{ ...base, building: { ...base.building, name: title } }} {...callbacks} />);
  const toggle = screen.getByRole('button', { name: title });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('heading', { name: title })).toBeVisible();
  const next = title + '第二项目';
  rerender(<WorkspaceBuildingDetail detail={{ ...base, building: { ...base.building, name: next } }} {...callbacks} />);
  expect(screen.getByRole('button', { name: next })).toHaveAttribute('aria-expanded', 'false');
});

it('restores each detail tab scroll independently and reopens a saved trend once', () => {
  const callbacks = actions();
  const change = vi.fn();
  const { container } = render(<WorkspaceBuildingDetail detail={base} {...callbacks} readingState={{ tab: 'market', scrollTop: 80, scrolls: { market: 80, overview: 140 }, trendOpen: true }} onReadingChange={change} />);
  expect(callbacks.onAction).toHaveBeenCalledExactlyOnceWith('trend', expect.objectContaining({ onChange: expect.any(Function) }));
  const scroll = container.querySelector('.workspace-scroll') as HTMLElement;
  expect(scroll.scrollTop).toBe(80);
  fireEvent.click(screen.getByRole('tab', { name: '概览' }));
  expect(scroll.scrollTop).toBe(140);
  scroll.scrollTop = 190; fireEvent.scroll(scroll);
  fireEvent.click(screen.getByRole('tab', { name: '行情' }));
  expect(scroll.scrollTop).toBe(80);
  expect(callbacks.onAction).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('tab', { name: '概览' }));
  expect(scroll.scrollTop).toBe(190);
});

it('does not replay a manually opened trend when a pane resize refreshes reading props', () => {
  const callbacks = actions(); const reading = { tab: 'market', scrollTop: 0, trendOpen: false };
  const view = render(<WorkspaceBuildingDetail detail={base} {...callbacks} readingState={reading} />);
  fireEvent.click(screen.getByRole('button', { name: '季度趋势' }));
  view.rerender(<WorkspaceBuildingDetail detail={base} {...callbacks} readingState={{ ...reading, trendOpen: true }} onAction={callbacks.onAction} />);
  expect(callbacks.onAction).toHaveBeenCalledExactlyOnceWith('trend', expect.objectContaining({ onChange: expect.any(Function) }));
});


it('keeps an excluded project readable while identifying its relation to the filter', () => {
  render(<WorkspaceBuildingDetail detail={base} {...actions()} outsideResults />);
  expect(screen.getByRole('region', { name: '甲楼楼宇详情' })).toBeVisible();
  expect(screen.getByText('当前项目不在筛选结果中，已保留详情供继续查阅。')).toHaveAttribute('role', 'status');
});

it('keeps future planning separate from stock market metrics and explains unavailable materials', () => {
  const future: Detail = {...base,building:{...base.building,id:'pending-row',_dataType:'future',status:'pending',total_area:80000},canEdit:true};
  render(<WorkspaceBuildingDetail detail={future} {...actions()} readingState={{tab:'market',scrollTop:300}} />);
  expect(screen.queryByRole('tab',{name:'行情'})).not.toBeInTheDocument();
  expect(screen.getByRole('tab',{name:'概览'})).toHaveAttribute('aria-selected','true');
  expect(screen.queryByText('净有效租金')).not.toBeInTheDocument();
  expect(screen.getByText('预计总体量')).toBeVisible();
  fireEvent.keyDown(screen.getByRole('tab',{name:'概览'}),{key:'ArrowLeft'});
  expect(screen.getByRole('tab',{name:'项目资料'})).toHaveFocus();
  expect(screen.getByRole('tab',{name:'项目资料'})).toHaveAttribute('aria-selected','true');
  expect(screen.queryByRole('button',{name:'编辑指标'})).not.toBeInTheDocument();
  expect(screen.getByText('待核实项目暂无关联原件')).toBeVisible();
  fireEvent.keyDown(screen.getByRole('tab',{name:'项目资料'}),{key:'ArrowRight'});
  expect(screen.getByRole('tab',{name:'概览'})).toHaveFocus();
  expect(screen.getByRole('tab',{name:'概览'})).toHaveAttribute('aria-selected','true');
});

it('passes saved trend context to the runtime and retains further changes for route return', () => {
  const callbacks=actions(),change=vi.fn();
  render(<WorkspaceBuildingDetail detail={base} {...callbacks} readingState={{tab:'market',scrollTop:80,trendOpen:true,trend:{metric:'vac',tableOpen:true}}} onReadingChange={change} />);
  const options=callbacks.onAction.mock.calls[0][1];
  expect(options.value).toEqual({metric:'vac',tableOpen:true});
  act(()=>options.onChange({metric:'rent',tableOpen:false}));
  expect(change).toHaveBeenLastCalledWith(expect.objectContaining({trend:{metric:'rent',tableOpen:false}}));
  fireEvent.click(screen.getByRole('tab',{name:'成交与资料'}));
  expect(change).toHaveBeenLastCalledWith(expect.objectContaining({trend:{metric:'rent',tableOpen:false},trendOpen:true,tab:'materials'}));
});

it('reserves restored trend geometry and applies tab reading after the new content layout', () => {
  const callbacks=actions();
  const {container}=render(<WorkspaceBuildingDetail detail={base} {...callbacks} readingState={{tab:'materials',scrollTop:0,scrolls:{market:200},trendOpen:true,trendHeight:640,trend:{metric:'vac',tableOpen:true}}} />);
  const scroller=container.querySelector('.workspace-scroll')!;
  let position=0;
  Object.defineProperty(scroller,'scrollTop',{configurable:true,get:()=>position,set:(value:number)=>{position=screen.getByRole('tab',{name:'行情'}).getAttribute('aria-selected')==='true'?value:0;}});
  fireEvent.click(screen.getByRole('tab',{name:'行情'}));
  expect(scroller.scrollTop).toBe(200);
  const host=document.getElementById('info-chart-panel')!.parentElement!;
  expect(host).toHaveStyle({minHeight:'640px'});
  expect(host).toHaveAttribute('aria-busy','true');
  act(()=>callbacks.onAction.mock.lastCall![1].onReady());
  expect(host.style.minHeight).toBe('');
  expect(host).not.toHaveAttribute('aria-busy');
});

vi.mock('@/src/lib/system-config/client', async original => ({
  ...await original<typeof import('@/src/lib/system-config/client')>(),
  usePermissionContext: () => adminPermissions,
}));
import { adminPermissions } from '@/src/lib/permissions/testing';

it('keeps mobile project controls and keyboard tabs available without an extra menu', () => {
  const callbacks = actions();
  const setMode = vi.fn();
  const detail = {...base, building:{...base.building, location_lat:39.9, location_lng:116.4}};
  render(<WorkspacePanelContext.Provider value={{compact:true, mode:'compact', setMode}}>
    <WorkspaceBuildingDetail detail={detail} {...callbacks} />
  </WorkspacePanelContext.Provider>);
  fireEvent.click(screen.getByRole('button',{name:'定位当前项目'}));
  expect(callbacks.onAction).toHaveBeenCalledWith('locate');
  fireEvent.click(screen.getByRole('button',{name:'全屏阅读工作区'}));
  expect(setMode).toHaveBeenCalledWith('full');
  fireEvent.click(screen.getByRole('button',{name:'展开到阅读高度'}));
  expect(setMode).toHaveBeenCalledWith('reading');
  fireEvent.keyDown(screen.getByRole('tab',{name:'概览'}), {key:'ArrowLeft'});
  expect(screen.getByRole('tab',{name:'成交与资料',selected:true})).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, {key:'ArrowRight'});
  expect(screen.getByRole('tab',{name:'概览',selected:true})).toHaveFocus();
  fireEvent.click(screen.getByRole('button',{name:'关闭楼宇详情'}));
  expect(callbacks.onClose).toHaveBeenCalledOnce();
});

it('reserves stable compact space while loading photos, collapses on load failure, and leaves the expanded view larger', () => {
  const style = document.createElement('style');
  style.textContent = readFileSync('src/app/map/components/workspace-building-detail.css', 'utf8');
  document.head.append(style);
  try {
    const detail = { ...base, photos: [{ id: 'b04ed43e-bf3a-4d63-919e-c44d60d4fe75', caption: '外观' }] };
    const view = render(<div className="map-workspace-layout"><WorkspaceBuildingDetail detail={detail} {...actions()} /></div>);
    const layout = view.container.firstElementChild!;
    const stage = layout.querySelector<HTMLElement>('.building-pilot-photo-stage')!;
    const image = stage.querySelector('img')!;
    const retry = stage.querySelector<HTMLButtonElement>('[data-building-photo-retry]')!;
    expect(image.hidden).toBe(true);
    expect(getComputedStyle(stage).maxHeight).toBe('188px');
    expect(getComputedStyle(stage).aspectRatio).toBe('16 / 9');
    retry.hidden = false;
    expect(getComputedStyle(stage).height).toBe('auto');
    expect(getComputedStyle(stage).aspectRatio).toBe('auto');
    retry.hidden = true;
    image.hidden = false;
    expect(getComputedStyle(stage).maxHeight).toBe('188px');
    expect(getComputedStyle(stage).aspectRatio).toBe('16 / 9');
    layout.setAttribute('data-expanded', 'true');
    expect(getComputedStyle(stage).maxHeight).toBe('420px');
    expect(getComputedStyle(stage).aspectRatio).toBe('16 / 10');
    retry.hidden = false;
    expect(getComputedStyle(stage).aspectRatio).toBe('auto');
    view.rerender(<div className="map-workspace-layout"><WorkspaceBuildingDetail detail={base} {...actions()} /></div>);
    layout.removeAttribute('data-expanded');
    expect(getComputedStyle(layout.querySelector('.workspace-detail-ref-photo img')!).maxHeight).toBe('188px');
  } finally {
    style.remove();
  }
});
