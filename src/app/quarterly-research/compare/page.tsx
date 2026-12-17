import type { Metadata } from 'next';
import { PitchHandoffProvider } from '@/src/components/pitch-shared/PitchHandoffLink';
import { formatEditionLabel } from '@/src/lib/pageTitle';
import { QuarterlyResearchCompare } from './QuarterlyResearchCompare';
import { QuarterlyResearch } from '../QuarterlyResearch';

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ reader?: string | string[]; edition?: string | string[] }>;
}): Promise<Metadata> {
  const { reader, edition } = await searchParams;
  const mode = Array.isArray(reader) ? reader[0] : reader;
  const period = formatEditionLabel(Array.isArray(edition) ? edition[0] : edition);
  const title = mode === 'classic'
    ? (period ? `${period} 季度研究（经典版）` : '北京写字楼季度研究（经典版）')
    : (period ? `${period} 新老季报对照` : '新老季报对照');
  return {
    title,
    robots: { index: false, follow: false },
  };
}

export default async function Page({ searchParams }: { searchParams: Promise<{ reader?: string | string[] }> }) {
  const { reader } = await searchParams;
  return <PitchHandoffProvider>{reader === 'classic' ? <QuarterlyResearch /> : <QuarterlyResearchCompare />}</PitchHandoffProvider>;
}
