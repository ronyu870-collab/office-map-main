import type { Metadata } from 'next';
import { OccupierCompare } from './OccupierCompare';

export const metadata: Metadata = {
  title: '企业办公需求洞察对照',
  robots: { index: false, follow: false },
};

export default function Page() {
  return <OccupierCompare />;
}
