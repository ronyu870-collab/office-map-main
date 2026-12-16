import { Suspense } from 'react';
import type { Metadata } from 'next';
import { PitchHandoffProvider } from '@/src/components/pitch-shared/PitchHandoffLink';
import { SubmarketAtlasPage } from './SubmarketAtlasPage';

export const metadata: Metadata = {
  title: '北京 16 区办公市场图鉴｜高力国际',
  robots: { index: false, follow: false },
};

export default function BeijingSubmarketAtlasRoute() {
  return (
    <PitchHandoffProvider>
      <Suspense fallback={null}>
        <SubmarketAtlasPage />
      </Suspense>
    </PitchHandoffProvider>
  );
}
