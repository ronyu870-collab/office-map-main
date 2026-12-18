import Image from 'next/image';
import { pitchBrowserImageSource, pitchMediaFallback, pitchPropertyReferenceLabel } from '@/src/lib/pitch-v2/image-source';
import { createContext, useContext, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { COLLIERS_BRAND_EN, COLLIERS_LOGO_PATH } from '@/src/lib/presentation/colliers-brand';
import { isPitchClientLogo, MAX_CLIENT_LOGO_BYTES } from '@/src/lib/pitch-v2/client-logo';
import { dragPitchPhoto, nudgePitchPhoto, pitchPhotoFocus, pitchPhotoPosition, pitchPhotoSize } from '@/src/lib/pitch-v2/photo-framing';
import type { PitchLanguage } from '@/src/lib/pitch-v2/locale';
import type { PitchDeck, PitchMedia } from '@/src/lib/pitch-v2/types';
import { CanvasBlockTrigger, CanvasIntelligence, useCanvasTouchSelection } from './CanvasIntelligence';
import styles from './pitch-v2.module.css';

export const PhotoAspectRatios = createContext<ReadonlyMap<PitchMedia, number>>(new Map());

type Focus = ReturnType<typeof pitchPhotoFocus>;
type Drag = { id: number; src: string; x: number; y: number; start: Focus; latest: Focus; space: Focus; moved: boolean };

export function Photo({ media, className, aspectRatio, onFrame, propertyReference }: {
  media: PitchMedia;
  className?: string;
  aspectRatio?: number;
  propertyReference?: { language?: PitchLanguage };
  onFrame?: (media: PitchMedia) => void;
}) {
  const ratio = useContext(PhotoAspectRatios).get(media) ?? aspectRatio;
  const actionPath = useContext(CanvasIntelligence)?.imagePaths?.get(media);
  const selectOnTouch = useCanvasTouchSelection();
  const image = useRef<HTMLImageElement>(null);
  const drag = useRef<Drag>(undefined);
  const suppressClick = useRef(false);
  const [preview, setPreview] = useState<Focus>();
  const [failed, setFailed] = useState<string>();
  const fallback = pitchMediaFallback(media);
  const src = failed === media.src ? fallback ?? media.src : pitchBrowserImageSource(media.src);
  const reference = propertyReference && pitchPropertyReferenceLabel(media, propertyReference.language);
  const percent = preview ? `${preview.x}% ${preview.y}%` : pitchPhotoPosition(media);

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    const img = image.current;
    if (event.target instanceof Element && event.target.closest('button')) return;
    if (!onFrame || !img?.naturalWidth || !event.isPrimary || event.button !== 0) return;
    const frame = { width: img.clientWidth, height: img.clientHeight };
    const rendered = pitchPhotoSize({ width: img.naturalWidth, height: img.naturalHeight }, frame, media.fit ?? 'cover');
    const start = pitchPhotoFocus(media);
    suppressClick.current = false;
    drag.current = { id: event.pointerId, src: media.src, x: event.clientX, y: event.clientY, start, latest: start, moved: false,
      space: { x: frame.width - rendered.width, y: frame.height - rendered.height } };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setPreview(start);
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    const x = event.clientX - gesture.x;
    const y = event.clientY - gesture.y;
    if (!gesture.moved && Math.hypot(x, y) < 3) return;
    gesture.moved = true;
    gesture.latest = dragPitchPhoto(gesture.start, { x, y }, gesture.space);
    setPreview(gesture.latest);
  }

  function finish(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    if (commit) move(event);
    drag.current = undefined;
    setPreview(undefined);
    if (!commit || !gesture.moved || gesture.src !== media.src) return;
    suppressClick.current = true;
    if (gesture.latest.x !== gesture.start.x || gesture.latest.y !== gesture.start.y) {
      onFrame?.({ ...media, focalX: gesture.latest.x, focalY: gesture.latest.y });
    }
  }

  return <div className={`${styles.photo} ${className ?? ''}`} data-frame={Boolean(onFrame) || undefined}
    data-framing={Boolean(preview) || undefined} data-photo-ratio={Boolean(ratio) || undefined}
    tabIndex={onFrame ? 0 : undefined} role={onFrame ? 'group' : undefined}
    aria-label={onFrame ? `调整构图 · ${media.alt}` : undefined}
    aria-keyshortcuts={onFrame ? 'ArrowUp ArrowDown ArrowLeft ArrowRight' : undefined}
    onKeyDown={event => {
      if (!onFrame || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const next = nudgePitchPhoto(media, event.key);
      if (!next) return;
      event.preventDefault();
      const current = pitchPhotoFocus(media);
      if (next.x !== current.x || next.y !== current.y) onFrame({ ...media, focalX: next.x, focalY: next.y });
    }}
    style={ratio ? { '--photo-ratio': ratio } as CSSProperties : undefined}
    onPointerDown={startDrag} onPointerMove={move} onPointerUp={event => finish(event, true)}
    onPointerCancel={event => finish(event, false)} onLostPointerCapture={event => finish(event, false)}
    onClick={event => {
      if (suppressClick.current) {
        suppressClick.current = false;
        event.preventDefault();
        event.stopPropagation();
      } else if (actionPath && selectOnTouch(event, { path: actionPath, label: '配图', kind: 'image' })) {
        event.preventDefault();
        event.stopPropagation();
      }
    }}>
    <Image ref={image} src={src} alt={media.alt} fill unoptimized draggable={false}
      onError={() => { if (fallback) setFailed(media.src); }}
      sizes="(max-width: 740px) 90vw, 650px" style={{ objectFit: media.fit ?? 'cover', objectPosition: percent }} />
    {preview && <span className={styles.photoFrameBadge} aria-hidden="true">
      构图 {Math.round(preview.x)}% · {Math.round(preview.y)}%
    </span>}
    {reference && <span className={styles.propertyReference}>{reference}</span>}
    {actionPath && <CanvasBlockTrigger path={actionPath} label="配图" kind="image" />}
  </div>;
}

export function CoverBrand({ brand, logo, onChange, official = false }: {
  brand: string;
  logo?: PitchDeck['clientLogo'];
  onChange?: (logo?: PitchDeck['clientLogo']) => void;
  official?: boolean;
}) {
  const layer = useRef<HTMLDetailsElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const uploadVersion = useRef(0);
  const [error, setError] = useState(false);
  const approved = logo && isPitchClientLogo(logo.src) ? logo : undefined;

  function close() {
    if (!layer.current) return;
    layer.current.open = false;
    layer.current.querySelector('summary')?.focus();
  }

  async function upload(file?: File) {
    if (!file) return;
    const version = ++uploadVersion.current;
    const fail = () => { if (version === uploadVersion.current) setError(true); };
    if (!file.size || file.size > MAX_CLIENT_LOGO_BYTES) { fail(); return; }
    try {
      const src = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      if (!isPitchClientLogo(src)) { fail(); return; }
      const decoded = new window.Image();
      decoded.src = src;
      await decoded.decode();
      if (version !== uploadVersion.current || !layer.current) return;
      onChange?.({ src, alt: file.name.replace(/\.[^.]+$/, '').trim().slice(0, 120) || undefined });
      setError(false);
      close();
    } catch { fail(); }
  }

  const mark = <>
    {official
      ? <Image className={styles.colliersBadge} src={COLLIERS_LOGO_PATH} alt={COLLIERS_BRAND_EN} width={296} height={169} unoptimized />
      : <strong>{brand}</strong>}
    {approved && <>
      <span className={styles.brandDivider} aria-hidden="true" />
      <Image className={styles.clientLogo} src={approved.src} alt={approved.alt ?? '客户标志'} width={110} height={27} unoptimized />
    </>}
  </>;
  if (!onChange) return <div className={styles.brandMark}>{mark}</div>;

  return <details ref={layer} className={styles.coverBrand} data-pitch-layer onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
  }}>
    <summary className={styles.brandMark} aria-label={`${brand} · 客户联名`}>{mark}</summary>
    <div className={`${styles.photoOptions} ${styles.brandOptions}`}>
      <input ref={input} type="file" hidden aria-label="客户标志" accept="image/png,image/jpeg,image/webp"
        onChange={event => { void upload(event.target.files?.[0]); event.target.value = ''; }} />
      <button type="button" onClick={() => input.current?.click()}>上传客户 Logo</button>
      {approved && <button type="button" onClick={() => {
        uploadVersion.current++;
        onChange();
        setError(false);
        close();
      }}>移除</button>}
      {error && <div className={styles.brandError} role="alert">图片无效或过大</div>}
    </div>
  </details>;
}
