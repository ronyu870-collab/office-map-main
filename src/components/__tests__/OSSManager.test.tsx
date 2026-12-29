import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OSSManager } from '../OSSManager';
import type { ResearchLibraryItem } from '../oss/libraryModel';
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import { draftStore } from '@/src/lib/drafts/localStore';
import * as attachments from '@/src/lib/drafts/attachments';
import * as account from '@/src/components/SessionProvider';

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
const auth = vi.hoisted(() => ({ role: 'admin', token: 'synthetic-test', userId: 'synthetic-user' }));
const sdkSession = () => ({ access_token: auth.token, user: { id: auth.userId }, expires_at: Math.floor(Date.now() / 1000) + 3600 });
vi.mock('@/src/services/Auth', () => ({ getSessionFast: async () => ({ role: auth.role }) }));
vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: () => auth.token
  ? { status: 'authenticated', session: { role: auth.role, user: { id: auth.userId }, session: sdkSession() } }
  : { status: 'unauthenticated', session: null } }));
vi.mock('@/src/services/impersonationHeaders', () => ({ getImpersonationRequestHeaders: () => ({}), getImpersonationTargetUserId: () => null }));
const getSession = vi.hoisted(() => vi.fn());
vi.mock('@/src/services/supabaseClient', () => ({ supabase: { auth: { getSession } } }));
vi.mock('@/src/utils/audit', () => ({ logAction: vi.fn() }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const folder = { name: '甲目录/', type: 'folder' } as const;
const file = (name: string): ResearchLibraryItem => ({ name, type: 'file' });
function response(data: ResearchLibraryItem[] = [], truncated = false, nextMarker: string | null = null) { return { ok: true, json: async () => ({ status: 'success', data, truncated, nextMarker }) } as Response; }
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  auth.role = 'admin'; auth.token = 'synthetic-test'; auth.userId = 'synthetic-user';
  getSession.mockReset().mockImplementation(async () => ({ data: { session: auth.token ? sdkSession() : null } }));
  sessionStorage.clear(); fetchMock = vi.fn().mockResolvedValue(response([folder])); vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
async function open() { await act(async () => { render(<OSSManager userEmail="admin@example.test" />); }); }
async function enterFolder() { await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: '甲目录' })[0]); }); }

describe('research library batch delete confirmation', () => {
  it.each([
    { action: '仅删除当前可见的 1 项', includeHidden: false },
    { action: '确认删除 2 项（含隐藏项）', includeHidden: true },
  ])('deletes only the targets confirmed by $action', async ({ action, includeHidden }) => {
    const folderPath = '甲目录/文件夹 A/';
    const filePath = '甲目录/文件 B.pdf';
    await open();
    fetchMock.mockResolvedValueOnce(response([{ name: folderPath, type: 'folder' }, file(filePath)]));
    await enterFolder();
    fireEvent.click(screen.getAllByRole('checkbox', { name: '选择 文件夹 A' })[0]);
    fireEvent.change(screen.getByRole('textbox', { name: '搜索当前目录资料' }), { target: { value: '文件 B' } });
    expect(screen.queryByRole('checkbox', { name: '选择 文件夹 A' })).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('checkbox', { name: '选择 文件 B.pdf' })[0]);
    fireEvent.click(screen.getByRole('button', { name: '删除选中' }));

    const dialog = within(screen.getByRole('dialog', { name: '批量删除确认' }));
    const folderTarget = within(dialog.getByText('文件夹 A').closest('li')!);
    expect(folderTarget.getByText(folderPath)).toBeVisible();
    expect(folderTarget.getByText('文件夹（递归删除全部子内容）')).toBeVisible();
    expect(dialog.getByText('文件 B.pdf')).toBeVisible();
    expect(dialog.getByText(filePath)).toBeVisible();
    expect(dialog.getByText('其中包含 1 项在当前筛选下已隐藏的项目')).toBeVisible();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await act(async () => fireEvent.click(dialog.getByRole('button', { name: action })));

    const deleted = fetchMock.mock.calls
      .filter(([, request]) => request.method === 'POST')
      .map(([url]) => new URL(url, 'http://localhost').searchParams.get('file'));
    expect(deleted.sort()).toEqual((includeHidden ? [folderPath, filePath] : [filePath]).sort());
  });
});

describe('research library directory request ordering', () => {
  it('reuses a verified read-only directory after a short return but reloads after credential rotation', async () => {
    auth.role = 'viewer';
    auth.token = 'synthetic-before-rotation';
    fetchMock.mockResolvedValueOnce(response([file('只读资料.pdf')]));
    await open();
    expect(screen.getAllByText('只读资料.pdf').length).toBeGreaterThan(0);
    expect(screen.queryByText('上传文件')).not.toBeInTheDocument();
    cleanup();
    await open();
    expect(screen.getAllByText('只读资料.pdf').length).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    cleanup();
    auth.token = 'synthetic-after-rotation';
    fetchMock.mockResolvedValueOnce(response([file('新凭据目录.pdf')]));
    await open();
    expect(screen.queryByText('只读资料.pdf')).not.toBeInTheDocument();
    expect(screen.getAllByText('新凭据目录.pdf').length).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('keeps the library search focused and editable as directory results change', async () => {
    fetchMock.mockResolvedValueOnce(response([file('北京市场.pdf'), file('北京租赁.pdf'), file('上海市场.pdf')]));
    await open();
    const input = screen.getByRole('textbox', { name: '搜索当前目录资料' }) as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: '北京', selectionStart: 2, selectionEnd: 2 } });
    expect(screen.queryByText('上海市场.pdf')).not.toBeInTheDocument();
    expect(screen.getAllByText('北京租赁.pdf').length).toBeGreaterThan(0);
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(2);
    fireEvent.change(input, { target: { value: '北京市场', selectionStart: 4, selectionEnd: 4 } });
    expect(screen.queryByText('北京租赁.pdf')).not.toBeInTheDocument();
    expect(screen.getAllByText('北京市场.pdf').length).toBeGreaterThan(0);
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(4);
  });

  it('ignores a late success (including its truncated flag) after returning to root', async () => {
    await open();
    const old = deferred<Response>();
    fetchMock.mockReturnValueOnce(old.promise);
    await enterFolder();
    const signal = fetchMock.mock.calls[1][1].signal as AbortSignal;
    fetchMock.mockResolvedValueOnce(response([file('根目录新资料.pdf')]));
    await act(async () => { fireEvent.click(screen.getByText('全部资料')); });
    expect(signal.aborted).toBe(true);
    await act(async () => { old.resolve(response([file('错误的旧目录.pdf')], true)); });
    expect(screen.getAllByText('根目录新资料.pdf').length).toBeGreaterThan(0);
    expect(screen.queryByText('错误的旧目录.pdf')).not.toBeInTheDocument();
    expect(screen.queryByText(/当前仅显示部分资料/)).not.toBeInTheDocument();
  });

  it('lets readers load later directory pages and find files without losing their search focus', async () => {
    auth.role = 'viewer';
    auth.token = 'synthetic-reader-paging';
    fetchMock.mockResolvedValueOnce(response([file('第一页.pdf')], true, '第一页.pdf'));
    await open();
    const input = screen.getByRole('textbox', { name: '搜索当前目录资料' });
    fireEvent.change(input, { target: { value: '第二' } });
    expect(screen.queryByText('第一页.pdf')).not.toBeInTheDocument();
    const second = deferred<Response>();
    fetchMock.mockReturnValueOnce(second.promise);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '加载更多' })));
    input.focus();
    await act(async () => second.resolve(response([file('第二页.pdf')])));
    expect(input).toHaveFocus();
    expect(screen.getAllByText('第二页.pdf').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: '加载更多' })).not.toBeInTheDocument();
    const pageUrl = new URL(fetchMock.mock.calls[1][0], 'http://localhost');
    expect(pageUrl.searchParams.get('marker')).toBe('第一页.pdf');
  });

  it('discards a pending next page when entering another folder and prevents duplicate requests', async () => {
    fetchMock.mockResolvedValueOnce(response([folder], true, '甲目录/'));
    await open();
    const second = deferred<Response>();
    fetchMock.mockReturnValueOnce(second.promise);
    const more = screen.getByRole('button', { name: '加载更多' });
    await act(async () => { fireEvent.click(more); fireEvent.click(more); });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const signal = fetchMock.mock.calls[1][1].signal as AbortSignal;
    fetchMock.mockResolvedValueOnce(response([file('甲目录/子目录资料.pdf')]));
    await enterFolder();
    expect(signal.aborted).toBe(true);
    await act(async () => second.resolve(response([file('旧目录第二页.pdf')])));
    expect(screen.getAllByText('子目录资料.pdf').length).toBeGreaterThan(0);
    expect(screen.queryByText('旧目录第二页.pdf')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '加载更多' })).not.toBeInTheDocument();
  });

  it('keeps partial results after a failed continuation and clears them when authorization is denied', async () => {
    fetchMock.mockResolvedValueOnce(response([file('第一页.pdf')], true, '第一页.pdf'));
    await open();
    fetchMock.mockRejectedValueOnce(new Error('连接失败'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '加载更多' })));
    expect(screen.getByText('连接失败')).toBeInTheDocument();
    expect(screen.getAllByText('第一页.pdf').length).toBeGreaterThan(0);
    fetchMock.mockResolvedValueOnce({ ok: false, status: 403, json: async () => ({ message: '访问已撤销' }) });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '加载更多' })));
    expect(screen.getByText('访问已撤销')).toBeInTheDocument();
    expect(screen.queryByText('第一页.pdf')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '加载更多' })).not.toBeInTheDocument();
  });

  it('allows uploads on partial listings and still rejects duplicates on pages already loaded', async () => {
    fetchMock.mockResolvedValueOnce(response([file('第一页.pdf')], true, '第一页.pdf'));
    await open();
    const upload = screen.getByRole('button', { name: '上传文件' });
    expect(upload).toBeEnabled();
    fetchMock.mockResolvedValueOnce(response([file('重复名称.pdf')]));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '加载更多' })));
    expect(upload).toBeEnabled();
    const input = document.querySelector('input[type="file"]')!;
    await act(async () => fireEvent.change(input, { target: { files: [new File(['test'], '重复名称.pdf', { type: 'application/pdf' })] } }));
    expect(screen.getByText('当前目录已存在同名文件')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('ignores stale failure/finally while the new directory is still loading', async () => {
    await open();
    const old = deferred<Response>();
    const current = deferred<Response>();
    fetchMock.mockReturnValueOnce(old.promise);
    await enterFolder();
    fetchMock.mockReturnValueOnce(current.promise);
    await act(async () => { fireEvent.click(screen.getByText('全部资料')); });
    await act(async () => { old.reject(new Error('旧目录失败')); });
    expect(screen.getByText('正在加载研究资料')).toBeInTheDocument();
    expect(screen.queryByText('旧目录失败')).not.toBeInTheDocument();
    await act(async () => { current.resolve(response([file('当前资料.pdf')])); });
    expect(screen.getAllByText('当前资料.pdf').length).toBeGreaterThan(0);
  });

  it('retains the current request failure and lets the user retry', async () => {
    await open();
    fetchMock.mockRejectedValueOnce(new Error('连接失败'));
    await enterFolder();
    expect(screen.getByText('连接失败')).toBeInTheDocument();
    fetchMock.mockResolvedValueOnce(response([file('甲目录/恢复资料.pdf')]));
    await act(async () => { fireEvent.click(screen.getByText('重试')); });
    expect(screen.getAllByText('恢复资料.pdf').length).toBeGreaterThan(0);
    expect(fetchMock.mock.calls.at(-1)?.[0]).toContain(encodeURIComponent('甲目录/'));
  });

  it('does not navigate back when a folder creation finishes after navigation', async () => {
    await open();
    fetchMock.mockResolvedValueOnce(response([]));
    await enterFolder();
    fireEvent.click(screen.getByText('新建文件夹'));
    fireEvent.change(screen.getByLabelText('文件夹名称'), { target: { value: '新目录' } });
    const mutation = deferred<Response>();
    fetchMock.mockReturnValueOnce(mutation.promise);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '创建' })); });
    fetchMock.mockResolvedValueOnce(response([file('根目录.pdf')]));
    // Simulate navigation while the asynchronous mutation is in flight.
    await act(async () => { fireEvent.click(screen.getByText('全部资料')); });
    const requests = fetchMock.mock.calls.length;
    await act(async () => { mutation.resolve(response()); });
    expect(fetchMock).toHaveBeenCalledTimes(requests);
    expect(screen.getAllByText('根目录.pdf').length).toBeGreaterThan(0);
  });

  it('aborts the list request when unmounted', async () => {
    const pending = deferred<Response>();
    fetchMock.mockReturnValueOnce(pending.promise);
    let unmount!: () => void;
    await act(async () => { ({ unmount } = render(<OSSManager userEmail="admin@example.test" />)); });
    const signal = fetchMock.mock.calls[0][1].signal as AbortSignal;
    unmount();
    expect(signal.aborted).toBe(true);
    await act(async () => { pending.resolve(response()); });
  });
});

it('keeps the folder through token renewal and selects the current search results on mobile', async () => {
  const view = render(<OSSManager userEmail="admin@example.test" />);
  await screen.findAllByRole('button', { name: '甲目录' });
  const listing = [file('甲目录/A.pdf'), file('甲目录/B.pdf')];
  fetchMock.mockResolvedValue(response(listing));
  await enterFolder();
  const filter = screen.getByRole('button', { name: '筛选与排序' });
  expect(filter).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(filter);
  expect(filter).toHaveAttribute('aria-expanded', 'true');
  auth.token = 'renewed';
  await act(async () => view.rerender(<OSSManager userEmail="admin@example.test" />));
  expect(within(screen.getByRole('navigation', { name: '资料库路径' })).getByText('甲目录')).toBeVisible();
  expect(fetchMock.mock.lastCall?.[1].headers.Authorization).toBe('Bearer renewed');
  const input = screen.getByRole('textbox', { name: '搜索当前目录资料' });
  fireEvent.change(input, { target: { value: 'A.pdf' } });
  fireEvent.click(screen.getByRole('checkbox', { name: '全选当前筛选结果' }));
  fireEvent.change(input, { target: { value: '' } });
  expect(screen.getAllByLabelText('选择 A.pdf')[0]).toBeChecked();
  expect(screen.getAllByLabelText('选择 B.pdf')[0]).not.toBeChecked();
});

it('finishes a queued upload with the renewed credentials in its original directory', async () => {
  const prepare = deferred<Response>();
  let finishUpload!: () => void;
  vi.stubGlobal('XMLHttpRequest', class extends EventTarget {
    status = 200;
    upload = new EventTarget();
    open() {}
    send() { finishUpload = () => this.dispatchEvent(new Event('load')); }
  });
  fetchMock.mockImplementation(async (url: string) => {
    if (url.includes('prepare-upload')) return prepare.promise;
    if (url.includes('confirm-upload')) return Response.json({ status: 'success' });
    return response([folder]);
  });
  const view = render(<OSSManager userEmail="admin@example.test" />);
  await screen.findAllByRole('button', { name: '甲目录' });
  await enterFolder();
  const fileName = '报告.pdf';
  fireEvent.change(view.container.querySelector('input[type=file]')!, {
    target: { files: [new File(['test'], fileName, { type: 'application/pdf' })] },
  });
  expect(await screen.findByText('等待上传')).toBeVisible();
  auth.token = 'renewed';
  await act(async () => view.rerender(<OSSManager userEmail="admin@example.test" />));
  await act(async () => prepare.resolve(Response.json({ status: 'success', host: 'https://example.invalid', expires_at: Date.now()+600_000,
    files: [{ file_name: folder.name + fileName, operation_id: 'fixture' }] })));
  await waitFor(() => expect(finishUpload).toBeTypeOf('function'));
  await act(async () => finishUpload());
  expect(await screen.findByText('上传完成')).toBeVisible();
  const confirmation = fetchMock.mock.calls.find(([url]) => url.includes('confirm-upload'));
  expect(confirmation?.[1].headers.Authorization).toBe('Bearer renewed');
  expect(within(screen.getByRole('navigation', { name: '资料库路径' })).getByText('甲目录')).toBeVisible();
});

it('retries just the failed version confirmation with its original receipt and zero additional transfers', async () => {
  let sent = 0, confirmations = 0, prepared = 0;
  const receipts: string[] = [];
  vi.stubGlobal('XMLHttpRequest', class extends EventTarget {
    status = 200; upload = new EventTarget(); open() {} abort() {}
    send() { sent++; queueMicrotask(() => this.dispatchEvent(new Event('load'))); }
  });
  fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
    if (url.includes('prepare-upload')) { prepared++; return Response.json({status:'success',host:'https://example.invalid',expires_at:Date.now()+600_000,files:[{file_name:'A.pdf',operation_id:'r1'}]}); }
    if (url.includes('confirm-upload')) {
      receipts.push(JSON.parse(String(init.body)).operation_id);
      return ++confirmations === 1 ? Response.json({}, {status:503}) : Response.json({status:'success'});
    }
    return response([folder]);
  });
  const view = render(<OSSManager userEmail="admin@example.test" />);
  await screen.findAllByRole('button',{name:'甲目录'});
  fireEvent.change(view.container.querySelector('input[type=file]')!, {target:{files:[new File(['test'],'A.pdf')]}});
  const retry = await screen.findByRole('button',{name:'重试 A.pdf'});
  await waitFor(() => expect(retry).toBeEnabled());
  fireEvent.click(retry);
  expect(await screen.findByText('上传完成')).toBeVisible();
  expect([prepared,sent]).toEqual([1,1]); expect(receipts).toEqual(['r1','r1']);
});

it('reuses the live path reservation only after a failed upload is confirmed absent', async () => {
  let prepared = 0, sends = 0, confirmed = 0;
  const ids: FormDataEntryValue[] = [];
  vi.stubGlobal('XMLHttpRequest', class extends EventTarget {
    status = 200; upload = new EventTarget(); open() {} abort() {}
    send(body: FormData) {
      ids.push(body.get('x-oss-meta-operation-id')!);
      const event = ++sends === 1 ? 'error' : 'load';
      queueMicrotask(() => this.dispatchEvent(new Event(event)));
    }
  });
  fetchMock.mockImplementation(async (url: string) => {
    if (url.includes('prepare-upload')) {
      prepared++;
      return Response.json({status:'success',host:'https://example.invalid',expires_at:Date.now()+600000,
        files:[{file_name:'A.pdf',operation_id:'same-job'}]});
    }
    if (url.includes('confirm-upload')) return ++confirmed === 1
      ? Response.json({code:'OBJECT_ABSENT'}, {status:404}) : Response.json({status:'success'});
    return response([folder]);
  });
  const view = render(<OSSManager userEmail="admin@example.test" />);
  await screen.findAllByRole('button',{name:'甲目录'});
  fireEvent.change(view.container.querySelector('input[type=file]')!, {target:{files:[new File(['test'],'A.pdf')]}});
  const retry = await screen.findByRole('button',{name:'重试 A.pdf'});
  await waitFor(() => expect(retry).toBeEnabled());
  fireEvent.click(retry);
  expect(await screen.findByText('上传完成')).toBeVisible();
  expect([prepared,confirmed]).toEqual([1,2]);
  expect(ids).toEqual(['same-job','same-job']);
});

it('rechecks the original receipt when an in-flight upload finishes during the expiry grace period', async () => {
  let prepared = 0, sends = 0, confirmed = 0;
  const now = Date.now();
  using clock = vi.spyOn(Date,'now').mockReturnValue(now);
  vi.stubGlobal('XMLHttpRequest', class extends EventTarget {
    upload = new EventTarget(); open() {} abort() {}
    send() { sends++; clock.mockReturnValue(now+11*60_000); queueMicrotask(() => this.dispatchEvent(new Event('error'))); }
  });
  fetchMock.mockImplementation(async (url: string) => {
    if (url.includes('prepare-upload')) return ++prepared === 1
      ? Response.json({status:'success',host:'https://example.invalid',expires_at:now+10*60_000,
        files:[{file_name:'A.pdf',operation_id:'late-job'}]})
      : Response.json({status:'error',message:'同名文件仍在处理中'}, {status:409});
    if (url.includes('confirm-upload')) return ++confirmed === 1
      ? Response.json({code:'OBJECT_ABSENT'}, {status:404}) : Response.json({status:'success'});
    return response([folder]);
  });
  const view = render(<OSSManager userEmail="admin@example.test" />);
  await screen.findAllByRole('button',{name:'甲目录'});
  fireEvent.change(view.container.querySelector('input[type=file]')!, {target:{files:[new File(['test'],'A.pdf')]}});
  for (let attempt = 0; attempt < 2; attempt++) {
    const retry = await screen.findByRole('button',{name:'重试 A.pdf'});
    await waitFor(() => expect(retry).toBeEnabled());
    fireEvent.click(retry);
    if (!attempt) await screen.findByText('同名文件仍在处理中');
  }
  expect(await screen.findByText('上传完成')).toBeVisible();
  expect([prepared,confirmed,sends]).toEqual([2,2,1]);
});

it.each(['confirm','cancel','lost'])('renews a slow upload every four minutes and stops on %s',async end => {
  const calls: string[] = [];
  let finish: (() => void) | undefined;
  let aborts = 0;
  vi.stubGlobal('XMLHttpRequest',class extends EventTarget {
    status=200; upload=new EventTarget(); open() {}
    send(){ finish=()=>this.dispatchEvent(new Event('load')); }
    abort(){ aborts++; this.dispatchEvent(new Event('abort')); }
  });
  fetchMock.mockImplementation(async (url:string,init:RequestInit)=>{
    const action=new URL(url,'http://localhost').searchParams.get('action');
    if (action==='prepare-upload') return Response.json({status:'success',host:'https://example.invalid',
      expires_at:Date.now()+10*60_000,files:[{file_name:'slow.pdf',operation_id:'slow'}]});
    if (action?.endsWith('-upload')) {
      calls.push(action+'/'+JSON.parse(String(init.body)).operation_id);
      if (end==='lost' && calls.length===4) return Response.json({status:'error'},{status:409});
      return Response.json({status:'success',server_now:Date.now(),transfer_until:Date.now()+600_000});
    }
    return response([folder]);
  });
  const view=render(<OSSManager userEmail="admin@example.test" />);
  await screen.findAllByRole('button',{name:'甲目录'});
  vi.useFakeTimers({toFake:['setInterval','clearInterval','Date']});
  const advance = async (minutes:number) => act(async()=>{ await vi.advanceTimersByTimeAsync(minutes*60_000); });
  try {
    await act(async()=>{fireEvent.change(view.container.querySelector('input[type=file]')!,
      {target:{files:[new File(['test'],'slow.pdf')]}});});
    expect(finish).toBeDefined();
    await advance(3);
    expect(calls).toEqual([]);
    await advance(13);
    const renewals=Array(4).fill('renew-upload/slow');
    expect(calls).toEqual(renewals);
    await act(async()=>{
      if (end==='confirm') finish!();
      if (end==='cancel') fireEvent.click(screen.getByRole('button',{name:'取消上传 slow.pdf'}));
    });
    await advance(12);
    expect(calls).toEqual(end==='lost' ? renewals : [...renewals,'confirm-upload/slow']);
    expect(aborts).toBe(end==='confirm' ? 0 : 1);
    if (end==='lost') expect(screen.getByText(/上传位置无法继续保留/)).toBeVisible();
  } finally { vi.useRealTimers(); }
});

it.each([false,true])('aborts at the last confirmed deadline when login lookup stalls (renewed=%s)', async renewed => {
  const minute = 60_000;
  const lookups = [deferred<unknown>(),deferred<unknown>()];
  const abort = vi.fn();
  let xhr!: XMLHttpRequest;
  vi.stubGlobal('XMLHttpRequest',class extends EventTarget {
    upload = new EventTarget(); open() {}
    send() { xhr = this as unknown as XMLHttpRequest; }
    abort() { abort(); this.dispatchEvent(new Event('abort')); }
  });
  const actions: string[] = [];
  fetchMock.mockImplementation(async (url:string) => {
    if (url.includes('prepare-upload')) return Response.json({status:'success',host:'https://example.invalid',
      expires_at:Date.now()+10*minute,files:[{file_name:'slow.pdf',operation_id:'slow'}]});
    if (url.includes('-upload')) {
      actions.push(new URL(url,'http://localhost').searchParams.get('action')!);
      // The server clock is ahead. The deadline must not be measured from response arrival.
      const serverNow = Date.now()+5*minute;
      await new Promise(resolve => setTimeout(resolve, 8_000));
      return Response.json({status:'success',server_now:serverNow,transfer_until:serverNow+10*minute});
    }
    return response([folder]);
  });
  const view = render(<OSSManager userEmail="admin@example.test" />);
  await screen.findAllByRole('button',{name:'甲目录'});
  vi.useFakeTimers({toFake:['setInterval','clearInterval','setTimeout','clearTimeout','Date']});
  const advance = async (ms:number) => act(async()=>{ await vi.advanceTimersByTimeAsync(ms); });
  try {
    await act(async()=>{fireEvent.change(view.container.querySelector('input[type=file]')!,
      {target:{files:[new File(['test'],'slow.pdf')]}});});
    expect(xhr).toBeDefined();
    if (renewed) await advance(4*minute+8_000);
    getSession.mockClear().mockReturnValueOnce(lookups[0].promise).mockReturnValueOnce(lookups[1].promise)
      .mockReturnValueOnce(new Promise(() => {})); // The post-abort directory refresh also stalls.
    await advance(10*minute-(renewed ? 8_000 : 0)-1);
    expect(getSession).toHaveBeenCalledTimes(2);
    expect(abort).not.toHaveBeenCalled();
    expect(xhr.timeout).toBe((renewed ? 14 : 10)*minute);
    await advance(1);
    expect(abort).toHaveBeenCalledOnce();
    expect(screen.getByText(/上传位置无法继续保留/)).toBeVisible();
    for (const lookup of lookups) lookup.resolve({data:{session:sdkSession()}});
    await advance(12*minute);
    expect(actions).toEqual(renewed ? ['renew-upload'] : []);
    expect(abort).toHaveBeenCalledOnce();
    expect(screen.getByRole('button',{name:'重试 slow.pdf'})).toBeEnabled();
  } finally {vi.useRealTimers();}
});

it('uses a single 12-second budget for login and renewal, then retries the next heartbeat',async()=>{
  const lookup = deferred<unknown>();
  let request: AbortSignal | undefined;
  let attempts = 0;
  const abort = vi.fn();
  vi.stubGlobal('XMLHttpRequest',class extends EventTarget {
    upload = new EventTarget(); open() {} send() {}
    abort() { abort(); this.dispatchEvent(new Event('abort')); }
  });
  fetchMock.mockImplementation(async (url:string,init:RequestInit)=>{
    if (url.includes('prepare-upload')) return Response.json({status:'success',host:'https://example.invalid',
      expires_at:Date.now()+600_000,files:[{file_name:'slow.pdf',operation_id:'slow'}]});
    if (url.includes('renew-upload') && ++attempts===1) {
      request=init.signal!;
      return new Promise<Response>(()=>{});
    }
    if (url.includes('renew-upload')) return Response.json({status:'success',server_now:Date.now(),transfer_until:Date.now()+600_000});
    return response([folder]);
  });
  const view=render(<OSSManager userEmail="admin@example.test" />);
  await screen.findAllByRole('button',{name:'甲目录'});
  vi.useFakeTimers({toFake:['setInterval','clearInterval','setTimeout','clearTimeout','Date']});
  const advance = async (ms:number) => act(async()=>{await vi.advanceTimersByTimeAsync(ms);});
  try {
    await act(async()=>{fireEvent.change(view.container.querySelector('input[type=file]')!,
      {target:{files:[new File(['test'],'slow.pdf')]}});});
    getSession.mockReturnValueOnce(lookup.promise);
    await advance(250_000);
    await act(async()=>{lookup.resolve({data:{session:sdkSession()}});});
    expect(request?.aborted).toBe(false);
    await advance(2_000);
    expect(request?.aborted).toBe(true);
    await advance(360_000);
    expect(attempts).toBe(2);
    expect(abort).not.toHaveBeenCalled();
    await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'取消上传 slow.pdf'}));});
    expect(abort).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls.some(([url])=>url.includes('release-upload'))).toBe(false);
  } finally {vi.useRealTimers();}
});

it.each([5,13])('protects a queued file after waiting %i minutes behind two slow uploads', async minutes => {
  const transfers = new Map<string,EventTarget>();
  const events: string[] = [];
  vi.stubGlobal('XMLHttpRequest',class extends EventTarget {
    status=200; upload=new EventTarget(); open() {} abort(){this.dispatchEvent(new Event('abort'));}
    send(body: FormData) {
      const id=String(body.get('x-oss-meta-operation-id'));
      transfers.set(id,this);
      events.push('send/'+id);
    }
  });
  const names=['A.pdf','B.pdf','C.pdf'];
  fetchMock.mockImplementation(async (url:string,init:RequestInit)=>{
    if (url.includes('prepare-upload')) {
      const files = JSON.parse(String(init.body)).files as {file_name:string}[];
      return Response.json({status:'success',host:'https://example.invalid',expires_at:Date.now()+10*60_000,
        files:files.map(({file_name})=>({file_name,operation_id:files.length===1?'fresh':file_name}))});
    }
    if (url.includes('-upload')) {
      const id=JSON.parse(String(init.body)).operation_id;
      events.push(new URL(url,'http://localhost').searchParams.get('action')+'/'+id);
      return Response.json({status:'success',server_now:Date.now(),transfer_until:Date.now()+600_000});
    }
    return response([folder]);
  });
  const view=render(<OSSManager userEmail="admin@example.test" />);
  await screen.findAllByRole('button',{name:'甲目录'});
  vi.useFakeTimers({toFake:['setInterval','clearInterval','Date']});
  try {
    await act(async()=>{fireEvent.change(view.container.querySelector('input[type=file]')!,
      {target:{files:names.map(name=>new File(['test'],name))}});});
    await act(async()=>{await vi.advanceTimersByTimeAsync(minutes*60_000);});
    expect([...transfers.keys()]).toEqual(['A.pdf','B.pdf']);
    await act(async()=>{transfers.get('A.pdf')!.dispatchEvent(new Event('load'));});
    expect(events.slice(-2)).toEqual(minutes===5
      ? ['renew-upload/C.pdf','send/C.pdf'] : ['release-upload/C.pdf','send/fresh']);
    await act(async()=>{
      transfers.get('B.pdf')!.dispatchEvent(new Event('load'));
      transfers.get(minutes===5?'C.pdf':'fresh')!.dispatchEvent(new Event('load'));
    });
    expect(screen.getAllByText('上传完成')).toHaveLength(3);
  } finally {vi.useRealTimers();}
});

it.each(['cancel','throw'])('releases only the unused permit when a pre-send renewal ends in %s',async mode=>{
  const renewal = deferred<Response>();
  const send = vi.fn(() => {throw new Error('send failed');});
  vi.stubGlobal('XMLHttpRequest',class extends EventTarget {
    upload = new EventTarget(); open() {} send = send;
  });
  const requests: unknown[] = [];
  fetchMock.mockImplementation(async (url:string,init:RequestInit)=>{
    if (url.includes('prepare-upload')) return Response.json({status:'success',host:'https://example.invalid',
      expires_at:Date.now()+300_000,files:[{file_name:'waiting.pdf',operation_id:'waiting'}]});
    if (url.includes('-upload')) {
      requests.push([new URL(url,'http://localhost').searchParams.get('action'),JSON.parse(String(init.body))]);
      return url.includes('renew-upload') ? renewal.promise : Response.json({status:'success',released:true});
    }
    return response([folder]);
  });
  const view=render(<OSSManager userEmail="admin@example.test" />);
  await screen.findAllByRole('button',{name:'甲目录'});
  await act(async()=>{fireEvent.change(view.container.querySelector('input[type=file]')!,
    {target:{files:[new File(['test'],'waiting.pdf')]}});});
  if (mode==='cancel') await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'取消上传 waiting.pdf'}));});
  await act(async()=>{renewal.resolve(Response.json({status:'success',server_now:Date.now(),transfer_until:Date.now()+600_000}));});
  expect(send).toHaveBeenCalledTimes(mode==='cancel' ? 0 : 1);
  const unused = {operation_id:'waiting',unused:true};
  expect(requests).toEqual([['renew-upload',unused],['release-upload',unused]]);
});

it.each(['confirmed', 'absent', 'pending'])('cancels queued and in-flight files independently and reconciles %s results', async outcome => {
  const active = new Map<string, EventTarget>();
  const confirmations: string[] = [];
  const releases: unknown[] = [];
  vi.stubGlobal('XMLHttpRequest', class extends EventTarget {
    status = 200; upload = new EventTarget(); open() {}
    send(body: FormData) { active.set(String(body.get('key')), this); }
    abort() { this.dispatchEvent(new Event('abort')); }
  });
  fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
    if (url.includes('prepare-upload')) return Response.json({status:'success',host:'https://example.invalid',expires_at:Date.now()+600_000,files:['A.pdf','B.pdf','C.pdf'].map(name=>({file_name:name,operation_id:name}))});
    if (url.includes('release-upload')) { releases.push(JSON.parse(String(init.body))); return Response.json({status:'success'}); }
    if (url.includes('confirm-upload')) {
      const operation = JSON.parse(String(init.body)).operation_id;
      confirmations.push(operation);
      if (operation === 'A.pdf' && outcome === 'absent') return Response.json({code:'OBJECT_ABSENT'}, {status:404});
      if (operation === 'A.pdf' && outcome === 'pending' && confirmations.filter(id => id === operation).length === 1)
        return Response.json({code:'CONFIRMATION_PENDING'}, {status:409});
      return Response.json({status:'success'});
    }
    return response([folder]);
  });
  const view = render(<OSSManager userEmail="admin@example.test" />);
  await screen.findAllByRole('button',{name:'甲目录'});
  fireEvent.change(view.container.querySelector('input[type=file]')!, {target:{files:['A.pdf','B.pdf','C.pdf'].map(name=>new File(['test'],name))}});
  await waitFor(()=>expect(active.size).toBe(2));
  fireEvent.click(screen.getByRole('button',{name:'取消上传 C.pdf'}));
  fireEvent.click(screen.getByRole('button',{name:'取消上传 A.pdf'}));
  await act(async()=> { active.get('B.pdf')!.dispatchEvent(new Event('load')); });
  expect(await screen.findByText('上传完成')).toBeVisible();
  expect(screen.getByText('已取消')).toBeVisible();
  expect(confirmations.sort()).toEqual(['A.pdf','B.pdf']);
  if (outcome === 'pending') {
    expect(screen.getByText('传输已中断，请重试核对上传结果。')).toBeVisible();
    const retry = screen.getByRole('button', {name: '重试 A.pdf'});
    await waitFor(() => expect(retry).toBeEnabled());
    await act(async () => fireEvent.click(retry));
    expect(confirmations).toEqual(['A.pdf','B.pdf','A.pdf']);
    expect(fetchMock.mock.calls.filter(([url]) => url.includes('prepare-upload'))).toHaveLength(1);
  }
  expect(await screen.findByText(outcome === 'absent' ? '已停止传输' : '停止前已上传完成')).toBeVisible();
  expect([...active.keys()]).toEqual(['A.pdf','B.pdf']);
  // A.pdf may still land in storage after xhr.abort(). Only C.pdf was never sent.
  expect(releases).toEqual([{operation_id:'C.pdf',unused:true}]);
});

describe('资料库目录和文件安全', () => {
  it('切换目录清空搜索和类型，当前目录刷新保留筛选', async () => {
    await open();
    const query = screen.getByRole('textbox', { name: '搜索当前目录资料' });
    const type = screen.getByLabelText('资料类型');
    fireEvent.change(query, { target: { value: '甲目录' } });
    fireEvent.change(type, { target: { value: 'folder' } });
    fetchMock.mockResolvedValue(response([file('甲目录/市场.pdf')]));
    await enterFolder();
    expect(query).toHaveValue('');
    expect(type).toHaveValue('all');
    expect(screen.getAllByText('市场.pdf').length).toBeGreaterThan(0);
    fireEvent.change(query, { target: { value: '市场' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '刷新' })));
    expect(query).toHaveValue('市场');
  });

  it('只编辑文件名，禁止输入路径和已知重名，确认后仍保留原目录', async () => {
    await open();
    fetchMock.mockResolvedValueOnce(response([file('甲目录/A.pdf'), file('甲目录/B.pdf')]));
    await enterFolder();
    fireEvent.click(screen.getAllByRole('button', { name: '重命名' })[0]);
    const modal = within(screen.getByRole('dialog', { name: '重命名文件' }));
    const name = modal.getByRole('textbox', { name: '文件名' });
    const confirm = modal.getByRole('button', { name: '确认重命名' });
    expect(name).toHaveValue('A.pdf');
    expect(confirm).toBeDisabled();
    fireEvent.change(name, { target: { value: '乙目录/文件.pdf' } });
    expect(confirm).toBeDisabled();
    fireEvent.change(name, { target: { value: 'b.PDF' } });
    expect(modal.getByRole('alert')).toHaveTextContent('已有同名文件');
    expect(confirm).toBeDisabled();
    fireEvent.change(name, { target: { value: '新名称.pdf' } });
    await act(async () => { fireEvent.click(confirm); fireEvent.click(confirm); });
    const moves = fetchMock.mock.calls.filter(([url]) => url.includes('action=move'));
    expect(moves).toHaveLength(1);
    expect(JSON.parse(moves[0][1].body)).toEqual({ oldKey: '甲目录/A.pdf', newKey: '甲目录/新名称.pdf' });
  });

  it('选择其他目录后用实际目标查重，云端重名时保留输入并在弹窗内显示错误', async () => {
    fetchMock.mockResolvedValueOnce(response([folder, file('文件.pdf')]));
    await open();
    fireEvent.click(screen.getAllByRole('button', { name: '重命名' })[0]);
    const modal = within(screen.getByRole('dialog'));
    fireEvent.click(modal.getByRole('button', { name: '移动到其他目录' }));
    fetchMock.mockResolvedValueOnce(response([file('甲目录/文件.pdf')]));
    await act(async () => fireEvent.click(modal.getByRole('button', { name: '甲目录' })));
    const move = modal.getByRole('button', { name: '确认移动' });
    expect(move).toBeDisabled();
    fireEvent.change(modal.getByRole('textbox'), { target: { value: '未加载.pdf' } });
    fetchMock.mockResolvedValueOnce(Response.json({ status: 'error', message: '已存在同名项目' }, { status: 409 }));
    await act(async () => fireEvent.click(move));
    expect(JSON.parse(fetchMock.mock.lastCall![1].body)).toEqual({ oldKey: '文件.pdf', newKey: '甲目录/未加载.pdf' });
    expect(modal.getByRole('alert')).toHaveTextContent('已存在同名项目');
    expect(modal.getByRole('textbox')).toHaveValue('未加载.pdf');
  });

  it('填写名称后取消会先保护未保存的修改，继续编辑不丢值', async () => {
    fetchMock.mockResolvedValueOnce(response([file('原名.pdf')]));
    await open();
    fireEvent.click(screen.getAllByRole('button', { name: '重命名' })[0]);
    const modal = within(screen.getByRole('dialog'));
    const name = modal.getByRole('textbox');
    fireEvent.change(name, { target: { value: '新名.pdf' } });
    fireEvent.click(modal.getByRole('button', { name: '取消' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '继续编辑' })));
    expect(name).toHaveValue('新名.pdf');
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('部分删除用 stats.success 判断并刷新目录，不误报完成', async () => {
    await open();
    fireEvent.click(screen.getAllByRole('button', { name: '删除' })[0]);
    fetchMock.mockResolvedValueOnce(Response.json({
      status: 'error', message: '已删除 2 项，另有 1 项未能确认删除。', stats: { success: 2, failed: 1 },
    }, { status: 500 })).mockResolvedValueOnce(response([file('保留项目.pdf')]));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '确认删除' })));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(screen.getByRole('alert')).toHaveTextContent('另有 1 项');
    expect(screen.getAllByText('保留项目.pdf').length).toBeGreaterThan(0);
  });

  it('在申请上传前检查 100 个文件、空文件和单文件 100 MB 限制', async () => {
    await open();
    const input = document.querySelector('input[type=file]')!;
    fireEvent.change(input, { target: { files: Array.from({ length: 101 }, (_, index) => new File(['text'], index + '.pdf')) } });
    expect(screen.getByRole('alert')).toHaveTextContent('最多上传 100 个');
    const oversize = new File(['test'], '大文件.pdf');
    Object.defineProperty(oversize, 'size', { value: 104857601 });
    await act(async () => fireEvent.change(input, { target: { files: [new File([], '空文件.pdf'), oversize] } }));
    expect(screen.getByText('文件为空，无法上传。')).toBeInTheDocument();
    expect(screen.getByText('单个文件不能超过 100 MB。')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('目录未完全加载也允许上传，离开前提示，中断前可以选择留在页面', async () => {
    const prepare = deferred<Response>();
    fetchMock.mockResolvedValueOnce(response([folder], true, '甲目录/')).mockReturnValueOnce(prepare.promise);
    await open();
    const before = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(before);
    expect(before.defaultPrevented).toBe(false);
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['x'], '待上传.pdf')] } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.lastCall![0]).toContain('prepare-upload');
    const during = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(during);
    expect(during.defaultPrevented).toBe(true);
    const link = document.createElement('a');
    link.href = '/admin';
    document.body.appendChild(link);
    fireEvent.click(link);
    expect(await screen.findByText(/离开会中断传输/)).toBeVisible();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '继续编辑' })));
    expect(router.push).not.toHaveBeenCalled();
    await act(async () => prepare.resolve(Response.json({ status: 'error' }, { status: 503 })));
    const after = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
  });
});


it('登录过期时保留目录重试和登录入口，重试成功后收起登录入口', async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ status: 'error', message: '登录已过期' }, { status: 401 }));
  await open();
  expect(screen.getByRole('link', { name: '回到登录' })).toHaveAttribute('href', '/login');
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '重试' })));
  expect(screen.queryByRole('link', { name: '回到登录' })).not.toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: '甲目录' }).length).toBeGreaterThan(0);
});

describe('资料库云端草稿', () => {
  let ws: ReturnType<typeof formHarness>;
  let originalId: string;
  beforeEach(() => {
    ws = formHarness();
    originalId = auth.userId;
    auth.userId = ws.owner;
    vi.mocked(account.useAppSession).mockReturnValue({
      ...ws.account, session: { ...ws.account.session!, session: sdkSession() },
    } as ReturnType<typeof account.useAppSession>);
    getSession.mockImplementation(async () => ({ data: { session: sdkSession() } }));
    vi.spyOn(draftStore, 'original').mockImplementation(async (_identity, _slot, input) => input);
    vi.spyOn(attachments, 'attachmentTransfer').mockImplementation((identity, item, _request, _upload, intent) => async () => {
      const id = intent!.prepare;
      return { file_id: id, name: item.name, size: item.size, media_type: item.type,
        object_path: [identity.owner_id, ws.first().id, id].join('/') };
    });
  });
  afterEach(() => { cleanup(); auth.userId = originalId; ws.restore(); });

  it.each([{ name: '甲目录/新名.pdf' }, { name: '新名.pdf', prefix: '甲目录/' }])(
    '恢复已有路径或分开的目标目录并重新查重，确认前不移动文件 %j', async draft => {
      ws.seed(formDraft('ossRename', 'file/待整理.pdf'), { source: '待整理.pdf', ...draft });
      fetchMock.mockResolvedValueOnce(response([folder, file('待整理.pdf')]))
        .mockResolvedValueOnce(response([file('甲目录/新名.pdf')]));
      await open();
      fireEvent.click(screen.getAllByRole('button', { name: '重命名' })[0]);
      fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
      const modal = within(await screen.findByRole('dialog', { name: '移动文件' }));
      expect(modal.getByRole('textbox', { name: '文件名' })).toHaveValue('新名.pdf');
      expect(await modal.findByText(/目标目录已有同名文件/)).toBeVisible();
      const confirm = modal.getByRole('button', { name: '确认移动' });
      expect(confirm).toBeDisabled();
      expect(fetchMock.mock.calls.every(([url]) => url.includes('get-list'))).toBe(true);
      fireEvent.change(modal.getByRole('textbox', { name: '文件名' }), { target: { value: '可用名.pdf' } });
      fireEvent.click(confirm);
      await waitFor(() => expect(ws.first().status).toBe('archived'));
      const moves = fetchMock.mock.calls.filter(([url]) => url.includes('action=move'));
      expect(moves).toHaveLength(1);
      expect(JSON.parse(moves[0][1].body)).toEqual({ oldKey: '待整理.pdf', newKey: '甲目录/可用名.pdf' });
    });

  it('恢复已停止的上传后只核实回执，没有原件也不会重传', async () => {
    const id = crypto.randomUUID(), operation = crypto.randomUUID();
    ws.seed(formDraft('ossUpload', 'research'), {
      prefix: '', jobs: [{ id, operation, progress: 30, status: 'error', stopRequested: true }],
      originals: [{ slot: id, completion: crypto.randomUUID(), name: '中断.pdf', size: 27 * 1024 * 1024, media_type: 'application/pdf' }],
    });
    fetchMock.mockImplementation(async (url: string) => url.includes('confirm-upload')
      ? Response.json({ code: 'OBJECT_ABSENT' }, { status: 404 }) : response([folder]));
    await open();
    fireEvent.click(screen.getByRole('button', { name: '继续上传草稿' }));
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    expect(fetchMock).toHaveBeenCalledOnce();
    const retry = await screen.findByRole('button', { name: '重试 中断.pdf' });
    expect(retry).toHaveTextContent('重试确认');
    fireEvent.click(retry);
    expect(await screen.findByText('已停止传输')).toBeVisible();
    const checks = fetchMock.mock.calls.filter(([url]) => url.includes('-upload'));
    expect(checks).toHaveLength(1);
    expect(JSON.parse(checks[0][1].body)).toEqual({ operation_id: operation });
    await waitFor(() => expect(ws.first().status).toBe('archived'));
  });

  it.each(['取消', '换号'])('双通道首字节前记录预留号，排队项%s时只释放未发送的预留', async mode => {
    const now = Date.now();
    using clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    const names = ['甲.pdf', '乙.pdf', '丙.pdf'];
    const files = names.map(file_name => ({ file_name, operation_id: crypto.randomUUID() }));
    const replacement = { file_name: names[2], operation_id: crypto.randomUUID() };
    const transfers = new Map<string, EventTarget>();
    const checked: unknown[] = [];
    const released: unknown[] = [];
    vi.stubGlobal('XMLHttpRequest', class extends EventTarget {
      status = 200;
      upload = new EventTarget();
      open() {}
      send(body: FormData) {
        const queue = ws.first().data.form as { jobs: { operation: string }[] };
        checked.push(queue.jobs.map(item => item.operation));
        transfers.set(String(body.get('key')), this);
      }
      abort() { this.dispatchEvent(new Event('abort')); }
    });
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (url.includes('prepare-upload')) return Response.json({
        status: 'success', expires_at: Date.now() + 600_000,
        files: JSON.parse(String(init.body)).files.length === 1 ? [replacement] : files,
      });
      if (url.includes('release-upload')) released.push(JSON.parse(String(init.body)));
      if (url.includes('-upload')) return Response.json({ status: 'success' });
      return response([folder]);
    });
    await open();
    fireEvent.change(document.querySelector('input[type=file]')!, {
      target: { files: names.map(name => new File(['doc'], name, { type: 'application/pdf' })) },
    });
    await waitFor(() => expect(transfers.size).toBe(2));
    const ids = files.map(item => item.operation_id);
    expect(checked).toEqual([ids, ids]);
    if (mode === '取消') fireEvent.click(screen.getByRole('button', { name: '取消上传 丙.pdf' }));
    await act(async () => {
      for (const transfer of transfers.values()) transfer.dispatchEvent(new Event('load'));
      // The two sent files have landed, but the remaining reservation
      // expires while their confirmations are in flight.
      if (mode === '换号') clock.mockReturnValue(now + 13 * 60_000);
    });
    await waitFor(() => expect(released).toEqual([{ operation_id: ids[2], unused: true }]));
    if (mode === '换号') {
      await waitFor(() => expect(transfers.size).toBe(3));
      expect(checked.at(-1)).toEqual([replacement.operation_id]);
      await act(async () => { transfers.get(names[2])!.dispatchEvent(new Event('load')); });
    }
    expect(screen.getAllByText('上传完成')).toHaveLength(mode === '取消' ? 2 : 3);
    await waitFor(() => expect(ws.first().status).toBe('archived'));
  });
});
