import type { Metadata } from 'next';
import { PitchHandoffProvider } from '@/src/components/pitch-shared/PitchHandoffLink';
import { formatEditionLabel } from '@/src/lib/pageTitle';
import { QuarterlyResearchFlagship } from './QuarterlyResearchFlagship';

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ edition?: string | string[] }>;
}): Promise<Metadata> {
  const { edition } = await searchParams;
  const raw = Array.isArray(edition) ? edition[0] : edition;
  const period = formatEditionLabel(raw);
  return {
    title: period ? `${period} 季度研究` : '北京写字楼季度研究',
    robots: { index: false, follow: false },
  };
}

export default function QuarterlyResearchV2Page() {
  return (
    <PitchHandoffProvider>
      <QuarterlyResearchFlagship />
    </PitchHandoffProvider>
  );
}
