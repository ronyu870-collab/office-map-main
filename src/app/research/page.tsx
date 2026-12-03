import type { Metadata } from 'next';
import { ResearchHubPage } from './ResearchHubPage';

export const metadata: Metadata = {
  title: '研究报告中心｜高力国际',
  robots: { index: false, follow: false },
};

export default function ResearchHubRoute() {
  return <ResearchHubPage />;
}
