// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { feedbackRowId, putFeedbackImage, submitFeedbackTransition } from '../feedbackSubmission';
import { addFeedbackComment, createFeedback } from '../feedbackApi';
import { createAdminFeedback } from '../feedbackAdminApi';

const api = vi.hoisted(() => ({
  current: vi.fn(), session: vi.fn(), upload: vi.fn(), download: vi.fn(), insert: vi.fn(), single: vi.fn(), rpc: vi.fn(),
}));
vi.mock('../impersonationHeaders', () => ({ isImpersonationReadOnly: () => Boolean(api.current()) }));
vi.mock('../supabaseClient', () => {
  const table = { insert: api.insert, select: () => table, eq: () => table, single: api.single };
  return { supabase: { auth: { getSession: api.session }, storage: { from: () => ({
    upload: api.upload, download: api.download, getPublicUrl: (path: string) => ({ data: { publicUrl: path } }),
  }) }, from: () => table, rpc: api.rpc } };
});

const draft = { owner_id: crypto.randomUUID(), id: crypto.randomUUID(), version: 3 };
const file = new File(['abc'], 'image.png', { type: 'image/png' });
beforeEach(() => {
  api.session.mockResolvedValue({ data: { session: { user: { id: draft.owner_id } } } });
  api.current.mockReturnValue(null);
});
afterEach(() => vi.resetAllMocks());

it('同一提交重试时重用行号，不同版本另存，模拟或切号期间不写入', async () => {
  const first = await feedbackRowId(draft);
  expect(await feedbackRowId(draft)).toEqual(first);
  expect(await feedbackRowId({ ...draft, version: 4 })).not.toEqual(first);
  api.current.mockReturnValueOnce('simulation');
  await expect(putFeedbackImage('file', file, draft.owner_id, true)).rejects.toThrow('只读');
  api.session.mockResolvedValue({ data: { session: { user: { id: crypto.randomUUID() } } } });
  await expect(submitFeedbackTransition(draft, crypto.randomUUID(), '回复', [], 'resolved', false)).rejects.toThrow('账号已变化');
  expect(api.upload).not.toHaveBeenCalled();
  expect(api.rpc).not.toHaveBeenCalled();
});

it('已上传的反馈图仅在原件字节完全相同时通过重试', async () => {
  api.upload.mockResolvedValue({ error: { statusCode: 409 } });
  api.download.mockResolvedValueOnce({ data: file }).mockResolvedValueOnce({ data: new Blob(['abd']) });
  expect(await putFeedbackImage('same.png', file, draft.owner_id, true)).toBe('same.png');
  await expect(putFeedbackImage('same.png', file, draft.owner_id, true)).rejects.toThrow('图片版本不同');
  expect(api.upload).toHaveBeenCalledWith('same.png', file, expect.objectContaining({ upsert: false }));
});

it('反馈、补充说明和管理员事项遇到重复主键时读取原记录，不做覆盖', async () => {
  const id = await feedbackRowId(draft);
  const issue = crypto.randomUUID();
  const fields = { draft, title: '标题', description: '说明', images: ['image.png'], category: 'bug' as const,
    module: 'general', createdBy: 'example@example.test' };
  const record = { ...fields, id, created_by: fields.createdBy, issue_id: issue, content: '补充' };
  const duplicate = { error: { code: '23505' } };
  api.insert.mockReturnValue({ ...duplicate, select: () => ({ single: () => duplicate }) });
  api.single.mockResolvedValue({ data: record });
  expect(await createFeedback({ ...fields, context: {} })).toMatchObject({ id });
  expect(await addFeedbackComment(issue, '补充', fields.images, fields.createdBy, draft)).toMatchObject({ id });
  await createAdminFeedback({ ...fields, priority: 'medium' });
  expect(api.single).toHaveBeenCalledTimes(3);
  expect(api.insert.mock.calls.every(([data]) => data.id === id)).toBe(true);
  api.single.mockResolvedValueOnce({ data: { ...record, content: '别人修改过' } });
  await expect(addFeedbackComment(issue, '补充', fields.images, fields.createdBy, draft)).rejects.toThrow('核对反馈记录');
});

it.each([false, null, undefined, {}, [true]])('反馈回复缺少明确回执时保留草稿 (%j)', async data => {
  api.rpc.mockResolvedValueOnce({ data, error: null });
  await expect(submitFeedbackTransition(draft, crypto.randomUUID(), '回复', [], 'resolved', false)).rejects.toThrow('核对反馈记录');
});
