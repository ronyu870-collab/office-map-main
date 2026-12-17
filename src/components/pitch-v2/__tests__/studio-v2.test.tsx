import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeLeaseCostModel } from '@/src/lib/pitch-v2/cost-model';
import { createSampleSiteSelectionDeck } from '@/src/lib/pitch-v2/sample-deck';
import { pitchSlideImages } from '@/src/lib/pitch-v2/image-source';
import { pitchMediaCatalog } from '@/src/lib/pitch-v2/media-catalog';
import { pitchCostWan } from '@/src/lib/pitch-v2/themes';
import { checkPitchBeforeSend } from '@/src/lib/pitch-v2/executive-critic';
import { presentationPageFromSlide } from '@/src/lib/pitch-v2/presentation';
import { pitchDeckSchema } from '@/src/lib/pitch-v2/types';
import { PITCH_PDF_ATTEMPT_HEADER, PITCH_PDF_JOB_HEADER } from '@/src/lib/pitch-v2/pdf-export-protocol';
import { PitchStudioV2Preview } from '../PitchStudioV2Preview';
import { PitchWorkbench } from '../PitchWorkbench';

vi.mock('@/src/lib/pitch-v2/draft-cloud', async original => ({
  ...await original<typeof import('@/src/lib/pitch-v2/draft-cloud')>(),
  createPitchDraftCloud: () => undefined,
}));

vi.mock('@/src/services/supabaseClient', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'test-session' } } }) } },
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function selectPage(title: string) {
  fireEvent.click(within(screen.getByRole('navigation', { name: '切换页面' })).getByRole('button', {
    name: new RegExp(title),
  }));
}

function change(name: string, value: string, parent: Pick<typeof screen, 'getByLabelText'> = screen) {
  fireEvent.change(parent.getByLabelText(name), { target: { value } });
}

function openLayout() {
  fireEvent.click(screen.getByText('换一种排法', { selector: 'summary' }));
  return within(screen.getByRole('group', { name: '页面排法' }));
}

describe('方案工作台', () => {
  it('规划超过 120 秒后停止等待并可再次生成', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(() => new Promise(() => {}));
    vi.stubGlobal('fetch', fetchMock);
    window.history.replaceState(null, '', '/intelligence/pitch');
    render(<PitchWorkbench userId="timeout-test" />);
    fireEvent.click(await screen.findByRole('button', { name: '新建演示' }));
    const prompt = await screen.findByLabelText('演示需求');
    vi.useFakeTimers();
    fireEvent.change(prompt, { target: { value: '为律所拟选址提案。' } });
    fireEvent.click(screen.getByRole('button', { name: '生成大纲' }));
    expect(screen.getByRole('button', { name: '正在整理大纲…' })).toBeDisabled();
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(screen.getByRole('alert')).toHaveTextContent('生成时间较长，草稿已保留');
    expect(screen.getByRole('button', { name: '生成大纲' })).toBeEnabled();
  });

  it('下载响应体挂起时解除按钮锁定，并在卸载时中止后续下载', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => new Response(new ReadableStream()));
    vi.stubGlobal('fetch', fetchMock);
    vi.useFakeTimers();
    const { unmount } = render(<PitchStudioV2Preview initialDeck={createSampleSiteSelectionDeck()} />);
    fireEvent.click(screen.getByRole('button', { name: '下载 PPT' }));
    expect(screen.getByRole('button', { name: '生成中…' })).toBeDisabled();
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(screen.getByRole('alert')).toHaveTextContent('请求超时，请稍后重试。');
    expect(screen.getByRole('button', { name: '下载 PPT' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '重试' })).toBeEnabled();
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '下载 PDF' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const signal = fetchMock.mock.calls[1][1]?.signal;
    expect(signal?.aborted).toBe(false);
    unmount();
    await act(async () => {});
    expect(signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('PDF 排队超过 60 秒仍可轮询，短时服务故障后继续回收同一任务', async () => {
    let polls = 0;
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (_input, init) => {
      const headers = new Headers(init?.headers);
      expect(headers.get('authorization')).toBe('Bearer test-session');
      if (init?.method === 'GET') {
        expect(headers.get(PITCH_PDF_JOB_HEADER)).toBe('pdf-fixture');
        polls++;
        if (polls === 2) return Response.json({ error: '暂时不可用' }, { status: 503 });
        if (polls >= 28) return Response.json({ state: 'ready', completed: 19, total: 19 });
        return Response.json({ state: 'rendering', completed: 6, total: 19 });
      }
      if (headers.get(PITCH_PDF_JOB_HEADER)) {
        expect(headers.get(PITCH_PDF_JOB_HEADER)).toBe('pdf-fixture');
        return new Response('%PDF-1.7', { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="test.pdf"' } });
      }
      expect(headers.get(PITCH_PDF_ATTEMPT_HEADER)).toMatch(/^[a-f0-9-]{36}$/);
      return Response.json({ job: 'pdf-fixture', state: 'queued', completed: 0, total: 19 }, { status: 202 });
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.useFakeTimers();
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:pdf-fixture');
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    try {
      render(<PitchStudioV2Preview initialDeck={createSampleSiteSelectionDeck()} />);
      fireEvent.click(screen.getByRole('button', { name: '下载 PDF' }));
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(screen.getByText('PDF 正在排队…')).toBeVisible();
      await act(async () => { await vi.advanceTimersByTimeAsync(65_000); });
      expect(screen.getByText('已生成 6 / 19 页…')).toBeVisible();
      expect(click).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(12_000); });
      expect(createUrl).toHaveBeenCalledOnce();
      expect(click).toHaveBeenCalledOnce();
      expect(revokeUrl).toHaveBeenCalledWith('blob:pdf-fixture');
      expect(screen.getByRole('button', { name: '下载 PDF' })).toBeEnabled();
      expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(2);
    } finally {
      createUrl.mockRestore();
      revokeUrl.mockRestore();
      click.mockRestore();
    }
  });

  it('带导航的工作台在导出菜单关闭后仍展示 PDF 排队、页数和下载进度', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ job: 'pdf-fixture', state: 'queued', completed: 0, total: 19 }, { status: 202 }))
      .mockResolvedValueOnce(Response.json({ state: 'rendering', completed: 6, total: 19 }))
      .mockResolvedValueOnce(Response.json({ state: 'ready', completed: 19, total: 19 }))
      .mockImplementationOnce(() => new Promise(() => {}));
    vi.stubGlobal('fetch', fetchMock);
    const { unmount } = render(<PitchStudioV2Preview initialDeck={createSampleSiteSelectionDeck()} navigation={<nav>工作台</nav>} />);
    const menu = screen.getByText('一键导出');
    fireEvent.click(menu);
    fireEvent.click(screen.getByRole('button', { name: 'PDF' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(menu.closest('details')).not.toHaveAttribute('open');
    expect(screen.getByText('PDF 正在排队…')).toBeVisible();
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(screen.getByText('已生成 6 / 19 页…')).toBeVisible();
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(screen.getByText('PDF 已生成，正在下载…')).toBeVisible();
    expect(fetchMock.mock.calls[3][1]?.method).toBe('POST');
    unmount();
    await act(async () => {});
  });

  it('PDF 任务失败后显示重试并发起新的队列任务', async () => {
    const attempts: string[] = [];
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (_input, init) => {
      if (init?.method === 'GET') return Response.json({ state: 'failed', completed: 0, total: 19 });
      attempts.push(new Headers(init?.headers).get(PITCH_PDF_ATTEMPT_HEADER)!);
      return Response.json({ job: 'pdf-fixture', state: 'queued', completed: 0, total: 19 }, { status: 202 });
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.useFakeTimers();
    render(<PitchStudioV2Preview initialDeck={createSampleSiteSelectionDeck()} />);
    fireEvent.click(screen.getByRole('button', { name: '下载 PDF' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(screen.getByRole('alert')).toHaveTextContent('PDF 生成未完成');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(attempts).toHaveLength(2);
    expect(attempts[0]).not.toBe(attempts[1]);
  });

  it('执行摘要输入中文时保留焦点，切换十套配色和排法后保留内容', async () => {
    const user = userEvent.setup();
    render(<PitchStudioV2Preview initialDeck={createSampleSiteSelectionDeck()} />);
    selectPage('首轮推进正大中心');
    const slide = within(screen.getByRole('region', { name: '第 2 页' }));
    const title = slide.getByRole('textbox', { name: '页面标题' });
    const body = slide.getByRole('textbox', { name: '总体判断' });
    fireEvent.change(title, { target: { value: '先锁定会谈空间' } });
    body.focus();
    fireEvent.compositionStart(body);
    fireEvent.change(body, { target: { value: '保留两间独立会谈室。' } });
    fireEvent.compositionEnd(body);
    expect(document.activeElement).toBe(body);

    const choices = ['高力官方深蓝', '雅致墨翠咨询', '投行黑曜陶土', '瑞士石板画册', '暖砂古铜画册'];
    let current = '暖砂古铜画册';
    for (const label of choices) {
      await user.click(screen.getByText(current, { selector: 'summary' }));
      const palette = within(screen.getByRole('group', { name: '方案配色' }));
      expect(palette.getAllByRole('button')).toHaveLength(10);
      expect(palette.getByRole('button', { name: current, pressed: true })).toBeTruthy();
      await user.click(palette.getByRole('button', { name: label }));
      expect(screen.getByText(label, { selector: 'summary' })).toBeTruthy();
      current = label;
    }
    const layouts = openLayout();
    expect(layouts.getByRole('button', { name: '一页决策', pressed: true })).toBeTruthy();
    await user.click(layouts.getByRole('button', { name: '侧重行动' }));
    expect((title as HTMLTextAreaElement).value).toBe('先锁定会谈空间');
    expect((body as HTMLTextAreaElement).value).toBe('保留两间独立会谈室。');
    expect(slide.getByLabelText('行动 1 阶段')).toHaveValue('W1–W2');
  });

  it('封面显示全部版式，双楼画册可编辑参数、切换首选并保留点评', async () => {
    const user = userEvent.setup();
    render(<PitchStudioV2Preview initialDeck={createSampleSiteSelectionDeck()} />);
    const coverLayouts = openLayout();
    expect(coverLayouts.getAllByRole('button')).toHaveLength(8);
    await user.click(coverLayouts.getByRole('button', { name: '居中封面' }));

    selectPage('正大中心优先，望京保留');
    const page = within(screen.getByRole('region', { name: '第 3 页' }));
    change('画册楼宇 3 参数 2 数值', '5.65', page);
    change('画册楼宇 3 核心优势', '确认标准层交付。', page);
    await user.click(page.getByRole('button', { name: '望京浦项中心首选推荐', pressed: false }));
    await user.click(openLayout().getByRole('button', { name: '首选在前' }));
    expect(page.getAllByRole('img')[0]).toHaveAccessibleName('望京科技园区');
    expect(page.getByRole('button', { name: '望京浦项中心首选推荐', pressed: true })).toBeInTheDocument();
    expect(page.getByLabelText('画册楼宇 3 参数 2 数值')).toHaveValue('5.65');
    expect(page.getByLabelText('画册楼宇 3 核心优势')).toHaveValue('确认标准层交付。');
  });

  it('对比自定义列在表格和评分卡片间保留', async () => {
    const user = userEvent.setup();
    render(<PitchStudioV2Preview initialDeck={createSampleSiteSelectionDeck()} />);
    selectPage('三栋候选楼宇');
    const comparison = within(screen.getByRole('region', { name: '第 10 页' }));
    expect(comparison.getByText('首选推荐')).toBeTruthy();
    await user.click(comparison.getByRole('button', { name: '加一列' }));
    expect(document.activeElement).toBe(comparison.getByLabelText('对比项目：新项目'));
    change('对比项目：新项目', '停车配比', comparison);
    change('正大中心 · 停车配比', '1:120', comparison);
    await user.click(openLayout().getByRole('button', { name: '评分卡片' }));
    expect((comparison.getByLabelText('正大中心 · 停车配比') as HTMLTextAreaElement).value).toBe('1:120');
  });

  it('能编辑瀑布变动，并将普通柱图切换为真实圆环占比', async () => {
    const user = userEvent.setup();
    render(<PitchStudioV2Preview initialDeck={createSampleSiteSelectionDeck()} />);
    selectPage('以免租和补贴争取压降');
    await user.click(screen.getByText('编辑图形数据'));
    fireEvent.change(screen.getByRole('spinbutton', { name: '变动 1金额' }), { target: { value: '-72' } });
    expect(screen.getByText('-109 万元')).toBeInTheDocument();

    selectPage('CBD 与望京都有议价空间');
    await user.click(screen.getByText('编辑图表', { selector: 'summary' }));
    const panel = screen.getByText('编辑图表', { selector: 'summary' }).parentElement!;
    await user.selectOptions(within(panel).getByLabelText('图表类型'), 'donut');
    expect(screen.getByRole('img', { name: /^CBD$/ }).querySelector('polygon')).toBeInTheDocument();
  });

  it('四组页面菜单能添加十二种商业模板并切到新页', () => {
    const sample = createSampleSiteSelectionDeck();
    render(<PitchStudioV2Preview initialDeck={sample} />);
    const names = ['方案封面', '方案目录', '关键要点', '执行时间轴', '图表洞察', '楼宇精讲',
      '候选对比', '成本测算', '自由图文', '执行摘要', '租赁成本瀑布', '封底与联系'];
    const directory = within(screen.getByRole('navigation', { name: '切换页面' }));
    expect(directory.getAllByRole('button', { current: 'page' })).toHaveLength(1);
    expect(directory.getAllByRole('listitem')).toHaveLength(19);
    for (const [index, name] of names.entries()) {
      fireEvent.click(screen.getByRole('button', { name: '加一页' }));
      const gallery = screen.getByRole('dialog', { name: '选择页面模板' });
      const option = within(gallery).getByRole('button', { name });
      expect(option.querySelector('svg')).toBeInTheDocument();
      fireEvent.click(option);
      expect(gallery).not.toHaveAttribute('open');
      const inserted = within(screen.getByRole('region', { name: `第 ${20 + index} 页` }));
      expect((inserted.getByLabelText('页面标题') as HTMLTextAreaElement).value).toBe(name);
      if (name === '租赁成本瀑布') expect(inserted.getByLabelText('起点金额')).toHaveValue(1980);
      change('页面标题', `新增${name}`, inserted);
      expect(directory.getByRole('button', { name: new RegExp(`新增${name}`), current: 'page' })).toBeTruthy();
    }
    expect(directory.getAllByRole('listitem')).toHaveLength(19 + names.length);
    expect(screen.queryByLabelText('页面副标题')).toBeNull();
  }, 60_000);

  it('内部汇报的加页菜单提供空白业务版式，不显示办公租赁样例', () => {
    const saved = vi.fn();
    render(<PitchStudioV2Preview initialDeck={{ title: '区域经营汇报', scenario: 'executive-report', themeId: 'colliers-official', slides: [
      { id: 'report', title: '区域经营汇报', kind: 'freeform', variant: 'two-column-story', sections: [{ heading: '已确认', body: '季度培训计划' }] },
    ] }} onDeckChange={saved} />);
    fireEvent.click(screen.getByRole('button', { name: '加一页' }));
    const gallery = within(screen.getByRole('dialog', { name: '选择页面模板' }));
    expect(gallery.queryByText('团队收藏')).toBeNull();
    expect(gallery.queryByRole('button', { name: '租赁成本瀑布' })).toBeNull();
    expect(gallery.queryByRole('button', { name: '多楼画廊' })).toBeNull();
    fireEvent.click(gallery.getByRole('button', { name: '执行摘要' }));
    const deck = saved.mock.lastCall![0];
    expect(deck.scenario).toBe('executive-report');
    expect(deck.slides[1]).toMatchObject({ kind: 'executive-summary', verdict: '—' });
    expect(JSON.stringify(deck.slides[1])).not.toMatch(/国贸|面积|租金|4,200|目标迁入/);
  });

  it('inserts the depicted cloud template with a local fallback and excludes existing deck art', () => {
    const changed = vi.fn();
    const sample = createSampleSiteSelectionDeck();
    render(<PitchStudioV2Preview initialDeck={{ ...sample, scenario: 'site-selection', slides: [sample.slides[0]] }} onDeckChange={changed} />);
    const addCover = () => {
      fireEvent.click(screen.getByRole('button', { name: '加一页' }));
      const gallery = within(screen.getByRole('dialog', { name: '选择页面模板' }));
      const button = gallery.getByRole('button', { name: '方案封面' });
      const src = button.querySelector('img')?.getAttribute('src');
      expect(src).toMatch(/colliers-media-library\/cover-hero\//);
      fireEvent.click(button);
      expect(changed.mock.lastCall?.[0].slides.at(-1).image).toMatchObject({ src, illustrative: true, fallbackSrc: expect.stringMatching(/^\/pitch-studio\//) });
      return src;
    };
    expect(addCover()).not.toBe(addCover());
  });

  it('reserves cover backups for inserted pages and reuses them after the pool runs out', () => {
    const changed = vi.fn();
    const sample = createSampleSiteSelectionDeck();
    const approved = new Set(pitchMediaCatalog.map(photo => photo.src));
    render(<PitchStudioV2Preview initialDeck={sample} onDeckChange={changed} />);
    const insertedUrls = new Set<string>();
    for (let i = 0; i < 7; i++) {
      const before = pitchDeckSchema.parse(changed.mock.lastCall?.[0]);
      const previousBackups = new Set(before.slides.flatMap(pitchSlideImages).flatMap(image => image ? [image.src, image.fallbackSrc] : []));
      const freeBeforeInsert = [...approved].filter(src => !previousBackups.has(src)).length;
      fireEvent.click(screen.getByRole('button', { name: '加一页' }));
      const gallery = within(screen.getByRole('dialog', { name: '选择页面模板' }));
      fireEvent.click(gallery.getByRole('button', { name: '方案封面' }));
      const deck = pitchDeckSchema.parse(changed.mock.lastCall?.[0]);
      const images = pitchSlideImages(deck.slides.at(-1)!);
      expect(images).toHaveLength(1);
      for (const image of images) {
        expect(image?.src).toContain('/colliers-media-library/');
        expect(insertedUrls.has(image!.src)).toBe(false);
        insertedUrls.add(image!.src);
        expect(approved.has(image!.fallbackSrc!)).toBe(true);
      }
      const fresh = images.map(image => image?.fallbackSrc).filter(src => !previousBackups.has(src));
      expect(new Set(fresh).size).toBe(Math.min(1, freeBeforeInsert));
    }
  }, 30_000);

  it('直接换楼图和改评分，切换排法后保留内容与复算结果', async () => {
    const user = userEvent.setup();
    const buildingId = '11111111-1111-4111-8111-111111111111';
    render(<PitchStudioV2Preview initialDeck={createSampleSiteSelectionDeck()}
      candidates={[{id:buildingId,name:'首看楼宇',grade:'A',submarket:'CBD',matchStatus:'pinned',matchReason:'已选择'}]}
      loadBuildingPhotos={async()=>[{id:'lobby',buildingId,buildingName:'首看楼宇',caption:'电梯厅与垂直动线',
        dataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='}]}/>);
    selectPage('首轮并看两栋');
    change('候选楼宇 1 名称', '首看楼宇');
    const photo = screen.getByLabelText('更换首看楼宇图片');
    await user.click(photo);
    const picker = photo.closest('details')!;
    expect(picker.open).toBe(true);
    expect(within(picker).queryByRole('button',{name:'内置图库'})).toBeNull();
    await user.type(within(picker).getByRole('searchbox', { name: '搜索图片' }), '电梯');
    await user.click(within(picker).getByRole('button', { name: '电梯厅与垂直动线' }));
    const image = screen.getByRole('img', { name: '电梯厅与垂直动线' });
    Object.defineProperties(image, { naturalWidth: { value: 200 }, naturalHeight: { value: 300 },
      clientWidth: { value: 200 }, clientHeight: { value: 100 } });
    const frame = image.parentElement!;
    const pointer = { pointerId: 8, isPrimary: true, button: 0, clientX: 40 };
    fireEvent.pointerDown(frame, { ...pointer, clientY: 100 });
    fireEvent.pointerMove(frame, { ...pointer, clientY: 36 });
    fireEvent.pointerUp(frame, { ...pointer, clientY: 36 });
    const featured = openLayout().getByRole('button', { name: '突出首选' });
    expect(featured.querySelector('svg rect')).toBeInTheDocument();
    await user.click(featured);
    expect(screen.getByRole('img', { name: '电梯厅与垂直动线' })).toHaveStyle({ objectPosition: '50% 82%' });
    expect((screen.getByLabelText('候选楼宇 1 名称') as HTMLTextAreaElement).value).toBe('首看楼宇');

    selectPage('正大中心优先，财富金融中心保留交付备选');
    expect(screen.getByText('综合 85.1')).toBeTruthy();
    change('正大中心 · 客户到访得分', '100');
    await user.click(openLayout().getByRole('button', { name: '三项权衡' }));
    change('要点 1 标题', '首轮验证');
    await user.click(openLayout().getByRole('button', { name: '加权评分' }));
    expect((screen.getByLabelText('正大中心 · 客户到访得分') as HTMLInputElement).value).toBe('100');
    expect(screen.getByText('综合 86.8')).toBeTruthy();
    await user.click(openLayout().getByRole('button', { name: '三项权衡' }));
    expect((screen.getByLabelText('要点 1 标题') as HTMLTextAreaElement).value).toBe('首轮验证');
  });

  it('调整面积、候选免租和装修费时复算总价及排名，并提交当前测算下载', async () => {
    const initial = createSampleSiteSelectionDeck();
    const model = initial.slides.find(slide => slide.kind === 'cost-model')!;
    const baseline = computeLeaseCostModel(model.assumptions, model.candidates);
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ error: '稍后重试' }, { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    render(<PitchStudioV2Preview initialDeck={initial} />);
    selectPage('三年期租金与装修总成本');

    const area = model.assumptions.areaSqm * 2;
    change('面积 ㎡', String(area));
    expect(screen.getByText(`望京浦项中心最低，为 ${pitchCostWan(baseline.summary.lowestTotalCost! * 2)} 万元`)).toBeTruthy();
    await userEvent.click(screen.getByText('调整楼宇条款', { selector: 'summary' }));
    change('正大中心 免租 月', '36');
    change('正大中心 装修 元/㎡', '2000');
    const next = computeLeaseCostModel({ ...model.assumptions, areaSqm: area }, model.candidates.map(candidate =>
      candidate.buildingName === '正大中心' ? { ...candidate, rentFreeMonths: 36, fitOutPerSqm: 2000 } : candidate,
    ));
    expect(next.rows[0].buildingName).toBe('正大中心');
    const ranking = within(screen.getByRole('region', { name: '支出与排名' }));
    expect(within(ranking.getAllByRole('row')[1]).getByRole('rowheader').textContent).toMatch(/1正大中心/);
    expect(screen.getByText(`正大中心最低，为 ${pitchCostWan(next.rows[0].totalCost)} 万元`)).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: '下载 PPT' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    const [endpoint, request] = fetchMock.mock.calls[0];
    expect(endpoint).toBe('/api/intelligence/pitch/v2/export');
    expect(request.headers.Authorization).toBe('Bearer test-session');
    const { deck, format } = JSON.parse(request.body);
    expect(format).toBe('pptx');
    expect(pitchDeckSchema.parse(deck).slides).toHaveLength(19);
    expect(deck.slides.find((slide: { kind: string }) => slide.kind === 'cost-model')).toMatchObject({
      assumptions: { areaSqm: area },
      candidates: expect.arrayContaining([expect.objectContaining({ buildingName: '正大中心', rentFreeMonths: 36, fitOutPerSqm: 2000 })]),
    });
  });

  it('手动修改首选楼宇名称后保留指向并能提交下载', async () => {
    const initial = createSampleSiteSelectionDeck();
    const model = initial.slides.find(slide => slide.kind === 'cost-model')!;
    const preferred = model.candidates[0].buildingName;
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ error: '稍后重试' }, { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    render(<PitchStudioV2Preview initialDeck={{ ...initial, slides: [{ ...model, recommendedBuilding: preferred }] }} />);
    await userEvent.click(screen.getByText('调整楼宇条款', { selector: 'summary' }));
    change('测算楼宇 1 名称', ' 正大中心办公楼 ');
    await userEvent.click(screen.getByRole('button', { name: '下载 PPT' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('稍后重试');
    const { deck } = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(pitchDeckSchema.parse(deck).slides[0]).toMatchObject({ recommendedBuilding: '正大中心办公楼',
      candidates: [expect.objectContaining({ buildingName: '正大中心办公楼' }), ...model.candidates.slice(1)],
    });
  });

  it('可分别核对与编辑当前情景和基准，并让画布与下载使用同一口径', async () => {
    const initial = createSampleSiteSelectionDeck();
    const model = initial.slides.find(slide => slide.kind === 'cost-model')!;
    const budget = computeLeaseCostModel(model.assumptions, model.candidates).summary.highestTotalCost! * 1.1;
    const start = { ...model, budget, scenarioAssumptions: { areaSqm: 1200, depositMonths: 0 } };
    const onDeckChange = vi.fn();
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ error: '稍后重试' }, { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    render(<PitchStudioV2Preview initialDeck={{ ...initial, slides: [start] }} onDeckChange={onDeckChange} />);

    const scenario = within(screen.getByRole('group', { name: '当前情景参数' }));
    expect(scenario.getByRole('spinbutton', { name: '面积 ㎡' })).toHaveValue(1200);
    expect(scenario.getByRole('spinbutton', { name: '押金 月' })).toHaveValue(0);
    await userEvent.click(screen.getByText('基准参数', { selector: 'summary' }));
    const basis = within(screen.getByRole('group', { name: '基准参数' }));
    expect(basis.getByRole('spinbutton', { name: '面积 ㎡' })).toHaveValue(model.assumptions.areaSqm);
    change('面积 ㎡', '1900', scenario);
    change('面积 ㎡', '1400', basis);
    expect(scenario.getByRole('spinbutton', { name: '面积 ㎡' })).toHaveValue(1900);
    const canvas = screen.getByRole('region', { name: '第 1 页' });
    expect(canvas).toHaveTextContent('情景假设');
    expect(canvas).toHaveTextContent('1,900 ㎡');
    await userEvent.click(screen.getByRole('button', { name: '下载 PPT' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('稍后重试');
    const edited = pitchDeckSchema.parse(JSON.parse(fetchMock.mock.calls[0][1].body).deck);
    expect(edited.slides[0]).toMatchObject({ assumptions: { areaSqm: 1400 }, scenarioAssumptions: { areaSqm: 1900, depositMonths: 0 } });
    const exported = presentationPageFromSlide(edited, 0);
    expect(exported.marks.some(mark => mark.kind === 'text' && /1,900 ㎡/.test(mark.text))).toBe(true);
    expect(checkPitchBeforeSend(edited).some(issue => /超预算/.test(issue.message))).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: '恢复基准' }));
    expect(screen.getByRole('spinbutton', { name: '面积 ㎡' })).toHaveValue(1400);
    const reset = pitchDeckSchema.parse(onDeckChange.mock.lastCall?.[0]);
    expect(reset.slides[0]).not.toHaveProperty('scenarioAssumptions', expect.any(Object));
    expect(checkPitchBeforeSend(reset).some(issue => /超预算/.test(issue.message))).toBe(false);
  });

  it('面积输入框随撤销重做同步，输入过程中可暂时清空', () => {
    const onDeckChange = vi.fn();
    render(<PitchStudioV2Preview initialDeck={createSampleSiteSelectionDeck()} onDeckChange={onDeckChange} />);
    selectPage('三年期租金与装修总成本');
    const area = screen.getByRole('spinbutton', { name: '面积 ㎡' });
    expect(area).toHaveValue(1500);
    fireEvent.change(area, { target: { value: '' } });
    expect(area).toHaveValue(null);
    expect(onDeckChange).toHaveBeenCalledTimes(1);
    fireEvent.change(area, { target: { value: '8888' } });
    expect(area).toHaveValue(8888);
    fireEvent.click(screen.getByRole('button', { name: '撤销' }));
    expect(area).toHaveValue(1500);
    fireEvent.click(screen.getByRole('button', { name: '重做' }));
    expect(area).toHaveValue(8888);
  });
});
