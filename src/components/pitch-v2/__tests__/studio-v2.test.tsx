import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeLeaseCostModel } from '@/src/lib/pitch-v2/cost-model';
import { createSampleSiteSelectionDeck } from '@/src/lib/pitch-v2/sample-deck';
import { pitchCostWan } from '@/src/lib/pitch-v2/themes';
import { pitchDeckSchema } from '@/src/lib/pitch-v2/types';
import { PitchStudioV2Preview } from '../PitchStudioV2Preview';
import { PitchWorkbench } from '../PitchWorkbench';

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
  it('规划超过 60 秒后停止等待并可再次生成', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(() => new Promise(() => {}));
    vi.stubGlobal('fetch', fetchMock);
    vi.useFakeTimers();
    render(<PitchWorkbench />);
    fireEvent.change(screen.getByLabelText('客户需求'), { target: { value: '为律所拟选址提案。' } });
    fireEvent.click(screen.getByRole('button', { name: '生成大纲' }));
    expect(screen.getByRole('button', { name: '正在查资料、拟大纲…' })).toBeDisabled();
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(screen.getByRole('alert')).toHaveTextContent('请求超时，请稍后重试。');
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

  it('输入中文时保留焦点，切换五套配色和排法后保留标题与正文', async () => {
    const user = userEvent.setup();
    render(<PitchStudioV2Preview initialDeck={createSampleSiteSelectionDeck()} />);
    selectPage('把访客体验与团队协作放在选址首位');
    const slide = within(screen.getByRole('region', { name: '第 3 页' }));
    const title = slide.getByRole('textbox', { name: '页面标题' });
    const body = slide.getByRole('textbox', { name: '要点 1 正文' });
    fireEvent.change(title, { target: { value: '先锁定会谈空间' } });
    body.focus();
    fireEvent.compositionStart(body);
    fireEvent.change(body, { target: { value: '保留两间独立会谈室。' } });
    fireEvent.compositionEnd(body);
    expect(document.activeElement).toBe(body);

    const choices = ['现代清爽灰', '沉稳商务蓝灰', '建筑暖石', '高力墨蓝', '暖纸咨询风'];
    let current = '暖纸咨询风';
    for (const label of choices) {
      await user.click(screen.getByText(current, { selector: 'summary' }));
      const palette = within(screen.getByRole('group', { name: '方案配色' }));
      expect(palette.getAllByRole('button')).toHaveLength(5);
      expect(palette.getByRole('button', { name: current, pressed: true })).toBeTruthy();
      await user.click(palette.getByRole('button', { name: label }));
      expect(screen.getByText(label, { selector: 'summary' })).toBeTruthy();
      current = label;
    }
    const layouts = openLayout();
    expect(layouts.getByRole('button', { name: '左侧主张', pressed: true })).toBeTruthy();
    await user.click(layouts.getByRole('button', { name: '编号卡片' }));
    expect((title as HTMLTextAreaElement).value).toBe('先锁定会谈空间');
    expect((body as HTMLTextAreaElement).value).toBe('保留两间独立会谈室。');
    expect(slide.getByText('01', { selector: 'section span' })).toBeTruthy();
  });

  it('对比自定义列在表格和评分卡片间保留', async () => {
    const user = userEvent.setup();
    render(<PitchStudioV2Preview initialDeck={createSampleSiteSelectionDeck()} />);
    selectPage('四栋候选楼宇');
    const comparison = within(screen.getByRole('region', { name: '第 10 页' }));
    expect(comparison.getByText('首选推荐')).toBeTruthy();
    await user.click(comparison.getByRole('button', { name: '加一列' }));
    expect(document.activeElement).toBe(comparison.getByLabelText('对比项目：新项目'));
    change('对比项目：新项目', '停车配比', comparison);
    change('正大中心 · 停车配比', '1:120', comparison);
    await user.click(openLayout().getByRole('button', { name: '评分卡片' }));
    expect((comparison.getByLabelText('正大中心 · 停车配比') as HTMLTextAreaElement).value).toBe('1:120');
  });

  it('四组页面菜单能添加全部十二种积木并切到新页', () => {
    const sample = createSampleSiteSelectionDeck();
    render(<PitchStudioV2Preview initialDeck={sample} />);
    const names = ['方案封面', '章节扉页', '关键要点', '执行时间轴', '图表洞察', '指标大屏', '决策矩阵', '楼宇精讲',
      '多楼画廊', '候选对比', '成本测算', '自由图文'];
    const directory = within(screen.getByRole('navigation', { name: '切换页面' }));
    expect(directory.getAllByRole('button', { current: 'page' })).toHaveLength(1);
    expect(directory.getAllByRole('listitem')).toHaveLength(13);
    for (const [index, name] of names.entries()) {
      fireEvent.click(screen.getByText('加一页', { selector: 'summary' }));
      const option = screen.getByRole('button', { name });
      fireEvent.click(option);
      const inserted = within(screen.getByRole('region', { name: `第 ${14 + index} 页` }));
      expect((inserted.getByLabelText('页面标题') as HTMLTextAreaElement).value).toBe(name);
      change('页面标题', `新增${name}`, inserted);
      expect(directory.getByRole('button', { name: new RegExp(`新增${name}`), current: 'page' })).toBeTruthy();
    }
    expect(directory.getAllByRole('listitem')).toHaveLength(25);
    expect(screen.queryByLabelText('页面副标题')).toBeNull();
  });

  it('直接换楼图和改评分，切换排法后保留内容与复算结果', async () => {
    const user = userEvent.setup();
    render(<PitchStudioV2Preview initialDeck={createSampleSiteSelectionDeck()} />);
    selectPage('首轮并看两栋');
    change('候选楼宇 1 名称', '首看楼宇');
    const photo = screen.getByLabelText('更换首看楼宇图片');
    await user.click(photo);
    const picker = photo.closest('details')!;
    expect(picker.open).toBe(true);
    await user.click(within(picker).getByRole('button', { name: '办公楼连廊' }));
    await user.click(openLayout().getByRole('button', { name: '突出首选' }));
    expect(screen.getByRole('img', { name: '办公楼连廊' })).toBeTruthy();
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
    expect(pitchDeckSchema.parse(deck).slides).toHaveLength(13);
    expect(deck.slides.find((slide: { kind: string }) => slide.kind === 'cost-model')).toMatchObject({
      assumptions: { areaSqm: area },
      candidates: expect.arrayContaining([expect.objectContaining({ buildingName: '正大中心', rentFreeMonths: 36, fitOutPerSqm: 2000 })]),
    });
  });
});
