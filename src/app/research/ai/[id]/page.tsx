import { pitchStudioEnabled } from '@/src/config/runtimeModuleFlags';
import type { Metadata } from 'next';
import { PitchHandoffProvider } from '@/src/components/pitch-shared/PitchHandoffLink';
import { AiWebReportPage } from './AiWebReportPage';

export const metadata: Metadata = {
  title: '专题研究报告｜高力国际',
  robots: { index: false, follow: false },
};

export default async function AiWebReportRoute({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const enabled = pitchStudioEnabled();
  return (
    <PitchHandoffProvider enabled={enabled}>
      <AiWebReportPage reportId={id} />
    </PitchHandoffProvider>
  );
}
