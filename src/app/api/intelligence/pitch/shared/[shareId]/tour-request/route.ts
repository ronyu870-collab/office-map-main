import { postShareEngagement } from '@/src/lib/pitch-shared/workspace/share-engagement';

export async function POST(request: Request, { params }: { params: Promise<{ shareId: string }> }) {
  return postShareEngagement(request, (await params).shareId, 'tour-request');
}
