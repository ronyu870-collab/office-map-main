import type { Metadata } from 'next';
import { PitchHandoffProvider } from '@/src/components/pitch/PitchHandoffLink';
import { QuarterlyResearchFlagship } from './QuarterlyResearchFlagship';

export const metadata: Metadata = {
  title: '北京写字楼季度研究｜高力国际',
  robots: { index: false, follow: false },
};

export default function QuarterlyResearchV2Page() {
  const enabled = process.env.PITCH_STUDIO_ENABLED === 'true';
  return (
    <PitchHandoffProvider enabled={enabled}>
      <QuarterlyResearchFlagship />
    </PitchHandoffProvider>
  );
}
