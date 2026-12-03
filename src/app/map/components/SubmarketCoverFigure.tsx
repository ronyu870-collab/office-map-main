'use client';

import { useEffect, useState } from 'react';
import { loadSubmarketCover } from '@/src/services/submarketCoverClient';

export function SubmarketCoverFigure({ name }: { name: string }) {
  const [src, setSrc] = useState<string | null>();

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;
    void loadSubmarketCover(name, controller.signal).then(image => {
      if (controller.signal.aborted) return;
      objectUrl = image ? URL.createObjectURL(image) : undefined;
      setSrc(objectUrl ?? null);
    }).catch(() => {
      if (!controller.signal.aborted) setSrc(null);
    });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [name]);

  if (src === null) return null;
  return <figure className="submarket-cover" aria-hidden={!src || undefined}>
    {src && (
      // eslint-disable-next-line @next/next/no-img-element -- The authenticated cover is a browser-local blob.
      <img src={src} alt={name + '建筑风貌'} decoding="async" onError={() => setSrc(null)} />
    )}
  </figure>;
}
