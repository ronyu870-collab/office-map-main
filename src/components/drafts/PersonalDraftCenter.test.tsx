import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import type { DraftAction } from '@/src/lib/drafts/registry';
import type { DraftData } from '@/src/lib/drafts/types';
import { DraftCenterEntry } from './DraftCenterEntry';

let workspace: ReturnType<typeof formHarness>;
beforeEach(() => { workspace = formHarness(); });
afterEach(() => { cleanup(); workspace.restore(); });

async function open() {
  fireEvent.click(screen.getByRole('button', { name: '个人草稿中心' }));
  await screen.findByRole('dialog', { name: '个人草稿中心' });
}

it('关闭时不加载，查看时只查列表，更换筛选不读取正文', async () => {
  const first = workspace.seed(formDraft('notice'), { slots: ['hidden-notice'] });
  const second = workspace.seed(formDraft('rolePermission'), { capability: 'knowledge', enabled: true });
  second.conflict_count = 1;
  render(<DraftCenterEntry />);
  await act(async () => { await Promise.resolve(); });
  expect(workspace.actions).toEqual([]);
  await open();
  expect(await screen.findByText('首页公告')).toBeVisible();
  expect(screen.queryByText('hidden-notice')).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('有冲突'));
  await waitFor(() => expect(screen.queryByText('首页公告')).not.toBeInTheDocument());
  expect(await screen.findByText('处理冲突')).toBeVisible();
  fireEvent.click(screen.getByText('未提交'));
  await screen.findByText('首页公告');
  fireEvent.change(screen.getByLabelText('业务模块'), { target: { value: first.module } });
  await screen.findByText('首页公告');
  expect(screen.queryByText('处理冲突')).not.toBeInTheDocument();
  expect(workspace.actions.map(item => item.action)).toEqual(['center', 'center', 'center', 'center']);
  expect(workspace.actions[3].input).toMatchObject({ owner_id: workspace.owner, module: 'notice', status: 'active' });
});

it('意外返回其他账户的列表时整页拒绝显示，重试只显示本人', async () => {
  const foreign = workspace.seed(formDraft('notice'), { slots: ['hidden'] });
  workspace.request.mockResolvedValueOnce({ drafts: [{ ...foreign, owner_id: crypto.randomUUID() }] });
  render(<DraftCenterEntry />);
  await open();
  expect(await screen.findByText('未能读取云端草稿。')).toBeVisible();
  expect(screen.queryByText('首页公告')).toBeNull();
  fireEvent.click(screen.getByText('重试'));
  await screen.findByText('首页公告');
});

it.each(['discarded', 'archived'] as const)('找回 %s 版本只恢复草稿，两次确认前不写入', async status => {
  const record = workspace.seed(formDraft('notice'), { slots: ['待核验'] });
  record.status = status;
  record.version = 2;
  const original = workspace.request.getMockImplementation()!;
  workspace.request.mockImplementation(async <T,>(action: DraftAction, input: DraftData) => {
    if (action === 'versions') return { versions: [{
      version: 1, status: 'active', reason: 'before_archive', created_at: record.updated_at,
      actor_id: workspace.owner, data: null,
    }] } as T;
    if (action === 'restore') {
      workspace.actions.push({ action, input });
      record.version++;
      record.status = 'active';
      return { id: record.id, version: record.version, previous_version: 2, operation_id: input.operation_id,
        saved_at: record.updated_at, status: 'active', draft: record } as T;
    }
    return await original(action, input) as T;
  });
  render(<DraftCenterEntry />);
  await open();
  fireEvent.click(await screen.findByText(status === 'archived' ? '已归档' : '已弃用'));
  fireEvent.click(await screen.findByText('查看历史'));
  await waitFor(() => expect(workspace.actions.some(item => item.action === 'get')).toBe(true));
  fireEvent.click(await screen.findByText('恢复此版'));
  expect(workspace.actions.some(item => item.action === 'restore')).toBe(false);
  fireEvent.click(screen.getByText('确认恢复'));
  expect(await screen.findByText(/已恢复为版本 3/)).toBeVisible();
  expect(workspace.actions.filter(item => item.action === 'restore')).toEqual([{
    action: 'restore', input: expect.objectContaining({ owner_id: workspace.owner, version: 1, expected_version: 2 }),
  }]);
  expect(screen.getByText('继续编辑')).toBeVisible();
});

it('试算草稿直接找回面积和免租期，不保存或拼接原分享地址', async () => {
  workspace.seed(formDraft('pitchCalculator', 'share/demo/slide/first'), { areaSqm: 680, freeMonths: 3 });
  render(<DraftCenterEntry />);
  await open();
  fireEvent.click(await screen.findByText('找回试算'));
  expect(await screen.findByText('面积 680 平方米 · 免租 3 个月')).toBeVisible();
  expect(screen.queryByText('继续编辑')).toBeNull();
  expect(JSON.stringify(workspace.actions)).not.toContain('share/demo');
  expect(workspace.actions.every(({ action }) => ['center', 'get', 'versions'].includes(action))).toBe(true);
});

it('已停用入口的历史稿允许恢复和导出，不跳到空白页面', async () => {
  workspace.seed(formDraft('markdownMemo', 'old'), { text: '个人旧记录' });
  render(<DraftCenterEntry />);
  await open();
  fireEvent.click(await screen.findByText('查看存档'));
  expect(await screen.findByText('导出草稿')).toBeEnabled();
  expect(screen.queryByText('继续编辑')).toBeNull();
  expect(screen.queryByText('个人旧记录')).toBeNull();
});
it('版本列表先返回时，必须等到同一份当前记录核对完毕才开放恢复', async () => {
  const record = workspace.seed(formDraft('notice'), { slots: ['未归档前'] });
  record.status = 'archived';
  record.version = 2;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const original = workspace.request.getMockImplementation()!;
  workspace.request.mockImplementation(async <T,>(action: DraftAction, input: DraftData) => {
    if (action === 'get') await gate;
    if (action === 'versions') return { versions: [{ version: 1, status: 'active',
      reason: 'before_archive', created_at: record.updated_at, actor_id: workspace.owner, data: null }] } as T;
    return await original(action, input) as T;
  });
  render(<DraftCenterEntry />);
  await open();
  fireEvent.click(await screen.findByText('已归档'));
  fireEvent.click(await screen.findByText('查看历史'));
  await waitFor(() => expect(workspace.request.mock.calls.some(([action]) => action === 'versions')).toBe(true));
  expect(screen.queryByText('恢复此版')).toBeNull();
  expect(screen.getByText('正在核对草稿状态…')).toBeVisible();
  await act(async () => release());
  expect(await screen.findByText('恢复此版')).toBeEnabled();
});