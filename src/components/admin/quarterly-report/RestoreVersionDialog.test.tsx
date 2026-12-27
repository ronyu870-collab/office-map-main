import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RestoreVersionDialog } from './RestoreVersionDialog';
import type { MetricRow } from './model';

const mocks = vi.hoisted(() => ({
  adminSubmission: vi.fn(),
  project: { id: '11111111-1111-4111-8111-111111111111', name: '国贸测试座', grade: 'P', leasable_area: 12000 },
  versions: [] as MetricRow[],
}));

vi.mock('@/src/services/adminSubmission', () => ({
  adminSubmission: (...args: unknown[]) => mocks.adminSubmission(...args),
}));

vi.mock('@/src/services/supabaseClient', () => ({
  supabase: {
    from: (table: string) => {
      if (table === 'buildings' || table === 'future_supplies') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: mocks.project, error: null }),
            }),
          }),
        };
      }
      const query = {
        select: () => query,
        eq: () => query,
        order: () => query,
        limit: async () => ({ data: mocks.versions, error: null }),
      };
      return query;
    },
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('RestoreVersionDialog', () => {
  it('lists versions for a building, previews field diffs, and commits restore with expected_id lock', async () => {
    mocks.versions = [
      {
        id: 'ver-2',
        building_id: mocks.project.id,
        record_year: 2026,
        record_quarter: 3,
        created_at: '2026-10-10T02:00:00Z',
        total_area: 10000,
        asking_rent: 330,
        management_fee: 30,
        face_rent: 300,
        rent_free_period: 4,
        net_effective_rent: 266.7,
        vacant_area: 1000,
        vacancy_rate: 10,
        owner: '误改业主',
        property_management: '新物业',
        notes: '管理员误改',
        actual_operator_name: '管理员',
        submission_source: 'admin_override',
      },
      {
        id: 'ver-1',
        building_id: mocks.project.id,
        record_year: 2026,
        record_quarter: 3,
        created_at: '2026-10-10T01:00:00Z',
        total_area: 10000,
        asking_rent: 300,
        management_fee: 30,
        face_rent: 270,
        rent_free_period: 4,
        net_effective_rent: 240,
        vacant_area: 1000,
        vacancy_rate: 10,
        owner: '原业主集团',
        property_management: '仲量联行',
        notes: '原备注',
        actual_operator_name: '刘韵清',
        submission_source: 'self',
      },
    ];
    mocks.adminSubmission.mockResolvedValue({ regular_count: 1, future_count: 0, submitted_at: '2026-10-10T03:00:00Z' });
    const onRestored = vi.fn();
    const onClose = vi.fn();

    render(
      <RestoreVersionDialog
        open
        onClose={onClose}
        kind="stock"
        entityId={mocks.project.id}
        projectName={mocks.project.name}
        period={{ year: 2026, quarter: 3 }}
        isOpenPeriod
        actorId="admin-1"
        onRestored={onRestored}
      />,
    );

    expect(await screen.findByText('当前生效')).toBeVisible();
    expect(screen.getByText('刘韵清')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: '恢复此版本' }));
    expect(await screen.findByText('误改业主')).toBeVisible();
    expect(screen.getByText('原业主集团')).toBeVisible();
    expect(screen.getByText('仲量联行')).toBeVisible();
    expect(screen.getByText(/总面积.*10,000 ㎡ → 12,000 ㎡/)).toBeVisible();
    expect(screen.getByText(/空置率.*10% → 8.33%/)).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: '确认恢复此版本' }));
    await waitFor(() => expect(mocks.adminSubmission).toHaveBeenCalledTimes(1));
    expect(mocks.adminSubmission).toHaveBeenCalledWith(
      'update/admin-override',
      expect.objectContaining({
        p_year: 2026,
        p_quarter: 3,
        p_tab: 'GradeA',
        p_regular_rows: [
          expect.objectContaining({
            building_id: mocks.project.id,
            expected_id: 'ver-2',
            total_area: 12000,
            vacancy_rate: 8.33,
            asking_rent: 300,
            owner: '原业主集团',
            property_management: '仲量联行',
          }),
        ],
        p_future_rows: [],
      }),
      'admin-1',
    );
    expect(onRestored).toHaveBeenCalledWith('国贸测试座');
    expect(onClose).toHaveBeenCalled();
  });

  it('主档缩小至历史空置面积以下时提示实际数值且不能确认', async () => {
    const common = { building_id: mocks.project.id, record_year: 2026, record_quarter: 3, created_at: '2026-10-10', total_area: 20000 };
    mocks.versions = [{ ...common, id: 'now', vacant_area: 10 }, { ...common, id: 'old', vacant_area: 13000 }];
    render(<RestoreVersionDialog open onClose={vi.fn()} kind="stock" entityId={mocks.project.id}
      projectName={mocks.project.name} period={{ year: 2026, quarter: 3 }} isOpenPeriod initialTargetRow={mocks.versions[1]} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('历史空置面积 13,000 ㎡ 超过主档面积 12,000 ㎡');
    expect(screen.queryByRole('button', { name: '确认恢复此版本' })).toBeNull();
    expect(mocks.adminSubmission).not.toHaveBeenCalled();
  });
});
