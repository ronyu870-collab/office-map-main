'use client';

import { selectMarketReference } from '@/src/lib/media-library/market-reference';
import { useMediaCatalog } from '@/src/lib/media-library/use-media-catalog';
import { MediaLibraryImage } from './MediaLibraryImage';

export function MarketReferencePhoto({ submarket, grade, module, compact, className, variant }: {
  submarket?: string | null;
  grade?: string | null;
  module?: 'map' | 'research';
  compact?: boolean;
  className?: string;
  variant?: number;
}) {
  const assets = useMediaCatalog();
  const asset = selectMarketReference(assets, { submarket, grade, module, variant });
  return <figure className={className ?? (compact ? 'mt-2' : 'my-3 max-w-sm')}>
    <MediaLibraryImage src={asset?.publicUrl} fallbackSrc="/pitch-studio/cover-architectural-facade.webp"
      alt="" width={640} height={360} loading="lazy" className="aspect-video w-full rounded-md object-cover"
      style={{ objectPosition: asset && `${asset.focalX}% ${asset.focalY}%` }} />
    <figcaption className="mt-1 text-xs font-normal text-[var(--cd-color-text-secondary)]">商圈环境参考</figcaption>
  </figure>;
}
