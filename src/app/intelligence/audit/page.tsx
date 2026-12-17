import type { Metadata } from 'next';
import { AiAuditWorkspace } from '@/src/components/intelligence/audit/AiAuditWorkspace';

export const metadata: Metadata = {
  title: 'AI 提问审计',
  robots: { index: false, follow: false },
};

export default function AiAuditPage() {
  return <AiAuditWorkspace />;
}
