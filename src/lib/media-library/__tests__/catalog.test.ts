// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import snapshot from '../manifest.snapshot.json';
import { loadMediaCatalog, mediaCategoryIds, mediaSnapshot, parseMediaManifest, searchMediaCatalog } from '../catalog';
import { selectMarketReference } from '../market-reference';
import { snapshotMediaPrefix } from '../urls';

function sample(origin = 'https://catalog-test.supabase.co') {
  const prefix = origin + '/storage/v1/object/public/colliers-media-library/';
  const asset = { ...snapshot.assets[0], publicUrl: prefix + snapshot.assets[0].path };
  return { prefix, asset, manifest: { ...snapshot, totalCount: 1, assets: [asset] } };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('public media catalog', () => {
  it('validates the public snapshot and rejects extra fields, malformed paths, duplicates and unknown categories', () => {
    expect(mediaSnapshot).toHaveLength(320);
    expect(new Set(mediaSnapshot.map(item => item.category))).toEqual(new Set(mediaCategoryIds));
    const { manifest, asset, prefix } = sample();
    expect(parseMediaManifest(manifest, prefix)).toHaveLength(1);
    for (const patch of [
      { focalX: 101 }, { category: 'unknown' }, { aspect: '1:1' }, { account: 'private' },
      { path: 'cover-hero/../test.webp' }, { publicUrl: prefix + asset.path + '?token=1' },
      { publicUrl: snapshotMediaPrefix + asset.path }, { publicUrl: prefix + asset.path + '\n' },
    ]) expect(parseMediaManifest({ ...manifest, assets: [{ ...asset, ...patch }] }, prefix)).toBeUndefined();
    expect(parseMediaManifest({ ...manifest, totalCount: 2, assets: [asset, asset] }, prefix)).toBeUndefined();
    expect(mediaSnapshot.some(asset => 'sha256' in asset || 'bytes' in asset)).toBe(false);
  });

  it('coalesces hot reads, caches success for five minutes and retries failed manifests after 30 seconds', async () => {
    const origin = 'https://mediahot.supabase.co';
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', origin);
    const { prefix, manifest, asset } = sample(origin);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(10);
    const expanded = Array.from({ length: 320 }, (_, index) => {
      const source = snapshot.assets[index % snapshot.assets.length];
      const id = source.id + '-test-' + index;
      const path = `${source.category}/${id}.webp`;
      return { ...source, id, path, publicUrl: prefix + path };
    });
    const fetch = vi.fn()
      .mockImplementationOnce(() => Promise.resolve(Response.json(manifest)))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockImplementationOnce(() => Promise.resolve(Response.json({ ...manifest, assets: [{ ...asset, tone: 'wrong' }] })))
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(() => Promise.resolve(Response.json({ ...manifest, totalCount: 320, assets: expanded })));
    vi.stubGlobal('fetch', fetch);
    const [first, second] = await Promise.all([loadMediaCatalog(), loadMediaCatalog()]);
    expect(first).toBe(second);
    expect(first[0].publicUrl).toBe(asset.publicUrl);
    expect(fetch).toHaveBeenCalledWith(prefix + 'manifest.json', expect.objectContaining({
      cache: 'no-store', credentials: 'omit', redirect: 'error', signal: expect.any(AbortSignal),
    }));
    clock.mockReturnValue(300_009);
    expect(await loadMediaCatalog()).toBe(first);
    expect(fetch).toHaveBeenCalledTimes(1);
    for (const time of [300_010, 330_010, 360_010]) {
      clock.mockReturnValue(time);
      const attempts = fetch.mock.calls.length;
      const [first, second] = await Promise.all([loadMediaCatalog(), loadMediaCatalog()]);
      expect(first).toBe(mediaSnapshot);
      expect(second).toBe(mediaSnapshot);
      clock.mockReturnValue(time + 29_999);
      expect(await loadMediaCatalog()).toBe(mediaSnapshot);
      expect(fetch).toHaveBeenCalledTimes(attempts + 1);
    }
    clock.mockReturnValue(390_010);
    expect(await loadMediaCatalog()).toHaveLength(320);
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  it('uses a deadline on a stalled connection and never reads from a local origin', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://127.0.0.1');
    const abort = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(abort.signal);
    const fetch = vi.fn((_url: string, options: RequestInit) => new Promise<Response>((_, reject) => {
      options.signal?.addEventListener('abort', () => reject(options.signal?.reason), { once: true });
    }));
    vi.stubGlobal('fetch', fetch);
    expect(await loadMediaCatalog()).toBe(mediaSnapshot);
    expect(fetch).not.toHaveBeenCalled();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://mediastalled.supabase.co');
    const loading = loadMediaCatalog();
    abort.abort();
    expect(await loading).toBe(mediaSnapshot);
    expect(timeout).toHaveBeenCalledWith(2500);
  });

  it('ranks bilingual terms and excludes already-used assets, without substituting another submarket', () => {
    const [wangjing] = searchMediaCatalog(mediaSnapshot, {
      category: 'beijing-submarkets', keywords: 'Wangjing', matchKeywords: true, limit: 1,
    });
    expect(wangjing.submarkets).toContain('望京-酒仙桥');
    const [next] = searchMediaCatalog(mediaSnapshot, {
      category: 'beijing-submarkets', keywords: '望京', excludeUrls: [wangjing.publicUrl], limit: 1,
    });
    expect(next.submarkets).toContain('望京-酒仙桥');
    expect(next.publicUrl).not.toBe(wangjing.publicUrl);
    expect(selectMarketReference(mediaSnapshot, { submarket: '金融街', grade: 'A' })?.submarkets).toContain('金融街');
    const dong0 = selectMarketReference(mediaSnapshot, { submarket: '东城商务区', grade: 'P', variant: 0 });
    const dong1 = selectMarketReference(mediaSnapshot, { submarket: '东城商务区', grade: 'A', variant: 1 });
    expect(dong0?.submarkets).toContain('东二环-东直门');
    expect(dong1?.submarkets).toContain('东二环-东直门');
    expect(dong0?.publicUrl).not.toBe(dong1?.publicUrl);
    expect(selectMarketReference(mediaSnapshot, { submarket: '完全无匹配的测试片区', grade: 'A' })?.category).toBe('architecture-details');
  });
});
