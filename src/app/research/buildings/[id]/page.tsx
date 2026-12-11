import { pitchStudioEnabled } from '@/src/config/runtimeModuleFlags';
import type { Metadata } from 'next';
import { PitchHandoffProvider } from '@/src/components/pitch-shared/PitchHandoffLink';
import { BuildingAssetDossier } from './BuildingAssetDossier';

export const metadata: Metadata = {
  title: '办公资产研究档案｜高力国际',
  robots: { index: false, follow: false },
};

export default async function BuildingAssetDossierRoute({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const enabled = pitchStudioEnabled();
  return (
    <PitchHandoffProvider enabled={enabled}>
      <BuildingAssetDossier buildingId={id} />
    </PitchHandoffProvider>
  );
}
