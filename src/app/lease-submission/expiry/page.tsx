import { LeaseExpiryTimeline } from '@/src/components/lease/LeaseExpiryTimeline';
import { assigneeFilterSchema } from '@/src/lib/leaseExpiry/contracts';

export default async function LeaseExpiryPage({ searchParams }: {
  searchParams: Promise<{ assignedTo?: string | string[]; source?: string | string[] }>;
}) {
  const { assignedTo, source } = await searchParams;
  const input = assigneeFilterSchema.safeParse(assignedTo);
  return <LeaseExpiryTimeline source={source === 'history' ? 'history' : 'live'} initialAssignee={input.success ? input.data : ''} />;
}
