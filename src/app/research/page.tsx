import { Suspense } from 'react';
import type { Metadata } from 'next';
import { ResearchHubPage } from './ResearchHubPage';

export const metadata: Metadata = {
  title: '研究报告',
  robots: { index: false, follow: false },
};

export default function ResearchHubRoute() {
  return <Suspense fallback={null}><ResearchHubPage /></Suspense>;
}
