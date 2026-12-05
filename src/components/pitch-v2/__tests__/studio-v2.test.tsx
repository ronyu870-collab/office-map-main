import { Buffer } from 'node:buffer';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/src/app/api/intelligence/pitch/v2/export/route';
import { computeLeaseCostModel } from '@/src/lib/pitch-v2/cost-model';
import { createSampleSiteSelectionDeck } from '@/src/lib/pitch-v2/sample-deck';
import { pitchCostWan } from '@/src/lib/pitch-v2/themes';
import { PitchStudioV2Preview } from '../PitchStudioV2Preview';

afterEach(() => {
  cleanup();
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

function post(body: unknown) {
  return POST(new Request('http://localhost/api/intelligence/pitch/v2/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }));
}

describe('方案工作台', () => {
  it('输入中文时保留焦点，切换三套配色和排法后保留标题与正文', async () => {
    const user = userEvent.setup();
    render(<PitchStudioV2Preview initialDeck={createSampleSiteSelectionDeck()} />);
    selectPage('把访客体验与团队协作放在选址首位');
    const slide = within(screen.getByRole('region', { name: '第 2 页' }));
    const title = slide.getByRole('textbox', { name: '页面标题' });
    const body = slide.getByRole('textbox', { name: '要点 1 正文' });
    fireEvent.change(title, { target: { value: '先锁定会谈空间' } });
    body.focus();
    fireEvent.compositionStart(body);
    fireEvent.change(body, { target: { value: '保留两间独立会谈室。' } });
    fireEvent.compositionEnd(body);
    expect(document.activeElement).toBe(body);

    for (const label of ['现代清爽灰', '沉稳商务蓝灰', '暖纸咨询风']) {
      const theme = screen.getByRole('button', { name: label });
      await user.click(theme);
      expect(theme.getAttribute('aria-pressed')).toBe('true');
    }
    await user.click(within(screen.getByRole('group', { name: '排版与下载' })).getByRole('button', { name: '换一种排法' }));
    expect((title as HTMLTextAreaElement).value).toBe('先锁定会谈空间');
    expect((body as HTMLTextAreaElement).value).toBe('保留两间独立会谈室。');
    expect(slide.getByText('01', { selector: 'section span' })).toBeTruthy();
  });

  it('在对比页加自定义列，新增自由图文页并编辑', async () => {
    const user = userEvent.setup();
    render(<PitchStudioV2Preview initialDeck={createSampleSiteSelectionDeck()} />);
    selectPage('四栋候选楼宇');
    const comparison = within(screen.getByRole('region', { name: '第 6 页' }));
    await user.click(comparison.getByRole('button', { name: '加一列' }));
    expect(document.activeElement).toBe(comparison.getByLabelText('对比项目：新项目'));
    change('对比项目：新项目', '停车配比', comparison);
    change('正大中心 · 停车配比', '1:120', comparison);
    await user.click(within(screen.getByRole('group', { name: '排版与下载' })).getByRole('button', { name: '换一种排法' }));
    expect((comparison.getByLabelText('正大中心 · 停车配比') as HTMLTextAreaElement).value).toBe('1:120');

    await user.click(screen.getByText('加一页', { selector: 'summary' }));
    await user.click(screen.getByRole('button', { name: '自由图文' }));
    const inserted = screen.getByRole('region', { name: '第 10 页' });
    fireEvent.change(within(inserted).getByLabelText('页面标题'), { target: { value: '拜访路线记录' } });
    fireEvent.change(within(inserted).getByLabelText('要点 1 正文'), { target: { value: '从国贸站步行。' } });

    const directory = within(screen.getByRole('navigation', { name: '切换页面' }));
    expect(directory.getByRole('button', { name: /拜访路线记录/ }).getAttribute('aria-current')).toBe('page');
    expect((within(inserted).getByLabelText('要点 1 正文') as HTMLTextAreaElement).value).toBe('从国贸站步行。');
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
    const { deck, format } = JSON.parse(request.body);
    expect(format).toBe('pptx');
    expect(deck.slides.find((slide: { kind: string }) => slide.kind === 'cost-model')).toMatchObject({
      assumptions: { areaSqm: area },
      candidates: expect.arrayContaining([expect.objectContaining({ buildingName: '正大中心', rentFreeMonths: 36, fitOutPerSqm: 2000 })]),
    });
  });
});

describe('真实文件导出', () => {
  const sample = createSampleSiteSelectionDeck();
  const deck = { ...sample, slides: sample.slides.filter(slide => slide.kind === 'cost-model') };

  it.each([
    ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'PK'],
    ['pdf', 'application/pdf', '%PDF-'],
  ])('返回可下载的 %s 文件和中文文件名', async (format, mime, signature) => {
    // The Node route reads font bytes as Buffer. Use its typed-array realm in jsdom.
    vi.stubGlobal('Uint8Array', Object.getPrototypeOf(Buffer));
    const response = await post({ deck, format });
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe(mime);
    expect(response.headers.get('Content-Disposition')).toBe(
      `attachment; filename="pitch.${format}"; filename*=UTF-8''${encodeURIComponent(deck.title)}.${format}`,
    );
    expect(new TextDecoder().decode((await response.arrayBuffer()).slice(0, signature.length))).toBe(signature);
  });

  it('对错误格式、无页方案和无效 JSON 返回中文 400', async () => {
    const responses = await Promise.all([
      post({ deck, format: 'docx' }),
      post({ deck: { ...deck, slides: [] }, format: 'pdf' }),
      POST(new Request('http://localhost/api/intelligence/pitch/v2/export', { method: 'POST', body: '{' })),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toMatchObject({ error: expect.stringContaining('方案') });
    }
  });
});
