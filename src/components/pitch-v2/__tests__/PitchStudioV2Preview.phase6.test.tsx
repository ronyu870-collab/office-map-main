import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { PitchGenerationOutline, PitchSlideReady } from '@/src/lib/pitch-v2/generation-stream';
import type { RefinePitchRequest, RefinePitchResult } from '@/src/lib/pitch-v2/refine';
import type { PitchDeck, PitchSlide } from '@/src/lib/pitch-v2/types';
import { PitchGenerationPreview, PitchStudioV2Preview } from '../PitchStudioV2Preview';

const { request, stream } = vi.hoisted(() => ({ request: vi.fn(), stream: vi.fn() }));
vi.mock('../client', async original => ({
  ...await original<typeof import('../client')>(), pitchRequest: request, pitchStream: stream,
}));

const points: Extract<PitchSlide, { kind: 'key-points' }> = {
  id: 'recommendation', kind: 'key-points', variant: 'structured-grid', title: '保留三项验收门槛',
  points: [{ heading: '实测', body: '现场复测通行时间' }, { heading: '授权', body: '确认材料披露范围' }, { heading: '成本', body: '采用同一核算周期' }],
};
const chart: Extract<PitchSlide, { kind: 'chart-insight' }> = {
  id: 'demand', title: '已核对的交付面积', kind: 'chart-insight', variant: 'dual-split',
  chart: { type: 'bar', unit: '平方米', categories: ['首批', '次批'], series: [{ name: '交付量', values: [600, 400] }] },
  insights: [{ heading: '口径', body: '仅计已完成验收的办公面积' }],
};
const deck: PitchDeck = { title: '季度交付汇报', themeId: 'colliers-official', scenario: 'project-review', slides: [points, chart] };

const changed = (source: PitchDeck, slideId: string, title: string): RefinePitchResult => ({
  deck: { ...source, slides: source.slides.map(page => page.id === slideId ? { ...page, title } : page) },
  summary: '已完成调整', changes: [title], focusSlideId: slideId, affectedSlideIds: [slideId], mode: 'structured',
});

beforeEach(() => { request.mockReset(); stream.mockReset(); });

it('按需视觉体检可降级重试，应用修复后保留同页未修复项且可撤销', async () => {
  request.mockResolvedValueOnce({ status: 'unavailable', inspectedSlideIds: [], findings: [] })
    .mockResolvedValueOnce({ status: 'reviewed', inspectedSlideIds: [chart.id],
      findings: [{ slideId: chart.id, kind: 'imbalance',
        patch: { slideId: chart.id, slides: [{ ...chart, variant: 'wide-chart' }] } },
        { slideId: chart.id, kind: 'edge' }] });
  const onDeckChange = vi.fn();
  render(<PitchStudioV2Preview initialDeck={deck} onDeckChange={onDeckChange} />);
  fireEvent.click(within(screen.getByLabelText('常用改稿指令')).getByRole('button', { name: '发前检查' }));
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '深度视觉体检' }));
  expect(await screen.findByText('当前未配置可用的视觉识图模型，请联系管理员在 AI 管理台启用。')).toBeVisible();
  expect(screen.getByRole('button', { name: '下载 PPT' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: '深度视觉体检' }));
  const findings = await screen.findByRole('list', { name: '视觉体检结果' });
  expect(within(findings).getAllByRole('listitem')).toHaveLength(2);
  fireEvent.click(within(findings).getByRole('button', { name: '一键修复' }));
  expect(onDeckChange.mock.lastCall?.[0].slides[1]).toMatchObject({ variant: 'wide-chart', chart: chart.chart });
  expect(within(findings).getAllByRole('listitem')).toHaveLength(1);
  expect(within(findings).getByText('元素过于贴边')).toBeInTheDocument();
  expect(screen.queryByText(/未发现明显排版问题/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '撤销' }));
  expect(onDeckChange.mock.lastCall?.[0].slides[1]).toEqual(chart);
});

it('从原文字块打开操作，定向发送区块路径并先展示预览', async () => {
  const onRefine = vi.fn(async (input: RefinePitchRequest) => changed(input.deck, points.id, '三项验收门槛'));
  render(<PitchStudioV2Preview initialDeck={deck} onRefine={onRefine} />);
  const trigger = screen.getByRole('button', { name: 'AI 调整页面标题' });
  fireEvent.click(trigger);
  const panel = screen.getByRole('group', { name: '调整页面标题' });
  expect(within(panel).getByRole('button', { name: '强化数据说服力' })).toBeVisible();
  fireEvent.keyDown(panel, { key: 'Escape' });
  expect(trigger).toHaveFocus();
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('button', { name: '精简一句' }));
  const preview = await screen.findByRole('region', { name: '改稿预览' });
  expect(onRefine.mock.calls[0][0]).toMatchObject({ activeSlideId: points.id, scope: 'slide', block: { path: 'title', action: 'concise' } });
  expect(screen.getByRole('textbox', { name: '页面标题' })).toHaveValue(points.title);
  expect(within(preview).getByRole('article', { name: '三项验收门槛' })).toBeVisible();
  fireEvent.click(within(preview).getByRole('button', { name: '应用改动' }));
  expect(screen.getByRole('textbox', { name: '页面标题' })).toHaveValue('三项验收门槛');
});

it('图表及单张图片使用各自的字段路径', async () => {
  const onRefine = vi.fn(async (input: RefinePitchRequest) => ({ deck: input.deck, summary: '已检查', changes: [], mode: 'structured' as const }));
  const media: PitchSlide = { id: 'site', title: '已检查现场', kind: 'freeform', variant: 'gallery-strip',
    sections: [{ heading: '照片', body: '记录现场条件' }], images: [{ src: '/office.webp', alt: '现场办公区' }] };
  render(<PitchStudioV2Preview initialDeck={{ ...deck, slides: [chart, media] }} onRefine={onRefine} />);
  fireEvent.click(screen.getByRole('button', { name: 'AI 调整图表' }));
  fireEvent.click(within(screen.getByRole('group', { name: '调整图表' })).getByRole('button', { name: '换呈现版式' }));
  await waitFor(() => expect(onRefine.mock.calls[0][0]).toMatchObject({ activeSlideId: chart.id, block: { path: 'chart', action: 'relayout' } }));
  fireEvent.click(screen.getByRole('button', { name: /已检查现场/ }));
  fireEvent.click(screen.getByText('换图片', { selector: 'summary' }));
  fireEvent.click(await screen.findByRole('button', { name: 'AI 换图 · 现场办公区' }));
  await waitFor(() => expect(onRefine.mock.calls[1][0]).toMatchObject({ activeSlideId: media.id, block: { path: 'images.0', action: 'replace-image' } }));
});

it('项目亮点默认配图可从画布发起换图并预览', async () => {
  const page: PitchSlide = { id: 'project', title: '分区调度服务来访团队', kind: 'project-highlights', variant: 'spec-cards',
    projectName: '云廊中心', positioning: '办公总部',
    specs: [{ label: '面积', value: '500 ㎡' }, { label: '楼层', value: '12 层' }, { label: '朝向', value: '朝南' }],
    highlights: [{ heading: '办公', body: '集中办公区' }, { heading: '接待', body: '设置前台空间' }, { heading: '会议', body: '预留独立空间' }] };
  const source = { ...deck, slides: [page] };
  request.mockResolvedValue({ ...changed(source, page.id, page.title),
    deck: { ...source, slides: [{ ...page, image: { src: '/photos/approved.webp', alt: '项目实景' } }] } });
  render(<PitchStudioV2Preview initialDeck={source} useModelRefinement />);
  const picker = screen.getByLabelText('更换项目配图', { selector: 'summary' });
  expect(within(picker).getByRole('img', { name: '高力官方 · 晴空流线双塔' })).toBeVisible();
  fireEvent.click(picker);
  fireEvent.click(await screen.findByRole('button', { name: 'AI 换图 · 高力官方 · 晴空流线双塔' }));
  const preview = await screen.findByRole('region', { name: '改稿预览' });
  expect(request).toHaveBeenCalledWith('refine', expect.objectContaining({ activeSlideId: page.id,
    block: { path: 'image', action: 'replace-image' } }), expect.any(AbortSignal));
  expect(request.mock.calls[0][1].deck.slides[0]).not.toHaveProperty('image');
  expect(within(preview).getByRole('img', { name: '项目实景' })).toBeVisible();
  expect(within(picker).getByRole('img', { name: '高力官方 · 晴空流线双塔' })).toBeVisible();
  fireEvent.click(within(preview).getByRole('button', { name: '应用改动' }));
  expect(within(screen.getByLabelText('更换项目配图', { selector: 'summary' })).getByRole('img', { name: '项目实景' })).toBeVisible();
});

it('触屏点选标题、图表和图片直接打开操作栏，仍能手动编辑正文', async () => {
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({ matches: query === '(pointer: coarse)' })));
  try {
    const media: PitchSlide = { id: 'visit', title: '现场照片', kind: 'freeform', variant: 'gallery-strip',
      sections: [{ heading: '照片', body: '记录现场条件' }], images: [{ src: '/office.webp', alt: '现场办公区' }] };
    const onRefine = vi.fn(async (input: RefinePitchRequest) => ({ deck: input.deck, summary: '已检查', changes: [], mode: 'structured' as const }));
    render(<PitchStudioV2Preview initialDeck={{ ...deck, slides: [chart, media] }} onRefine={onRefine} />);
    const title = screen.getByRole('textbox', { name: '页面标题' });
    fireEvent.click(title);
    const textActions = screen.getByRole('group', { name: '调整页面标题' });
    fireEvent.click(within(textActions).getByRole('button', { name: '编辑文字' }));
    expect(title).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'AI 调整图表' }).parentElement!);
    expect(screen.getByRole('group', { name: '调整图表' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /现场照片/ }));
    fireEvent.click(screen.getByRole('img', { name: '现场办公区' }));
    fireEvent.click(within(screen.getByRole('group', { name: '调整配图' })).getByRole('button', { name: '换更贴切配图' }));
    await waitFor(() => expect(onRefine.mock.calls[0][0]).toMatchObject({ activeSlideId: media.id, block: { path: 'images.0', action: 'replace-image' } }));
  } finally {
    vi.unstubAllGlobals();
  }
});

it('锁定和解锁保留工作台历史，整套重新生成拒绝覆盖锁定页或替换来源', async () => {
  const sourceRecordId = '11111111-1111-4111-8111-111111111111';
  const initial = { ...deck, sourceRecordId, sourceReceipt: 'signed-fixture' };
  const onDeckChange = vi.fn();
  render(<PitchStudioV2Preview initialDeck={initial} useModelRefinement onDeckChange={onDeckChange} />);
  fireEvent.click(screen.getByText('页面操作', { selector: 'summary' }));
  fireEvent.click(screen.getByRole('button', { name: '锁定本页' }));
  expect(screen.queryByRole('button', { name: 'AI 调整页面标题' })).not.toBeInTheDocument();

  fireEvent.click(screen.getByText('已锁定', { selector: 'summary' }));
  expect(screen.getByRole('button', { name: '重新生成本页' })).toBeDisabled();
  const locked: PitchSlide = { ...points, locked: true };
  const result = { ...initial, sourceReceipt: 'reissued-fixture', slides: [locked, { ...chart, title: '确认已交付面积' }] };
  stream.mockResolvedValueOnce({ ...result, sourceRecordId: '22222222-2222-4222-8222-222222222222' }).mockResolvedValueOnce(result);
  fireEvent.click(screen.getByRole('button', { name: '重新生成整套' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('当前稿件已保留');
  expect(stream.mock.calls[0][1]).toMatchObject({ regenerateLocked: true, deck: { slides: [locked, chart] } });
  fireEvent.click(screen.getByText('已锁定', { selector: 'summary' }));
  fireEvent.click(screen.getByRole('button', { name: '重新生成整套' }));
  await screen.findByText('已生成可更新的页面。');
  expect(onDeckChange.mock.lastCall?.[0]).toMatchObject({ sourceRecordId, sourceReceipt: result.sourceReceipt });
  expect(screen.getByRole('textbox', { name: '页面标题' })).toHaveValue(points.title);
  expect(screen.getByRole('button', { name: /确认已交付面积/ })).toBeInTheDocument();
  fireEvent.click(screen.getByText('已锁定', { selector: 'summary' }));
  fireEvent.click(screen.getByRole('button', { name: '解除本页锁定' }));
  expect(screen.getByRole('button', { name: 'AI 调整页面标题' })).toBeInTheDocument();
});

it('整套重做仅更新签名时仍保存新回执', async () => {
  const initial = { ...deck, sourceRecordId: '11111111-1111-4111-8111-111111111111', sourceReceipt: 'signed-fixture',
    slides: [{ ...points, locked: true }, chart] };
  const updated = { ...initial, sourceReceipt: 'reissued-fixture' };
  const onDeckChange = vi.fn();
  stream.mockResolvedValue(updated);
  render(<PitchStudioV2Preview initialDeck={initial} useModelRefinement onDeckChange={onDeckChange} />);
  fireEvent.click(screen.getByText('已锁定', { selector: 'summary' }));
  fireEvent.click(screen.getByRole('button', { name: '重新生成整套' }));
  await screen.findByText('已生成可更新的页面。');
  expect(onDeckChange.mock.lastCall?.[0]).toEqual(updated);
});

it('联机排版优化等待改动预览，当前页保持原稿直到应用', async () => {
  const missing: PitchSlide = { id: 'spot', title: '确认候选楼宇现场条件', kind: 'spotlight', variant: 'photo-left', buildingName: '样例大厦',
    facts: [{ label: '可租面积', value: '601 ㎡' }], highlights: [{ heading: '核验', body: '按交付标准逐项复核' }] };
  let finish!: (result: RefinePitchResult) => void;
  const onRefine = vi.fn<(input: RefinePitchRequest) => Promise<RefinePitchResult>>(() => new Promise(resolve => { finish = resolve; }));
  const source = { ...deck, slides: [missing, chart] };
  render(<PitchStudioV2Preview initialDeck={source} onRefine={onRefine} />);
  fireEvent.click(screen.getByText(/处排版可优化/, { selector: 'summary' }));
  fireEvent.click(screen.getByRole('button', { name: '一键优化' }));
  expect(screen.getByText('正在优化排版…')).toBeInTheDocument();
  expect(onRefine.mock.calls[0][0]).toMatchObject({ visualRepair: true, scope: 'deck' });
  await act(async () => finish({ ...changed(source, missing.id, missing.title),
    deck: { ...source, slides: [{ ...missing, variant: 'data-only' }, chart] } }));
  const preview = await screen.findByRole('region', { name: '改稿预览' });
  expect(screen.getByRole('textbox', { name: '页面标题' }).closest('article')).toHaveAttribute('data-variant', 'photo-left');
  fireEvent.click(within(preview).getByRole('button', { name: '应用改动' }));
  expect(screen.getByRole('textbox', { name: '页面标题' }).closest('article')).toHaveAttribute('data-variant', 'data-only');
});

it('流式实稿分拆页插在原页后，目录与预览采用相同页码', () => {
  const outline: PitchGenerationOutline = { title: deck.title, themeId: deck.themeId, scenario: deck.scenario,
    slides: deck.slides.map(({ id, title }) => ({ id, title })) };
  const continuation = { ...points, id: 'continuation', title: '后续验收安排' };
  const ready = (slide: PitchSlide, index: number, afterSlideId?: string): PitchSlideReady =>
    ({ type: 'slide_ready', slideId: slide.id, slide, index, total: 3, afterSlideId, source: 'ai', fallback: false });
  const pages = new Map([[chart.id, ready(chart, 1)], [points.id, ready(points, 0)], [continuation.id, ready(continuation, 0, points.id)]]);
  render(<PitchGenerationPreview outline={outline} pages={pages} navigation={null} onCancel={() => undefined} />);
  const buttons = within(screen.getByRole('navigation', { name: '生成进度' })).getAllByRole('button');
  expect(buttons).toHaveLength(3);
  [points, continuation, chart].forEach((page,i)=>{
    expect(buttons[i]).toHaveAccessibleName(new RegExp(`^${i+1}\\s*.*${page.title}.*已完成$`));
    expect(buttons[i].querySelector('[data-thumbnail=true]')).toBeInTheDocument();
  });
  fireEvent.click(buttons[1]);
  expect(within(screen.getByRole('region', { name: '页面预览' })).getByRole('article', { name: continuation.title })).toBeVisible();
});

it('五维体检按维度筛选，定位缺图页并预览、应用及撤销单页修复', async () => {
  const missing: PitchSlide = { id: 'spot', title: '复核楼宇现场', kind: 'spotlight', variant: 'photo-left', buildingName: '样例大厦',
    facts: [{ label: '可租面积', value: '601 ㎡' }], highlights: [{ heading: '核验', body: '按交付标准逐项复核' }] };
  const onDeckChange = vi.fn();
  render(<PitchStudioV2Preview initialDeck={{ ...deck, slides: [points, missing] }} onDeckChange={onDeckChange} />);
  const inspect = () => fireEvent.click(within(screen.getByLabelText('常用改稿指令')).getByRole('button', { name: '发前检查' }));
  inspect();
  expect(screen.getByText('综合交付分')).toBeVisible();
  const dimensions = within(screen.getByLabelText('五维交付检查'));
  expect(dimensions.getAllByRole('button')).toHaveLength(5);
  fireEvent.click(dimensions.getByRole('button', { name: /导出兼容性/ }));
  const issues = () => within(screen.getByRole('list', { name: '发前检查结果' }));
  fireEvent.click(issues().getByRole('button', { name: /第 2 页 · 复核楼宇现场/ }));
  const active = () => screen.getByRole('textbox', { name: '页面标题' }).closest('article');
  expect(active()).toHaveAttribute('data-variant', 'photo-left');
  if (!screen.queryByLabelText('五维交付检查')) inspect();
  const filter = screen.getByRole('button', { name: /导出兼容性/ });
  if (filter.getAttribute('aria-pressed') !== 'true') fireEvent.click(filter);
  fireEvent.click(issues().getByRole('button', { name: '一键修复' }));
  const preview = await screen.findByRole('region', { name: '改稿预览' });
  expect(active()).toHaveAttribute('data-variant', 'photo-left');
  fireEvent.click(within(preview).getByRole('button', { name: '应用改动' }));
  expect(onDeckChange.mock.lastCall?.[0].slides).toEqual([points, { ...missing, variant: 'data-only' }]);
  fireEvent.click(screen.getByRole('button', { name: '撤销' }));
  expect(onDeckChange.mock.lastCall?.[0].slides).toEqual([points, missing]);
});
