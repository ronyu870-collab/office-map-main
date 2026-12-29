import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import { NoticeManager } from '../NoticeManager';
import { AdminEditProtection } from '../admin/AdminEditProtection';
import { noticeDraftKey } from '../admin/noticeDraftStorage';

const api = vi.hoisted(() => ({ getActiveNoticeSummaries: vi.fn(), getActiveNoticeContent: vi.fn(), publishNotice: vi.fn(), deactivateNotice: vi.fn() }));
const router = vi.hoisted(() => ({ push: vi.fn() }));
const editor = vi.hoisted(() => ({ update: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/src/services/supabaseClient', () => ({ supabase: { from: (table: string) => ({
  update(fields: unknown) { editor.update(table, fields); return this; },
  eq(key: string, value: unknown) { editor.eq(key, value); return this; },
  select() { return this; },
  maybeSingle: editor.maybeSingle,
}) } }));
vi.mock('@/src/services/apiClient', async (original) => ({
  ...await original<typeof import('@/src/services/apiClient')>(),
  getActiveNoticeSummaries: api.getActiveNoticeSummaries,
  getActiveNoticeContent: api.getActiveNoticeContent,
}));
vi.mock('@/src/services/adminApi', () => api);
vi.mock('@/src/utils/audit', () => ({ logAction: vi.fn() }));
vi.mock('@/src/components/demo', () => ({ MaskedText: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
const published = { id: 'notice-1', content: '已发布公告', updated_by: 'admin@example.test', updated_at: '2026-10-15T00:00:00Z' };
const summary = { id: published.id, contentPreview: published.content, hasMore: false, updated_by: published.updated_by, updated_at: published.updated_at };

beforeEach(() => { sessionStorage.clear(); vi.clearAllMocks(); api.getActiveNoticeSummaries.mockResolvedValue([]); api.publishNotice.mockResolvedValue(published); api.deactivateNotice.mockResolvedValue(undefined); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });
async function open(draftStorageKey?: string) { await act(async () => { render(<NoticeManager adminEmail="admin@example.test" draftStorageKey={draftStorageKey} />); }); }
function drafts() { return screen.getAllByRole('textbox') as HTMLTextAreaElement[]; }
function fill(values: string[]) { values.forEach((value, index) => fireEvent.change(drafts()[index], { target: { value } })); }

describe('notice draft preservation', () => {
  it('recovers only the original account and login session, excluding the published draft', async () => {
    const scope = noticeDraftKey('first-admin', 'first-login');
    await open(scope);
    fill(['待发布甲', '留在草稿乙', '']);
    api.getActiveNoticeSummaries.mockResolvedValue([summary]);
    await act(async () => { fireEvent.click(screen.getAllByText('发布公告')[0]); });
    cleanup();
    for (const otherScope of [noticeDraftKey('first-admin', 'new-login'), noticeDraftKey('second-admin', 'first-login')]) {
      await open(otherScope);
      expect(drafts().map(input => input.value)).toEqual(['', '']);
      cleanup();
    }
    await open(scope);
    expect(drafts().map(input => input.value)).toEqual(['留在草稿乙', '']);
  });

  it.each([0, 1, 2])('publishing slot %i keeps every other draft visible', async (slot) => {
    await open();
    fill(['草稿甲', '草稿乙', '草稿丙']);
    api.getActiveNoticeSummaries.mockResolvedValue([summary]);
    await act(async () => { fireEvent.click(screen.getAllByText('发布公告')[slot]); });
    expect(api.publishNotice).toHaveBeenCalledExactlyOnceWith(['草稿甲', '草稿乙', '草稿丙'][slot], 'admin@example.test');
    expect(drafts().map(input => input.value)).toEqual(['草稿甲', '草稿乙', '草稿丙'].filter((_, index) => index !== slot));
  });

  it('keeps drafts when deleting an active notice', async () => {
    api.getActiveNoticeSummaries.mockResolvedValueOnce([summary]).mockResolvedValue([]);
    await open();
    fill(['保留甲', '保留乙']);
    fireEvent.click(screen.getByText('删除此条'));
    expect(api.deactivateNotice).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '确认删除' })));
    expect(drafts().map(input => input.value)).toEqual(['保留甲', '保留乙', '']);
  });

  it('keeps all input after publishing fails', async () => {
    await open();
    fill(['失败保留', '另一个草稿', '']);
    api.publishNotice.mockRejectedValueOnce(new Error('发布失败'));
    await act(async () => { fireEvent.click(screen.getAllByText('发布公告')[0]); });
    expect(drafts().map(input => input.value)).toEqual(['失败保留', '另一个草稿', '']);
  });

  it('serializes publishing while preserving edits in the other draft slots', async () => {
    let resolve!: (value: typeof published) => void;
    api.publishNotice.mockReturnValueOnce(new Promise(yes => { resolve = yes; }));
    await open();
    fill(['发布甲', '保留乙', '']);
    fireEvent.click(screen.getAllByText('发布公告')[0]);
    expect(drafts()[0]).toBeDisabled();
    const otherDraft = drafts()[1];
    otherDraft.focus();
    fireEvent.change(otherDraft, { target: { value: '乙继续输入' } });
    otherDraft.setSelectionRange(2, 2);
    fireEvent.click(screen.getAllByText('发布公告')[0]);
    expect(api.publishNotice).toHaveBeenCalledTimes(1);
    api.getActiveNoticeSummaries.mockResolvedValue([summary]);
    await act(async () => { resolve(published); });
    expect(drafts()[0]).toBe(otherDraft);
    expect(otherDraft).toHaveValue('乙继续输入');
    expect(otherDraft).toHaveFocus();
    expect(otherDraft.selectionStart).toBe(2);
  });

  it('keeps publication errors next to the draft until the user dismisses them', async () => {
    vi.useFakeTimers();
    await open();
    fill(['正文']);
    api.publishNotice.mockRejectedValueOnce(new Error('发布公告失败：Failed to fetch'));
    await act(async () => fireEvent.click(screen.getAllByText('发布公告')[0]));
    await act(async () => { vi.advanceTimersByTime(30000); });
    expect(screen.getByRole('alert')).toHaveTextContent('连接中断');
    fireEvent.click(screen.getByText('关闭提示'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(drafts()[0]).toHaveValue('正文');
  });

  it('protects visible nonblank drafts only, keeping hidden drafts for their own session', async () => {
    const key = noticeDraftKey('editor', 'current-login');
    sessionStorage.setItem(key, JSON.stringify(['   ', '暂不可见草稿', '']));
    api.getActiveNoticeSummaries.mockResolvedValue([summary, { ...summary, id: 'notice-2' }]);
    await act(async () => { render(<AdminEditProtection>
      <a href="/admin?section=users">用户管理</a>
      <NoticeManager adminEmail="admin@example.test" draftStorageKey={key} />
    </AdminEditProtection>); });
    const unload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(unload()).toBe(false);
    expect(screen.getByText(/还有 1 条草稿/)).toBeInTheDocument();
    fill(['新草稿']);
    expect(unload()).toBe(true);
    fireEvent.click(screen.getByText('用户管理'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '放弃修改' })));
    expect(router.push).toHaveBeenCalledWith('/admin?section=users');
    expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(['', '暂不可见草稿', '']);
    expect(unload()).toBe(false);
  });
});

describe('编辑已生效公告', () => {
  it('恢复已有公告的草稿不会发布，核对正文和新版本后仅归档对应草稿', async () => {
    const ws = formHarness();
    api.getActiveNoticeSummaries.mockResolvedValue([summary]);
    ws.seed(formDraft('noticeEdit', summary.id), { text: '待审正文', originalUpdatedAt: summary.updated_at });
    await open();
    fireEvent.click(screen.getByText('编辑公告'));
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    expect(screen.getByRole('textbox', { name: '公告正文' })).toHaveValue('待审正文');
    expect(editor.update).not.toHaveBeenCalled();
    editor.maybeSingle.mockResolvedValueOnce({ data: { ...published, updated_at: '2026-10-16T01:00:00Z', content: '待审正文' }, error: null });
    fireEvent.click(screen.getByText('保存并更新首页'));
    await waitFor(() => expect(ws.first().status).toBe('archived'));
    expect(editor.update).toHaveBeenCalledTimes(1);
  });

  it('同一条公告在草稿之后被修改时，保留旧稿但不以新版本覆盖', async () => {
    const ws = formHarness();
    api.getActiveNoticeSummaries.mockResolvedValue([summary]);
    ws.seed(formDraft('noticeEdit', summary.id), { text: '另一版正文', originalUpdatedAt: '2026-10-11T00:00:00Z' });
    await open();
    fireEvent.click(screen.getByText('编辑公告'));
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    expect(screen.getByRole('textbox', { name: '公告正文' })).toHaveValue('另一版正文');
    expect(screen.getByText('保存并更新首页').closest('button')).toBeDisabled();
    expect(editor.update).not.toHaveBeenCalled();
    expect(ws.first().status).toBe('active');
  });

  it('离开只询问一次，同时保护已发布正文的修改和新草稿', async () => {
    const key = noticeDraftKey('editor', 'editing-both');
    api.getActiveNoticeSummaries.mockResolvedValue([summary]);
    await act(async () => { render(<AdminEditProtection>
      <a href="/admin?section=users">用户管理</a>
      <NoticeManager adminEmail="admin@example.test" draftStorageKey={key} />
    </AdminEditProtection>); });
    fill(['新稿']);
    fireEvent.click(screen.getByText('编辑公告'));
    const body = screen.getByRole('textbox', { name: '公告正文' });
    fireEvent.change(body, { target: { value: '改稿' } });
    fireEvent.click(screen.getByText('用户管理'));
    expect(screen.getByText(/同时放弃公告正文修改和未发布的公告草稿/)).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByText('继续编辑')));
    expect(router.push).not.toHaveBeenCalled();
    expect(body).toHaveValue('改稿');
    expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(['新稿', '', '']);
    fireEvent.click(screen.getByText('用户管理'));
    await act(async () => fireEvent.click(screen.getByText('放弃修改')));
    expect(router.push).toHaveBeenCalledExactlyOnceWith('/admin?section=users');
    expect(sessionStorage.getItem(key)).toBeNull();
  });

  it('满三条时仍能直接编辑，先取完整正文，按原版本更新且不新增或删除记录', async () => {
    const full = '新公告'.repeat(100);
    const edited = full + '补充';
    const rows = [{ ...summary, hasMore: true }, { ...summary, id: 'notice-2' }, { ...summary, id: 'notice-3' }];
    api.getActiveNoticeSummaries.mockResolvedValue(rows);
    api.getActiveNoticeContent.mockResolvedValueOnce(full);
    editor.maybeSingle.mockResolvedValueOnce({ data: { ...published, updated_at: '2026-10-15T01:00:00Z', content: edited }, error: null });
    await open();
    await act(async () => fireEvent.click(screen.getAllByRole('button', { name: '编辑公告' })[0]));
    expect(api.getActiveNoticeContent).toHaveBeenCalledWith(summary.id, expect.any(AbortSignal));
    const body = screen.getByRole('textbox', { name: '公告正文' });
    expect(body).toHaveValue(full);
    const save = screen.getByText('保存并更新首页').closest('button')!;
    expect(save).toBeDisabled();
    fireEvent.change(body, { target: { value: edited } });
    await act(async () => { fireEvent.click(save); fireEvent.click(save); });
    expect(editor.update).toHaveBeenCalledExactlyOnceWith('notices', expect.objectContaining({ content: edited, updated_by: published.updated_by }));
    expect(editor.eq.mock.calls).toEqual([['id', summary.id], ['is_active', true], ['updated_at', summary.updated_at]]);
    expect(api.publishNotice).not.toHaveBeenCalled();
    expect(api.deactivateNotice).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('公告已更新');
  });

  it('读取全文失败时不能误存摘要，重试后可编辑，其他管理员修改过的公告不会被覆盖', async () => {
    api.getActiveNoticeSummaries.mockResolvedValue([{ ...summary, hasMore: true }]);
    api.getActiveNoticeContent.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce('完整正文');
    editor.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    await open();
    await act(async () => fireEvent.click(screen.getByText('编辑公告')));
    const save = screen.getByText('保存并更新首页').closest('button')!;
    expect(save).toBeDisabled();
    expect(screen.queryByRole('textbox', { name: '公告正文' })).not.toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByText('重试读取正文')));
    const body = screen.getByRole('textbox', { name: '公告正文' });
    fireEvent.change(body, { target: { value: '正在编辑的正文' } });
    await act(async () => fireEvent.click(save));
    expect(screen.getByRole('alert')).toHaveTextContent('已被修改或下架');
    expect(body).toHaveValue('正在编辑的正文');
    expect(save).toBeDisabled();
  });

  it('只对真正变更的公告弹出放弃提示，拒绝放弃可继续编辑', async () => {
    api.getActiveNoticeSummaries.mockResolvedValue([summary]);
    await act(async () => { render(<AdminEditProtection><NoticeManager adminEmail={published.updated_by} /></AdminEditProtection>); });
    fireEvent.click(screen.getByText('编辑公告'));
    const body = screen.getByRole('textbox', { name: '公告正文' });
    fireEvent.change(body, { target: { value: '更新中' } });
    fireEvent.keyDown(body, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: '有尚未保存的修改' })).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '继续编辑' })));
    expect(body).toHaveValue('更新中');
    fireEvent.change(body, { target: { value: summary.contentPreview } });
    await act(async () => fireEvent.click(screen.getByText('取消')));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(editor.update).not.toHaveBeenCalled();
  });
});
