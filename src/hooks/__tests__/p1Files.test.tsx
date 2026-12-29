import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFormDraft } from '../useFormDraft';
import { useFileFormDraft, draftOriginal, sourceMetadata, downloadOriginal } from '../useFileFormDraft';
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { draftStore } from '@/src/lib/drafts/localStore';
import { DRAFT_FORMS, formDraft, type DraftForm } from '@/src/lib/drafts/registry';
import { cleanDraft } from '@/src/lib/drafts/security';
import * as attachments from '@/src/lib/drafts/attachments';
import * as account from '@/src/components/SessionProvider';

const storage = vi.hoisted(() => ({ from: vi.fn(), download: vi.fn() }));
vi.mock('@/src/services/supabaseClient', () => ({ supabase: { storage } }));
let ws: ReturnType<typeof formHarness>;
beforeEach(() => {
  ws = formHarness();
  storage.download.mockReset();
  storage.from.mockReset().mockReturnValue({ download: storage.download });
});
afterEach(() => { cleanup(); ws.restore(); });
const form = formDraft('feedback');
const renderFiles = () => renderHook(() => useFileFormDraft({
  form, value: { title: '截图' }, dirty: false, onRecover: vi.fn(),
}));

describe('全站表单编辑保护', () => {
  // Business groups can insert keys anywhere. Every registered form must be exercised.
  const forms = Object.keys(DRAFT_FORMS) as DraftForm[];
  it.each(forms)('%s 只在编辑态读取，确认前关闭再开可找回', async key => {
    const id = formDraft(key, 'one');
    const recover = vi.fn();
    const mounted = renderHook((enabled: boolean) => useFormDraft({ form: id, enabled, onRecover: recover }), { initialProps: false });
    expect(ws.actions).toEqual([]);
    mounted.rerender(true);
    await waitFor(() => expect(mounted.result.current.cloud.ready).toBe(true));
    const state = { text: '合成草稿', selected: ['A', 'B'], review: { revision: 2 } };
    await act(async () => { await mounted.result.current.prepare(state); });
    mounted.unmount();
    const next = renderHook(() => useFormDraft({ form: id, onRecover: recover }));
    await waitFor(() => expect(next.result.current.offered).toBe(true));
    expect(recover).not.toHaveBeenCalled();
    act(() => next.result.current.recover());
    expect(recover).toHaveBeenCalledWith(state);
    expect(ws.saved()).toHaveLength(1);
    expect(ws.first().status).toBe('active');
  });

  it('验证码、分享口令、最终执行勾选和横跨富文本分段的敏感字段均不会取代安全版本', async () => {
    const filtered = cleanDraft({ note: '普通备注', verificationCode: 'invalid', sharePassword: 'invalid',
      confirmDelete: true, confirmPublish: true, finalApproval: true, publishChecked: true, apiKey: 'invalid',
      executeConfirm: true, 确认提交: true, nested: { password: 'invalid' } });
    expect(filtered).toEqual({ note: '普通备注', nested: {} });
    const { result } = renderHook(() => useFormDraft({ form, onRecover: vi.fn() }));
    await waitFor(() => expect(result.current.cloud.ready).toBe(true));
    await act(async () => { await result.current.prepare({ text: '安全正文' }); });
    await act(async () => {
      await expect(result.current.prepare({ segments: [{ text: '密', bold: true }, { text: '码：示例' }] })).rejects.toThrow('未保存');
      await expect(result.current.prepare({ text: '验证码：示例' })).rejects.toThrow('未保存');
    });
    expect(ws.first().data.form).toEqual({ text: '安全正文' });
    expect(JSON.stringify(ws.actions)).not.toContain('示例');
    await act(async () => { await result.current.prepare({ text: '修正后的正文' }); });
    expect(ws.first().data.form).toEqual({ text: '修正后的正文' });
  });

  it('匿名、退出和模拟只读账号不创建任何云端队列', async () => {
    const app = vi.mocked(account.useAppSession);
    app.mockReturnValue({ status: 'unauthenticated', session: null } as ReturnType<typeof account.useAppSession>);
    const hook = renderHook(() => useFormDraft({ form: formDraft('pitchCalculator', 'share'), dirty: true,
      value: { area: 120, note: '本地试算' }, onRecover: vi.fn() }));
    expect(hook.result.current.cloud.identity).toBeUndefined();
    app.mockReturnValue({ ...ws.account, session: { ...ws.account.session!, user: { id: crypto.randomUUID() } } } as ReturnType<typeof account.useAppSession>);
    hook.rerender();
    await act(async () => { await hook.result.current.waitLocal(); });
    expect(ws.actions).toEqual([]);
    expect(await draftStore.pending(ws.owner)).toEqual([]);
  });

  it('上传回执丢失后从本机原件恢复，复用准备与确认编号。新文件不被旧版回执移除', async () => {
    const local = new Map<string, File>();
    vi.spyOn(draftStore, 'original').mockImplementation(async (_scope, slot, file) => {
      if (file) local.set(slot, file);
      return local.get(slot);
    });
    const send = vi.spyOn(attachments, 'attachmentTransfer').mockImplementation((identity, file) => async () => {
      throw new Error('interrupted ' + identity.module + file.size);
    });
    const source = draftOriginal(new File(['image'], '截图.png', { type: 'image/png' }));
    const page = renderFiles();
    await waitFor(() => expect(page.result.current.cloud.ready).toBe(true));
    act(() => page.result.current.setItems([source]));
    await act(async () => { await page.result.current.waitLocal(); await page.result.current.cloud.flush?.(true); });
    await waitFor(() => expect(page.result.current.progress.failed).toBe(1));
    expect(ws.first().data.form).toMatchObject({ originals: [{ slot: source.slot, completion: source.completion }] });
    expect(JSON.stringify(ws.first().data)).not.toContain('"file":');
    page.unmount();
    const receipt = { file_id: crypto.randomUUID(), object_path: '', size: source.size, name: source.name, media_type: source.media_type };
    receipt.object_path = [ws.owner, ws.first().id, receipt.file_id].join('/');
    send.mockImplementation(() => async () => receipt);
    const second = renderFiles();
    await waitFor(() => expect(second.result.current.offered).toBe(true));
    act(() => second.result.current.recover());
    await waitFor(() => expect(second.result.current.progress.synced).toBe(1));
    expect(second.result.current.files[0]).toBe(source.file);
    expect(send.mock.calls.map(call => call[4])).toEqual([0, 1].map(() => ({ prepare: source.slot, complete: source.completion })));
    const revision = await act(async () => second.result.current.prepare());
    const newer = draftOriginal(new File(['next'], '新截图.png', { type: 'image/png' }));
    act(() => second.result.current.setItems([newer]));
    await act(async () => {
      await second.result.current.waitLocal();
      expect(await second.result.current.complete(revision)).toBe(false);
    });
    expect(second.result.current.items[0].slot).toBe(newer.slot);
    expect(ws.first().status).toBe('active');
  });
});

it.each(['org-1', 'pitch-unbound'])('Pitch 副本从同一账号的 %s 取回原件，以新编号独立暂存，保留副本的需求', async origin => {
  const { usePitchBriefDraft } = await import('@/src/components/pitch-v2/usePitchBriefDraft');
  const file = new File(['example'], '需求.md', { type: 'text/markdown' });
  const source = draftOriginal(file);
  const original = formDraft('pitchEditor', 'parent');
  const child = formDraft('pitchEditor', 'copy');
  if (origin === 'org-1') ws.seed(original, { prompt: '父稿文本', originals: [source] }, 'org-1');
  vi.spyOn(draftStore, 'original').mockImplementation(async (scope, slot, supplied) => {
    if (scope.draft_id === original.draftId && scope.organization_id === origin && scope.owner_id === ws.owner && slot === source.slot) return file;
    return supplied;
  });
  const edit = vi.fn(), change = vi.fn();
  const panel = renderHook(() => usePitchBriefDraft({
    draft: { id: 'copy', title: '副本', scenario: 'site-selection', prompt: '副本的文本', step: 'brief',
      originalIds: [source.slot], pendingOriginalIds: [source.slot], originalSourceId: 'parent' },
    enabled: true, organizationId: 'org-1', edit, change,
  }));
  await waitFor(() => expect(edit).toHaveBeenCalled());
  const id = edit.mock.calls[0][0].originalIds[0];
  expect(id).not.toBe(source.slot);
  expect(draftStore.original).toHaveBeenCalledWith(expect.objectContaining({ draft_id: child.draftId,
    owner_id: ws.owner, organization_id: 'org-1' }), id, file);
  expect(change).not.toHaveBeenCalled();
  panel.unmount();
});

it('图表重名行另存，删行或移除序列后只移动受影响的临时输入', async () => {
  const { shiftChartCell } = await import('@/src/components/pitch-v2/CanvasDraft');
  expect(shiftChartCell('chart:3:1','row', 2, -1)).toBe('chart:2:1');
  expect(shiftChartCell('chart:2:1','row', 2, -1)).toBeUndefined();
  expect(shiftChartCell('chart:3:1','column', 0, -1)).toBe('chart:3:0');
  expect(shiftChartCell('chart:3:xAxis','column', 0, -1)).toBe('chart:3:xAxis');
  expect(shiftChartCell('chart:3:xAxis','row', 3, 1)).toBe('chart:4:xAxis');
});


it('团队范例只恢复排版骨架，切换团队不带入或静默发布', async () => {
  const { useTeamSlides } = await import('@/src/components/pitch-v2/useTeamSlides');
  const { createSampleSiteSelectionDeck } = await import('@/src/lib/pitch-v2/sample-deck');
  const { teamSlideSkeleton } = await import('@/src/lib/pitch-v2/team-slides');
  const client = await import('@/src/components/pitch-v2/client');
  vi.spyOn(client, 'pitchHeaders').mockResolvedValue({ Authorization: '' });
  const example = teamSlideSkeleton({ ...createSampleSiteSelectionDeck().slides[0], speakerNotes: '不要复用此备注' });
  const id = crypto.randomUUID();
  ws.seed(formDraft('pitchExample', 'pending'), { items: [{ id, slide: example, canDelete: true }] }, 'team-a');
  const calls = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ items: [] }));
  vi.stubGlobal('fetch', calls);
  const hook = renderHook((org: string) => useTeamSlides(ws.owner, org), { initialProps: 'team-a' });
  expect(ws.actions).toHaveLength(0);
  await act(async () => { await hook.result.current.refresh(); });
  await waitFor(() => expect(hook.result.current.draft.offered).toBe(true));
  act(() => hook.result.current.draft.recover());
  expect(hook.result.current.localIds).toEqual([id]);
  expect(JSON.stringify(hook.result.current.items)).not.toContain('不要复用此备注');
  hook.rerender('team-b');
  expect(hook.result.current.items).toEqual([]);
  expect(calls.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
});

it('另一台设备先恢复原件回执，再从本人私有目录取回文件。未选择恢复时不访问存储', async () => {
  const raw = new File(['batch'], '拍摄记录.png', { type: 'image/png' });
  const source = sourceMetadata(draftOriginal(raw));
  const cloud = ws.seed(form, { title: '截图', originals: [source] });
  const id = crypto.randomUUID(), path = [ws.owner, cloud.id, id].join('/');
  const { name, size, media_type } = source;
  const recover = vi.spyOn(attachments, 'recoverDraftAttachment').mockResolvedValue({
    name, size, media_type, file_id: id, object_path: path,
  });
  const save = vi.spyOn(draftStore, 'original').mockImplementation(async (_identity, _slot, file) => file);
  storage.download.mockResolvedValue({ data: raw });
  const page = renderFiles();
  await waitFor(() => expect(page.result.current.offered).toBe(true));
  expect(storage.from).not.toHaveBeenCalled();
  expect(recover).not.toHaveBeenCalled();
  act(() => page.result.current.recover());
  await waitFor(() => expect(page.result.current.files[0]?.name).toBe(raw.name));
  expect(page.result.current.progress).toMatchObject({ missing: 0, failed: 0, synced: 1 });
  expect(recover).toHaveBeenCalledWith(page.result.current.cloud.identity, { name, size, media_type },
    { prepare: source.slot, complete: source.completion }, expect.any(AbortSignal));
  expect(storage.from).toHaveBeenCalledWith('workspace-drafts');
  expect(storage.download.mock.calls).toEqual([[path]]);
  expect(save).toHaveBeenLastCalledWith(page.result.current.cloud.identity, source.slot, page.result.current.files[0]);
});

it('归属、路径、大小或格式不匹配的原件不能成为可提交文件', async () => {
  const source = sourceMetadata(draftOriginal(new File(['batch'], '拍摄记录.png', { type: 'image/png' })));
  const cloud = ws.seed(form, { title: '截图', originals: [source] });
  const id = crypto.randomUUID(), path = [ws.owner, cloud.id, id].join('/');
  const inspect = (object_path: string, file_id = id) => downloadOriginal(cloud, cloud.id, {
    ...source, attachment: { name: source.name, size: source.size, media_type: source.media_type, file_id, object_path },
  }, new AbortController().signal);
  await expect(inspect(path.replace(ws.owner, crypto.randomUUID()))).rejects.toThrow('原件信息不匹配');
  await expect(inspect(path.replace(cloud.id, crypto.randomUUID()))).rejects.toThrow('原件信息不匹配');
  await expect(inspect(path + '/other', id + '/other')).rejects.toThrow('原件信息不匹配');
  expect(storage.from).not.toHaveBeenCalled();
  storage.download.mockResolvedValueOnce({ data: new Blob(['truncated'], { type: 'image/png' }) })
    .mockResolvedValueOnce({ data: new Blob(['batch'], { type: 'image/gif' }) });
  await expect(inspect(path)).rejects.toThrow('未能读取原件');
  await expect(inspect(path)).rejects.toThrow('原件格式与登记信息不一致');
});

it('升级前离线收藏的范例仍留在原团队，重连时仅由用户选择是否发布', async () => {
  const { useTeamSlides } = await import('@/src/components/pitch-v2/useTeamSlides');
  const { createSampleSiteSelectionDeck } = await import('@/src/lib/pitch-v2/sample-deck');
  const { teamSlideSkeleton } = await import('@/src/lib/pitch-v2/team-slides');
  const client = await import('@/src/components/pitch-v2/client');
  vi.spyOn(client, 'pitchHeaders').mockResolvedValue({ Authorization: '' });
  const item = { slide: teamSlideSkeleton(createSampleSiteSelectionDeck().slides[0]), id: crypto.randomUUID(), canDelete: true };
  localStorage.setItem('pitch-v2-team-slides:' + ws.owner, JSON.stringify([item]));
  const requests = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ items: [] }));
  vi.stubGlobal('fetch', requests);
  const team = renderHook((org?: string) => useTeamSlides(ws.owner, org), { initialProps: undefined as string | undefined });
  expect(team.result.current.localIds).toEqual([item.id]);
  expect(requests).not.toHaveBeenCalled();
  team.rerender('colliers-china');
  expect(team.result.current.localIds).toEqual([item.id]);
  await act(async () => { await team.result.current.refresh(); });
  expect(requests).toHaveBeenCalledTimes(1);
  expect(requests.mock.calls[0][1]?.headers).toMatchObject({
    'x-pitch-draft-owner': ws.owner, 'x-pitch-draft-org': 'colliers-china',
  });
  expect(requests.mock.calls[0][1]?.method).toBeUndefined();
  team.rerender('different-team');
  expect(team.result.current.localIds).toEqual([]);
});

it('同一个原件再次加入队列时，按各自的编号登记且不复用上一份的上传回执', async () => {
  const file = new File(['two attachments'], '草稿.png', { type: 'image/png' });
  vi.spyOn(draftStore, 'original').mockImplementation(async (_identity, _slot, value) => value);
  const source = draftOriginal(file);
  const second = draftOriginal(file);
  const send = vi.spyOn(attachments, 'attachmentTransfer').mockImplementation((_key, _file, _request, _upload, op) => async () => ({
    file_id: op!.prepare, object_path: [ws.owner, ws.first().id, op!.prepare].join('/'),
    name: file.name, media_type: file.type, size: file.size,
  }));
  const page = renderFiles();
  await waitFor(() => expect(page.result.current.cloud.ready).toBe(true));
  act(() => page.result.current.setItems([source, second]));
  await act(async () => { await page.result.current.waitLocal(); await page.result.current.cloud.flush?.(true); });
  await waitFor(() => expect(page.result.current.progress.synced).toEqual(2));
  expect(page.result.current.items.map(row => row.attachment?.file_id)).toEqual([source.slot, second.slot]);
  expect(send.mock.calls.map(call => call[4])).toEqual([source, second].map(item => ({
    prepare: item.slot, complete: item.completion,
  })));
  act(() => page.result.current.setFiles([file, file, file]));
  const slots = page.result.current.items.map(item => item.slot);
  expect(slots.slice(0, 2)).toEqual([source.slot, second.slot]);
  expect(new Set(slots).size).toBe(3);
});

it('首次写本机暂时失败，队列随后成功传输会清除错误提示', async () => {
  const source = draftOriginal(new File(['retry'], '恢复.png', { type: 'image/png' }));
  vi.spyOn(draftStore, 'original').mockRejectedValueOnce(new Error('temporary'))
    .mockImplementation(async (_identity, _slot, file) => file);
  vi.spyOn(attachments, 'attachmentTransfer').mockImplementation(() => async () => ({
    file_id: source.slot, name: source.name, media_type: source.media_type, size: source.size,
    object_path: [ws.owner, ws.first().id, source.slot].join('/'),
  }));
  const page = renderFiles();
  await waitFor(() => expect(page.result.current.cloud.ready).toBe(true));
  act(() => page.result.current.setItems([source]));
  await waitFor(() => expect(page.result.current.progress.failed).toBe(1));
  await act(async () => { await page.result.current.cloud.flush?.(true); });
  await waitFor(() => expect(page.result.current.progress.synced).toBe(1));
  expect(page.result.current.progress.failed).toBe(0);
});

it('切到另一条反馈再回来，不能只带回原件、丢掉同版正文或自动创建空白覆盖', async () => {
  const one = formDraft('feedbackReply', 'one');
  const source = draftOriginal(new File(['answer'], '回复.png', { type: 'image/png' }));
  const hook = renderHook((id: string) => useFileFormDraft({
    form: formDraft('feedbackReply', id), enabled: false, value: { reply: '' }, onRecover: vi.fn(),
  }), { initialProps: 'one' });
  act(() => hook.result.current.setItems([source]));
  expect(hook.result.current.files).toEqual([source.file]);
  hook.rerender('two');
  expect(hook.result.current.files).toHaveLength(0);
  hook.rerender('one');
  expect(hook.result.current.files).toHaveLength(0);
  expect(ws.saved().find(item => item.draft_id === one.draftId)).toBeUndefined();
});

it('页面已经拆除后最后一笔保存才结束，仍能解除原页面的全部监听', async () => {
  const { bindDraftLifecycle } = await import('@/src/lib/drafts/lifecycle');
  const old = Object.assign(new EventTarget(), { document: new EventTarget() });
  vi.stubGlobal('window', old);
  const callback = vi.fn();
  const stop = bindDraftLifecycle(callback, callback, callback);
  old.dispatchEvent(new Event('online'));
  expect(callback).toHaveBeenCalledTimes(1);
  Object.defineProperty(old, 'removeEventListener', { value: undefined });
  Object.defineProperty(old.document, 'removeEventListener', { value: undefined });
  stop();
  for (const event of ['online', 'offline', 'pagehide', 'pageshow']) old.dispatchEvent(new Event(event));
  old.document.dispatchEvent(new Event('visibilitychange'));
  expect(callback).toHaveBeenCalledTimes(1);
});
