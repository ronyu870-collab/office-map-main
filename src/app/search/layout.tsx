import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: '统一搜索',
};

export default function SearchLayout({ children }: { children: ReactNode }) {
  return children;
}
