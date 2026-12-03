'use client';

import { WorkspaceRecovery } from '@/src/features/colliers-ai/client/ColliersAiErrorBoundary';

export default function AiError({ unstable_retry }: { unstable_retry: () => void }) {
  return <WorkspaceRecovery retry={unstable_retry} />;
}
