import { WorkspaceState } from '@/src/features/colliers-ai/client/ColliersAiErrorBoundary';

export default function Loading() {
  return <WorkspaceState title="正在加载 Colliers AI" loading />;
}
