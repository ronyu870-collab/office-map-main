'use client';

import Image from 'next/image';
import { useLayoutEffect, useState } from 'react';
import { useAppSession } from '@/src/components/SessionProvider';
import { PhotoCreditLine } from '@/src/components/ui/PhotoCreditLine';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { canReadQuarterlyResearch } from '@/src/config/quarterlyResearch';
import { resolvePhotoCredit, type CompactPhotoCredit } from '@/src/lib/building-photos/attribution';
import type { LinkedBuildingPhoto } from '@/src/lib/quarterly-research/flagshipTypes';
import { loadStoredBuildingPhoto } from '@/src/services/buildingPhotosClient';
import { createReadingContext } from '@/src/utils/readingAuditContext';
import base from '@/src/components/research-studio/reader/reader.module.css';
import styles from './quarterly.module.css';

type Photo = Pick<LinkedBuildingPhoto, 'id' | 'caption'>;
type Props = { buildingId: string; photos: readonly Photo[] };
type Mode = 'preview' | 'original';
type Picture = { url: string; preview: boolean; credit: CompactPhotoCredit | null };

function PictureView({ buildingId, photo, mode, retry, original }: {
  buildingId: string; photo: Photo; mode: Mode; retry: () => void; original: () => void;
}) {
  const [picture, setPicture] = useState<Picture | null>(null);
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let objectUrl: string | undefined;
    loadStoredBuildingPhoto(buildingId, photo.id, signal, mode, createReadingContext('quarterly_research'))
      .then(access => {
        if (signal.aborted) return;
        if (access.previewBlob) objectUrl = URL.createObjectURL(access.previewBlob);
        const url = objectUrl || access.url;
        if (!url || (!objectUrl && !/^https:\/\//i.test(url))) throw new Error('照片暂不可读');
        setPicture({ url, preview: access.is_preview,
          credit: resolvePhotoCredit(access, { includeUnattributedSource: true }) });
      }).catch(() => { if (!signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [buildingId, photo.id, mode]);

  if (failed) return <div className={base.row}>
    <span role="status">照片暂时无法显示。</span>
    <button type="button" className={base.action} onClick={retry}>重试</button>
  </div>;
  if (!picture) return <p role="status">正在载入照片…</p>;
  return <figure className={styles.projectPhoto}>
    <Image src={picture.url} unoptimized alt={photo.caption} width={900} height={560}
      referrerPolicy="no-referrer" onError={() => setFailed(true)} />
    <figcaption className={base.row}>
      {photo.caption}
      {picture.credit && <PhotoCreditLine credit={picture.credit} className={base.muted} />}
      {picture.preview && mode === 'preview' &&
        <button type="button" className={base.action} onClick={original}>查看原图</button>}
    </figcaption>
  </figure>;
}

function Gallery({ buildingId, photos }: Props) {
  const [selected, select] = useState<string>();
  const [mode, setMode] = useState<Mode>('preview');
  const [attempt, setAttempt] = useState(0);
  const photo = photos.find(item => item.id === selected);
  function choose(id?: string) {
    select(id);
    setMode('preview');
  }
  if (!photo) return <div className={base.row}>
    <button type="button" className={base.action} onClick={() => choose(photos[0].id)}>查看楼宇照片</button>
  </div>;
  return <div className={base.stack}>
    <div className={base.row}>
      {photos.length > 1 && <select aria-label="楼宇照片" value={photo.id} onChange={event => choose(event.target.value)}>
        {photos.map(item => <option key={item.id} value={item.id}>{item.caption}</option>)}
      </select>}
      <button type="button" className={base.action} onClick={() => choose()}>关闭照片</button>
    </div>
    <PictureView key={JSON.stringify([photo.id, mode, attempt])} buildingId={buildingId} photo={photo} mode={mode}
      retry={() => setAttempt(n => n + 1)} original={() => setMode('original')} />
  </div>;
}

export function QuarterlyProjectPhoto({ buildingId, photos }: Props) {
  const { session, status } = useAppSession();
  const { isImpersonating, targetUserId } = useImpersonation();
  if (!photos.length || status !== 'authenticated' || !session?.user.id || !session.session?.access_token
    || session.user.app_metadata?.must_change_password || !canReadQuarterlyResearch(session.role, isImpersonating)) return null;
  const scope = JSON.stringify([session.user.id, session.sessionId, targetUserId, buildingId, photos.map(item => item.id)]);
  return <Gallery key={scope} buildingId={buildingId} photos={photos} />;
}
