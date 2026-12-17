import type { Metadata } from 'next';
import { StackingPlanWorkspace } from '@/src/components/stacking-plan/StackingPlanWorkspace';
import { PitchHandoffProvider } from '@/src/components/pitch-shared/PitchHandoffLink';
import { brokerReturn } from '@/src/lib/broker/links';

export const metadata: Metadata = {
  title: 'Stacking Sheet',
  robots: { index: false, follow: false },
};

export default async function StackingPlanPage({
  params,
  searchParams,
}: {
  params: Promise<{ buildingId: string }>;
  searchParams: Promise<{ back?: string }>;
}) {
  const { buildingId } = await params;
  const { back } = await searchParams;
  return <PitchHandoffProvider>
    <StackingPlanWorkspace buildingId={buildingId} backHref={brokerReturn(back)} />
  </PitchHandoffProvider>;
}
