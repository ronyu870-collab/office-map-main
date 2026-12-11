import { pitchStudioEnabled } from '@/src/config/runtimeModuleFlags';
import type { Metadata } from 'next';
import { PitchHandoffProvider } from '@/src/components/pitch-shared/PitchHandoffLink';
import { QuarterlyResearchCompare } from './QuarterlyResearchCompare';
import { QuarterlyResearch } from '../QuarterlyResearch';

export const metadata: Metadata = {
  title: '新老季报对照｜高力国际',
  robots: { index: false, follow: false },
};

export default async function Page({ searchParams }: { searchParams: Promise<{ reader?: string | string[] }> }) {
  const enabled = pitchStudioEnabled();
  const { reader } = await searchParams;
  return <PitchHandoffProvider enabled={enabled}>{reader === 'classic' ? <QuarterlyResearch /> : <QuarterlyResearchCompare />}</PitchHandoffProvider>;
}
