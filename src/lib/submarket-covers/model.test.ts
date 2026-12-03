// @vitest-environment node
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import { isSubmarketCoverPath, versionedSubmarketCoverPath } from './model';
import { inspectSubmarketCover, MAX_SUBMARKET_COVER_BYTES } from './upload';

let webp: Buffer, losslessWebp: Buffer, extendedWebp: Buffer, jpeg: Buffer, png: Buffer;

beforeAll(async () => {
  const image = sharp({ create: { width: 24, height: 16, channels: 3, background: '#296' } });
  const alpha = sharp({ create: { width: 24, height: 16, channels: 4, background: '#22996680' } });
  [webp, losslessWebp, extendedWebp, jpeg, png] = await Promise.all([
    image.clone().webp().toBuffer(),
    image.clone().webp({ lossless: true }).toBuffer(),
    alpha.webp().toBuffer(),
    image.clone().jpeg().toBuffer(),
    image.png().toBuffer(),
  ]);
});

describe('submarket cover upload validation', () => {
  it('reads VP8, VP8L, VP8X, JPEG SOF and PNG IHDR and uses the hash in the path', async () => {
    for (const [bytes, chunk] of [[webp, 'VP8 '], [losslessWebp, 'VP8L'], [extendedWebp, 'VP8X']] as const) {
      expect(bytes.toString('latin1', 12, 16)).toBe(chunk);
    }
    for (const [bytes, ext] of [
      [webp, 'webp'], [losslessWebp, 'webp'], [extendedWebp, 'webp'], [png, 'png'], [jpeg, 'jpg'], [jpeg, 'jpeg'],
    ] as const) {
      const { sha256, width, height } = await inspectSubmarketCover(bytes, 'CBD', ext);
      expect([width, height]).toEqual([24, 16]);
      expect(sha256).toMatch(/^[0-9a-f]{64}$/);
      const path = versionedSubmarketCoverPath('CBD', sha256, ext);
      expect(path).toBe(`submarket-covers/v1/cbd/cover-${sha256.slice(0, 12)}.${ext}`);
      expect(isSubmarketCoverPath(path, 'CBD')).toBe(true);
    }
  });

  it('rejects false extensions, missing headers and files outside the size limit', async () => {
    await expect(inspectSubmarketCover(jpeg, 'CBD', 'webp')).rejects.toThrow('后缀');
    await expect(inspectSubmarketCover(webp, 'CBD', 'png')).rejects.toThrow('后缀');
    await expect(inspectSubmarketCover(png, 'CBD', 'jpeg')).rejects.toThrow('后缀');
    await expect(inspectSubmarketCover(Buffer.from('not an image'), 'CBD', 'png')).rejects.toThrow('文件头');
    for (const size of [0, MAX_SUBMARKET_COVER_BYTES + 1]) {
      await expect(inspectSubmarketCover(Buffer.alloc(size), 'CBD', 'webp')).rejects.toThrow('2 MiB');
    }
  });

  it('rejects zero dimensions and damaged pixel data even with a recognized header', async () => {
    const invalidWebp = Buffer.from(webp);
    invalidWebp.writeUInt16LE(0, 26);
    await expect(inspectSubmarketCover(invalidWebp, 'CBD', 'webp')).rejects.toThrow('尺寸');

    const invalidJpeg = Buffer.from(jpeg);
    const sof = invalidJpeg.indexOf(Buffer.from('ffc0', 'hex'));
    expect(sof).toBeGreaterThan(0);
    invalidJpeg.writeUInt16BE(0, sof + 5);
    await expect(inspectSubmarketCover(invalidJpeg, 'CBD', 'jpg')).rejects.toThrow('尺寸');

    const invalidPng = Buffer.from(png);
    invalidPng.writeUInt32BE(0, 16);
    await expect(inspectSubmarketCover(invalidPng, 'CBD', 'png')).rejects.toThrow('尺寸');

    const corruptPng = Buffer.from(png);
    const idat = corruptPng.indexOf('IDAT');
    expect(idat).toBeGreaterThan(0);
    corruptPng[idat + 4] ^= 0xff;
    expect((await sharp(corruptPng).metadata()).width).toBe(24);
    await expect(inspectSubmarketCover(corruptPng, 'CBD', 'png')).rejects.toThrow('无法解码');
  });
});
