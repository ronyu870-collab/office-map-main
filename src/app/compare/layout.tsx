import type { ReactNode } from 'react';
import { PitchHandoffProvider } from '@/src/components/pitch-shared/PitchHandoffLink';

export default function CompareLayout({ children }: { children: ReactNode }) {
  return <PitchHandoffProvider>{children}</PitchHandoffProvider>;
}
