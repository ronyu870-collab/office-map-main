import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { mediaSnapshot } from '@/src/lib/media-library/catalog';
import snapshot from '@/src/lib/media-library/manifest.snapshot.json';
import { pitchSlideImages } from '@/src/lib/pitch-v2/image-source';
import PitchStudioPage from './page';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('returns snapshot art before requesting the manifest, then refreshes the mounted library', async () => {
  const origin = 'https://studioclientcatalog.supabase.co';
  const prefix = origin + '/storage/v1/object/public/colliers-media-library/';
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', origin);
  const pending = Promise.withResolvers<Response>();
  const fetch = vi.fn(() => pending.promise);
  vi.stubGlobal('fetch', fetch);

  const serverPage = PitchStudioPage({ searchParams: Promise.resolve({}) });
  await Promise.resolve();
  expect(fetch).not.toHaveBeenCalled();
  const element = await serverPage;
  const cover = pitchSlideImages(element.props.initialDeck.slides[0])[0];
  expect(mediaSnapshot.some(asset => asset.publicUrl === cover?.src)).toBe(true);

  render(element);
  expect(fetch).toHaveBeenCalledWith(prefix + 'manifest.json', expect.anything());
  expect(document.querySelector(`img[src="${cover!.src}"]`)).toBeInTheDocument();
  const assets = snapshot.assets.filter(asset => asset.category === 'cover-hero')
    .map(asset => ({ ...asset, publicUrl: prefix + asset.path }));
  pending.resolve(Response.json({ ...snapshot, totalCount: assets.length, assets }));
  fireEvent.click(screen.getByRole('button', { name: '加一页' }));
  const gallery = within(screen.getByRole('dialog', { name: '选择页面模板' }));
  const preview = gallery.getByRole('button', { name: '方案封面' });
  await waitFor(() => expect(preview.querySelector('img')).toHaveAttribute('src', expect.stringContaining(prefix)));
  await PitchStudioPage({ searchParams: Promise.resolve({ language: 'en' }) });
  expect(fetch).toHaveBeenCalledTimes(1);
});
