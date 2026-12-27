import type { Metadata } from 'next';
import { QuarterlyCompare } from '@/src/app/quarterly-research/v3/QuarterlyCompare';

export const metadata: Metadata = {
  title: '北京写字楼季度研究对照',
  robots: { index: false, follow: false },
};

export default function Page() {
  return <QuarterlyCompare />;
}
