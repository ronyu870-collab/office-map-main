import { mediaSnapshot } from '@/src/lib/media-library/catalog';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPitchDraftStore } from '@/src/lib/pitch-v2/draft-store';
import { createPitchDraftCloud, type PitchDraftCloud } from '@/src/lib/pitch-v2/draft-cloud';
import { createPitchPreset, createSampleSiteSelectionDeck, pitchPresets } from '@/src/lib/pitch-v2/sample-deck';
import { PitchWorkbench } from '../PitchWorkbench';
import { publicationView } from '@/src/lib/quarterly-research/readingView';
import { projectQuarterlyChart } from '@/src/lib/pitch-v2/quarterly-chart';
import { interviewQuestion } from '@/src/lib/pitch-v2/interview-questions';
import { pitchRequest } from '../client';

vi.mock('../client', async original => ({
  ...await original<typeof import('../client')>(),
  pitchRequest: vi.fn(),
}));
vi.mock('@/src/lib/pitch-v2/draft-cloud', async original => ({
  ...await original<typeof import('@/src/lib/pitch-v2/draft-cloud')>(),
  createPitchDraftCloud: vi.fn(),
}));

beforeEach(() => { vi.mocked(pitchRequest).mockReset(); vi.mocked(createPitchDraftCloud).mockReset(); window.history.replaceState(null, '', '/intelligence/pitch'); localStorage.clear(); sessionStorage.clear(); vi.stubGlobal('indexedDB', undefined); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function choosePreset(scenario: typeof pitchPresets[number]['scenario'], title: string) {
  const item = pitchPresets.find(entry => entry.title===title && entry.scenario===scenario)!;
  const {plan, deck} = createPitchPreset(item.id,undefined,undefined,mediaSnapshot);
  vi.mocked(pitchRequest).mockImplementation(async (path, body) => {
    if (path==='plan') return plan;
    if (path==='generate-slide') return {...deck,slides:[deck.slides[(body as {index:number}).index]]};
    throw Error(path);
  });
  await waitFor(()=>expect(screen.getByRole('textbox',{name:'演示需求'})).toBeEnabled());
  fireEvent.change(screen.getByRole('textbox',{name:'演示需求'}),{target:{value:title}});
  fireEvent.click(screen.getByRole('button',{name:'生成大纲'}));
  fireEvent.click(await screen.findByRole('button',{name:'生成 PPT'}));
  await screen.findByRole('group',{name:'编辑工具'},{timeout:8000});
}

it('先打开本地首页，再恢复跨设备链接中的较早草稿', async () => {
  const id = 'shared-device-older';
  const updated_at = new Date(0).toISOString();
  const metadata = { draft_id: id, revision: 1, updated_at };
  const index = { organizationId: 'org-test',
    items: [...Array.from({ length: 20 }, (_, index) => ({ draft_id: `recent-${index}`, revision: 1, updated_at })), metadata] };
  let finishList!: (result: typeof index) => void;
  const cloud: PitchDraftCloud = {
    list: () => new Promise(resolve => { finishList = resolve; }),
    read: vi.fn<PitchDraftCloud['read']>(async draftId => draftId === id ? { ...metadata,
      payload: { id, title: '另一设备的演示', prompt: '跨设备恢复的原始想法', step: 'brief',
        scenario: 'project-review', slideCount: 0, updatedAt: 0 } } : null),
    write: vi.fn(),
  };
  vi.mocked(createPitchDraftCloud).mockReturnValue(cloud);
  window.history.replaceState(null, '', '/intelligence/pitch?draft=' + id);
  render(<PitchWorkbench userId="owner" />);
  await screen.findByRole('heading', { name: '近期草稿' });
  expect(new URLSearchParams(location.search).get('draft')).toBe(id);
  await act(async () => finishList(index));
  expect(await screen.findByRole('textbox', { name: '演示需求' })).toHaveValue('跨设备恢复的原始想法');
  expect(cloud.read).toHaveBeenCalledWith(id, 'org-test');
  expect(cloud.write).not.toHaveBeenCalled();
});

type CloudItem = NonNullable<Awaited<ReturnType<PitchDraftCloud['read']>>>;
const cloudOrg = 'org-test';
const cloudDraft: CloudItem = {
  draft_id: 'linked-cloud-draft', revision: 1, updated_at: new Date(1).toISOString(),
  payload: { id: 'linked-cloud-draft', title: '云端初稿', prompt: '本机缓存内容', step: 'brief',
    scenario: 'project-review', slideCount: 0, updatedAt: 1 },
};

function cloudFixture(initial: CloudItem[] = [cloudDraft]) {
  return {
    list: vi.fn<PitchDraftCloud['list']>().mockResolvedValue({ organizationId: cloudOrg, items: initial }),
    read: vi.fn<PitchDraftCloud['read']>(async id => initial.find(item => item.draft_id === id) ?? null),
    write: vi.fn<PitchDraftCloud['write']>(async ({ id, revision }) => ({ id, revision: revision + 1 })),
  };
}

async function cacheCloudVersion(previous: CloudItem, latest: CloudItem) {
  const cloud = cloudFixture([previous]);
  const store = createPitchDraftStore('owner', cloud);
  await store.syncCloud();
  const response = Promise.withResolvers<CloudItem>();
  cloud.list.mockResolvedValue({ organizationId: cloudOrg, items: [latest] });
  cloud.read.mockImplementation(() => response.promise);
  vi.mocked(createPitchDraftCloud).mockReturnValue(cloud);
  window.history.replaceState(null, '', '/intelligence/pitch?draft=' + previous.draft_id);
  return { cloud, response };
}

it('旧成稿先读缓存，未编辑时应用云端新版，后续写入使用新版基准', async () => {
  const { plan, deck } = createPitchPreset('law-firm');
  const previous: CloudItem = { ...cloudDraft, payload: { ...cloudDraft.payload, step: 'deck',
    plan, generatedFrom: plan, deck: { ...deck, scenario: undefined, title: '本机成稿' }, slideCount: deck.slides.length } };
  const latest = { ...previous, revision: 2, payload: { ...previous.payload, deck: { ...deck, title: '另一台设备的新成稿' } } };
  const { cloud, response } = await cacheCloudVersion(previous, latest);
  render(<PitchWorkbench userId="owner" />);
  const cachedTitle = await screen.findByRole('textbox', { name: '方案标题' });
  expect(cachedTitle).toHaveValue('本机成稿');
  fireEvent.click(cachedTitle);
  expect(cloud.write).not.toHaveBeenCalled();
  await act(async () => response.resolve(latest));
  await waitFor(() => expect(screen.getByRole('textbox', { name: '方案标题' })).toHaveValue('另一台设备的新成稿'));
  fireEvent.change(screen.getByRole('textbox', { name: '方案标题' }), { target: { value: '基于新成稿微调' } });
  await waitFor(() => expect(cloud.write).toHaveBeenCalledWith(expect.objectContaining({ revision: 2,
    draft: expect.objectContaining({ title: '基于新成稿微调' }) })), { timeout: 2000 });
});

it('云回读晚于本机动笔时保留输入和原版基准，避免覆盖另一台设备', async () => {
  const latest = { ...cloudDraft, revision: 2, payload: { ...cloudDraft.payload, prompt: '另一台设备的新内容' } };
  const { cloud, response } = await cacheCloudVersion(cloudDraft, latest);
  render(<PitchWorkbench userId="owner" />);
  const input = await screen.findByRole('textbox', { name: '演示需求' });
  expect(input).toHaveValue('本机缓存内容');
  fireEvent.change(input, { target: { value: '本机开始编辑' } });
  await act(async () => response.resolve(latest));
  expect(input).toHaveValue('本机开始编辑');
  expect(await screen.findByText(/草稿在另一设备已更新/, undefined, { timeout: 2000 })).toBeVisible();
  expect(cloud.write).not.toHaveBeenCalled();
  expect((await createPitchDraftStore('owner').loadDraft(cloudDraft.draft_id))?.prompt).toBe('本机开始编辑');
});

it('云端新版晚到时保留成稿内尚未发送的一句话改稿要求', async () => {
  const { plan, deck } = createPitchPreset('law-firm');
  const previous: CloudItem = { ...cloudDraft, payload: { ...cloudDraft.payload, step: 'deck',
    plan, generatedFrom: plan, deck: { ...deck, title: '编辑中的成稿' }, slideCount: deck.slides.length } };
  const latest = { ...previous, revision: 2, payload: { ...previous.payload, deck: { ...deck, title: '云端新版' } } };
  const { cloud, response } = await cacheCloudVersion(previous, latest);
  render(<PitchWorkbench userId="owner" />);
  const refine = await screen.findByRole('textbox', { name: '一句话改稿要求' });
  fireEvent.change(refine, { target: { value: '尚未发送的构思' } });
  await act(async () => response.resolve(latest));
  await waitFor(async () => expect((await createPitchDraftStore('owner').loadDraft(previous.draft_id))?.deck?.title).toBe('云端新版'));
  expect(screen.getByRole('textbox', { name: '一句话改稿要求' })).toHaveValue('尚未发送的构思');
  expect(screen.getByRole('textbox', { name: '方案标题' })).toHaveValue('编辑中的成稿');
  expect(cloud.write).not.toHaveBeenCalled();
});

it('云详情晚到后不抢占用户已打开的新演示', async () => {
  const cloud = cloudFixture([]);
  const response = Promise.withResolvers<CloudItem>();
  cloud.read.mockImplementation(() => response.promise);
  vi.mocked(createPitchDraftCloud).mockReturnValue(cloud);
  window.history.replaceState(null, '', '/intelligence/pitch?draft=' + cloudDraft.draft_id);
  render(<PitchWorkbench userId="owner" />);
  await waitFor(() => expect(cloud.read).toHaveBeenCalledWith(cloudDraft.draft_id, cloudOrg));
  fireEvent.click(screen.getByRole('button', { name: '新建演示' }));
  expect(await screen.findByRole('textbox', { name: '演示需求' })).toHaveValue('');
  await act(async () => response.resolve(cloudDraft));
  expect(screen.getByRole('textbox', { name: '演示需求' })).toHaveValue('');
  expect(new URLSearchParams(location.search).get('draft')).not.toBe(cloudDraft.draft_id);
});

it.each(['direct', 'history'] as const)('云详情暂不可读时保留 %s 草稿链接，聚焦后恢复', async source => {
  const cloud = cloudFixture([]);
  cloud.read.mockRejectedValue(Object.assign(new Error('503'), { status: 503 }));
  vi.mocked(createPitchDraftCloud).mockReturnValue(cloud);
  const href = '/intelligence/pitch?draft=' + cloudDraft.draft_id;
  if (source === 'direct') window.history.replaceState(null, '', href);
  render(<PitchWorkbench userId="owner" />);
  if (source === 'history') {
    await screen.findByRole('heading', { name: '近期草稿' });
    await act(async () => {
      window.history.pushState(null, '', href);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
  }
  expect(await screen.findByText('暂时无法读取云端草稿。')).toBeVisible();
  expect(new URLSearchParams(location.search).get('draft')).toBe(cloudDraft.draft_id);
  expect(screen.queryByText('未找到这份草稿')).not.toBeInTheDocument();
  cloud.read.mockResolvedValue(cloudDraft);
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(await screen.findByRole('textbox', { name: '演示需求' })).toHaveValue(cloudDraft.payload.prompt);
  expect(new URLSearchParams(location.search).get('draft')).toBe(cloudDraft.draft_id);
});

it('云端确认空详情后才清理草稿链接', async () => {
  vi.mocked(createPitchDraftCloud).mockReturnValue(cloudFixture([]));
  window.history.replaceState(null, '', '/intelligence/pitch?draft=' + cloudDraft.draft_id);
  render(<PitchWorkbench userId="owner" />);
  expect(await screen.findByRole('alert')).toHaveTextContent('未找到这份草稿');
  expect(new URLSearchParams(location.search).has('draft')).toBe(false);
});

it('本机保存后在写入途中和失败后提示待同步，重试使用同一操作编号', async () => {
  const cloud = cloudFixture([]);
  const response = Promise.withResolvers<Awaited<ReturnType<PitchDraftCloud['write']>>>();
  cloud.write.mockImplementationOnce(() => response.promise);
  vi.mocked(createPitchDraftCloud).mockReturnValue(cloud);
  render(<PitchWorkbench userId="owner" />);
  fireEvent.click(await screen.findByRole('button', { name: '新建演示' }));
  fireEvent.change(await screen.findByRole('textbox', { name: '演示需求' }), { target: { value: '需要同步的本机草稿' } });
  expect(await screen.findByText('正在同步云端草稿…', undefined, { timeout: 2000 })).toBeVisible();
  expect(screen.queryByText('已自动保存')).not.toBeInTheDocument();
  await waitFor(() => expect(cloud.write).toHaveBeenCalledTimes(1));
  await act(async () => response.reject(Object.assign(new Error('503'), { status: 503 })));
  const id = new URLSearchParams(location.search).get('draft')!;
  expect((await createPitchDraftStore('owner').loadDraft(id))?.prompt).toBe('需要同步的本机草稿');
  expect(await screen.findByText('云端暂不可用，已存本机')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '重试同步' }));
  expect(await screen.findByText('已同步云端草稿（刚刚）')).toBeVisible();
  expect(screen.queryByRole('button', { name: '重试同步' })).not.toBeInTheDocument();
  expect(cloud.write.mock.calls[1]).toEqual(cloud.write.mock.calls[0]);
});

it('登录撤销时编辑器和草稿列表都提示重新登录，保留本机内容', async () => {
  const cloud = cloudFixture([]);
  cloud.write.mockRejectedValue(Object.assign(new Error(), { status: 403, code: 'LOGIN_REVOKED' }));
  vi.mocked(createPitchDraftCloud).mockReturnValue(cloud);
  render(<PitchWorkbench userId="owner" />);
  fireEvent.click(await screen.findByRole('button', { name: '新建演示' }));
  fireEvent.change(await screen.findByRole('textbox', { name: '演示需求' }), { target: { value: '保留本机编辑' } });
  const message = '当前登录已更新，请重新登录后继续同步，草稿已保存在本机';
  expect(await screen.findByText(message, undefined, { timeout: 3000 })).toBeVisible();
  const id = new URLSearchParams(location.search).get('draft')!;
  expect((await createPitchDraftStore('owner').loadDraft(id))?.prompt).toBe('保留本机编辑');
  fireEvent.click(screen.getByRole('button', { name: 'PPT 草稿列表' }));
  expect(await screen.findByRole('button', { name: '新建演示' })).toBeVisible();
  expect(await screen.findByText(message)).toBeVisible();
  expect(screen.queryByText(/暂无云端草稿权限/)).not.toBeInTheDocument();
});

it('刷新后即使云端列表未返回，仍显示上次未确认的本机草稿', async () => {
  const cloud = cloudFixture([]);
  const store = createPitchDraftStore('owner', cloud);
  await store.syncCloud();
  cloud.write.mockRejectedValueOnce(new Error('503'));
  await store.saveDraft(cloudDraft.payload);
  expect((await store.pushPendingCloud())?.pending).toEqual([cloudDraft.draft_id]);

  const delayedIndex = Promise.withResolvers<Awaited<ReturnType<PitchDraftCloud['list']>>>();
  cloud.list.mockImplementation(() => delayedIndex.promise);
  vi.mocked(createPitchDraftCloud).mockReturnValue(cloud);
  window.history.replaceState(null, '', '/intelligence/pitch?draft=' + cloudDraft.draft_id);
  render(<PitchWorkbench userId="owner" />);
  expect(await screen.findByRole('textbox', { name: '演示需求' })).toHaveValue(cloudDraft.payload.prompt);
  expect(screen.getByText('正在同步云端草稿…')).toBeVisible();
  expect(screen.queryByText('已自动保存')).not.toBeInTheDocument();
  expect(cloud.write).toHaveBeenCalledTimes(1);
  await act(async () => delayedIndex.resolve({ organizationId: cloudOrg, items: [] }));
  expect(await screen.findByText('已同步云端草稿（刚刚）')).toBeVisible();
  expect(cloud.write.mock.calls[1]).toEqual(cloud.write.mock.calls[0]);
});

it.each(pitchPresets)('逐页生成并保存 $title 示例', async preset => {
  const store = createPitchDraftStore('owner');
  const view = render(<PitchWorkbench userId="owner" />);
  await choosePreset(preset.scenario, preset.title);
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue(preset.title);
  fireEvent.click(screen.getByText('一键导出'));
  expect(screen.getByRole('button', { name: 'PDF' })).toBeEnabled();
  const active = await store.getActiveDraftId();
  expect(active).toBeTruthy();
  expect(await store.loadDraft(active!)).toMatchObject({ title: preset.title, scenario: preset.scenario, step: 'deck', deck: {
    slides: expect.arrayContaining([expect.objectContaining({ kind: 'cover', image: {
      src: expect.stringContaining('/colliers-media-library/cover-hero/'), origin: 'auto-library',
      fallbackSrc: expect.stringMatching(/^\/pitch-studio\//), illustrative: true,
      alt: expect.any(String), focalX: expect.any(Number), focalY: expect.any(Number),
    } })]),
  } });
  view.unmount();
  render(<PitchWorkbench userId="owner" />);
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue(preset.title);
});

it('画布演讲备注加入自动保存并在重新打开后恢复', async () => {
  const store = createPitchDraftStore('owner');
  const view = render(<PitchWorkbench userId="owner" />);
  await choosePreset('site-selection', pitchPresets[0].title);
  await screen.findByRole('textbox', { name: '方案标题' });
  fireEvent.click(screen.getByRole('button', { name:'版式与数据' }));
  fireEvent.change(screen.getByLabelText('当前页演讲备注'), { target: { value: '口播：确认看楼名单' } });
  await waitFor(async () => {
    const active = await store.getActiveDraftId();
    expect((await store.loadDraft(active!))?.deck?.slides[0].speakerNotes).toBe('口播：确认看楼名单');
  }, { timeout: 1700 });
  view.unmount();
  render(<PitchWorkbench userId="owner" />);
  await screen.findByRole('textbox', { name: '方案标题' });
  fireEvent.click(screen.getByRole('button', { name:'版式与数据' }));
  expect(screen.getByLabelText('当前页演讲备注')).toHaveValue('口播：确认看楼名单');
});

it('需求编辑 800ms 后自动保存，刷新恢复，并在保存前保护当前页', async () => {
  const store = createPitchDraftStore('owner');
  const first = render(<PitchWorkbench userId="owner" />);
  fireEvent.click(await screen.findByRole('button', { name: '新建演示' }));
  const prompt = await screen.findByRole('textbox', { name: '演示需求' });
  vi.useFakeTimers();
  fireEvent.change(prompt, { target: { value: '给国际律所做 1,500 平米选址' } });
  const unload = new Event('beforeunload', { cancelable: true });
  expect(window.dispatchEvent(unload)).toBe(false);
  await act(() => vi.advanceTimersByTimeAsync(799));
  expect(await store.listDrafts()).toEqual([]);
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(screen.getByText('已自动保存')).toBeInTheDocument();
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
  first.unmount();
  vi.useRealTimers();
  render(<PitchWorkbench userId="owner" />);
  expect(await screen.findByRole('textbox', { name: '演示需求' })).toHaveValue('给国际律所做 1,500 平米选址');
  expect(screen.queryByRole('heading', { name: '继续草稿' })).not.toBeInTheDocument();
});

it('季报单图直接进入新草稿的单页大纲，生成时不会扩成整套或覆盖已有提案', async () => {
  const store = createPitchDraftStore('report-owner');
  const { deck: existing, plan: oldPlan } = createPitchPreset(pitchPresets[0].id, undefined, undefined, mediaSnapshot);
  const original = await store.saveDraft({ id: 'previous', title: existing.title, step: 'deck',
    prompt: oldPlan.prompt, scenario: 'site-selection', plan: oldPlan, generatedFrom: oldPlan, deck: existing });
  const view = publicationView('current-supply');
  const handoff = { source: { kind: 'quarterly-research' as const, edition: '2026Q3' as const, view } };
  const title = '本季新增供应与净吸纳量';
  const slide = projectQuarterlyChart({ edition: '2026Q3', view, title, sourceLabel: '2026Q3:P09/S09',
    chart: { chartType: 'column', categories: ['2026Q3'], series: [
      { name: '新增供应', values: [56.9], unit: '万㎡' }, { name: '净吸纳量', values: [15.1], unit: '万㎡' },
    ] } });
  const { id, kind, variant } = slide;
  const plan = { handoff, handoffFingerprint: 'b'.repeat(64), title, prompt: '季度研究', clientSummary: title,
    themeId: 'pine-editorial', engineMode: 'structured', scenario: 'quarterly-brief', pageCount: 1, modelWithheld: true,
    candidates: [], dataNotes: [], assumptions: { areaSqm: 1, termMonths: 1, fitOutPerSqm: 0, depositMonths: 0 },
    slides: [{ id, kind, variant, title, purpose: title, handoffEvidence: true }] };
  vi.mocked(pitchRequest).mockImplementation(async path => {
    if (path === 'plan') return plan;
    if (path === 'generate-slide') return { title, themeId: plan.themeId, scenario: plan.scenario,
      slides: [slide], restrictedSource: true, modelWithheld: true, handoffFingerprint: plan.handoffFingerprint };
    throw Error(path);
  });
  render(<PitchWorkbench userId="report-owner" handoff={handoff} />);
  const button = await screen.findByRole('button', { name: '生成 PPT' });
  expect(vi.mocked(pitchRequest).mock.calls[0][1]).toMatchObject({ handoff, pageCount: 1, scenario: 'quarterly-brief' });
  fireEvent.click(button);
  await screen.findByRole('group', { name: '编辑工具' }, { timeout: 5000 });
  expect(vi.mocked(pitchRequest).mock.calls.filter(([path]) => path === 'generate-slide')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'AI 改稿' })).toBeNull();
  expect(screen.getByRole('region', { name: '季报引用' })).toHaveTextContent('仅限内部使用');
  expect(screen.getByRole('link', { name: '查看季报原图' })).toHaveAttribute('href',
    '/quarterly-research/v3?edition=2026Q3&section=scene-overview&unit=current-supply');
  expect(document.body.textContent).not.toMatch(/20\d{2}Q[1-4][:：]|P\d+\/S\d+/i);
  await waitFor(async () => {
    const current = await store.getActiveDraftId();
    expect(current).not.toBe(original.id);
    expect((await store.loadDraft(current!))?.deck?.slides).toHaveLength(1);
  }, { timeout: 2000 });
  expect(await store.loadDraft(original.id)).toMatchObject({ deck: { title: existing.title } });
});

it('恢复成稿并保存编辑，地图导入另起草稿', async () => {
  const store = createPitchDraftStore('owner');
  const plan = { title: '已生成的提案', prompt: '现有需求', clientSummary: '原方案', themeId: 'warm-atelier' as const,
    assumptions: { areaSqm: 1500, termMonths: 36, fitOutPerSqm: 0, depositMonths: 3 }, candidates: [],
    slides: [{ id: 'cover', title: '封面', kind: 'cover' as const, variant: 'atelier-editorial', purpose: '汇报' }],
    dataNotes: [], engineMode: 'structured' as const };
  const deck = createSampleSiteSelectionDeck();
  const original = await store.saveDraft({ id: 'previous', title: deck.title, step: 'deck', prompt: plan.prompt,
    scenario: 'site-selection', plan, deck, generatedFrom: plan, matchesPlan: true });
  const before = render(<PitchWorkbench userId="owner" />);
  fireEvent.click(await screen.findByRole('button', { name: "继续编辑 "+deck.title }));
  const heading = await screen.findByRole('textbox', { name: '方案标题' });
  fireEvent.change(heading, { target: { value: '已修改的客户提案' } });
  await waitFor(() => expect(screen.getByText('已自动保存')).toBeInTheDocument(), { timeout: 1700 });
  before.unmount();
  render(<PitchWorkbench userId="owner" handoff={{ source: { kind: 'buildings', buildingIds: ['11111111-1111-4111-8111-111111111111'] } }} />);
  expect(await screen.findByRole('textbox', { name: '演示需求' })).toHaveValue('请比较所选的 1 栋楼，整理租赁成本与带看建议。');
  await waitFor(async () => expect(await store.getActiveDraftId()).not.toBe(original.id), { timeout: 1700 });
  expect(await store.loadDraft(original.id)).toMatchObject({ deck: { title: '已修改的客户提案' } });
  expect(await store.listDrafts()).toHaveLength(2);
});

it('IndexedDB 不可用且浏览器存储已满时，继续新建、切预设及找回本页编辑', async () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('存储已满', 'QuotaExceededError'); });
  render(<PitchWorkbench userId="owner" />);
  fireEvent.click(await screen.findByRole('button', { name: '新建演示' }));
  const brief = await screen.findByRole('textbox', { name: '演示需求' });
  fireEvent.change(brief, { target: { value: '手写需求' } });
  fireEvent.click(screen.getByRole('button', { name: 'PPT 草稿列表' }));
  await choosePreset('site-selection', pitchPresets[0].title);
  const title = await screen.findByRole('textbox', { name: '方案标题' });
  expect(screen.getByText(/草稿仅保留在当前页面/)).toBeInTheDocument();
  fireEvent.change(title, { target: { value: '手写律所标题' } });
  fireEvent.click(screen.getByRole('button', { name: '新建演示' }));
  expect(await screen.findByRole('textbox', { name: '演示需求' })).toHaveValue('');
  expect(screen.getByText(/草稿仅保留在当前页面/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'PPT 草稿列表' }));
  await choosePreset('site-selection', pitchPresets[1].title);
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue(pitchPresets[1].title);
  fireEvent.click(screen.getByRole('button', { name: 'PPT 草稿列表' }));
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑 手写律所标题' }));
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue('手写律所标题');
});

it.each(['brief', 'interview', 'outline', 'deck'] as const)('从 %s 一步回首页，重开后恢复所在阶段', async step => {
  const { plan, deck } = createPitchPreset('law-firm');
  const store = createPitchDraftStore('owner');
  const question = interviewQuestion('audience', 'zh');
  await store.saveDraft({
    id: 'resume-draft', title: '恢复位置的演示', prompt: '保留当前任务', mode: 'guided', scenario: 'site-selection', step,
    ...(step === 'interview' && { interview: { round: 1, questions: [question], askedQuestionIds: ['audience'],
      answers: [{ questionId: 'audience', optionIds: ['management'] }], notices: [] } }),
    ...(step === 'outline' || step === 'deck' ? { plan } : {}),
    ...(step === 'deck' && { deck: { ...deck, title: '恢复位置的演示' }, generatedFrom: plan, matchesPlan: true }),
  });
  render(<PitchWorkbench userId="owner" />);
  const home = screen.findByRole('heading', { name: '近期草稿' });
  expect(await home).toBeVisible();
  const open = async () => fireEvent.click(await screen.findByRole('button', { name: '继续编辑 恢复位置的演示' }));
  const label = step === 'outline' ? '大纲' : step === 'deck' ? '成稿' : '需求';
  const check = async () => {
    await waitFor(()=>expect(screen.getByRole('button',{name:label,current:'step'})).toBeEnabled());
    await waitFor(()=>expect(new URLSearchParams(window.location.search).get('draft')).toBe('resume-draft'));
    const steps = within(await screen.findByRole('navigation', { name: '制作步骤' }));
    expect(steps.getByRole('button', { name: label, current: 'step' })).toBeVisible();
    if (step === 'interview') { expect(screen.getByText(question.prompt)).toBeVisible(); expect(screen.getByRole('button',{name:'继续'})).toBeEnabled(); }
  };
  await open();
  await check();
  fireEvent.click(screen.getByRole('button', { name: 'PPT 草稿列表' }));
  await waitFor(() => expect(screen.getByRole('heading',{name:'这次要做什么演示？'})).toHaveFocus());
  expect(screen.getByRole('button',{name:'需求'})).toHaveAttribute('aria-current','step');
  expect(new URLSearchParams(window.location.search).has('draft')).toBe(false);
  await open();
  await check();
  expect(pitchRequest).not.toHaveBeenCalled();
});

it('直接切换、返回主页再打开与刷新均保留选中页、原始材料和手动改稿', async () => {
  const store = createPitchDraftStore('owner');
  const { plan, deck } = createPitchPreset('law-firm');
  const source = {
    id: 'note-draft', title: deck.title, prompt: '# 办公方案\n## 现场核验\n逐项复勘', step: 'deck' as const,
    scenario: 'site-selection' as const, mode: 'guided' as const, plan: { ...plan, pageCount: 18 },
    deck, generatedFrom: plan, matchesPlan: true,
    attachments: [{ id: 'material', name: '复勘.md', material: { quotes: [], markets: [] }, text: '# 复勘\n核对消防验收' }],
  };
  await store.saveDraft(source);
  const view = render(<PitchWorkbench userId="owner" />);
  fireEvent.click(await screen.findByRole('button', { name: "继续编辑 "+deck.title }));
  const pages = within(await screen.findByRole('navigation', { name: '切换页面' }));
  fireEvent.click(pages.getByRole('button', { name: /^第 2 页/ }));
  expect(screen.getByRole('region', { name: '第 2 页' })).toBeVisible();
  fireEvent.change(screen.getByRole('textbox', { name: '方案标题' }), { target: { value: '手工定稿' } });
  fireEvent.click(screen.getByRole('button', { name:'版式与数据' }));
  fireEvent.change(screen.getByLabelText('当前页演讲备注'), { target: { value: '新讲稿：先核对消防，再谈进场。' } });

  fireEvent.click(within(screen.getByRole('navigation', { name: '制作步骤' })).getByRole('button', { name: '需求' }));
  expect(screen.getByRole('textbox', { name: '演示需求' })).toHaveValue(source.prompt);
  expect(screen.getByRole('button', { name: '移除资料 复勘.md' })).toBeVisible();
  fireEvent.click(within(screen.getByRole('navigation', { name: '制作步骤' })).getByRole('button', { name: '大纲' }));
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue(plan.title);
  fireEvent.click(within(screen.getByRole('navigation', { name: '制作步骤' })).getByRole('button', { name: '成稿' }));
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue('手工定稿');
  expect(screen.getByRole('region', { name: '第 2 页' })).toBeVisible();
  expect(screen.getByRole('button', { name: '撤销上一步' })).toBeEnabled();

  fireEvent.click(screen.getByRole('button', { name: 'PPT 草稿列表' }));
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑 手工定稿' }));
  expect(await screen.findByRole('region', { name: '第 2 页' })).toBeVisible();
  const stored = await store.loadDraft(source.id);
  expect(stored).toMatchObject({ prompt: source.prompt, attachments: source.attachments, plan: { pageCount: 18 },
    step: 'deck', activeSlideId: deck.slides[1].id, deck: { title: '手工定稿' } });

  view.unmount();
  render(<PitchWorkbench userId="owner" />);
  expect(await screen.findByRole('region', { name: '第 2 页' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name:'版式与数据' }));
  expect(screen.getByLabelText('当前页演讲备注')).toHaveValue('新讲稿：先核对消防，再谈进场。');
  expect(pitchRequest).not.toHaveBeenCalled();
});

it('浏览器前进和后退可在首页与草稿间切换，删除的草稿不会从历史复活', async () => {
  const store = createPitchDraftStore('owner');
  await store.saveDraft({ id: 'history-draft', title: '历史位置', prompt: '历史位置', mode: 'guided', step: 'brief', scenario: 'general-document' });
  render(<PitchWorkbench userId="owner" />);
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑 历史位置' }));
  await waitFor(()=>expect(screen.getByRole('textbox', { name: '演示需求' })).toHaveValue('历史位置'));
  await act(async () => { window.history.back(); });
  await waitFor(() => {
    expect(screen.getByRole('heading', { name: '近期草稿' })).toBeVisible();
    expect(screen.getByRole('textbox', { name: '演示需求' })).toHaveValue('');
  });
  await act(async () => { window.history.forward(); });
  await waitFor(()=>expect(screen.getByRole('textbox', { name: '演示需求' })).toHaveValue('历史位置'));

  fireEvent.click(screen.getByRole('button', { name: 'PPT 草稿列表' }));
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  fireEvent.click(await screen.findByRole('button', { name: '归档 历史位置' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: '继续编辑 历史位置' })).not.toBeInTheDocument());
  await act(async () => { window.history.back(); });
  expect(await screen.findByRole('alert')).toHaveTextContent('未找到这份草稿');
  expect(screen.getByRole('heading', { name: '近期草稿' })).toBeVisible();
  expect(await store.loadDraft('history-draft')).toBeUndefined();
});
it('离线保存不发送请求，恢复网络后仅确认写入成功的当前版本', async () => {
  const cloud = cloudFixture([]);
  vi.mocked(createPitchDraftCloud).mockReturnValue(cloud);
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  try {
    render(<PitchWorkbench userId="owner" />);
    fireEvent.click(await screen.findByRole('button', { name: '新建演示' }));
    fireEvent.change(await screen.findByRole('textbox', { name: '演示需求' }), { target: { value: '离线编辑稿' } });
    expect(await screen.findByText('离线暂存本机，联网后自动同步', undefined, { timeout: 2500 })).toBeVisible();
    expect(cloud.write).not.toHaveBeenCalled();
    online.mockReturnValue(true);
    fireEvent(window, new Event('online'));
    expect(await screen.findByText('已同步云端草稿（刚刚）')).toBeVisible();
    expect(cloud.write).toHaveBeenCalledTimes(1);
    expect(cloud.write.mock.calls[0][0].draft?.prompt).toBe('离线编辑稿');
  } finally { online.mockRestore(); }
});

it('中断标签的内容已单独归档时，可以从提示直接找回副本', async () => {
  const owner = crypto.randomUUID();
  const original = createPitchDraftStore(owner);
  const draft = { id: 'two-tabs', title: '共同版本', scenario: 'site-selection' as const, step: 'brief' as const, prompt: '测试需求' };
  await original.saveDraft(draft);
  await original.loadDraft(draft.id);
  original.stageRecovery({ ...draft, title: '未落盘的提案标题' });
  await createPitchDraftStore(owner).deleteDraft(draft.id);
  render(<PitchWorkbench userId={owner} />);
  fireEvent.click(await screen.findByRole('button', { name: '查看中断的编辑' }));
  const dialog = await screen.findByRole('dialog', { name: '已归档草稿' });
  expect(await within(dialog).findByText('未落盘的提案标题')).toBeVisible();
});

it.each([
  ['list-500', 'private'], ['list-timeout', 'quota'], ['write-500', 'quota'],
  ['write-timeout', 'private'], ['write-timeout', 'silent'],
] as const)('草稿 %s 与本地 %s 同时失败，仍发出全部九页请求并能编辑标题', async (failure, storage) => {
  const cloud = cloudFixture([]);
  const stuck = () => new Promise<never>(() => {});
  if (failure === 'list-500') cloud.list.mockRejectedValue(new Error('500'));
  if (failure === 'list-timeout') cloud.list.mockImplementation(stuck);
  if (failure === 'write-500') cloud.write.mockRejectedValue(new Error('500'));
  if (failure === 'write-timeout') cloud.write.mockImplementation(stuck);
  vi.mocked(createPitchDraftCloud).mockReturnValue(cloud);
  const unavailable = () => { throw new DOMException('storage', storage === 'private' ? 'SecurityError' : 'QuotaExceededError'); };
  vi.stubGlobal('indexedDB', { open: storage === 'silent' ? () => ({}) : unavailable });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(unavailable);
  if (storage === 'private') vi.spyOn(Storage.prototype, 'getItem').mockImplementation(unavailable);
  render(<PitchWorkbench userId="owner" />);
  await screen.findByRole('textbox', { name: '演示需求' }, { timeout: 3000 });
  await choosePreset('site-selection', pitchPresets[0].title);
  const pages = vi.mocked(pitchRequest).mock.calls.filter(([path]) => path === 'generate-slide')
    .map(([, body]) => (body as { index: number }).index);
  expect(pages.sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  expect(cloud.list).toHaveBeenCalled();
  if (failure.startsWith('write')) expect(cloud.write).toHaveBeenCalled();
  const title = screen.getByRole('textbox', { name: '方案标题' });
  fireEvent.change(title, { target: { value: '成稿上的新输入' } });
  expect(title).toHaveValue('成稿上的新输入');
  expect(screen.queryByText(/已同步到云端/)).not.toBeInTheDocument();
}, 15000);
