import type { Metadata } from 'next';
import { PitchPresenterWindow } from '@/src/components/pitch-v2/PitchPresenter';
import { formatTitleSegment } from '@/src/lib/pageTitle';

export const metadata: Metadata = {
  title: formatTitleSegment('提词屏', 'PPT Studio'),
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function PitchPresenterPage() {
  return <PitchPresenterWindow />;
}
