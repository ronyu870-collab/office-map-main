import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PitchHandoffProvider } from "@/src/components/pitch-shared/PitchHandoffLink";

export const metadata: Metadata = {
  title: '成交数据库',
};

export default function LeaseHistoryLayout({ children }: { children: ReactNode }) {
  return <PitchHandoffProvider>
    {children}
  </PitchHandoffProvider>;
}
