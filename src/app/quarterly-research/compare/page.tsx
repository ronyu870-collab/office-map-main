import type { Metadata } from 'next';
import { PitchHandoffProvider } from '@/src/components/pitch/PitchHandoffLink';
import { QuarterlyResearchCompare } from './QuarterlyResearchCompare';

export const metadata: Metadata = {
  title: '新老季报对照｜高力国际',
  robots: { index: false, follow: false },
};

export default function Page() {
  const enabled = process.env.PITCH_STUDIO_ENABLED === 'true';
  return <PitchHandoffProvider enabled={enabled}><QuarterlyResearchCompare /></PitchHandoffProvider>;
}
