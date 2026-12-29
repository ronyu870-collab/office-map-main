import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientShareMenu } from '../ClientShareMenu';
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import { pitchHeaders } from '../client';

vi.mock('../client', () => ({ pitchHeaders: vi.fn() }));
const shareId = '11111111-1111-4111-8111-111111111111';
const sourceProject = { projectId: shareId, revision: 7 };
const publish = '生成并复制链接';
const copied = vi.fn(async () => {});
const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

beforeEach(() => {
  vi.mocked(pitchHeaders).mockResolvedValue({ Authorization: 'Bearer session' });
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copied } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
  if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
  else Reflect.deleteProperty(navigator, 'clipboard');
});

function openShare() {
  fireEvent.click(screen.getByText('分享链接', { selector: 'summary' }));
  fireEvent.click(screen.getByRole('checkbox', { name: /获准对客分享/ }));
}

it('生成有期限的快照链接、复制并可新窗口预览，请求中没有讲稿', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({
    id: shareId, expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  }, { status: 201 }));
  vi.stubGlobal('fetch', fetch);
  render(<ClientShareMenu sourceProject={sourceProject} />);
  openShare();
  fireEvent.change(screen.getByRole('combobox', { name: '有效期' }), { target: { value: '1' } });
  fireEvent.click(screen.getByRole('button', { name: publish }));
  expect(await screen.findByRole('status')).toHaveTextContent('链接已复制');
  const path = '/intelligence/pitch/shared/' + shareId + '?view=client';
  expect(screen.getByRole('link', { name: '预览' })).toHaveAttribute('href', path);
  expect(screen.getByRole('link', { name: '预览' })).toHaveAttribute('target', '_blank');
  expect(copied).toHaveBeenCalledWith(new URL(path, window.location.origin).href);
  const request = fetch.mock.calls.find(([, options]) => options?.method === 'POST')!;
  expect(request[0]).toBe('/api/intelligence/pitch/v2/projects?action=share_v2_create');
  expect(JSON.parse(String(request[1]?.body))).toMatchObject({ expiresInDays: 1, clientApproved: true, sourceProject, requestId: expect.any(String) });
  expect(JSON.parse(String(request[1]?.body))).not.toHaveProperty('deck');
});

it.each([401, 503])('返回 %i 时明确报告错误，不展示链接', async status => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: '分享服务暂不可用，请稍后重试。' }, { status })));
  render(<ClientShareMenu sourceProject={sourceProject} />);
  openShare();
  fireEvent.click(screen.getByRole('button', { name: publish }));
  expect(await screen.findByRole('alert')).toHaveTextContent(status === 401 ? '请先登录' : '分享服务暂不可用');
  expect(screen.queryByRole('textbox', { name: '客户分享链接' })).toBeNull();
  expect(copied).not.toHaveBeenCalled();
});

it('公开预览只能前往项目工作台，不能提交草稿', () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const onPickProject = vi.fn();
  render(<ClientShareMenu onPickProject={onPickProject} />);
  fireEvent.click(screen.getByText('分享链接', { selector: 'summary' }));
  fireEvent.click(screen.getByRole('button', { name: '选择对客项目' }));
  expect(onPickProject).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: publish })).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it('网络回执丢失后重试复用请求 ID，主动新建才换 ID', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValueOnce(new TypeError('disconnect'))
    .mockImplementation(async () => Response.json({ id: shareId, expiresAt: new Date(Date.now() + 86_400_000).toISOString() }));
  vi.stubGlobal('fetch', fetch);
  render(<ClientShareMenu sourceProject={sourceProject} />);
  openShare();
  fireEvent.click(screen.getByRole('button', { name: publish }));
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: publish }));
  await waitFor(() => expect(copied).toHaveBeenCalledTimes(1));
  const payload = (i: number) => JSON.parse(String(fetch.mock.calls.filter(([, options]) => options?.method === 'POST')[i][1]?.body));
  expect(payload(0)).toEqual(payload(1));
  fireEvent.click(screen.getByRole('button', { name: '创建新链接' }));
  fireEvent.click(screen.getByRole('checkbox', { name: /获准对客分享/ }));
  fireEvent.click(screen.getByRole('button', { name: publish }));
  await waitFor(() => expect(copied).toHaveBeenCalledTimes(2));
  expect(payload(2).requestId).not.toBe(payload(1).requestId);
});

it('重开分享弹窗可看现有链接、阅读统计和预约详情', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({
    activeLink: { id: shareId, expiresAt: new Date(Date.now() + 86_400_000).toISOString(), visits: 4, longestPage: 4 },
    tourCount: 1, tours: [{ requestId: shareId, shareId, createdAt: new Date().toISOString(), buildings: ['正大中心'],
      slot: 'weekday-afternoon', name: '陈女士', contact: '13812345678' }],
  }));
  vi.stubGlobal('fetch', fetch);
  render(<ClientShareMenu sourceProject={sourceProject} />);
  const menu = screen.getByText('分享链接', { selector: 'summary' }).parentElement as HTMLDetailsElement;
  menu.open = true;
  fireEvent(menu, new Event('toggle'));
  expect(await screen.findByText('已看 4 次 · 停留最久：第 4 页')).toBeVisible();
  expect(screen.getByRole('textbox', { name: '客户分享链接' })).toHaveValue(window.location.origin + '/intelligence/pitch/shared/' + shareId + '?view=client');
  fireEvent.click(screen.getByText('收到 1 条带看预约'));
  expect(screen.getByText('正大中心')).toBeVisible();
  expect(screen.getByText('工作日下午 · 陈女士')).toBeVisible();
  expect(screen.getByText(/^13812345678/)).toBeVisible();
});

it('keeps the selected client link focused while share insights refresh', async () => {
  const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
  const insights = (visits: number) => Response.json({
    activeLink: { id: shareId, expiresAt, visits, longestPage: null }, tourCount: 0, tours: [],
  });
  const refresh = Promise.withResolvers<Response>();
  let refreshing = false;
  const fetch = vi.fn<typeof globalThis.fetch>(() => refreshing ? refresh.promise : Promise.resolve(insights(4)));
  vi.stubGlobal('fetch', fetch);
  render(<ClientShareMenu sourceProject={sourceProject} />);
  fireEvent.click(screen.getByText('分享链接', { selector: 'summary' }));
  expect(await screen.findByText('已看 4 次')).toBeVisible();
  const input = screen.getByRole<HTMLInputElement>('textbox', { name: '客户分享链接' });
  act(() => input.focus());
  expect(input).toHaveFocus();
  expect(input.selectionStart).toBe(0);
  expect(input.selectionEnd).toBe(input.value.length);

  refreshing = true;
  act(() => window.dispatchEvent(new Event('focus')));
  expect(input).toHaveFocus();
  await act(async () => refresh.resolve(insights(5)));
  expect(await screen.findByText('已看 5 次')).toBeVisible();
  expect(screen.getByRole('textbox', { name: '客户分享链接' })).toBe(input);
  expect(input).toHaveFocus();
  expect(input.selectionStart).toBe(0);
  expect(input.selectionEnd).toBe(input.value.length);
});

it('可在签发时开启预约，并把开关保存到签发请求', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async (_url, options) => Response.json(options?.method === 'POST'
    ? { id: shareId, expiresAt: new Date(Date.now() + 86_400_000).toISOString() } : null));
  vi.stubGlobal('fetch', fetch);
  render(<ClientShareMenu sourceProject={sourceProject} />);
  openShare();
  fireEvent.click(screen.getByLabelText('允许客户在封底预约带看'));
  fireEvent.click(screen.getByRole('button', { name: publish }));
  await waitFor(() => expect(copied).toHaveBeenCalledTimes(1));
  const post = fetch.mock.calls.find(([, options]) => options?.method === 'POST');
  expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({ allowTourBooking: true });
});

it('无生效链接或失去新签发资格时，仍可看当前项目的历史预约', async () => {
  const oldLink = '22222222-2222-4222-8222-222222222222';
  const tour = { requestId: shareId, shareId: oldLink, createdAt: new Date().toISOString(),
    buildings: ['历史预约楼宇'], slot: 'weekday-morning', name: '林女士', contact: 'lin@example.test' };
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ activeLink: null, tourCount: 1, tours: [tour] }));
  vi.stubGlobal('fetch', fetch);
  render(<ClientShareMenu sourceProject={{ ...sourceProject, revision: 8 }} historyOnly />);
  fireEvent.click(screen.getByText('分享记录', { selector: 'summary' }));
  fireEvent.click(await screen.findByText('收到 1 条带看预约'));
  expect(screen.getByText('历史预约楼宇')).toBeVisible();
  expect(screen.getByText(/^lin@example\.test/)).toBeVisible();
  expect(screen.queryByRole('textbox', { name: '客户分享链接' })).toBeNull();
  expect(screen.queryByRole('button', { name: publish })).toBeNull();
  expect(String(fetch.mock.calls[0][0])).toContain('revision=8');
});

it('确认的链接到期后用同样条件重签也会换请求 ID', async () => {
  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now);
  let issuance = 0;
  let active: { id: string; expiresAt: string; visits: number; longestPage: null } | null = null;
  const fetch = vi.fn<typeof globalThis.fetch>(async (_url, options) => {
    if (options?.method === 'POST') {
      issuance++;
      active = { id: shareId, expiresAt: new Date(now + issuance * 60_000).toISOString(), visits: 0, longestPage: null };
      return Response.json(active, { status: 201 });
    }
    return Response.json({ activeLink: active, tourCount: 0, tours: [] });
  });
  vi.stubGlobal('fetch', fetch);
  try {
    render(<ClientShareMenu sourceProject={sourceProject} />);
    openShare();
    fireEvent.click(screen.getByRole('button', { name: publish }));
    await waitFor(() => expect(copied).toHaveBeenCalledTimes(1));
    active = null;
    vi.mocked(Date.now).mockReturnValue(now + 61_000);
    act(() => window.dispatchEvent(new Event('focus')));
    const publishAgain = await screen.findByRole('button', { name: publish });
    expect(publishAgain).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /获准对客分享/ }));
    fireEvent.click(publishAgain);
    await waitFor(() => expect(copied).toHaveBeenCalledTimes(2));
    const posts = fetch.mock.calls.filter(([, options]) => options?.method === 'POST').map(([, options]) => JSON.parse(String(options?.body)));
    expect(posts[0]).toMatchObject({ expiresInDays: posts[1].expiresInDays, allowTourBooking: posts[1].allowTourBooking });
    expect(posts[0].requestId).not.toBe(posts[1].requestId);
  } finally { vi.mocked(Date.now).mockRestore(); }
});

it.each([
  { projectVersion: 0, audienceAllowed: true, pages: [{ reasons: [] }] },
  { projectVersion: 7, audienceAllowed: true, pages: [] },
  { projectVersion: 7, audienceAllowed: true, pages: [{ reasons: ['internal'] }] },
  { projectVersion: 7, audienceAllowed: false, pages: [{ reasons: [] }] },
])('快捷核验拒绝不合规的已保存版本 %j', async report => {
  const read = vi.fn(async () => Response.json(report));
  vi.stubGlobal('fetch', read);
  render(<ClientShareMenu projectIdToCheck={shareId} />);
  fireEvent.click(screen.getByText('分享链接', { selector: 'summary' }));
  fireEvent.click(screen.getByRole('button', { name: '核验已保存的对客稿' }));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByRole('button', { name: publish })).toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
});

it('快捷核验使用已审核版本，同时允许改选对客项目', async () => {
  const pick = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ projectVersion: 7, audienceAllowed: true, pages: [{ reasons: [] }] })));
  render(<ClientShareMenu projectIdToCheck={shareId} onPickProject={pick} />);
  fireEvent.click(screen.getByText('分享链接', { selector: 'summary' }));
  expect(screen.getByRole('button', { name: '选择对客项目' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '核验已保存的对客稿' }));
  expect(await screen.findByText(/分享项目第 7 版/)).toBeVisible();
  expect(screen.getByRole('button', { name: publish })).toBeDisabled();
  expect(copied).not.toHaveBeenCalled();
});

it('恢复选项不会恢复访问密码或最终批准，点击弹层不会关闭分享菜单或新建链接', async () => {
  const workspace = formHarness();
  try {
    const requests = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', requests);
    workspace.seed(formDraft('pitchShare', sourceProject.projectId, sourceProject.revision),
      { days: 1, allowPdf: true, allowTourBooking: true, approved: true, password: 'ignore-this' });
    render(<ClientShareMenu sourceProject={sourceProject} />);
    const heading = screen.getByText('分享链接', { selector: 'summary' });
    fireEvent.click(heading);
    const resume = await screen.findByRole('button', { name: '继续编辑' });
    fireEvent.pointerDown(resume);
    fireEvent.click(resume);
    await waitFor(() => expect(screen.getByLabelText('有效期')).toHaveValue('1'));
    expect(heading.closest('details')).toHaveAttribute('open');
    expect(screen.getByLabelText('访问密码')).toHaveValue('');
    expect(screen.getByLabelText('允许客户下载 PDF')).toBeChecked();
    expect(screen.getByLabelText('允许客户在封底预约带看')).toBeChecked();
    expect(screen.getByLabelText(/获准对客分享/)).not.toBeChecked();
    expect(screen.getByRole('button', { name: publish })).toBeDisabled();
    expect(requests.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
  } finally { cleanup(); workspace.restore(); }
});

it('分享配置上云只含有效期、下载和预约设置', async () => {
  const workspace = formHarness();
  try {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
    render(<ClientShareMenu sourceProject={sourceProject} />);
    fireEvent.click(screen.getByText('分享链接', { selector: 'summary' }));
    await waitFor(() => expect(workspace.actions.some(item => item.action === 'get')).toBe(true));
    fireEvent.change(screen.getByLabelText('有效期'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('访问密码'), { target: { value: 'sample-input-only' } });
    fireEvent.click(screen.getByLabelText(/获准对客分享/));
    await screen.findByText(/已保存到云端/, {}, { timeout: 4500 });
    expect(workspace.first().data).toEqual({ form: { days: 1, allowPdf: false, allowTourBooking: false } });
    expect(JSON.stringify(workspace.actions)).not.toContain('sample-input-only');
    expect(JSON.stringify(workspace.actions)).not.toContain('approved');
  } finally { cleanup(); workspace.restore(); }
});