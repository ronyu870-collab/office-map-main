'use client';

import { useEffect, useState } from 'react';
import { MarketReferencePhoto } from '@/src/components/ui/MarketReferencePhoto';
import { loadSubmarketCover } from '@/src/services/submarketCoverClient';

export function SubmarketCoverFigure({ name, hasCover = true }: { name: string; hasCover?: boolean }) {
  return hasCover ? <SubmarketCover key={name} name={name} /> : <SubmarketCoverReference name={name} />;
}

function SubmarketCoverReference({ name }: { name: string }) {
  return <MarketReferencePhoto submarket={name} className="submarket-cover submarket-cover-reference" />;
}

function SubmarketCover({ name }: { name: string }) {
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

  if (src === null) return <SubmarketCoverReference name={name} />;
  return <figure className="submarket-cover" aria-hidden={!src || undefined}>
    {src && (
      // eslint-disable-next-line @next/next/no-img-element -- The authenticated cover is a browser-local blob.
      <img src={src} alt={name + '建筑风貌'} decoding="async" onError={() => setSrc(null)} />
    )}
  </figure>;
}
