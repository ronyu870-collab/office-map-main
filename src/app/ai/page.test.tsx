import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readPitchHandoff } from '@/src/components/pitch/PitchHandoffLink';
import { createUIMessageStreamResponse, type UIMessageChunk } from 'ai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StrictMode } from 'react';
import type { ResultChart } from '@/src/lib/intelligence/query/charts';
import { createQuestionHandoff } from '@/src/features/colliers-ai/client/drafts';
import { STARTER_PROMPTS, type ConversationSummary, type ToolOutputPayload } from '@/src/features/colliers-ai/client/types';
import AiPage from './page';

const mocks = vi.hoisted(() => ({
  session: vi.fn(), appSession: vi.fn(), setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), createUrl: vi.fn(), revokeUrl: vi.fn(),
}));
vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: mocks.appSession }));
vi.mock('@/src/contexts/ImpersonationContext', () => ({ useImpersonation: () => ({ isImpersonating: false }) }));
vi.mock('@/src/services/Auth', () => ({ getSessionFast: mocks.session }));
vi.mock('echarts/core', () => ({
  use: vi.fn(), init: () => ({ setOption: mocks.setOption, resize: mocks.resize, dispose: mocks.dispose }),
}));
vi.mock('echarts/charts', () => ({ LineChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, LegendComponent: {}, TooltipComponent: {} }));
vi.mock('echarts/renderers', () => ({ CanvasRenderer: {} }));

const api = '/api/v2/ai';
const conversation = { id: 'd1f4d1e0-a662-4fc5-9555-0f08354dffaf', createdAt: '2026-12-02T02:04:05.000Z' };
const emptyHistoryLabel = '10:04 新对话';
const reference = { evidenceId: `ev1-${'a'.repeat(64)}`, digest: 'b'.repeat(64) };
const status = { enabled: true, rollout: 'actor', model: { role: 'chat.agent', available: true, provider: 'deepseek' } };
const fetchMock = vi.fn<typeof fetch>();
const login = (user = 'fixture-user', sessionId = 'fixture-login') => ({ status: 'authenticated', session: {
  user: { id: user }, session: { user: { id: user }, access_token: 'fixture-token' }, role: 'admin', sessionId,
} });
const chatBody = (init?: RequestInit) => JSON.parse(String(init?.body)) as {
  conversationId: string; message: { id: string; role: 'user'; parts: { type: 'text'; text: string }[] };
};
const chatCalls = () => fetchMock.mock.calls.filter(([path]) => path === `${api}/chat`);


function apiError(code: string, statusCode: number, retryNewAttempt?: boolean) {
  return Response.json({ error: { code, message: '测试错误', retryNewAttempt, ...(retryNewAttempt ? { retryMessageId: '5'.repeat(64) } : {}) } }, { status: statusCode });
}

function mockApi(options: {
  status?: () => Response; chat?: (init?: RequestInit) => Response; detail?: (init?: RequestInit) => Response | Promise<Response>; export?: () => Response;
  document?: (init?: RequestInit) => Response | Promise<Response>; existing?: boolean; conversations?: ConversationSummary[];
} = {}) {
  fetchMock.mockImplementation(async (input, init) => {
    const path = String(input);
    if (path === `${api}/status`) return options.status?.() ?? Response.json(status);
    if (path === `${api}/conversations` && init?.method === 'POST') return Response.json({ conversation }, { status: 201 });
    if (path === `${api}/conversations`) return Response.json({ conversations: options.conversations ?? (options.existing ? [conversation] : []) });
    if (path === `${api}/conversations/${conversation.id}` && init?.method === 'DELETE') return new Response(null, { status: 204 });
    if (path === `${api}/conversations/${conversation.id}`) return options.detail?.(init) ?? Response.json({ conversation, messages: [], evidence: [] });
    if (path === `${api}/chat` && options.chat) return options.chat(init);
    if (path === `${api}/knowledge/document` && options.document) return options.document(init);
    if (path === `${api}/export` && options.export) return options.export();
    throw new Error(`Unexpected request ${path}`);
  });
}

function stream(write: (controller: ReadableStreamDefaultController<UIMessageChunk>) => void) {
  return createUIMessageStreamResponse({ stream: new ReadableStream({ start: write }),
    headers: { 'X-Colliers-Conversation-Id': conversation.id } });
}

function sendText(writer: ReadableStreamDefaultController<UIMessageChunk>, text: string) {
  writer.enqueue({ type: 'text-start', id: 'text' });
  writer.enqueue({ type: 'text-delta', id: 'text', delta: text });
  writer.enqueue({ type: 'text-end', id: 'text' });
}

function finishTurn(writer: ReadableStreamDefaultController<UIMessageChunk>, messageId: string, title?: string) {
  writer.enqueue({ type: 'finish', finishReason: 'stop' });
  writer.enqueue({ type: 'data-turn-persisted', data: { conversationId: conversation.id, messageId, title }, transient: true });
  writer.close();
}

function persistedDrafts() {
  return Object.keys(sessionStorage).filter(key => key.startsWith('colliers-ai-v2:drafts:'))
    .map(key => sessionStorage.getItem(key)).join('\n');
}

async function openHistory() {
  fireEvent.click(await screen.findByRole('button', { name: '会话历史' }));
  fireEvent.click(await within(screen.getByRole('dialog')).findByRole('button', { name: emptyHistoryLabel }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
}

const point = { label: '2026Q2', x: '2026Q2', xText: '2026Q2', y: 0, yText: '0', state: 'valid', xCell: null,
  yCell: { entityId: 'row-a', key: 'rent', sourceIds: ['quarterly-record-a'] } } as const;
const chart: ResultChart = {
  version: 'result-chart/1', kind: 'line', resultId: conversation.id, tableId: 'trend', request: { kind: 'time_series' },
  title: 'CBD 净有效租金季度趋势', xLabel: '季度', xUnit: null, yLabel: '净有效租金', yUnit: 'CNY/m2/month',
  points: [point, { ...point, label: '2026Q3', x: '2026Q3', xText: '2026Q3', y: null, yText: '—', state: 'unknown' }],
  unknownCount: 1, renderedCount: 1, summary: [], limitations: [], zeroBaseline: true, connectNulls: false,
};
const output: ToolOutputPayload = {
  status: 'ok', modelAllowed: false, chart: { ...chart, yUnit: 'ratio' }, exportableRows: ['row-a'], limitations: ['正式净有效租金以同季有效面积加权。'],
  evidence: [{ ...reference, sourceVersion: 'quarterly-v1', period: { year: 2026, quarter: 3 }, quality: { registryVersion: 'metrics-v2' } }],
  table: { id: 'trend', columns: [{ key: 'name', label: '子市场', unit: null }, { key: 'rent', label: '净有效租金', unit: 'CNY/m2/month' }],
    rows: [{ entityId: 'row-a', cells: { name: { kind: 'text', value: 'CBD', sourceIds: ['catalog-a'] },
      rent: { kind: 'unknown', state: 'missing', reason: 'no_valid_sample', sourceIds: ['quarterly-record-a'] } } }] },
  coverage: { period: { year: 2026, quarter: 3 }, latestFormal: { year: 2026, quarter: 2 }, formalStatus: 'insufficient_coverage',
    formalBuildings: 2, catalogBuildings: 12, coverageRatio: 2 / 12, reference: { source: 'quarterly_submissions', buildings: 8, latestFieldComplete: 3 },
    conflictingBuildings: 1, historical: false, comparability: 'unverified' },
};

async function sendQuestion(text = '核查 CBD 第三季度数据') {
  fireEvent.change(await screen.findByRole('textbox', { name: '输入问题' }), { target: { value: text } });
  const send = screen.getByRole('button', { name: '发送' });
  await waitFor(() => expect(send).toBeEnabled());
  fireEvent.click(send);
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  mocks.appSession.mockReturnValue(login());
  mocks.session.mockResolvedValue({ session: { access_token: 'fixture-token' } });
  mocks.createUrl.mockReturnValue('blob:fixture');
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  vi.stubGlobal('URL', class extends URL { static createObjectURL = mocks.createUrl; static revokeObjectURL = mocks.revokeUrl; });
  const dialog = HTMLDialogElement.prototype;
  // jsdom does not implement the native dialog's modal methods.
  if (!dialog.showModal) Object.defineProperty(dialog, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.open = true; } });
  if (!dialog.close) Object.defineProperty(dialog, 'close', { configurable: true, value(this: HTMLDialogElement) { this.open = false; } });
  vi.stubGlobal('ResizeObserver', class {
    constructor(notify: ResizeObserverCallback) { this.notify = notify; }
    private notify: ResizeObserverCallback;
    observe() { this.notify([], this as unknown as ResizeObserver); }
    disconnect() {}
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('首页问题交接', () => {
  const question = '比较 CBD 与金融街的净有效租金';
  const identity = { actorId: 'fixture-user', effectiveId: 'fixture-user' };

  function openHandoff(owner = identity) {
    const href = createQuestionHandoff(question, owner)!;
    window.history.replaceState(null, '', href + '&view=research#composer');
    return 'colliers-ai-v2:handoff:' + new URLSearchParams(window.location.search).get('handoff');
  }

  afterEach(() => window.history.replaceState(null, '', '/ai'));

  it('在 StrictMode 下只创建一次会话并发送一次', async () => {
    mockApi({ chat: init => stream(writer => {
      sendText(writer, '已收到首页问题。');
      finishTurn(writer, chatBody(init).message.id);
    }) });
    const key = openHandoff();

    render(<StrictMode><AiPage /></StrictMode>);
    expect(await screen.findByText('已收到首页问题。')).toBeVisible();
    expect(fetchMock.mock.calls.filter(([path, init]) => path === `${api}/conversations` && init?.method === 'POST')).toHaveLength(1);
    expect(chatCalls()).toHaveLength(1);
    expect(chatBody(chatCalls()[0][1]).message.parts).toEqual([{ type: 'text', text: question }]);
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(window.location.search).toBe('?view=research');
    expect(window.location.hash).toBe('#composer');
  });

  it('模型不可用时保留草稿，重新检查成功后等待手动发送', async () => {
    let available = false;
    mockApi({ status: () => Response.json({ ...status, model: { ...status.model, available } }) });
    const key = openHandoff();

    render(<AiPage />);
    const input = await screen.findByRole('textbox', { name: '输入问题' });
    expect(input).toHaveValue(question);
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
    await waitFor(() => expect(sessionStorage.getItem(key)).toBeNull());
    expect(persistedDrafts()).toContain(question);

    available = true;
    fireEvent.click(screen.getByRole('button', { name: '重新检查' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeEnabled());
    expect(input).toHaveValue(question);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it.each(['actorId', 'effectiveId', 'expired'] as const)('拒绝无效交接（%s）', async reason => {
    mockApi();
    const key = openHandoff(reason === 'expired' ? identity : { ...identity, [reason]: 'other-user' });
    if (reason === 'expired') vi.setSystemTime(Date.now() + 60_000);

    render(<AiPage />);
    expect(await screen.findByRole('textbox', { name: '输入问题' })).toHaveValue('');
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(persistedDrafts()).not.toContain(question);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });
});

describe('/ai', () => {
  it('桌面历史与主区并列，按上海日期展示语义标题，收起后可键盘重新展开', async () => {
    vi.setSystemTime(new Date('2026-12-02T16:05:00Z'));
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    const titled = { ...conversation, title: '比较 CBD 与金融街的空置率', createdAt: '2026-12-02T16:00:00Z' };
    mockApi({ conversations: [titled,
      { id: 'yesterday', title: '金融街写字楼租金排行', createdAt: '2026-12-02T15:59:59Z' },
      { id: 'week', title: '核查季度有效样本', createdAt: '2026-11-27T16:00:00Z' },
      { id: 'earlier', createdAt: '2026-11-26T06:26:00Z' },
    ], detail: () => Response.json({ conversation: titled, messages: [
      { id: 'saved', role: 'user', parts: [{ type: 'text', text: titled.title + '？' }] },
    ], evidence: [] }) });
    render(<AiPage />);
    const history = await screen.findByRole('complementary', { name: '会话历史' });
    const today = await within(history).findByRole('heading', { name: '今天' });
    const topbar = screen.getByRole('link', { name: '返回主页' }).closest('header');
    expect(topbar?.parentElement?.previousElementSibling).toBe(history);
    expect(screen.queryByRole('button', { name: '会话历史' })).not.toBeInTheDocument();
    const row = within(today.parentElement!).getByRole('button', { name: titled.title });
    expect(row).toHaveAttribute('title', titled.title);
    for (const [group, name] of [['昨天', '金融街写字楼租金排行'], ['近 7 天', '核查季度有效样本'], ['更早', '14:26 新对话']]) {
      const heading = within(history).getByRole('heading', { name: group });
      expect(within(heading.parentElement!).getByRole('button', { name })).toBeVisible();
    }
    fireEvent.click(row);
    expect(await screen.findByRole('heading', { name: titled.title })).toBeInTheDocument();
    expect(row).toHaveAttribute('aria-current', 'true');
    fireEvent.click(within(history).getByRole('button', { name: '关闭会话历史' }));
    const toggle = screen.getByRole('button', { name: '会话历史' });
    expect(toggle).toHaveFocus();
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: '关闭会话历史' })).toHaveFocus();
  });

  it('空状态先提供两行输入和原生分级，四个示例只填入问题并将焦点交给输入框', async () => {
    mockApi();
    render(<AiPage />);
    expect(await screen.findByRole('heading', { name: '今天想研究什么？' })).toBeVisible();
    const form = screen.getByRole('form', { name: '提问' });
    const input = within(form).getByRole('textbox', { name: '输入问题' });
    const examples = screen.getByRole('region', { name: '查询示例' });
    expect(form.compareDocumentPosition(examples) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(input).toHaveAttribute('rows', '2');
    const send = within(form).getByRole('button', { name: '发送' });
    expect(send).toBeDisabled();
    const select = within(form).getByRole('combobox', { name: '提问数据分级' });
    expect(select).toHaveValue('internal');
    expect(within(select).getAllByRole('option').map(option => option.textContent)).toEqual(['内部数据', '机密数据', '受限数据']);
    const cards = within(examples).getAllByRole('button');
    expect(cards).toHaveLength(4);
    for (const [index, label] of ['楼宇排行', '子市场对比', '样本核查', '成交追踪'].entries()) {
      expect(cards[index]).toHaveAccessibleName(`${label} ${STARTER_PROMPTS[index]}`);
    }
    fireEvent.click(cards[0]);
    expect(input).toHaveValue(STARTER_PROMPTS[0]);
    expect(input).toHaveFocus();
    await waitFor(() => expect(send).toBeEnabled());
    expect(chatCalls()).toHaveLength(0);
  });

  it('首轮保存确认后即时更新会话标题，无需重取列表', async () => {
    const title = '金融街租金走势';
    mockApi({ chat: init => stream(writer => {
      writer.enqueue({ type: 'start', messageId: 'answer' });
      sendText(writer, '以下是最近四个季度的走势。');
      finishTurn(writer, chatBody(init).message.id, title);
    }) });
    render(<AiPage />);
    await sendQuestion('金融街租金走势？');
    expect(await screen.findByRole('heading', { name: title })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }));
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: title })).toHaveAttribute('aria-current', 'true');
    expect(fetchMock.mock.calls.filter(([path, init]) => path === `${api}/conversations` && !init?.method)).toHaveLength(1);
  });

  it('keeps general and map selection drafts separate across navigation', async () => {
    mockApi();
    const enter = async (search: string) => {
      window.history.replaceState(null, '', '/ai' + search);
      const view = render(<AiPage />);
      const input = await screen.findByRole('textbox', { name: '输入问题' });
      return { view, input };
    };
    const general = await enter('');
    fireEvent.change(general.input, { target: { value: '原新会话问题' } });
    general.view.unmount();
    const map = '?new=1&aiBuilding=' + conversation.id;
    const first = await enter(map);
    expect(first.input).toHaveValue('介绍选中的楼宇');
    fireEvent.change(first.input, { target: { value: '地图草稿' } });
    first.view.unmount();
    const second = await enter('?new=1&aiBuilding=11111111-1111-4111-8111-111111111111');
    expect(second.input).toHaveValue('介绍选中的楼宇');
    second.view.unmount();
    const originalMap = await enter(map);
    expect(originalMap.input).toHaveValue('地图草稿');
    originalMap.view.unmount();
    expect((await enter('?new=1')).input).toHaveValue('原新会话问题');
  });

  it('hides the assistant on pause and restores the same login draft when re-enabled', async () => {
    let enabled = true;
    mockApi({ existing: true, status: () => Response.json({ ...status, enabled }),
      chat: () => apiError('FEATURE_DISABLED', 403) });
    render(<AiPage />);
    await sendQuestion('暂停期间保留的问题');
    await screen.findByRole('link', { name: '使用旧版查询' });
    expect(screen.queryByRole('textbox', { name: '输入问题' })).not.toBeInTheDocument();
    expect(persistedDrafts()).toContain('暂停期间保留的问题');
    enabled = false;
    fireEvent.click(screen.getByRole('button', { name: '重新检查' }));
    await waitFor(() => expect(fetchMock.mock.calls.filter(([path]) => path === api + '/status')).toHaveLength(2));
    expect(persistedDrafts()).toContain('暂停期间保留的问题');
    enabled = true;
    fireEvent.click(screen.getByRole('button', { name: '重新检查' }));
    expect(await screen.findByDisplayValue('暂停期间保留的问题')).toBeInTheDocument();
  });

  it.each([
    ['未登录', () => apiError('UNAUTHENTICATED', 401), '请登录后使用 Colliers AI'],
    ['无权限', () => apiError('FORBIDDEN', 403), '暂未开通 AI 助手权限'],
    ['灰度关闭', () => Response.json({ ...status, enabled: false, rollout: 'off' }), 'AI 助手暂未开放'],
  ])('处理%s状态并提供返回入口', async (label, response, title) => {
    mockApi({ status: response });
    render(<AiPage />);
    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
    if (label === '灰度关闭') expect(screen.getByRole('link', { name: '使用旧版查询' })).toHaveAttribute('href', '/?aiLegacy=1#colliers-ai');
    else expect(screen.getByRole('link', { name: '返回主页' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: '旧版智能查询' })).toHaveAttribute('href', '/intelligence');
    if (label === '未登录') expect(screen.getByRole('link', { name: '前往登录' })).toHaveAttribute('href', '/login');
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([`${api}/status`]);
  });

  it('先建服务端会话，通过官方流展示进度、文本、受限结果、图表和 Evidence，并完成多轮', async () => {
    let writer!: ReadableStreamDefaultController<UIMessageChunk>;
    let calls = 0;
    let messageId = '';
    mockApi({ chat: init => stream(controller => {
      messageId = chatBody(init).message.id;
      controller.enqueue({ type: 'start', messageId: `answer-${++calls}` });
      if (calls > 1) {
        sendText(controller, '继续对比。');
        finishTurn(controller, messageId);
        return;
      }
      writer = controller;
      controller.enqueue({ type: 'tool-input-available', toolName: 'query_market_trend', toolCallId: 'trend', input: { metric: 'rent' } });
    }) });
    render(<AiPage />);
    const example = await screen.findByRole('button', { name: /核查 2026Q3 的正式样本覆盖/ });
    fireEvent.click(example);
    expect(screen.getByRole('textbox', { name: '输入问题' })).toHaveValue(STARTER_PROMPTS[2]);
    fireEvent.change(screen.getByRole('combobox', { name: '提问数据分级' }), { target: { value: 'confidential' } });
    await sendQuestion();
    expect(await screen.findByText('正在查询 · 市场趋势')).toBeInTheDocument();
    await act(async () => {
      writer.enqueue({ type: 'tool-output-available', toolCallId: 'trend', output });
      sendText(writer, '**样本有限。**\n\n- 优先核查 `Q3`。\n\n| 地区 | 季度 |\n|---|---|\n| CBD | Q3 |\n\n<script>alert(1)</script>');
      writer.enqueue({ type: 'finish', finishReason: 'stop' });
    });
    expect(screen.getByRole('textbox', { name: '输入问题' })).toHaveValue('核查 CBD 第三季度数据');
    expect(screen.getByRole('button', { name: '停止' })).toBeInTheDocument();
    await act(async () => {
      writer.enqueue({ type: 'data-turn-persisted', data: { conversationId: conversation.id, messageId }, transient: true });
      writer.close();
    });
    expect(screen.getByRole('textbox', { name: '输入问题' })).toHaveValue('');
    expect(await screen.findByText('样本有限。')).toHaveProperty('tagName', 'STRONG');
    expect(screen.getByRole('region', { name: '回答中的表格' })).toBeInTheDocument();
    expect(document.querySelector('script')).toBeNull();
    const table = within(screen.getByRole('region', { name: '市场趋势数据表' }));
    expect(table.getByRole('columnheader', { name: '净有效租金（元/㎡/月）' })).toBeInTheDocument();
    expect(table.getByRole('cell', { name: '无有效样本' })).toBeInTheDocument();
    const methodology = screen.getByText('查看口径');
    expect(methodology.parentElement).not.toHaveAttribute('open');
    fireEvent.click(methodology);
    expect(screen.getByRole('region', { name: '统计口径' })).toHaveTextContent('2 / 12 栋');
    await waitFor(() => expect(mocks.setOption).toHaveBeenCalledWith(expect.objectContaining({
      series: [expect.objectContaining({ data: [0, null], connectNulls: false })],
      yAxis: expect.objectContaining({ min: 0, max: 100, axisLabel: expect.objectContaining({ formatter: '{value}%' }) }),
    })));
    expect(mocks.resize).toHaveBeenCalled();
    const summary = screen.getByRole('button', { name: '查看依据' });
    expect(summary).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('region', { name: '市场趋势依据' })).not.toBeInTheDocument();
    fireEvent.click(summary);
    expect(summary).toHaveAttribute('aria-expanded', 'true');
    const evidence = screen.getByRole('region', { name: '市场趋势依据' });
    expect(evidence).toHaveTextContent('1 条来源，涉及 1 条结果');
    expect(evidence).toHaveTextContent('2026Q3');
    expect(evidence).not.toHaveTextContent(/证据编号|完整性摘要|来源版本|metrics-v2|quarterly-v1/);
    expect(evidence).not.toHaveTextContent(reference.digest);
    expect(evidence).not.toHaveTextContent(reference.evidenceId);
    fireEvent.click(within(evidence).getByText('条目依据'));
    fireEvent.click(await within(evidence).findByText('1. CBD'));
    expect(within(evidence).getByText('1. CBD').parentElement).toHaveAttribute('open');
    expect(evidence).not.toHaveTextContent('quarterly-record-a');

    await sendQuestion('比较金融街呢？');
    expect(await screen.findByText('继续对比。')).toBeInTheDocument();
    const mutations = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST');
    expect(mutations.map(([path]) => path)).toEqual([`${api}/conversations`, `${api}/chat`, `${api}/chat`]);
    expect(new Headers(mutations[1][1]?.headers).get('authorization')).toBe('Bearer fixture-token');
    expect(JSON.parse(String(mutations[1][1]?.body))).toEqual({ conversationId: conversation.id, dataClassification: 'confidential',
      message: { id: expect.any(String), role: 'user', parts: [{ type: 'text', text: '核查 CBD 第三季度数据' }] } });
    expect(JSON.parse(String(mutations[2][1]?.body)).message.parts).toEqual([{ type: 'text', text: '比较金融街呢？' }]);
    expect(String(mutations[2][1]?.body)).not.toContain(reference.digest);
  });

  it('取消已经开始的流，移除中断内容并恢复草稿', async () => {
    let signal: AbortSignal | null | undefined;
    mockApi({ chat: init => stream(writer => {
      signal = init?.signal;
      signal?.addEventListener('abort', () => writer.error(signal?.reason), { once: true });
      writer.enqueue({ type: 'start', messageId: 'partial' });
      sendText(writer, '尚未完成');
    }) });
    render(<AiPage />);
    await sendQuestion('比较两个季度');
    expect(await screen.findByText('尚未完成')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '停止' }));
    expect(await screen.findByText('已停止生成。')).toBeInTheDocument();
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByText('尚未完成')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '输入问题' })).toHaveValue('比较两个季度');
  });

  it('取消后一次点击原样重试，先发送原 ID，再按审计回执换新 ID', async () => {
    let signal: AbortSignal | null | undefined;
    mockApi({ chat: init => {
      if (chatCalls().length === 1) return stream(writer => {
        signal = init?.signal;
        signal?.addEventListener('abort', () => writer.error(signal?.reason), { once: true });
        writer.enqueue({ type: 'start', messageId: 'cancel-original' });
        sendText(writer, '取消前内容');
      });
      if (chatCalls().length === 2) return apiError('CONFLICT', 409, true);
      return stream(writer => {
        writer.enqueue({ type: 'start', messageId: 'cancel-retry' });
        sendText(writer, '原问题已重试。');
        finishTurn(writer, chatBody(init).message.id);
      });
    } });
    render(<AiPage />);
    await sendQuestion('取消后原样继续');
    await screen.findByText('取消前内容');
    fireEvent.click(screen.getByRole('button', { name: '停止' }));
    await screen.findByText('已停止生成。');
    expect(signal?.aborted).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText('原问题已重试。')).toBeVisible();
    const [first, replay, retry] = chatCalls().map(([, init]) => chatBody(init));
    expect(chatCalls()).toHaveLength(3);
    expect(replay).toEqual(first);
    expect(retry).toEqual({ ...first, message: { ...first.message, id: '5'.repeat(64) } });
    expect(screen.getByRole('textbox', { name: '输入问题' })).toHaveValue('');
  });

  it('识别流中的预算错误，允许检查服务端会话后重试', async () => {
    let attempts = 0;
    mockApi({ chat: init => {
      if (++attempts === 2) return apiError('CONFLICT', 409, true);
      return stream(writer => {
        if (attempts === 1) {
          writer.enqueue({ type: 'error', errorText: JSON.stringify({ code: 'BUDGET_EXCEEDED', message: '预算超限' }) });
          writer.close();
        } else {
          writer.enqueue({ type: 'start', messageId: 'retry-answer' });
          sendText(writer, '重试完成。');
          finishTurn(writer, chatBody(init).message.id);
        }
      });
    } });
    render(<AiPage />);
    await sendQuestion();
    expect(await screen.findByRole('alert')).toHaveTextContent('暂时无法继续查询');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText('重试完成。')).toBeInTheDocument();
    const [first, replay, retry] = chatCalls().map(([, init]) => chatBody(init).message.id);
    expect(replay).toBe(first);
    expect(retry).toBe('5'.repeat(64));
    expect(fetchMock.mock.calls.some(([path]) => path === `${api}/conversations/${conversation.id}`)).toBe(true);
  });

  it('断线后优先恢复已保存的回答，避免重复提交', async () => {
    let userMessage: { id: string };
    mockApi({ chat: init => {
      userMessage = JSON.parse(String(init?.body)).message;
      return stream(writer => {
        writer.enqueue({ type: 'start', messageId: 'interrupted' });
        sendText(writer, '本地不完整');
        writer.close();
      });
    }, detail: () => Response.json({ conversation, confirmedMessageIds: [userMessage.id], messages: [userMessage, {
      id: 'restored', role: 'assistant', parts: [{ type: 'text', text: '服务器已保存的回答。' }],
    }], evidence: [] }) });
    render(<AiPage />);
    await sendQuestion();
    expect(await screen.findByRole('alert')).toHaveTextContent('连接已中断');
    expect(screen.queryByText('本地不完整')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText('服务器已保存的回答。')).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([path]) => path === `${api}/chat`)).toHaveLength(1);
  });

  it('中断后查到消息但没有成功审计时保留草稿，待审计确认后再恢复', async () => {
    let userMessage: { id: string };
    let confirmed = false;
    mockApi({ chat: init => {
      userMessage = chatBody(init).message;
      return stream(writer => writer.close());
    }, detail: () => Response.json({ conversation, confirmedMessageIds: confirmed ? [userMessage.id] : [],
      messages: [userMessage, { id: 'answer', role: 'assistant', parts: [{ type: 'text', text: '审计确认的回答' }] }], evidence: [] }) });
    render(<AiPage />);
    await sendQuestion();
    fireEvent.click(await screen.findByRole('button', { name: '重试' }));
    await screen.findByText('本轮提交尚未确认，可重试核实原请求。');
    expect(screen.getByRole('textbox', { name: '输入问题' })).toHaveValue('核查 CBD 第三季度数据');
    expect(screen.queryByText('审计确认的回答')).not.toBeInTheDocument();
    confirmed = true;
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    await screen.findByText('审计确认的回答');
    expect(screen.getByRole('textbox', { name: '输入问题' })).toHaveValue('');
    expect(chatCalls()).toHaveLength(1);
  });

  it('finish 后没有落盘回执时保留草稿，重试和冲突都沿用原消息 ID', async () => {
    let calls = 0;
    mockApi({ existing: true, chat: () => {
      if (++calls > 1) return apiError('CONFLICT', 409);
      return stream(writer => {
        writer.enqueue({ type: 'start', messageId: 'unconfirmed' });
        sendText(writer, '生成了但未确认落盘');
        writer.enqueue({ type: 'finish', finishReason: 'stop' });
        writer.close();
      });
    } });
    const view = render(<AiPage />);
    await openHistory();
    await sendQuestion('保持幂等的问题');
    expect(await screen.findByRole('alert')).toHaveTextContent('连接已中断');
    expect(screen.queryByText('生成了但未确认落盘')).not.toBeInTheDocument();
    view.unmount();
    render(<AiPage />);
    const retry = await screen.findByRole('button', { name: '重试' });
    await waitFor(() => expect(retry).toBeEnabled());
    expect(screen.getByRole('textbox', { name: '输入问题' })).toHaveValue('保持幂等的问题');
    fireEvent.click(retry);
    expect(await screen.findByRole('alert')).toHaveTextContent('本轮提交尚未确认');
    fireEvent.click(await screen.findByRole('button', { name: '重试' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('本轮提交尚未确认');
    const ids = chatCalls().map(([, init]) => chatBody(init).message.id);
    expect(ids).toEqual([ids[0], ids[0], ids[0]]);
  });

  it('恢复新会话草稿且区分同账号的新登录会话和另一账号', async () => {
    mockApi();
    const first = render(<AiPage />);
    const textbox = await screen.findByRole('textbox', { name: '输入问题' });
    fireEvent.change(textbox, { target: { value: '离开前正在写' } });
    expect(persistedDrafts()).toContain('离开前正在写');
    first.unmount();
    const view = render(<AiPage />);
    expect(await screen.findByRole('textbox', { name: '输入问题' })).toHaveValue('离开前正在写');
    for (const identity of [login('fixture-user', 'new-login'), login('different-user')]) {
      mocks.appSession.mockReturnValue(identity);
      view.rerender(<AiPage />);
      expect(await screen.findByRole('textbox', { name: '输入问题' })).toHaveValue('');
      expect(persistedDrafts()).toBe('');
    }
  });

  it.each(['confidential', 'restricted'])('%s 草稿只留内存，并清理此前持久化的正文', async classification => {
    mockApi();
    const view = render(<AiPage />);
    const textbox = await screen.findByRole('textbox', { name: '输入问题' });
    fireEvent.change(textbox, { target: { value: '切换前的正文' } });
    expect(persistedDrafts()).toContain('切换前的正文');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: classification } });
    expect(persistedDrafts()).toBe('');
    fireEvent.change(textbox, { target: { value: '高分级正文' } });
    expect(textbox).toHaveValue('高分级正文');
    expect(persistedDrafts()).toBe('');
    view.unmount();
    render(<AiPage />);
    expect(await screen.findByRole('textbox', { name: '输入问题' })).toHaveValue('');
  });

  it.each([['UNAUTHENTICATED', 401], ['FORBIDDEN', 403]])('访问失效 %s 时清理此前的内部草稿', async (code, statusCode) => {
    mockApi();
    const view = render(<AiPage />);
    fireEvent.change(await screen.findByRole('textbox', { name: '输入问题' }), { target: { value: '失效前的正文' } });
    expect(persistedDrafts()).toContain('失效前的正文');
    view.unmount();
    mockApi({ status: () => apiError(code, statusCode) });
    render(<AiPage />);
    await screen.findByRole('heading', { name: code === 'FORBIDDEN' ? '暂未开通 AI 助手权限' : '请登录后使用 Colliers AI' });
    expect(persistedDrafts()).toBe('');
  });

  it('登出主动清除持久化草稿', async () => {
    mockApi();
    const view = render(<AiPage />);
    fireEvent.change(await screen.findByRole('textbox', { name: '输入问题' }), { target: { value: '登出前的正文' } });
    expect(persistedDrafts()).not.toBe('');
    mocks.appSession.mockReturnValue({ status: 'unauthenticated', session: null });
    mocks.session.mockResolvedValueOnce(null);
    view.rerender(<AiPage />);
    await screen.findByRole('heading', { name: '请登录后使用 Colliers AI' });
    expect(persistedDrafts()).toBe('');
  });

  it.each([['CONFLICT', 409], ['NOT_FOUND', 404], ['FORBIDDEN', 403]])('历史追问失败 %s 时与新会话草稿分槽', async (code, statusCode) => {
    mockApi({ existing: true, chat: () => apiError(code, statusCode) });
    render(<AiPage />);
    fireEvent.change(await screen.findByRole('textbox', { name: '输入问题' }), { target: { value: '另一份新会话草稿' } });
    await openHistory();
    await sendQuestion('原历史追问');
    await screen.findByRole('alert');
    if (code === 'CONFLICT') {
      expect(screen.getByRole('textbox', { name: '输入问题' })).toHaveValue('原历史追问');
      fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: '新建会话' }));
    } else {
      fireEvent.click(screen.getByText('无法打开的会话草稿（1）'));
      expect(screen.getByRole('textbox', { name: '原会话草稿' })).toHaveValue('原历史追问');
    }
    expect(screen.getByRole('textbox', { name: '输入问题' })).toHaveValue('另一份新会话草稿');
  });

  it('点击新示例会取消旧重试关联并直接发送新问题', async () => {
    let calls = 0;
    mockApi({ chat: init => stream(writer => {
      if (++calls === 1) { writer.close(); return; }
      writer.enqueue({ type: 'start', messageId: 'new-example' });
      sendText(writer, '已回答新示例。');
      finishTurn(writer, chatBody(init).message.id);
    }) });
    render(<AiPage />);
    await sendQuestion('失败的旧问题');
    await screen.findByRole('button', { name: '重试' });
    const example = screen.getByRole('button', { name: /筛选 CBD 甲级写字楼/ });
    fireEvent.click(example);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(await screen.findByText('已回答新示例。')).toBeInTheDocument();
    const [first, second] = chatCalls().map(([, init]) => chatBody(init));
    expect(second.message.id).not.toBe(first.message.id);
    expect(second.message.parts[0].text).toBe(STARTER_PROMPTS[0]);
    expect(fetchMock.mock.calls.some(([path]) => path === `${api}/conversations/${conversation.id}`)).toBe(false);
  });

  it('断线后重选相同示例，保留原 ID 并回读已经保存的回答', async () => {
    let userMessage: { id: string };
    mockApi({ chat: init => {
      userMessage = chatBody(init).message;
      return stream(writer => writer.close());
    }, detail: () => Response.json({ conversation, confirmedMessageIds: [userMessage.id], messages: [userMessage, {
      id: 'saved-example', role: 'assistant', parts: [{ type: 'text', text: '已经保存的示例答案。' }],
    }], evidence: [] }) });
    render(<AiPage />);
    await sendQuestion(STARTER_PROMPTS[0]);
    await screen.findByRole('button', { name: '重试' });
    fireEvent.click(screen.getByRole('button', { name: /筛选 CBD 甲级写字楼/ }));
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText('已经保存的示例答案。')).toBeVisible();
    expect(chatCalls()).toHaveLength(1);
  });

  it.each([409, 503])('仍在历史中的会话在详情返回 %s 后显示可取回草稿', async statusCode => {
    let fail = false;
    mockApi({ existing: true, detail: () => fail ? apiError(statusCode === 409 ? 'CONFLICT' : 'SERVICE_UNAVAILABLE', statusCode)
      : Response.json({ conversation, messages: [], evidence: [] }) });
    render(<AiPage />);
    await openHistory();
    fireEvent.change(screen.getByRole('textbox', { name: '输入问题' }), { target: { value: '原会话的待查内容' } });
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '新建对话' }));
    fail = true;
    await openHistory();
    fireEvent.click(screen.getByText('无法打开的会话草稿（1）'));
    expect(screen.getByRole('textbox', { name: '原会话草稿' })).toHaveValue('原会话的待查内容');
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }));
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: emptyHistoryLabel })).toBeVisible();
  });

  it('新建会话中止自动回读，旧详情迟到也不会切回', async () => {
    mockApi({ existing: true });
    const first = render(<AiPage />);
    await openHistory();
    fireEvent.change(screen.getByRole('textbox', { name: '输入问题' }), { target: { value: '旧会话草稿' } });
    first.unmount();
    const delayed = Promise.withResolvers<Response>();
    let signal: AbortSignal | null | undefined;
    mockApi({ existing: true, detail: init => { signal = init?.signal; return delayed.promise; } });
    render(<AiPage />);
    await waitFor(() => expect(signal).toBeDefined());
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '新建对话' }));
    expect(signal?.aborted).toBe(true);
    await act(async () => { delayed.resolve(Response.json({ conversation, messages: [{ id: 'late', role: 'assistant',
      parts: [{ type: 'text', text: '迟到的旧会话。' }] }], evidence: [] })); });
    expect(screen.queryByText('迟到的旧会话。')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '输入问题' })).toHaveValue('');
  });

  it('按 Enter 确认中文候选词时不发送', async () => {
    mockApi({ chat: init => stream(writer => {
      writer.enqueue({ type: 'start', messageId: 'ime' });
      sendText(writer, '发送完成。');
      finishTurn(writer, chatBody(init).message.id);
    }) });
    render(<AiPage />);
    const input = await screen.findByRole('textbox', { name: '输入问题' });
    fireEvent.change(input, { target: { value: '查写字楼' } });
    await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeEnabled());
    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.compositionEnd(input);
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    expect(chatCalls()).toHaveLength(0);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(await screen.findByText('发送完成。')).toBeInTheDocument();
  });

  it('模型暂停时可查看和删除历史，恢复前不建空会话', async () => {
    let paused = true;
    mockApi({ existing: true, status: () => Response.json({ ...status, model: { available: !paused, role: 'chat.agent' } }),
      detail: () => Response.json({ conversation, messages: [{ id: 'saved', role: 'assistant', parts: [{ type: 'text', text: '已保存。' }] }], evidence: [] }) });
    render(<AiPage />);
    expect(await screen.findByText('AI 助手暂时无法回答。')).toBeVisible();
    await openHistory();
    expect(screen.getByText('已保存。')).toBeVisible();
    fireEvent.change(screen.getByRole('textbox', { name: '输入问题' }), { target: { value: '准备追问' } });
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^删除/ }));
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await screen.findByRole('heading', { name: '今天想研究什么？' });
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(true);
    paused = false;
    fireEvent.click(screen.getByRole('button', { name: '重新检查' }));
    await waitFor(() => expect(screen.queryByText('AI 助手暂时无法回答。')).not.toBeInTheDocument());
    expect(fetchMock.mock.calls.filter(([path]) => path === `${api}/status`)).toHaveLength(2);
  });

  it.each([true, false])('地图结果恢复后按导出授权显示加入提案入口（可导出 %s）', async allowed => {
    mockApi({ existing: true, detail: () => Response.json({ conversation, evidence: [], messages: [{
      id: 'map-answer', role: 'assistant', parts: [{
        type: 'tool-query_map_selection', toolCallId: 'map', state: 'output-available', input: {},
        output: { ...output, chart: undefined, exportableRows: allowed ? ['row-a'] : undefined },
      }],
    }] }) });
    vi.stubEnv('PITCH_STUDIO_ENABLED', 'true');
    render(<AiPage />);
    await openHistory();
    expect(await screen.findByRole('table', { name: '地图所选楼宇' })).toBeVisible();
    const link = screen.queryByRole('link', { name: '地图所选楼宇 · 加入提案' });
    if (!allowed) {
      expect(link).toBeNull();
      return;
    }
    expect(link).toBeVisible();
    const href = screen.getByRole<HTMLAnchorElement>('link', { name: '地图所选楼宇 · 加入提案' }).href;
    expect(readPitchHandoff(new URL(href).hash)?.source).toEqual({
      kind: 'ai-evidence', conversationId: conversation.id, ...reference,
    });
  });

  it('直接呈现受控、冲突、未核验、正常空白和楼层面积不可求和', async () => {
    const cell = (state: 'missing' | 'unverified' | 'conflict', reason = String(state)) => ({ kind: 'unknown', state, reason, sourceIds: [] });
    const cells = { a: cell('unverified', 'disclosure_threshold'), b: cell('conflict'), c: cell('unverified'), d: cell('missing') };
    const limitation = '楼层面积在各单元行重复，不可逐行相加。';
    mockApi({ existing: true, detail: () => Response.json({ conversation, evidence: [], messages: [{ id: 'saved', role: 'assistant', parts: [{
      type: 'tool-query_floor_info', toolCallId: 'floor', state: 'output-available', input: {},
      output: { ...output, coverage: undefined, chart: undefined, limitations: [limitation], table: { id: 'units',
        columns: Object.keys(cells).map(key => ({ key, label: key, unit: null })), rows: [{ entityId: 'a', cells }] } },
    }] }] }) });
    render(<AiPage />);
    await openHistory();
    const methodology = screen.getByText('查看口径');
    expect(methodology.closest('details')).not.toHaveAttribute('open');
    fireEvent.click(methodology);
    expect(screen.getByRole('region', { name: '统计口径' })).toHaveTextContent(limitation);
    expect(screen.getByRole('button', { name: '查看依据' })).toHaveAttribute('aria-expanded', 'false');
    const table = within(screen.getByRole('table', { name: '楼层与单元分布' }));
    for (const value of ['受控不披露', '来源冲突', '未核验', '—']) expect(table.getByRole('cell', { name: value })).toBeVisible();
  });

  it('在单个口径区按指标与范围区分同季度的样本分母', async () => {
    const { coverage } = output;
    mockApi({ existing: true, detail: () => Response.json({ conversation, evidence: [], messages: [{
      id: 'saved', role: 'assistant', parts: [{
        type: 'tool-check_period_coverage', toolCallId: 'rent', state: 'output-available',
        input: { metric: 'rent', submarkets: ['CBD'] }, output: { status: 'ok', evidence: [], coverage },
      }, {
        type: 'tool-check_period_coverage', toolCallId: 'vacancy', state: 'output-available',
        input: { inherit: true }, output: { status: 'ok', evidence: [], context: { metric: '空置率', scope: '金融街' },
          coverage: { ...coverage, formalBuildings: 4, catalogBuildings: 15 } },
      }],
    }] }) });
    render(<AiPage />);
    await openHistory();
    const disclosure = screen.getByText('查看口径');
    expect(disclosure.closest('details')).not.toHaveAttribute('open');
    fireEvent.click(disclosure);
    const methodology = within(screen.getByRole('region', { name: '统计口径' }));
    const rent = methodology.getByRole('heading', { name: /净有效租金 · CBD/ }).parentElement;
    const vacancy = methodology.getByRole('heading', { name: /空置率 · 金融街/ }).parentElement;
    expect(rent).toHaveTextContent('2026Q3 正式样本 2 / 12 栋');
    expect(vacancy).toHaveTextContent('2026Q3 正式样本 4 / 15 栋');
  });

  it('聊天权限被拒绝时清除会话内容并保留用户原问题', async () => {
    mockApi({ chat: () => apiError('FORBIDDEN', 403) });
    render(<AiPage />);
    await sendQuestion();
    expect(await screen.findByRole('alert')).toHaveTextContent('当前账号已无法查看此会话');
    expect(screen.getByRole('button', { name: '新建会话' })).toBeEnabled();
    expect(screen.getByRole('textbox', { name: '输入问题' })).toHaveValue('');
    fireEvent.click(screen.getByText('无法打开的会话草稿（1）'));
    expect(screen.getByRole('textbox', { name: '原会话草稿' })).toHaveValue('核查 CBD 第三季度数据');
    expect(screen.queryByRole('article', { name: '你的提问' })).not.toBeInTheDocument();
  });

  it.each([0, 2])('空召回时根据 %i 份待索引原件显示原因', async count => {
    mockApi({ existing: true, detail: () => Response.json({ conversation, evidence: [], messages: [{
      id: 'search', role: 'assistant', parts: [{ type: 'tool-search_knowledge_base', toolCallId: 'search', state: 'output-available',
        input: {}, output: { status: 'no_data', evidence: [], citations: [], unindexedAuthorizedCount: count } }],
    }] }) });
    render(<AiPage />);
    await openHistory();
    expect(screen.getByText(count ? /部分资料正在整理中/ : /暂无匹配记录/)).toBeVisible();
    expect(screen.queryByText(count ? /暂无匹配记录/ : /部分资料正在整理中/)).toBeNull();
  });

  it.each([['DOCUMENT_UNAVAILABLE', 404], ['NOT_FOUND', 404], ['FORBIDDEN', 403], ['UNAUTHENTICATED', 401]] as const)(
    '查看原件遇到 %s 时按权限范围清除内容', async (code, statusCode) => {
    const title = '合成楼书技术说明'.repeat(6);
    const excerpt = '测试受控段落，含净高说明。';
    const documentId = 'e11ebac3-8a78-41e0-a0fb-15c13398306a';
    const sourceSha256 = 'a'.repeat(64);
    const chunkId = '0b31331c-3e9c-4692-a17a-59c8995369a3';
    const citations = [{ title, documentId, sourceSha256, sourceVersion: 'b'.repeat(64), buildingName: '合成大厦', submarket: '金融街',
      passages: [
        { chunkId, pageNumber: 5, sectionLabel: '技术条件', lineStart: 10, lineEnd: 12, locator: '第 5 页 · 字符 1001', excerpt },
        { chunkId: '0b31331c-3e9c-4692-a17a-59c8995369a4', pageNumber: 5, locator: '第 5 页 · 字符 2001', excerpt: '同页的另一个片段。' },
      ] }];
    const messages = ['search_knowledge_base', 'read_knowledge_passage'].map(name => ({ id: name, role: 'assistant', parts: [
      { type: 'text', text: '本轮引用资料。' },
      { type: 'tool-' + name, toolCallId: name, state: 'output-available', input: {}, output: { status: 'ok', evidence: [],
        citations, modelAllowed: false } },
    ] }));
    let complete: (response: Response) => void = () => {};
    let requests = 0;
    mockApi({ existing: true, detail: () => Response.json({ conversation, evidence: [], messages: [...messages,
        { id: 'table-answer', role: 'assistant', parts: [{ type: 'tool-query_market_trend', toolCallId: 'market',
          state: 'output-available', input: {}, output: { ...output, chart: undefined } }] }] }),
      document: init => {
        expect(init?.method).toBe('POST');
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture-token');
        expect(JSON.parse(String(init?.body))).toEqual({ documentId, chunkId, expectedSourceSha256: sourceSha256 });
        if (++requests === 1) return new Promise<Response>(resolve => { complete = resolve; });
        return apiError(code, statusCode);
      } });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('合成楼书.pdf');
      expect(this.href).toBe('blob:fixture');
    });
    render(<AiPage />);
    await openHistory();
    expect(screen.getAllByRole('heading', { name: title })).toHaveLength(2);
    expect(screen.getAllByText('第 5 页 · 字符 1001 · 技术条件 · 第 10–12 行')).toHaveLength(2);
    expect(screen.getAllByText('第 5 页 · 字符 2001')).toHaveLength(2);
    expect(screen.queryByText(/SHA-256|源版本/)).not.toBeInTheDocument();
    expect(screen.getAllByText(excerpt)).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: '查看原件' })[0]);
    await waitFor(() => expect(requests).toBe(1));
    expect(screen.getByRole('button', { name: '正在读取原件…' })).toBeDisabled();
    complete(new Response('synthetic-pdf', { headers: { 'content-disposition': `attachment; filename="source.pdf"; filename*=UTF-8''` + encodeURIComponent('合成楼书.pdf') } }));
    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    fireEvent.click(screen.getAllByRole('button', { name: '查看原件' })[1]);
    await waitFor(() => expect(screen.queryByText(excerpt)).not.toBeInTheDocument());
    expect(screen.queryByRole('heading', { name: title })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '查看原件' })).not.toBeInTheDocument();
    if (code === 'FORBIDDEN' || code === 'UNAUTHENTICATED') {
      expect(screen.getByRole('heading', { name: code === 'FORBIDDEN' ? '暂未开通 AI 助手权限' : '请登录后使用 Colliers AI' })).toBeVisible();
      expect(screen.queryByRole('textbox', { name: '输入问题' })).not.toBeInTheDocument();
      expect(screen.queryByRole('table', { name: '市场趋势' })).not.toBeInTheDocument();
    } else {
      expect(screen.getByRole('table', { name: '市场趋势' })).toBeVisible();
      expect(screen.getAllByText('权限已变更或原件已下线')).toHaveLength(2);
      expect(screen.getByRole('textbox', { name: '输入问题' })).toBeVisible();
    }
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('在手机会话抽屉恢复历史，处理 Excel 拒绝并下载获权文件，然后删除会话', async () => {
    let calls = 0;
    mockApi({ existing: true, detail: () => Response.json({ conversation, evidence: [], messages: [{
      id: 'saved', role: 'assistant', parts: [{ type: 'tool-query_market_trend', toolCallId: 'saved-trend', state: 'output-available',
        input: {}, output: { ...output, chart: undefined } }],
    }] }), export: () => {
      if (++calls === 1) return apiError('INVALID_EVIDENCE', 400);
      if (calls === 2) return apiError('FORBIDDEN', 403);
      return new Response('fixture workbook', { headers: { 'Content-Disposition': 'attachment; filename="colliers-ai-result.xlsx"' } });
    } });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('colliers-ai-result.xlsx');
      expect(this.href).toBe('blob:fixture');
    });
    render(<AiPage />);
    const toggle = await screen.findByRole('button', { name: '会话历史' });
    fireEvent.click(toggle);
    const drawer = screen.getByRole('dialog', { name: '会话历史' });
    fireEvent.click(await within(drawer).findByRole('button', { name: emptyHistoryLabel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('table', { name: '市场趋势' })).toBeInTheDocument();
    expect(toggle).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: '导出 Excel' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('来源已无法确认');
    fireEvent.click(screen.getByRole('button', { name: '导出 Excel' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('当前账号没有导出权限，或来源权限已变化');
    fireEvent.click(screen.getByRole('button', { name: '导出 Excel' }));
    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    const exportRequest = fetchMock.mock.calls.find(([path]) => path === `${api}/export`);
    expect(JSON.parse(String(exportRequest?.[1]?.body))).toEqual({ conversationId: conversation.id, evidence: reference });
    expect(mocks.createUrl).toHaveBeenCalledWith(expect.any(Blob));

    fireEvent.click(toggle);
    const deleteButton = within(screen.getByRole('dialog')).getByRole('button', { name: `删除 ${emptyHistoryLabel} 的会话` });
    expect(deleteButton).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: '确认删除' })).not.toBeInTheDocument();
    fireEvent.click(deleteButton);
    expect(deleteButton).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(deleteButton).toHaveAttribute('aria-expanded', 'false');
    expect(deleteButton).toHaveFocus();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);
    fireEvent.click(deleteButton);
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('heading', { name: '今天想研究什么？' })).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([path, init]) => path === `${api}/conversations/${conversation.id}` && init?.method === 'DELETE')).toBe(true);
  });

  it('桌面可收起会话栏，会话撤权后移出列表并提示', async () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    mockApi({ existing: true, detail: () => apiError('FORBIDDEN', 403) });
    render(<AiPage />);
    const history = await screen.findByRole('complementary');
    fireEvent.click(within(history).getByRole('button', { name: '关闭会话历史' }));
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }));
    fireEvent.click(await screen.findByRole('button', { name: emptyHistoryLabel }));
    expect(await screen.findByRole('alert')).toHaveTextContent('当前账号已无法查看此会话');
    expect(screen.queryByRole('button', { name: emptyHistoryLabel })).not.toBeInTheDocument();
  });
});
