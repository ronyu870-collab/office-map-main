import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PitchPresentation, PitchShareMessage } from '@/src/components/pitch-v2/PitchPresentation';
import { pitchSharePath } from '@/src/lib/pitch-shared/workspace/shareLink';
import { readV2ClientShare } from '@/src/lib/pitch-shared/workspace/sharing-v2';
import { ShareUnlock } from '@/src/components/pitch-v2/ShareUnlock';

import { BRAND_TITLE, formatTitleSegment, truncateTitleSegment } from '@/src/lib/pageTitle';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ shareId: string }>;
}): Promise<Metadata> {
  const { shareId } = await params;
  const fallback = formatTitleSegment('客户演示', BRAND_TITLE);
  let title = fallback;
  if (pitchSharePath(shareId)) {
    try {
      const snapshot = await readV2ClientShare(shareId.toLowerCase());
      if (snapshot?.status === 'ready') {
        title = truncateTitleSegment(snapshot.deck.title, 18) ?? fallback;
      }
    } catch {
      // Keep neutral fallback when share lookup is unavailable.
    }
  }
  return {
    title,
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
  };
}

export default async function SharedPitchPage({ params }: { params: Promise<{ shareId: string }> }) {
  const { shareId } = await params;
  if (!pitchSharePath(shareId)) notFound();
  const id = shareId.toLowerCase();
  let snapshot: Awaited<ReturnType<typeof readV2ClientShare>>;
  try {
    snapshot = await readV2ClientShare(id);
  } catch {
    return <PitchShareMessage temporary />;
  }
  if (snapshot?.status === 'locked') return <ShareUnlock shareId={id} />;
  if (snapshot?.status === 'expired' || snapshot?.status === 'revoked') return <PitchShareMessage status={snapshot.status} />;
  if (snapshot?.status !== 'ready') return <PitchShareMessage />;
  return <PitchPresentation key={id} mode="client" deck={snapshot.deck} expiresAt={snapshot.expiresAt}
    shareId={id} allowPdf={snapshot.allowPdf} allowTourBooking={snapshot.allowTourBooking} />;
}
