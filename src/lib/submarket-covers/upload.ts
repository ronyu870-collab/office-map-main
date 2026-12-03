import { createHash } from 'node:crypto';
import sharp from 'sharp';
import type { SUBMARKET_COVER_CONTENT_TYPES } from './model';

type Extension = keyof typeof SUBMARKET_COVER_CONTENT_TYPES;
export const MAX_SUBMARKET_COVER_BYTES = 2 * 1024 * 1024;

function matchesHeader(bytes: Buffer, ext: Extension) {
  switch (ext) {
    case 'webp':
      return bytes.length >= 20 && bytes.toString('latin1', 0, 4) === 'RIFF'
        && bytes.readUInt32LE(4) === bytes.length - 8
        && bytes.toString('latin1', 8, 12) === 'WEBP'
        && ['VP8 ', 'VP8L', 'VP8X'].includes(bytes.toString('latin1', 12, 16));
    case 'png':
      return bytes.length >= 45 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
        && bytes.readUInt32BE(8) === 13 && bytes.toString('latin1', 12, 16) === 'IHDR'
        && bytes.subarray(-12).equals(Buffer.from('0000000049454e44ae426082', 'hex'));
    case 'jpg':
    case 'jpeg':
      return bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'));
  }
}

export async function inspectSubmarketCover(bytes: Buffer, market: string, ext: Extension) {
  if (!bytes.length || bytes.length > MAX_SUBMARKET_COVER_BYTES) {
    throw new Error(market + '封面必须非空且不超过 2 MiB');
  }
  if (!matchesHeader(bytes, ext)) throw new Error(market + '封面文件头、结构或后缀无效');

  // libvips reads VP8/VP8L/VP8X, JPEG SOF and PNG IHDR. Decoding pixels also
  // catches damaged image data whose headers still report valid dimensions.
  const image = sharp(bytes, { failOn: 'warning', animated: true });
  const { format, width, height, pageHeight } = await image.metadata().catch(() => {
    throw new Error(market + '封面尺寸或结构无效');
  });
  if (format !== (ext === 'jpg' ? 'jpeg' : ext) || width <= 0 || (pageHeight ?? height) <= 0) {
    throw new Error(market + '封面尺寸、格式或后缀无效');
  }
  await image.stats().catch(() => {
    throw new Error(market + '封面图像数据无法解码');
  });

  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return { sha256, width, height: pageHeight ?? height };
}
