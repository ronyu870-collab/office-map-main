import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { BuildingMetricsEditModal } from '../BuildingMetricsEditModal';

vi.mock('@/src/services/buildingIdentity', () => ({ resolveBuildingId: vi.fn(() => new Promise(() => {})) }));
vi.mock('@/src/services/supabaseClient', () => ({
  supabase: { from: () => ({ select: () => ({ in: () => ({ abortSignal: () => new Promise(() => {}) }) }) }) },
}));

it('names the dialog and allows keyboard dismissal while the destination loads', () => {
  const onClose = vi.fn();
  render(<BuildingMetricsEditModal buildingId="building-a" buildingName="测试楼" isOpen onClose={onClose} />);
  const dialog = screen.getByRole('dialog', { name: '编辑季度指标' });
  expect(dialog).toHaveAccessibleDescription('测试楼');
  expect(screen.getByRole('status')).toHaveTextContent('正在读取当前填报季度');
  const close = screen.getByRole('button', { name: '关闭指标编辑' });
  expect(close).toHaveFocus();
  fireEvent.keyDown(close, { key: 'Escape' });
  expect(onClose).toHaveBeenCalledOnce();
});
