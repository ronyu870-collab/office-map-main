import { snapshotMediaPrefix } from '@/src/lib/media-library/urls';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OutlineBuildingCandidate } from '@/src/lib/pitch-v2/outline-types';
import type { RefinePitchRequest, RefinePitchResult } from '@/src/lib/pitch-v2/refine';
import type { PitchDeck } from '@/src/lib/pitch-v2/types';
import { PitchStudioV2Preview } from '../PitchStudioV2Preview';

it('ensures retrieved evidence pages stay read-only and cannot be duplicated or removed', () => {
  const source = { id: 'pitch-evidence-refine-bbbbbbbbbbbb', kind: 'freeform', variant: 'open-story', title: '楼宇季度数据',
    sections: [{ heading: '测试中心', body: '2026-Q3 · 空置率 17.5%' }] } as const;
  render(<PitchStudioV2Preview initialDeck={{ ...deck, slides: [{ ...source, sections: [...source.sections] }, ...deck.slides] }} />);
  expect(screen.getByRole('article', { name: source.title })).toHaveTextContent('空置率 17.5%');
  expect(screen.queryByRole('textbox', { name: '页面标题' })).not.toBeInTheDocument();
  screen.getAllByRole('button', { name: '复制第 1 页' }).forEach(button => expect(button).toBeDisabled());
  screen.getAllByRole('button', { name: '删除第 1 页' }).forEach(button => expect(button).toBeDisabled());
});

const requestMock = vi.hoisted(() => vi.fn());
vi.mock('../client', async original => ({
  ...await original<typeof import('../client')>(),
  pitchRequest: requestMock,
}));

const candidates: OutlineBuildingCandidate[] = [
  {
    id: '11111111-1111-4111-8111-111111111111', name: '宝钢大厦', submarket: 'CBD', grade: 'A',
    effectiveRent: 157.5, rentPerSqmDay: 10.85, managementFee: 34, totalArea: 47000, vacantArea: 1800, vacancyRate: 0.0383,
    quarterLabel: '2026-Q2', matchStatus: 'matched', matchReason: '符合筛选条件。',
  },
];

const deck: PitchDeck = {
  title: '北京办公选址工作台测试',
  themeId: 'warm-editorial',
  slides: [
    {
      id: 'spot-1', kind: 'spotlight', variant: 'photo-left', title: '宝钢大厦｜重点核验',
      buildingName: '宝钢大厦',
      facts: [{ label: '净有效租金', value: '157.5555 元/㎡/月' }],
      highlights: [{ heading: '现场核验', body: '核对连续可租面积与交付日期。' }],
    },
    {
      id: 'cmp-1', kind: 'comparison', variant: 'matrix-table', title: '候选楼宇对比',
      columns: [{ key: 'market', label: '商圈' }, { key: 'custom', label: '看房备注' }],
      options: [
        { name: '宝钢大厦', values: { market: 'CBD', custom: '交通便利' } },
        { name: '艾维克大厦', values: { market: 'CBD', custom: '待看' } },
      ],
    },
  ],
};

const teamDeck: PitchDeck = {
  title: '交付团队季度汇报', themeId: 'warm-editorial', scenario: 'executive-report',
  slides: [
    { id: 'findings', kind: 'key-points', variant: 'structured-grid', title: '季度成果',
      points: [{ heading: '交付规模', body: '本季度完成 12 个客户项目。' }] },
    { id: 'team', kind: 'team-roster', variant: 'advisory-grid', title: '项目团队分工',
      members: [{ name: '待补充', title: '执行董事', roleTag: '总负责', experience: '15 年经验', credentials: ['交付管理'], lead: true }] },
  ],
};

function typeRefine(text: string) {
  const input = screen.getByRole('textbox', { name: '一句话改稿要求' });
  fireEvent.change(input, { target: { value: text } });
  return input;
}

function drafted(input: RefinePitchRequest, title = '影响与建议'): RefinePitchResult {
  return { deck: { ...input.deck, slides: input.deck.slides.map(slide => slide.id === input.activeSlideId ? { ...slide, title } : slide) },
    summary: '已精简当前页。', changes: [title], mode: 'ai', affectedSlideIds: [input.activeSlideId] };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('PitchStudioV2Preview Stage 3 interactions', () => {
  it('preserves workbench building search focus, caret and Chinese composition across delayed and empty results', async () => {
    const found: OutlineBuildingCandidate = {
      id: '22222222-2222-4222-8222-222222222222', name: '国贸大厦A座(三期)', submarket: 'CBD', grade: 'P',
      effectiveRent: 351.33, rentPerSqmDay: 19.73, managementFee: 49, totalArea: 98000, vacantArea: 9800, vacancyRate: 0.1,
      quarterLabel: '2026-Q2', matchStatus: 'pinned', matchReason: '手动加入候选清单。',
    };
    let resolveDelayed!: (value: { buildings: OutlineBuildingCandidate[] }) => void;
    requestMock
      .mockImplementationOnce(() => new Promise<{ buildings: OutlineBuildingCandidate[] }>(resolve => { resolveDelayed = resolve; }))
      .mockResolvedValueOnce({ buildings: [] });

    render(
      <PitchStudioV2Preview
        initialDeck={deck}
        candidates={candidates}
        onSyncBuildings={async d => ({ deck: d, summary: '已同步方案。' })}
      />,
    );

    fireEvent.click(screen.getByText(/候选楼宇 \(1\)/));
    const input = screen.getByPlaceholderText('搜楼名或商圈') as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: '国贸' } });
    input.setSelectionRange(1, 1);

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('正在查找…'));
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(1);

    fireEvent.compositionStart(input);
    resolveDelayed({ buildings: [found] });
    await waitFor(() => expect(screen.getByText('国贸大厦A座(三期)')).toBeInTheDocument());
    expect(screen.getByPlaceholderText('搜楼名或商圈')).toBe(input);
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(1);

    fireEvent.change(input, { target: { value: '无此楼' } });
    input.setSelectionRange(3, 3);
    fireEvent.compositionEnd(input);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('没有找到可加入的楼宇。'));
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(3);

    fireEvent.change(input, { target: { value: '' } });
    expect(input).toHaveFocus();
  });

  it('supports audit fixes, undo/redo and column removal while refusing unsupported slide insertion', async () => {
    render(<PitchStudioV2Preview initialDeck={deck} />);

    // 1. The preview repairs the missing-photo layout without rounding source numbers.
    fireEvent.click(screen.getByText(/处排版可优化/));
    fireEvent.click(screen.getByRole('button', { name: '一键优化' }));
    const preview = screen.getByRole('region', { name: '改稿预览' });
    expect(screen.getByRole('textbox', { name: '页面标题' }).closest('article')).toHaveAttribute('data-variant', 'photo-left');
    fireEvent.click(within(preview).getByRole('button', { name: '应用改动' }));
    expect(screen.getByRole('textbox', { name: '页面标题' }).closest('article')).toHaveAttribute('data-variant', 'data-only');
    expect(screen.getByDisplayValue('157.5555 元/㎡/月')).toBeInTheDocument();

    // 2. Undo restores previous state, redo reapplies
    fireEvent.click(screen.getByRole('button', { name: '撤销' }));
    expect(screen.getByRole('textbox', { name: '页面标题' }).closest('article')).toHaveAttribute('data-variant', 'photo-left');
    fireEvent.click(screen.getByRole('button', { name: '重做' }));
    expect(screen.getByRole('textbox', { name: '页面标题' }).closest('article')).toHaveAttribute('data-variant', 'data-only');

    // Unsupported additions must not become a preview or mutate the canvas.
    fireEvent.change(screen.getByLabelText('一句话改稿要求'), { target: { value: '加一页讲周边商业配套' } });
    fireEvent.click(screen.getByRole('button', { name: '调整' }));
    expect(await screen.findByText(/现有资料不足以新增这一页/)).toBeVisible();
    expect(screen.queryByRole('region', { name: '改稿预览' })).toBeNull();
    expect(screen.getByText('2 页')).toBeInTheDocument();

    // 4. Switch to comparison slide and remove custom column
    fireEvent.click(screen.getByRole('button', { name: /候选楼宇对比/ }));
    const heading = screen.getByRole('columnheader', { name: /看房备注/ });
    expect(within(heading).queryByRole('button')).toBeNull();
    fireEvent.click(screen.getByText('管理对比项', { selector: 'summary' }));
    fireEvent.click(screen.getByRole('button', { name: '删除列 看房备注' }));
    expect(screen.queryByRole('button', { name: '删除列 看房备注' })).toBeNull();
  });

  it.each([true, false])('手改发生在 AI 返回前为 %s 时，旧预览不可应用', async editWhileWaiting => {
    let resolveRefine!: (result: RefinePitchResult) => void;
    const onRefine = vi.fn<(input: RefinePitchRequest, signal: AbortSignal) => Promise<RefinePitchResult>>(() =>
      new Promise<RefinePitchResult>(resolve => { resolveRefine = resolve; }));
    const onDeckChange = vi.fn();
    render(<PitchStudioV2Preview initialDeck={deck} onRefine={onRefine} onDeckChange={onDeckChange} />);
    const title = screen.getByRole('textbox', { name: '方案标题' });
    const edit = () => {
      fireEvent.change(title, { target: { value: '手改方案标题' } });
      fireEvent.change(screen.getByLabelText('页面标题'), { target: { value: '手改画布标题' } });
    };

    fireEvent.click(screen.getByRole('button', { name: '精简文字' }));
    expect(onRefine).toHaveBeenCalledWith(expect.objectContaining({ deck }), expect.any(AbortSignal));
    if (editWhileWaiting) {
      edit();
      expect(onRefine.mock.calls[0][1].aborted).toBe(true);
    }
    await act(async () => resolveRefine({ deck: { ...deck, title: '过期 AI 稿', slides: [{ ...deck.slides[0], title: '旧画布' }, deck.slides[1]] },
      summary: '已精简', changes: ['调整标题'], mode: 'ai' }));
    if (editWhileWaiting) {
      expect(screen.queryByRole('region', { name: '改稿预览' })).not.toBeInTheDocument();
    } else {
      expect(screen.getByRole('button', { name: '应用改动' })).toBeEnabled();
      edit();
      expect(screen.getByRole('button', { name: '应用改动' })).toBeDisabled();
    }
    expect(screen.getByText('稿件已更新，请重新生成预览')).toBeInTheDocument();
    expect(onDeckChange).toHaveBeenLastCalledWith(expect.objectContaining({ title: '手改方案标题', slides: [
      expect.objectContaining({ title: '手改画布标题' }), deck.slides[1],
    ] }));
  });

  it('跨范围带上场景和最近六轮对话，应用后可一步撤销和重做', async () => {
    const onRefine = vi.fn(async (input: RefinePitchRequest) => drafted(input));
    const privateNote = '会前向票务组确认临时审批窗口';
    const initialDeck = { ...teamDeck, slides: teamDeck.slides.map(slide => ({ ...slide, speakerNotes: privateNote })) };
    const initialRefineHistory = Array.from({ length: 8 }, (_, index) => ({ instruction: `第 ${index + 1} 条要求`,
      summary: index === 7 ? privateNote : '已调整本页。', scope: 'slide' as const, slideId: 'findings', affectedPages: 1 }));
    const saveTurns = vi.fn();
    render(<PitchStudioV2Preview initialDeck={initialDeck} initialRefineHistory={initialRefineHistory}
      onRefineHistoryChange={saveTurns} onRefine={onRefine} />);
    expect(screen.queryByRole('list', { name: '改稿对话' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '改整套' }));
    typeRefine('按管理层口吻精简，手机号：13812345678');
    fireEvent.click(screen.getByRole('button', { name: '调整' }));
    const preview = await screen.findByRole('region', { name: '改稿预览' });
    expect(within(preview).getByText('影响 1 页')).toBeVisible();
    expect(screen.getByRole('textbox', { name: '页面标题' })).toHaveValue('季度成果');
    expect(onRefine.mock.calls[0][0]).toMatchObject({ scenario: 'executive-report', scope: 'deck',
      history: initialRefineHistory.slice(-6).map(({ instruction, summary, scope, slideId }) => ({
        instruction, summary: summary === privateNote ? '已隐藏敏感内容' : summary, scope, slideId,
      })) });
    fireEvent.click(within(preview).getByRole('button', { name: '应用改动' }));
    expect(screen.getByRole('textbox', { name: '页面标题' })).toHaveValue('影响与建议');
    fireEvent.click(screen.getByRole('button', { name: /改稿记录/ }));
    expect(screen.getByRole('list', { name: '改稿对话' })).toHaveTextContent('按管理层口吻精简');
    expect(screen.getByRole('list', { name: '改稿对话' })).not.toHaveTextContent('13812345678');
    expect(JSON.stringify(saveTurns.mock.lastCall)).not.toContain('13812345678');
    expect(JSON.stringify(saveTurns.mock.lastCall)).not.toContain(privateNote);
    fireEvent.click(screen.getByRole('button', { name: '撤销本次改稿' }));
    expect(screen.getByRole('textbox', { name: '页面标题' })).toHaveValue('季度成果');
    expect(screen.getByText('上次改稿已撤销')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '重做' }));
    expect(screen.getByRole('textbox', { name: '页面标题' })).toHaveValue('影响与建议');
    fireEvent.click(screen.getByRole('button', { name: '改当前页' }));
    typeRefine('再简短一点');
    fireEvent.click(screen.getByRole('button', { name: '调整' }));
    await screen.findByRole('region', { name: '改稿预览' });
    const followUp = onRefine.mock.calls[1][0];
    expect(followUp).toMatchObject({ scope: 'slide', activeSlideId: 'findings', instruction: '再简短一点' });
    expect(followUp.history).toHaveLength(6);
    expect(followUp.history?.at(-1)).toMatchObject({ instruction: expect.stringContaining('按管理层口吻精简'), summary: '已精简当前页。' });
    expect(JSON.stringify(followUp.history)).not.toContain('13812345678');
  });

  it('全局撤销最新 AI 改稿后，记录旁快捷撤销不指向前一轮', async () => {
    const onRefine = vi.fn(async (input: RefinePitchRequest) => drafted(input, input.instruction));
    render(<PitchStudioV2Preview initialDeck={teamDeck} onRefine={onRefine} />);
    for (const title of ['第一轮标题', '第二轮标题']) {
      typeRefine(title);
      fireEvent.click(screen.getByRole('button', { name: '调整' }));
      fireEvent.click(await screen.findByRole('button', { name: '应用改动' }));
    }
    fireEvent.click(screen.getByRole('button', { name: '撤销' }));
    expect(screen.getByRole('textbox', { name: '页面标题' })).toHaveValue('第一轮标题');
    expect(screen.getByText('上次改稿已撤销')).toBeVisible();
    expect(screen.queryByRole('button', { name: '撤销本次改稿' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重做' }));
    expect(screen.getByRole('textbox', { name: '页面标题' })).toHaveValue('第二轮标题');
    fireEvent.click(screen.getByRole('button', { name: '撤销本次改稿' }));
    expect(screen.getByRole('textbox', { name: '页面标题' })).toHaveValue('第一轮标题');
  });

  it('取消中止请求，原指令可立刻重试，忽略晚到的旧结果', async () => {
    let complete!: (value: RefinePitchResult) => void;
    const onRefine = vi.fn(async (input: RefinePitchRequest, signal: AbortSignal) => {
      signal.throwIfAborted();
      return drafted(input);
    });
    onRefine.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    render(<PitchStudioV2Preview initialDeck={teamDeck} onRefine={onRefine} />);
    const input = typeRefine('按刚才说的改这页');
    fireEvent.click(screen.getByRole('button', { name: '调整' }));
    fireEvent.click(screen.getByRole('button', { name: '取消改稿' }));
    expect(onRefine.mock.calls[0][1].aborted).toBe(true);
    expect(input).toHaveValue('按刚才说的改这页');
    fireEvent.click(screen.getByRole('button', { name: '调整' }));
    await screen.findByRole('region', { name: '改稿预览' });
    await act(async () => { complete(drafted(onRefine.mock.calls[0][0], '已取消的旧结果')); });
    fireEvent.click(screen.getByRole('button', { name: '应用改动' }));
    expect(screen.getByRole('textbox', { name: '页面标题' })).toHaveValue('影响与建议');
  });

  it('失败和溢出时保留原稿及当前输入', async () => {
    const onRefine = vi.fn(async (input: RefinePitchRequest) => drafted(input, '交付成果与改进机会'.repeat(60)));
    onRefine.mockRejectedValueOnce(new Error('网络中断，请重试。'));
    const onDeckChange = vi.fn();
    render(<PitchStudioV2Preview initialDeck={teamDeck} onRefine={onRefine} onDeckChange={onDeckChange} />);
    const input = typeRefine('改写本页结论');
    fireEvent.click(screen.getByRole('button', { name: '调整' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('网络中断');
    expect(input).toHaveValue('改写本页结论');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('已保留原稿'));
    expect(input).toHaveValue('改写本页结论');
    expect(screen.queryByRole('region', { name: '改稿预览' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '撤销' })).toBeDisabled();
    expect(onDeckChange).toHaveBeenCalledTimes(1);
  });

  it.each(['画布', '分享'])('从%s检查定位缺口，预填并提交准确字段', async source => {
    const onRefine = vi.fn(async (input: RefinePitchRequest) => ({ deck: input.deck, summary: '已收到。', changes: [], mode: 'structured' as const }));
    render(<PitchStudioV2Preview initialDeck={teamDeck} onRefine={onRefine} />);
    if (source === '分享') {
      fireEvent.click(screen.getByText('分享链接', { selector: 'summary' }));
      fireEvent.click(within(screen.getByRole('region', { name: '客户只读分享' })).getByRole('button', { name: '发前检查' }));
    } else {
      fireEvent.click(screen.getByRole('button', { name: '发前检查 · 1 项待补充' }));
    }
    fireEvent.click(screen.getByRole('button', { name: '补充团队负责人 · 姓名' }));
    expect(screen.getByText('分享链接', { selector: 'summary' }).closest('details')).not.toHaveAttribute('open');
    expect(screen.queryByRole('list', { name: '发前检查结果' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '页面标题' })).toHaveValue('项目团队分工');
    const input = screen.getByRole('textbox', { name: '一句话改稿要求' });
    expect(input).toHaveFocus();
    expect(input).toHaveValue('补充「团队负责人 · 姓名」：');
    expect(screen.getByRole('button', { name: '调整' })).toBeDisabled();
    typeRefine('补充「团队负责人 · 姓名」：张三');
    fireEvent.click(screen.getByRole('button', { name: '调整' }));
    await waitFor(() => expect(onRefine).toHaveBeenCalledWith(expect.objectContaining({
      activeSlideId: 'team', scope: 'slide', gapPath: 'members.0.name', instruction: '补充「团队负责人 · 姓名」：张三',
    }), expect.any(AbortSignal)));
  });

  it('换到同名缺口页面时不沿用原页定向文字，选回原缺口恢复已填内容', async () => {
    const onRefine = vi.fn(async (input: RefinePitchRequest) => ({ deck: input.deck, summary: '已收到。', changes: [], mode: 'structured' as const }));
    const roster = teamDeck.slides.find(slide => slide.kind === 'team-roster')!;
    const initialDeck = { ...teamDeck, slides: [...teamDeck.slides, { ...roster, id: 'another-team', title: '另一个项目团队' }] };
    render(<PitchStudioV2Preview initialDeck={initialDeck} onRefine={onRefine} />);
    const pickGap = (pageNumber: number) => {
      fireEvent.click(screen.getByRole('button', { name: '发前检查 · 2 项待补充' }));
      const row = screen.getByText(`第 ${pageNumber} 页 · 团队负责人 · 姓名`).closest('li')!;
      fireEvent.click(within(row).getByRole('button', { name: '补充团队负责人 · 姓名' }));
    };
    pickGap(2);
    const draft = '补充「团队负责人 · 姓名」：张三';
    const input = typeRefine(draft);
    fireEvent.click(screen.getByRole('button', { name: /另一个项目团队/ }));
    expect(input).toHaveValue('');
    expect(screen.getByRole('button', { name: '调整' })).toBeDisabled();
    fireEvent.submit(input.closest('form')!);
    expect(onRefine).not.toHaveBeenCalled();
    pickGap(3);
    expect(input).toHaveValue('补充「团队负责人 · 姓名」：');
    expect(screen.getByRole('button', { name: '调整' })).toBeDisabled();
    pickGap(2);
    expect(input).toHaveValue(draft);
    fireEvent.click(screen.getByRole('button', { name: '改整套' }));
    expect(input).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: '改当前页' }));
    expect(input).toHaveValue(draft);
    fireEvent.click(screen.getByRole('button', { name: '调整' }));
    await waitFor(() => expect(onRefine).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      activeSlideId: 'team', scope: 'slide', gapPath: 'members.0.name', instruction: draft,
    }), expect.any(AbortSignal)));
  });
});

it('probes cloud images at their HTTPS address and reports failure only after the approved local fallback fails', () => {
  const instances: ImageProbe[] = [];
  class ImageProbe {
    src = '';
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() { instances.push(this); }
  }
  vi.stubGlobal('Image', ImageProbe);
  const slide = deck.slides[0];
  if (slide.kind !== 'spotlight') throw new Error('Missing spotlight fixture');
  const src = snapshotMediaPrefix + 'beijing-submarkets/fixture.webp';
  const fallbackSrc = '/pitch-studio/cover-cbd-dawn.webp';
  render(<PitchStudioV2Preview initialDeck={{ ...deck, slides: [{ ...slide, image: { src, fallbackSrc, alt: '商圈' } }] }} />);
  const probe = instances.find(item => item.src === src)!;
  expect(probe).toBeDefined();
  expect(instances.some(item => item.src === '/' + src)).toBe(false);
  act(() => probe.onerror?.());
  expect(probe.src).toBe(fallbackSrc);
  act(() => probe.onload?.());
  expect(screen.queryByText(/有图片无法读取/)).toBeNull();
  act(() => probe.onerror?.());
  expect(screen.getByText(/有图片无法读取/)).toBeInTheDocument();
});
