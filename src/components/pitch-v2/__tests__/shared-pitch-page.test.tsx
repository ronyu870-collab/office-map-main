import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import SharedPitchPage from '@/src/app/intelligence/pitch/shared/[shareId]/page';
import { readV2ClientShare } from '@/src/lib/pitch-shared/workspace/sharing-v2';
import { createPitchPreset } from '@/src/lib/pitch-v2/sample-deck';
import { presentationFromDeck } from '@/src/lib/pitch-v2/presentation';

vi.mock('@/src/lib/pitch-shared/workspace/sharing-v2', () => ({ readV2ClientShare: vi.fn() }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const params = Promise.resolve({ shareId: id.toUpperCase() });

it('同一路径打开 V2 快照并能逐页浏览', async () => {
  const { deck } = createPitchPreset('law-firm');
  vi.mocked(readV2ClientShare).mockResolvedValue({
    status: 'ready', allowTourBooking: false, deck: presentationFromDeck(deck), expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  render(await SharedPitchPage({ params }));
  expect(readV2ClientShare).toHaveBeenCalledWith(id);
  expect(screen.getByRole('heading', { name: deck.title })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  expect(screen.getByText('02 / 09')).toBeVisible();
  expect(screen.queryByText('讲稿备注')).toBeNull();
  expect(screen.queryByText('分享链接')).toBeNull();
});

it('没有记录和服务异常分别显示失效及暂时无法打开', async () => {
  vi.mocked(readV2ClientShare).mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('storage unavailable'));
  const view = render(await SharedPitchPage({ params }));
  expect(screen.getByRole('heading', { name: '此分享链接已失效' })).toBeVisible();
  view.rerender(await SharedPitchPage({ params }));
  expect(screen.getByRole('heading', { name: /暂时无法/ })).toBeVisible();
});

it('新链接已过期时直接显示失效', async () => {
  vi.mocked(readV2ClientShare).mockResolvedValue({ status: 'unavailable' });
  render(await SharedPitchPage({ params }));
  expect(screen.getByRole('heading', { name: '此分享链接已失效' })).toBeVisible();
});

it('锁定时仅显示解锁表单，解锁后按独立权限提供 PDF', async () => {
  const { deck } = createPitchPreset('law-firm');
  const snapshot = { status: 'ready' as const, allowTourBooking: false, deck: presentationFromDeck(deck),
    expiresAt: new Date(Date.now() + 60_000).toISOString() };
  vi.mocked(readV2ClientShare).mockResolvedValueOnce({ status: 'locked' })
    .mockResolvedValueOnce(snapshot).mockResolvedValueOnce({ ...snapshot, allowPdf: true });
  const view = render(await SharedPitchPage({ params }));
  expect(screen.getByLabelText('访问密码')).toHaveAttribute('type', 'password');
  expect(screen.queryByText(deck.title)).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
  view.rerender(await SharedPitchPage({ params }));
  expect(screen.getByRole('heading', { name: deck.title })).toBeVisible();
  expect(screen.queryByRole('link', { name: '下载 PDF' })).toBeNull();
  view.rerender(await SharedPitchPage({ params }));
  expect(screen.getByRole('link', { name: '下载 PDF' })).toHaveAttribute('href', `/api/intelligence/pitch/shared/${id}/pdf`);
});
