import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { readEditPeriod } from '@/src/app/update/quarterlyEditLinks';
import { BuildingMetricsEditModal } from '../BuildingMetricsEditModal';

const api = vi.hoisted(() => ({ from: vi.fn(), scope: vi.fn(), settings: vi.fn(), resolve: vi.fn() }));
vi.mock('@/src/services/supabaseClient', () => ({ supabase: { from: api.from } }));
vi.mock('@/src/services/buildingIdentity', () => ({ resolveBuildingId: api.resolve }));

const configured = {
  data: [
    { key: 'current_submission_year', value: '2026' },
    { key: 'current_submission_quarter', value: '3' },
  ],
  error: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  api.resolve.mockResolvedValue('building-a');
  api.settings.mockResolvedValue(configured);
  api.scope.mockResolvedValue({ data: { id: 'building-a' }, error: null });
  api.from.mockImplementation(table => {
    switch (table) {
      case 'app_settings': return { select: () => ({ in: () => ({ abortSignal: api.settings }) }) };
      case 'buildings': {
        const query = { select: () => query, eq: vi.fn(() => query), abortSignal: () => query, maybeSingle: api.scope };
        return query;
      }
      default: throw new Error(`Unexpected table: ${table}`);
    }
  });
});

const props = { buildingId: 'legacy-a', buildingName: '测试楼', isOpen: true, onClose: vi.fn() };

it('links to the canonical building in the configured quarter using only read queries', async () => {
  render(<BuildingMetricsEditModal {...props} />);
  const link = await screen.findByRole<HTMLAnchorElement>('link', { name: '前往季度代改' });
  const target = new URL(link.href);
  expect(target.pathname).toBe('/update');
  expect(target.searchParams.get('mode')).toBe('all');
  expect(target.searchParams.get('buildingId')).toBe('building-a');
  expect(readEditPeriod(target.searchParams)).toEqual({ year: 2026, quarter: 3 });
  expect(api.from.mock.calls).toEqual([['app_settings'], ['buildings']]);
  expect(api.resolve).toHaveBeenCalledWith(expect.anything(), 'legacy-a');
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
});

it('offers a retry after a settings failure and never exposes an incomplete link', async () => {
  api.settings.mockResolvedValueOnce({ data: [], error: { message: 'offline' } });
  render(<BuildingMetricsEditModal {...props} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('暂时无法确认楼宇或当前填报季度');
  expect(screen.queryByRole('link', { name: '前往季度代改' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '重新读取' }));
  expect(await screen.findByRole('link', { name: '前往季度代改' })).toBeVisible();
});

it('does not offer direct editing for a project outside the quarterly scope', async () => {
  api.scope.mockResolvedValueOnce({ data: null, error: null });
  render(<BuildingMetricsEditModal {...props} />);
  expect(await screen.findByText('该项目未纳入当前季度的在跟楼宇范围。')).toBeVisible();
  expect(screen.queryByRole('link', { name: '前往季度代改' })).not.toBeInTheDocument();
});
