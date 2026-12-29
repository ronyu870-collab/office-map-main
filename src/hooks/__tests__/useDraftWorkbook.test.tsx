import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { isWorkbookSource, useDraftWorkbook, useWorkbookAccount, workbookSource } from '../useDraftWorkbook';
import * as session from '@/src/components/SessionProvider';
import { useDraftOwner } from '../useCloudDraft';
import type { useCloudDraft } from '../useCloudDraft';
import * as transfers from '../useDraftAttachments';
import * as attachments from '@/src/lib/drafts/attachments';
import { DraftError } from '@/src/lib/drafts/api';
import { draftIdentity } from '@/src/lib/drafts/identity';
import { draftStore } from '@/src/lib/drafts/localStore';
import type { DraftFile } from '@/src/lib/drafts/types';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const identity = draftIdentity(crypto.randomUUID(), 'admin', 'import:2026:Q4:one');
const id = crypto.randomUUID();
const file = new File(['synthetic'], '测试.xlsx');
const source = workbookSource(file);
const media_type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const meta = { name: file.name, size: file.size, media_type };
const intent = { prepare: source.slot, complete: source.completion };
const file_id = crypto.randomUUID();
const record: DraftFile = { ...meta, file_id, object_path: [identity.owner_id,id,file_id].join('/') };
it('同一账号的异步身份确认不重建文件输入，切换实际用户、模拟对象或登出仍须隔离', () => {
  const owner = identity.owner_id, second = crypto.randomUUID();
  const state = (status: session.AppSessionStatus, real?: string, effective = real) => ({
    status, session: real ? { session: { user: { id: real } }, user: { id: effective } } : null,
  }) as session.AppSessionContextValue;
  const auth = vi.spyOn(session, 'useAppSession').mockReturnValue(state('loading'));
  const hook = renderHook(() => ({ scope: useWorkbookAccount(owner), writer: useDraftOwner(true) }));
  expect(hook.result.current).toEqual({ scope: [owner, owner], writer: null });
  auth.mockReturnValue(state('unauthenticated'));
  hook.rerender();
  expect(hook.result.current).toEqual({ scope: [owner, owner], writer: null });
  auth.mockReturnValue(state('authenticated', owner));
  hook.rerender();
  expect(hook.result.current.scope).toEqual([owner, owner]);
  auth.mockReturnValue(state('authenticated', second, owner));
  hook.rerender();
  expect(hook.result.current).toEqual({ scope: [second, owner], writer: null });
  auth.mockReturnValue(state('authenticated', second));
  hook.rerender();
  expect(hook.result.current.scope).toEqual([second, second]);
  auth.mockReturnValue(state('loading'));
  hook.rerender();
  expect(hook.result.current).toEqual({ scope: [undefined, undefined], writer: null });
  auth.mockReturnValue(state('unauthenticated'));
  hook.rerender();
  expect(hook.result.current).toEqual({ scope: [undefined, undefined], writer: null });
});

function view(active: boolean) {
  return { identity, cloud: active ? { status: 'active', id } : undefined } as ReturnType<typeof useCloudDraft>;
}

it('首批在途时同一账号完成授权，保留已提交回执并按最新权限校验下一批', async () => {
  const pageActor = identity.owner_id;
  const assertSubmittable = vi.fn();
  const linked = vi.fn();
  vi.spyOn(draftStore, 'original').mockResolvedValue(file);
  const hook = renderHook(({ owner, slot }) => useDraftWorkbook({
    ...view(false), identity: owner ? { ...identity, owner_id: owner } : undefined,
    assertSubmittable: owner ? assertSubmittable : undefined,
  }, { ...source, slot }, file, linked, pageActor), { initialProps: { owner: '', slot: source.slot } });
  const first = hook.result.current;
  expect(first.current()).toBe(true);
  hook.rerender({ owner: pageActor, slot: source.slot });
  expect(first.current()).toBe(true);
  first.assertAllowed();
  expect(assertSubmittable).toHaveBeenCalledOnce();
  assertSubmittable.mockImplementationOnce(() => { throw new Error('身份已变化'); });
  expect(first.assertAllowed).toThrow('身份已变化');
  hook.rerender({ owner: pageActor, slot: crypto.randomUUID() });
  expect(first.current()).toBe(false);
  const second = hook.result.current;
  hook.rerender({ owner: crypto.randomUUID(), slot: source.slot });
  expect(second.current()).toBe(false);
  expect(hook.result.current.assertAllowed).toThrow('账号');
  await act(async () => {});
});

it('首个云端版本到达后只上传一次。缺少媒体类型的原件只在本机转换和写入一次', async () => {
  const result = Promise.withResolvers<DraftFile>();
  const upload = vi.fn(() => result.promise);
  const staged = vi.spyOn(draftStore, 'original').mockImplementation(async (_scope, _slot, value) => value);
  vi.spyOn(transfers, 'useDraftAttachments').mockReturnValue({ upload, state: 'idle' });
  const linked = vi.fn();
  const hook = renderHook((active: boolean) => useDraftWorkbook(view(active), source, file, linked), { initialProps: false });
  await act(async () => hook.result.current.waitLocal());
  expect(upload).not.toHaveBeenCalled();
  hook.rerender(true);
  await waitFor(() => expect(upload).toHaveBeenCalledOnce());
  await act(async () => result.resolve(record));
  expect(upload).toHaveBeenCalledWith(expect.objectContaining({ name: file.name, type: media_type }), intent);
  expect(linked).toHaveBeenCalledExactlyOnceWith(record);
  expect(staged).toHaveBeenCalledOnce();
  expect(upload).toHaveBeenCalledOnce();
});

it('换设备没有本机原件，核验同一条已上传但未关联的云端记录，不重新发送文件', async () => {
  const upload = vi.fn();
  const linked = vi.fn();
  const recover = vi.spyOn(attachments, 'recoverDraftAttachment').mockResolvedValue(record);
  vi.spyOn(draftStore, 'original').mockResolvedValue(undefined);
  vi.spyOn(transfers, 'useDraftAttachments').mockReturnValue({ upload, state: 'idle' });
  const hook = renderHook((active: boolean) => useDraftWorkbook(view(active), source, null, linked), { initialProps: false });
  await act(async () => {});
  expect(recover).not.toHaveBeenCalled();
  hook.rerender(true);
  await waitFor(() => expect(linked).toHaveBeenCalledExactlyOnceWith(record));
  expect(recover).toHaveBeenCalledExactlyOnceWith(identity, meta, intent, expect.any(AbortSignal));
  expect(upload).not.toHaveBeenCalled();
});

it('选择新文件前检查 180 字符边界与路径，不会建立永远无法上传的任务', () => {
  const longest = 'a'.repeat(175) + '.xlsx';
  expect(workbookSource(new File(['x'], longest)).name).toBe(longest);
  for (const name of ['a' + longest, ' 文件.xlsx', 'a/b.xlsx', 'a\\b.xlsx', 'a\tb.xlsx']) {
    expect(() => workbookSource(new File(['x'], name))).toThrow('文件名');
  }
});

it.each([401, 403, 409])('上传原件收到 %i，应保留权限和冲突拦截，重新确认后才可继续', async status => {
  const upload = vi.fn().mockRejectedValueOnce(new DraftError('refused', status)).mockResolvedValueOnce(record);
  const linked = vi.fn();
  vi.spyOn(draftStore, 'original').mockResolvedValue(file);
  vi.spyOn(transfers, 'useDraftAttachments').mockReturnValue({ upload, state: 'idle' });
  const hook = renderHook(() => useDraftWorkbook(view(true), source, file, linked));
  await waitFor(() => expect(hook.result.current.rejected).toBe(true));
  expect(hook.result.current.blocked).toBe(true);
  expect(hook.result.current.assertAllowed).toThrow('权限');
  act(() => hook.result.current.retry());
  await waitFor(() => expect(linked).toHaveBeenCalledExactlyOnceWith(record));
  expect(hook.result.current.rejected).toBe(false);
  expect(hook.result.current.assertAllowed).not.toThrow();
});

it('本机原件写入受限时仍允许从内存上传，但不能声称本机已保存', async () => {
  const upload = vi.fn().mockResolvedValue(record);
  const linked = vi.fn();
  vi.spyOn(draftStore, 'original').mockRejectedValue(new DOMException('storage', 'SecurityError'));
  vi.spyOn(transfers, 'useDraftAttachments').mockReturnValue({ upload, state: 'idle' });
  const hook = renderHook(() => useDraftWorkbook(view(true), source, file, linked));
  await waitFor(() => expect(linked).toHaveBeenCalledExactlyOnceWith(record));
  await expect(hook.result.current.waitLocal()).rejects.toThrow();
  await expect(hook.result.current.load()).resolves.toBe(file);
});

it('原件备份卡住会释放提交按钮，延迟上传与换账号后的原件读取不能串到新任务', async () => {
  const linked = vi.fn();
  const next = draftIdentity(crypto.randomUUID(), identity.module, identity.draft_id);
  const response = Promise.withResolvers<DraftFile>();
  const upload = vi.fn(() => response.promise);
  vi.spyOn(draftStore, 'original').mockResolvedValue(file);
  vi.spyOn(transfers, 'useDraftAttachments').mockReturnValue({ upload, state: 'idle' });
  const hook = renderHook((active: boolean) => useDraftWorkbook(
    active ? view(true) : { ...view(false), identity: next }, active ? source : null, active ? file : null, linked),
  { initialProps: true });
  const first = hook.result.current;
  expect(first.blocked).toBe(true);
  await waitFor(() => expect(hook.result.current.blocked).toBe(false), { timeout: 1800 });
  expect(hook.result.current.pending).toBe(true);
  expect(hook.result.current.notice).toContain('保留本机文件');
  hook.rerender(false);
  await act(async () => { response.resolve(record); });
  expect(first.current()).toBe(false);
  await expect(first.load()).rejects.toThrow('账号');
  expect(linked).not.toHaveBeenCalled();
});

it('损坏的文件元数据、错配本机原件和其他账号的附件路径不能用于恢复', async () => {
  expect(isWorkbookSource(source)).toBe(true);
  expect(isWorkbookSource({ ...source, slot: 'broken' })).toBe(false);
  expect(isWorkbookSource({ ...source, size: -1 })).toBe(false);
  expect(isWorkbookSource({ ...source, attachment: { ...record, size: record.size + 1 } })).toBe(false);
  vi.spyOn(draftStore, 'original').mockResolvedValue(new File(['synthetic'], '其他.xlsx'));
  const wrong = { ...record, object_path: [crypto.randomUUID(), id, file_id].join('/') };
  const hook = renderHook(() => useDraftWorkbook(view(true), { ...source, attachment: wrong }, null, vi.fn()));
  await expect(hook.result.current.load()).rejects.toThrow('权限');
  expect(hook.result.current.blocked).toBe(true);
});
