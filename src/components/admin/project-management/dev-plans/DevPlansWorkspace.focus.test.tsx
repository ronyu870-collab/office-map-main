import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { EMPTY_PLAN, type DevPlan } from '@/src/lib/admin/dev-plans/model';
import { DevPlansWorkspace } from './DevPlansWorkspace';

const fixture = vi.hoisted(() => ({ list: vi.fn(), update: vi.fn(), query: '', router: { push: vi.fn(), replace: vi.fn() } }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(fixture.query), useRouter: () => fixture.router }));
vi.mock('@/src/services/devPlanApi', () => ({ listDevPlans: fixture.list, updateDevPlan: fixture.update }));

it('keeps the development plan search focused while results and status change', async () => {
  const stamp = '2026-12-11T02:30:00+00:00';
  const alpha: DevPlan = { ...EMPTY_PLAN, id: 'alpha', plan_code: 'DEV-001', title: '后台导航', prompt_body: 'Alpha builds', source_issue_id: null, images: [], updated_at: stamp, created_at: stamp };
  const beta = { ...alpha, id: 'beta', plan_code: 'DEV-002', title: '独立任务', prompt_body: 'Beta' };
  fixture.list.mockResolvedValue([alpha, beta]);
  fixture.update.mockResolvedValue({ ...alpha, status: 'in_progress' });
  render(<DevPlansWorkspace />);
  await screen.findByText('后台导航');
  const search = screen.getByRole('searchbox', { name: '搜索计划' });
  search.focus();
  fireEvent.change(search, { target: { value: 'A', selectionStart: 1, selectionEnd: 1 } });
  expect(search).toHaveFocus();
  fireEvent.change(search, { target: { value: 'Alpha', selectionStart: 2, selectionEnd: 2 } });
  expect(search).toHaveFocus();
  expect(search).toHaveProperty('selectionStart', 2);
  expect(screen.queryByText('独立任务')).not.toBeInTheDocument();
  const status = screen.getByRole('combobox', { name: 'DEV-001 状态' });
  fireEvent.change(status, { target: { value: 'in_progress' } });
  await waitFor(() => expect(status).toHaveValue('in_progress'));
  expect(fixture.update).toHaveBeenCalledWith(alpha, { status: 'in_progress' });
  expect(search).toHaveFocus();
});

it('filters a project using explicit links first and module mapping only when it is unassigned', async () => {
  fixture.query = 'project=pitch-ppt';
  const basic = { ...EMPTY_PLAN, id: 'a', plan_code: 'DEV-001', title: '模块自动关联', module: 'ppt', source_issue_id: null, images: [], updated_at: '', created_at: '' };
  fixture.list.mockResolvedValue([
    basic,
    { ...basic, id: 'b', title: '其他项目优先', roadmap_project_id: 'annual-report' },
    { ...basic, id: 'c', title: '指定本项目', module: 'research', roadmap_project_id: 'pitch-ppt' },
  ]);
  render(<DevPlansWorkspace />);
  expect(await screen.findByText('模块自动关联')).toBeInTheDocument();
  expect(screen.getByText('指定本项目')).toBeInTheDocument();
  expect(screen.queryByText('其他项目优先')).toBeNull();
  expect(screen.getByText('项目 · Pitch / PPT Studio')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '清除项目筛选' }));
  expect(fixture.router.push).toHaveBeenCalledWith('/admin?section=pm&tab=plans', { scroll: false });
  fixture.query = '';
});
