import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { PresentationDeck } from '@/src/lib/pitch-v2/presentation';
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import * as session from '@/src/components/SessionProvider';
import { TourBooking } from '../ClientPitchTools';
import { readTourDraft, TOUR_ATTEMPT_LIMIT, TOUR_DRAFT_LIFETIME } from '../localTourDraft';
import { ShareReadOnlyContext } from '@/src/contexts/ShareReadOnlyContext';
import { STORAGE_KEY } from '@/src/services/impersonationHeaders';
import { PitchPresentation } from '../PitchPresentation';

const id = '12345678-abcd-4123-8123-123456789abc';
const expiry = () => new Date(Date.now() + 120_000).toISOString();
const palette = { canvas: '#faf9f6', ink: '#141517', accent: '#8b6239', line: '#ddd4c5', soft: '#faf8f4' };
const deck: PresentationDeck = { format: 'pitch-v2-presentation/1', title: '客户提案', tourBuildings: ['正大中心', '财富金融中心', '望京浦项中心'],
  slides: [
    { id: 'cost', title: '三年支出', palette, marks: [], interaction: { kind: 'cost-model', areaSqm: 1000,
      box: { x: 48, y: 105, w: 552, h: 390 }, candidates: [{ buildingName: '正大中心', quoteRentPerSqmDay: 8,
        managementFeePerSqmMonth: 20, annualEscalationPct: 0, fitOutPerSqm: 500, rentFreeMonths: 2 }] } },
    { id: 'stack', title: '可租楼层', palette, marks: [], interaction: { kind: 'stacking-plan', floors: [
      { label: '20F', area: 800, status: 'target', box: { x: 48, y: 110, w: 500, h: 46 } },
      { label: '19F', area: 900, status: 'available', box: { x: 48, y: 157, w: 500, h: 46 } },
      { label: '16F', status: 'available', box: { x: 48, y: 260, w: 500, h: 46 } },
    ] } },
    { id: 'closing', title: '联系顾问', palette, marks: [], interaction: { kind: 'closing-contact' } },
  ],
};

afterEach(() => { cleanup(); sessionStorage.removeItem(STORAGE_KEY); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

it('拖动两条滑杆立即重绘堆叠柱，可归零回原稿，放映时无试算', () => {
  const original = JSON.stringify(deck);
  render(<PitchPresentation mode="client" deck={deck} expiresAt={expiry()} />);
  const area = screen.getByRole('slider', { name: '面积' });
  fireEvent.change(area, { target: { value: '1600' } });
  expect(screen.getByText('1,600 ㎡')).toBeVisible();
  expect(screen.getByText('试算三年总支出（万元）')).toBeVisible();
  const rentFree = screen.getByRole('slider', { name: '免租月数' });
  fireEvent.change(rentFree, { target: { value: '36' } });
  expect(screen.getByText('36 个月')).toBeVisible();
  expect(screen.getByRole('article')).not.toHaveTextContent(/NaN|Infinity/);
  fireEvent.click(screen.getByRole('button', { name: '恢复原方案' }));
  expect(area).toHaveValue('1000');
  expect(rentFree).toHaveValue('2');
  expect(screen.queryByText('试算三年总支出（万元）')).toBeNull();
  expect(JSON.stringify(deck)).toBe(original);
  fireEvent.click(screen.getByRole('button', { name: '全屏播放' }));
  expect(screen.queryByRole('slider')).toBeNull();
});

it('点楼层才显示邻近详情和连片，Esc、点别处、换页均可关闭', () => {
  render(<PitchPresentation mode="client" deck={deck} initialIndex={1} expiresAt={expiry()} />);
  expect(screen.queryByText('20F', { selector: 'strong' })).toBeNull();
  const floor = screen.getByRole('button', { name: '20F' });
  fireEvent.click(floor);
  expect(screen.getByRole('status')).toHaveTextContent('800 ㎡ · 目标整层');
  expect(screen.getByText('连片 · 19F–20F · 1,700 ㎡')).toBeVisible();
  fireEvent.keyDown(floor, { key: 'Escape' });
  expect(screen.queryByText('20F', { selector: 'strong' })).toBeNull();
  expect(floor).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: '16F' }));
  expect(screen.getByText('连片 · —')).toBeVisible();
  fireEvent.pointerDown(screen.getByRole('heading', { name: '客户提案' }));
  expect(screen.queryByText('连片 · —')).toBeNull();
  fireEvent.click(floor);
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  expect(screen.queryByText('20F', { selector: 'strong' })).toBeNull();
});

it('匿名心跳记录可见停留和翻页，失败不影响翻页', () => {
  vi.useFakeTimers();
  const requests = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('network'));
  vi.stubGlobal('fetch', requests);
  render(<PitchPresentation mode="client" deck={deck} shareId={id} expiresAt={expiry()} />);
  act(() => vi.advanceTimersByTime(15_001));
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  const events = requests.mock.calls.map(([, options]) => JSON.parse(String(options?.body)));
  expect(events).toEqual([{ visitId: expect.any(String), requestId: expect.any(String), page: 1, seconds: 0 },
    { visitId: events[0].visitId, requestId: expect.any(String), page: 1, seconds: 15 },
    { visitId: events[0].visitId, requestId: expect.any(String), page: 2, seconds: 0 }]);
  expect(requests.mock.calls.every(([url, options]) => String(url).endsWith('/telemetry') && options?.credentials === 'same-origin')).toBe(true);
  expect(screen.getByRole('article', { name: '可租楼层' })).toBeVisible();
});

it('仅开启预约的封底显示表单，最多两栋，重试复用请求 ID，成功后保留回执', async () => {
  const requests = vi.fn<typeof fetch>().mockImplementation(async url => String(url).endsWith('/telemetry')
    ? new Response(null, { status: 204 }) : new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', requests);
  const view = render(<PitchPresentation mode="client" deck={deck} shareId={id} initialIndex={2} expiresAt={expiry()} />);
  expect(screen.queryByText('预约看房')).toBeNull();
  view.rerender(<PitchPresentation mode="client" deck={deck} shareId={id} initialIndex={2} expiresAt={expiry()} allowTourBooking />);
  fireEvent.click(screen.getByText('预约看房'));
  fireEvent.click(screen.getByLabelText('正大中心'));
  fireEvent.click(screen.getByLabelText('财富金融中心'));
  expect(screen.getByLabelText('望京浦项中心')).toBeDisabled();
  fireEvent.change(screen.getByLabelText('意向时段'), { target: { value: 'weekday-morning' } });
  fireEvent.change(screen.getByLabelText('姓名'), { target: { value: '陈先生' } });
  fireEvent.change(screen.getByLabelText('手机号或微信'), { target: { value: '13812345678' } });
  fireEvent.click(screen.getByRole('button', { name: '提交预约' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('暂时无法提交');
  requests.mockResolvedValue(new Response(null, { status: 204 }));
  fireEvent.click(screen.getByRole('button', { name: '提交预约' }));
  expect(await screen.findByText('已收到您的看房预约，顾问将与您确认时间。')).toBeVisible();
  const bodies = requests.mock.calls.filter(([url]) => String(url).endsWith('/tour-request')).map(([, options]) => options?.body);
  expect(bodies).toHaveLength(2);
  expect(bodies[0]).toBe(bodies[1]);
  fireEvent.click(screen.getByRole('button', { name: '上一页' }));
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  await waitFor(() => expect(screen.getByText('已收到您的看房预约，顾问将与您确认时间。')).toBeVisible());
});

it('异构免租以各楼原方案为基准显示增减和带符号的月数', () => {
  const first = deck.slides[0];
  const model = first.interaction;
  if (model?.kind !== 'cost-model') throw new Error('Fixture must include costs');
  const different = { ...deck, slides: [{ ...first, interaction: { ...model, candidates: [
    model.candidates[0], { ...model.candidates[0], buildingName: '财富金融中心', rentFreeMonths: 6 },
  ] } }] };
  render(<PitchPresentation mode="client" deck={different} expiresAt={expiry()} />);
  const slider = screen.getByRole('slider', { name: '免租增减' });
  expect(screen.queryByRole('slider', { name: '免租月数' })).toBeNull();
  expect(slider).toHaveValue('0');
  expect(slider).toHaveAttribute('min', '-2');
  expect(slider).toHaveAttribute('max', '30');
  fireEvent.change(slider, { target: { value: '2' } });
  expect(slider).toHaveAttribute('aria-valuetext', '+2 个月');
  expect(screen.getByText('+2 个月')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '恢复原方案' }));
  expect(slider).toHaveValue('0');
});

it('翻页和全屏来回保留四个预约字段和处理中状态，空格交给原生摘要控件', async () => {
  let resolve: (response: Response) => void = () => {};
  const request = new Promise<Response>(done => { resolve = done; });
  const fetcher = vi.fn<typeof fetch>(url => String(url).endsWith('/telemetry')
    ? Promise.resolve(new Response(null, { status: 204 })) : request);
  vi.stubGlobal('fetch', fetcher);
  render(<PitchPresentation mode="client" deck={deck} shareId={id} initialIndex={2} expiresAt={expiry()} allowTourBooking />);
  const summary = screen.getByText('预约看房');
  summary.focus();
  const space = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
  fireEvent(summary, space);
  expect(space.defaultPrevented).toBe(false);
  fireEvent.click(summary);
  fireEvent.click(screen.getByLabelText('正大中心'));
  fireEvent.change(screen.getByLabelText('意向时段'), { target: { value: 'weekday-afternoon' } });
  fireEvent.change(screen.getByLabelText('姓名'), { target: { value: '林女士' } });
  fireEvent.change(screen.getByLabelText('手机号或微信'), { target: { value: 'lin@example.test' } });
  fireEvent.click(screen.getByRole('button', { name: '上一页' }));
  expect(summary).not.toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  fireEvent.click(screen.getByRole('button', { name: '全屏播放' }));
  expect(summary).not.toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '退出演示' }));
  expect(screen.getByLabelText('正大中心')).toBeChecked();
  expect(screen.getByLabelText('意向时段')).toHaveValue('weekday-afternoon');
  expect(screen.getByLabelText('姓名')).toHaveValue('林女士');
  expect(screen.getByLabelText('手机号或微信')).toHaveValue('lin@example.test');
  fireEvent.click(screen.getByRole('button', { name: '提交预约' }));
  fireEvent.click(screen.getByRole('button', { name: '上一页' }));
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  expect(screen.getByRole('button', { name: '提交中…' })).toBeDisabled();
  await act(async () => { resolve(new Response(null, { status: 204 })); });
  expect(screen.getByText('已收到您的看房预约，顾问将与您确认时间。')).toBeVisible();
});

it.each([['telemetry', 403], ['tour-request', 404], ['pdf', 410]] as const)(
  '在 %s 收到分享撤销响应后清除画面和交互', async (endpoint, status) => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async url => new Response(null, {
      status: String(url).endsWith('/' + endpoint) ? status : 204,
    })));
    render(<PitchPresentation mode="client" deck={deck} shareId={id} initialIndex={2}
      expiresAt={expiry()} allowTourBooking allowPdf />);
    if (endpoint === 'tour-request') {
      fireEvent.click(screen.getByText('预约看房'));
      fireEvent.click(screen.getByLabelText('正大中心'));
      fireEvent.change(screen.getByLabelText('意向时段'), { target: { value: 'weekday-morning' } });
      fireEvent.change(screen.getByLabelText('姓名'), { target: { value: '李女士' } });
      fireEvent.change(screen.getByLabelText('手机号或微信'), { target: { value: 'client@example.test' } });
      fireEvent.click(screen.getByRole('button', { name: '提交预约' }));
    }
    if (endpoint === 'pdf') fireEvent.click(screen.getByRole('link', { name: '下载 PDF' }));
    expect(await screen.findByRole('heading', { name: '此分享已撤销' })).toBeVisible();
    fireEvent.keyDown(window, { key: 'Home' });
    expect(screen.queryByRole('article')).toBeNull();
    expect(screen.queryByText('客户提案')).toBeNull();
    expect(screen.queryByText('正大中心')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  },
);

it('阅读时只排版获准的表格和说明，放映时仍显示原始单图，退出后可继续阅读', () => {
  const page: PresentationDeck['slides'][number] = {
    id: 'comparison', title: '交付比较', palette,
    marks: [{ kind: 'image', box: { x: 0, y: 0, w: 960, h: 540 },
      media: { src: '/slide.webp', alt: '审核稿' } }],
    reading: [{ text: '甲座可提前交付。' }, { columns: ['项目', '面积'], rows: [['甲座', '1,720'], ['乙座', '—']] }],
  };
  const { container } = render(<PitchPresentation mode="client" deck={{ ...deck, slides: [page] }} expiresAt={expiry()} />);
  expect(screen.getByRole('table', { name: page.title })).toHaveTextContent('甲座1,720乙座—');
  expect(screen.getByRole('columnheader', { name: '面积' })).toHaveAttribute('scope', 'col');
  expect(screen.getByRole('rowheader', { name: '甲座' })).toHaveAttribute('scope', 'row');
  expect(screen.getByText('甲座可提前交付。')).toBeInTheDocument();
  expect(container.querySelectorAll('dl')).toHaveLength(2);
  expect(screen.queryByRole('img')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '全屏播放' }));
  expect(screen.getByRole('img', { name: '审核稿' })).toBeInTheDocument();
  expect(screen.queryByRole('table')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '退出演示' }));
  expect(screen.getByRole('cell', { name: '1,720' })).toBeInTheDocument();
});

it('空表保留原稿，未获准的表格内容不会从其他字段补齐', () => {
  const page: PresentationDeck['slides'][number] = {
    id: 'empty', title: '空表', palette, marks: [], reading: [{ columns: ['项目'], rows: [] }],
  };
  render(<PitchPresentation mode="client" deck={{ ...deck, slides: [page] }} expiresAt={expiry()} />);
  expect(screen.getByRole('article', { name: page.title })).toBeInTheDocument();
  expect(screen.queryByRole('table')).toBeNull();
});

it('图表和照片混排的分享页可展开审核原图，同时保留可复制数据', () => {
  const page: PresentationDeck['slides'][number] = {
    id: 'mixed', title: '项目走势', palette, hasVisual: true,
    marks: [{ kind: 'image', box: { x: 0, y: 0, w: 960, h: 540 },
      media: { src: '/trend.webp', alt: '项目走势图' } }],
    reading: [{ columns: ['季度', '可租面积'], rows: [['四季度', '2,000']] }],
  };
  render(<PitchPresentation mode="client" deck={{ ...deck, slides: [page] }} expiresAt={expiry()} />);
  fireEvent.click(screen.getByText('查看原页图文'));
  expect(screen.getByRole('img', { name: '项目走势图' })).toBeVisible();
  expect(screen.getByRole('cell', { name: '2,000' })).toBeInTheDocument();
});

it('登录试算聚焦后才按链接和页码恢复，匿名预约输入不产生草稿', async () => {
  const ws = formHarness();
  const events = vi.fn<typeof fetch>().mockImplementation(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', events);
  try {
    ws.seed(formDraft('pitchCalculator', 'share/' + id + '/slide/cost'), { areaSqm: 1600, freeMonths: 6 });
    const signed = render(<PitchPresentation mode="client" deck={deck} shareId={id} expiresAt={expiry()} />);
    expect(ws.actions).toHaveLength(0);
    const area = screen.getByRole('slider', { name: '面积' });
    fireEvent.focus(area);
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    expect(area).toHaveValue('1600');
    expect(screen.getByRole('slider', { name: '免租月数' })).toHaveValue('6');
    signed.unmount();
    vi.mocked(session.useAppSession).mockReturnValue({ status: 'unauthenticated', session: null } as ReturnType<typeof session.useAppSession>);
    const count = ws.actions.length;
    const anonymous = render(<PitchPresentation mode="client" deck={deck} shareId={id} expiresAt={expiry()} allowTourBooking />);
    fireEvent.change(screen.getByRole('slider', { name: '面积' }), { target: { value: '1500' } });
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    fireEvent.click(await screen.findByText('预约看房'));
    fireEvent.change(screen.getByLabelText('姓名'), { target: { value: '合成访客' } });
    fireEvent.change(screen.getByLabelText('手机号或微信'), { target: { value: 'example-wechat' } });
    anonymous.unmount();
    expect(ws.actions).toHaveLength(count);
    expect(events.mock.calls.every(([url]) => String(url).endsWith('/telemetry'))).toBe(true);
    expect(JSON.stringify(events.mock.calls)).not.toContain('example-wechat');
  } finally { ws.restore(); }
});

function isolatedBooking(attempts = { current: new Map<string, string>() }) {
  const view = render(<TourBooking shareId={id} buildings={['示例楼宇']} booked={false}
    onBooked={vi.fn()} onRevoked={vi.fn()} attempts={attempts} />);
  fireEvent.click(screen.getByText('预约看房'));
  return view;
}

function enterTour() {
  fireEvent.click(screen.getByLabelText('示例楼宇'));
  fireEvent.change(screen.getByLabelText('意向时段'), { target: { value: 'weekday-morning' } });
  fireEvent.change(screen.getByLabelText('姓名'), { target: { value: '演示访客' } });
  fireEvent.change(screen.getByLabelText('手机号或微信'), { target: { value: 'tour_example_90' } });
}

it('匿名联系方式仅经明确同意保存在本标签页，重新打开不恢复授权、不主动上云，撤回即清除', () => {
  const requests = vi.fn();
  vi.stubGlobal('fetch', requests);
  const view = isolatedBooking();
  expect(screen.getByText(/默认不在此设备保存/)).toBeVisible();
  enterTour();
  const allow = /同意在本标签页暂存预约资料/;
  expect(screen.getByLabelText(allow)).not.toBeChecked();
  expect(readTourDraft(id, ['示例楼宇'])).toBeUndefined();
  fireEvent.click(screen.getByLabelText(allow));
  fireEvent.change(screen.getByLabelText('公司（选填）'), { target: { value: '示例公司' } });
  expect(readTourDraft(id, ['示例楼宇'])).toEqual({
    buildings: ['示例楼宇'], until: expect.any(Number),
    fields: { name: '演示访客', company: '示例公司', contact: 'tour_example_90', slot: 'weekday-morning' },
  });
  expect(readTourDraft(id + 'other', ['示例楼宇'])).toBeUndefined();
  view.unmount();
  isolatedBooking();
  expect(screen.getByLabelText('姓名')).toHaveValue('');
  fireEvent.click(screen.getByText('找回本页暂存'));
  expect(screen.getByLabelText('手机号或微信')).toHaveValue('tour_example_90');
  expect(screen.getByLabelText('示例楼宇')).toBeChecked();
  expect(screen.getByLabelText(allow)).not.toBeChecked();
  fireEvent.click(screen.getByLabelText(allow));
  fireEvent.click(screen.getByLabelText(allow));
  expect(readTourDraft(id, ['示例楼宇'])).toBeUndefined();
  expect(requests).not.toHaveBeenCalled();
});

it('预约暂存按初次授权计时，到期即清除，继续输入不会续期', () => {
  vi.useFakeTimers();
  isolatedBooking();
  enterTour();
  fireEvent.click(screen.getByLabelText(/同意在本标签页暂存预约资料/));
  act(() => { vi.advanceTimersByTime(TOUR_DRAFT_LIFETIME - 1000); });
  fireEvent.change(screen.getByLabelText('姓名'), { target: { value: '临近到期' } });
  expect(readTourDraft(id, ['示例楼宇'])?.fields.name).toBe('临近到期');
  act(() => { vi.advanceTimersByTime(1000); });
  expect(screen.getByText('本页暂存已到期。')).toBeVisible();
  expect(screen.getByLabelText(/同意在本标签页暂存预约资料/)).not.toBeChecked();
  expect(readTourDraft(id, ['示例楼宇'])).toBeUndefined();
});

it('仅手动提交发送预约。响应丢失后找回本地副本，复用同一操作编号并在成功后清除', async () => {
  const requests = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error('lost reply'))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', requests);
  const first = isolatedBooking();
  enterTour();
  fireEvent.click(screen.getByLabelText(/同意在本标签页暂存预约资料/));
  fireEvent.click(screen.getByText('提交预约'));
  expect(await screen.findByRole('alert')).toHaveTextContent('暂时无法提交');
  first.unmount();
  isolatedBooking();
  fireEvent.click(screen.getByText('找回本页暂存'));
  expect(requests).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('提交预约'));
  await waitFor(() => expect(readTourDraft(id, ['示例楼宇'])).toBeUndefined());
  expect(requests).toHaveBeenCalledTimes(2);
  expect(requests.mock.calls[1][1]?.body).toBe(requests.mock.calls[0][1]?.body);
  expect(requests.mock.calls[1][0]).toBe('/api/intelligence/pitch/shared/' + id + '/tour-request');
});

it('提交时本机空间不足且回包丢失，再次提交仍使用同一编号', async () => {
  const attempts = { current: new Map<string, string>() };
  const requests = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error('lost reply'))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', requests);
  isolatedBooking(attempts);
  enterTour();
  fireEvent.click(screen.getByLabelText(/同意在本标签页暂存预约资料/));
  expect(readTourDraft(id, ['示例楼宇'])).toBeDefined();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new DOMException('full', 'QuotaExceededError'); });
  fireEvent.click(screen.getByText('提交预约'));
  expect(await screen.findByRole('alert')).toHaveTextContent('暂时无法提交');
  expect(readTourDraft(id, ['示例楼宇'])).toBeUndefined();
  expect(attempts.current.size).toBe(1);
  fireEvent.click(screen.getByText('提交预约'));
  await waitFor(() => expect(attempts.current.size).toBe(0));
  expect(requests).toHaveBeenCalledTimes(2);
  expect(requests.mock.calls[1][1]?.body).toBe(requests.mock.calls[0][1]?.body);
});

it('失败预约只留下有上限的摘要和随机编号，清空、切换分享及卸载立即释放', async () => {
  const attempts = { current: new Map<string, string>() };
  const requests = vi.fn(async () => new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', requests);
  const view = isolatedBooking(attempts);
  enterTour();
  const submit = async () => {
    fireEvent.click(screen.getByText('提交预约'));
    await screen.findByRole('alert');
  };
  await submit();
  const [first] = attempts.current.keys();
  expect(first).toMatch(/^[a-f0-9]{64}$/);
  const firstId = attempts.current.get(first);
  await submit();
  expect(attempts.current.get(first)).toBe(firstId);
  for (let i = 1; i <= TOUR_ATTEMPT_LIMIT; i++) {
    fireEvent.change(screen.getByLabelText('公司（选填）'), { target: { value: '演示公司' + i } });
    await submit();
  }
  expect(attempts.current.size).toBe(TOUR_ATTEMPT_LIMIT);
  expect(attempts.current.has(first)).toBe(false);
  for (const [key, value] of attempts.current) {
    expect(key).toMatch(/^[a-f0-9]{64}$/);
    expect(value).toMatch(/^[a-f0-9-]{36}$/);
  }
  expect(JSON.stringify([...attempts.current])).not.toMatch(/示例楼宇|演示访客|演示公司|tour_example_90/);
  expect(readTourDraft(id, ['示例楼宇'])).toBeUndefined();
  fireEvent.click(screen.getByText('清除暂存'));
  expect(attempts.current.size).toBe(0);
  await submit();
  expect(attempts.current.size).toBe(1);
  view.rerender(<TourBooking key={id + '-new'} shareId={id + '-new'} buildings={['示例楼宇']} booked={false}
    onBooked={vi.fn()} onRevoked={vi.fn()} attempts={attempts} />);
  expect(attempts.current.size).toBe(0);
  fireEvent.click(screen.getByText('预约看房'));
  expect(screen.getByLabelText('手机号或微信')).toHaveValue('');
  expect(screen.getByLabelText('姓名')).toHaveValue('');
  enterTour();
  await submit();
  expect(attempts.current.size).toBe(1);
  view.unmount();
  expect(attempts.current.size).toBe(0);
});

it.each([false, true])('匿名预约的失败重试到期即清空，暂存授权 %s', async consent => {
  const attempts = { current: new Map<string, string>() };
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })));
  isolatedBooking(attempts);
  enterTour();
  if (consent) fireEvent.click(screen.getByLabelText(/同意在本标签页暂存预约资料/));
  fireEvent.click(screen.getByText('提交预约'));
  await screen.findByRole('alert');
  expect(attempts.current.size).toBe(1);
  vi.useFakeTimers();
  vi.setSystemTime(Date.now() + TOUR_DRAFT_LIFETIME + 1);
  act(() => { window.dispatchEvent(new Event('pageshow')); });
  expect(attempts.current.size).toBe(0);
  expect(readTourDraft(id, ['示例楼宇'])).toBeUndefined();
});

it('异步摘要晚于卸载完成时不能重新填入缓存或发送预约', async () => {
  const attempts = { current: new Map<string, string>() };
  const requests = vi.fn();
  vi.stubGlobal('fetch', requests);
  let finish!: (data: ArrayBuffer) => void;
  vi.spyOn(crypto.subtle, 'digest').mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const view = isolatedBooking(attempts);
  enterTour();
  fireEvent.click(screen.getByText('提交预约'));
  view.unmount();
  await act(async () => { finish(new ArrayBuffer(32)); });
  expect(attempts.current.size).toBe(0);
  expect(requests).not.toHaveBeenCalled();
});

it('模拟或登录核验中仍能看提案，不加载预约、下载和浏览心跳', () => {
  const request = vi.fn();
  vi.stubGlobal('fetch',request);
  const view = render(<ShareReadOnlyContext.Provider value>
    <PitchPresentation mode="client" deck={deck} shareId={id} initialIndex={2} expiresAt={expiry()} allowTourBooking allowPdf />
  </ShareReadOnlyContext.Provider>);
  expect(screen.getByRole('article')).toBeInTheDocument();
  expect(screen.queryByText('预约看房')).toBeNull();
  expect(screen.queryByText('下载 PDF')).toBeNull();
  fireEvent(window,new Event('pagehide'));
  view.unmount();
  expect(request).not.toHaveBeenCalled();
});

it('进入模拟后旧页的预约、下载、心跳和卸载均不可写', () => {
  vi.useFakeTimers();
  const request = vi.fn().mockResolvedValue(new Response(null,{ status: 204 }));
  vi.stubGlobal('fetch',request);
  const view = render(<PitchPresentation mode="client" deck={deck} shareId={id} initialIndex={2}
    expiresAt={expiry()} allowTourBooking allowPdf />);
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('预约看房'));
  fireEvent.click(screen.getByLabelText('正大中心'));
  fireEvent.change(screen.getByLabelText('意向时段'), { target: { value: 'weekday-morning' } });
  fireEvent.change(screen.getByLabelText('姓名'), { target: { value: '合成用户' } });
  fireEvent.change(screen.getByLabelText('手机号或微信'), { target: { value: 'client@example.test' } });
  sessionStorage.setItem(STORAGE_KEY,JSON.stringify({ targetUserId: id }));
  fireEvent.click(screen.getByRole('button',{name:'提交预约'}));
  fireEvent.click(screen.getByRole('link',{name:'下载 PDF'}));
  act(() => vi.advanceTimersByTime(16000));
  fireEvent(window,new Event('pagehide'));
  view.unmount();
  expect(request).toHaveBeenCalledTimes(1);
});
