import type { Metadata } from 'next';
import { formatTitleSegment, resolveAdminTitleSegments } from '@/src/lib/pageTitle';
import { AdminPageClient } from './AdminPageClient';

function firstParam(value: string | string[] | undefined): string | null {
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const params = await searchParams;
  const segments = resolveAdminTitleSegments({
    section: firstParam(params.section),
    tab: firstParam(params.tab),
    filter: firstParam(params.filter),
    auditView: firstParam(params.view),
  });
  return {
    title: formatTitleSegment(...segments),
    robots: { index: false, follow: false },
  };
}

export default function AdminPage() {
  return <AdminPageClient />;
}
