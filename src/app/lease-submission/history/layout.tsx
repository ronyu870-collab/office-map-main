import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PitchHandoffProvider } from "@/src/components/pitch-shared/PitchHandoffLink";
import { formatTitleSegment } from "@/src/lib/pageTitle";

export const metadata: Metadata = {
  title: formatTitleSegment('成交数据库', '租赁成交'),
};

export default function LeaseHistoryLayout({ children }: { children: ReactNode }) {
  return <PitchHandoffProvider>
    {children}
  </PitchHandoffProvider>;
}
