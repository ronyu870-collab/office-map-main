import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPitchPreset, createSampleSiteSelectionDeck } from '@/src/lib/pitch-v2/sample-deck';
import { teamCapacityError, teamSourceError, teamSlideSkeleton } from '@/src/lib/pitch-v2/team-slides';
import { pitchInterviewRequestSchema, runPitchInterview } from '@/src/lib/pitch-v2/interview';
import type { PitchDeck, PitchSlide } from '@/src/lib/pitch-v2/types';
import { PitchWorkbench } from '../PitchWorkbench';
import { PitchStudioV2Preview } from '../PitchStudioV2Preview';
import { pitchDownload, pitchHeaders, pitchRequest } from '../client';

vi.mock('../client', async original => ({
  ...await original<typeof import('../client')>(),
  pitchHeaders: vi.fn(),
  pitchDownload: vi.fn(),
  pitchRequest: vi.fn(),
}));

beforeEach(() => { window.history.replaceState(null, '', '/intelligence/pitch'); localStorage.clear(); sessionStorage.clear(); vi.stubGlobal('indexedDB', undefined); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

it('从需求框放入文本、删除胶囊，出稿请求只包含提取字段和公开需求', async () => {
  vi.mocked(pitchRequest).mockImplementation(async (path, body) => {
    if (path === 'interview') return await runPitchInterview(pitchInterviewRequestSchema.parse(body), {}) as never;
    throw new Error('测试已捕获请求');
  });
  render(<PitchWorkbench userId="batch32" />);
  fireEvent.click(await screen.findByRole('button', { name: '新建演示' }));
  const field = await screen.findByRole('textbox', { name: '演示需求' });
  fireEvent.change(field, { target: { value: '为望京做办公选址\n内部底线 919191' } });
  expect(screen.getByRole('button', { name: '添加或拖入资料' })).toBeVisible();
  const receipt = screen.getByText('已遮蔽 1 处敏感信息').closest('details')!;
  fireEvent.click(within(receipt).getByText('已遮蔽 1 处敏感信息'));
  expect(receipt).toHaveTextContent('第 2 行');
  expect(receipt).not.toHaveTextContent('919191');
  const file = (name: string, source: string) => {
    const bytes = new TextEncoder().encode(source);
    return Object.assign(new File([source], name, { type: 'text/plain' }), { arrayBuffer: async () => bytes.buffer });
  };
  fireEvent.drop(field, { dataTransfer: { files: [file('我的微信转发.txt', '望京办公面积 1800 ㎡\n内部备注 712712')] } });
  expect(await screen.findByRole('button', { name: '移除资料 我的微信转发.txt' })).toBeVisible();
  fireEvent.change(screen.getByLabelText('选择资料'), { target: { files: [file('过期报价.txt', '预算 11 万元')] } });
  fireEvent.click(await screen.findByRole('button', { name: '移除资料 过期报价.txt' }));
  fireEvent.click(screen.getByRole('button', { name: '查看蓝图' }));
  await waitFor(() => expect(screen.getByRole('button', { name: '跳过直接生成' })).toBeVisible());
  fireEvent.click(screen.getByRole('button', { name: '查看蓝图' }));
  await waitFor(() => expect(vi.mocked(pitchRequest).mock.lastCall?.[0]).toBe('plan'));
  expect(vi.mocked(pitchRequest).mock.lastCall).toMatchObject(['plan', {
    prompt: '为望京做办公选址\n〔已遮蔽〕', privateBrief: true, briefMaterial: { areaSqm: 1800, markets: ['望京-酒仙桥'] },
  }, expect.any(AbortSignal)]);
  expect(JSON.stringify(vi.mocked(pitchRequest).mock.lastCall)).not.toMatch(/919191|712712|过期报价|110000/);
});

it('底部与分享入口共用本地检查，修补写入撤销历史', () => {
  const source = createSampleSiteSelectionDeck();
  render(<PitchStudioV2Preview initialDeck={{ ...source, slides: [{
    kind: 'location-schematic', variant: 'transit', id: 'map', title: '通勤便利',
    properties: [], routes: [], commutes: [], insights: [{ heading: '地铁', body: '附近有多个车站' }],
  }] }} />);
  fireEvent.click(within(screen.getByLabelText('常用改稿指令')).getByRole('button', { name: '发前检查' }));
  const list = screen.getByRole('list', { name: '发前检查结果' });
  const issue = within(list).getByText('交通结论缺少实测步行或通勤时长').closest('li')!;
  fireEvent.click(within(issue).getByRole('button', { name: '一键修复' }));
  expect(screen.getByRole('textbox', { name: '页面标题' })).toHaveValue('通勤便利');
  const preview = screen.getByRole('region', { name: '修补预览' });
  expect(within(preview).getByRole('article', { name: '通勤便利' })).toHaveTextContent('通勤暂不纳入排序');
  fireEvent.click(within(preview).getByRole('button', { name: '应用改动' }));
  expect(screen.getByDisplayValue(/通勤暂不纳入排序/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '撤销' }));
  expect(screen.queryByDisplayValue(/通勤暂不纳入排序/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '重做' }));
  expect(screen.getByDisplayValue(/通勤暂不纳入排序/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '撤销' }));

  fireEvent.click(screen.getByText('分享链接', { selector: 'summary' }));
  const share = screen.getByRole('region', { name: '客户只读分享' });
  fireEvent.click(within(share).getByRole('button', { name: '发前检查' }));
  expect(within(share).getByText('交通结论缺少实测步行或通勤时长')).toBeVisible();
  expect(pitchRequest).not.toHaveBeenCalled();
});

it('通用稿可选无讲稿副本，绑定来源的稿件不能通过该入口导出', () => {
  const source = createSampleSiteSelectionDeck();
  const deck = { ...source, title: '商务汇报', scenario: 'general-document' as const, slides: [source.slides[0]] };
  const { rerender } = render(<PitchStudioV2Preview initialDeck={deck} />);
  fireEvent.click(screen.getByText('分享链接', { selector: 'summary' }));
  expect(screen.getByRole('button', { name: '对客 PPT' })).toBeVisible();
  expect(screen.getByRole('button', { name: '对客 PDF' })).toBeVisible();
  rerender(<PitchStudioV2Preview key="bound" initialDeck={{ ...deck, restrictedSource: true }} />);
  fireEvent.click(screen.getByText('分享链接', { selector: 'summary' }));
  expect(screen.queryByText('对客 PPT')).not.toBeInTheDocument();
  expect(screen.queryByText('对客 PDF')).not.toBeInTheDocument();
});

it('离线团队收藏可重新打开、插入和删除，原备注不随副本流出', async () => {
  const sample = createSampleSiteSelectionDeck();
  const source = sample.slides.find(slide => slide.kind === 'cover')!;
  const deck = { ...sample, slides: [{ ...source, title: '客户稿首页', speakerNotes: 'SECRET-NOTES-901' }] };
  const changed = vi.fn();
  const view = render(<PitchStudioV2Preview initialDeck={deck} onDeckChange={changed} />);
  const add = () => fireEvent.click(screen.getByRole('button', { name: '加一页' }));
  const team = () => within(screen.getByText('团队收藏').closest('section')!);
  add();
  expect(team().getAllByRole('button')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: '关闭模板画廊' }));
  fireEvent.click(screen.getAllByRole('button', { name: '收藏到团队页' })[0]);
  await screen.findByText('已存本机');
  expect(localStorage.getItem('pitch-v2-team-slides:preview')).not.toMatch(/SECRET-NOTES-901|客户稿首页/);

  view.unmount();
  render(<PitchStudioV2Preview initialDeck={deck} onDeckChange={changed} />);
  add();
  const search = team().getByRole('searchbox', { name: '搜索团队收藏' });
  fireEvent.change(search, { target: { value: '没有这种版式' } });
  expect(team().queryByRole('button', { name: '方案封面' })).toBeNull();
  fireEvent.click(team().getByRole('button', { name: '无匹配，清除筛选' }));
  const insertion = team().getByRole('button', { name: '方案封面' });
  expect(insertion.querySelector('[data-thumbnail]')).not.toBeNull();
  fireEvent.click(insertion);
  expect(changed.mock.lastCall![0].slides).toHaveLength(2);
  expect(changed.mock.lastCall![0].slides[1].speakerNotes).toBeUndefined();
  add();
  fireEvent.click(team().getByRole('button', { name: '删除收藏 方案封面' }));
  expect(team().queryByRole('button', { name: '方案封面' })).toBeNull();
  expect(team().getAllByRole('button')).toHaveLength(2);
});

it('联机收藏只发送干净的单页，团队服务器拒绝后无需创建本机副本', async () => {
  const source = createSampleSiteSelectionDeck();
  vi.mocked(pitchHeaders).mockResolvedValue({ Authorization: 'Bearer fixture' });
  const fetchMock = vi.fn(async () => Response.json({ error: '没有团队收藏权限' }, { status: 403 }));
  vi.stubGlobal('fetch', fetchMock);
  const deck = { ...source, slides: [{ ...source.slides[0], speakerNotes: 'DO-NOT-SEND-121' }] };
  render(<PitchStudioV2Preview initialDeck={deck} teamAccount="owner" />);
  fireEvent.click(screen.getAllByRole('button', { name: '收藏到团队页' })[0]);
  await screen.findByText('没有团队收藏权限');
  expect(JSON.stringify(fetchMock.mock.lastCall)).not.toMatch(/DO-NOT-SEND-121|clientLogo|speakerNotes/);
  expect(localStorage.getItem('pitch-v2-team-slides:owner')).toBeNull();
});

it('受限提案在发送请求前拒绝收藏，联机到达上限时原样显示提示', async () => {
  const sample = createSampleSiteSelectionDeck();
  const deck = { ...sample, slides: sample.slides.slice(0, 1) };
  vi.mocked(pitchHeaders).mockResolvedValue({ Authorization: 'Bearer fixture' });
  const fetchMock = vi.fn(async () => Response.json({ error: teamCapacityError }, { status: 409 }));
  vi.stubGlobal('fetch', fetchMock);
  const restricted = render(<PitchStudioV2Preview initialDeck={{ ...deck, restrictedSource: true }} teamAccount="owner" />);
  fireEvent.click(screen.getAllByRole('button', { name: '收藏到团队页' })[0]);
  expect(await screen.findByText(teamSourceError)).toBeVisible();
  expect(fetchMock).not.toHaveBeenCalled();
  restricted.unmount();

  render(<PitchStudioV2Preview initialDeck={deck} teamAccount="owner" />);
  fireEvent.click(screen.getAllByRole('button', { name: '收藏到团队页' })[0]);
  expect(await screen.findByText(teamCapacityError)).toBeVisible();
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(localStorage.getItem('pitch-v2-team-slides:owner')).toBeNull();
});

it('团队收藏超时后解除等待，重试沿用同一请求编号', async () => {
  vi.useFakeTimers();
  const sample = createSampleSiteSelectionDeck();
  vi.mocked(pitchHeaders).mockResolvedValue({ Authorization: 'Bearer fixture' });
  const fetchMock = vi.fn((_url: string, init: RequestInit): Promise<Response> => {
    const { id, slide } = JSON.parse(String(init.body));
    return fetchMock.mock.calls.length === 1 ? new Promise<Response>(() => {})
      : Promise.resolve(Response.json({ id, slide, canDelete: true }));
  });
  vi.stubGlobal('fetch', fetchMock);
  render(<PitchStudioV2Preview initialDeck={{ ...sample, slides: sample.slides.slice(0, 1) }} teamAccount="owner" />);
  const favorite = screen.getAllByRole('button', { name: '收藏到团队页' })[0];
  fireEvent.click(favorite);
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(screen.getByText('请求超时，请稍后重试。')).toBeVisible();
  expect(fetchMock.mock.calls[0][1].signal?.aborted).toBe(true);
  expect(favorite).toBeEnabled();
  expect(localStorage.getItem('pitch-v2-team-slides:owner')).toBeNull();
  await act(async () => { fireEvent.click(favorite); });
  expect(screen.getByText('已收藏')).toBeVisible();
  expect(fetchMock.mock.calls[1][1].body).toBe(fetchMock.mock.calls[0][1].body);
});

it('旧区位页只复用地图版式，不带入坐标与原文', async () => {
  const sample = createSampleSiteSelectionDeck();
  const map: PitchSlide = { id: 'team-template', kind: 'location-schematic', variant: 'transit', title: '原版通勤图',
    properties: [{ name: '收藏楼宇', lat: 39.92, lng: 116.46, x: 50, y: 50 }],
    routes: [{ name: '收藏线路', points: [{ x: 20, y: 40 }, { x: 40, y: 60 }] }],
    commutes: [{ label: '接驳', value: '25 分钟' }], insights: [{ heading: '接驳', body: '从东门出发' }], sourceNote: '公开轨道图实地核对' };
  localStorage.setItem('pitch-v2-team-slides:preview', JSON.stringify([{ id: crypto.randomUUID(), slide: map, canDelete: true }]));
  const changed = vi.fn();
  render(<PitchStudioV2Preview initialDeck={{ ...sample, slides: sample.slides.slice(0, 1) }} onDeckChange={changed}
    candidates={[{ id: 'new', name: '本轮新楼', submarket: '海淀', lat: 39.98, lng: 116.31, matchStatus: 'matched', matchReason: '本轮候选' }]} />);
  fireEvent.click(screen.getByRole('button', { name: '加一页' }));
  fireEvent.click(await within(screen.getByText('团队收藏').closest('section')!).findByRole('button', { name: '区位交通核验' }));
  expect(JSON.stringify(changed.mock.lastCall?.[0].slides[1])).not.toMatch(/原版通勤图|收藏楼宇|39.92|116.46|收藏线路|25 分钟|从东门出发|公开轨道图/);
  expect(changed.mock.lastCall?.[0].slides[1]).toEqual({ ...teamSlideSkeleton(map), id: expect.not.stringMatching(/^team-template$/) });
});

it('内部稿只允许插入中性团队页，下载请求不带旧来源', async () => {
  const source: PitchSlide = {
    id: 'team-template', kind: 'freeform', variant: 'two-column-story', title: '交付核对清单',
    sections: [{ heading: '验收', body: '完成交付前核对签收记录' }],
  };
  const item = (slide: unknown) => ({ id: crypto.randomUUID(), canDelete: true, slide });
  const oldMarket = { ...source, title: '旧季度表', sourceNote: '高力正式季度统计 · 2026-Q3' };
  const oldRecord = { ...source, title: '旧记录', sourceRecordId: crypto.randomUUID() };
  const olderRaw = { ...source, title: '旧交接副本', handoffEvidence: true };
  const commercialCopy = { ...source, title: '客户沟通页', sections: [{ heading: '成本', body: '核对独立业主报价与免租期' }] };
  const sample = createSampleSiteSelectionDeck();
  const comparison = sample.slides.find(slide => slide.kind === 'comparison')!;
  const teamRows = [item(oldMarket), item(oldRecord), item(olderRaw), item(commercialCopy), item(comparison), item(source)];
  const scenario = 'project-review' as const;
  const deck: PitchDeck = { title: '交付复盘', scenario, themeId: 'colliers-official', slides: [{ ...source, id: 'report', title: '交付复盘' }] };
  const preset = createPitchPreset('law-firm').plan;
  const plan = { ...preset, scenario, candidates: [], slides: [{ id: 'report', title: '交付复盘', purpose: '复盘',
    kind: 'freeform' as const, variant: 'two-column-story' }] };
  const changed = vi.fn();
  vi.mocked(pitchHeaders).mockResolvedValue({ Authorization: 'Bearer fixture' });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: teamRows })));
  vi.mocked(pitchDownload).mockResolvedValue({ blob: new Blob(['fixture']), disposition: 'attachment' });
  const makeUrl = vi.fn(() => 'blob:team-test');
  vi.stubGlobal('URL', class extends URL { static createObjectURL = makeUrl; static revokeObjectURL = vi.fn(); });
  const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  try {
    render(<PitchStudioV2Preview initialDeck={deck} downloadPlan={plan} onDeckChange={changed} teamAccount="owner" />);
    fireEvent.click(screen.getByRole('button', { name: '加一页' }));
    const safe = await screen.findByRole('button', { name: '自由图文' });
    const team = within(screen.getByText('团队收藏').closest('section')!);
    for (const title of [oldMarket.title, oldRecord.title, olderRaw.title, commercialCopy.title, comparison.title]) {
      expect(team.queryByRole('button', { name: title })).toBeNull();
    }
    fireEvent.click(safe);
    const saved = changed.mock.lastCall![0] as PitchDeck;
    expect(saved.slides).toHaveLength(2);
    expect(JSON.stringify(saved.slides[1])).not.toMatch(/交付核对清单|独立业主报价|签收记录/);
    expect(saved.slides[1]).toEqual({ ...teamSlideSkeleton(source), id: expect.not.stringMatching(/^team-template$/) });
    fireEvent.click(screen.getByRole('button', { name: '下载 PPT' }));
    await waitFor(() => expect(clicked).toHaveBeenCalledOnce());
    expect(pitchDownload).toHaveBeenCalledWith('download', { deck: saved, format: 'pptx', plan }, expect.any(AbortSignal));
  } finally { clicked.mockRestore(); }
});

it('离线收藏可主动同步，网络请求和本机缓存都没有原稿私有数据', async () => {
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const sample = createSampleSiteSelectionDeck();
  const deck = { ...sample, scenario: 'site-selection' as const, slides: [{ ...sample.slides[0],
    title: '海燕集团财务决策', recommendation: '签约金额712345万元', speakerNotes: '绝不共享原稿' }] };
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const { id, slide } = JSON.parse(String(init.body));
    return Response.json({ id, slide, canDelete: true });
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.mocked(pitchHeaders).mockResolvedValue({ Authorization: 'Bearer fixture' });
  try {
    render(<PitchStudioV2Preview initialDeck={deck} teamAccount="owner" />);
    fireEvent.click(screen.getAllByRole('button', { name: '收藏到团队页' })[0]);
    await screen.findByText('已存本机');
    const cached = localStorage.getItem('pitch-v2-team-slides:owner')!;
    expect(cached).not.toMatch(/海燕集团|712345|绝不共享原稿/);
    fireEvent.click(screen.getByRole('button', { name: '加一页' }));
    const sync = await screen.findByRole('button', { name: '同步到团队' });
    expect(fetchMock).not.toHaveBeenCalled();
    online.mockReturnValue(true);
    fireEvent.click(sync);
    await waitFor(() => expect(localStorage.getItem('pitch-v2-team-slides:owner')).toBe('[]'));
    expect(fetchMock).toHaveBeenCalledOnce();
    const body = String(fetchMock.mock.calls[0][1].body);
    expect(body).not.toMatch(/海燕集团|712345|绝不共享原稿/);
    expect(JSON.parse(body)).toMatchObject({ id: JSON.parse(cached)[0].id, slide: { title: '方案封面' },
      scenario: 'site-selection', tags: expect.arrayContaining(['cost', 'decision']) });
    expect(screen.queryByRole('button', { name: '同步到团队' })).toBeNull();
  } finally { online.mockRestore(); }
});
