import type { Metadata } from 'next';
import { ShareAndBookingManager } from '@/src/components/pitch-v2/ShareAndBookingManager';
import { AppHeader } from '@/src/components/ui/AppHeader';
import { formatTitleSegment } from '@/src/lib/pageTitle';

export const metadata: Metadata = {
  title: formatTitleSegment('分享与看房预约', 'PPT Studio'),
  robots: { index: false, follow: false },
};

export default async function PitchSharesPage({ searchParams }: { searchParams: Promise<{ requestId?: string | string[] }> }) {
  const { requestId } = await searchParams;
  return <div className="min-h-dvh min-w-0 bg-[var(--cd-color-canvas)]">
    <header className="border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface)]">
      <AppHeader title="分享与看房预约" homeHref="/intelligence/pitch" homePosition="start" homeLabel="返回演示" />
    </header>
    <main>
      <ShareAndBookingManager requestId={typeof requestId === 'string' ? requestId : undefined} />
    </main>
  </div>;
}
