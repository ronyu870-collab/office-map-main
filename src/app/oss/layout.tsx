import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: '研究资料库',
};

export default function OssLayout({ children }: { children: ReactNode }) {
  return children;
}
