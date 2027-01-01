import { draftStore } from '@/src/lib/drafts/localStore';
import * as draftTransfers from '@/src/lib/drafts/attachments';
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { rememberDraft } from '@/src/lib/drafts/resume';
import { draftDestination } from '@/src/lib/drafts/destination';
import { aiDraftForm, selectionSlot, questionFields } from '@/src/features/colliers-ai/client/drafts';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readPitchHandoff } from '@/src/components/pitch-shared/PitchHandoffLink';
import { parseIntelligenceMapHandoff } from '@/src/app/map/model/intelligenceMapHandoff';
import { MAX_COMPARE_SELECTION } from '@/src/lib/compareReadContract';
import { createUIMessageStreamResponse, type UIMessageChunk } from 'ai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StrictMode } from 'react';
import type { ResultChart } from '@/src/lib/intelligence/query/charts';
import { createConversationChat } from '@/src/features/colliers-ai/client/api';
import { createQuestionHandoff } from '@/src/features/colliers-ai/client/drafts';
import { STARTER_PROMPTS, STARTER_PROMPT_LABELS, type ConversationSummary, type ToolOutputPayload } from '@/src/features/colliers-ai/client/types';
import AiPage from './page';

const mocks = vi.hoisted(() => ({
  impersonating: false, session: vi.fn(), appSession: vi.fn(), setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(),
  createUrl: vi.fn(), revokeUrl: vi.fn(),
}));
vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: mocks.appSession }));
vi.mock('@/src/contexts/ImpersonationContext', () => ({ useImpersonation: () => ({ isImpersonating: mocks.impersonating }) }));
vi.mock('@/src/services/Auth', () => ({ getSessionFast: mocks.session }));
vi.mock('echarts/core', () => ({
  use: vi.fn(), init: () => ({ setOption: mocks.setOption, resize: mocks.resize, dispose: mocks.dispose }),
}));
vi.mock('echarts/charts', () => ({ LineChart: {}, BarChart: {}, ScatterChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, LegendComponent: {}, TooltipComponent: {}, MarkLineComponent: {} }));
vi.mock('echarts/renderers', () => ({ CanvasRenderer: {} }));

const api = '/api/v2/ai';
const conversation = { id: 'd1f4d1e0-a662-4fc5-9555-0f08354dffaf', createdAt: '2026-12-02T02:04:05.000Z' };
const emptyHistoryLabel = '10:04 新对话';
const reference = { evidenceId: `ev1-${'a'.repeat(64)}`, digest: 'b'.repeat(64) };
const status = { enabled: true, rollout: 'global', model: { role: 'chat.agent', available: true, provider: 'deepseek' }, briefImageAvailable: true };
const fetchMock = vi.fn<typeof fetch>();
const login = (user = 'fixture-user', sessionId = 'fixture-login') => ({ status: 'authenticated', session: {
  user: { id: user }, session: { user: { id: user }, access_token: 'fixture-token' }, role: 'admin', sessionId,
} });
const chatBody = (init?: RequestInit) => JSON.parse(String(init?.body)) as {
  conversationId: string; message: { id: string; role: 'user'; parts: { type: 'text'; text: string }[] };
};
const chatCalls = () => fetchMock.mock.calls.filter(([path]) => path === `${api}/chat`);
const detailCalls = () => fetchMock.mock.calls.filter(([path]) => path === `${api}/conversations/${conversation.id}`);
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });


function apiError(code: string, statusCode: number, retryNewAttempt?: boolean) {
  return Response.json({ error: { code, message: '测试错误', retryNewAttempt, ...(retryNewAttempt ? { retryMessageId: '5'.repeat(64) } : {}) } }, { status: statusCode });
}

function mockApi(options: {
  status?: () => Response | Promise<Response>; chat?: (init?: RequestInit) => Response | Promise<Response>; detail?: (init?: RequestInit) => Response | Promise<Response>; export?: (init?: RequestInit) => Response | Promise<Response>;
  feedback?: (init?: RequestInit) => Response;
  briefImage?: (init?: RequestInit) => Response | Promise<Response>;
  rename?: (init?: RequestInit) => Response | Promise<Response>;
  document?: (init?: RequestInit) => Response | Promise<Response>; existing?: boolean; conversations?: ConversationSummary[]; list?: () => Response | Promise<Response>;
} = {}) {
  fetchMock.mockImplementation(async (input, init) => {
    const path = String(input);
    if (path === `${api}/status`) return options.status?.() ?? Response.json(status);
    if (path === `${api}/conversations` && init?.method === 'POST') return Response.json({ conversation }, { status: 201 });
    if (path === `${api}/conversations`) return options.list?.() ?? Response.json({ conversations: options.conversations ?? (options.existing ? [conversation] : []) });
    if (path === `${api}/conversations/${conversation.id}` && init?.method === 'DELETE') return new Response(null, { status: 204 });
    if (path === `${api}/conversations/${conversation.id}` && init?.method === 'PATCH' && options.rename) return options.rename(init);
    if (path === `${api}/conversations/${conversation.id}`) return options.detail?.(init) ?? Response.json({ conversation, messages: [], evidence: [] });
    if (path === `${api}/chat` && options.chat) return options.chat(init);
    if (path === `${api}/feedback` && options.feedback) return options.feedback(init);
    if (path === `${api}/knowledge/document` && options.document) return options.document(init);
    if (path === `${api}/export` && options.export) return options.export(init);
    if (path === `${api}/brief-image` && options.briefImage) return options.briefImage(init);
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

it('回答反馈等待保存回执并使用助手消息 ID', async () => {
  let complete!: () => void;
  const submit = vi.fn<(init?: RequestInit) => Response>(() => Response.json({ status: 'saved' }));
  mockApi({ feedback: submit, chat: init => stream(writer => {
    writer.enqueue({ type: 'start', messageId: 'assistant-answer' });
    sendText(writer, '金融街第三季度数据已整理。');
    complete = () => finishTurn(writer, chatBody(init).message.id);
  }) });
  render(<AiPage />);
  await sendQuestion();
  await screen.findByText('金融街第三季度数据已整理。');
  expect(screen.queryByRole('button', { name: '有用' })).not.toBeInTheDocument();
  await act(async () => complete());
  fireEvent.click(await screen.findByRole('button', { name: '有用' }));
  await waitFor(() => expect(submit).toHaveBeenCalledOnce());
  const [init] = submit.mock.calls[0];
  expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture-token');
  expect(JSON.parse(String(init?.body))).toEqual({ conversationId: conversation.id, messageId: 'assistant-answer', rating: 'helpful' });
});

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

it('仅在本轮获权产物达到门槛并收到保存回执后提供 ZIP，并发送正确的版本与回答 ID', async () => {
  let complete!: () => void;
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  const internal = Promise.withResolvers<Response>();
  const zip = () => new Response(new Uint8Array([0x50, 0x4b]), { headers: { 'content-type': 'application/zip' } });
  const download = vi.fn<(init?: RequestInit) => Response | Promise<Response>>()
    .mockReturnValueOnce(internal.promise).mockImplementation(zip);
  mockApi({ export: download, chat: init => stream(writer => {
    writer.enqueue({ type: 'start', messageId: 'bundle-assistant' });
    writer.enqueue({ type: 'tool-input-available', toolName: 'query_market_trend', toolCallId: 'trend', input: {} });
    writer.enqueue({ type: 'tool-output-available', toolCallId: 'trend', output: { ...output, clientExportable: true } });
    sendText(writer, '市场趋势已整理。');
    complete = () => finishTurn(writer, chatBody(init).message.id);
  }) });
  render(<AiPage />);
  await sendQuestion();
  expect(await screen.findByText('市场趋势已整理。')).toBeVisible();
  expect(screen.queryByRole('button', { name: '打包本轮成果' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '客户版打包' })).not.toBeInTheDocument();
  await act(async () => complete());
  fireEvent.click(await screen.findByText('口径与数据来源'));
  fireEvent.click(await screen.findByRole('button', { name: '打包本轮成果' }));
  expect(screen.getByRole('button', { name: '正在打包…' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '客户版打包' })).toBeDisabled();
  await waitFor(() => expect(download).toHaveBeenCalledOnce());
  await act(async () => internal.resolve(zip()));
  fireEvent.click(screen.getByRole('button', { name: '客户版打包' }));
  await waitFor(() => expect(mocks.createUrl).toHaveBeenCalledTimes(2));
  expect(click).toHaveBeenCalledTimes(2);
  expect(download.mock.calls.map(([init]) => JSON.parse(String(init?.body)))).toEqual(['internal', 'client'].map(variant => ({
    conversationId: conversation.id, messageId: 'bundle-assistant', format: 'zip', variant,
  })));
});

it.each([true, false])('只有达到各版本的产物门槛才显示打包，内部版可用 %s', async allowed => {
  mockApi({ existing: true, detail: () => Response.json({ conversation, evidence: [], confirmedMessageIds: ['bundle-question'], messages: [
    { id: 'bundle-question', role: 'user', parts: [{ type: 'text', text: '查询两类数据' }] },
    { id: 'threshold', role: 'assistant', parts: [
      { type: 'text', text: '两类表格已整理。' },
      { type: 'tool-query_market_metrics', toolCallId: 'market', state: 'output-available', input: {}, output: { ...output, chart: undefined } },
      { type: 'tool-search_vacant_units', toolCallId: 'vacants', state: 'output-available', input: {},
        output: { ...output, chart: undefined, clientExportable: false, exportableRows: allowed ? output.exportableRows : undefined } },
    ] },
  ] }) });
  render(<AiPage />);
  await openHistory();
  await screen.findByText('两类表格已整理。');
  fireEvent.click(screen.getByText('口径与数据来源'));
  expect(!!screen.queryByRole('button', { name: '打包本轮成果' })).toBe(allowed);
  expect(screen.queryByRole('button', { name: '客户版打包' })).not.toBeInTheDocument();
});

it.each(['horizontal', 'vertical'] as const)('renders a %s comparison bar chart', async orientation => {
  const first = { ...point, label: '金融街', y: 12, yText: '12' };
  const bar: ResultChart = { ...chart, kind: 'bar', orientation, title: '子市场空置率对比', yLabel: '空置率', yUnit: 'ratio',
    request: { kind: 'bar', field: 'value' }, points: [first, { ...first, label: 'CBD', y: null, yText: '—', state: 'unknown' }],
    unknownCount: 1, renderedCount: 1 };
  mockApi({ chat: init => stream(writer => {
    writer.enqueue({ type: 'tool-input-available', toolName: 'query_market_metrics', toolCallId: 'metrics', input: {} });
    writer.enqueue({ type: 'tool-output-available', toolCallId: 'metrics', output: { ...output, chart: bar } });
    finishTurn(writer, chatBody(init).message.id);
  }) });
  render(<AiPage />);
  await sendQuestion();
  const figure = await screen.findByRole('img', { name: '子市场空置率对比柱状图' });
  expect(screen.getByText('1 个样本点缺失，图中留空。')).toBeVisible();
  if (orientation === 'horizontal') expect(figure).toHaveStyle({ height: '240px' });
  const horizontal = orientation === 'horizontal';
  await waitFor(() => expect(mocks.setOption).toHaveBeenCalledWith(expect.objectContaining({
    [horizontal ? 'yAxis' : 'xAxis']: expect.objectContaining({ type: 'category', data: ['金融街', 'CBD'], inverse: horizontal }),
    [horizontal ? 'xAxis' : 'yAxis']: expect.objectContaining({ axisLabel: expect.objectContaining({ formatter: '{value}%' }) }),
    series: [expect.objectContaining({ type: 'bar', data: [12, null] })],
  })));
  expect(mocks.setOption.mock.lastCall?.[0].tooltip.formatter([{ dataIndex: 0 }])).toBe('金融街\n空置率  12%');
});

it.each([21, 6])('links %s buildings and sends a follow-up independently of the current draft', async count => {
  const ids = Array.from({ length: count }, (_, index) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, '0')}`);
  const buildingOutput = { ...output, chart: undefined, buildings: ids.map(buildingId => ({ buildingId, name: null })) };
  let finishFirst: () => void = () => {};
  let finishSecond: () => void = () => {};
  mockApi({ chat: init => stream(writer => {
    const id = chatBody(init).message.id;
    if (chatCalls().length > 1) {
      finishSecond = () => {
        if (count === 21) {
          sendText(writer, '已补充选址比较。');
          finishTurn(writer, id);
        } else {
          writer.enqueue({ type: 'error', errorText: JSON.stringify({ code: 'SERVICE_UNAVAILABLE' }) });
          writer.close();
        }
      };
      return;
    }
    writer.enqueue({ type: 'tool-input-available', toolName: 'rank_buildings', toolCallId: 'rank', input: {} });
    writer.enqueue({ type: 'tool-output-available', toolCallId: 'rank', output: buildingOutput });
    sendText(writer, '**楼宇筛选已完成。**');
    finishFirst = () => finishTurn(writer, id);
  }) });
  const clipboard = { writeText: vi.fn().mockResolvedValue(undefined) };
  vi.spyOn(window, 'navigator', 'get').mockReturnValue(Object.assign(Object.create(navigator), { clipboard }));
  render(<AiPage />);
  await sendQuestion('按租金排一下楼宇');
  expect(await screen.findByText('楼宇筛选已完成。')).toBeVisible();
  expect(screen.queryByRole('button', { name: '复制' })).not.toBeInTheDocument();
  expect(screen.queryByRole('group', { name: '下一步追问' })).not.toBeInTheDocument();
  await act(async () => finishFirst());

  fireEvent.click(screen.getByRole('button', { name: /支撑数据\s*1/ }));
  const map = new URL(screen.getByRole('link', { name: count > 20 ? '在地图查看前 20 栋' : '在地图查看' }).getAttribute('href')!, window.location.origin);
  expect(map.pathname).toBe('/map');
  expect(parseIntelligenceMapHandoff(map.searchParams)?.candidateIds).toEqual(ids.slice(0, 20));
  const compare = new URL(screen.getByRole('link', { name: count > MAX_COMPARE_SELECTION ? '对比前 6 栋' : '楼宇对比' }).getAttribute('href')!, window.location.origin);
  expect(compare.pathname).toBe('/compare');
  expect(compare.searchParams.get('buildingId')).toBe(ids[0]);
  expect(compare.searchParams.get('competitors')?.split(',')).toEqual(ids.slice(1, MAX_COMPARE_SELECTION));
  expect(compare.searchParams.get('back')).toBe(`/ai?conversation=${conversation.id}`);
  fireEvent.click(screen.getByRole('button', { name: '复制' }));
  expect(await screen.findByRole('button', { name: '已复制' })).toBeVisible();
  expect(clipboard.writeText).toHaveBeenCalledWith('楼宇筛选已完成。');

  const composer = screen.getByRole('textbox', { name: '输入问题' });
  fireEvent.change(composer, { target: { value: '未发送的草稿' } });
  const storedDraft = persistedDrafts();
  const suggestion = '对比前 3 栋楼的租金和楼书参数';
  fireEvent.click(screen.getByText('口径与数据来源'));
  const button = within(screen.getByRole('group', { name: '下一步追问' })).getByRole('button', { name: suggestion });
  act(() => { fireEvent.click(button); fireEvent.click(button); });
  await waitFor(() => expect(chatCalls()).toHaveLength(2));
  expect(chatBody(chatCalls()[1][1]).message.parts).toEqual([{ type: 'text', text: suggestion }]);
  expect(composer).toHaveValue('未发送的草稿');
  expect(persistedDrafts()).toBe(storedDraft);
  expect(screen.queryByRole('group', { name: '下一步追问' })).not.toBeInTheDocument();
  await act(async () => finishSecond());
  if (count === 21) {
    expect(await screen.findByText('已补充选址比较。')).toBeVisible();
    fireEvent.click(screen.getAllByText('口径与数据来源').at(-1)!);
    expect(screen.getAllByRole('group', { name: '下一步追问' })).toHaveLength(1);
  } else {
    expect(await screen.findByRole('alert')).toHaveTextContent('这次没能完成');
    expect(screen.getByRole('button', { name: '发送' })).toBeEnabled();
  }
  expect(composer).toHaveValue('未发送的草稿');
  expect(persistedDrafts()).toBe(storedDraft);
  expect(screen.queryByRole('button', { name: suggestion })).not.toBeInTheDocument();
});

it('falls back to selection copy and hides follow-ups after a tool error', async () => {
  mockApi({ chat: init => stream(writer => {
    writer.enqueue({ type: 'tool-input-available', toolName: 'query_market_metrics', toolCallId: 'failed', input: {} });
    writer.enqueue({ type: 'tool-output-error', toolCallId: 'failed', errorText: '查询失败' });
    sendText(writer, '这次没有拿到行情结果。');
    finishTurn(writer, chatBody(init).message.id);
  }) });
  vi.spyOn(window, 'navigator', 'get').mockReturnValue(Object.assign(Object.create(navigator), { clipboard: undefined }));
  const copy = vi.fn(() => {
    expect(document.body.querySelector('textarea[readonly]')).toHaveValue('这次没有拿到行情结果。');
    return true;
  });
  const previous = Object.getOwnPropertyDescriptor(document, 'execCommand');
  Object.defineProperty(document, 'execCommand', { value: copy, configurable: true });
  try {
    render(<AiPage />);
    await sendQuestion();
    fireEvent.click(await screen.findByRole('button', { name: '复制' }));
    expect(copy).toHaveBeenCalledWith('copy');
    expect(screen.getByRole('button', { name: '已复制' })).toBeVisible();
    expect(screen.queryByRole('group', { name: '下一步追问' })).not.toBeInTheDocument();
  } finally {
    if (previous) Object.defineProperty(document, 'execCommand', previous);
    else Reflect.deleteProperty(document, 'execCommand');
  }
});

async function sendQuestion(text = '核查 CBD 第三季度数据') {
  fireEvent.change(await screen.findByRole('textbox', { name: '输入问题' }), { target: { value: text } });
  const send = screen.getByRole('button', { name: '发送' });
  await waitFor(() => expect(send).toBeEnabled());
  fireEvent.click(send);
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  mocks.impersonating = false;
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

it.each([true, false])('keeps the same history search focused across filtering on wide=%s', async wide => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: wide, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  const user = userEvent.setup();
  const title = 'CBD 空置率';
  mockApi({ conversations: [{ ...conversation, title }, { id: 'other', createdAt: '2026-12-01T05:30:00.000Z', title: '金融街租金' }] });
  render(<AiPage />);
  if (!wide) await user.click(await screen.findByRole('button', { name: '会话历史' }));
  const history = wide ? await screen.findByRole('complementary') : screen.getByRole('dialog', { name: '会话历史' });
  const panel = within(history);
  const search = panel.getByRole('searchbox', { name: '搜索历史会话' });
  await panel.findByRole('button', { name: title });
  const requests = fetchMock.mock.calls.length;
  await user.click(search);
  await user.keyboard('c');
  expect(search).toHaveFocus();
  expect(panel.getByRole('searchbox')).toBe(search);
  expect(panel.queryByRole('button', { name: '金融街租金' })).not.toBeInTheDocument();
  await user.keyboard('bdx');
  expect(search).toHaveValue('cbdx');
  expect(search).toHaveFocus();
  expect(panel.getByRole('searchbox')).toBe(search);
  expect(panel.getByText('未找到匹配会话')).toBeVisible();
  await user.keyboard('{Backspace}');
  expect(panel.getByRole('button', { name: title })).toBeVisible();
  await user.clear(search);
  await user.keyboard('13:30');
  expect(search).toHaveFocus();
  expect(panel.getByRole('button', { name: '金融街租金' })).toBeVisible();
  expect(panel.queryByRole('button', { name: title })).not.toBeInTheDocument();
  expect(fetchMock.mock.calls).toHaveLength(requests);
});

it('renames the current conversation in place and cancels by Escape, blur or the cancel button', async () => {
  const user = userEvent.setup();
  const patch = vi.fn((init?: RequestInit) => Response.json({ conversation: { ...conversation, ...JSON.parse(String(init?.body)) } }));
  mockApi({ existing: true, rename: patch });
  render(<AiPage />);
  await openHistory();
  await user.click(screen.getByRole('button', { name: '会话历史' }));
  const panel = within(screen.getByRole('dialog', { name: '会话历史' }));
  const begin = () => user.click(panel.getByRole('button', { name: `重命名 ${emptyHistoryLabel} 的会话` }));
  await begin();
  const editor = panel.getByRole<HTMLInputElement>('textbox', { name: '会话标题' });
  expect(editor).toHaveFocus();
  expect([editor.selectionStart, editor.selectionEnd]).toEqual([0, emptyHistoryLabel.length]);
  await user.keyboard('CBD');
  expect(panel.getByRole('textbox', { name: '会话标题' })).toBe(editor);
  expect(editor).toHaveFocus();
  expect(editor.selectionStart).toBe(3);
  await user.keyboard('{Escape}');
  expect(panel.queryByRole('textbox', { name: '会话标题' })).not.toBeInTheDocument();
  expect(panel.getByRole('button', { name: `重命名 ${emptyHistoryLabel} 的会话` })).toHaveFocus();
  await begin();
  await user.click(panel.getByRole('searchbox'));
  expect(panel.queryByRole('textbox', { name: '会话标题' })).not.toBeInTheDocument();
  await begin();
  await user.click(panel.getByRole('button', { name: '取消重命名' }));
  expect(panel.queryByRole('textbox', { name: '会话标题' })).not.toBeInTheDocument();
  expect(patch).not.toHaveBeenCalled();
  await begin();
  await user.keyboard('CBD  Market{Enter}');
  expect(await panel.findByRole('button', { name: 'CBD Market' })).toBeVisible();
  expect(screen.getByRole('heading', { level: 1, name: 'CBD Market' })).toBeInTheDocument();
  expect(patch).toHaveBeenCalledOnce();
  expect(patch.mock.calls[0][0]).toMatchObject({ method: 'PATCH', body: JSON.stringify({ title: 'CBD Market' }) });
});

it('keeps the rename editor open during a save and preserves its input on failure', async () => {
  const user = userEvent.setup();
  const failed = Promise.withResolvers<Response>();
  const succeeded = Promise.withResolvers<Response>();
  const patch = vi.fn().mockReturnValueOnce(failed.promise).mockReturnValueOnce(succeeded.promise);
  mockApi({ existing: true, rename: patch });
  render(<AiPage />);
  await user.click(await screen.findByRole('button', { name: '会话历史' }));
  const drawer = screen.getByRole('dialog', { name: '会话历史' });
  const panel = within(drawer);
  await user.click(await panel.findByRole('button', { name: `重命名 ${emptyHistoryLabel} 的会话` }));
  const title = panel.getByRole('textbox', { name: '会话标题' });
  await user.keyboard('新的标题{Enter}');
  await waitFor(() => expect(patch).toHaveBeenCalledOnce());
  expect(panel.getByRole('button', { name: '取消重命名' })).toBeDisabled();
  expect(panel.getByRole('button', { name: '关闭会话历史' })).toBeDisabled();
  await user.keyboard('{Escape}');
  await user.click(panel.getByRole('searchbox'));
  fireEvent(drawer, new Event('cancel', { cancelable: true }));
  expect(panel.getByRole('textbox', { name: '会话标题' })).toBe(title);
  await act(async () => failed.resolve(apiError('SERVICE_UNAVAILABLE', 503)));
  expect(panel.getByRole('alert')).toHaveTextContent('这次没能完成');
  expect(title).toHaveValue('新的标题');
  expect(title).not.toHaveAttribute('readonly');
  await user.click(panel.getByRole('button', { name: '保存标题' }));
  await act(async () => succeeded.resolve(Response.json({ conversation: { ...conversation, title: '新的标题' } })));
  expect(await panel.findByRole('button', { name: '新的标题' })).toBeVisible();
});

it('restores the linked conversation and its draft when returning from comparison', async () => {
  const reference = { ...conversation, title: '从对比页返回的会话' };
  const messages = [{ id: 'original', role: 'assistant', parts: [{ type: 'text', text: '先前的研究结果' }] }];
  mockApi({ conversations: [reference], detail: () => Response.json({ conversation: reference, messages, evidence: [] }) });
  window.history.replaceState(null, '', '/ai');
  const original = render(<AiPage />);
  fireEvent.click(await screen.findByRole('button', { name: '会话历史' }));
  fireEvent.click(await screen.findByRole('button', { name: reference.title }));
  await screen.findByText('先前的研究结果');
  fireEvent.change(screen.getByRole('textbox', { name: '输入问题' }), { target: { value: '继续研究的草稿' } });
  fireEvent.click(screen.getByRole('button', { name: '会话历史' }));
  fireEvent.click(screen.getByRole('button', { name: '新建对话' }));
  original.unmount();

  const href = `/ai?conversation=${conversation.id}`;
  window.history.replaceState(null, '', href);
  try {
    render(<AiPage />);
    expect(await screen.findByRole('heading', { name: reference.title })).toBeVisible();
    expect(screen.getByText('先前的研究结果')).toBeVisible();
    expect(screen.getByRole('textbox', { name: '输入问题' })).toHaveValue('继续研究的草稿');
    expect(chatCalls()).toHaveLength(0);
  } finally {
    window.history.replaceState(null, '', '/ai');
  }
});

describe('首页问题交接', () => {
  const question = '比较 CBD 与金融街的净有效租金';
  const identity = { actorId: 'fixture-user', effectiveId: 'fixture-user' };

  function openHandoff(owner = identity) {
    const href = createQuestionHandoff(question, owner)!;
    window.history.replaceState(null, '', href + '&view=research#composer');
    return 'colliers-ai-v2:handoff:' + JSON.stringify([
      owner.actorId, owner.effectiveId, new URLSearchParams(window.location.search).get('handoff'),
    ]);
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
    if (reason === 'expired') await waitFor(() => expect(sessionStorage.getItem(key)).toBeNull());
    else expect(sessionStorage.getItem(key)).not.toBeNull();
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

  it('空状态保留两行输入并移除数据分级，四个示例只填入问题并聚焦', async () => {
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
    expect(within(form).queryByRole('combobox')).not.toBeInTheDocument();
    const cards = within(examples).getAllByRole('button');
    expect(cards).toHaveLength(4);
    for (const [index, label] of STARTER_PROMPT_LABELS.entries()) {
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
    fireEvent.click(screen.getByRole('button', { name: /租金趋势/ }));
    fireEvent.change(first.input, { target: { value: '独立趋势问题' } });
    fireEvent.click(screen.getByRole('button', { name: /楼宇概况/ }));
    expect(first.input).toHaveValue('地图草稿');
    fireEvent.click(screen.getByRole('button', { name: /租金趋势/ }));
    expect(first.input).toHaveValue('独立趋势问题');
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
    await screen.findByRole('heading', { name: 'AI 助手暂未开放' });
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
    expect(screen.getByRole('link', { name: '返回主页' })).toHaveAttribute('href', '/');
    expect(screen.queryByRole('link', { name: '旧版智能查询' })).not.toBeInTheDocument();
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
    const example = await screen.findByRole('button', { name: new RegExp(STARTER_PROMPT_LABELS[2]) });
    fireEvent.click(example);
    expect(screen.getByRole('textbox', { name: '输入问题' })).toHaveValue(STARTER_PROMPTS[2]);
    await sendQuestion();
    expect(await screen.findByText('正在核对市场走势与新增供应…')).toBeInTheDocument();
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
    fireEvent.click(screen.getByRole('button', { name: /支撑数据\s*1/ }));
    const table = within(screen.getByRole('region', { name: '市场趋势数据表' }));
    expect(table.getByRole('columnheader', { name: '净有效租金（元/㎡/月）' })).toBeInTheDocument();
    expect(table.getAllByRole('cell', { name: '—' }).length).toBeGreaterThan(0);
    const methodology = screen.getByRole('button', { name: '口径与数据来源' });
    expect(methodology).toHaveAttribute('aria-expanded', 'false');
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
    expect(JSON.parse(String(mutations[1][1]?.body))).toEqual({ conversationId: conversation.id, dataClassification: 'internal',
      message: { id: expect.any(String), role: 'user', parts: [{ type: 'text', text: '核查 CBD 第三季度数据' }] } });
    expect(JSON.parse(String(mutations[2][1]?.body)).message.parts).toEqual([{ type: 'text', text: '比较金融街呢？' }]);
    expect(String(mutations[2][1]?.body)).not.toContain(reference.digest);
  });

  it('取消已经开始的流，保留未保存内容可复制并恢复草稿，清除后移除', async () => {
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
    const unconfirmed = screen.getByRole('region', { name: '未保存的回答内容' });
    expect(within(unconfirmed).getByText('尚未完成')).toBeVisible();
    expect(within(unconfirmed).getByRole('button', { name: '复制' })).toBeVisible();
    expect(within(unconfirmed).queryByRole('button', { name: '有帮助' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '输入问题' })).toHaveValue('比较两个季度');
    fireEvent.click(within(unconfirmed).getByRole('button', { name: '移除暂存内容' }));
    expect(screen.queryByText('尚未完成')).not.toBeInTheDocument();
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

  it.each(['saved', 'pending', 'missing', 'stopped', 'network', 'timeout', 'forbidden'] as const)('只收到 start 后静默 30 秒，处理 %s', async outcome => {
    let question!: ReturnType<typeof chatBody>['message'];
    let requestSignal: AbortSignal | null | undefined;
    const cancel = vi.fn();
    const detail = vi.fn<() => Response | Promise<Response>>(() => outcome === 'missing'
      ? Response.json({ conversation, messages: [], evidence: [] })
      : Response.json({ conversation: { ...conversation, title: '已保存会话标题' },
        confirmedMessageIds: [question.id], evidence: [], messages: [question,
          { id: 'recovered', role: 'assistant', parts: [{ type: 'text', text: '已保存的完整答复。' }] }],
      }));
    if (outcome === 'pending' || outcome === 'stopped') detail.mockImplementationOnce(() => apiError('CONFLICT', 409));
    if (outcome === 'network') detail.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    if (outcome === 'timeout') detail.mockImplementationOnce(() => new Promise<Response>(() => {}));
    if (outcome === 'forbidden') detail.mockImplementationOnce(() => apiError('FORBIDDEN', 403));
    mockApi({ detail, chat: init => {
      question = chatBody(init).message;
      requestSignal = init?.signal;
      return new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('data: {"type":"start","messageId":"partial"}\n\n'));
        },
        cancel,
      }), { headers: { 'Content-Type': 'text/event-stream' } });
    } });
    vi.useFakeTimers();
    render(<AiPage />);
    await advance(0);
    fireEvent.change(screen.getByRole('textbox', { name: '输入问题' }), { target: { value: '核查 CBD 第三季度数据' } });
    const send = screen.getByRole('button', { name: '发送' });
    expect(send).toBeEnabled();
    fireEvent.click(send);
    await advance(54_999);
    expect(screen.getByText('正在整理查询结果…')).toBeVisible();
    expect(detail).not.toHaveBeenCalled();
    expect(requestSignal?.aborted).toBe(false);
    await advance(1);
    expect(detail).toHaveBeenCalledOnce();
    expect(requestSignal?.aborted).toBe(true);
    expect(cancel).toHaveBeenCalledOnce();
    if (outcome === 'timeout') {
      await advance(20_000);
      expect(detailCalls()[0][1]?.signal?.aborted).toBe(true);
    }
    if (outcome !== 'saved' && outcome !== 'forbidden') {
      await advance(1199);
      expect(detail).toHaveBeenCalledOnce();
      if (outcome === 'stopped') fireEvent.click(screen.getByRole('button', { name: '停止' }));
      await advance(1);
      expect(detail).toHaveBeenCalledTimes(outcome === 'stopped' ? 1 : 2);
    }
    expect(screen.queryByText('正在整理查询结果…')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '停止' })).not.toBeInTheDocument();
    if (outcome === 'forbidden') {
      expect(screen.getByRole('alert')).toHaveTextContent('当前账号已无法查看此会话');
    } else if (outcome === 'missing' || outcome === 'stopped') {
      expect(screen.getByText(outcome === 'missing' ? '查询超时，请稍后重试。' : '已停止生成。')).toBeVisible();
      expect(screen.getByRole('textbox', { name: '输入问题' })).toHaveValue('核查 CBD 第三季度数据');
      expect(screen.getByRole('button', { name: '重试' })).toBeEnabled();
    } else {
      expect(screen.getByText('已保存的完整答复。')).toBeVisible();
      expect(screen.getByRole('heading', { name: '已保存会话标题' })).toBeVisible();
      expect(screen.getByRole('textbox', { name: '输入问题' })).toHaveValue('');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    }
    expect(chatCalls()).toHaveLength(1);
    await advance(230_000);
    if (outcome === 'forbidden') expect(detail).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([60_000, 285_000])('原始 SSE 心跳可跨过 55 秒静默窗口，仍受总上限约束（%s ms）', async duration => {
    let writer!: ReadableStreamDefaultController<Uint8Array>;
    let questionId!: string;
    let requestSignal: AbortSignal | null | undefined;
    const cancel = vi.fn();
    const encoder = new TextEncoder();
    const write = (chunk: UIMessageChunk) => writer.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
    mockApi({ chat: init => {
      questionId = chatBody(init).message.id;
      requestSignal = init?.signal;
      return new Response(new ReadableStream<Uint8Array>({
        start(controller) { writer = controller; write({ type: 'start', messageId: 'heartbeat' }); },
        cancel,
      }), { headers: { 'Content-Type': 'text/event-stream' } });
    } });
    vi.useFakeTimers();
    render(<AiPage />);
    await advance(0);
    fireEvent.change(screen.getByRole('textbox', { name: '输入问题' }), { target: { value: '核查 CBD 第三季度数据' } });
    const send = screen.getByRole('button', { name: '发送' });
    expect(send).toBeEnabled();
    fireEvent.click(send);
    const remainder = duration % 10_000 || 10_000;
    for (let elapsed = 10_000; elapsed <= duration - remainder; elapsed += 10_000) {
      await advance(10_000);
      writer.enqueue(encoder.encode(': keep-alive\n\n'));
      await advance(0);
    }
    await advance(remainder - 1);
    expect(screen.getByRole('button', { name: '停止' })).toBeEnabled();
    expect(detailCalls()).toHaveLength(0);
    if (duration === 60_000) {
      await act(async () => {
        write({ type: 'text-start', id: 'text' });
        write({ type: 'text-delta', id: 'text', delta: '慢工具已完成。' });
        write({ type: 'text-end', id: 'text' });
        write({ type: 'finish', finishReason: 'stop' });
        write({ type: 'data-turn-persisted', transient: true, data: { conversationId: conversation.id, messageId: questionId } });
        writer.close();
      });
      expect(screen.getByText('慢工具已完成。')).toBeVisible();
      await advance(285_000);
      expect(requestSignal?.aborted).toBe(false);
      expect(detailCalls()).toHaveLength(0);
    } else {
      await advance(1);
      expect(cancel).toHaveBeenCalledOnce();
      await advance(1200);
      expect(screen.getByRole('alert')).toHaveTextContent('查询超时');
      expect(detailCalls()).toHaveLength(2);
    }
    expect(screen.queryByRole('button', { name: '停止' })).not.toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('75 秒首包超时包含建连等待，能中止请求并补拉', async () => {
    mockApi({ chat: () => new Promise<Response>(() => {}) });
    vi.useFakeTimers();
    render(<AiPage />);
    await advance(0);
    fireEvent.change(screen.getByRole('textbox', { name: '输入问题' }), { target: { value: '核查季度数据' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await advance(74_999);
    expect(chatCalls()[0][1]?.signal?.aborted).toBe(false);
    expect(detailCalls()).toHaveLength(0);
    await advance(1);
    expect(chatCalls()[0][1]?.signal?.aborted).toBe(true);
    expect(detailCalls()).toHaveLength(1);
    await advance(1200);
    expect(screen.getByRole('alert')).toHaveTextContent('查询超时');
    expect(screen.getByRole('button', { name: '重试' })).toBeEnabled();
    expect(detailCalls()).toHaveLength(2);
  });

  it('响应头 40 秒才到时，字节静默从收到响应头开始计时', async () => {
    const headers = Promise.withResolvers<Response>();
    const cancel = vi.fn();
    mockApi({ chat: () => headers.promise });
    vi.useFakeTimers();
    render(<AiPage />);
    await advance(0);
    fireEvent.change(screen.getByRole('textbox', { name: '输入问题' }), { target: { value: '核查季度数据' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await advance(40_000);
    const signal = chatCalls()[0][1]?.signal;
    expect(signal?.aborted).toBe(false);
    headers.resolve(new Response(new ReadableStream<Uint8Array>({ cancel }), {
      headers: { 'Content-Type': 'text/event-stream' },
    }));
    await advance(0);
    await advance(54_999);
    expect(signal?.aborted).toBe(false);
    expect(detailCalls()).toHaveLength(0);
    await advance(1);
    expect(signal?.aborted).toBe(true);
    expect(cancel).toHaveBeenCalledOnce();
    expect(detailCalls()).toHaveLength(1);
    await advance(1200);
    expect(screen.getByRole('alert')).toHaveTextContent('查询超时');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('包装响应体前已停止时，以原取消原因关闭读取并清理计时器', async () => {
    vi.useFakeTimers();
    const target = createConversationChat(conversation.id);
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    const getReader = body.getReader.bind(body);
    vi.spyOn(body, 'getReader').mockImplementation(() => {
      const reader = getReader();
      void target.chat.stop();
      return reader;
    });
    mockApi({ chat: () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }) });
    await expect(target.send({ id: 'stop-before-start', role: 'user', parts: [{ type: 'text', text: '查询资料' }] }))
      .resolves.toBeUndefined();
    const signal = chatCalls()[0][1]?.signal;
    expect(signal?.aborted).toBe(true);
    expect(cancel).toHaveBeenCalledExactlyOnceWith(signal?.reason);
    expect(body.locked).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('收到拒绝响应头后仍能读出稍迟到达的权限错误', async () => {
    const headers = Promise.withResolvers<Response>();
    mockApi({ chat: () => headers.promise });
    vi.useFakeTimers();
    render(<AiPage />);
    await advance(0);
    fireEvent.change(screen.getByRole('textbox', { name: '输入问题' }), { target: { value: '核查季度数据' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await advance(40_000);
    let writer!: ReadableStreamDefaultController<Uint8Array>;
    headers.resolve(new Response(new ReadableStream<Uint8Array>({ start: controller => { writer = controller; } }), { status: 403 }));
    await advance(10_000);
    expect(chatCalls()[0][1]?.signal?.aborted).toBe(false);
    writer.enqueue(new TextEncoder().encode(JSON.stringify({ error: { code: 'FORBIDDEN' } })));
    writer.close();
    await advance(0);
    expect(screen.getByRole('alert')).toHaveTextContent('当前账号已无法查看此会话');
    expect(detailCalls()).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([true, false])('快捷追问断流后自动收尾，保留正在编辑的草稿（已保存 %s）', async saved => {
    let first!: ReturnType<typeof chatBody>['message'];
    let followUp!: ReturnType<typeof chatBody>['message'];
    const answer = { id: 'first-answer', role: 'assistant', parts: [{ type: 'text', text: '第一轮答复。' }] };
    const restored = { id: 'follow-up-answer', role: 'assistant', parts: [{ type: 'text', text: '已恢复的追问答复。' }] };
    mockApi({ chat: init => stream(writer => {
      if (chatCalls().length === 1) {
        first = chatBody(init).message;
        writer.enqueue({ type: 'start', messageId: answer.id });
        sendText(writer, answer.parts[0].text);
        finishTurn(writer, first.id);
      } else {
        followUp = chatBody(init).message;
        writer.close();
      }
    }), detail: () => Response.json({
      conversation, evidence: [], confirmedMessageIds: saved ? [first.id, followUp.id] : [first.id],
      messages: saved ? [first, answer, followUp, restored] : [first, answer],
    }) });
    vi.useFakeTimers();
    render(<AiPage />);
    await advance(0);
    const input = screen.getByRole('textbox', { name: '输入问题' });
    fireEvent.change(input, { target: { value: '核查季度数据' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await advance(0);
    fireEvent.change(input, { target: { value: '还在编辑的问题' } });
    fireEvent.click(screen.getByRole('button', { name: '口径与数据来源' }));
    fireEvent.click(screen.getByRole('button', { name: '把刚才的结论整理成客户简报' }));
    await advance(1200);
    if (saved) {
      expect(screen.getByText('已恢复的追问答复。')).toBeVisible();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    } else {
      expect(screen.getByRole('alert')).toHaveTextContent('连接已中断');
    }
    expect(input).toHaveValue('还在编辑的问题');
    expect(screen.getByRole('button', { name: '发送' })).toBeEnabled();
    expect(detailCalls()).toHaveLength(saved ? 1 : 2);
  });

  it.each(['status', 'conversations', 'export'] as const)('%s 超时后解除等待并允许重试', async endpoint => {
    const never = () => new Promise<Response>(() => {});
    mockApi({
      status: endpoint === 'status' ? never : undefined,
      list: endpoint === 'conversations' ? never : undefined,
      existing: endpoint === 'export',
      detail: () => Response.json({ conversation, evidence: [], messages: [{
        id: 'saved', role: 'assistant', parts: [{ type: 'tool-query_market_trend', toolCallId: 'saved-trend', state: 'output-available',
          input: {}, output: { ...output, chart: undefined } }],
      }] }),
      export: () => new Response(new ReadableStream()),
    });
    vi.useFakeTimers();
    render(<AiPage />);
    await advance(0);
    if (endpoint === 'export') {
      fireEvent.click(screen.getByRole('button', { name: '会话历史' }));
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: emptyHistoryLabel }));
      await advance(0);
      fireEvent.click(screen.getByText('口径与数据来源'));
      fireEvent.click(screen.getByRole('button', { name: '内部版 Excel' }));
      expect(screen.getByRole('button', { name: '正在准备 Excel…' })).toBeDisabled();
    }
    await advance(endpoint === 'export' ? 60_000 : 20_000);
    const request = fetchMock.mock.calls.find(([path]) => path === `${api}/${endpoint}`);
    expect(request?.[1]?.signal?.aborted).toBe(true);
    if (endpoint === 'status') {
      expect(screen.getByText('暂时无法检查访问权限')).toBeVisible();
      expect(screen.getByRole('button', { name: '重新检查' })).toBeEnabled();
    } else if (endpoint === 'conversations') {
      fireEvent.click(screen.getByRole('button', { name: '会话历史' }));
      expect(screen.getByRole('button', { name: '重新加载列表' })).toBeEnabled();
    } else {
      expect(screen.getByRole('alert')).toHaveTextContent('查询超时');
      expect(screen.getByRole('button', { name: '内部版 Excel' })).toBeEnabled();
    }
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
    expect(await screen.findByText('服务器已保存的回答。')).toBeInTheDocument();
    expect(screen.queryByText('本地不完整')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(detailCalls()).toHaveLength(1);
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
    await screen.findByText('还没确认问题是否发出，请重试。', {}, { timeout: 2500 });
    expect(detailCalls()).toHaveLength(2);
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
    expect(await screen.findByRole('alert', {}, { timeout: 2500 })).toHaveTextContent('连接已中断');
    const unconfirmed = screen.getByRole('region', { name: '未保存的回答内容' });
    expect(within(unconfirmed).getByText('生成了但未确认落盘')).toBeVisible();
    expect(within(unconfirmed).getByRole('button', { name: '复制' })).toBeVisible();
    view.unmount();
    render(<AiPage />);
    expect(screen.queryByText('生成了但未确认落盘')).not.toBeInTheDocument();
    const retry = await screen.findByRole('button', { name: '重试' });
    await waitFor(() => expect(retry).toBeEnabled());
    expect(screen.getByRole('textbox', { name: '输入问题' })).toHaveValue('保持幂等的问题');
    fireEvent.click(retry);
    expect(await screen.findByRole('alert', {}, { timeout: 2500 })).toHaveTextContent('还没确认问题是否发出');
    fireEvent.click(await screen.findByRole('button', { name: '重试' }));
    expect(await screen.findByRole('alert', {}, { timeout: 2500 })).toHaveTextContent('还没确认问题是否发出');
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
      expect(persistedDrafts()).toContain('离开前正在写');
    }
  });

  it('模拟期间不加载真实账号的草稿，退出模拟后恢复原草稿', async () => {
    mockApi();
    const view = render(<AiPage />);
    fireEvent.change(await screen.findByRole('textbox', { name: '输入问题' }), { target: { value: '管理员正在编辑的草稿' } });
    mocks.impersonating = true;
    view.rerender(<AiPage />);
    expect(screen.getByRole('heading', { name: /模拟只读预览|当前模拟用户暂未开通/ })).toBeVisible();
    expect(screen.queryByRole('textbox', { name: '输入问题' })).not.toBeInTheDocument();
    expect(persistedDrafts()).toContain('管理员正在编辑的草稿');
    mocks.impersonating = false;
    view.rerender(<AiPage />);
    expect(await screen.findByRole('textbox', { name: '输入问题' })).toHaveValue('管理员正在编辑的草稿');
  });

  it.each([['UNAUTHENTICATED', 401], ['FORBIDDEN', 403]])('访问失效 %s 时隐藏账号草稿', async (code, statusCode) => {
    mockApi();
    const view = render(<AiPage />);
    fireEvent.change(await screen.findByRole('textbox', { name: '输入问题' }), { target: { value: '失效前的正文' } });
    expect(persistedDrafts()).toContain('失效前的正文');
    view.unmount();
    mockApi({ status: () => apiError(code, statusCode) });
    render(<AiPage />);
    await screen.findByRole('heading', { name: code === 'FORBIDDEN' ? '暂未开通 AI 助手权限' : '请登录后使用 Colliers AI' });
    expect(screen.queryByRole('textbox', { name: '输入问题' })).not.toBeInTheDocument();
    expect(persistedDrafts()).toContain('失效前的正文');
  });

  it('登出后隐藏账号草稿', async () => {
    mockApi();
    const view = render(<AiPage />);
    fireEvent.change(await screen.findByRole('textbox', { name: '输入问题' }), { target: { value: '登出前的正文' } });
    expect(persistedDrafts()).not.toBe('');
    mocks.appSession.mockReturnValue({ status: 'unauthenticated', session: null });
    mocks.session.mockResolvedValueOnce(null);
    view.rerender(<AiPage />);
    await screen.findByRole('heading', { name: '请登录后使用 Colliers AI' });
    expect(screen.queryByRole('textbox', { name: '输入问题' })).not.toBeInTheDocument();
    expect(persistedDrafts()).toContain('登出前的正文');
  });

  it.each([['CONFLICT', 409], ['NOT_FOUND', 404], ['FORBIDDEN', 403]])('历史追问失败 %s 时与新会话草稿分槽', async (code, statusCode) => {
    mockApi({ existing: true, chat: () => apiError(code, statusCode) });
    render(<AiPage />);
    fireEvent.change(await screen.findByRole('textbox', { name: '输入问题' }), { target: { value: '另一份新会话草稿' } });
    await openHistory();
    await sendQuestion('原历史追问');
    await screen.findByRole('alert', {}, { timeout: 2500 });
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
    await screen.findByRole('button', { name: '重试' }, { timeout: 2500 });
    const example = screen.getByRole('button', { name: new RegExp(STARTER_PROMPT_LABELS[0]) });
    fireEvent.click(example);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(await screen.findByText('已回答新示例。')).toBeInTheDocument();
    const [first, second] = chatCalls().map(([, init]) => chatBody(init));
    expect(second.message.id).not.toBe(first.message.id);
    expect(second.message.parts[0].text).toBe(STARTER_PROMPTS[0]);
    expect(detailCalls()).toHaveLength(2);
  });

  it('断线后重选相同示例，保留原 ID 并回读已经保存的回答', async () => {
    let userMessage: { id: string };
    let saved = false;
    mockApi({ chat: init => {
      userMessage = chatBody(init).message;
      return stream(writer => writer.close());
    }, detail: () => !saved ? Response.json({ conversation, messages: [], evidence: [] }) : Response.json({ conversation, confirmedMessageIds: [userMessage.id], messages: [userMessage, {
      id: 'saved-example', role: 'assistant', parts: [{ type: 'text', text: '已经保存的示例答案。' }],
    }], evidence: [] }) });
    render(<AiPage />);
    await sendQuestion(STARTER_PROMPTS[0]);
    await screen.findByRole('button', { name: '重试' }, { timeout: 2500 });
    saved = true;
    fireEvent.click(screen.getByRole('button', { name: new RegExp(STARTER_PROMPT_LABELS[0]) }));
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

  it('快捷引用按 Esc 关闭后不因松键重新打开，保留文字与焦点', async () => {
    mockApi();
    const user = userEvent.setup();
    render(<AiPage />);
    const input = await screen.findByRole('textbox', { name: '输入问题' });
    await user.type(input, '对比 @金');
    expect(await screen.findByRole('option', { name: /金融街/ })).toBeVisible();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(input).toHaveFocus();
    expect(input).toHaveValue('对比 @金');
    await user.keyboard('融');
    expect(screen.getByRole('option', { name: /金融街/ })).toBeVisible();
    expect(chatCalls()).toHaveLength(0);
  });

  it('快捷引用按方向键后回车只插入候选，保留后文与光标，不发送', async () => {
    mockApi();
    const user = userEvent.setup();
    render(<AiPage />);
    const input = await screen.findByRole('textbox', { name: '输入问题' }) as HTMLTextAreaElement;
    input.focus();
    fireEvent.change(input, { target: { value: '对比 @和中关村', selectionStart: 4, selectionEnd: 4 } });
    await user.keyboard('{ArrowUp}{ArrowDown}');
    const first = screen.getByRole('option', { name: /CBD/ });
    expect(first).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowDown}');
    const second = screen.getByRole('option', { name: /金融街/ });
    expect(input).toHaveAttribute('aria-activedescendant', second.id);
    expect(second).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    expect(input).toHaveValue('对比 @和中关村');
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter', repeat: true });
    fireEvent.keyUp(input, { key: 'Enter' });
    await waitFor(() => expect(input.selectionStart).toBe('对比 金融街 '.length));
    expect(input).toHaveValue('对比 金融街 和中关村');
    expect(input).toHaveFocus();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(chatCalls()).toHaveLength(0);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('快捷引用未主动选中时保留原有的回车发送和换行', async () => {
    mockApi({ chat: init => stream(writer => {
      writer.enqueue({ type: 'start', messageId: 'mention-send' });
      sendText(writer, '收到完整问题。');
      finishTurn(writer, chatBody(init).message.id);
    }) });
    const user = userEvent.setup();
    render(<AiPage />);
    const input = await screen.findByRole('textbox', { name: '输入问题' });
    await user.type(input, '看看 @金');
    expect(screen.getByRole('option', { name: /金融街/ })).toHaveAttribute('aria-selected', 'false');
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    expect(input).toHaveValue('看看 @金\n');
    expect(chatCalls()).toHaveLength(0);
    await user.keyboard('@中');
    await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeEnabled());
    await user.keyboard('{Enter}');
    expect(await screen.findByText('收到完整问题。')).toBeInTheDocument();
    expect(chatCalls()).toHaveLength(1);
  });

  it('快捷引用插入符号或候选超出输入上限时原文不变', async () => {
    mockApi();
    render(<AiPage />);
    const input = await screen.findByRole('textbox', { name: '输入问题' });
    const full = '楼'.repeat(8000);
    fireEvent.change(input, { target: { value: full } });
    fireEvent.click(screen.getByRole('button', { name: '引用' }));
    expect(input).toHaveValue(full);
    expect(screen.getByText(/引用.*8000/)).toBeVisible();
    const near = '楼'.repeat(7997) + ' @金';
    fireEvent.change(input, { target: { value: near } });
    fireEvent.click(screen.getByRole('option', { name: /金融街/ }));
    expect(input).toHaveValue(near);
    expect(screen.getByText(/引用.*8000/)).toBeVisible();
    expect(chatCalls()).toHaveLength(0);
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
    vi.stubEnv('PITCH_STUDIO_V2_ENABLED', 'true');
    render(<AiPage />);
    await openHistory();
    expect(await screen.findByRole('table', { name: '地图所选楼宇' })).toBeVisible();
    const link = screen.queryByRole('link', { name: '一键带入 PPT Studio 做提案' });
    if (!allowed) {
      expect(link).toBeNull();
      return;
    }
    expect(link).toBeVisible();
    const href = screen.getByRole<HTMLAnchorElement>('link', { name: '一键带入 PPT Studio 做提案' }).href;
    expect(readPitchHandoff(new URL(href).hash)?.source).toEqual({
      kind: 'ai-evidence', conversationId: conversation.id, turnId: 'map-answer', ...reference,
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
    const methodology = screen.getByRole('button', { name: '口径与数据来源' });
    expect(methodology).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(methodology);
    expect(screen.getByRole('region', { name: '统计口径' })).toHaveTextContent(limitation);
    expect(screen.getByRole('button', { name: '查看依据' })).toHaveAttribute('aria-expanded', 'false');
    const table = within(screen.getByRole('table', { name: '楼层与单元分布' }));
    expect(table.getAllByRole('cell', { name: '—' })).toHaveLength(2);
    for (const value of ['来源冲突', '未核验']) expect(table.getByRole('cell', { name: value })).toBeVisible();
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
    const disclosure = screen.getByRole('button', { name: '口径与数据来源' });
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');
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
    fireEvent.click(screen.getByText('口径与数据来源'));
    fireEvent.click(screen.getByRole('button', { name: '内部版 Excel' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('来源已无法确认');
    fireEvent.click(screen.getByRole('button', { name: '内部版 Excel' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('当前账号没有导出权限，或来源权限已变化');
    fireEvent.click(screen.getByRole('button', { name: '内部版 Excel' }));
    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    const exportRequest = fetchMock.mock.calls.find(([path]) => path === `${api}/export`);
    expect(JSON.parse(String(exportRequest?.[1]?.body))).toEqual({ conversationId: conversation.id, evidence: reference, variant: 'internal' });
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

  it('渲染楼书条款对比矩阵、折叠原件卡片、支持导出/提案与网页研报入口，撤权后隐藏矩阵', async () => {
    vi.stubEnv('PITCH_STUDIO_ENABLED', 'true');
    vi.stubEnv('PITCH_STUDIO_V2_ENABLED', 'true');
    const b1 = '11111111-1111-4111-8111-111111111111';
    const b2 = '22222222-2222-4222-8222-222222222222';
    const docId = '33333333-3333-4333-8333-333333333333';
    const chunkId = '44444444-4444-4444-8444-444444444444';
    const sha = 'a'.repeat(64);
    mockApi({
      existing: true,
      detail: () => Response.json({
        conversation: { ...conversation, title: '两栋楼空调与净高比对' },
        confirmedMessageIds: ['u-matrix'],
        messages: [
          { id: 'u-matrix', role: 'user', parts: [{ type: 'text', text: '对比两栋楼空调加时费和净高' }] },
          {
            id: 'a-matrix', role: 'assistant', parts: [
              {
                type: 'dynamic-tool', toolName: 'compare_brochure_clauses', toolCallId: 'tc-matrix', state: 'output-available',
                input: { buildingIds: [b1, b2], topics: ['hvac', 'height'] },
                output: {
                  status: 'ok',
                  evidence: [reference],
                  exportableRows: [b1, b2],
                  buildings: [{ buildingId: b1, name: '国贸大厦A座' }, { buildingId: b2, name: '正大中心' }],
                  citations: [{
                    documentId: docId, title: '国贸大厦A座2025楼书', buildingId: b1, buildingName: '国贸大厦A座', sourceSha256: sha,
                    passages: [{ chunkId, locator: '第 4 页', pageNumber: 4, sectionLabel: '机电配置', excerpt: '空调加时费 500 元/小时', modelAllowed: true }],
                  }],
                  matrix: {
                    topics: [{ id: 'hvac', label: '空调与加时费' }, { id: 'height', label: '净高与层高' }],
                    buildings: [
                      {
                        buildingId: b1, buildingName: '国贸大厦A座',
                        clauses: [
                          { topic: 'hvac', status: 'conflict', summary: '400 元/小时 / 500 元/小时', sources: [{ documentId: docId, title: '国贸大厦A座2025楼书', chunkId, locator: '第 4 页', excerpt: '空调加时费 500 元/小时' }] },
                          { topic: 'height', status: 'disclosed', summary: '净高 2.85 米', sources: [{ documentId: docId, title: '国贸大厦A座2025楼书', chunkId, locator: '第 4 页', excerpt: '净高 2.85 米' }] },
                        ],
                      },
                      {
                        buildingId: b2, buildingName: '正大中心',
                        clauses: [
                          { topic: 'hvac', status: 'undisclosed', summary: null, sources: [] },
                          { topic: 'height', status: 'disclosed', summary: '净高 3.0 米', sources: [] },
                        ],
                      },
                    ],
                  },
                  modelAllowed: true,
                },
              },
              { type: 'text', text: '两栋楼在空调加时费上存在版本差异，建议签前复核。' },
            ],
          },
        ],
        evidence: [],
      }),
      document: () => apiError('DOCUMENT_UNAVAILABLE', 404),
    });
    render(<AiPage />);
    fireEvent.click(await screen.findByRole('button', { name: '会话历史' }));
    fireEvent.click(await within(screen.getByRole('dialog', { name: '会话历史' })).findByRole('button', { name: emptyHistoryLabel }));
    const matrixTable = await screen.findByRole('table', { name: '楼书条款对比' });
    expect(within(matrixTable).getByText('国贸大厦A座')).toBeVisible();
    expect(within(matrixTable).getByText('版本冲突 · 待核')).toBeVisible();
    expect(within(matrixTable).getByText('未披露')).toBeVisible();
    expect(screen.getByText('查看引用的原件（1 份）')).toBeVisible();
    expect(screen.getByRole('button', { name: '导出商业 Excel' })).toBeVisible();
    expect(screen.getByRole('link', { name: '一键带入 PPT Studio 做提案' })).toBeVisible();
    expect(screen.getByRole('link', { name: '网页研报' })).toHaveAttribute('href', `/research/ai/${conversation.id}`);

    fireEvent.click(screen.getByText('查看引用的原件（1 份）'));
    fireEvent.click(screen.getByRole('button', { name: '查看原件' }));
    await waitFor(() => expect(screen.queryByRole('table', { name: '楼书条款对比' })).not.toBeInTheDocument());
    expect(screen.getByRole('alert')).toHaveTextContent('权限已变更或原件已下线');
  });

  it('支持多工具视图标签切换、多指标图表切换与 PNG 导出、表格排序筛选勾选联动、客户版导出与富文本表格复制', async () => {
    const b1 = '11111111-1111-4111-8111-111111111111';
    const b2 = '22222222-2222-4222-8222-222222222222';
    const b3 = '33333333-3333-4333-8333-333333333333';
    const extraBuildings = Array.from({ length: 7 }, (_, i) => ({
      buildingId: `44444444-4444-4444-8444-00000000000${i + 1}`,
      name: `扩展楼宇${i + 1}`,
      rent: 200 + i * 10,
      vacancy: 0.08 + i * 0.01,
    }));
    const allBuildings = [
      { buildingId: b1, name: '国贸大厦A座', rent: 320, vacancy: 0.05 },
      { buildingId: b2, name: '正大中心', rent: 290, vacancy: 0.14 },
      { buildingId: b3, name: '中国尊', rent: 360, vacancy: 0.04 },
      ...extraBuildings,
    ];
    const exportPayloads: unknown[] = [];
    const scatterChart: ResultChart = {
      version: 'result-chart/1', resultId: '55555555-5555-4555-8555-555555555555', tableId: 'relationship',
      request: { kind: 'scatter', x: 'rent', y: 'vacancy', title: 'CBD 租金与空置率关系' },
      kind: 'scatter', title: 'CBD 租金与空置率关系', xLabel: '净有效租金', yLabel: '空置率', xUnit: 'CNY/m2/month', yUnit: 'ratio',
      points: [
        { label: '国贸大厦A座', x: 260, y: 4, xText: '260', yText: '4.0', xCell: null, yCell: { entityId: b1, key: 'vacancy', sourceIds: [] }, state: 'valid' },
        { label: '正大中心', x: 320, y: 8, xText: '320', yText: '8.0', xCell: null, yCell: { entityId: b2, key: 'vacancy', sourceIds: [] }, state: 'valid' },
        { label: '中国尊', x: 380, y: 14, xText: '380', yText: '14.0', xCell: null, yCell: { entityId: b3, key: 'vacancy', sourceIds: [] }, state: 'valid' },
      ],
      summary: [], limitations: [], renderedCount: 3, unknownCount: 0, connectNulls: false, zeroBaseline: true,
    };
    const num = (n: number) => ({ exact: { numerator: String(n), denominator: '1' }, numeric: n });
    const histogramChart: ResultChart = {
      version: 'result-chart/1', resultId: '66666666-6666-4666-8666-666666666666', tableId: 'distribution',
      request: { kind: 'histogram', title: 'CBD 净有效租金分布' },
      kind: 'histogram', title: 'CBD 净有效租金分布', xLabel: '净有效租金', yLabel: '楼宇数量', xUnit: 'CNY/m2/month', yUnit: 'count',
      points: [
        { label: '净有效租金 [200, 300)', x: '200–300', y: 5, xText: '200–300', yText: '5', xCell: null, yCell: { entityId: 'b0', key: 'count', sourceIds: [] }, state: 'valid' },
        { label: '净有效租金 [300, 400]', x: '300–400', y: 5, xText: '300–400', yText: '5', xCell: null, yCell: { entityId: 'b1', key: 'count', sourceIds: [] }, state: 'valid' },
      ],
      distribution: {
        label: '净有效租金', unit: 'CNY/m2/month', validCount: 10, excludedCount: 0, outlierCount: 0, assessment: 'iqr_1_5', sourceIds: [],
        stats: {
          min: num(200), p05: num(205), q1: num(230), median: num(280), q3: num(320), p95: num(355), max: num(360),
          mean: num(280), lowerFence: num(95), upperFence: num(455), lowerWhisker: num(200), upperWhisker: num(360),
        },
      },
      summary: [], limitations: [], renderedCount: 2, unknownCount: 0, connectNulls: false, zeroBaseline: true,
    };

    const writeClipboard = vi.fn<(items: FakeClipboardItem[]) => Promise<void>>(async () => undefined);
    class FakeClipboardItem {
      constructor(public readonly items: Record<string, Blob>) {}
    }
    vi.stubGlobal('ClipboardItem', FakeClipboardItem);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { write: writeClipboard, writeText: vi.fn(async () => undefined) },
    });

    mockApi({
      existing: true,
      detail: () => Response.json({
        conversation: { ...conversation, title: 'CBD 租金空置综合分析' },
        confirmedMessageIds: ['u-p1'],
        messages: [
          { id: 'u-p1', role: 'user', parts: [{ type: 'text', text: '分析 CBD 楼宇租金和空置分布' }] },
          {
            id: 'a-p1', role: 'assistant', parts: [
              {
                type: 'dynamic-tool', toolName: 'query_submarket_profile', toolCallId: 'tc-profile', state: 'output-available',
                input: { submarket: 'CBD' },
                output: {
                  status: 'ok', evidence: [reference], modelAllowed: true,
                  table: {
                    id: 'submarket_profile',
                    columns: [{ key: 'submarket', label: '片区', unit: null }],
                    rows: [{ entityId: 'cbd', cells: { submarket: { kind: 'text', value: 'CBD', sourceIds: [] } } }],
                  },
                },
              },
              {
                type: 'dynamic-tool', toolName: 'query_building_distribution', toolCallId: 'tc-dist', state: 'output-available',
                input: { submarkets: ['CBD'], metric: 'rent' },
                output: {
                  status: 'ok', evidence: [reference], chart: histogramChart, modelAllowed: true,
                  table: {
                    id: 'distribution',
                    columns: [{ key: 'stat', label: '分位项', unit: null }, { key: 'value', label: '数值', unit: 'CNY/m2/month' }],
                    rows: [{ entityId: 'median', cells: { stat: { kind: 'text', value: '中位数', sourceIds: [] }, value: { kind: 'number', value: { numeric: 280, exact: { numerator: '280', denominator: '1' } }, sourceIds: [] } } }],
                  },
                },
              },
              {
                type: 'dynamic-tool', toolName: 'compare_buildings', toolCallId: 'tc-cmp', state: 'output-available',
                input: { building_ids: allBuildings.map(b => b.buildingId) },
                output: {
                  status: 'ok', evidence: [reference], exportableRows: allBuildings.map(b => b.buildingId),
                  buildings: allBuildings.map(({ buildingId, name }) => ({ buildingId, name })),
                  chart: scatterChart, charts: [scatterChart, histogramChart], modelAllowed: true,
                  table: {
                    id: 'compare_buildings',
                    columns: [
                      { key: 'name', label: '楼宇名称', unit: null },
                      { key: 'rent', label: '净有效租金', unit: 'CNY/m2/month' },
                      { key: 'vacancy', label: '空置率', unit: 'ratio' },
                    ],
                    rows: allBuildings.map(b => ({
                      entityId: b.buildingId,
                      cells: {
                        name: { kind: 'text', value: b.name, sourceIds: [] },
                        rent: { kind: 'number', value: { numeric: b.rent, exact: { numerator: String(b.rent), denominator: '1' } }, sourceIds: [] },
                        vacancy: { kind: 'number', value: { numeric: b.vacancy, exact: { numerator: String(Math.round(b.vacancy * 100)), denominator: '100' } }, sourceIds: [] },
                      },
                    })),
                  },
                },
              },
              { type: 'text', text: '| 楼宇 | 租金 |\n| --- | --- |\n| 中国尊 | 360 |\n\n## 口径说明\n含内部核对口径。' },
            ],
          },
        ],
        evidence: [],
      }),
    });
    const baseFetch = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input) === `${api}/export`) {
        const parsed = JSON.parse(String(init?.body)) as { format?: string };
        exportPayloads.push(parsed);
        const filename = parsed.format === 'png'
          ? 'colliers-ai-compare_buildings-chart-20261208.png'
          : 'colliers-ai-compare_buildings-client-20261208.xlsx';
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { 'content-disposition': `attachment; filename="${filename}"` },
        });
      }
      return baseFetch(input, init);
    });

    render(<AiPage />);
    fireEvent.click(await screen.findByRole('button', { name: '会话历史' }));
    fireEvent.click(await within(screen.getByRole('dialog', { name: '会话历史' })).findByRole('button', { name: emptyHistoryLabel }));

    // 1. Supporting tables live in the collapsible data drawer; opening it defaults to compare_buildings
    fireEvent.click(await screen.findByRole('button', { name: /支撑数据\s*3/ }));
    const viewTabs = await screen.findByRole('tablist', { name: '本轮数据视图' });
    expect(within(viewTabs).getByRole('tab', { name: /多楼行情对比/ })).toHaveAttribute('aria-selected', 'true');

    // 2. Scatter chart renders with median markLine and divergent series; multi-chart tabs & authorized PNG export work
    await waitFor(() => expect(mocks.setOption).toHaveBeenCalledWith(expect.objectContaining({
      series: expect.arrayContaining([
        expect.objectContaining({ type: 'scatter', markLine: expect.objectContaining({ silent: true }) }),
        expect.objectContaining({ name: '量价背离样本', type: 'scatter' }),
      ]),
    })));
    const activePanel = screen.getByRole('tabpanel');
    const chartTabs = within(activePanel).getByRole('tablist', { name: '切换图表指标' });
    fireEvent.click(within(chartTabs).getByRole('tab', { name: '楼宇数量' }));
    expect(await within(activePanel).findByText(/P25 230 元\/㎡\/月 · 中位数 280 元\/㎡\/月 · P75 320 元\/㎡\/月/)).toBeVisible();
    fireEvent.click(within(activePanel).getByRole('button', { name: '下载图片' }));
    await waitFor(() => expect(exportPayloads).toContainEqual(expect.objectContaining({ format: 'png', chartIndex: 1 })));

    // 3. Table quick filter (preserving focus across updates), sorting, and checkbox selection -> BuildingLinks
    const filterInput = screen.getByRole('searchbox', { name: '筛选多楼行情对比' });
    filterInput.focus();
    fireEvent.change(filterInput, { target: { value: '国贸' } });
    expect(filterInput).toHaveFocus();
    expect(screen.getByText('国贸大厦A座')).toBeVisible();
    expect(screen.queryByText('正大中心')).not.toBeInTheDocument();
    fireEvent.change(filterInput, { target: { value: '' } });
    expect(filterInput).toHaveFocus();

    const rentSort = screen.getByRole('button', { name: /净有效租金/ });
    fireEvent.click(rentSort);
    const bodyRows = within(screen.getByRole('region', { name: '多楼行情对比数据表' })).getAllByRole('row').slice(1);
    expect(bodyRows[0]).toHaveTextContent('中国尊');

    fireEvent.click(screen.getByRole('checkbox', { name: '选择 国贸大厦A座' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 中国尊' }));
    expect(screen.getByRole('link', { name: '在地图查看所选 2 栋' })).toBeVisible();
    expect(screen.getByRole('link', { name: '对比所选 2 栋' })).toBeVisible();

    expect(screen.getByLabelText('导出版本')).toHaveValue('client');
    fireEvent.click(screen.getByRole('button', { name: '导出商业 Excel' }));
    await waitFor(() => expect(exportPayloads).toContainEqual(expect.objectContaining({ variant: 'client' })));
    fireEvent.change(screen.getByLabelText('导出版本'), { target: { value: 'internal' } });
    fireEvent.click(screen.getByRole('button', { name: '导出精美 PDF 简报' }));
    await waitFor(() => expect(exportPayloads).toContainEqual(expect.objectContaining({ variant: 'internal', format: 'pdf' })));

    // 5. Rich HTML table copy writes both text/html and text/plain
    fireEvent.click(screen.getByRole('button', { name: '复制' }));
    await waitFor(() => expect(writeClipboard).toHaveBeenCalledTimes(1));
    const [clipboardItem] = writeClipboard.mock.calls[0][0];
    expect(Object.keys(clipboardItem.items)).toEqual(expect.arrayContaining(['text/html', 'text/plain']));

    // 6. Switching view tab reveals the distribution table (without PNG download since it has no exportableRows) and preserves selection when returning
    fireEvent.click(within(viewTabs).getByRole('tab', { name: /楼宇分布与分位/ }));
    expect(await screen.findByRole('region', { name: '楼宇分布与分位数据表' })).toBeVisible();
    expect(screen.queryByRole('button', { name: '下载图片' })).not.toBeInTheDocument();
    fireEvent.click(within(viewTabs).getByRole('tab', { name: /多楼行情对比/ }));
    expect(screen.getByRole('link', { name: '在地图查看所选 2 栋' })).toBeVisible();
  });

  it('同名不同 ID 楼宇的趋势图各自保留独立序列与可区分图例', async () => {
    const dupChart: ResultChart = {
      version: 'result-chart/1', resultId: '77777777-7777-4777-8777-777777777777', tableId: 'compare_buildings',
      request: { kind: 'grouped_time_series', title: '2026-Q2–2026-Q3 多楼宇净有效租金季度走势' },
      kind: 'faceted_line', title: '2026-Q2–2026-Q3 多楼宇净有效租金季度走势', xLabel: '季度', yLabel: '净有效租金',
      xUnit: null, yUnit: 'CNY/m2/month',
      facets: [
        { key: 'b-1', label: '国贸中心', points: [
          { label: '2026-Q2', x: '2026-Q2', y: 310, xText: '2026-Q2', yText: '310', xCell: null, yCell: { entityId: 'b-1', key: '2026-Q2/rent', sourceIds: [] }, state: 'valid' },
          { label: '2026-Q3', x: '2026-Q3', y: 315, xText: '2026-Q3', yText: '315', xCell: null, yCell: { entityId: 'b-1', key: '2026-Q3/rent', sourceIds: [] }, state: 'valid' },
        ] },
        { key: 'b-2', label: '国贸中心', points: [
          { label: '2026-Q2', x: '2026-Q2', y: 240, xText: '2026-Q2', yText: '240', xCell: null, yCell: { entityId: 'b-2', key: '2026-Q2/rent', sourceIds: [] }, state: 'valid' },
          { label: '2026-Q3', x: '2026-Q3', y: 245, xText: '2026-Q3', yText: '245', xCell: null, yCell: { entityId: 'b-2', key: '2026-Q3/rent', sourceIds: [] }, state: 'valid' },
        ] },
      ],
      points: [
        { label: '2026-Q2', x: '2026-Q2', y: 310, xText: '2026-Q2', yText: '310', xCell: null, yCell: { entityId: 'b-1', key: '2026-Q2/rent', sourceIds: [] }, state: 'valid' },
        { label: '2026-Q3', x: '2026-Q3', y: 315, xText: '2026-Q3', yText: '315', xCell: null, yCell: { entityId: 'b-1', key: '2026-Q3/rent', sourceIds: [] }, state: 'valid' },
        { label: '2026-Q2', x: '2026-Q2', y: 240, xText: '2026-Q2', yText: '240', xCell: null, yCell: { entityId: 'b-2', key: '2026-Q2/rent', sourceIds: [] }, state: 'valid' },
        { label: '2026-Q3', x: '2026-Q3', y: 245, xText: '2026-Q3', yText: '245', xCell: null, yCell: { entityId: 'b-2', key: '2026-Q3/rent', sourceIds: [] }, state: 'valid' },
      ],
      summary: [], limitations: [], renderedCount: 4, unknownCount: 0, connectNulls: false, zeroBaseline: true,
    };
    mockApi({
      existing: true,
      detail: () => Response.json({
        conversation: { ...conversation, title: '同名楼宇走势对比' },
        confirmedMessageIds: ['u-dup'],
        messages: [
          { id: 'u-dup', role: 'user', parts: [{ type: 'text', text: '对比两栋同名楼宇' }] },
          {
            id: 'a-dup', role: 'assistant', parts: [
              {
                type: 'dynamic-tool', toolName: 'compare_buildings', toolCallId: 'tc-dup', state: 'output-available',
                input: { building_ids: ['b-1', 'b-2'] },
                output: { status: 'ok', evidence: [reference], chart: dupChart, modelAllowed: true },
              },
              { type: 'text', text: '两栋同名楼宇租金走势已区分。' },
            ],
          },
        ],
        evidence: [],
      }),
    });
    render(<AiPage />);
    fireEvent.click(await screen.findByRole('button', { name: '会话历史' }));
    fireEvent.click(await within(screen.getByRole('dialog', { name: '会话历史' })).findByRole('button', { name: emptyHistoryLabel }));
    await waitFor(() => expect(mocks.setOption).toHaveBeenCalledWith(expect.objectContaining({
      series: [
        expect.objectContaining({ name: '国贸中心（1）', data: [310, 315] }),
        expect.objectContaining({ name: '国贸中心（2）', data: [240, 245] }),
      ],
    })));
  });

  it('自动判断问题难度、并行步骤进度展示、@快捷引用与需求文件导入', async () => {
    let writer!: ReadableStreamDefaultController<UIMessageChunk>;
    let lastChatBody: Record<string, unknown> | undefined;
    mockApi({
      chat: init => {
        lastChatBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return stream(controller => {
          writer = controller;
          controller.enqueue({ type: 'start', messageId: 'p2-msg' });
          controller.enqueue({ type: 'tool-input-available', toolName: 'resolve_entities', toolCallId: 't-1', input: { name: '金融街', kind: 'submarket' } });
          controller.enqueue({ type: 'tool-output-available', toolCallId: 't-1', output: { status: 'ok', evidence: [reference], modelAllowed: true } });
          controller.enqueue({ type: 'tool-input-available', toolName: 'query_inventory', toolCallId: 't-err', input: {} });
          controller.enqueue({ type: 'tool-output-available', toolCallId: 't-err', output: { status: 'error', code: 'FORBIDDEN', message: '无权限', evidence: [] } });
          controller.enqueue({ type: 'tool-input-available', toolName: 'query_market_metrics', toolCallId: 't-2', input: {} });
          controller.enqueue({ type: 'tool-input-available', toolName: 'query_future_supply', toolCallId: 't-3', input: {} });
        });
      },
    });
    render(<AiPage />);

    const textarea = await screen.findByRole('textbox', { name: '输入问题' });
    // 1. @ quick mention inserts canonical submarket and ignores email addresses
    fireEvent.change(textarea, { target: { value: '对比 user@colliers.com', selectionStart: 20 } });
    expect(screen.queryByRole('listbox', { name: '快捷引用商圈或楼宇' })).not.toBeInTheDocument();

    fireEvent.change(textarea, { target: { value: '对比 @金', selectionStart: 5 } });
    const mentionList = await screen.findByRole('listbox', { name: '快捷引用商圈或楼宇' });
    fireEvent.click(within(mentionList).getByRole('option', { name: /金融街/ }));
    expect(textarea).toHaveValue('对比 金融街 ');

    // 2. Local brief file import extracts structured requirements and skips private notes
    const fileInput = screen.getByLabelText('导入需求文件') as HTMLInputElement;
    const briefContent = '目标区域：CBD\n需求面积：2000平米\n租期：3年\n月预算：50万元\n【内部备注】客户底价 200 元不外传';
    const briefFile = new File([briefContent], '客户选址需求.txt', { type: 'text/plain' });
    Object.defineProperty(briefFile, 'arrayBuffer', { value: async () => new TextEncoder().encode(briefContent).buffer });
    fireEvent.change(fileInput, { target: { files: [briefFile] } });
    await waitFor(() => expect((textarea as HTMLTextAreaElement).value).toContain('客户选址需求.txt'), { timeout: 8000 });
    expect((textarea as HTMLTextAreaElement).value).toContain('2,000 ㎡');
    expect((textarea as HTMLTextAreaElement).value).not.toContain('200 元不外传');

    expect(screen.queryByRole('group', { name: '思考深度' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(lastChatBody).toBeDefined());
    expect(lastChatBody).not.toHaveProperty('reasoningMode');

    // Multiple reads of the same capability share one progress message.
    expect(await screen.findByRole('progressbar', { name: '查数进度' })).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('正在核对市场走势与新增供应…');

    await act(async () => {
      writer.enqueue({ type: 'tool-output-available', toolCallId: 't-2', output: { status: 'ok', evidence: [reference], modelAllowed: true } });
      writer.enqueue({ type: 'tool-output-available', toolCallId: 't-3', output: { status: 'ok', evidence: [reference], modelAllowed: true } });
      sendText(writer, '已完成分析。');
      finishTurn(writer, (lastChatBody?.message as { id: string }).id);
    });
    expect(await screen.findByText('已完成分析。')).toBeVisible();
  });
});

it('shows restricted expiry aggregates without collapsing sibling tables and appends a tenant-free question', async () => {
  const question = '筛选本轮片区内的获权备选空置，请省略租户。';
  mockApi({ existing: true, detail: () => Response.json({
    conversation,
    messages: [{ id: 'expiry', role: 'assistant', parts: [
      ...['query_floor_info', 'query_inventory'].map(toolName => ({
        type: 'dynamic-tool', toolName, toolCallId: toolName, state: 'output-available', input: {},
        output: { status: 'ok', evidence: [], modelAllowed: false,
          table: { id: toolName, columns: [{ key: 'name', label: '楼宇', unit: null }],
            rows: [{ entityId: toolName, cells: { name: { kind: 'text', value: '合成楼宇', sourceIds: [] } } }] },
        },
      })), {
      type: 'tool-query_lease_expiry_leads', toolCallId: 'expiry-tool', state: 'output-available', input: {},
      output: { status: 'ok', evidence: [reference], modelAllowed: false,
        table: { id: 'expiry', columns: [{ key: 'tenant', label: '租户', unit: null }],
          rows: [{ entityId: 'entry', cells: { tenant: { kind: 'text', value: '合成租户名称', sourceIds: [] } } }] },
        leaseExpirySummary: { total: 3, truncated: true, disclosedAreaSqm: 1500, priorityCount: 1, peakMonth: { label: '2027-01', count: 1 },
          submarkets: [{ label: 'CBD', count: 1 }], industries: [],
          followUps: [{ label: '筛选备选空置', question }] },
      },
    }] }],
    evidence: [],
  }) });
  render(<AiPage />);
  fireEvent.click(await screen.findByRole('button', { name: '会话历史' }));
  fireEvent.click(await within(screen.getByRole('dialog', { name: '会话历史' })).findByRole('button', { name: emptyHistoryLabel }));
  const summary = within(await screen.findByRole('region', { name: '租约到期聚合' }));
  expect(summary.getByText('1,500 ㎡')).toBeVisible();
  expect(summary.getByRole('heading')).toHaveTextContent('前 3 条样本');
  expect(screen.queryByRole('tablist', { name: '本轮数据视图' })).not.toBeInTheDocument();
  expect(screen.getByRole('table', { name: '楼层与单元分布' })).toBeVisible();
  expect(screen.getByRole('table', { name: '可租房源与销控' })).toBeVisible();
  expect(summary.queryByText('合成租户名称')).not.toBeInTheDocument();
  expect(screen.getByRole('cell', { name: '合成租户名称' })).toBeVisible();
  expect(screen.queryByRole('button', { name: '内部版 Excel' })).not.toBeInTheDocument();
  fireEvent.click(summary.getByRole('button', { name: '筛选备选空置' }));
  const composer = screen.getByRole('textbox', { name: '输入问题' });
  expect(composer).toHaveValue(question);
  const draft = '请保留这段草稿。\n已有面积要求。';
  fireEvent.change(composer, { target: { value: draft } });
  fireEvent.click(summary.getByRole('button', { name: '筛选备选空置' }));
  expect(composer).toHaveValue(`${draft}\n\n${question}`);
  expect(screen.getByText('已保留原草稿，并在末尾追加追问。')).toBeVisible();
  expect(chatCalls()).toHaveLength(0);
});

it.each([true, false])('keeps vacant units visible and hands selected buildings to Pitch when authorized (%s)', async allowed => {
  vi.stubEnv('PITCH_STUDIO_ENABLED', 'true');
  vi.stubEnv('PITCH_STUDIO_V2_ENABLED', 'true');
  const first = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
  const second = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002';
  const textCell = (value: string) => ({ kind: 'text', value, sourceIds: [] });
  mockApi({ existing: true, detail: () => Response.json({
    conversation,
    messages: [{ id: 'vacant-units', role: 'assistant', parts: [
      {
        type: 'tool-search_vacant_units', toolCallId: 'vacant', state: 'output-available', input: {},
        output: { status: 'ok', evidence: [reference], modelAllowed: true, clientExportable: false,
          exportableRows: allowed ? ['unit-1', 'unit-2', 'unit-3'] : undefined, buildings: [{ buildingId: first }, { buildingId: second }],
          table: { id: 'search_vacant_units', columns: [
            { key: 'building', label: '楼宇', unit: null }, { key: 'unit', label: '单元', unit: null },
          ], rows: [
            { entityId: 'unit-1', buildingId: first, cells: { building: textCell('合成甲楼'), unit: textCell('A01') } },
            { entityId: 'unit-2', buildingId: first, cells: { building: textCell('合成甲楼'), unit: textCell('A02') } },
            { entityId: 'unit-3', buildingId: second, cells: { building: textCell('合成乙楼'), unit: textCell('B01') } },
          ] } },
      },
      ...['search_buildings', 'rank_buildings'].map(toolName => ({
        type: 'dynamic-tool', toolName, toolCallId: toolName, state: 'output-available', input: {},
        output: { status: 'ok', evidence: [], modelAllowed: true,
          table: { id: toolName, columns: [{ key: 'name', label: '楼宇', unit: null }],
            rows: [{ entityId: toolName, cells: { name: textCell('其他合成楼宇') } }] } },
      })),
    ] }],
    evidence: [],
  }) });
  render(<AiPage />);
  fireEvent.click(await screen.findByRole('button', { name: '会话历史' }));
  fireEvent.click(await within(screen.getByRole('dialog', { name: '会话历史' })).findByRole('button', { name: emptyHistoryLabel }));
  const table = await screen.findByRole('table', { name: '跨楼空置房源检索' });
  expect(screen.queryByRole('tablist', { name: '本轮数据视图' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /所选.*加入提案/ })).not.toBeInTheDocument();
  fireEvent.click(within(table).getByRole('checkbox', { name: '选择 合成甲楼（A01）' }));
  expect(within(table).getByRole('checkbox', { name: '选择 合成甲楼（A02）' })).toBeChecked();
  fireEvent.click(within(table).getByRole('checkbox', { name: '选择 合成乙楼（B01）' }));
  expect(screen.getByRole('link', { name: '在地图查看所选 2 栋' })).toHaveAttribute('href', expect.stringContaining(`candidate=${first}&candidate=${second}`));
  expect(screen.getByRole('link', { name: '对比所选 2 栋' })).toHaveAttribute('href', expect.stringContaining(`competitors=${second}`));
  expect(screen.queryByRole('button', { name: '客户版 Excel' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: '加入提案' })).not.toBeInTheDocument();
  const handoff = screen.queryByRole<HTMLAnchorElement>('link', { name: '所选 2 栋加入提案' });
  if (allowed) {
    expect(handoff).toBeVisible();
    const url = new URL(handoff!.href);
    expect(url.pathname).toBe('/intelligence/pitch');
    expect(readPitchHandoff(url.hash)?.source).toEqual({ kind: 'buildings', buildingIds: [first, second] });
  } else expect(handoff).toBeNull();
});

describe('截图导入需求', () => {
  const review = '待先核对：截图识别内容请先核对，尤其是面积、预算期间及报价单位。';
  const prompt = review + '\n金融街，需求面积 800 平方米。';
  const recognized = () => Response.json({ status: 'recognized', prompt, material: { markets: ['金融街'], areaSqm: 800, quotes: [] }, warnings: [review] });
  const image = () => new File(['fixture'], '租赁需求截图.png', { type: 'image/png' });
  const composer = () => screen.findByRole<HTMLTextAreaElement>('textbox', { name: '输入问题' });
  const confirmation = () => screen.getByRole('region', { name: '截图识别确认' });
  function previewUrl() {
    return confirmation().querySelector('img')?.getAttribute('src');
  }
  function revocations(url: string | null | undefined) {
    expect(url).toMatch(/^blob:fixture-/);
    return mocks.revokeUrl.mock.calls.filter(([value]) => value === url);
  }
  let nextPreview = 0;
  beforeEach(() => { mocks.createUrl.mockImplementation(() => `blob:fixture-${++nextPreview}`); });
  const confirm = () => within(confirmation()).getByRole('button', { name: '确认识别并填入草稿' });
  const selectImage = (file: File) => fireEvent.change(screen.getByLabelText('导入需求文件'), { target: { files: [file] } });
  const pasteImage = (target: HTMLTextAreaElement, file = image()) => fireEvent.paste(target, { clipboardData: { files: [file] } });

  it.each(['粘贴', '选图'] as const)('%s后等待确认，保留修改过的草稿并追加识别内容', async method => {
    let finish!: (response: Response) => void;
    const recognize = vi.fn<(init?: RequestInit) => Promise<Response>>(() => new Promise(resolve => { finish = resolve; }));
    mockApi({ briefImage: recognize });
    render(<AiPage />);
    const input = await composer();
    const prior = '先看两个备选楼宇。  ';
    const latest = prior + '\n尽量靠近地铁。';
    fireEvent.change(input, { target: { value: prior } });
    const file = image();
    if (method === '粘贴') expect(pasteImage(input, file)).toBe(false);
    else {
      expect(screen.getByLabelText('导入需求文件')).toHaveAttribute('accept', expect.stringContaining('.png,.jpg,.jpeg,.webp,.gif'));
      selectImage(file);
    }
    expect(confirmation()).toHaveTextContent(file.name);
    expect(confirmation()).toHaveTextContent('1 KB');
    expect(confirmation()).toHaveTextContent('原图仅用于本次识别，不会保存');
    const url = previewUrl();
    expect(recognize).not.toHaveBeenCalled();
    expect(input).toHaveValue(prior);
    await waitFor(() => expect(confirm()).toBeEnabled());
    fireEvent.click(confirm());
    await waitFor(() => expect(recognize).toHaveBeenCalledOnce());
    const [init] = recognize.mock.calls[0];
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture-token');
    const body = init?.body as FormData;
    expect(body.get('confirmedRedacted')).toBe('true');
    expect(body.get('requestId')).toMatch(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i);
    expect(body.get('file')).toMatchObject({ name: 'screenshot', size: file.size, type: file.type });
    fireEvent.change(input, { target: { value: latest } });
    await act(async () => finish(recognized()));
    expect(input).toHaveValue(latest + '\n\n' + prompt);
    expect(input).toHaveFocus();
    expect(screen.queryByRole('region', { name: '截图识别确认' })).not.toBeInTheDocument();
    expect(revocations(url)).toHaveLength(1);
    expect(screen.getByText('已从截图整理需求草稿，请核对面积、预算和报价口径后再发送')).toBeInTheDocument();
    expect(chatCalls()).toHaveLength(0);
  });

  it('纯文本粘贴照常，取消和卸载都释放本地预览', async () => {
    const recognize = vi.fn(recognized);
    mockApi({ briefImage: recognize });
    const { unmount } = render(<AiPage />);
    const input = await composer();
    expect(fireEvent.paste(input, { clipboardData: { files: [], getData: () => '普通文本' } })).toBe(true);
    expect(mocks.createUrl).not.toHaveBeenCalled();
    pasteImage(input);
    const url = previewUrl();
    fireEvent.click(within(confirmation()).getByRole('button', { name: '取消' }));
    expect(screen.queryByRole('region', { name: '截图识别确认' })).not.toBeInTheDocument();
    expect(revocations(url)).toHaveLength(1);
    expect(input).toHaveFocus();
    expect(recognize).not.toHaveBeenCalled();
    pasteImage(input);
    const nextUrl = previewUrl();
    unmount();
    expect(revocations(nextUrl)).toHaveLength(1);
  });

  it('切换会话中止识别且忽略迟到的结果', async () => {
    let finish!: (response: Response) => void;
    const recognize = vi.fn<(init?: RequestInit) => Promise<Response>>(() => new Promise(resolve => { finish = resolve; }));
    mockApi({ existing: true, briefImage: recognize });
    render(<AiPage />);
    const input = await composer();
    fireEvent.change(input, { target: { value: '原会话草稿' } });
    selectImage(image());
    const url = previewUrl();
    await waitFor(() => expect(confirm()).toBeEnabled());
    fireEvent.click(confirm());
    await waitFor(() => expect(recognize).toHaveBeenCalledOnce());
    const requestSignal = recognize.mock.calls[0][0]?.signal;
    await openHistory();
    expect(requestSignal?.aborted).toBe(true);
    expect(revocations(url)).toHaveLength(1);
    await act(async () => finish(recognized()));
    expect(await composer()).toHaveValue('');
    expect(persistedDrafts()).toContain('原会话草稿');
    expect(persistedDrafts()).not.toContain('截图识别内容');
  });

  it('发送现有问题中止识别，生成对话期间禁用确认', async () => {
    let finish!: (response: Response) => void;
    const recognize = vi.fn<(init?: RequestInit) => Promise<Response>>(() => new Promise(resolve => { finish = resolve; }));
    mockApi({ briefImage: recognize, chat: () => stream(writer => {
      writer.enqueue({ type: 'start', messageId: 'assistant-pending' });
    }) });
    render(<AiPage />);
    const input = await composer();
    fireEvent.change(input, { target: { value: '已经写好的问题' } });
    pasteImage(input);
    await waitFor(() => expect(confirm()).toBeEnabled());
    fireEvent.click(confirm());
    await waitFor(() => expect(recognize).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(chatCalls()).toHaveLength(1));
    expect(chatBody(chatCalls()[0][1]).message.parts[0].text).toBe('已经写好的问题');
    expect(recognize.mock.calls[0][0]?.signal?.aborted).toBe(true);
    await act(async () => finish(recognized()));
    const current = await composer();
    expect(current.value).not.toContain('截图识别内容');
    pasteImage(current);
    expect(confirm()).toBeDisabled();
    expect(confirmation()).toHaveTextContent('请等当前会话操作完成');
  });

  it('未配置识图模型时，输入区和截图预览不显示管理台提示，确认仍禁用', async () => {
    const recognize = vi.fn(recognized);
    mockApi({ status: () => Response.json({ ...status, briefImageAvailable: false }), briefImage: recognize });
    render(<AiPage />);
    const input = await composer();
    expect(screen.queryByText(/请联系管理员在 AI 管理台启用/)).not.toBeInTheDocument();
    pasteImage(input);
    expect(confirm()).toBeDisabled();
    expect(screen.queryByText(/请联系管理员在 AI 管理台启用/)).not.toBeInTheDocument();
    fireEvent.click(confirm());
    expect(recognize).not.toHaveBeenCalled();
  });

  it('确认时识图模型失效，仅反馈识别暂不可用', async () => {
    mockApi({ briefImage: () => apiError('VISION_NOT_CONFIGURED', 503) });
    render(<AiPage />);
    pasteImage(await composer());
    await waitFor(() => expect(confirm()).toBeEnabled());
    fireEvent.click(confirm());
    expect(await screen.findByText('截图识别暂不可用。')).toBeVisible();
    expect(screen.queryByText(/请联系管理员在 AI 管理台启用/)).not.toBeInTheDocument();
  });

  it.each(['断网', '超时'])('%s后确认复用同一 ID，显示防重回执，重新选图时生成新 ID', async error => {
    const duplicate = '这次截图识别已受理，重复确认不会再次计费。如需重新识别，请取消后重新选图。';
    const recognize = vi.fn<(init?: RequestInit) => Response>(recognized)
      .mockImplementationOnce(() => {
        if (error === '断网') throw new TypeError('Failed to fetch');
        return apiError('TIMEOUT', 504);
      })
      .mockImplementationOnce(() => Response.json({ error: { code: 'CONFLICT', message: duplicate } }, { status: 409 }));
    mockApi({ briefImage: recognize });
    render(<AiPage />);
    const input = await composer();
    const file = image();
    pasteImage(input, file);
    const url = previewUrl();
    await waitFor(() => expect(confirm()).toBeEnabled());
    fireEvent.click(confirm());
    await screen.findByText(/未收到截图识别结果/);
    expect(revocations(url)).toHaveLength(0);
    expect(confirm()).toBeEnabled();
    fireEvent.click(confirm());
    await screen.findByText(duplicate);
    const ids = () => recognize.mock.calls.map(([init]) => (init?.body as FormData).get('requestId'));
    expect(ids()).toEqual([expect.any(String), ids()[0]]);
    fireEvent.click(within(confirmation()).getByRole('button', { name: '取消' }));
    pasteImage(input, file);
    const newUrl = previewUrl();
    fireEvent.click(confirm());
    await waitFor(() => expect(input).toHaveValue(prompt));
    expect(ids()[2]).not.toBe(ids()[0]);
    expect(revocations(url)).toHaveLength(1);
    expect(revocations(newUrl)).toHaveLength(1);
  });

  it.each([
    ['unreadable', '截图看不清，请换图。'],
    ['no_brief', '截图中没有选址需求。'],
    ['recognized', '截图中未识别到可用的选址需求或租赁报价。'],
  ])('截图状态 %s 无可用内容时保留原草稿及待确认请求', async (status, message) => {
    const prior = '原问题待确认';
    const chat = vi.fn<(init?: RequestInit) => Response>(init => stream(writer => {
      writer.enqueue({ type: 'start', messageId: 'assistant-retry' });
      sendText(writer, '已续接原问题。');
      finishTurn(writer, chatBody(init).message.id);
    })).mockImplementationOnce(() => apiError('RATE_LIMITED', 429));
    mockApi({ chat, briefImage: () => Response.json({ status, message, prompt: status === 'recognized' ? ' ' : '意外附带的失败提示',
      material: { markets: [], quotes: [] }, warnings: [] }) });
    render(<AiPage />);
    await sendQuestion(prior);
    await waitFor(() => expect(screen.getByRole('button', { name: '重试' })).toBeEnabled());
    const pendingId = chatBody(chat.mock.calls[0][0]).message.id;
    const before = persistedDrafts();
    expect(before).toContain(pendingId);
    pasteImage(await composer());
    const url = previewUrl();
    fireEvent.click(confirm());
    await screen.findByText(message);
    expect(await composer()).toHaveValue(prior);
    expect(persistedDrafts()).toBe(before);
    expect(revocations(url)).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    await screen.findByText('已续接原问题。');
    expect(chatBody(chat.mock.calls[1][0]).message.id).toBe(pendingId);
  });

  it('超过 8000 字时完整保留原草稿', async () => {
    mockApi({ briefImage: recognized });
    render(<AiPage />);
    const input = await composer();
    const prior = '原'.repeat(7999);
    fireEvent.change(input, { target: { value: prior } });
    pasteImage(input);
    const url = previewUrl();
    await waitFor(() => expect(confirm()).toBeEnabled());
    fireEvent.click(confirm());
    await screen.findByText(/追加截图内容会超过 8000 字/);
    expect(input).toHaveValue(prior);
    expect(revocations(url)).toHaveLength(1);
  });
});

vi.mock('@/src/lib/system-config/client', async original => ({
  ...await original<typeof import('@/src/lib/system-config/client')>(),
  usePermissionContext: () => adminPermissions,
}));
import { adminPermissions } from '@/src/lib/permissions/testing';

it.each(['chat', 'map'] as const)('从中心恢复 %s 问题，只定位原选区或会话，不生成回答', async kind => {
  const ws = formHarness();
  const reference = { ...conversation, title: '最近分析' };
  const buildingSelection = kind === 'map' ? { ids: [crypto.randomUUID()], intent: 'profile' as const } : undefined;
  const slot = buildingSelection ? selectionSlot(buildingSelection) : conversation.id;
  const record = ws.seed(aiDraftForm(slot), questionFields({ text: '恢复原问题', buildingSelection }));
  try {
    mockApi({ conversations: [reference], detail: () => Response.json({ conversation: reference, messages: [], evidence: [] }) });
    expect(rememberDraft(record)).toBe(true);
    window.history.replaceState(null, '', draftDestination(record) + '#my-draft');
    const page = render(<AiPage />);
    const input = await screen.findByRole('textbox', { name: '输入问题' });
    await waitFor(() => expect(input).toHaveValue('恢复原问题'));
    expect(location.hash).toBe('');
    expect(location.href).not.toContain('恢复原问题');
    if (buildingSelection) expect(location.href).not.toContain(buildingSelection.ids[0]);
    expect(fetchMock.mock.calls.some(([url, options]) => String(url).includes('/chat') && options?.method === 'POST')).toBe(false);
    expect(ws.actions.every(item => item.action === 'get')).toBe(true);
    page.unmount();
  } finally { window.history.replaceState(null, '', '/ai'); ws.restore(); }
});

it('阅读会话不查草稿，只在输入位置恢复对应的长追问，不发起生成', async () => {
  const ws = formHarness();
  const reference = { ...conversation, title: '上次问题所在会话' };
  try {
    const message = '租赁分析'.repeat(2000);
    ws.seed(aiDraftForm('new'), questionFields({ text: '另一条输入' }));
    ws.seed(aiDraftForm(conversation.id), questionFields({ text: message }));
    mockApi({ conversations: [reference], detail: () => Response.json({ conversation: reference, messages: [], evidence: [] }) });
    window.history.replaceState(null, '', '/ai?conversation=' + conversation.id);
    const page = render(<AiPage />);
    await screen.findByRole('heading', { name: reference.title });
    const input = await screen.findByRole('textbox', { name: '输入问题' });
    expect(ws.actions).toHaveLength(0);
    fireEvent.focus(input);
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    expect(input).toHaveValue(message);
    expect(ws.actions.filter(action => action.action === 'get')).toHaveLength(2);
    expect(fetchMock.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
    page.unmount();
  } finally { window.history.replaceState(null, '', '/ai'); ws.restore(); }
});


it('同一位置连续导入文件保留全部原件，正文被改写时仍可单独续解析', async () => {
  const ws = formHarness();
  const local = new Map<string,File>();
  vi.spyOn(draftStore, 'original').mockImplementation(async (_scope, slot, file) => {
    if (file) local.set(slot, file);
    return local.get(slot);
  });
  vi.spyOn(draftTransfers, 'attachmentTransfer').mockImplementation((_scope, file) => async () => ({
    file_id: crypto.randomUUID(), name: file.name, size: file.size, media_type: file.type, object_path: 'fixture',
  }));
  try {
    mockApi();
    window.history.replaceState(null, '', '/ai?new=1');
    const page = render(<AiPage />);
    const input = await screen.findByRole('textbox', { name: '输入问题' });
    fireEvent.focus(input);
    for (const name of ['需求甲.txt', '需求乙.txt']) {
      const bytes = new TextEncoder().encode('目标区域：CBD，需求面积：2300平米，租期：3年').buffer;
      const file = Object.assign(new File([bytes], name, { type: 'text/plain' }), { arrayBuffer: async () => bytes });
      fireEvent.change(screen.getByLabelText('导入需求文件'), { target: { files: [file] } });
      await screen.findByRole('button', { name: '移除原件 ' + name }, { timeout: 5000 });
    }
    expect((input as HTMLTextAreaElement).value).toContain('需求甲.txt');
    expect((input as HTMLTextAreaElement).value).toContain('需求乙.txt');
    await waitFor(() => {
      const doc = ws.saved().find(row => row.draft_id === aiDraftForm('new', undefined, true).draftId);
      expect(doc?.data.form).toMatchObject({
        originals: [{ name: '需求甲.txt' }, { name: '需求乙.txt' }], jobs: [{ phase: 'ready' }, { phase: 'ready' }],
      });
    }, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '新建对话' }));
    fireEvent.focus(input);
    expect(screen.getByRole('button', { name: '移除原件 需求甲.txt' })).toBeVisible();
    expect(screen.getByRole('button', { name: '移除原件 需求乙.txt' })).toBeVisible();
    fireEvent.change(input, { target: { value: '其他问题' } });
    expect(screen.getAllByRole('button', { name: '继续解析' })).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: '继续解析' })[0]);
    await waitFor(() => expect((input as HTMLTextAreaElement).value).toContain('需求甲.txt'));
    expect(screen.getAllByRole('button', { name: '继续解析' })).toHaveLength(1);
    page.unmount();
  } finally { window.history.replaceState(null, '', '/ai'); ws.restore(); }
}, 15000);


it('普通重访显示上次地图上下文但不读云端。主动提问时才按选区查找', async () => {
  const ws = formHarness();
  const drafts = await import('@/src/features/colliers-ai/client/drafts');
  const location = '?new=1&aiBuilding=' + conversation.id;
  const remembered = drafts.openWorkspaceDrafts(null, location);
  vi.spyOn(drafts, 'openWorkspaceDrafts').mockReturnValue(remembered);
  try {
    mockApi();
    window.history.replaceState(null, '', '/ai');
    const page = render(<AiPage />);
    const field = await screen.findByRole('textbox', { name: '输入问题' });
    expect(field).toHaveValue('介绍选中的楼宇');
    expect(ws.actions).toEqual([]);
    fireEvent.focus(field);
    await waitFor(() => expect(ws.actions.filter(row => row.action === 'get')).toHaveLength(2));
    expect(ws.actions.map(row => row.input.draft_id)).toContain(aiDraftForm(remembered.selected!).draftId);
    page.unmount();
  } finally { window.history.replaceState(null, '', '/ai'); ws.restore(); }
});

it('本机检查文件时关闭，仅恢复中断状态，确认前不保存文件名或原件', async () => {
  const ws = formHarness();
  const local = vi.spyOn(draftStore, 'original');
  const transfer = vi.spyOn(draftTransfers, 'attachmentTransfer');
  const arrayBuffer = vi.fn(() => new Promise<ArrayBuffer>(() => {}));
  const file = Object.assign(new File(['test'], '未检查文件.txt', { type: 'text/plain' }), { arrayBuffer });
  try {
    mockApi();
    window.history.replaceState(null, '', '/ai?new=1');
    const page = render(<AiPage />);
    fireEvent.change(await screen.findByRole('textbox', { name: '输入问题' }), { target: { value: '请结合附件回答' } });
    const send = screen.getByRole('button', { name: '发送' });
    await waitFor(() => expect(send).toBeEnabled());
    fireEvent.change(await screen.findByLabelText('导入需求文件'), { target: { files: [file] } });
    await waitFor(() => expect(arrayBuffer).toHaveBeenCalled(), { timeout: 3000 });
    expect(send).toBeDisabled();
    await waitFor(() => {
      const metadata = ws.saved().find(row => row.draft_id === aiDraftForm('new', undefined, true).draftId);
      expect(metadata?.data.form).toEqual({ checking: true, jobs: [], originals: [] });
    }, { timeout: 4000 });
    expect(JSON.stringify(ws.actions)).not.toContain(file.name);
    expect(local).not.toHaveBeenCalled();
    expect(transfer).not.toHaveBeenCalled();
    page.unmount();
    const again = render(<AiPage />);
    fireEvent.focus(await screen.findByRole('textbox', { name: '输入问题' }));
    await screen.findByText('研究问题');
    fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
    expect(await screen.findByDisplayValue('请结合附件回答')).toBeInTheDocument();
    await screen.findByText('需求文件解析');
    fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
    expect(await screen.findByText(/原件尚未保存。请重新选择文件/)).toBeVisible();
    expect(transfer).not.toHaveBeenCalled();
    again.unmount();
  } finally { window.history.replaceState(null, '', '/ai'); ws.restore(); }
}, 12000);
