import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import { EMPTY_PLAN } from '@/src/lib/admin/dev-plans/model';
import { aiDraftForm, questionFields } from '@/src/features/colliers-ai/client/drafts';
import { HomeQuestionEntry } from '../home/HomeQuestionEntry';
import { CommunicationBoard } from '../CommunicationBoard';
import { DevPlanEditor } from '../admin/project-management/dev-plans/DevPlanEditor';
import { LongTextArea } from '../drafts/LongTextArea';
import { useState } from 'react';
import { draftStore } from '@/src/lib/drafts/localStore';
import * as attachments from '@/src/lib/drafts/attachments';

const push = vi.hoisted(() => vi.fn());
const send = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, prefetch: vi.fn() }) }));
vi.mock('@/src/services/supabaseClient', () => {
  const query = { select: () => query, is: () => query, order: () => query, limit: async () => ({ data: [] }) };
  const channel = { on: () => channel, subscribe: () => channel };
  return { supabase: { auth: { getSession: send }, from: () => query, channel: () => channel, removeChannel: vi.fn() } };
});
vi.mock('@/src/contexts/ImpersonationContext', () => ({ useImpersonation: () => ({ isImpersonating: false }) }));
let ws: ReturnType<typeof formHarness>;
beforeEach(() => { ws = formHarness(); });
afterEach(() => { cleanup(); ws.restore(); });

it('首页只在点击提问框后读取首页私稿，恢复不会发送或跳转', async () => {
  const message = '首页问题，面积五千平方米';
  ws.seed(aiDraftForm('new'), questionFields({ text: '会话中的新问题' }));
  ws.seed(aiDraftForm('new', 'home'), questionFields({ text: message }));
  render(<HomeQuestionEntry scope={{ actorId: ws.owner, effectiveId: ws.owner }} disabled={false} />);
  const field = screen.getByRole('textbox');
  expect(ws.actions).toHaveLength(0);
  fireEvent.focus(field);
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
  expect(field).toHaveValue(message);
  expect(push).not.toHaveBeenCalled();
  expect(ws.actions.map(action => action.action)).toEqual(['get']);
});

it('内部沟通恢复完整富文本和失效回复的提示，不代发消息', async () => {
  const segments = [{ text: '项目反馈', bold: true }, { text: '有新进展', color: 'red' }];
  ws.seed(formDraft('communication', 'market'), { segments, replyToId: 88 });
  render(<CommunicationBoard userEmail="editor@example.test" userName="测试编辑" />);
  const input = await screen.findByRole('textbox', { name: '市场交流消息内容' });
  expect(ws.actions).toHaveLength(0);
  fireEvent.focus(input);
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
  await waitFor(() => expect(input.textContent).toBe('项目反馈有新进展'));
  expect(screen.getByText(/请重新选择回复对象/)).toBeInTheDocument();
  expect(send).not.toHaveBeenCalled();
});

it('十万字指令、执行记录、未正式提交的截图和图注一起恢复', async () => {
  const body = '合成开发指令'.repeat(16666).padEnd(100000, '甲');
  const slot = crypto.randomUUID();
  const upload = new File(['image'], '样例截图.png', { type: 'image/png' });
  const form = formDraft('devPlan', 'new', 'all');
  const record = ws.seed(form, { ...EMPTY_PLAN, title: '新增计划', prompt_body: body, notes: '执行记录甲', base: null,
    planId: crypto.randomUUID(), images: [{ id: slot, caption: '参考图题', pending: true }],
    originals: [{ slot, completion: crypto.randomUUID(), name: upload.name, size: upload.size, media_type: upload.type }],
  });
  vi.spyOn(draftStore, 'original').mockResolvedValue(upload);
  vi.spyOn(attachments, 'attachmentTransfer').mockImplementation(() => async () => ({
    file_id: slot, name: upload.name, size: upload.size, media_type: upload.type, object_path: [ws.owner,record.id,slot].join('/'),
  }));
  vi.stubGlobal('URL', class extends URL { static createObjectURL = () => 'blob:synthetic'; static revokeObjectURL = vi.fn(); });
  const onSaved = vi.fn();
  render(<DevPlanEditor onSaved={onSaved} onRemove={vi.fn()} onBack={vi.fn()} onAction={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
  expect(screen.getByLabelText('开发指令')).toHaveValue(body);
  expect(screen.getByLabelText('备注与执行记录')).toHaveValue('执行记录甲');
  expect(screen.getByLabelText('图 1 图注')).toHaveValue('参考图题');
  expect(await screen.findByRole('img', { name: '参考图题' })).toBeVisible();
  expect(onSaved).not.toHaveBeenCalled();
});

it('多行粘贴在光标范围一次替换，撤销重做可用，超长拒绝整次粘贴不破坏原文', () => {
  const list = '一行文字\n'.repeat(2000);
  const edits = vi.fn();
  function Editor() {
    const [value, setValue] = useState('头尾');
    return <LongTextArea maxLength={list.length + 2} value={value} onValue={next => { edits(next); setValue(next); }} />;
  }
  render(<Editor />);
  const field = screen.getByRole('textbox') as HTMLTextAreaElement;
  field.setSelectionRange(1, 1);
  const paste = () => fireEvent.paste(field, { clipboardData: { files: [], getData: () => list } });
  paste();
  expect(edits).toHaveBeenCalledOnce();
  expect(field).toHaveValue('头' + list + '尾');
  expect(field.selectionStart).toBe(list.length + 1);
  fireEvent.keyDown(field, { key: 'z', metaKey: true });
  expect(field).toHaveValue('头尾');
  fireEvent.keyDown(field, { key: 'z', ctrlKey: true, shiftKey: true });
  expect(field).toHaveValue('头' + list + '尾');
  paste();
  expect(field).toHaveValue('头' + list + '尾');
  expect(field.validationMessage).toContain('原文已保留');
});

it('长正文恢复后立即接受光标处输入，旧正文不会覆盖最后一次修改', async () => {
  const restored = '开发计划按季度复核。\n'.repeat(8500);
  const notify = vi.fn();
  function Editor() {
    const [value, setValue] = useState('');
    return <>
      <button onClick={() => setValue(restored)}>恢复正文</button>
      <LongTextArea value={value} onValue={next => { notify(next); setValue(next); }} />
    </>;
  }
  render(<Editor />);
  const field = screen.getByRole('textbox') as HTMLTextAreaElement;
  fireEvent.click(screen.getByRole('button', { name: '恢复正文' }));
  await waitFor(() => expect(field).toHaveValue(restored));
  expect(notify).not.toHaveBeenCalled();
  fireEvent.focus(field);
  field.setSelectionRange(2, 2);
  const edited = restored.slice(0, 2) + '补充' + restored.slice(2);
  fireEvent.change(field, { target: { value: edited } });
  expect(field).toHaveValue(edited);
  expect(notify).toHaveBeenCalledExactlyOnceWith(edited);
  expect(field).not.toHaveAttribute('readonly');
});

it('恢复旧计划后，截图删除和正文保存都要等用户核对新版本', async () => {
  const api = await import('@/src/services/devPlanApi');
  vi.spyOn(api, 'readPlanImage').mockResolvedValue(new Blob());
  const remove = vi.spyOn(api, 'deletePlanImage');
  vi.stubGlobal('URL', class extends URL { static createObjectURL = () => 'blob:synthetic'; static revokeObjectURL = vi.fn(); });
  const image = { id: crypto.randomUUID(), file_name: '已保存.png', size_bytes: 1, mime_type: 'image/png' as const, sort_order: 0, caption: '' };
  const plan = { ...EMPTY_PLAN, id: crypto.randomUUID(), title: '当前的计划', prompt_body: '新的正文', plan_code: 'TEST',
    created_at: '2026-01-01', updated_at: '2026-01-02', source_issue_id: null, images: [image] };
  ws.seed(formDraft('devPlan', plan.id, 'edit'), { ...EMPTY_PLAN, title: plan.title, planId: plan.id,
    prompt_body: '之前的正文', base: plan.created_at, images: [{ id: image.id, caption: '', pending: false }], originals: [] });
  render(<DevPlanEditor initialPlan={plan} onSaved={vi.fn()} onRemove={vi.fn()} onBack={vi.fn()} onAction={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
  expect(screen.getByLabelText('开发指令')).toHaveValue('之前的正文');
  const button = screen.getByRole('button', { name: '删除图 1' });
  expect(button).toBeDisabled();
  fireEvent.click(button);
  expect(remove).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '保存计划' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: '已核对最新版本' }));
  expect(button).toBeEnabled();
});

it.each(['回读删除结果', '刷新列表'])('%s 带回他人刚保存的计划时，保留我的编辑并阻止用新版本号覆盖', async action => {
  const api = await import('@/src/services/devPlanApi');
  vi.spyOn(api, 'readPlanImage').mockResolvedValue(new Blob());
  vi.stubGlobal('URL', class extends URL { static createObjectURL = () => 'blob:synthetic'; static revokeObjectURL = vi.fn(); });
  vi.stubGlobal('confirm', () => true);
  const image = { id: crypto.randomUUID(), file_name: '参考.png', size_bytes: 1, mime_type: 'image/png' as const, sort_order: 0, caption: '' };
  const plan = { ...EMPTY_PLAN, id: crypto.randomUUID(), title: '执行计划', prompt_body: '起始正文', plan_code: 'TEST',
    created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-02T00:00:00Z', source_issue_id: null, images: [image] };
  const newer = { ...plan, updated_at: '2026-01-03T00:00:00Z', prompt_body: '其他人保存的正文' };
  const remove = vi.spyOn(api, 'deletePlanImage').mockResolvedValue({ ...newer, images: [] });
  const update = vi.spyOn(api, 'updateDevPlan');
  const props = { onSaved: vi.fn(), onRemove: vi.fn(), onBack: vi.fn(), onAction: vi.fn() };
  const page = render(<DevPlanEditor initialPlan={plan} {...props} />);
  fireEvent.change(screen.getByLabelText('开发指令'), { target: { value: '我的未完成编辑' } });
  if (action === '回读删除结果') {
    fireEvent.click(screen.getByRole('button', { name: '删除图 1' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith(plan.id, image.id, ws.owner, plan.updated_at));
  } else {
    page.rerender(<DevPlanEditor initialPlan={newer} {...props} />);
  }
  expect(await screen.findByRole('button', { name: '已核对最新版本' })).toBeEnabled();
  expect(screen.getByText(newer.prompt_body)).toBeInTheDocument();
  expect(screen.getByLabelText('开发指令')).toHaveValue('我的未完成编辑');
  expect(screen.getByRole('button', { name: '保存计划' })).toBeDisabled();
  fireEvent.keyDown(screen.getByLabelText('开发指令'), { key: 's', ctrlKey: true });
  expect(update).not.toHaveBeenCalled();
});
