import type { Metadata } from 'next';
import { PitchPresenterWindow } from '@/src/components/pitch-v2/PitchPresenter';

export const metadata: Metadata = {
  title: '提词屏',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function PitchPresenterPage() {
  return <PitchPresenterWindow />;
}
