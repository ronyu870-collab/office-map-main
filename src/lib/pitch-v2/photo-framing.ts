import type { PitchMedia } from './types';

const legacyY = { top: 0, center: 50, bottom: 100 };
const clamp = (value: number) => Math.max(0, Math.min(100, value));

export function pitchPhotoFocus(media: Pick<PitchMedia, 'position' | 'focalX' | 'focalY'>) {
  return { x: media.focalX ?? 50, y: media.focalY ?? legacyY[media.position ?? 'center'] };
}

export function pitchPhotoPosition(media: PitchMedia) {
  const { x, y } = pitchPhotoFocus(media);
  return `${x}% ${y}%`;
}

export function pitchPhotoSize(image: { width: number; height: number }, frame: { width: number; height: number }, fit: 'cover' | 'contain') {
  const scale = Math[fit === 'cover' ? 'max' : 'min'](frame.width / image.width, frame.height / image.height);
  return { width: image.width * scale, height: image.height * scale };
}

export function dragPitchPhoto(
  focus: { x: number; y: number }, movement: { x: number; y: number }, space: { x: number; y: number },
) {
  const shift = (value: number, delta: number, available: number) => Math.abs(available) < 1
    ? value : Math.round(clamp(value + delta * 100 / available) * 100) / 100;
  return { x: shift(focus.x, movement.x, space.x), y: shift(focus.y, movement.y, space.y) };
}

export function pitchCoverWindow(image: { width: number; height: number }, frame: { width: number; height: number }, focus: { x: number; y: number }) {
  const size = pitchPhotoSize(image, frame, 'cover');
  const width = Math.max(frame.width, Math.round(size.width));
  const height = Math.max(frame.height, Math.round(size.height));
  return {
    width, height,
    crop: { ...frame, left: Math.round((width - frame.width) * focus.x / 100), top: Math.round((height - frame.height) * focus.y / 100) },
  };
}

export function nudgePitchPhoto(media: PitchMedia, key: string) {
  const { x, y } = pitchPhotoFocus(media);
  switch (key) {
    case 'ArrowLeft': return { x: clamp(x - 2), y };
    case 'ArrowRight': return { x: clamp(x + 2), y };
    case 'ArrowUp': return { x, y: clamp(y - 2) };
    case 'ArrowDown': return { x, y: clamp(y + 2) };
  }
}
