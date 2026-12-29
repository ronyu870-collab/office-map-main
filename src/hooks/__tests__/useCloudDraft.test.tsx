import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { draftStore } from '@/src/lib/drafts/localStore';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { draftIdentity } from '@/src/lib/drafts/identity';
import { ShareReadOnlyContext } from '@/src/contexts/ShareReadOnlyContext';
import { bindImpersonationView } from '@/src/services/impersonationState';
import { setImpersonationTransition } from '@/src/services/impersonationHeaders';
import { useCloudDraft } from '../useCloudDraft';
import { useDraftRecovery } from '../useDraftRecovery';
import { useDraftCenter } from '../useDraftCenter';

const request = vi.hoisted(() => vi.fn());
vi.mock('@/src/lib/drafts/api', () => ({ draftRequest: request }));
vi.mock('@/src/components/SessionProvider', () => ({
  useAppSession: () => ({ status: 'authenticated', session: { user: { id: owner }, session: { user: { id: owner } } } }),
}));
const owner = '11111111-1111-4111-8111-111111111111';
const identity = draftIdentity(owner,'update','q4');
afterEach(() => { request.mockReset(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each(['provider', 'transition', 'lost-storage'])('只读模拟 %s 不打开管理员的本地队列或云端草稿', mode => {
  const scan = vi.spyOn(draftStore, 'pending');
  const release = mode === 'lost-storage' ? bindImpersonationView({
    targetUserId: crypto.randomUUID(), targetEmail: 'employee@example.invalid', targetDisplayName: 'Employee',
    targetRole: 'viewer', adminUserId: owner, adminEmail: 'admin@example.invalid', startedAt: Date.now(),
  }) : undefined;
  setImpersonationTransition(mode === 'transition');
  try {
    const hook = renderHook(() => useCloudDraft({ enabled:true, module:'update', draftId:'q4' }), {
      wrapper: ({ children }) => <ShareReadOnlyContext.Provider value={mode === 'provider'}>{children}</ShareReadOnlyContext.Provider>,
    });
    expect(hook.result.current.identity).toBeUndefined();
    expect(hook.result.current.update).toBeUndefined();
    expect(scan).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    hook.unmount();
  } finally {
    setImpersonationTransition(false);
    release?.();
  }
});

it('does not call any draft API for non-editing views or a closed recovery panel', () => {
  const { result } = renderHook(() => ({
    editor: useCloudDraft({enabled:false,module:'update',draftId:'q4'}),
    recovery: useDraftRecovery({...identity}, false),
  }));
  expect(result.current.editor.update).toBeUndefined();
  expect(result.current.recovery.loading).toBe(false);
  expect(request).not.toHaveBeenCalled();
});

it('keeps a stable identity across renders and paginates drafts and historical versions independently',async()=>{
  const rows = Array.from({length:31},(_,i)=>({ ...identity, id:crypto.randomUUID(), draft_id:'draft-'+i,
    updated_at:'2026-12-28T02:00:00Z', version:31-i, status:'active', conflict_count:0 }));
  const versions = rows.map(row => ({ version:row.version, status:row.status, reason:'periodic',
    actor_id:owner, created_at:row.updated_at, data:null }));
  request.mockImplementation(async (action:string,input:{before_id?:string; before_version?:number}) =>
    action === 'list' ? {drafts:input.before_id ? rows.slice(30) : rows}
      : {versions:input.before_version ? versions.slice(30) : versions});
  const {result,rerender} = renderHook((open:boolean) => useDraftRecovery({...identity},open), {initialProps:true});
  await waitFor(()=>expect(result.current.drafts).toHaveLength(30));
  rerender(true);
  expect(request).toHaveBeenCalledTimes(2);
  await act(async()=>{ await result.current.loadMoreDrafts?.(); });
  expect(result.current.drafts).toHaveLength(31);
  expect(result.current.versions).toHaveLength(30);
  expect(request.mock.calls[2][1]).toMatchObject({before_id:rows[29].id,before:rows[29].updated_at});
  await act(async()=>{ await result.current.loadMoreVersions?.(); });
  expect(request.mock.calls[3][1]).toMatchObject({before_version:2});
  expect(result.current.versions).toHaveLength(31);
  expect(result.current.loadMoreVersions).toBeUndefined();
  rerender(false);
  expect(result.current.drafts).toEqual([]);
  expect(request).toHaveBeenCalledTimes(4);
});

it('同账号同组织同草稿只读一次，另一组织独立，关闭一个编辑器不影响另一个', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  request.mockResolvedValue({ draft: null });
  const scan = vi.spyOn(draftStore, 'pending');
  const useEditor = (organizationId?: string) => useCloudDraft({ enabled: true, module: 'update', draftId: 'shared', organizationId });
  const first = renderHook(() => useEditor());
  const second = renderHook(() => useEditor());
  const otherOrg = renderHook(() => useEditor('org-b'));
  await waitFor(() => expect(second.result.current.checkedEmpty && otherOrg.result.current.checkedEmpty).toBe(true));
  expect(first.result.current.update).toBe(second.result.current.update);
  expect(first.result.current.update).not.toBe(otherOrg.result.current.update);
  expect(scan).toHaveBeenCalledExactlyOnceWith(owner);
  expect(request).toHaveBeenCalledTimes(2);
  first.unmount();
  await act(async () => second.result.current.refresh?.());
  expect(request).toHaveBeenCalledTimes(3);
  second.unmount();
  otherOrg.unmount();
});

it.each(['versions', 'drafts'] as const)('恢复列表 %s 收到损坏条目时不把它交给页面渲染', async kind => {
  request.mockResolvedValue({ [kind]: [null, { draft_id: 7 }] });
  const hook = renderHook(() => useDraftRecovery(identity, true, 'active', kind));
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  expect(hook.result.current.failed).toBe(true);
  expect(hook.result.current[kind]).toEqual([]);
  hook.unmount();
});

it.each([{ owner_id:crypto.randomUUID() }, { organization_id:'other' }, { module:'admin' }, { status:'archived' }])(
  '恢复列表隔离错误的身份、范围、类型和状态 %o', async mismatch => {
    request.mockResolvedValue({ drafts:[{ ...identity, id:crypto.randomUUID(), status:'active', version:1,
      updated_at:new Date().toISOString(), conflict_count:0, ...mismatch }] });
    const hook = renderHook(() => useDraftRecovery(identity, true, 'active', 'drafts'));
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    expect(hook.result.current.drafts).toEqual([]);
    expect(hook.result.current.failed).toBe(true);
    hook.unmount();
  });

it.each([{ draft_id:7 }, { updated_at:'not-a-date' }, { organization_id:'unrelated' }, { conflict_count:-1 }])(
  '草稿中心拦下损坏的索引 %o，其他编辑页面继续使用', async mismatch => {
    request.mockResolvedValue({ drafts:[{ ...identity, id:crypto.randomUUID(), status:'active', version:1,
      updated_at:new Date().toISOString(), conflict_count:0, ...mismatch }] });
    const hook = renderHook(() => useDraftCenter(owner, '', 'active', false));
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    expect(hook.result.current.drafts).toEqual([]);
    expect(hook.result.current.failed).toBe(true);
    hook.unmount();
  });
