import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  loadResult: { data: [] as unknown[], error: null as unknown },
  removeChannel: vi.fn(),
  realtimeHandler: null as null | ((payload: { new: unknown }) => void),
  getNotices: vi.fn(),
  fetch: vi.fn(),
  loadParents: vi.fn(),
  notificationLoad: vi.fn(),
  notificationUpdate: vi.fn(),
}));

vi.mock('@/src/services/supabaseClient', () => ({
  supabase: {
    auth: { getSession: vi.fn(async () => ({
      data: { session: { access_token: 'synthetic-token', user: { id: '11111111-1111-4111-8111-111111111111' } } },
    })) },
    from: vi.fn((table: string) => {
      if (table === 'messages') {
        return { select: vi.fn(() => ({
          order: vi.fn(() => ({ limit: vi.fn(async () => state.loadResult) })),
          in: state.loadParents,
        })) };
      }
      if (table === 'message_notifications') {
        return {
          select: vi.fn(() => ({
            is: vi.fn(() => ({
              order: vi.fn(() => ({ limit: state.notificationLoad })),
            })),
          })),
          update: vi.fn(() => ({ is: () => ({ in: state.notificationUpdate }) })),
        };
      }
      throw new Error('Unexpected table: ' + table);
    }),
    channel: vi.fn(() => {
      const channel = {
        on: vi.fn((_event: string, _filter: unknown, handler: (payload: { new: unknown }) => void) => {
          state.realtimeHandler = handler;
          return channel;
        }),
        subscribe: vi.fn(() => channel),
      };
      return channel;
    }),
    removeChannel: state.removeChannel,
  },
}));
vi.mock('@/src/components/demo', () => ({ MaskedText: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/src/services/apiClient', () => ({ getAllActiveNotices: state.getNotices }));
import { CommunicationBoard } from '@/src/components/CommunicationBoard';
import { IMPERSONATION_REQUEST_HEADER, IMPERSONATION_SESSION_HEADER, STORAGE_KEY } from '@/src/services/impersonationHeaders';
import { NoticeBanner } from '@/src/components/NoticeBanner';

function installFrame() {
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
}

describe('market communication on homepage', () => {
  beforeEach(() => {
    state.loadResult = { data: [], error: null };
    state.removeChannel.mockReset();
    state.loadParents.mockReset().mockResolvedValue({ data: [], error: null });
    state.realtimeHandler = null;
    state.getNotices.mockReset().mockResolvedValue([]);
    state.notificationLoad.mockReset().mockResolvedValue({ data: [], error: null });
    state.notificationUpdate.mockReset().mockResolvedValue({ error: null });
    state.fetch.mockReset().mockImplementation(async (url: string, options?: RequestInit) => {
      if (options?.method === 'POST') return { ok: true, status: 201, json: async () => ({ id: 42 }) };
      const name = new URL(url, 'https://synthetic.invalid').searchParams.get('name');
      return { ok: true, json: async () => ({
        members: name === 'alice' ? [{ id: '22222222-2222-4222-8222-222222222222', name: 'Alice Wang' }]
          : name === '所有人' ? [{ id: '__everyone__', name: '所有人' }] : [],
      }) };
    });
    vi.stubGlobal('fetch', state.fetch);
    window.history.replaceState({}, '', '/');
    installFrame();
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
      configurable: true,
      value: vi.fn(function(this: HTMLElement, options: ScrollToOptions) { this.scrollTop = Number(options.top ?? 0); }),
    });
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  });
  afterEach(() => { cleanup(); sessionStorage.removeItem(STORAGE_KEY); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  const editor = () => screen.getByRole('textbox', { name: '市场交流消息内容' });

  const older = { id: 1, user_name: '同事', content: '历史原帖' };
  const reply = { id: 52, user_name: '同事', user_email: 'user@example.test', content: '最近回复',
    reply_to_id: older.id, created_at: '2026-12-15T06:00:00Z' };
  const simulate = () => sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ targetUserId: 'employee', sessionId: 'preview' }));

  it('preserves 101 mentions on fullscreen preview, never subscribing, writing or opening the composer', async () => {
    simulate();
    state.fetch.mockImplementation(async () => Response.json({ messages: [reply], parents: [older],
      unreadMentions: 101, linkedMessage: null }));
    render(<CommunicationBoard userEmail="employee@example.test" userName="员工" />);
    expect(await screen.findByText('101 条提及')).toBeVisible();
    expect(screen.getByText(/历史原帖/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /打开市场交流/ }));
    expect(screen.getByText('101 条提及')).toBeVisible();
    expect(screen.queryByRole('button', { name: /回复|发送市场交流消息/ })).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByText(/不会清除提及/)).toBeVisible();
    expect(state.notificationUpdate).not.toHaveBeenCalled();
    expect(state.notificationLoad).not.toHaveBeenCalled();
    expect(state.loadParents).not.toHaveBeenCalled();
    expect(state.realtimeHandler).toBeNull();
    expect(state.fetch).toHaveBeenCalledExactlyOnceWith('/api/communication?view=board',
      expect.objectContaining({ method: 'GET', cache: 'no-store' }));
    const headers = new Headers(state.fetch.mock.calls[0][1].headers);
    expect(headers.get(IMPERSONATION_REQUEST_HEADER)).toBe('employee');
    expect(headers.get(IMPERSONATION_SESSION_HEADER)).toBe('preview');
  });

  it('refreshes linked older posts and their quotes without touching receipts', async () => {
    simulate();
    window.history.replaceState({}, '', '/?message=52');
    const endpoint = '/api/communication?view=board&message=52';
    state.fetch.mockImplementation(async (url: string) => Response.json({
      messages: [], parents: url === endpoint ? [older] : [], unreadMentions: 3, linkedMessage: url === endpoint ? reply : null,
    }));
    render(<CommunicationBoard userEmail="employee@example.test" userName="员工" messageId={52} />);
    expect(await screen.findByText(/历史原帖/)).toBeVisible();
    expect(screen.getByText(reply.content).closest('[data-target]')).toHaveAttribute('data-target', 'true');
    expect(window.location.search).toBe('');
    await act(async () => window.dispatchEvent(new Event('focus')));
    expect(state.fetch).toHaveBeenLastCalledWith(endpoint, expect.objectContaining({ method: 'GET' }));
    expect(screen.getByText(/历史原帖/)).toBeVisible();
    expect(screen.getByText('3 条提及')).toBeVisible();
    expect(state.notificationUpdate).not.toHaveBeenCalled();
  });

  it('batches missing normal reply previews without any realtime activity', async () => {
    state.loadResult.data = [reply, { ...reply, id: 53, content: '第二条回复' }];
    state.loadParents.mockResolvedValue({ data: [older], error: null });
    state.notificationLoad.mockResolvedValue({ count: 103, data: null, error: null });
    render(<CommunicationBoard userEmail="me@example.test" userName="Me" />);
    expect(await screen.findByText('103 条提及')).toBeVisible();
    expect(await screen.findAllByText(/历史原帖/)).toHaveLength(2);
    expect(state.loadParents).toHaveBeenCalledExactlyOnceWith('id', [older.id]);
  });

  it('uses verified signatures for historical posts and replies without editing their content', async () => {
    state.loadResult.data = [reply, { ...older, user_email: 'other@example.test', created_at: '2026-01-01' }];
    state.fetch.mockResolvedValue(Response.json({ names: { 1: 'Lily Liu', 52: 'Alex Chen' } }));
    render(<CommunicationBoard userEmail="me@example.test" userName="Me" />);
    expect(await screen.findByText('Alex Chen')).toBeVisible();
    expect(screen.getByText('Lily Liu')).toBeVisible();
    expect(screen.getByText(/回复 Lily Liu/)).toHaveTextContent('历史原帖');
  });

  it.each([true, false])('echoes the confirmed send before realtime and de-duplicates it (readback %s)', async readback => {
    const user = userEvent.setup();
    const row = { ...reply, user_name: '我', user_email: 'me@example.test', reply_to_id: null,
      content: readback ? '服务端确认' : '本地内容' };
    state.fetch.mockImplementation(async () => Response.json({ id: row.id, message: readback ? row : undefined }, { status: 201 }));
    render(<CommunicationBoard userEmail="me@example.test" userName="我" />);
    await screen.findByText('暂无市场交流');
    await user.type(editor(), '本地内容');
    await user.click(screen.getByRole('button', { name: '发送市场交流消息' }));
    expect(await screen.findByText(row.content)).toBeVisible();
    await act(async () => { state.realtimeHandler?.({ new: row }); });
    expect(screen.getAllByText(row.content)).toHaveLength(1);
    expect(state.fetch.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1);
  });

  it('opens the specific post from an inbox link, even when it is not the last message', async () => {
    state.loadResult.data = [2, 1].map(id => ({
      id, user_name: '同事', user_email: 'user@example.test', content: '动态' + id, created_at: '2026-12-15T06:00:00Z',
    }));
    state.notificationLoad.mockResolvedValue({ data: [{ message_id: 2 }], error: null });
    window.history.replaceState({}, '', '/?message=1');
    render(<CommunicationBoard userEmail="me@colliers.com" userName="Me" messageId={1} />);
    await screen.findByRole('dialog', { name: '市场交流' });
    expect(screen.getByText('动态1').closest('[data-target]')).toHaveAttribute('data-target', 'true');
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'center' }));
    expect(window.location.search).toBe('');
    expect(state.notificationUpdate).not.toHaveBeenCalled();
  });

  it('allows direct homepage editing; Enter starts newline and Ctrl+Enter sends once', async () => {
    const user = userEvent.setup();
    render(<CommunicationBoard userEmail="me@colliers.com" userName="Me" />);
    await screen.findByText('暂无市场交流');
    expect(screen.queryByRole('dialog', { name: '市场交流' })).not.toBeInTheDocument();
    await user.click(editor());
    await user.type(editor(), '第一行{enter}第二行');
    expect(state.fetch).not.toHaveBeenCalledWith('/api/communication', expect.objectContaining({ method: 'POST' }));
    fireEvent.keyDown(editor(), { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(state.fetch).toHaveBeenCalledWith('/api/communication', expect.objectContaining({ method: 'POST' })));
    const request = state.fetch.mock.calls.find(call => call[1]?.method === 'POST');
    expect(JSON.parse(String(request?.[1]?.body)).segments.map((part: {text:string}) => part.text).join('')).toContain('第一行');
    await waitFor(() => expect(editor().textContent).toBe(''));
  });

  it('keeps the homepage limited to plain input and Send, without names, rich tools or hint', async () => {
    const user = userEvent.setup();
    render(<CommunicationBoard userEmail="me@colliers.com" userName="Me" />);
    await screen.findByText('暂无市场交流');
    expect(editor()).toHaveAttribute('data-placeholder', '输入消息…');
    for (const label of ['加粗', '设为蓝色', '设为红色', '设为绿色', '提及同事']) {
      expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument();
    }
    expect(screen.queryByText(/Ctrl\/Cmd\+Enter 发送/)).not.toBeInTheDocument();
    await user.type(editor(), '@Alice');
    expect(screen.queryByRole('listbox', { name: '匹配的提及成员' })).not.toBeInTheDocument();
    expect(state.fetch.mock.calls.some(call => String(call[0]).includes('name=alice'))).toBe(false);
    await user.click(screen.getByRole('button', { name: '发送市场交流消息' }));
    await waitFor(() => expect(state.fetch.mock.calls.some(call => call[1]?.method === 'POST')).toBe(true));
    const post = state.fetch.mock.calls.find(call => call[1]?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body)).segments).toEqual([{ text: '@Alice' }]);
  });

  it('restores the rich tools only in fullscreen and preserves a compact draft across both modes', async () => {
    const user = userEvent.setup();
    render(<CommunicationBoard userEmail="me@colliers.com" userName="Me" />);
    await screen.findByText('暂无市场交流');
    await user.type(editor(), '已有草稿');
    await user.click(screen.getByRole('button', { name: /打开市场交流/ }));
    expect(editor().textContent).toBe('已有草稿');
    for (const label of ['加粗', '设为蓝色', '设为红色', '设为绿色', '提及同事']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    }
    expect(screen.queryByText(/Ctrl\/Cmd\+Enter 发送/)).not.toBeInTheDocument();
    expect(editor()).toHaveAttribute('data-placeholder', '输入消息…');
    await user.click(screen.getByRole('button', { name: '退出市场交流' }));
    expect(screen.queryByRole('button', { name: '加粗' })).not.toBeInTheDocument();
    expect(editor().textContent).toBe('已有草稿');
  });

  it('replies to an existing message and can retain draft across full-screen transition', async () => {
    state.loadResult.data = [
      { id: 1, user_name: '同事A', user_email: 'a@example.test', content: '初始消息', created_at: '2026-11-11T06:00:00Z' },
    ];
    const user = userEvent.setup();
    render(<CommunicationBoard userEmail="me@colliers.com" userName="Me" />);
    await screen.findByText('初始消息');
    await user.click(screen.getByRole('button', { name: '回复' }));
    expect(screen.getByRole('dialog', { name: '市场交流' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '取消回复' })).toBeInTheDocument();
    await user.type(editor(), '确认');
    await user.click(screen.getByRole('button', { name: '退出市场交流' }));
    expect(screen.queryByRole('dialog', { name: '市场交流' })).not.toBeInTheDocument();
    expect(editor().textContent).toContain('确认');
    await user.click(screen.getByRole('button', { name: /打开市场交流/ }));
    expect(screen.getByRole('dialog', { name: '市场交流' })).toBeInTheDocument();
    expect(editor().textContent).toContain('确认');
    fireEvent.keyDown(editor(), { key: 'Enter', metaKey: true });
    await waitFor(() => expect(state.fetch).toHaveBeenCalledWith('/api/communication', expect.objectContaining({ method: 'POST' })));
    const request = state.fetch.mock.calls.find(call => call[1]?.method === 'POST');
    expect(JSON.parse(String(request?.[1]?.body)).replyToId).toBe(1);
  });

  it('原帖移出最近 50 条后仍显示回复对象，取消回复保留正文且不会再引用原帖', async () => {
    const message = (id: number) => ({ id, user_name: '同事', user_email: 'a@example.test',
      content: '留言第' + id + '条', created_at: new Date(Date.UTC(2026, 11, 12, 10, id)).toISOString() });
    state.loadResult.data = Array.from({ length: 50 }, (_, i) => message(50 - i));
    const user = userEvent.setup();
    render(<CommunicationBoard userEmail="me@example.test" userName="我" />);
    await screen.findByText('留言第50条');
    await user.click(screen.getByRole('button', { name: /打开市场交流/ }));
    const first = screen.getByText('留言第1条').closest<HTMLElement>('[data-target]')!;
    await user.click(within(first).getByRole('button', { name: '回复' }));
    await user.type(editor(), '已核对');
    await act(async () => { state.realtimeHandler?.({ new: message(51) }); });
    expect(first).not.toBeInTheDocument();
    const cancel = screen.getByRole('button', { name: '取消回复' });
    expect(cancel.parentElement).toHaveTextContent('留言第1条');
    await user.click(cancel);
    expect(editor()).toHaveTextContent('已核对');
    fireEvent.keyDown(editor(), { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(state.fetch).toHaveBeenCalledWith('/api/communication', expect.objectContaining({ method: 'POST' })));
    const request = state.fetch.mock.calls.find(call => call[1]?.method === 'POST');
    expect(JSON.parse(String(request?.[1]?.body)).replyToId).toBeNull();
  });

  it('从首页点回复后能直接输入，收到新消息时不从取消按钮抢走焦点', async () => {
    state.loadResult.data = [{ ...reply, reply_to_id: null }];
    const user = userEvent.setup();
    render(<CommunicationBoard userEmail="me@example.test" userName="我" />);
    await screen.findByText(reply.content);
    await user.click(screen.getByRole('button', { name: '回复' }));
    await act(async () => { await new Promise(resolve => window.requestAnimationFrame(resolve)); });
    expect(editor()).toHaveFocus();
    fireEvent.compositionStart(editor());
    fireEvent.keyDown(editor(), { key: 'Escape' });
    fireEvent.compositionEnd(editor());
    fireEvent.keyDown(editor(), { key: 'Escape', keyCode: 229 });
    expect(screen.getByRole('dialog', { name: '市场交流' })).toBeVisible();
    const cancel = screen.getByRole('button', { name: '取消回复' });
    cancel.focus();
    await act(async () => { state.realtimeHandler?.({ new: { ...reply, id: 53, reply_to_id: null, content: '新消息' } }); });
    expect(cancel).toHaveFocus();
    await user.click(screen.getAllByRole('button', { name: '回复' })[0]);
    expect(editor()).toHaveFocus();
  });

  it('keeps bare @ and partial names ordinary text, showing only a completed English first-name match', async () => {
    const user = userEvent.setup();
    render(<CommunicationBoard userEmail="me@colliers.com" userName="Me" />);
    await screen.findByText('暂无市场交流');
    await user.click(screen.getByRole('button', { name: /打开市场交流/ }));
    await user.type(editor(), '@');
    expect(screen.queryByRole('listbox', { name: '匹配的提及成员' })).not.toBeInTheDocument();
    expect(state.fetch.mock.calls.some(call => String(call[0]).includes('name='))).toBe(false);
    await user.type(editor(), 'Ali');
    await new Promise(resolve => setTimeout(resolve, 240));
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
    const sentQueries = state.fetch.mock.calls.filter(call => String(call[0]).includes('?name='));
    expect(sentQueries.every(call => String(call[0]).includes('name=ali'))).toBe(true);
    await user.type(editor(), 'ce');
    const chosen = await screen.findByRole('option', { name: '@Alice Wang' });
    expect(editor()).toHaveFocus();
    await user.click(chosen);
    expect(editor().textContent).toContain('@Alice Wang');
    await user.type(editor(), '请看');
    fireEvent.keyDown(editor(), { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(state.fetch.mock.calls.some(call => call[1]?.method === 'POST')).toBe(true));
    const post = state.fetch.mock.calls.find(call => call[1]?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body)).segments).toEqual(expect.arrayContaining([
      expect.objectContaining({ text: '@Alice Wang', mentionUserId: '22222222-2222-4222-8222-222222222222' }),
    ]));
    expect(state.fetch.mock.calls.some(call => String(call[0]) === '/api/communication' && !call[1]?.method)).toBe(false);
  });

  it('treats typed @alice as plain content until a suggestion is explicitly selected', async () => {
    const user = userEvent.setup();
    render(<CommunicationBoard userEmail="me@colliers.com" userName="Me" />);
    await screen.findByText('暂无市场交流');
    await user.click(screen.getByRole('button', { name: /打开市场交流/ }));
    await user.type(editor(), '@alice');
    await screen.findByRole('option', { name: '@Alice Wang' });
    fireEvent.keyDown(editor(), { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(state.fetch.mock.calls.some(call => call[1]?.method === 'POST')).toBe(true));
    const post = state.fetch.mock.calls.find(call => call[1]?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body)).segments).toEqual([{ text: '@alice' }]);
  });

  it('never resurfaces a stale member after the user changes an @ name', async () => {
    let releaseAlice!: () => void;
    state.fetch.mockImplementation((url: string, options?: RequestInit) => {
      if (options?.method === 'POST') return Promise.resolve({ ok: true, json: async () => ({ id: 42 }) });
      if (url.includes('name=alice')) {
        return new Promise(resolve => {
          releaseAlice = () => resolve({ ok: true, json: async () => ({
            members: [{ id: '22222222-2222-4222-8222-222222222222', name: 'Alice Wang' }],
          }) });
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({ members: [] }) });
    });
    const user = userEvent.setup();
    render(<CommunicationBoard userEmail="me@colliers.com" userName="Me" />);
    await screen.findByText('暂无市场交流');
    await user.click(screen.getByRole('button', { name: /打开市场交流/ }));
    await user.type(editor(), '@Alice');
    await waitFor(() => expect(state.fetch.mock.calls.some(call => String(call[0]).includes('name=alice'))).toBe(true));
    await user.type(editor(), '{backspace}{backspace}{backspace}');
    expect(editor().textContent).toBe('@Al');
    await act(async () => { releaseAlice(); });
    expect(screen.queryByRole('option', { name: '@Alice Wang' })).not.toBeInTheDocument();
  });

  it('never suggests administrators broadcast until the full @所有人 token is entered', async () => {
    const user = userEvent.setup();
    render(<CommunicationBoard userEmail="me@colliers.com" userName="Me" />);
    await screen.findByText('暂无市场交流');
    await user.click(screen.getByRole('button', { name: /打开市场交流/ }));
    await user.type(editor(), '@所');
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
    await user.type(editor(), '有人');
    await user.click(await screen.findByRole('option', { name: /@所有人/ }));
    fireEvent.keyDown(editor(), { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(state.fetch.mock.calls.filter(call => call[1]?.method === 'POST').length).toBe(1));
    const post = state.fetch.mock.calls.find(call => call[1]?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body)).segments).toEqual(expect.arrayContaining([
      expect.objectContaining({ everyone: true, text: '@所有人' }),
    ]));
  });

  it('retains content when sending fails, and blocks duplicate in-flight request', async () => {
    let resolvePost!: (result: {ok:boolean;status:number;json:()=>Promise<{error?:string}>}) => void;
    state.fetch.mockImplementation(async (_url: string, options?: RequestInit) => {
      if (options?.method === 'POST') return new Promise(resolve => { resolvePost = resolve; });
      return { ok: true, json: async () => ({ members: [], canMentionEveryone: false }) };
    });
    const user = userEvent.setup();
    render(<CommunicationBoard userEmail="me@colliers.com" userName="Me" />);
    await screen.findByText('暂无市场交流');
    await user.type(editor(), '保留内容');
    fireEvent.keyDown(editor(), { key: 'Enter', ctrlKey: true });
    fireEvent.keyDown(editor(), { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(state.fetch.mock.calls.filter(call => call[1]?.method === 'POST').length).toBe(1));
    resolvePost({ ok: false, status: 503, json: async () => ({ error: '网络异常' }) });
    expect(await screen.findByRole('alert')).toHaveTextContent('内容已保留');
    expect(editor().textContent).toContain('保留内容');
  });

  it('keeps internal auto-scroll and full-screen escape/history behavior', async () => {
    const historyBack = vi.spyOn(window.history,'back').mockImplementation(() => undefined);
    state.loadResult.data = [{ id: 1, user_name: '同事A', user_email: 'a@example.test', content: '初始消息', created_at: '2026-11-11T06:00:00Z' }];
    const user = userEvent.setup();
    render(<CommunicationBoard userEmail="me@colliers.com" userName="Me" />);
    const viewport = screen.getByRole('region',{name:'市场交流摘要'}).querySelector<HTMLElement>('.overflow-y-auto')!;
    Object.defineProperty(viewport,'scrollHeight',{configurable:true,value:900});
    await screen.findByText('初始消息');
    await waitFor(() => expect(viewport.scrollTop).toBe(900));
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /打开市场交流/ }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(historyBack).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog',{name:'市场交流'})).not.toBeInTheDocument();
    act(() => state.realtimeHandler?.({new:{id:2,user_name:'同事B',user_email:'b@example.test',content:'最新消息',created_at:'2026-11-11T07:00:00Z'}}));
    expect(await screen.findByText('最新消息')).toBeInTheDocument();
  });

  it('retains system notice failure and manual retry semantics', async () => {
    state.getNotices.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([
      { id: 1, content: '恢复后的公告', updated_at: '2026-08-25T00:00:00Z' },
    ]);
    const user=userEvent.setup();
    render(<NoticeBanner />);
    expect(await screen.findByText('公告暂时无法加载')).toBeInTheDocument();
    await user.click(screen.getByRole('button',{name:'重试'}));
    expect(await screen.findByText('恢复后的公告')).toBeInTheDocument();
  });
});
