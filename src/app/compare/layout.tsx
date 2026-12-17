import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { PitchHandoffProvider } from '@/src/components/pitch-shared/PitchHandoffLink';

export const metadata: Metadata = {
  title: '楼宇对比',
};

export default function CompareLayout({ children }: { children: ReactNode }) {
  return <PitchHandoffProvider>{children}</PitchHandoffProvider>;
}
