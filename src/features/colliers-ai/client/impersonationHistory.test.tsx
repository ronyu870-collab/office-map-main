// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { permissionFixture } from '@/src/lib/permissions/testing';
import { ColliersAiWorkspace } from './ColliersAiWorkspace';
import { createQuestionHandoff, readDrafts, writeDrafts } from './drafts';
import { createConversation, fetchAiStatus, fetchConversations } from './api';

const current = vi.hoisted(() => ({ owner: 'employee', sessionId: 'sim', session: vi.fn() }));
vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: () => ({
  status: 'authenticated', session: { user: { id: current.owner }, role: 'editor', sessionId: 'login',
    session: { user: { id: 'admin' }, access_token: 'fixture' } },
}) }));
vi.mock('@/src/contexts/ImpersonationContext', () => ({ useImpersonation: () => ({
  isImpersonating: true, targetUserId: current.owner, impersonationSessionId: current.sessionId,
}) }));
vi.mock('@/src/lib/system-config/client', () => ({ usePermissionContext: () => ({
  ...permissionFixture('editor', true), isImpersonating: true,
}) }));
vi.mock('@/src/services/Auth', () => ({ getSessionFast: current.session }));
vi.mock('./ColliersAiChart', () => ({ ColliersAiChart: ({ chart, onDownloadPng }: { chart: { title: string }; onDownloadPng?: unknown }) =>
  <figure>{chart.title}{!!onDownloadPng && <button>下载图片</button>}</figure> }));

const conversation = { id: crypto.randomUUID(), title: '员工会话', createdAt: '2026-12-20T03:00:00Z' };
const api = '/api/v2/ai/conversations';
const fetchMock = vi.fn<typeof fetch>();
const evidence = [{ evidenceId: 'ev1-' + 'a'.repeat(64), digest: 'b'.repeat(64), sourceVersion: 'v1', quality: {} }];
const messages = [
  { id: 'question', role: 'user', parts: [{ type: 'text', text: '员工提问' }] },
  { id: 'reply', role: 'assistant', parts: [
    { type: 'text', text: '员工收到的回答' },
    { type: 'tool-query_market_trend', state: 'output-available', toolCallId: 'market', input: {},
      output: { status: 'ok', evidence, exportableRows: ['row1'], chart: { title: '北京租金趋势', limitations: [] } } },
    { type: 'tool-search_knowledge_base', state: 'output-available', toolCallId: 'citation', input: {},
      output: { status: 'ok', evidence, citations: [
        { documentId: 'fixture', title: '员工可见楼书', sourceSha256: 'b'.repeat(64),
          passages: [{ chunkId: 'passage', locator: '第 2 页', pageNumber: 2, excerpt: '员工可见摘录' }] },
      ] } },
  ] },
];
function switchEmployee(owner: string, sessionId: string) {
  Object.assign(current, { owner, sessionId });
  sessionStorage.setItem('__impersonation_state', JSON.stringify({ targetUserId: owner, sessionId }));
}

beforeEach(() => {
  switchEmployee('employee', 'sim');
  current.session.mockResolvedValue({ session: { access_token: 'fixture' } });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
});
afterEach(() => { cleanup(); sessionStorage.clear(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

it('只读呈现已有提问、回答、图表和原件摘录，所有请求限定本人会话，不读写草稿', async () => {
  sessionStorage.setItem('colliers-ai-v2:drafts:admin', '管理员草稿');
  fetchMock.mockImplementation(async path => {
    if (path === api) return Response.json({ conversations: [conversation] });
    if (path === api + '/' + conversation.id) return Response.json({ conversation, messages, evidence, confirmedMessageIds: [] });
    throw new Error('unexpected request');
  });
  render(<ColliersAiWorkspace />);
  expect(await screen.findByText('员工收到的回答')).toBeInTheDocument();
  expect(screen.getByText('员工提问')).toBeInTheDocument();
  expect(screen.getByText('北京租金趋势')).toBeInTheDocument();
  expect(screen.getByText('员工可见楼书')).toBeInTheDocument();
  expect(screen.getByText('员工可见摘录')).toBeInTheDocument();
  fireEvent.click(screen.getByText('口径与数据来源'));
  expect(screen.queryByRole('textbox', { name: '输入问题' })).toBeNull();
  expect(screen.queryByRole('button', { name: /提问|有帮助|反馈|下载|重命名|新建会话|删除|查看原件|PPT|Excel/ })).toBeNull();
  expect(readDrafts('admin')).toEqual({ slots: {} });
  expect(createQuestionHandoff('员工提问', { actorId: 'admin', effectiveId: current.owner })).toBeNull();
  writeDrafts('admin', { slots: {} });
  expect(sessionStorage.getItem('colliers-ai-v2:drafts:admin')).toBe('管理员草稿');
  expect(fetchMock).toHaveBeenCalledTimes(2);
  for (const [, init] of fetchMock.mock.calls) {
    expect(init?.method ?? 'GET').toBe('GET');
    expect(init?.cache).toBe('no-store');
    const headers = new Headers(init?.headers);
    expect(headers.get('X-Colliers-Impersonate-User')).toBe('employee');
    expect(headers.get('X-Colliers-Impersonate-Session')).toBe('sim');
  }
});

it('切换后上一员工的列表及迟到回答无法闪现', async () => {
  const pending = Promise.withResolvers<Response>();
  fetchMock.mockResolvedValueOnce(Response.json({ conversations: [conversation] }))
    .mockReturnValueOnce(pending.promise).mockResolvedValueOnce(Response.json({ conversations: [] }));
  const view = render(<ColliersAiWorkspace />);
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  switchEmployee('employee-b', 'new-sim');
  view.rerender(<ColliersAiWorkspace />);
  expect(screen.queryByText('员工会话')).toBeNull();
  expect(fetchMock.mock.calls[1][1]?.signal?.aborted).toBe(true);
  await act(async () => { pending.resolve(Response.json({ conversation, messages, evidence })); });
  expect(await screen.findByText('这位员工暂无历史会话。')).toBeInTheDocument();
  expect(screen.queryByText('员工收到的回答')).toBeNull();
});

it('授权期间切换身份、普通工作区误发模型访问或写请求均在发包前阻断', async () => {
  const signal = new AbortController().signal;
  current.session.mockImplementationOnce(async () => {
    switchEmployee('other', 'sim-2');
    return { session: { access_token: 'fixture' } };
  });
  await expect(fetchConversations(signal, { owner: 'employee', sessionId: 'sim' })).rejects.toMatchObject({ status: 403 });
  await expect(fetchAiStatus(signal)).rejects.toMatchObject({ status: 403 });
  await expect(createConversation(signal)).rejects.toMatchObject({ status: 403 });
  expect(fetchMock).not.toHaveBeenCalled();
});
