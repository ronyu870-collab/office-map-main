import * as React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ImpersonationBanner } from '../ImpersonationBanner';
import { useStartUserSimulation } from '../admin/useStartUserSimulation';

const simulation = vi.hoisted(() => ({
  isImpersonating: true, targetDisplayName: '王梅', targetRole: 'editor', startedAt: 0,
  targetEmail: 'mei@example.invalid', isSwitching: false, isStopping: false,
  switchImpersonation: vi.fn(), listEmployees: vi.fn(), stopImpersonation: vi.fn(), startImpersonation: vi.fn(),
}));
vi.mock('@/src/contexts/ImpersonationContext', () => ({ useImpersonation: () => simulation }));

beforeEach(() => {
  vi.resetAllMocks();
  simulation.isImpersonating = true;
  simulation.startedAt = Date.now() - 61_000;
  simulation.listEmployees.mockResolvedValue([
    { displayName: '陈林', email: 'lin@example.invalid', role: 'editor', user_id: 'chen' },
    { displayName: '林芳', email: 'fang@example.invalid', role: 'viewer', user_id: 'lin' },
  ]);
  simulation.switchImpersonation.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

it('keeps the employee search focused while filtering the simulation directory', async () => {
  const user = userEvent.setup();
  render(<ImpersonationBanner />);
  await user.click(screen.getByRole('button', { name: '切换员工' }));
  const search = screen.getByRole('searchbox', { name: '搜索员工姓名或邮箱' });
  expect(search).toHaveFocus();
  await user.keyboard('fanx');
  expect(screen.getByText('没有匹配的员工')).toBeVisible();
  await user.keyboard('{Backspace}g');
  expect(search).toHaveFocus();
  expect(search).toHaveValue('fang');
  expect(screen.queryByText('陈林')).not.toBeInTheDocument();
  await user.click(screen.getByText('林芳'));
  expect(simulation.switchImpersonation).toHaveBeenCalledWith('lin');
  expect(simulation.listEmployees).toHaveBeenCalledTimes(1);
  expect(simulation.stopImpersonation).not.toHaveBeenCalled();
});

it('uses Escape only for the directory, restores focus and does not exit simulation', async () => {
  const user = userEvent.setup();
  render(<ImpersonationBanner />);
  const trigger = screen.getByRole('button', { name: '切换员工' });
  await user.click(trigger);
  await user.keyboard('{Escape}{Escape}');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
  expect(simulation.stopImpersonation).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: '退出模拟' }));
  expect(simulation.stopImpersonation).toHaveBeenCalledTimes(1);
});

it('shows role and elapsed time and removes the reserved space when no longer active', () => {
  vi.useFakeTimers();
  simulation.startedAt = Date.now() - 61_000;
  const { rerender } = render(<ImpersonationBanner />);
  expect(screen.getByText(/正在模拟 王梅/)).toBeInTheDocument();
  expect(screen.getByText('编辑用户 · 只读模拟')).toBeInTheDocument();
  expect(screen.getByText('00:01:01')).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(1000));
  expect(screen.getByText('00:01:02')).toBeInTheDocument();
  simulation.isImpersonating = false;
  rerender(<ImpersonationBanner />);
  expect(screen.queryByLabelText('只读用户模拟')).not.toBeInTheDocument();
  expect(document.documentElement.style.getPropertyValue('--simulation-height')).toBe('');
});

it('keeps the current employee selected when directory or transition validation fails', async () => {
  simulation.listEmployees.mockRejectedValueOnce(new Error('offline'));
  simulation.switchImpersonation.mockRejectedValueOnce(new Error('该员工已停用'));
  render(<ImpersonationBanner />);
  fireEvent.click(screen.getByText('切换员工'));
  fireEvent.click(await screen.findByText('重试'));
  fireEvent.click(await screen.findByText('林芳'));
  expect(await screen.findByRole('alert')).toHaveTextContent('该员工已停用');
  expect(screen.getByText(/正在模拟 王梅/)).toBeInTheDocument();
});

it('exposes and clears errors to a caller of the user-list shortcut', async () => {
  simulation.isImpersonating = false;
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  simulation.startImpersonation.mockRejectedValueOnce(new Error('该员工已停用'));
  function Shortcut() {
    const { simulate, entering, error, clearError } = useStartUserSimulation('owner');
    return <>
      <button disabled={!!entering} onClick={() => void simulate({ id: 'employee', name: '员工' })}>模拟</button>
      {error && <button onClick={clearError}>{error}</button>}
    </>;
  }
  render(<Shortcut />);
  fireEvent.click(screen.getByText('模拟'));
  fireEvent.click(await screen.findByText('该员工已停用'));
  expect(screen.queryByText('该员工已停用')).not.toBeInTheDocument();
  expect(screen.getByText('模拟')).toBeEnabled();
});
