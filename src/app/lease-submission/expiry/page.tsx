import type { Metadata } from 'next';
import { LeaseExpiryTimeline } from '@/src/components/lease/LeaseExpiryTimeline';
import { assigneeFilterSchema } from '@/src/lib/leaseExpiry/contracts';
import { formatTitleSegment } from '@/src/lib/pageTitle';

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ source?: string | string[] }>;
}): Promise<Metadata> {
  const { source } = await searchParams;
  const resolved = Array.isArray(source) ? source[0] : source;
  return {
    title: formatTitleSegment(resolved === 'history' ? '历史租约到期' : '租约到期', '租赁成交'),
  };
}

export default async function LeaseExpiryPage({ searchParams }: {
  searchParams: Promise<{ assignedTo?: string | string[]; source?: string | string[] }>;
}) {
  const { assignedTo, source } = await searchParams;
  const input = assigneeFilterSchema.safeParse(assignedTo);
  return <LeaseExpiryTimeline source={source === 'history' ? 'history' : 'live'} initialAssignee={input.success ? input.data : ''} />;
}
