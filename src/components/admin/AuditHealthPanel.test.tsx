import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import type { AuditHealth } from './useAuditHealth';
import { AuditHealthPanel, DraftSafety } from './AuditHealthPanel';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/src/services/supabaseClient', () => ({ supabase: { rpc } }));
vi.mock('@/src/utils/audit', () => ({ getAuditQueueHealth: () => ({}) }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); rpc.mockReset(); });

const data = {
  stale_sync: 5, open_conflicts: 4, failed_files: 3, pending_submissions: 2, pending_files: 1,
  save_attempts: 20, save_successes: 19, save_mean_ms: 12.3, restore_attempts: 0, restore_successes: 0,
  denied_24h: 1, failures_24h: 3, admin_restores_24h: 0, body: 'never-display-draft-content',
};

it('只展示草稿安全聚合值，区分失败、未完成和无样本', () => {
  const { rerender } = render(<DraftSafety data={data} />);
  const value = (label: string) => screen.getByText(label).nextElementSibling?.textContent;
  expect(value('超过 1 小时未同步')).toBe('5');
  expect(value('待处理冲突')).toBe('4');
  expect(value('附件失败')).toBe('3');
  expect(value('提交结果待确认')).toBe('2');
  expect(value('超过 1 小时未完成的附件')).toBe('1');
  expect(screen.getByLabelText('当前待处理')).toHaveTextContent('超过 1 小时未完成的附件');
  expect(value('上云成功率')).toBe('95%（19/20）');
  expect(value('上云平均耗时（服务端）')).toBe('12.3 毫秒');
  expect(value('版本恢复成功率')).toBe('—');
  expect(document.body.textContent).not.toContain(data.body);
  expect(screen.getByText(/模块草稿接入覆盖率/)).toHaveTextContent('100%');
  rerender(<DraftSafety />);
  expect(value('待处理冲突')).toBe('—');
  expect(value('上云成功率')).toBe('—');
  expect(rpc).not.toHaveBeenCalled();
});

it('打开健康监控不读草稿，找回保留天数不保存策略、不执行清理', async () => {
  const workspace = formHarness();
  workspace.seed(formDraft('auditRetention'), { days: 180, automatic_cleanup: true });
  const health: AuditHealth = { drafts: data, summary: {
    inspected: 0, failures: 0, unknown_actors: 0, denied: 0, deletes: 0, exports: 0, last_write: null, lag_p95_ms: null,
  }, pending_operations: 0, storage_bytes: 0, estimated_rows: 0, retention: { ordinary_days: 90, automatic_cleanup: false } };
  render(<AuditHealthPanel health={health} error="" refresh={vi.fn()} onShowComplete={vi.fn()} />);
  expect(workspace.actions).toEqual([]);
  const days = screen.getByLabelText('普通事件建议保留天数');
  fireEvent.focus(days);
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
  await screen.findByText(/已找回建议天数/);
  expect(days).toHaveValue(180);
  expect(screen.getByText(/自动清理关闭/)).toBeVisible();
  expect(rpc).not.toHaveBeenCalled();
  expect(workspace.actions.every(item => item.action === 'get')).toBe(true);
});

it('发件箱独立展示死信、等待秒数和两张表含索引的容量，空队列不显示虚构时长', () => {
  formHarness();
  const health: AuditHealth = {
    outbox: { pending: 7, retrying: 6, oldest: null, dead_letter_count: 4, oldest_pending_age_seconds: 125 },
    summary: { inspected: 1, failures: 0, unknown_actors: 0, denied: 0, deletes: 0, exports: 0, last_write: null, lag_p95_ms: null },
    pending_operations: 0, storage_bytes: 5242880, outbox_storage_bytes: 1572864, estimated_rows: 3,
    retention: { ordinary_days: 90, automatic_cleanup: false },
  };
  const props = { error: '', refresh: vi.fn(), onShowComplete: vi.fn() };
  const { rerender } = render(<AuditHealthPanel health={health} {...props} />);
  const value = (label: string) => screen.getByText(label).nextElementSibling?.textContent;
  expect(value('审计记录占用（含索引）')).toBe('5.0 MiB');
  expect(value('发件箱占用（含索引）')).toBe('1.5 MiB');
  expect(value('最长等待时间')).toBe('125 秒');
  expect(value('重试耗尽，待人工处理')).toBe('4 条');
  expect(value('待写入')).toBe('7 条');
  expect(value('其中正在重试')).toBe('6 条');
  rerender(<AuditHealthPanel {...props} health={{ ...health, outbox: { pending: 0, retrying: 0, oldest: null } }} />);
  expect(value('最长等待时间')).toBe('—');
  expect(value('重试耗尽，待人工处理')).toBe('—');
  expect(rpc).not.toHaveBeenCalled();
});
