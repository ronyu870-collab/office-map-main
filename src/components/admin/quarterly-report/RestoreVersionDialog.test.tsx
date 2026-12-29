import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RestoreVersionDialog } from './RestoreVersionDialog';
import type { MetricRow } from './model';

const mocks = vi.hoisted(() => ({
  adminSubmission: vi.fn(),
  project: { id: '11111111-1111-4111-8111-111111111111', name: '国贸测试座', grade: 'P', leasable_area: 12000, owner: '主档现业主', property_management: '主档现物业', master_version: '11111111-1111-4111-8111-111111111115' },
  versions: [] as MetricRow[],
  brochure: vi.fn(),
}));

vi.mock('@/src/services/adminSubmission', () => ({
  adminSubmission: (...args: unknown[]) => mocks.adminSubmission(...args),
}));

vi.mock('@/src/services/supabaseClient', () => ({
  supabase: {
    from: (table: string) => {
      if (table === 'building_brochure_data') {
        const brochure = {
          select: () => brochure, eq: () => brochure, order: () => brochure, limit: () => brochure,
          maybeSingle: mocks.brochure,
        };
        return brochure;
      }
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
  mocks.brochure.mockReset();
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
        p_restore_version_id: 'ver-1',
        p_sync_master: false,
        p_expected_master: null,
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

it('只看历史不读草稿。手动找回未提交的目标和原因后，较新的正式版本阻止误恢复', async () => {
  const ws = formHarness();
  const period = { year: 2026, quarter: 3 };
  const row = { building_id: mocks.project.id, record_year: 2026, record_quarter: 3,
    total_area: 12000, vacant_area: 1200, vacancy_rate: 10, actual_operator_name: '原顾问' };
  mocks.versions = [
    { ...row, id: 'newest', created_at: '2026-10-12T02:00:00Z', owner: '现业主' },
    { ...row, id: 'prior', created_at: '2026-10-10T02:00:00Z', owner: '上次业主' },
    { ...row, id: 'target', created_at: '2026-10-09T02:00:00Z', owner: '历史业主' },
  ];
  try {
    ws.seed(formDraft('quarterlyRestore', 2026, 3, 'stock', mocks.project.id),
      { reason: '保留当时的业主资料', target: 'target', latest: 'prior' });
    const view = render(<RestoreVersionDialog open onClose={vi.fn()} kind="stock" entityId={mocks.project.id}
      projectName={mocks.project.name} period={period} isOpenPeriod actorId={ws.owner} onRestored={vi.fn()} />);
    const resume = await screen.findByRole('button', { name: '找回未提交的恢复原因' });
    expect(ws.actions).toEqual([]);
    fireEvent.click(resume);
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    expect(screen.getByLabelText(/恢复说明/)).toHaveValue('保留当时的业主资料');
    expect(screen.getByText('历史业主')).toBeVisible();
    expect(screen.getByText(/最新提交已变化/)).toBeVisible();
    expect(screen.getByRole('button', { name: '确认恢复此版本' })).toBeDisabled();
    expect(mocks.adminSubmission).not.toHaveBeenCalled();
    view.unmount();
  } finally { ws.restore(); }
});

function historicalRow(id: string, owner: string): MetricRow {
  return {
    id,
    building_id: mocks.project.id,
    record_year: 2026, record_quarter: 3,
    created_at: '2026-10-10T01:00:00Z',
    owner, property_management: null,
  };
}

it('uses the actual master snapshot, never clears it for blank history, and requires a second explicit confirmation', async () => {
  const target = historicalRow('first', '历史业主');
  mocks.versions = [historicalRow('last', '最新填报业主'), target];
  mocks.adminSubmission.mockResolvedValue({ regular_count: 1, future_count: 0, submitted_at: '2026-10-10T03:00:00Z' });
  const onClose = vi.fn();
  render(<RestoreVersionDialog open onClose={onClose} kind="stock" entityId={mocks.project.id}
    projectName={mocks.project.name} period={{ year: 2026, quarter: 3 }} isOpenPeriod initialTargetRow={target} />);
  const sync = await screen.findByRole('checkbox', { name: '同时同步业主/物业到楼宇主档' });
  expect(sync).not.toBeChecked();
  fireEvent.click(sync);
  expect(screen.getByText('主档现业主')).toBeVisible();
  expect(screen.queryByText('主档现物业')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '确认恢复此版本' }));
  expect(mocks.adminSubmission).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '返回核对' }));
  expect(mocks.adminSubmission).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '确认恢复此版本' }));
  fireEvent.click(screen.getByRole('button', { name: '确认恢复并同步主档' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(mocks.adminSubmission.mock.calls[0][1]).toMatchObject({
    p_restore_version_id: 'first',
    p_sync_master: true,
    p_expected_master: { owner: '主档现业主', property_management: '主档现物业', master_version: '11111111-1111-4111-8111-111111111115' },
    p_regular_rows: [expect.objectContaining({ expected_id: 'last', owner: '历史业主', property_management: null })],
  });
});

it('does not carry the master sync choice over to a different history row', async () => {
  mocks.versions = [historicalRow('last', '最新填报业主'), historicalRow('prior', '曾用业主'), historicalRow('first', '历史业主')];
  render(<RestoreVersionDialog open onClose={vi.fn()} kind="stock" entityId={mocks.project.id}
    projectName={mocks.project.name} period={{ year: 2026, quarter: 3 }} isOpenPeriod />);
  fireEvent.click((await screen.findAllByRole('button', { name: '恢复此版本' }))[0]);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: /返回该楼全部版本/ }));
  fireEvent.click(screen.getAllByRole('button', { name: '恢复此版本' })[1]);
  expect(screen.getByRole('checkbox')).not.toBeChecked();
  expect(mocks.adminSubmission).not.toHaveBeenCalled();
});

it('rejects mismatched initial snapshots and does not close the active dialog on a failed write', async () => {
  const target = historicalRow('first', '历史业主');
  mocks.versions = [historicalRow('last', '最新填报业主'), target];
  const onClose = vi.fn();
  const props = { open: true, onClose, kind: 'stock' as const, entityId: mocks.project.id, projectName: mocks.project.name,
    period: { year: 2026, quarter: 3 }, isOpenPeriod: true };
  const { rerender } = render(<RestoreVersionDialog {...props}
    initialTargetRow={{ ...target, id: 'outside', building_id: 'another-building' }} />);
  fireEvent.click(await screen.findByRole('button', { name: '确认恢复此版本' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/项目或季度/)
  expect(mocks.adminSubmission).not.toHaveBeenCalled();
  mocks.adminSubmission.mockRejectedValueOnce(new Error('主档已变化，请重新核对'));
  rerender(<RestoreVersionDialog {...props} initialTargetRow={target} />);
  fireEvent.click(await screen.findByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: '确认恢复此版本' }));
  fireEvent.click(screen.getByRole('button', { name: '确认恢复并同步主档' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('主档已变化'));
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '确认恢复此版本' })).toBeEnabled();
});

it('retains the pending restore explanation across parent renders and ignores an obsolete completion', async () => {
  const target = historicalRow('first', '历史业主');
  mocks.versions = [historicalRow('last', '最新填报业主'), target];
  let resolve!: (receipt: unknown) => void;
  mocks.adminSubmission.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const onClose = vi.fn();
  const props = { open: true, onClose, kind: 'stock' as const, entityId: mocks.project.id, projectName: mocks.project.name,
    period: { year: 2026, quarter: 3 }, isOpenPeriod: true, initialTargetRow: target };
  const { rerender } = render(<RestoreVersionDialog {...props} />);
  const reason = await screen.findByRole('textbox');
  fireEvent.change(reason, { target: { value: '手工说明' } });
  rerender(<RestoreVersionDialog {...props} period={{ ...props.period }} resolveUserName={() => '同一操作员'} />);
  expect(reason).toHaveValue('手工说明');
  fireEvent.click(screen.getByRole('button', { name: '确认恢复此版本' }));
  expect(reason).toBeDisabled();
  expect(screen.getByRole('checkbox')).toBeDisabled();
  await waitFor(() => expect(mocks.adminSubmission).toHaveBeenCalledOnce());
  rerender(<RestoreVersionDialog {...props} initialTargetRow={null} />);
  expect(await screen.findByText('当前生效')).toBeVisible();
  resolve({ regular_count: 1, future_count: 0, submitted_at: '2026-10-10T03:00:00Z' });
  await waitFor(() => expect(screen.getByText('当前生效')).toBeVisible());
  expect(onClose).not.toHaveBeenCalled();
});


it('shows and locks a separate brochure value before synchronizing a historical property manager', async () => {
  const target = { ...historicalRow('first', '历史业主'), property_management: '历史物业' };
  const brochure = { master_version:'11111111-1111-4111-8111-111111111116', id: '44444444-4444-4444-8444-444444444444', property_management: '最新楼书物业公司' };
  mocks.versions = [historicalRow('last', '最新填报业主'), target];
  mocks.brochure.mockResolvedValue({ data: brochure, error: null });
  mocks.adminSubmission.mockResolvedValue({ regular_count: 1, future_count: 0, submitted_at: '2026-10-10T03:00:00Z' });
  const onClose = vi.fn();
  render(<RestoreVersionDialog open onClose={onClose} kind="stock" entityId={mocks.project.id}
    projectName={mocks.project.name} period={{ year: 2026, quarter: 3 }} isOpenPeriod initialTargetRow={target} />);
  fireEvent.click(await screen.findByRole('checkbox'));
  expect(screen.getByText('主档现物业')).toBeVisible();
  expect(screen.getByText('最新楼书物业公司')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '确认恢复此版本' }));
  expect(screen.getByText('最新楼书物业公司')).toBeVisible();
  expect(mocks.adminSubmission).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '确认恢复并同步主档' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(mocks.adminSubmission.mock.calls[0][1].p_expected_master).toEqual({
    owner: '主档现业主', property_management: '主档现物业', master_version: '11111111-1111-4111-8111-111111111115', latest_brochure: brochure,
  });
});

it('allows an isolated restore when the linked brochure could not be checked', async () => {
  const target = { ...historicalRow('first', '历史业主'), property_management: '历史物业' };
  mocks.versions = [historicalRow('last', '最新填报业主'), target];
  mocks.brochure.mockResolvedValue({ data: null, error: { message: '暂时无法核对' } });
  mocks.adminSubmission.mockResolvedValue({ regular_count: 1, future_count: 0, submitted_at: '2026-10-10T03:00:00Z' });
  const onClose = vi.fn();
  render(<RestoreVersionDialog open onClose={onClose} kind="stock" entityId={mocks.project.id}
    projectName={mocks.project.name} period={{ year: 2026, quarter: 3 }} isOpenPeriod initialTargetRow={target} />);
  expect(await screen.findByRole('checkbox')).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent('未能核对最新楼书物业');
  fireEvent.click(screen.getByRole('button', { name: '确认恢复此版本' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(mocks.adminSubmission.mock.calls[0][1]).toMatchObject({ p_sync_master: false, p_expected_master: null });
});
