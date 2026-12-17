import { Suspense } from 'react';
import type { Metadata } from 'next';
import { PitchHandoffProvider } from '@/src/components/pitch-shared/PitchHandoffLink';
import { formatTitleSegment, truncateTitleSegment } from '@/src/lib/pageTitle';
import { SubmarketAtlasPage } from './SubmarketAtlasPage';

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ submarket?: string | string[] }>;
}): Promise<Metadata> {
  const { submarket } = await searchParams;
  const requested = Array.isArray(submarket) ? submarket[0] : submarket;
  const label = truncateTitleSegment(requested, 16);
  return {
    title: label ? formatTitleSegment(label, '市场图鉴') : '北京 16 区市场图鉴',
    robots: { index: false, follow: false },
  };
}

export default function BeijingSubmarketAtlasRoute() {
  return (
    <PitchHandoffProvider>
      <Suspense fallback={null}>
        <SubmarketAtlasPage />
      </Suspense>
    </PitchHandoffProvider>
  );
}
