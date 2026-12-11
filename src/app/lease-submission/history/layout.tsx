import { pitchStudioEnabled } from '@/src/config/runtimeModuleFlags';
import type { ReactNode } from "react";
import { PitchHandoffProvider } from "@/src/components/pitch-shared/PitchHandoffLink";

export default function LeaseHistoryLayout({ children }: { children: ReactNode }) {
  return <PitchHandoffProvider enabled={pitchStudioEnabled()}>
    {children}
  </PitchHandoffProvider>;
}
