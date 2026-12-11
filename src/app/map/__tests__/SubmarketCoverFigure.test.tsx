import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { mediaSnapshot } from '@/src/lib/media-library/catalog';
import { loadSubmarketCover } from '@/src/services/submarketCoverClient';
import { SubmarketCoverFigure } from '../components/SubmarketCoverFigure';

vi.mock('@/src/services/submarketCoverClient', () => ({ loadSubmarketCover: vi.fn() }));
afterEach(() => vi.unstubAllGlobals());

it.each(['absent', 'fetch-failed', 'decode-failed'])('uses the matched public cover when the private cover is %s', async mode => {
  const load = vi.mocked(loadSubmarketCover);
  if (mode === 'fetch-failed') load.mockRejectedValueOnce(new Error('offline'));
  else if (mode === 'absent') load.mockResolvedValueOnce(null);
  else {
    vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: vi.fn(() => 'blob:cover'), revokeObjectURL: vi.fn() }));
    load.mockResolvedValueOnce(new Blob(['cover'], { type: 'image/webp' }));
  }
  render(<SubmarketCoverFigure name="金融街" />);
  if (mode === 'decode-failed') {
    const real = await screen.findByRole('img', { name: '金融街建筑风貌' });
    expect(real).toHaveAttribute('src', 'blob:cover');
    fireEvent.error(real);
  }
  await waitFor(() => {
    const src = screen.getByText('商圈环境参考').closest('figure')?.querySelector('img')?.getAttribute('src');
    expect(mediaSnapshot.find(asset => asset.publicUrl === src)).toMatchObject({ category: 'beijing-submarkets', submarkets: ['金融街'] });
  });
});
