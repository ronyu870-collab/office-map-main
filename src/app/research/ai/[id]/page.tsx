import type { Metadata } from 'next';
import { PitchHandoffProvider } from '@/src/components/pitch/PitchHandoffLink';
import { AiWebReportPage } from './AiWebReportPage';

export const metadata: Metadata = {
  title: 'AI 动态网页研究报告｜高力国际',
  robots: { index: false, follow: false },
};

export default async function AiWebReportRoute({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const enabled = process.env.PITCH_STUDIO_ENABLED === 'true';
  return (
    <PitchHandoffProvider enabled={enabled}>
      <AiWebReportPage reportId={id} />
    </PitchHandoffProvider>
  );
}
