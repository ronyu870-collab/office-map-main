import type { Metadata } from 'next';
import { QuarterlyReading } from './QuarterlyReading';

export const metadata: Metadata = {
  title: '北京写字楼季度研究',
  robots: { index: false, follow: false },
};

export default function Page() {
  return <QuarterlyReading />;
}
