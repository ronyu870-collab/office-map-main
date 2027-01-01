import * as reportData from '@/src/components/admin/quarterly-report/data';
import { buildReport } from '@/src/components/admin/quarterly-report/model';
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config/defaults';

const mockState = vi.hoisted(() => ({
  buildings: [] as Record<string, unknown>[],
  futureSupplies: [] as Record<string, unknown>[],
  stockFormal: [] as Record<string, unknown>[],
  futureFormal: [] as Record<string, unknown>[],
  priorMetrics: [] as Record<string, unknown>[],
  drafts: [] as Record<string, unknown>[],
  snapshot: { projects: [] as { id: string; owners: string[] }[], people: [] as { id: string; name: string }[] },
  submitMock: vi.fn(),
  exportMock: vi.fn(),
}));

vi.mock('@/src/components/admin/quarterly-report/QuarterlyImportDialog', () => ({
  QuarterlyImportControl: ({ onCommitted }: { onCommitted: (count: number) => void }) =>
    <button onClick={() => onCommitted(1)}>模拟导入完成</button>,
}));
vi.mock('@/src/lib/system-config/client', () => ({
  useSystemConfig: () => DEFAULT_SYSTEM_CONFIG,
}));
vi.mock('@/src/services/adminSubmission', () => ({
  adminSubmission: (...args: unknown[]) => mockState.submitMock(...args),
}));
vi.mock('@/src/components/admin/quarterly-report/exportQuarterlyWorkbook', () => ({
  exportUnifiedQuarterlyWorkbook: (...args: unknown[]) => mockState.exportMock(...args),
}));
vi.mock('@/src/services/supabaseClient', () => {
  function from(table: string) {
    const q = {
      select() { return q; },
      eq() { return q; },
      in(_field: string, ids: string[]) {
        return { abortSignal: () => Promise.resolve({
          data: mockState.buildings.filter(row => ids.includes(String(row.id))), error: null,
        }) };
      },
      not() { return q; },
      order() { return q; },
      limit(count: number, options: { referencedTable: string }) {
        expect([table, count, options.referencedTable]).toEqual(['buildings', 1, 'brochures']);
        return q;
      },
      range(fromIdx: number, toIdx: number) {
        let rows: Record<string, unknown>[] = [];
        if (table === 'buildings') rows = mockState.buildings;
        else if (table === 'future_supplies') rows = mockState.futureSupplies;
        else if (table === 'quarterly_submissions') rows = mockState.stockFormal;
        else if (table === 'future_supply_submissions') rows = mockState.futureFormal;
        else if (table === 'building_metrics') rows = mockState.priorMetrics;
        else if (table === 'update_drafts') rows = mockState.drafts;
        return Promise.resolve({ data: rows.slice(fromIdx, toIdx + 1), error: null });
      },
    };
    return q;
  }
  return {
    supabase: {
      from,
      rpc: () => Promise.resolve({ data: mockState.snapshot, error: null }),
    },
  };
});

import { AdminQuarterlyEditor } from './AdminQuarterlyEditor';

beforeEach(() => {
  vi.clearAllMocks();
  mockState.buildings = [
    { id: 'stock-a1', name: '国贸一期', grade: 'A', submarket: 'CBD', sort_order: 1, total_area: 10000, owner: '业主甲', property_management: '物业甲' },
    { id: 'stock-b1', name: '乙级大楼', grade: 'B', submarket: '金融街', sort_order: 1, total_area: 8000, owner: '业主乙', property_management: '物业乙' },
  ];
  mockState.futureSupplies = [
    { id: 'future-a1', name: 'CBD未来地块', grade: 'A', submarket: 'CBD', total_area: 50000, owner: '开发商甲', property_management: '' },
  ];
  mockState.stockFormal = [
    {
      id: 'sub-a1',
      building_id: 'stock-a1',
      asking_rent: 420,
      management_fee: 40,
      face_rent: 360,
      rent_free_period: 4,
      net_effective_rent: 320,
      vacant_area: 2000,
      vacancy_rate: 20,
      total_area: 10000,
      notes: '本季备注',
      actual_operator_name: '顾问甲',
      created_at: '2026-12-10T02:00:00Z',
      submission_source: 'self',
    },
  ];
  mockState.futureFormal = [];
  mockState.priorMetrics = [
    {
      building_id: 'stock-a1',
      record_year: 2026,
      record_quarter: 3,
      asking_rent: 400,
      management_fee: 40,
      face_rent: 300,
      rent_free_period: 3.6,
      net_effective_rent: 270,
      vacant_area: 1000,
      vacancy_rate: 0.1,
      total_area: 10000,
    },
  ];
  mockState.drafts = [];
  mockState.snapshot = {
    projects: [
      { id: 'stock-a1', owners: ['u1'] },
      { id: 'stock-b1', owners: ['u2'] },
      { id: 'future-a1', owners: ['u1'] },
    ],
    people: [
      { id: 'u1', name: '顾问甲' },
      { id: 'u2', name: '顾问乙' },
    ],
  };
  mockState.submitMock.mockResolvedValue({ regular_count: 1, future_count: 0, submitted_at: '2026-12-15T00:00:00Z' });
  mockState.exportMock.mockResolvedValue({ filename: '季度总表_2026Q4.xlsx', recordCount: 3 });
});

afterEach(cleanup);

describe('AdminQuarterlyEditor workbench', () => {
  it('输入法确认备注时不跳到下一栋，普通回车仍切到下一格', async () => {
    render(<AdminQuarterlyEditor year={2026} quarter={4} actorId="admin-1" target={null} returnTo={null} lag={false} />);
    const remark = await screen.findByLabelText('国贸一期 备注');
    remark.focus();
    fireEvent.compositionStart(remark);
    expect(fireEvent.keyDown(remark, { key: 'Enter', isComposing: true })).toBe(true);
    expect(remark).toHaveFocus();
    fireEvent.compositionEnd(remark);
    fireEvent.change(remark, { target: { value: '新增租户' } });
    expect(fireEvent.keyDown(remark, { key: 'Enter', keyCode: 229 })).toBe(true);
    expect(remark).toHaveFocus();
    fireEvent.keyDown(remark, { key: 'Enter' });
    expect(screen.getByLabelText('CBD未来地块 报价')).toHaveFocus();
    expect(remark).toHaveValue('新增租户');
    expect(mockState.submitMock).not.toHaveBeenCalled();
  });

  it.each([false, true])('仅纠正选中楼宇的面积并同步提交重算空置率，手机模式 %s', async mobile => {
    vi.stubGlobal('matchMedia', () => ({ matches: mobile, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    try {
      mockState.buildings[0].total_area = 100000;
      Object.assign(mockState.stockFormal[0], { total_area: 120000, vacant_area: 11000, vacancy_rate: 9.17 });
      mockState.stockFormal.push({ id: 'sub-b1', building_id: 'stock-b1', total_area: 7000 });
      mockState.futureFormal.push({ id: 'sub-f1', future_supply_id: 'future-a1', total_area: 40000 });
      render(<AdminQuarterlyEditor year={2026} quarter={4} actorId="admin-1" target={null} returnTo={null} lag={false} />);
      await screen.findByText('原提交 120,000 ㎡，空置率按主档 100,000 ㎡ 计算。');
      expect(screen.getByRole('button', { name: '仅提交已修改的 0 栋' })).toBeDisabled();
      expect(screen.getByRole('button', { name: '仅纠正面积' })).toHaveClass('min-h-11');
      fireEvent.click(screen.getByRole('button', { name: '仅纠正面积' }));
      fireEvent.click(screen.getByRole('button', { name: '取消面积纠正' }));
      expect(screen.getByRole('button', { name: '仅提交已修改的 0 栋' })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: '仅纠正面积' }));
      fireEvent.click(screen.getByRole('button', { name: '仅提交已修改的 1 栋' }));
      expect(await screen.findByText('总面积 120,000 → 100,000 ㎡ · 空置率 11.0%')).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: '确认提交' }));
      await waitFor(() => expect(mockState.submitMock).toHaveBeenCalledTimes(1));
      expect(mockState.submitMock.mock.calls[0][1].p_regular_rows).toEqual([
        { building_id: 'stock-a1', expected_id: 'sub-a1', total_area: 100000, vacancy_rate: 11 },
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  function mockSummary() {
    return vi.spyOn(reportData, 'loadReport').mockImplementation(async (period, config, _, capture) => {
      const input = { period, capturedAt: '2026-12-10T03:00:00Z', users: [], previousMetrics: [
          { id: 'prev', building_id: 'stock-a1', record_year: 2026, record_quarter: 3, created_at: '2026-10-01T00:00:00Z',
            total_area: 9000, vacant_area: 900, net_effective_rent: 270 },
        ],
        buildings: [{ id: 'stock-a1', name: '国贸一期', grade: 'A', submarket: 'CBD' },
          { id: 'stock-b1', name: '乙级大楼', grade: '乙级', submarket: '金融街' }],
        submissions: [{ id: String(mockState.stockFormal[0].id), building_id: 'stock-a1', record_year: 2026, record_quarter: 4,
          created_at: '2026-12-10T02:00:00Z', total_area: 10000, vacant_area: Number(mockState.stockFormal[0].vacant_area), net_effective_rent: 320 }] };
      capture?.(input);
      return buildReport(input, config);
    });
  }

  it.each([false, true])('按子市场固定对照两季，只预览本季有效改动，手机模式 %s', async mobile => {
    vi.stubGlobal('matchMedia', () => ({ matches: mobile, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const load = mockSummary();
    try {
      render(<AdminQuarterlyEditor year={2026} quarter={4} actorId="admin-1" target={null} returnTo={null} lag={false} />);
      const vacancy = await screen.findByLabelText('国贸一期 空置面积');
      const select = screen.getByLabelText('子市场');
      expect(load).not.toHaveBeenCalled();
      fireEvent.change(select, { target: { value: 'CBD' } });
      const bar = screen.getByRole('region', { name: 'CBD 汇总' });
      const before = await within(bar).findByRole('group', { name: '2026 Q3' });
      const now = within(bar).getByRole('group', { name: '2026 Q4' });
      const numbers = (el: HTMLElement) => Array.from(el.querySelectorAll('strong'), e => e.textContent);
      expect(numbers(before)).toEqual(['270.0', '9,000', '900', '10.0%']);
      expect(numbers(now)).toEqual(['320.0', '10,000', '2,000', '20.0%']);
      fireEvent.change(vacancy, { target: { value: '0' } });
      expect(numbers(now)).toEqual(['320.0', '10,000', '0', '0.0%']);
      fireEvent.change(vacancy, { target: { value: '' } });
      expect(numbers(now)).toEqual(['320.0', '10,000', '—', '—']);
      expect(bar).toHaveTextContent('本季空置已填 0/1 栋');
      fireEvent.change(vacancy, { target: { value: '1250' } });
      fireEvent.change(screen.getByLabelText('国贸一期 表面租金'), { target: { value: '450' } });
      expect(numbers(now)).toEqual(['400.0', '10,000', '1,250', '12.5%']);
      expect(numbers(before)).toEqual(['270.0', '9,000', '900', '10.0%']);
      expect(bar).toHaveTextContent('含未提交');
      expect(load).toHaveBeenCalledOnce();
      expect(mockState.submitMock).not.toHaveBeenCalled();
      fireEvent.change(select, { target: { value: '' } });
      expect(bar).not.toBeInTheDocument();
    } finally { vi.unstubAllGlobals(); load.mockRestore(); }
  });

  it('同楼多个冲突按一栋跳过，其他楼宇正常预览', async () => {
    const load = mockSummary();
    try {
      render(<AdminQuarterlyEditor year={2026} quarter={4} actorId="admin-1" target={null} returnTo={null} lag={false} />);
      fireEvent.change(await screen.findByLabelText('国贸一期 空置面积'), { target: { value: '1500' } });
      fireEvent.change(screen.getByLabelText('国贸一期 报价'), { target: { value: '450' } });
      Object.assign(mockState.stockFormal[0], { id: 'new', asking_rent: 500, vacant_area: 3000, vacancy_rate: 30 });
      fireEvent.click(screen.getByText('模拟导入完成'));
      await screen.findByText('保留本地值（450）');
      fireEvent.click(screen.getByText('子市场汇总'));
      expect(await screen.findByText(/已跳过 1 栋冲突草稿/)).toBeVisible();
      expect(await screen.findByText(/按本季最新正式提交统计/)).toBeVisible();
      const dialog = within(screen.getByRole('dialog'));
      expect(dialog.getByText('CBD').closest('tr')).toHaveTextContent('30.0%');
      expect(dialog.queryByText(/含 .* 栋未提交修改/)).toBeNull();
      fireEvent.click(dialog.getByText('乙级'));
      fireEvent.click(dialog.getByText('金融街'));
      fireEvent.change(screen.getByLabelText('乙级大楼 空置面积'), { target: { value: '800' } });
      fireEvent.click(screen.getByText('子市场汇总'));
      expect(await screen.findByText(/含 1 栋未提交修改/)).toBeVisible();
      expect(screen.getByText(/已跳过 1 栋冲突草稿/)).toBeVisible();
      expect(within(screen.getByRole('dialog')).getByText('金融街').closest('tr')).toHaveTextContent('10.0%');
    } finally { load.mockRestore(); }
  });

  it('清空不回填，改回原值后仅提示未来供应，刷新绕过缓存', async () => {
    const load = mockSummary();
    try {
      render(<AdminQuarterlyEditor year={2026} quarter={4} actorId="admin-1" target={null} returnTo={null} lag={false} />);
      const vacancy = await screen.findByLabelText('国贸一期 空置面积');
      fireEvent.change(vacancy, { target: { value: '' } });
      fireEvent.change(screen.getByLabelText('CBD未来地块 报价'), { target: { value: '300' } });
      fireEvent.click(screen.getByText('子市场汇总'));
      await screen.findByText(/含 1 栋未提交修改/);
      const dialog = within(screen.getByRole('dialog'));
      expect(dialog.getByText('已交/计入')).toBeVisible();
      expect(dialog.getByText('CBD').closest('tr')!.cells[4]).toHaveTextContent('—');
      fireEvent.click(dialog.getByText('CBD'));
      fireEvent.change(vacancy, { target: { value: '2000' } });
      fireEvent.click(screen.getByText('子市场汇总'));
      await screen.findByText(/按本季最新正式提交统计/);
      const reopened = within(screen.getByRole('dialog'));
      expect(reopened.getByText(/1 栋未来供应修改未计入/)).toBeVisible();
      expect(reopened.getByText('CBD').closest('tr')).toHaveTextContent('20.0%');
      expect(reopened.getByText(/数据更新于/)).toBeVisible();
      expect(load).toHaveBeenCalledOnce();
      mockState.stockFormal[0].vacant_area = 2500;
      fireEvent.click(reopened.getByText('刷新'));
      expect((await reopened.findByText('CBD')).closest('tr')).toHaveTextContent('25.0%');
      expect(load).toHaveBeenCalledTimes(2);
    } finally { load.mockRestore(); }
  });

  it('按正式补丁预览空置与租金，跨等级返回筛选并复用数据', async () => {
    mockState.buildings[1].grade = '乙级';
    const load = mockSummary();
    try {
      render(<AdminQuarterlyEditor year={2026} quarter={4} actorId="admin-1" target={null} returnTo={null} lag={false} />);
      fireEvent.change(await screen.findByLabelText('国贸一期 空置面积'), { target: { value: '1500' } });
      fireEvent.click(screen.getByText('子市场汇总'));
      const dialog = within(await screen.findByRole('dialog'));
      expect(await dialog.findByText(/含 1 栋未提交修改/)).toBeVisible();
      const row = dialog.getByText('CBD').closest('tr')!;
      expect(row).toHaveTextContent('15.0%');
      expect(row).toHaveTextContent('320.0');
      fireEvent.click(dialog.getByText('展开环同比'));
      expect(dialog.getByText('租金同比')).toBeVisible();
      fireEvent.click(dialog.getByText('乙级'));
      fireEvent.click(dialog.getByText('金融街'));
      expect(screen.getByLabelText('子市场')).toHaveValue('金融街');
      expect(screen.getByLabelText('乙级大楼 报价')).toBeVisible();
      fireEvent.click(screen.getByText('子市场汇总'));
      await screen.findByText(/含 1 栋未提交修改/);
      expect(load).toHaveBeenCalledOnce();
      expect(mockState.submitMock).not.toHaveBeenCalled();
    } finally { load.mockRestore(); }
  });

  it('还原报价后仍保留勾选，导入后仅按新版本重算，不回写旧报价和空置', async () => {
    mockState.stockFormal[0].total_area = 12000;
    render(<AdminQuarterlyEditor year={2026} quarter={4} actorId="admin-1" target={null} returnTo={null} lag={false} />);
    fireEvent.click(await screen.findByRole('button', { name: '仅纠正面积' }));
    const quote = screen.getByLabelText('国贸一期 报价');
    fireEvent.change(quote, { target: { value: '450' } });
    fireEvent.change(quote, { target: { value: '420' } });
    expect(screen.getByRole('button', { name: '取消面积纠正' })).toHaveAttribute('aria-pressed', 'true');
    Object.assign(mockState.stockFormal[0], { id: 'new', asking_rent: 500, vacant_area: 3000 });
    mockState.buildings[0].total_area = 15000;
    fireEvent.click(screen.getByText('模拟导入完成'));
    await screen.findByText(/按主档 15,000 ㎡/);
    expect(screen.getByLabelText('国贸一期 报价')).toHaveValue(500);
    fireEvent.click(screen.getByRole('button', { name: '仅提交已修改的 1 栋' }));
    expect(await screen.findByText(/总面积 12,000 → 15,000 ㎡ · 空置率 20.0%/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '确认提交' }));
    expect(mockState.submitMock.mock.calls[0][1].p_regular_rows).toEqual([
      { building_id: 'stock-a1', expected_id: 'new', total_area: 15000, vacancy_rate: 20 },
    ]);
  });

  it('导入已纠正面积时取消过期选择，同字段冲突必须先选择', async () => {
    mockState.stockFormal[0].total_area = 12000;
    render(<AdminQuarterlyEditor year={2026} quarter={4} actorId="admin-1" target={null} returnTo={null} lag={false} />);
    fireEvent.click(await screen.findByRole('button', { name: '仅纠正面积' }));
    fireEvent.change(screen.getByLabelText('国贸一期 报价'), { target: { value: '450' } });
    fireEvent.change(screen.getByLabelText('国贸一期 物业费'), { target: { value: '60' } });
    Object.assign(mockState.stockFormal[0], { id: 'new', asking_rent: 500, total_area: 10000, vacant_area: 3000 });
    fireEvent.click(screen.getByText('模拟导入完成'));
    const keep = await screen.findByText('保留本地值（450）');
    expect(screen.getByRole('button', { name: '仅提交已修改的 1 栋' })).toBeDisabled();
    fireEvent.click(keep);
    fireEvent.click(screen.getByRole('button', { name: '仅提交已修改的 1 栋' }));
    fireEvent.click(screen.getByRole('button', { name: '确认提交' }));
    expect(mockState.submitMock.mock.calls[0][1].p_regular_rows).toEqual([
      { building_id: 'stock-a1', expected_id: 'new', asking_rent: 450, management_fee: 60 },
    ]);
  });

  it('空置只超出旧上限时复核调大的主档，并按新面积确认', async () => {
    render(<AdminQuarterlyEditor year={2026} quarter={4} actorId="admin-1" target={null} returnTo={null} lag={false} />);
    fireEvent.change(await screen.findByLabelText('国贸一期 空置面积'), { target: { value: '12000' } });
    mockState.buildings[0].total_area = 15000;
    fireEvent.click(screen.getByRole('button', { name: '仅提交已修改的 1 栋' }));
    expect(await screen.findByText(/总面积 10,000 → 15,000 ㎡ · 空置率 80.0%/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '确认提交' }));
    expect(mockState.submitMock.mock.calls[0][1].p_regular_rows).toEqual([
      { building_id: 'stock-a1', expected_id: 'sub-a1', total_area: 15000, vacancy_rate: 80, vacant_area: 12000 },
    ]);
  });

  it.each([false, true])('首次代填只发送手改的业主物业，修改物业 %s', async editPm => {
    mockState.stockFormal = [];
    render(<AdminQuarterlyEditor year={2026} quarter={4} actorId="admin-1" target={null} returnTo={null} lag={false} />);
    fireEvent.change(await screen.findByLabelText('国贸一期 报价'), { target: { value: '450' } });
    fireEvent.click(screen.getByRole('button', { name: '国贸一期 业主与物业' }));
    expect(screen.getByLabelText('国贸一期 业主')).toHaveValue('业主甲');
    if (editPm) fireEvent.change(screen.getByLabelText('国贸一期 物业公司'), { target: { value: '手改物业' } });
    fireEvent.click(screen.getByRole('button', { name: '仅提交已修改的 1 栋' }));
    fireEvent.click(screen.getByRole('button', { name: '确认提交' }));
    await waitFor(() => expect(mockState.submitMock).toHaveBeenCalledTimes(1));
    const row = mockState.submitMock.mock.calls[0][1].p_regular_rows[0];
    expect(row).toMatchObject({ expected_id: null, asking_rent: 450 });
    expect(row).not.toHaveProperty('owner');
    if (editPm) expect(row.property_management).toBe('手改物业');
    else expect(row).not.toHaveProperty('property_management');
  });

  it('跨分类提交遇到面积拒绝，只保留未成功分类，重试换新请求', async () => {
    mockState.submitMock.mockResolvedValueOnce({ regular_count: 1, future_count: 0, submitted_at: '2026-12-15T00:00:00Z' })
      .mockRejectedValueOnce({ code: '22023', message: 'quarterly_master_area_changed' });
    render(<AdminQuarterlyEditor year={2026} quarter={4} actorId="admin-1" target={null} returnTo={null} lag={false} />);
    fireEvent.change(await screen.findByLabelText('国贸一期 报价'), { target: { value: '450' } });
    fireEvent.click(screen.getByRole('button', { name: /乙级/ }));
    fireEvent.change(await screen.findByLabelText('乙级大楼 报价'), { target: { value: '260' } });
    fireEvent.click(screen.getByRole('button', { name: '仅提交已修改的 2 栋' }));
    fireEvent.click(screen.getByRole('button', { name: '确认提交' }));
    const retry = await screen.findByRole('button', { name: '仅提交已修改的 1 栋' });
    await waitFor(() => expect(retry).toBeEnabled());
    fireEvent.click(retry);
    fireEvent.click(screen.getByRole('button', { name: '确认提交' }));
    await waitFor(() => expect(mockState.submitMock).toHaveBeenCalledTimes(3));
    const requests = mockState.submitMock.mock.calls.map(call => call[1]);
    expect(requests.map(r => r.p_tab)).toEqual(['GradeA', 'GradeB', 'GradeB']);
    expect(requests[2].p_request_id).not.toBe(requests[1].p_request_id);
  });

  it('主档缩小后允许修正超出新总面积的原空置面积', async () => {
    mockState.buildings[0].total_area = 1500;
    render(<AdminQuarterlyEditor year={2026} quarter={4} actorId="admin-1" target={null} returnTo={null} lag={false} />);
    const vacancy = await screen.findByLabelText('国贸一期 空置面积');
    expect(vacancy).toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(vacancy, { target: { value: '150' } });
    fireEvent.click(screen.getByRole('button', { name: '仅提交已修改的 1 栋' }));
    fireEvent.click(screen.getByRole('button', { name: '确认提交' }));
    await waitFor(() => expect(mockState.submitMock).toHaveBeenCalledOnce());
    expect(mockState.submitMock.mock.calls[0][1].p_regular_rows).toEqual([
      { building_id: 'stock-a1', expected_id: 'sub-a1', total_area: 1500, vacant_area: 150, vacancy_rate: 10 },
    ]);
  });

  it('修改其他字段时也一并修正面积和空置率', async () => {
    mockState.stockFormal[0].total_area = 12000;
    mockState.stockFormal[0].vacancy_rate = 16.67;
    render(<AdminQuarterlyEditor year={2026} quarter={4} actorId="admin-1" target={null} returnTo={null} lag={false} />);
    fireEvent.change(await screen.findByLabelText('国贸一期 报价'), { target: { value: '450' } });
    fireEvent.click(screen.getByRole('button', { name: '仅提交已修改的 1 栋' }));
    fireEvent.click(screen.getByRole('button', { name: '确认提交' }));
    await waitFor(() => expect(mockState.submitMock).toHaveBeenCalledOnce());
    expect(mockState.submitMock.mock.calls[0][1].p_regular_rows).toEqual([
      { building_id: 'stock-a1', expected_id: 'sub-a1', total_area: 10000, vacancy_rate: 20, asking_rent: 450 },
    ]);
  });

  it('places future supply at the bottom of its grade category with tag, shows prior comparison and live deltas, and submits across tabs', async () => {
    render(<AdminQuarterlyEditor year={2026} quarter={4} actorId="admin-1" target={null} returnTo={null} lag={false} />);

    // Wait for table rows
    await screen.findByText('国贸一期');
    const region = screen.getByRole('region', { name: '全部楼宇填报' });
    const rows = within(region).getAllByRole('row');
    // Stock row must appear before future supply section & future supply row
    const stockRowIdx = rows.findIndex(tr => tr.textContent?.includes('国贸一期'));
    const futureRowIdx = rows.findIndex(tr => tr.textContent?.includes('CBD未来地块'));
    expect(stockRowIdx).toBeGreaterThan(0);
    expect(futureRowIdx).toBeGreaterThan(stockRowIdx);
    expect(rows[futureRowIdx]).toHaveTextContent('未来供应');

    // Prior-quarter reference + live calculated Net Effective Rent (320.00) & Vacancy (20.0%) + QoQ (+10.0 pp)
    expect(rows[stockRowIdx]).toHaveTextContent('270');
    expect(rows[stockRowIdx]).toHaveTextContent('320.00');
    expect(rows[stockRowIdx]).toHaveTextContent('20.0%');
    expect(rows[stockRowIdx]).toHaveTextContent('+10.0 pp');

    // Edit Grade A stock building, then switch freely to Grade B and edit Grade B too
    fireEvent.change(screen.getByLabelText('国贸一期 报价'), { target: { value: '450' } });
    const gradeBTab = screen.getByRole('button', { name: /乙级/ });
    expect(gradeBTab).toBeEnabled();
    fireEvent.click(gradeBTab);
    fireEvent.change(await screen.findByLabelText('乙级大楼 报价'), { target: { value: '260' } });

    // Confirm dialog shows both tabs and submits one request per modified tab
    fireEvent.click(screen.getByRole('button', { name: '仅提交已修改的 2 栋' }));
    expect(await screen.findByText('确认提交')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '确认提交' }));

    await waitFor(() => expect(mockState.submitMock).toHaveBeenCalledTimes(2));
    expect(mockState.submitMock.mock.calls[0][1]).toMatchObject({ p_tab: 'GradeA', p_regular_rows: [expect.objectContaining({ building_id: 'stock-a1', asking_rent: 450 })] });
    expect(mockState.submitMock.mock.calls[1][1]).toMatchObject({ p_tab: 'GradeB', p_regular_rows: [expect.objectContaining({ building_id: 'stock-b1', asking_rent: 260 })] });
  });

  it('confirms only the edited master property and pins the exact brochure visible at review', async () => {
    const version = '16000000-0000-4000-8000-000000000001';
    const brochure = { id: '16000000-0000-4000-8000-000000000002', master_version: version, property_management: '旧楼书物业' };
    Object.assign(mockState.buildings[0], { master_version: version, brochures: [brochure] });
    Object.assign(mockState.stockFormal[0], { owner: '恢复的旧业主', property_management: '恢复的旧物业' });
    render(<AdminQuarterlyEditor year={2026} quarter={4} actorId="admin-1" target={null} returnTo={null} lag={false} />);
    fireEvent.click(await screen.findByRole('button', { name: '国贸一期 业主与物业' }));
    fireEvent.change(screen.getByLabelText('国贸一期 物业公司'), { target: { value: '新物业' } });
    fireEvent.click(screen.getByRole('button', { name: '仅提交已修改的 1 栋' }));
    const notice = await screen.findByText(/同步更新主档物业/);
    expect(notice).toHaveTextContent('最新楼书物业 旧楼书物业 → 新物业');
    expect(notice).not.toHaveTextContent('主档业主');
    expect(mockState.submitMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '确认提交' }));
    await waitFor(() => expect(mockState.submitMock).toHaveBeenCalledOnce());
    const row = mockState.submitMock.mock.calls[0][1].p_regular_rows[0];
    expect(row).not.toHaveProperty('owner');
    expect(row).toMatchObject({ property_management: '新物业', master: { before: { property_management: '物业甲' } }, master_expected: {
      master_version: version, owner: '业主甲', property_management: '物业甲', latest_brochure: brochure,
    } });
  });

  it('triggers unified Excel export directly from the admin header', async () => {
    render(<AdminQuarterlyEditor year={2026} quarter={4} actorId="admin-1" target={null} returnTo={null} lag={false} />);
    await screen.findByText('国贸一期');
    fireEvent.click(screen.getByRole('button', { name: /导出总表/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: /导出全部楼宇总表/ }));
    await waitFor(() => expect(mockState.exportMock).toHaveBeenCalledTimes(1));
    expect(mockState.exportMock.mock.calls[0][0]).toMatchObject({ period: { year: 2026, quarter: 4 }, scope: 'all' });

    fireEvent.click(screen.getByRole('button', { name: /导出总表/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: /仅导出甲级/ }));
    await waitFor(() => expect(mockState.exportMock).toHaveBeenCalledTimes(2));
    expect(mockState.exportMock.mock.calls[1][0]).toMatchObject({ period: { year: 2026, quarter: 4 }, scope: 'grade_a' });

    // Compact row expands owner/property editor on demand without raw <details>
    expect(screen.queryByLabelText('国贸一期 业主')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '国贸一期 业主与物业' }));
    expect(screen.getByLabelText('国贸一期 业主')).toBeVisible();
    expect(screen.getByLabelText('国贸一期 物业公司')).toBeVisible();
  });

  it('toggles three-quarter historical comparison across years without losing edits or showing draft metrics', async () => {
    mockState.priorMetrics = [
      {
        building_id: 'stock-a1',
        record_year: 2025,
        record_quarter: 3,
        asking_rent: 360,
        management_fee: 38,
        face_rent: 280,
        rent_free_period: 3,
        net_effective_rent: 256.67,
        vacant_area: 1500,
        vacancy_rate: 0.15,
        total_area: 10000,
      },
      {
        building_id: 'stock-a1',
        record_year: 2025,
        record_quarter: 4,
        is_draft: true,
        asking_rent: 999,
        total_area: 10000,
      },
      {
        building_id: 'stock-a1',
        record_year: 2026,
        record_quarter: 1,
        asking_rent: 390,
        management_fee: 40,
        face_rent: 300,
        rent_free_period: 3.6,
        net_effective_rent: 270,
        vacant_area: 1000,
        vacancy_rate: 0.1,
        total_area: 10000,
      },
    ];
    render(<AdminQuarterlyEditor year={2026} quarter={2} actorId="admin-1" target={null} returnTo={null} lag={false} />);

    await screen.findByText('国贸一期');
    const toggle = screen.getByRole('button', { name: '前三季度对比' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('2025 Q3')).toBeNull();

    // Edit current-quarter quote before toggling comparison
    const quoteInput = screen.getByLabelText('国贸一期 报价') as HTMLInputElement;
    fireEvent.change(quoteInput, { target: { value: '468' } });

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: '定位本季填报列' })).toBeVisible();

    const groupHeaders = Array.from(document.querySelectorAll('thead th[scope="colgroup"]')).map(el => el.textContent);
    expect(groupHeaders).toEqual(['2025 Q3', '2025 Q4', '2026 Q1']);

    const region = screen.getByRole('region', { name: '全部楼宇填报' });
    const stockRow = within(region).getAllByRole('row').find(tr => tr.textContent?.includes('国贸一期'))!;
    const q3Cells = Array.from(stockRow.querySelectorAll('td[data-quarter-comparison="2025 Q3"]')).map(el => el.textContent);
    const q4Cells = Array.from(stockRow.querySelectorAll('td[data-quarter-comparison="2025 Q4"]')).map(el => el.textContent);
    const q1Cells = Array.from(stockRow.querySelectorAll('td[data-quarter-comparison="2026 Q1"]')).map(el => el.textContent);
    expect(q3Cells).toEqual(['10,000', '360', '38', '280', '3', '256.67', '1,500', '15.0%']);
    // 2025 Q4 only had a draft row and must be ignored (all dashes)
    expect(q4Cells).toEqual(['—', '—', '—', '—', '—', '—', '—', '—']);
    expect(q1Cells).toEqual(['10,000', '390', '40', '300', '3.6', '270', '1,000', '10.0%']);

    // Future supply row shows dashes across all three historical quarters
    const futureRow = within(region).getAllByRole('row').find(tr => tr.textContent?.includes('CBD未来地块'))!;
    const futureCells = Array.from(futureRow.querySelectorAll('td[data-quarter-comparison]')).map(el => el.textContent);
    expect(futureCells).toHaveLength(24);
    expect(futureCells.every(v => v === '—')).toBe(true);

    // Owner/PM expanded row spans all 39 columns
    fireEvent.click(screen.getByRole('button', { name: '国贸一期 业主与物业' }));
    const ownerRowCell = screen.getByLabelText('国贸一期 业主').closest('td');
    expect(ownerRowCell).toHaveAttribute('colspan', '39');

    // Collapsing keeps current edits intact
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('2025 Q3')).toBeNull();
    expect((screen.getByLabelText('国贸一期 报价') as HTMLInputElement).value).toBe('468');
  });
});

it('代改、未来供应及主档修改只落在管理员范围，重开与提交仍使用同一份草稿', async () => {
  const workspace = formHarness();
  try {
    mockState.buildings[0].notes = '旧主档';
    const open = () => render(<AdminQuarterlyEditor year={2026} quarter={4} actorId={workspace.owner}
      target={null} returnTo={null} lag={false} />);
    const first = open();
    const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
    await screen.findByLabelText('国贸一期 报价');
    change('国贸一期 报价', '480');
    fireEvent.click(screen.getByRole('button', { name: '国贸一期 业主与物业' }));
    change('国贸一期 业主', '核对后业主');
    change('国贸一期 物业公司', '核对后物业');
    change('国贸一期 主档备注', '主档备注单独保存');
    change('CBD未来地块 报价', '300');
    await screen.findByText(/已保存到云端/, {}, { timeout: 4000 });
    expect(workspace.actions.every(({ input }) => input.module === 'admin')).toBe(true);
    expect(workspace.saved()).toHaveLength(1);
    const doc = workspace.first();
    expect(doc).toMatchObject({ owner_id: workspace.owner, module: 'admin', draft_id: 'override:2026:Q4:all:scope' });
    expect(JSON.stringify(doc.data)).toContain('主档备注单独保存');
    expect(JSON.stringify(doc.data)).toContain('核对后物业');
    expect(mockState.submitMock).not.toHaveBeenCalled();
    first.unmount();
    open();
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    expect(screen.getByLabelText('国贸一期 报价')).toHaveValue(480);
    expect(screen.getByLabelText('CBD未来地块 报价')).toHaveValue(300);
    fireEvent.click(screen.getByRole('button', { name: '仅提交已修改的 2 栋' }));
    fireEvent.click(await screen.findByRole('button', { name: '确认提交' }));
    await waitFor(() => expect(mockState.submitMock).toHaveBeenCalledOnce());
    const command = mockState.submitMock.mock.calls[0][1];
    expect(command.p_draft).toMatchObject({ draft_pk: doc.id, operation_id: command.p_request_id, final: true });
    expect(command.p_regular_rows[0]).toMatchObject({
      master: { before: { notes: '旧主档', property_management: '物业甲' }, notes: '主档备注单独保存' },
      master_expected: { owner: '业主甲', property_management: '物业甲' },
      property_management: '核对后物业',
    });
    expect(command.p_future_rows[0]).toMatchObject({ future_supply_id: 'future-a1', asking_rent: 300 });
    expect(mockState.drafts).toEqual([]);
  } finally { cleanup(); workspace.restore(); }
});

it('范围变化后须明确勾选仅提交可见楼宇，范围外改动不归档', async () => {
  const workspace = formHarness();
  try {
    const open = () => render(<AdminQuarterlyEditor year={2026} quarter={4} actorId={workspace.owner}
      target={null} returnTo={null} lag={false} />);
    const first = open();
    fireEvent.change(await screen.findByLabelText('国贸一期 报价'), { target: { value: '510' } });
    fireEvent.change(screen.getByLabelText('CBD未来地块 报价'), { target: { value: '417' } });
    await screen.findByText(/已保存到云端/, {}, { timeout: 4000 });
    first.unmount();
    mockState.futureSupplies = [];
    open();
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    expect(await screen.findByText(/已不在当前填报范围/)).toBeVisible();
    expect(screen.getByRole('button', { name: '仅提交已修改的 2 栋' })).toBeDisabled();
    fireEvent.click(screen.getByLabelText('本次仅提交范围内的 1 栋'));
    fireEvent.click(screen.getByRole('button', { name: '仅提交已修改的 1 栋' }));
    fireEvent.click(await screen.findByRole('button', { name: '确认提交' }));
    await waitFor(() => expect(mockState.submitMock).toHaveBeenCalledOnce());
    const command = mockState.submitMock.mock.calls[0][1];
    expect(command.p_draft.final).toBe(false);
    expect(command.p_regular_rows[0]).toMatchObject({ building_id: 'stock-a1', asking_rent: 510 });
    expect(command.p_future_rows).toEqual([]);
    await waitFor(() => {
      const data = JSON.stringify(workspace.first().data.form);
      expect(data).toContain('417');
      expect(data).not.toContain('510');
    }, { timeout: 4000 });
    expect(workspace.first().status).toBe('active');
  } finally { cleanup(); workspace.restore(); }
});
