import * as workbook from '@/src/hooks/useDraftWorkbook';
import { draftStore } from '@/src/lib/drafts/localStore';
import { DraftError } from '@/src/lib/drafts/api';
import * as attachments from '@/src/hooks/useDraftAttachments';
import { draftIdentity, draftKey } from '@/src/lib/drafts/identity';
import { buildStackingImportTemplate } from '@/src/lib/stacking-plan/initializationExcel';
import { workbookBytes } from '@/src/lib/excel';
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { StackingPlanInitialization } from '../StackingPlanInitialization';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postcss from 'postcss';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StackingPlanWorkspace } from '../StackingPlanWorkspace';
import styles from '../StackingPlanWorkspace.module.css';
import { PitchHandoffProvider, readPitchHandoff } from '@/src/components/pitch-shared/PitchHandoffLink';

const mocks = vi.hoisted(() => ({
  useAppSession: vi.fn(),
  simulation: vi.fn(),
  getSessionFast: vi.fn(),
  withImpersonationHeaders: vi.fn(),
}));
vi.mock('@/src/contexts/ImpersonationContext', () => ({ useImpersonation: mocks.simulation }));
vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: mocks.useAppSession }));
vi.mock('@/src/services/Auth', () => ({ getSessionFast: mocks.getSessionFast }));
vi.mock('@/src/services/impersonationHeaders', () => ({ withImpersonationHeaders: mocks.withImpersonationHeaders, getImpersonationTargetUserId: () => null, isImpersonationReadOnly: () => false }));

const BUILDING_ID = '9ee3e3ff-4845-41a1-a78f-390c11b1917a';
const floorA = '00000000-0000-4000-8000-000000000001';
const floorB = '00000000-0000-4000-8000-000000000002';
const unitA = '00000000-0000-4000-8000-000000000003';
const unitB = '00000000-0000-4000-8000-000000000004';
const fixture = {
  building: { id: BUILDING_ID, name: '霄云路33号' },
  towers: [{ id: 'tower-A', code: 'A', display_name: 'A 座' }, { id: 'tower-B', code: 'B', display_name: 'B 座' }],
  floors: [
    { id: floorA, tower_id: 'tower-A', floor_code: '5', level_order: 5, floor_area_sqm: 1716.47, zone: '低区', use_type: 'office' },
    { id: floorB, tower_id: 'tower-A', floor_code: '4', level_order: 4, floor_area_sqm: 1716.47, zone: '低区', use_type: 'office' },
  ],
  spaces: [
    { id: unitA, floor_id: floorA, unit_code: '整层', occupancy_status: 'occupied', tenant_name: '奥迪', area_sqm: 1716.47, lease_steps: [], notes: '尚未审核', verification_status: 'source_unverified', revision: 1, source_id: 'image' },
    { id: unitB, floor_id: floorB, unit_code: '整层', occupancy_status: 'vacant', tenant_name: null, area_sqm: 1716.47, lease_steps: [], notes: '', verification_status: 'source_unverified', revision: 1, source_id: 'image' },
  ],
  sources: [{ id: 'image', title: '用户上传截图', source_as_of: '2026-11-18', as_of_kind: 'source_data_as_of', review_state: 'date_confirmed', source_note: null }],
  basis: 'source_snapshot_unverified',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.simulation.mockReturnValue({});
  mocks.useAppSession.mockReturnValue({ status: 'authenticated', session: { role: 'admin' } });
  mocks.getSessionFast.mockResolvedValue({ session: { access_token: 'test-token' }, role: 'admin' });
  mocks.withImpersonationHeaders.mockImplementation((headers: HeadersInit) => new Headers(headers));
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => fixture })));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('allows page panning from both horizontally scrollable unit tracks', () => {
  const sheet = postcss.parse(readFileSync(resolve('src/components/stacking-plan/StackingPlanWorkspace.module.css'), 'utf8'));
  for (const track of ['.units', '.miniUnits']) {
    const overflow: string[] = [];
    sheet.walkRules(rule => {
      if (!rule.selectors.includes(track)) return;
      rule.walkDecls('overflow-x', decl => { overflow.push(decl.value); });
      rule.walkDecls('touch-action', decl => {
        expect(decl.value.split(/\s+/)).toEqual(expect.arrayContaining([
          expect.stringMatching(/^(auto|manipulation|pan-y)$/),
        ]));
      });
    });
    expect(overflow).toContain('auto');
  }
});

describe('Stacking Plan detail modality', () => {
  function viewport(initialWidth: number) {
    let width = initialWidth;
    const changes = new EventTarget();
    vi.stubGlobal('matchMedia', (query: string) => ({
      get matches() {
        const maxWidth = query.match(/max-width:\s*([\d.]+)px/)?.[1];
        const exclusiveWidth = query.match(/width\s*<\s*([\d.]+)px/)?.[1];
        return maxWidth !== undefined ? width <= Number(maxWidth)
          : exclusiveWidth !== undefined && width < Number(exclusiveWidth);
      },
      addEventListener: changes.addEventListener.bind(changes),
      removeEventListener: changes.removeEventListener.bind(changes),
    }));
    return (nextWidth: number) => act(() => {
      width = nextWidth;
      changes.dispatchEvent(new Event('change'));
    });
  }

  it.each([
    { spaces: [fixture.spaces[0]], expected: '叠楼图空置单元 0㎡' },
    { spaces: [], expected: '叠楼图空置单元 —' },
    { spaces: [{ ...fixture.spaces[0], occupancy_status: 'vacant', area_sqm: null }, fixture.spaces[1]],
      expected: '叠楼图已知空置面积 1,716.47㎡' },
  ])('distinguishes known and missing vacancy totals: $expected', async ({ spaces, expected }) => {
    viewport(1440);
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ ...fixture, spaces }) })));
    render(<StackingPlanWorkspace buildingId={BUILDING_ID} />);
    expect((await screen.findByLabelText('空置面积互校')).textContent).toContain(expected);
  });

  it('reads floor details and notes but never exposes edit, export, upload or draft controls in simulation', async () => {
    viewport(1440);
    mocks.simulation.mockReturnValue({ isImpersonating: true, targetUserId: 'staff-a' });
    mocks.useAppSession.mockReturnValue({ status: 'authenticated', session: { role: 'admin', user: { id: 'staff-a' } } });
    const view = render(<StackingPlanWorkspace buildingId={BUILDING_ID} />);
    fireEvent.click(await screen.findByRole('button', { name: '分层详情' }));
    fireEvent.click(screen.getByRole('button', { name: /奥迪/ }));
    expect(screen.getByText('尚未审核')).toBeVisible();
    expect(screen.getByRole('button', { name: '模拟期间不可导出' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /新建楼座|编辑信息|上传文件|下载文件|导入表格|保存修改/ })).toBeNull();
    expect(screen.queryByLabelText('选择原始资料文件')).toBeNull();
    expect(screen.queryByText('加入 Pitch')).toBeNull();
    expect(fetch).toHaveBeenCalledOnce();
    mocks.simulation.mockReturnValue({ isImpersonating: true, targetUserId: 'staff-b' });
    mocks.useAppSession.mockReturnValue({ status: 'authenticated', session: { role: 'editor', user: { id: 'staff-b' } } });
    view.rerender(<StackingPlanWorkspace buildingId={BUILDING_ID} />);
    expect(screen.getByText(/当前账号无权查看叠楼图/)).toBeVisible();
    expect(screen.queryByText('尚未审核')).toBeNull();
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each([640, 700, 1280])('keeps in-page details non-modal at %spx', async width => {
    viewport(width);
    const overflow = document.body.style.overflow;
    render(<StackingPlanWorkspace buildingId={BUILDING_ID} />);
    fireEvent.click(await screen.findByRole('button', { name: '分层详情' }));
    const trigger = screen.getByRole('button', { name: /奥迪/ });
    trigger.focus();
    fireEvent.click(trigger);

    expect(document.body.style.overflow).toBe(overflow);
    const details = screen.getByRole('complementary', { name: '租赁单元详情' });
    expect(details).not.toHaveAttribute('aria-modal');
    expect(details).not.toHaveClass(styles.drawerActive);
    expect(screen.queryByRole('button', { name: '关闭租赁详情' })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('returns to the last floor chosen from related units when the drawer closes', async () => {
    viewport(390);
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({
      ...fixture,
      spaces: fixture.spaces.map(space => ({ ...space, tenant_name: '奥迪', occupancy_status: 'occupied' })),
    }) })));
    render(<StackingPlanWorkspace buildingId={BUILDING_ID} />);
    fireEvent.click(await screen.findByRole('button', { name: 'A 座 5层 奥迪' }));
    const related = screen.getByRole('button', { name: /4F/ });
    related.focus();
    fireEvent.click(related);
    fireEvent.click(screen.getByRole('button', { name: '关闭详情' }));

    const floor = screen.getByRole('group', { name: '4 层单元' });
    const trigger = floor.querySelector('button')!;
    expect(trigger).toHaveFocus();
    fireEvent.click(trigger);
    const reopened = screen.getByRole('dialog', { name: '租赁单元详情' });
    expect(reopened).toBeVisible();
    expect(reopened).toHaveTextContent('4F');
  });

  it('moves the open mobile drawer in-page and restores scrolling at 640px', async () => {
    const resize = viewport(639);
    const overflow = document.body.style.overflow;
    render(<StackingPlanWorkspace buildingId={BUILDING_ID} />);
    fireEvent.click(await screen.findByRole('button', { name: /奥迪/ }));

    const details = screen.getByRole('dialog', { name: '租赁单元详情' });
    expect(details).toHaveAttribute('aria-modal', 'true');
    expect(details).toHaveClass(styles.drawerActive);
    expect(screen.getByRole('button', { name: '关闭租赁详情' })).toHaveClass(styles.drawerBackdrop);
    expect(screen.getByRole('button', { name: '关闭详情' })).toHaveFocus();
    expect(document.body.style.overflow).toBe('hidden');

    resize(639.5);
    expect(details).toHaveAttribute('aria-modal', 'true');
    resize(640);
    expect(screen.getByRole('complementary', { name: '租赁单元详情' })).toBe(details);
    expect(details).not.toHaveAttribute('aria-modal');
    expect(details).not.toHaveClass(styles.drawerActive);
    expect(document.body.style.overflow).toBe(overflow);
  });
});

describe('Stacking Plan actual workspace focus continuity', () => {
  it('keeps Stacking Plan tenant input focused through filters, mid-word edits and Chinese IME', async () => {
    render(<StackingPlanWorkspace buildingId={BUILDING_ID} />);
    const initial = await screen.findByRole('button', { name: /奥迪/ });
    fireEvent.click(initial);
    fireEvent.click(screen.getByRole('button', { name: /编辑信息/ }));
    const tenant = screen.getByLabelText('租户 / 用途') as HTMLInputElement;
    tenant.focus();
    fireEvent.change(tenant, { target: { value: '奥迪中国' } });
    tenant.setSelectionRange(2, 2);
    expect(document.activeElement).toBe(tenant);
    fireEvent.change(screen.getByLabelText('空间状态筛选'), { target: { value: 'vacant' } });
    expect(document.activeElement).toBe(tenant);
    expect(screen.getByLabelText('租户 / 用途')).toBe(tenant);
    expect(tenant.selectionStart).toBe(2);
    fireEvent.compositionStart(tenant);
    fireEvent.change(tenant, { target: { value: '奥迪租户中国' } });
    fireEvent.compositionEnd(tenant);
    expect(tenant.value).toBe('奥迪租户中国');
    expect(document.activeElement).toBe(tenant);
    fireEvent.change(screen.getByLabelText('空间状态筛选'), { target: { value: 'occupied' } });
    expect(screen.getByLabelText('租户 / 用途')).toBe(tenant);
    expect(document.activeElement).toBe(tenant);
    expect(tenant.value).toBe('奥迪租户中国');
  });

  it('locks every draft field until the save settles and retains the draft on failure', async () => {
    render(<StackingPlanWorkspace buildingId={BUILDING_ID} />);
    fireEvent.click(await screen.findByRole('button', { name: /奥迪/ }));
    fireEvent.click(screen.getByRole('button', { name: /编辑信息/ }));
    const notes = screen.getByLabelText('备注');
    fireEvent.change(notes, { target: { value: '需复核面积' } });
    let rejectSave!: (error: Error) => void;
    vi.mocked(fetch).mockImplementationOnce(() => new Promise((_, reject) => { rejectSave = reject; }));
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
    for (const label of ['租户 / 用途', '租赁状态', '单元面积（㎡）', '备注']) {
      expect(screen.getByLabelText(label)).toBeDisabled();
    }
    await waitFor(() => expect(rejectSave).toBeTypeOf('function'));
    await act(async () => rejectSave(new Error('保存失败')));
    expect(notes).toBeEnabled();
    expect(notes).toHaveValue('需复核面积');
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ space: { ...fixture.spaces[0], notes: '需复核面积', revision: 2 } })));
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
    await screen.findByRole('button', { name: /编辑信息/ });
    expect(screen.getByText('草稿已保存')).toBeVisible();
  });

  it('keeps unsaved notes editable during the filter transition and does not rewrite the source snapshot', async () => {
    render(<StackingPlanWorkspace buildingId={BUILDING_ID} />);
    fireEvent.click(await screen.findByRole('button', { name: /奥迪/ }));
    fireEvent.click(screen.getByRole('button', { name: /编辑信息/ }));
    const notes = screen.getByLabelText('备注') as HTMLTextAreaElement;
    notes.focus();
    fireEvent.change(notes, { target: { value: '首次校对' } });
    fireEvent.change(screen.getByLabelText('空间状态筛选'), { target: { value: 'vacant' } });
    fireEvent.change(notes, { target: { value: '首次校对—来源日期未确认' } });
    expect(notes.value).toBe('首次校对—来源日期未确认');
    expect(document.activeElement).toBe(notes);
    expect(screen.getByRole('heading', { name: /霄云路33号/ })).toBeInTheDocument();
    await waitFor(() => expect(mocks.getSessionFast).toHaveBeenCalledTimes(1));
  });

  it('keeps tenant search focus through live results, edits and Chinese IME without replacing the input', async () => {
    render(<StackingPlanWorkspace buildingId={BUILDING_ID} />);
    const search = await screen.findByRole('searchbox', { name: '搜索租户、楼层或单元' }) as HTMLInputElement;
    search.focus();
    fireEvent.change(search, { target: { value: '奥' } });
    expect(document.activeElement).toBe(search);
    expect(screen.getByRole('button', { name: /奥迪/ })).toBeInTheDocument();
    search.setSelectionRange(1,1);
    fireEvent.change(search, { target: { value: '奥迪' } });
    expect(screen.getByRole('searchbox', { name: '搜索租户、楼层或单元' })).toBe(search);
    expect(document.activeElement).toBe(search);
    fireEvent.compositionStart(search);
    fireEvent.change(search, { target: { value: '奥迪中国' } });
    fireEvent.compositionEnd(search);
    expect(search.value).toBe('奥迪中国');
    expect(screen.getByRole('button', { name: /奥迪/ }).className).toContain('miniMuted');
    fireEvent.change(search, { target: { value: '' } });
    expect(screen.getByRole('button', { name: /奥迪/ })).toBeInTheDocument();
    expect(document.activeElement).toBe(search);
    expect(search.value).toBe('');
  });

  it('shows a compact floor diagram without redundant source and interaction explanations', async () => {
    render(<StackingPlanWorkspace buildingId={BUILDING_ID} />);
    await screen.findByRole('searchbox', { name: '搜索租户、楼层或单元' });
    expect(screen.getByRole('heading', { name: /霄云路33号/ })).toBeInTheDocument();
    expect(screen.getAllByText('1,716.47㎡').length).toBeGreaterThan(0);
    expect(screen.queryByText(/BUILDING OVERVIEW|来源快照 · 截至|点击楼层色块|逐项已核验/)).not.toBeInTheDocument();
    expect(screen.getByText('原始资料')).toBeInTheDocument();
  });

  it('opens a dimmed unit without hiding its floor behind the old search', async () => {
    render(<StackingPlanWorkspace buildingId={BUILDING_ID} />);
    const search = await screen.findByRole('searchbox', { name: '搜索租户、楼层或单元' }) as HTMLInputElement;
    fireEvent.change(search, { target: { value: '奥迪' } });
    const dimmed = screen.getByRole('button', { name: 'A 座 4层 空置' });
    expect(dimmed.className).toContain('miniMuted');
    fireEvent.click(dimmed);
    expect(search.value).toBe('');
    expect(screen.getByRole('button', { name: '分层详情' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('complementary', { name: '租赁单元详情' })).toHaveTextContent('4F');
    expect(screen.getByRole('button', { name: 'A 座' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('preserves unsaved edit fields when refresh is rejected', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    try {
      render(<StackingPlanWorkspace buildingId={BUILDING_ID} />);
      fireEvent.click(await screen.findByRole('button', { name: /奥迪/ }));
      fireEvent.click(screen.getByRole('button', { name: /编辑信息/ }));
      const notes = screen.getByLabelText('备注') as HTMLTextAreaElement;
      fireEvent.change(notes, { target: { value: '请核对原图日期' } });
      fireEvent.click(screen.getByRole('button', { name: /刷新数据/ }));
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(notes.value).toBe('请核对原图日期');
      expect(screen.getByLabelText('备注')).toBe(notes);
      expect(mocks.getSessionFast).toHaveBeenCalledTimes(1);
      confirm.mockReturnValue(true);
      fireEvent.click(screen.getByRole('button', { name: /刷新数据/ }));
      await waitFor(() => expect(mocks.getSessionFast).toHaveBeenCalledTimes(2));
    } finally {
      confirm.mockRestore();
    }
  });

  it('allows A/B single-tower long export selection from the combined overview', async () => {
    render(<StackingPlanWorkspace buildingId={BUILDING_ID} />);
    await screen.findByRole('searchbox', { name: '搜索租户、楼层或单元' });
    expect(screen.getByLabelText('长图导出楼座')).toHaveValue('A');
    fireEvent.change(screen.getByLabelText('长图导出楼座'), { target: { value: 'B' } });
    expect(screen.getByLabelText('长图导出楼座')).toHaveValue('B');
    expect(screen.getByText(/B 座高清 PNG/)).toBeInTheDocument();
  });

  it('hands off the current tower and keeps tenant filters in the stacking workspace', async () => {
    const towerId = '00000000-0000-4000-8000-000000000005';
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ ...fixture,
      towers: [{ ...fixture.towers[0], id: towerId }], floors: fixture.floors.map(floor => ({ ...floor, tower_id: towerId })),
    }) })));
    render(<PitchHandoffProvider enabled><StackingPlanWorkspace buildingId={BUILDING_ID} /></PitchHandoffProvider>);
    fireEvent.click(await screen.findByRole('button', { name: '分层详情' }));
    const details = screen.getByText('导出', { exact: true }).closest('details');
    if (details) details.open = true;
    const link = screen.getByRole('link', { name: '加入 Pitch' });
    expect(readPitchHandoff(new URL(link.getAttribute('href')!, 'https://example.invalid').hash)).toEqual({
      source: { kind: 'stacking-plan', buildingId: BUILDING_ID, selection: { towerIds: [towerId] } }, language: 'zh',
    });
    fireEvent.change(screen.getByLabelText('导出范围'), { target: { value: 'visible' } });
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索租户、楼层或单元' }), { target: { value: '奥迪' } });
    expect(screen.queryByRole('link', { name: '加入 Pitch' })).not.toBeInTheDocument();
  });

  it('closes export menu on Escape or outside pointer and keeps filters visible', async () => {
    render(<StackingPlanWorkspace buildingId={BUILDING_ID} />);
    await screen.findByRole('searchbox', { name: '搜索租户、楼层或单元' });
    const summary = screen.getByText('导出');
    const menu = summary.closest('details') as HTMLDetailsElement;
    expect(menu).not.toBeNull();
    menu.open = true;
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(menu.open).toBe(false);
    menu.open = true;
    fireEvent.pointerDown(document.body);
    expect(menu.open).toBe(false);
    expect(screen.getByRole('searchbox', { name: '搜索租户、楼层或单元' })).toBeInTheDocument();
  });

  it('reports zero matching units while preserving floor navigation', async () => {
    render(<StackingPlanWorkspace buildingId={BUILDING_ID} />);
    const search = await screen.findByRole('searchbox', { name: '搜索租户、楼层或单元' });
    fireEvent.change(search, { target: { value: '不存在的租户名称' } });
    expect(screen.getByText('没有匹配单元')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /奥迪/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '清除筛选' }));
    expect((search as HTMLInputElement).value).toBe('');
  });

  it('uses a validated project return link and defaults direct entry to the same project', async () => {
    const view = render(<StackingPlanWorkspace buildingId={BUILDING_ID} backHref={`/map?building=${BUILDING_ID}&resume=return-token`} />);
    expect(screen.getByRole('link', { name: '返回项目详情' })).toHaveAttribute('href', `/map?building=${BUILDING_ID}&resume=return-token`);
    view.rerender(<StackingPlanWorkspace buildingId={BUILDING_ID} backHref="https://untrusted.test/" />);
    expect(screen.getByRole('link', { name: '返回项目详情' })).toHaveAttribute('href', `/map?building=${BUILDING_ID}`);
    await screen.findByRole('button', { name: /奥迪/ });
  });

  it('retains loaded floors while a refresh is pending or fails', async () => {
    render(<StackingPlanWorkspace buildingId={BUILDING_ID} />);
    await screen.findByRole('button', { name: /奥迪/ });
    let reject!: (error: Error) => void;
    vi.mocked(fetch).mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    fireEvent.click(screen.getByRole('button', { name: '刷新数据' }));
    await screen.findByText('正在刷新，保留上次结果…');
    expect(screen.getByRole('button', { name: /奥迪/ })).toBeInTheDocument();
    await waitFor(() => expect(reject).toBeDefined());
    reject(new Error('隔离刷新失败'));
    await screen.findByText('隔离刷新失败');
    expect(screen.getByRole('button', { name: /奥迪/ })).toBeInTheDocument();
  });

  it('clears the previous account payload while the new identity request is pending', async () => {
    mocks.useAppSession.mockReturnValue({ status: 'authenticated', session: { role: 'admin', user: { id: 'account-a' }, sessionId: 'login-a' } });
    const view = render(<StackingPlanWorkspace buildingId={BUILDING_ID} />);
    await screen.findByRole('button', { name: /奥迪/ });
    vi.mocked(fetch).mockImplementationOnce(() => new Promise(() => {}));
    mocks.useAppSession.mockReturnValue({ status: 'authenticated', session: { role: 'admin', user: { id: 'account-b' }, sessionId: 'login-b' } });
    view.rerender(<StackingPlanWorkspace buildingId={BUILDING_ID} />);
    expect(screen.queryByRole('button', { name: /奥迪/ })).not.toBeInTheDocument();
    await screen.findByText('正在读取楼层资料…');
  });

});

vi.mock('@/src/lib/system-config/client', async original => ({
  ...await original<typeof import('@/src/lib/system-config/client')>(),
  usePermissionContext: () => adminPermissions,
}));
import { adminPermissions } from '@/src/lib/permissions/testing';

describe('叠楼图私人草稿', () => {
  let workspace: ReturnType<typeof formHarness>;
  beforeEach(() => { workspace = formHarness(); });
  afterEach(() => workspace.restore());

  it('仅在编辑单元时读取草稿，保存前的备注与租金阶段都能重开并核对新版', async () => {
    const open = async () => {
      const view = render(<StackingPlanWorkspace buildingId={BUILDING_ID} />);
      fireEvent.click(await screen.findByRole('button', { name: /奥迪/ }));
      return view;
    };
    const first = await open();
    expect(workspace.request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /编辑信息/ }));
    fireEvent.change(screen.getByLabelText('备注'), { target: { value: '续租待确认' } });
    fireEvent.click(screen.getByText('添加租金阶段'));
    fireEvent.change(screen.getByLabelText('月租金（元/㎡）'), { target: { value: '327' } });
    await screen.findByText(/已保存到云端/, {}, { timeout: 4000 });
    expect(workspace.first()).toMatchObject({
      module: 'stacking-plan', draft_id: 'unit:' + BUILDING_ID + ':' + unitA,
      data: { form: { revision: 1, edit: { notes: '续租待确认', steps: [{ face_rent_monthly: '327' }] } } },
    });
    first.unmount();
    const latest = { ...fixture, spaces: fixture.spaces.map(space => ({ ...space, revision: 2 })) };
    vi.mocked(fetch).mockResolvedValueOnce({ ok: true, json: async () => latest } as Response);
    await open();
    fireEvent.click(screen.getByRole('button', { name: /编辑信息/ }));
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    expect(screen.getByLabelText('备注')).toHaveValue('续租待确认');
    expect(screen.getByLabelText('月租金（元/㎡）')).toHaveValue('327');
    expect(screen.getByRole('button', { name: '保存修改' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '已核对，保留我的修改' }));
    expect(screen.getByRole('button', { name: '保存修改' })).toBeEnabled();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('楼座初始化在确认前保护未完成的楼层范围', async () => {
    const save = vi.fn();
    const open = () => render(<StackingPlanInitialization buildingId={BUILDING_ID} mode="tower"
      existing={{ towers: [], floors: [], spaces: [] }} onClose={vi.fn()} onSave={save} onSaved={vi.fn()} />);
    const first = open();
    fireEvent.change(screen.getByLabelText('楼座名称'), { target: { value: '东座' } });
    fireEvent.change(screen.getByLabelText('起始楼层'), { target: { value: 'B2' } });
    await screen.findByText(/已保存到云端/, {}, { timeout: 4000 });
    expect(workspace.first().draft_id).toBe('setup:' + BUILDING_ID + ':tower');
    first.unmount();
    open();
    fireEvent.click(await screen.findByText('继续编辑'));
    expect(screen.getByLabelText('楼座名称')).toHaveValue('东座');
    expect(screen.getByLabelText('起始楼层')).toHaveValue('B2');
    expect(save).not.toHaveBeenCalled();
  });
});

it('叠楼图原件上传后、预览完成前关闭，重开能重新解析且误选文件不清空预览', async () => {
  const workspace = formHarness();
  try {
    const book = buildStackingImportTemplate();
    book.worksheets[0].getRow(2).values = ['合成楼座', 'B2', null, '01', 123.5, '空置'];
    const bytes = await workbookBytes(book);
    const file = new File([new Uint8Array(bytes)], '楼座原件.xlsx');
    Object.defineProperty(file, 'arrayBuffer', { value: async () => bytes.buffer });
    const load = vi.fn(async () => file);
    vi.spyOn(workbook, 'useDraftWorkbook').mockReturnValue({
      load, failed: false, pending: false, retry: vi.fn(), waitLocal: vi.fn(),
      notice: '', blocked: false, rejected: false, current: () => true, assertAllowed: vi.fn(),
    });
    const identity = draftIdentity(workspace.owner, 'stacking-plan', 'setup:' + BUILDING_ID + ':import');
    workspace.remote.set(draftKey(identity), {
      ...identity, id: crypto.randomUUID(), version: 1, updated_at: new Date().toISOString(), status: 'active',
      conflicts: [], files: [], conflict_count: 0, data: { form: {
        fields: { tower: '', start: '', end: '', area: '', skip: '' }, rows: [], filename: file.name, source: workbook.workbookSource(file),
      } },
    });
    render(<StackingPlanInitialization buildingId={BUILDING_ID} mode="import"
      existing={{ towers: [], floors: [], spaces: [] }} onClose={vi.fn()} onSave={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.click(await screen.findByText('继续编辑'));
    // jsdom does not implement dialog.showModal(). Model its open and close state.
    const dialog = screen.getByText('重新解析原件').closest('dialog')!;
    dialog.close = () => { dialog.open = false; };
    dialog.open = true;
    fireEvent.click(screen.getByText('重新解析原件'));
    expect(await screen.findByText('1 行可导入')).toBeVisible();
    expect(load).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText('选择楼层导入文件'), { target: { files: [new File(['a'], '误选.csv')] } });
    expect(screen.getByText('楼座原件.xlsx')).toBeVisible();
    expect(screen.getByText('1 行可导入')).toBeVisible();
  } finally { cleanup(); workspace.restore(); }
});

it.each(['500', 'timeout', 'quota', 'attachment'] as const)(
  '叠楼导入原件 %s 不拦截已校验的楼层与单元', async fault => {
    const workspace = formHarness();
    try {
      if (fault === '500' || fault === 'quota') workspace.request.mockRejectedValue(new DraftError('offline', 500));
      if (fault === 'timeout') workspace.request.mockImplementation(() => new Promise(() => {}));
      if (fault === 'quota') {
        vi.spyOn(draftStore, 'original').mockRejectedValue(new DOMException('denied', 'SecurityError'));
        vi.spyOn(draftStore, 'mutate').mockRejectedValue(new DOMException('quota', 'QuotaExceededError'));
      }
      const upload = vi.fn(() => new Promise<never>(() => {}));
      vi.spyOn(attachments, 'useDraftAttachments').mockReturnValue({ upload, state: 'idle' });
      const book = buildStackingImportTemplate();
      book.worksheets[0].getRow(2).values = ['合成楼座', 'B2', null, '01', 123.5, '空置'];
      const bytes = await workbookBytes(book);
      const file = new File([new Uint8Array(bytes)], '批量导入.xlsx');
      Object.defineProperty(file, 'arrayBuffer', { value: async () => bytes.buffer });
      const save = vi.fn(async () => ({ towers: 1, floors: 1, spaces: 1 }));
      const saved = vi.fn();
      render(<StackingPlanInitialization buildingId={BUILDING_ID} mode="import"
        existing={{ towers: [], floors: [], spaces: [] }} onClose={vi.fn()} onSave={save} onSaved={saved} />);
      const picker = screen.getByLabelText('选择楼层导入文件');
      const dialog = picker.closest('dialog')!;
      dialog.close = () => { dialog.open = false; };
      dialog.open = true;
      fireEvent.change(picker, { target: { files: [file] } });
      const button = await screen.findByText('导入 1 行');
      if (fault === 'attachment') await waitFor(() => expect(upload).toHaveBeenCalledOnce(), { timeout: 4500 });
      await waitFor(() => expect(button).toBeEnabled(), { timeout: 1800 });
      fireEvent.click(button);
      await waitFor(() => expect(saved).toHaveBeenCalledOnce(), { timeout: 2500 });
      expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: 'import_units',
        rows: [expect.objectContaining({ tower: '合成楼座', level: -2, unit: '01', area: 123.5 })] }));
    } finally { cleanup(); workspace.restore(); }
  });
