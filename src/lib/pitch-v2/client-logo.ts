export const MAX_CLIENT_LOGO_BYTES = 256 * 1024;
const MAX_CLIENT_LOGO_EDGE = 768;

function jpegSize(bytes: Uint8Array, view: DataView) {
  for (let offset = 2; offset + 8 < bytes.length && bytes[offset] === 0xff;) {
    const marker = bytes[offset + 1];
    if (marker === 0xff) { offset++; continue; }
    if (marker === 0xd9 || marker === 0xda) break;
    const length = view.getUint16(offset + 2);
    if (length < 2 || offset + 2 + length > bytes.length) break;
    if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 8) {
      return [view.getUint16(offset + 7), view.getUint16(offset + 5)];
    }
    offset += length + 2;
  }
  return [];
}

export function isPitchClientLogo(src: string) {
  if (src.length > Math.ceil(MAX_CLIENT_LOGO_BYTES / 3) * 4 + 32) return false;
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(src);
  if (!match || match[2].length % 4 !== 0) return false;
  const raw = atob(match[2]);
  if (raw.length > MAX_CLIENT_LOGO_BYTES || raw.length < 30 || btoa(raw) !== match[2]) return false;
  const bytes = Uint8Array.from(raw, character => character.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  let size: number[] = [];
  if (match[1] === 'png' && raw.startsWith('\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR') && raw.endsWith('IEND\xaeB\x60\x82')) {
    size = [view.getUint32(16), view.getUint32(20)];
  } else if (match[1] === 'jpeg' && raw.startsWith('\xff\xd8\xff') && raw.endsWith('\xff\xd9')) {
    size = jpegSize(bytes, view);
  } else if (match[1] === 'webp' && raw.startsWith('RIFF') && view.getUint32(4, true) + 8 === bytes.length && raw.slice(8, 12) === 'WEBP') {
    const header = raw.slice(12, 16);
    if (header === 'VP8X' && (bytes[20] & 2) === 0) {
      size = [1 + (view.getUint32(24, true) & 0xffffff), 1 + (view.getUint32(26, true) >>> 8)];
    } else if (header === 'VP8L' && bytes[20] === 0x2f) {
      const bits = view.getUint32(21, true);
      size = [1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff)];
    } else if (header === 'VP8 ' && raw.slice(23, 26) === '\x9d\x01\x2a') {
      size = [view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff];
    }
  }
  return size.length === 2 && size.every(edge => edge >= 1 && edge <= MAX_CLIENT_LOGO_EDGE);
}
