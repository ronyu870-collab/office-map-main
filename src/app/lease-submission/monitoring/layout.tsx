import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { formatTitleSegment } from '@/src/lib/pageTitle';

export const metadata: Metadata = {
  title: formatTitleSegment('团队监控', '租赁成交'),
};

export default function LeaseMonitoringLayout({ children }: { children: ReactNode }) {
  return children;
}
