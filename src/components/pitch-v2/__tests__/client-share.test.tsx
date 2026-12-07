import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientShareMenu } from '../ClientShareMenu';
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
  const request = fetch.mock.calls[0];
  expect(request[0]).toBe('/api/intelligence/pitch/workspace?action=share_v2_create');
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
  render(<ClientShareMenu projectHref="/intelligence/pitch?classic=1&project=existing" />);
  fireEvent.click(screen.getByText('分享链接', { selector: 'summary' }));
  expect(screen.getByRole('link', { name: '打开项目工作台' })).toHaveAttribute('href', '/intelligence/pitch?classic=1&project=existing');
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
  const payload = (i: number) => JSON.parse(String(fetch.mock.calls[i][1]?.body));
  expect(payload(0)).toEqual(payload(1));
  fireEvent.click(screen.getByRole('button', { name: '创建新链接' }));
  fireEvent.click(screen.getByRole('checkbox', { name: /获准对客分享/ }));
  fireEvent.click(screen.getByRole('button', { name: publish }));
  await waitFor(() => expect(copied).toHaveBeenCalledTimes(2));
  expect(payload(2).requestId).not.toBe(payload(1).requestId);
});
