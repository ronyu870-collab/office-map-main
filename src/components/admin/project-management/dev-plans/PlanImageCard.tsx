'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/src/components/ui';
import { readPlanImage } from '@/src/services/devPlanApi';
import type { PlanImage } from '@/src/lib/admin/dev-plans/model';
import { fieldClass } from './PlanSelect';

export type DraftImage = { id: string; caption: string; file?: File; saved?: PlanImage; pending?: boolean };

export function PlanImageCard({ image, planId, index, size, disabled, onMove, onCaption, onRemove, onPreview }: {
  image: DraftImage; planId: string; index: number; size: number; disabled: boolean;
  onMove: (amount: number) => void; onCaption: (caption: string) => void;
  onRemove: () => void; onPreview: (src: string, alt: string) => void;
}) {
  const label = image.file?.name ?? image.saved?.file_name ?? '参考截图';
  const [source, setSource] = useState<{ id: string; src: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!image.file && !image.saved) return;
    const controller = new AbortController();
    let url: string | undefined;
    const file = image.file ? Promise.resolve(image.file) : readPlanImage(planId, image.id, controller.signal);
    void file.then(blob => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setSource({ id: image.id, src: url });
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [image.file, image.id, image.saved, planId, attempt]);
  const src = source?.id === image.id ? source.src : null;

  return <li className="min-w-0">
    {src ? <button type="button" aria-label={'查看原图 ' + label} onClick={() => onPreview(src, image.caption || label)} className="block w-full rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface-alt)]">
      {/* Blob URL with an authenticated, unmodified screenshot. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={image.caption || label} className="aspect-video w-full object-contain" />
    </button> : <div className="flex aspect-video items-center justify-center rounded-[var(--cd-radius-md)] bg-[var(--cd-color-surface-alt)] text-sm">
      {failed ? <Button variant="ghost" onClick={() => { setFailed(false); retry(attempt + 1); }}>重试预览</Button> : image.pending && !image.file ? '正在找回草稿截图' : '正在读取截图'}
    </div>}
    <input aria-label={'图 ' + (index + 1) + ' 图注'} className={fieldClass + ' mt-2'} placeholder="添加图注" maxLength={240} value={image.caption} onChange={event => onCaption(event.target.value)} disabled={disabled} />
    <div className="flex flex-wrap gap-x-1">
      <Button variant="ghost" className="min-h-11" disabled={disabled || index === 0} aria-label={'上移图 ' + (index + 1)} onClick={() => onMove(-1)}>上移</Button>
      <Button variant="ghost" className="min-h-11" disabled={disabled || index === size - 1} aria-label={'下移图 ' + (index + 1)} onClick={() => onMove(1)}>下移</Button>
      <Button variant="ghost" className="min-h-11" disabled={disabled} aria-label={'删除图 ' + (index + 1)} onClick={onRemove}>删除</Button>
    </div>
  </li>;
}
