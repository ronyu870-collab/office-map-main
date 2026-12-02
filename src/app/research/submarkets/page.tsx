import { Suspense } from 'react';
import type { Metadata } from 'next';
import { PitchHandoffProvider } from '@/src/components/pitch/PitchHandoffLink';
import { SubmarketAtlasPage } from './SubmarketAtlasPage';

export const metadata: Metadata = {
  title: '北京 16 区办公市场图鉴｜高力国际',
  robots: { index: false, follow: false },
};

export default function BeijingSubmarketAtlasRoute() {
  const enabled = process.env.PITCH_STUDIO_ENABLED === 'true';
  return (
    <PitchHandoffProvider enabled={enabled}>
      <Suspense fallback={null}>
        <SubmarketAtlasPage />
      </Suspense>
    </PitchHandoffProvider>
  );
}
