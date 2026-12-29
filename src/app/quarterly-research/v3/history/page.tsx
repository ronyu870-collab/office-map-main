import type { Metadata } from 'next';
import { HistoryReading } from './HistoryReading';

export const metadata: Metadata = {
  title: '北京甲级写字楼历史走势示意',
  robots: { index: false, follow: false },
};

export default function Page() {
  return <HistoryReading />;
}
