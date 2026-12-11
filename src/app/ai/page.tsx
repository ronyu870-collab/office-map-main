import { pitchStudioEnabled } from '@/src/config/runtimeModuleFlags';
import { PitchHandoffProvider } from '@/src/components/pitch-shared/PitchHandoffLink';
import type { Metadata } from 'next';
import { ColliersAiWorkspace } from '@/src/features/colliers-ai/client/ColliersAiWorkspace';
import { ColliersAiErrorBoundary } from '@/src/features/colliers-ai/client/ColliersAiErrorBoundary';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Colliers AI | 高力国际', robots: { index: false, follow: false } };

export default function AiPage() {
  return <PitchHandoffProvider enabled={pitchStudioEnabled()}><ColliersAiErrorBoundary><ColliersAiWorkspace /></ColliersAiErrorBoundary></PitchHandoffProvider>;
}
