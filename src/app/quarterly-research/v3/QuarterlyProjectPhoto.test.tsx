import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { STORAGE_KEY } from '@/src/services/impersonationHeaders';
import { QuarterlyProjectPhoto } from './QuarterlyProjectPhoto';

const account = vi.hoisted(() => ({
  status: 'authenticated', impersonating: false,
  session: { user: { id: 'reader', app_metadata: {} }, role: 'admin', sessionId: 'demo', session: { access_token: 'fixture' } },
}));
vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: () => account }));
vi.mock('@/src/contexts/ImpersonationContext', () => ({ useImpersonation: () => ({ isImpersonating: account.impersonating }) }));
vi.mock('@/src/services/Auth', () => ({ getSessionFast: async () => account.session }));

const http = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const create = vi.fn(() => 'blob:local-preview');
const release = vi.fn();
const metadata = { source_url: 'https://www.example.com/author', source_name: '资料原作者',
  attribution_text: '摄影：余先生', license_url: 'https://creativecommons.org/licenses/by/4.0/' };
const webp = () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'image/webp',
  'X-Building-Photo-Metadata': Buffer.from(JSON.stringify(metadata)).toString('base64url') } });
const json = () => Response.json({ ...metadata, url: 'https://www.example.com/signed', is_preview: false });
const photos = [{ id: 'one', caption: '入口', accessUrl: 'https://www.example.com/unused' }, { id: 'two', caption: '大堂' }];
const view = (id = 'office') => <QuarterlyProjectPhoto buildingId={id} photos={photos} />;
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const open = () => click('查看楼宇照片');
beforeEach(() => {
  account.session.sessionId = 'demo';
  account.session.role = 'admin';
  account.impersonating = false;
  account.status = 'authenticated';
  http.mockReset();
  create.mockClear();
  release.mockClear();
  vi.stubGlobal('fetch', http);
  vi.stubGlobal('URL', class extends URL { static createObjectURL = create; static revokeObjectURL = release; });
});
afterEach(() => { cleanup(); sessionStorage.removeItem(STORAGE_KEY); vi.unstubAllGlobals(); });

it('点击才通过原服务加载 WebP，展示署名，切原图走 JSON 并释放预览', async () => {
  http.mockResolvedValueOnce(webp()).mockResolvedValueOnce(json());
  render(view());
  expect(http).not.toHaveBeenCalled();
  const before = location.href;
  open();
  expect(await screen.findByAltText('入口')).toHaveAttribute('src', 'blob:local-preview');
  expect(http).toHaveBeenCalledWith('/api/map/building-photos?building_id=office&photo_id=one&preview=1',
    expect.objectContaining({ cache: 'no-store', headers: expect.any(Headers) }));
  const headers = new Headers(http.mock.calls[0][1].headers);
  expect(headers.get('Accept')).toBe('image/webp');
  expect(headers.get('x-reading-entry')).toBe('quarterly_research');
  expect(headers.has('X-Colliers-Impersonate-Session')).toBe(false);
  expect(screen.getByText('余先生')).toBeVisible();
  expect(screen.getByText('CC BY 4.0')).toBeVisible();
  click('查看原图');
  expect(await screen.findByAltText('入口')).toHaveAttribute('src', 'https://www.example.com/signed');
  expect(http.mock.calls[1][0]).toBe('/api/map/building-photos?building_id=office&photo_id=one');
  expect(release).toHaveBeenCalledWith('blob:local-preview');
  expect(document.body.innerHTML).not.toContain('unused');
  expect(location.href).toBe(before);
  click('关闭照片');
  expect(document.body.innerHTML).not.toContain('signed');
});

it('网络或图片失败可重试，切换照片和关闭会中止在途请求并丢弃迟到的结果', async () => {
  let resolve!: (value: Response) => void;
  http.mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(json())
    .mockReturnValueOnce(new Promise<Response>(done => { resolve = done; })).mockResolvedValueOnce(webp());
  render(view());
  open();
  fireEvent.click(await screen.findByRole('button', { name: '重试' }));
  fireEvent.error(await screen.findByAltText('入口'));
  click('重试');
  await waitFor(() => expect(http).toHaveBeenCalledTimes(3));
  fireEvent.change(screen.getByLabelText('楼宇照片'), { target: { value: 'two' } });
  expect(http.mock.calls[2][1].signal?.aborted).toBe(true);
  expect(await screen.findByAltText('大堂')).toBeVisible();
  await act(async () => { resolve(webp()); });
  expect(create).toHaveBeenCalledTimes(1);
  click('关闭照片');
  expect(http.mock.calls[3][1].signal?.aborted).toBe(true);
  expect(release).toHaveBeenCalledTimes(1);
});

it.each(['session', 'role', 'impersonation', 'building', 'logout'])('%s 变化立即清理，恢复身份也不自动打开', async kind => {
  http.mockResolvedValueOnce(webp());
  const { rerender } = render(view());
  open();
  await screen.findByAltText('入口');
  if (kind === 'session') account.session.sessionId = 'another';
  if (kind === 'role') account.session.role = 'viewer';
  if (kind === 'impersonation') account.impersonating = true;
  if (kind === 'logout') account.status = 'unauthenticated';
  rerender(view(kind === 'building' ? 'next' : 'office'));
  expect(screen.queryByRole('img')).toBeNull();
  expect(release).toHaveBeenCalledTimes(1);
  expect(http.mock.calls[0][1].signal?.aborted).toBe(true);
  expect(http).toHaveBeenCalledTimes(1);
});

it('请求期间仅模拟会话发生变化也丢弃返回的预览', async () => {
  const selectSession = (sessionId: string) =>
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ targetUserId: 'same-viewer', sessionId }));
  selectSession('original');
  http.mockImplementationOnce(async () => {
    selectSession('changed');
    return webp();
  });
  render(view());
  open();
  expect(await screen.findByRole('button', { name: '重试' })).toBeVisible();
  expect(http).toHaveBeenCalledTimes(1);
  const headers = new Headers(http.mock.calls[0][1].headers);
  expect(headers.get('X-Colliers-Impersonate-User')).toBe('same-viewer');
  expect(headers.get('X-Colliers-Impersonate-Session')).toBe('original');
  expect(screen.queryByRole('img')).toBeNull();
  expect(create).not.toHaveBeenCalled();
});
