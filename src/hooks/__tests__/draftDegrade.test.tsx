import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useFormDraft } from '../useFormDraft';
import { useFileFormDraft, draftOriginal, sourceMetadata } from '../useFileFormDraft';
import * as attachments from '@/src/lib/drafts/attachments';
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { draftStore } from '@/src/lib/drafts/localStore';
import { formDraft } from '@/src/lib/drafts/registry';
import { DraftError } from '@/src/lib/drafts/api';

const form = formDraft('quarter', 2026, 'Q4', 'GradeA');
const initial = { notes: '第一次输入' }, latest = { notes: '确认后又打了字' };
const outage = new DraftError('DRAFT_UNAVAILABLE', 500);
let workspace: ReturnType<typeof formHarness>;
beforeEach(() => { workspace = formHarness(); });
afterEach(() => { cleanup(); workspace.restore(); });

const mount = (onRecover = vi.fn()) => renderHook(({ enabled }) =>
  useFormDraft<typeof initial>({ enabled, form, onRecover }), { initialProps: { enabled: true } });

it.each(['500', 'timeout', 'quota', 'denied', 'diskTimeout'] as const)(
  '%s 不阻断正式提交，不能伪造草稿确认，且在正式提交期间继续输入会保留新值', async failure => {
    const { result } = mount();
    await waitFor(() => expect(result.current.cloud.checkedEmpty).toBe(true));
    workspace.request.mockRejectedValue(outage);
    if (failure === 'timeout') workspace.request.mockImplementation(() => new Promise(() => {}));
    if (failure === 'quota' || failure === 'denied') vi.spyOn(draftStore, 'mutate')
      .mockRejectedValue(new DOMException('storage', failure === 'quota' ? 'QuotaExceededError' : 'SecurityError'));
    if (failure === 'diskTimeout') vi.spyOn(draftStore, 'mutate').mockImplementation(() => new Promise(() => {}));
    const submit = vi.fn();
    await act(async () => {
      const prepared = await result.current.prepare(initial);
      expect(prepared).toBeNull();
      submit(initial);
      void result.current.capture(latest);
      expect(await result.current.completeIfCurrent(prepared)).toBe(false);
    });
    expect(submit).toHaveBeenCalledExactlyOnceWith(initial);
    expect(result.current.cloud.data.form).toEqual(latest);
    expect(result.current.cloud.savedAt).toBeUndefined();
    expect(workspace.request.mock.calls.some(([action]) => action === 'archive')).toBe(false);
  });

it('断网降级快照仅在本次正式结果确认时生效一次，未核实的队列不得代归档', async () => {
  const { result } = mount();
  await waitFor(() => expect(result.current.cloud.checkedEmpty).toBe(true));
  workspace.request.mockRejectedValue(outage);
  await act(async () => {
    expect(await result.current.completeIfCurrent(null)).toBe(false);
    const prepared = await result.current.prepare(initial);
    expect(prepared).toBeNull();
    expect(await result.current.completeIfCurrent(prepared)).toBe(true);
    expect(await result.current.completeIfCurrent(prepared)).toBe(false);
  });
  expect((await draftStore.read(result.current.cloud.identity!)).queue).toHaveLength(1);
  expect(result.current.cloud.savedAt).toBeUndefined();
});

it.each([401, 403, 409])('明确拒绝 %i 不能被本机故障或超时绕过', async status => {
  const { result } = mount();
  await waitFor(() => expect(result.current.cloud.checkedEmpty).toBe(true));
  workspace.request.mockRejectedValue(new DraftError('DRAFT_DENIED', status));
  await act(async () => {
    await expect(result.current.prepare(initial)).rejects.toThrow('账号');
    vi.spyOn(draftStore, 'mutate').mockRejectedValue(new Error('full'));
    await expect(result.current.prepare(initial)).rejects.toThrow('账号');
  });
  expect(result.current.cloud.data.form).toEqual(initial);
});

it('显示远端冲突时不可降级放行', async () => {
  const original = workspace.seed(form, initial);
  original.conflict_count = 1;
  original.conflicts.push({ id: crypto.randomUUID(), path: ['form', 'notes'], base_version: 0, cloud_version: 1,
    local_value: latest.notes, cloud_value: initial.notes, cloud_present: true, created_at: original.updated_at });
  const { result } = mount();
  await waitFor(() => expect(result.current.cloud.phase).toBe('conflict'));
  workspace.request.mockRejectedValue(outage);
  await expect(result.current.prepare(initial)).rejects.toThrow('冲突');
});

it('草稿服务一直未返回，准备时切换身份会撤销原窗口的提交', async () => {
  const { result, rerender } = mount();
  await waitFor(() => expect(result.current.cloud.checkedEmpty).toBe(true));
  const started = Promise.withResolvers<void>();
  workspace.request.mockImplementation(() => { started.resolve(); return new Promise(() => {}); });
  let prepared!: ReturnType<typeof result.current.prepare>;
  await act(async () => { prepared = result.current.prepare(initial); await started.promise; });
  const check = expect(prepared).rejects.toThrow('已切换');
  rerender({ enabled: false });
  await check;
  expect(result.current.cloud.identity).toBeUndefined();
});

it('准备时继续输入，即便远端卡住也不接受原提交', async () => {
  const { result } = mount();
  await waitFor(() => expect(result.current.cloud.checkedEmpty).toBe(true));
  const started = Promise.withResolvers<void>();
  workspace.request.mockImplementation(() => { started.resolve(); return new Promise(() => {}); });
  await act(async () => {
    const prepared = result.current.prepare(initial);
    await started.promise;
    await result.current.capture(latest);
    await expect(prepared).rejects.toThrow('最新输入');
  });
  expect(result.current.cloud.data.form).toEqual(latest);
});

it('草稿晚到不能覆盖先输入的值，提交前会检查云端内容', async () => {
  const document = workspace.seed(form, initial);
  const delayed = Promise.withResolvers<{ draft: typeof document }>();
  const recover = vi.fn();
  workspace.request.mockImplementationOnce(() => delayed.promise);
  const { result } = mount(recover);
  await waitFor(() => expect(result.current.cloud.ready).toBe(true));
  await act(async () => {
    await result.current.capture(latest);
    delayed.resolve({ draft: document });
  });
  await waitFor(() => expect(result.current.cloud.cloud?.version).toBe(1));
  workspace.request.mockRejectedValue(outage);
  await act(async () => { await expect(result.current.prepare(latest)).rejects.toThrow('重新载入'); });
  expect(result.current.cloud.data.form).toEqual(latest);
  expect(recover).not.toHaveBeenCalled();
});

it('归档停机时已确认的正式结果立即返回，保留同一版的后台重试意图', async () => {
  const { result } = mount();
  await waitFor(() => expect(result.current.cloud.checkedEmpty).toBe(true));
  await act(async () => {
    const revision = await result.current.prepare(initial);
    workspace.request.mockImplementation(() => new Promise(() => {}));
    expect(await result.current.completeIfCurrent(revision)).toBe(true);
    expect((await draftStore.read(result.current.cloud.identity!)).archive).toMatchObject({ id: revision!.id, version: revision!.version });
  });
}, 2500);

it('连续两次降级提交时，迟到的第一次空回执不能清除第二次输入', async () => {
  const { result } = mount();
  await waitFor(() => expect(result.current.cloud.checkedEmpty).toBe(true));
  workspace.request.mockRejectedValue(outage);
  await act(async () => {
    const first = await result.current.prepare(initial);
    await result.current.capture(latest);
    const second = await result.current.prepare(latest);
    expect(await result.current.completeIfCurrent(first)).toBe(false);
    expect(await result.current.completeIfCurrent(second)).toBe(true);
  });
});

it('绑定各次提交时，前一个空回执丢失或倒序返回都不妨碍最新提交', async () => {
  const { result } = mount();
  await waitFor(() => expect(result.current.cloud.checkedEmpty).toBe(true));
  workspace.request.mockRejectedValue(outage);
  const first = result.current;
  await act(async () => { expect(await first.prepare(initial)).toBeNull(); });
  await act(async () => { await result.current.capture(latest); });
  const second = result.current;
  await act(async () => {
    expect(await second.prepare(latest)).toBeNull();
    expect(await second.completeIfCurrent(null)).toBe(true);
    expect(await first.completeIfCurrent(null)).toBe(false);
    expect(await first.completeIfCurrent(null)).toBe(false);
  });
});

const fileForm = () => renderHook(() => useFileFormDraft({ form, value: initial, onRecover: vi.fn() }));
const file = () => new File(['附件原文'], '填报说明.txt', { type:'text/plain' });

it.each(['主表存储', '原件存储', '原件接口异常', '原件接口挂起'] as const)(
  '故障注入 %s，有原件时继续正式提交，无附件草稿成功提示', async failure => {
    const { result } = fileForm();
    await waitFor(() => expect(result.current.cloud.checkedEmpty).toBe(true));
    const original = file();
    if (failure.endsWith('存储')) workspace.request.mockRejectedValue(outage);
    if (failure === '主表存储') vi.spyOn(draftStore, 'mutate').mockRejectedValue(new DOMException('blocked','SecurityError'));
    vi.spyOn(draftStore, 'original').mockImplementation(async () => {
      if (failure === '原件存储') throw new DOMException('full', 'QuotaExceededError');
      return original;
    });
    const stalled = Promise.withResolvers<never>();
    vi.spyOn(attachments, 'attachmentTransfer').mockImplementation(() => async () => {
      if (failure === '原件接口挂起') return stalled.promise;
      throw outage;
    });
    act(() => result.current.setFiles([original]));
    const submit = vi.fn();
    await act(async () => {
      const revision = await result.current.prepare();
      expect(revision).toBeNull();
      submit(initial, result.current.files[0]);
    });
    expect(submit).toHaveBeenCalledExactlyOnceWith(initial, original);
    expect(result.current.progress.synced).toBe(0);
    expect(result.current.files[0]).toBe(original);
    expect(workspace.actions.some(item => item.action === 'archive')).toBe(false);
  }, 2200);

it('原件缺失时明确要求先恢复，附件权限拒绝不能当成服务故障', async () => {
  const { result } = fileForm();
  await waitFor(() => expect(result.current.cloud.checkedEmpty).toBe(true));
  const item = draftOriginal(file());
  vi.spyOn(draftStore, 'original').mockResolvedValue(undefined);
  vi.spyOn(attachments, 'attachmentTransfer').mockImplementation(() => async () => {
    throw new DraftError('DRAFT_FORBIDDEN', 403);
  });
  act(() => result.current.setItems([sourceMetadata(item)]));
  await act(async () => { await expect(result.current.prepare()).rejects.toThrow('请先恢复所有原件'); });
  act(() => result.current.setItems([item]));
  await act(async () => { await expect(result.current.prepare()).rejects.toThrow('DRAFT_FORBIDDEN'); });
  expect(result.current.files[0]).toBe(item.file);
});

it.each(['损坏的名称', '空行', '残缺的上传回执', '其他草稿的路径'])('恢复附件时拦下%s，原表和当前输入保持不变', async failure => {
  const original = sourceMetadata(draftOriginal(file()));
  const file_id = crypto.randomUUID();
  const attachment = { ...original, file_id, object_path:[workspace.owner, crypto.randomUUID(), file_id].join('/') };
  const item = failure === '空行' ? null : failure === '损坏的名称' ? { ...original, name:{ text:'非法结构' } }
    : { ...original, attachment:failure === '其他草稿的路径' ? attachment : {} };
  workspace.seed(form, { ...initial, originals:[item] });
  const onRecover = vi.fn();
  const { result } = renderHook(() => useFileFormDraft({ form, value:latest, onRecover }));
  await waitFor(() => expect(result.current.offered).toBe(true));
  expect(() => result.current.recover()).toThrow('草稿原件记录不完整');
  expect(onRecover).not.toHaveBeenCalled();
  expect(result.current.items).toEqual([]);
  expect(result.current.progress.synced).toBe(0);
});

it.each(['空行', '伪回执', '非当前草稿的回执'])('Pitch 收到%s时不崩溃，不清除原件待上传标记', async kind => {
  const { usePitchBriefDraft } = await import('@/src/components/pitch-v2/usePitchBriefDraft');
  const source = sourceMetadata(draftOriginal(file()));
  const file_id = crypto.randomUUID();
  const receipt = { ...source, file_id, object_path:[workspace.owner, crypto.randomUUID(), file_id].join('/') };
  const original = kind === '空行' ? null : { ...source, attachment:kind === '伪回执' ? {} : receipt };
  const draft = { id:'proposal', title:'当前编辑', prompt:latest.notes, step:'brief' as const, scenario:'site-selection' as const,
    originalIds:[source.slot], pendingOriginalIds:[source.slot] };
  workspace.seed(formDraft('pitchEditor', draft.id), { prompt:initial.notes, originals:[original] }, 'org-1');
  const edit = vi.fn(), change = vi.fn();
  const read = vi.spyOn(draftStore, 'original').mockResolvedValue(undefined);
  const { result } = renderHook(() => usePitchBriefDraft({ draft, organizationId:'org-1', enabled:true, edit, change }));
  await waitFor(() => expect(workspace.request).toHaveBeenCalled());
  await waitFor(() => expect(read).toHaveBeenCalled());
  expect(result.current.panel).toBeDefined();
  expect(edit).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
});

it('正常上传与后台暂存重叠时，正式提交只认本草稿的原件回执', async () => {
  const { result } = fileForm();
  await waitFor(() => expect(result.current.cloud.checkedEmpty).toBe(true));
  vi.spyOn(draftStore, 'original').mockImplementation(async (_id, _slot, value) => value);
  const file_id = crypto.randomUUID();
  vi.spyOn(attachments, 'attachmentTransfer').mockImplementation((identity, file) => async () => ({
    file_id, object_path:[identity.owner_id, workspace.first().id, file_id].join('/'),
    name:file.name, size:file.size, media_type:file.type,
  }));
  act(() => result.current.setFiles([file()]));
  await act(async () => {
    const revision = await result.current.prepare();
    expect(revision?.data.form).toMatchObject({ ...initial, originals:[{ attachment:{ file_id } }] });
  });
  expect(result.current.progress.synced).toBe(1);
});

it.each(['仅有表单记录', '文件登记不匹配', '原件已确认'])('Pitch %s 时按真实原件回执决定能否清除待上传标记', async state => {
  const { usePitchBriefDraft } = await import('@/src/components/pitch-v2/usePitchBriefDraft');
  const source = sourceMetadata(draftOriginal(file()));
  const file_id = crypto.randomUUID();
  const draft = { id:'proposal', title:'当前编辑', prompt:latest.notes, step:'brief' as const, scenario:'site-selection' as const,
    originalIds:[source.slot], pendingOriginalIds:[source.slot] };
  const record = workspace.seed(formDraft('pitchEditor', draft.id), {}, 'org-1');
  const { name, media_type, size } = source;
  const attachment = { name, media_type, size, file_id, object_path:[workspace.owner, record.id, file_id].join('/') };
  record.data.form = { prompt:initial.notes, originals:[{ ...source, attachment }] };
  if (state !== '仅有表单记录') record.files = [{ ...attachment, size:size + Number(state !== '原件已确认') }];
  const edit = vi.fn(), change = vi.fn();
  const read = vi.spyOn(draftStore, 'original').mockResolvedValue(file());
  renderHook(() => usePitchBriefDraft({ draft, organizationId:'org-1', enabled:true, edit, change }));
  await waitFor(() => expect(workspace.request).toHaveBeenCalled());
  await waitFor(() => expect(read).toHaveBeenCalled());
  if (state === '原件已确认') expect(edit).toHaveBeenCalledWith({ pendingOriginalIds:[] });
  else expect(edit).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
});

it('旧缓存中的同名同大小元数据不能充当有内容的文件', async () => {
  const source = sourceMetadata(draftOriginal(file()));
  const metadata = { name:source.name, size:source.size, type:source.media_type } as File;
  expect(() => draftOriginal(metadata)).toThrow('请检查文件名');
  const { result } = fileForm();
  await waitFor(() => expect(result.current.cloud.checkedEmpty).toBe(true));
  vi.spyOn(draftStore, 'original').mockResolvedValue(metadata);
  act(() => result.current.setItems([source]));
  await act(async () => { await result.current.waitLocal(); });
  expect(result.current.files).toEqual([]);
  await expect(result.current.prepare()).rejects.toThrow('请先恢复所有原件');
});

it.each(['500', '挂起', '403', '409', '另一窗口插入版本'] as const)(
  '已备份总表首版，第二版校对遇到%s时只接受本窗口连续确认的前序版本', async failure => {
    type Value = { source: string; analysis: { rows:number } | null; corrections?: { rent:number } };
    const source: Value = { source:'总表', analysis:null };
    const checked: Value = { ...source, analysis:{ rows:2 }, corrections:{ rent:368 } };
    const { result } = renderHook(() => useFormDraft<Value>({ form, onRecover:vi.fn() }));
    await waitFor(() => expect(result.current.cloud.checkedEmpty).toBe(true));
    await act(async () => {
      await result.current.capture(source);
      await result.current.capture(checked);
      if (failure === '另一窗口插入版本') workspace.seed(form, { source:'其他终端' });
      await result.current.cloud.flush?.(true);
    });
    expect(result.current.cloud.pending).toBe(1);
    expect(result.current.cloud.cloud?.data.form).toEqual(source);
    if (failure === '挂起') workspace.request.mockImplementation(() => new Promise(() => {}));
    else workspace.request.mockRejectedValue(new DraftError('DRAFT_UNAVAILABLE', failure === '403' ? 403 : failure === '409' ? 409 : 500));
    await act(async () => {
      const submitted = result.current.prepare(checked);
      if (failure === '403' || failure === '409') await expect(submitted).rejects.toThrow('冲突');
      else if (failure === '另一窗口插入版本') await expect(submitted).rejects.toThrow('重新载入');
      else await expect(submitted).resolves.toBeNull();
    });
    expect(result.current.cloud.data.form).toEqual(checked);
    expect(result.current.cloud.pending).toBe(1);
    expect(result.current.cloud.savedAt).toBeUndefined();
  });
