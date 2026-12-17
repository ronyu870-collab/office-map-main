import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { BRAND_TITLE, formatDocumentTitle } from '@/src/lib/pageTitle';

export const metadata: Metadata = {
  title: formatDocumentTitle('登录', BRAND_TITLE),
};

export default function LoginLayout({ children }: { children: ReactNode }) {
  return children;
}
