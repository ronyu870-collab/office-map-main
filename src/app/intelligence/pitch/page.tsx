import type { Metadata } from 'next';
import { PitchEntry } from '@/src/components/pitch-v2/PitchEntry';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'PPT Studio',
  robots: { index: false, follow: false },
};

export default function PitchPage() {
  return <PitchEntry />;
}
