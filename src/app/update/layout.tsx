import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: '季度填报',
};

export default function UpdateLayout({ children }: { children: ReactNode }) {
  return children;
}
