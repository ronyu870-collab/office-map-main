import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { LeaseTransaction } from '@/src/types/lease-transaction';
import { TeamSubmissionMonitor } from '../components/TeamSubmissionMonitor';
import { calculateTeamWeeks } from '../teamMonitoringStats';

const fixtures = vi.hoisted(() => ({
  rows: [
    { id: 'a', company: '本周甲公司', submitter_id: 'a', submitter_name: '顾问甲', created_at: '2026-11-10T12:00:00Z' },
    { id: 'b', company: '历史乙公司', submitter_id: 'b', submitter_name: '顾问乙', created_at: '2026-10-16T12:00:00Z' },
  ].map((row): LeaseTransaction => ({ ...row, new_building: '测试楼宇', transaction_year: 2026, transaction_quarter: 'Q4' })),
  brokers: [{ user_id: 'a', name: '顾问甲' }, { user_id: 'b', name: '顾问乙' }],
}));
vi.mock('@/src/services/Auth', () => ({ getSessionFast: async () => ({ role: 'admin' }) }));
vi.mock('@/src/services/leaseTransactionSubmitService', () => ({
  getAllBrokers: async () => fixtures.brokers,
  getAllSubmissions: async () => fixtures.rows,
}));
vi.mock('@/src/utils/audit', () => ({ logAction: vi.fn() }));
vi.mock('../components/AdminLeaseExportButton', () => ({ AdminLeaseExportButton: () => null }));
vi.mock('../components/LeaseTransactionHistoryDrawer', () => ({ LeaseTransactionHistoryDrawer: () => null }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('团队监控的周度统计', () => {
  it('以本地周一零点为界，跨夏令时和跨年都不提前或延后换周', () => {
    expect(calculateTeamWeeks(new Date(2026, 4, 3, 23, 59, 59, 999)).currentWeekNumber).toBe(0);
    for (const [monday, number] of [
      [new Date(2026, 4, 4), 1],
      [new Date(2026, 9, 26), 26],
      [new Date(2026, 10, 2), 27],
      [new Date(2027, 0, 4), 36],
    ] as const) {
      const sundayEnd = new Date(monday.getTime() - 1);
      const { weeks, currentWeekNumber } = calculateTeamWeeks(monday);
      expect(currentWeekNumber).toBe(number);
      expect(weeks[number - 1].startDate).toEqual(monday);
      expect(calculateTeamWeeks(sundayEnd).currentWeekNumber).toBe(number - 1);
      if (number > 1) expect(weeks[number - 2].endDate).toEqual(sundayEnd);
    }
  });

  it('周日打开的表跨过本地周一零点后标明新的一周', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2027, 0, 3, 23, 59, 59));
    await React.act(async () => { render(<TeamSubmissionMonitor userRole="admin" />); });
    const stats = screen.getByRole('region', { name: '周度统计' });
    expect(stats.querySelector('[aria-current="date"]')).toHaveTextContent('第 35 周');
    React.act(() => { vi.advanceTimersByTime(1000); });
    expect(stats.querySelector('[aria-current="date"]')).toHaveTextContent('第 36 周');
    expect(stats.querySelector('[aria-current="date"]')).toHaveTextContent('1.4-1.10');
  });

  it('展开全部周次或定位本周时避开固定姓名列，能回到汇总，不滚动整页', async () => {
    vi.setSystemTime(new Date(2027, 0, 1, 12));
    const user = userEvent.setup();
    render(<TeamSubmissionMonitor userRole="admin" />);
    const stats = await screen.findByRole('region', { name: '周度统计' });
    const headers = within(stats).getAllByRole('columnheader');
    const selected = headers.filter(header => header.getAttribute('aria-current') === 'date');
    expect(selected).toHaveLength(1);
    const [week] = selected;
    expect(week).toHaveTextContent('第 35 周');
    expect(week).toHaveTextContent('12.28-1.3');
    const pageScroll = vi.fn();
    Object.defineProperty(week, 'scrollIntoView', { value: pageScroll });
    Object.defineProperty(stats, 'clientWidth', { value: 400 });
    vi.spyOn(stats, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 80, 400, 200));
    vi.spyOn(headers[0], 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 80, 100, 40));
    vi.spyOn(week, 'getBoundingClientRect').mockImplementation(() => new DOMRect(1530 - stats.scrollLeft, 80, 80, 40));

    expect(stats.scrollLeft).toBe(0);
    await user.click(screen.getByRole('button', { name: '全部周次' }));
    expect(stats.scrollLeft).toBe(1300);
    stats.scrollLeft = 400;
    const locate = screen.getByRole('button', { name: '定位本周' });
    expect(locate).toHaveAttribute('aria-controls', stats.id);
    locate.focus();
    await user.keyboard('{Enter}');
    expect(locate).toHaveFocus();
    expect(stats.scrollLeft).toBe(1300);
    await user.click(screen.getByRole('button', { name: '回到汇总' }));
    expect(stats.scrollLeft).toBe(0);
    expect(pageScroll).not.toHaveBeenCalled();
  });

  it('没有周数据时不显示定位操作', async () => {
    vi.setSystemTime(new Date(2026, 3, 1));
    render(<TeamSubmissionMonitor userRole="admin" />);
    expect(await screen.findByText('暂无周数据')).toBeVisible();
    expect(screen.queryByRole('button', { name: /定位本周|全部周次|回到汇总/ })).toBeNull();
  });

  it('returns the weekly table to its start after browsing history and keeps the selected broker details', async () => {
    vi.setSystemTime(new Date('2026-11-11T12:00:00Z'));
    const user = userEvent.setup();
    render(<TeamSubmissionMonitor userRole="admin" />);
    const showWeeks = await screen.findByRole('button', { name: '全部周次' });
    const stats = screen.getByRole('region', { name: '周度统计' });
    const scrollIntoView = vi.fn();
    expect(showWeeks).toHaveAttribute('aria-controls', stats.id);
    await user.click(showWeeks);
    const hideWeeks = screen.getByRole('button', { name: '收起各周' });
    expect(hideWeeks).toHaveAttribute('aria-expanded', 'true');
    expect(within(stats).getByRole('columnheader', { name: /第 1 周/ })).toBeVisible();
    stats.scrollLeft = 500;

    // jsdom has no scrollIntoView. Stub only the live detail region target.
    Object.defineProperty(screen.getByRole('region', { name: '成交明细' }), 'scrollIntoView', { value: scrollIntoView });
    await user.click(within(stats).getByRole('button', { name: '顾问甲' }));
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    expect(screen.getByRole('heading', { name: '顾问甲 的成交填报明细' })).toBeVisible();
    expect(screen.getByText('本周甲公司')).toBeVisible();
    expect(screen.queryByText('历史乙公司')).not.toBeInTheDocument();

    await user.click(hideWeeks);
    expect(stats.scrollLeft).toBe(0);
    expect(showWeeks).toHaveAttribute('aria-expanded', 'false');
    expect(showWeeks).toHaveFocus();
    expect(screen.getByRole('heading', { name: '顾问甲 的成交填报明细' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: '显示全部' }));
    expect(screen.getByRole('heading', { name: '团队全量明细' })).toBeVisible();
    expect(screen.getByText('历史乙公司')).toBeVisible();
  });
});
