import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config/defaults';

const reloadConfig = vi.fn();

vi.mock('@/src/lib/system-config/client', () => ({
  usePermissionContext: () => ({
    role: 'admin',
    active: false,
    isImpersonating: false,
    aiPaused: true,
    budgetExhausted: true,
    config: DEFAULT_SYSTEM_CONFIG,
    configLoading: false,
    configError: true,
    reloadConfig,
  }),
  useSystemConfig: () => DEFAULT_SYSTEM_CONFIG,
}));

vi.mock('@/src/app/admin/adminOperatorEmail', () => ({
  useAdminOperator: () => ({ userId: 'u1', sessionId: 's1', email: 'admin@colliers.com' }),
}));

vi.mock('../AdminEditProtection', async load => ({
  ...await load<typeof import('../AdminEditProtection')>(),
  useAdminEditProtection: () => ({ requestNavigation: (fn: () => void) => fn(), register: () => () => {} }),
}));

vi.mock('@/src/services/supabaseClient', () => ({
  supabase: { rpc: vi.fn() },
}));

import { BuildingsAndMaterialsWorkspace } from '../BuildingsAndMaterialsWorkspace';
import { SystemSettingsWorkspace } from '../SystemSettingsWorkspace';
import { ProjectAssignmentWorkbench } from '../ProjectAssignmentWorkbench';

afterEach(() => {
  cleanup();
  reloadConfig.mockReset();
});

describe('Admin workspaces surface system-config permission errors instead of hanging on loading', () => {
  it('shows a retryable alert in BuildingsAndMaterialsWorkspace', () => {
    render(<BuildingsAndMaterialsWorkspace tab="buildings" filter={null} />);
    expect(screen.getByRole('alert')).toHaveTextContent('管理权限校验失败');
    expect(screen.queryByText('正在读取楼宇…')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(reloadConfig).toHaveBeenCalledTimes(1);
  });

  it('shows a retryable alert in SystemSettingsWorkspace', () => {
    render(<SystemSettingsWorkspace />);
    expect(screen.getByRole('alert')).toHaveTextContent('管理权限校验失败');
    expect(screen.queryByText('正在核对管理权限…')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(reloadConfig).toHaveBeenCalledTimes(1);
  });

  it('shows a retryable alert in ProjectAssignmentWorkbench', () => {
    render(<ProjectAssignmentWorkbench year={2026} quarter={4} activePeriod={{ year: 2026, quarter: 4 }} />);
    expect(screen.getByRole('alert')).toHaveTextContent('管理权限校验失败');
    expect(screen.queryByText('当前账号暂无法管理分配')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(reloadConfig).toHaveBeenCalledTimes(1);
  });
});
