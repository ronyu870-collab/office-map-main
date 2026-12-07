import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import SharedPitchPage from '@/src/app/intelligence/pitch/shared/[shareId]/page';
import { readV2ClientShare } from '@/src/lib/pitch/workspace/sharing-v2';
import { createPitchPreset } from '@/src/lib/pitch-v2/sample-deck';
import { presentationFromDeck } from '@/src/lib/pitch-v2/presentation';

vi.mock('@/src/lib/pitch/workspace/sharing-v2', () => ({ readV2ClientShare: vi.fn() }));
vi.mock('@/src/components/pitch/workspace/SharedPresentation', () => ({
  SharedPresentation: ({ shareId }: { shareId: string }) => <p data-testid="classic-share">{shareId}</p>,
}));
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
  expect(screen.queryByTestId('classic-share')).toBeNull();
});

it('Classic 标识和 V2 存储失效时仍沿用原 Classic 查看组件', async () => {
  vi.mocked(readV2ClientShare).mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('V2 storage unavailable'));
  const view = render(await SharedPitchPage({ params }));
  expect(screen.getByTestId('classic-share')).toHaveTextContent(id);
  view.rerender(await SharedPitchPage({ params }));
  expect(screen.getByTestId('classic-share')).toHaveTextContent(id);
});

it('新链接已过期时直接显示失效', async () => {
  vi.mocked(readV2ClientShare).mockResolvedValue({ status: 'unavailable' });
  render(await SharedPitchPage({ params, searchParams: Promise.resolve({ view: 'client' }) }));
  expect(screen.getByRole('heading', { name: '此分享链接已失效' })).toBeVisible();
  expect(screen.queryByTestId('classic-share')).toBeNull();
});
