'use client';

import Image, { type ImageProps } from 'next/image';
import { useState } from 'react';
import { searchMediaCatalog, type MediaSearch } from '@/src/lib/media-library/catalog';
import { useMediaCatalog } from '@/src/lib/media-library/use-media-catalog';

type Props = Omit<ImageProps, 'src' | 'onError'> & { src?: string; fallbackSrc: string };

export function MediaLibraryImage({ src, fallbackSrc, alt, ...props }: Props) {
  const [failed, setFailed] = useState<string>();
  return <Image {...props} alt={alt} unoptimized src={src && failed !== src ? src : fallbackSrc}
    onError={() => { if (src) setFailed(src); }} />;
}

export function CatalogImage({ query, ...props }: Omit<Props, 'src'> & { query: MediaSearch }) {
  const assets = useMediaCatalog();
  const [asset] = searchMediaCatalog(assets, { ...query, limit: 1 });
  return <MediaLibraryImage {...props} src={asset?.publicUrl} style={{ ...props.style,
    objectPosition: props.style?.objectPosition ?? (asset && `${asset.focalX}% ${asset.focalY}%`),
  }} />;
}
