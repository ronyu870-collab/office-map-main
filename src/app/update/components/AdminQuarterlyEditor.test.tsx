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
      not() { return q; },
      order() { return q; },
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
});
