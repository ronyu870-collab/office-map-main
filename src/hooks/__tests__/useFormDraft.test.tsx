import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFormDraft } from '../useFormDraft';
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { draftKey } from '@/src/lib/drafts/identity';
import { activeEntries, changedFields, containsForm } from '@/src/lib/drafts/form';
import { draftStore } from '@/src/lib/drafts/localStore';
import { DRAFT_FORMS, formDraft } from '@/src/lib/drafts/registry';
import { recoverQuarterlyPayload } from '@/src/app/update/quarterlyDraftStore';

let workspace: ReturnType<typeof formHarness>;
beforeEach(() => { workspace = formHarness(); });
afterEach(() => { cleanup(); workspace.restore(); });
const form = formDraft('quarter', 2026, 'Q4', 'GradeA');

describe('P0 表单边界', () => {
  it('年度、代改范围、身份、导入编号与正式编辑 ID 互相隔离', () => {
    const keys = [
      form, formDraft('quarter', 2025, 'Q4', 'GradeA'),
      formDraft('adminQuarter', 2026, 'Q4', 'all', 'scope'),
      formDraft('adminQuarter', 2026, 'Q4', 'target', 'building'),
      formDraft('adminBackfill', 2026, 'Q4'), formDraft('backfill', 2026, 'Q4'),
      formDraft('quarterPaste', 2026, 'Q4', 'GradeA'), formDraft('quarterlyImport', 2026, 'Q4', 'one'),
      formDraft('quarterlyImport', 2026, 'Q4', 'two'), formDraft('leaseNew', 'one'),
      formDraft('leaseNew', 'two'), formDraft('leaseEdit', 'one'), formDraft('leaseVoid', 'one'),
      formDraft('stackingInit', 'one', 'tower'), formDraft('stackingUnit', 'one', 'tower'),
      formDraft('submarket', '金融街'), formDraft('submarket', '金融街北'),
      formDraft('buildingEdit', 'one'), formDraft('buildingDetail', 'one'), formDraft('coordinates', 'one'),
      formDraft('gridEdit', 'buildings', 'one'), formDraft('gridEdit', 'different', 'one'),
    ];
    expect(new Set(keys.map(k => k.module + '/' + k.draftId))).toHaveLength(keys.length);
    expect(Object.entries(DRAFT_FORMS)).toHaveLength(78);
    expect(new Set(Object.values(DRAFT_FORMS).map(([module, prefix]) => module + '/' + prefix))).toHaveLength(78);
    expect(keys.map(k => k.draftId).join()).not.toContain('金融街');
  });

  it('未打开编辑时没有网络请求，账号或代改目标切换后不沿用旧表单', async () => {
    const { result, rerender } = renderHook(({ enabled, target }) => useFormDraft({
      enabled, form: formDraft('adminQuarter', 2026, 'Q4', 'target', target), onRecover: vi.fn(),
    }), { initialProps: { enabled: false, target: 'a' } });
    expect(workspace.request).not.toHaveBeenCalled();
    rerender({ enabled: true, target: 'a' });
    await waitFor(() => expect(result.current.cloud.ready).toBe(true));
    await act(async () => { await result.current.capture({ notes: 'A 的修改' }); });
    rerender({ enabled: true, target: 'b' });
    await waitFor(() => expect(result.current.cloud.ready).toBe(true));
    expect(result.current.cloud.data).toEqual({});
    await waitFor(() => expect(workspace.first()?.data.form).toEqual({ notes: 'A 的修改' }));
    expect(workspace.first().module).toBe('admin');
    expect(workspace.first().draft_id).toMatch(/target:a$/);
  });

  it('等待本机写入不依赖网络，离线重开后仍可取回复合字段', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const onRecover = vi.fn();
    const useEditor = () => useFormDraft({ form, onRecover });
    const first = renderHook(useEditor);
    await waitFor(() => expect(first.result.current.cloud.ready).toBe(true));
    const state = { regular: { a: { qOwner: '主档', qRemark: '核对' } }, future: { b: { qQuote: '480' } } };
    await act(async () => {
      void first.result.current.capture(state);
      await first.result.current.waitLocal();
    });
    const identity = first.result.current.cloud.identity!;
    expect((await draftStore.read(identity)).queue).toHaveLength(1);
    expect(workspace.request).not.toHaveBeenCalled();
    first.unmount();
    const second = renderHook(useEditor);
    await waitFor(() => expect(second.result.current.offered).toBe(true));
    act(() => second.result.current.recover());
    expect(onRecover).toHaveBeenCalledWith(state);
    online.mockReturnValue(true);
    await act(async () => { await second.result.current.cloud.retry?.(); });
    await waitFor(() => expect(workspace.first()?.data.form).toEqual(state));
    expect(await draftStore.pending(workspace.owner)).toEqual([]);
    expect(await draftStore.pending(workspace.owner, true)).toEqual([identity]);
  });

  it('首笔上云未完成时继续输入，旧提交不能借用新版本的回执', async () => {
    const { result } = renderHook(() => useFormDraft<{ notes: string }>({ form, onRecover: vi.fn() }));
    await waitFor(() => expect(result.current.cloud.ready).toBe(true));
    const dispatch = workspace.request.getMockImplementation()!;
    let unblock!: () => void, started!: () => void;
    const hold = new Promise<void>(resolve => { unblock = resolve; });
    const inFlight = new Promise<void>(resolve => { started = resolve; });
    workspace.request.mockImplementationOnce(async (...args) => {
      started();
      await hold;
      return dispatch(...args);
    });
    await act(async () => {
      const prepared = result.current.prepare({ notes: '甲' });
      await inFlight;
      await result.current.capture({ notes: '乙' });
      unblock();
      await expect(prepared).rejects.toThrow('最新输入');
    });
    await waitFor(() => expect(workspace.first().data.form).toEqual({ notes: '乙' }));
    expect(workspace.actions.some(item => item.action === 'archive')).toBe(false);
    expect(workspace.first().status).toBe('active');
    await act(async () => {
      const latest = await result.current.prepare({ notes: '乙' });
      expect(latest?.version).toBe(workspace.first().version);
      expect(await result.current.completeIfCurrent(latest)).toBe(true);
    });
  });

  it('提交检查发现另一设备合并了字段时保留新值并要求复核', async () => {
    const onRecover = vi.fn();
    const { result } = renderHook(() => useFormDraft({ form, onRecover }));
    await waitFor(() => expect(result.current.cloud.ready).toBe(true));
    await act(async () => { await result.current.prepare({ price: 1 }); });
    const doc = workspace.first();
    workspace.remote.set(draftKey(doc), { ...doc, version: 2, data: { form: { price: 1, more: '其他设备' } } });
    await act(async () => { await expect(result.current.prepare()).rejects.toThrow('重新载入'); });
    expect(result.current.offered).toBe(true);
    act(() => result.current.recover());
    expect(onRecover).toHaveBeenCalledWith({ price: 1, more: '其他设备' });
    expect(workspace.first().status).toBe('active');
  });

  it('归档后重开使用刚确认的版本，迟到的旧回执不能归档新版', async () => {
    const { result } = renderHook(() => useFormDraft({ form, onRecover: vi.fn() }));
    await waitFor(() => expect(result.current.cloud.ready).toBe(true));
    await act(async () => {
      const revision = await result.current.prepare({ text: '已正式提交' });
      await result.current.complete(revision);
    });
    expect(workspace.first().status).toBe('archived');
    const closed = workspace.first();
    await act(async () => { await result.current.prepare({ other: '新一轮' }); });
    await act(async () => { await result.current.complete(closed); });
    expect(workspace.first().data).toEqual({ form: { other: '新一轮' } });
    expect(workspace.first().status).toBe('active');
    expect(workspace.actions.find(item => item.action === 'restart')?.input.expected_version).toBe(2);
  });

  it('空对象、清空字段与行移除在稀疏同步和季度恢复后保持一致', () => {
    expect(changedFields({ a: undefined }, { a: undefined })).toEqual({});
    expect(changedFields({ a: { price: 1 } }, { a: {} })).toEqual({ a: { price: null } });
    expect(containsForm({ form: { txt: '资料', marker: null } }, { txt: '资料', empty: {} })).toBe(true);
    expect(activeEntries({ a: null, b: 0 })).toEqual({ b: 0 });
    expect(recoverQuarterlyPayload({ regular: { a: { qRemark: '保留', qOwner: null } }, future: {} }))
      .toEqual({ regular: { a: { qRemark: '保留' } }, future: {} });
  });
});

it('另一窗口改了同一字段，未查看新版时继续以画面上的版本为基准', async () => {
  const { result } = renderHook(() => useFormDraft({ form, onRecover: vi.fn() }));
  await waitFor(() => expect(result.current.cloud.ready).toBe(true));
  await act(async () => { await result.current.prepare({ price: 100 }); });
  const doc = workspace.first();
  workspace.remote.set(draftKey(doc), { ...doc, version: 2, data: { form: { price: 200 } } });
  await act(async () => { await result.current.cloud.refresh?.(); });
  await act(async () => { await result.current.capture({ price: 300 }); });
  const record = await draftStore.read(result.current.cloud.identity!);
  expect(record.queue[0].expected_version).toBe(1);
});

it('业务成功前编辑器已关闭，仍按提交时的确切草稿归档', async () => {
  const { result, unmount } = renderHook(() => useFormDraft({ form, onRecover: vi.fn() }));
  await waitFor(() => expect(result.current.cloud.ready).toBe(true));
  const editor = result.current;
  const revision = await act(async () => editor.prepare({ price: 100 }));
  unmount();
  await editor.complete(revision);
  expect(workspace.first().status).toBe('archived');
});
