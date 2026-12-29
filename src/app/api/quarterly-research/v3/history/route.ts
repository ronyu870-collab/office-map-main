import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import type { NextRequest } from 'next/server';
import { buildIllustrativeHistory } from '@/src/lib/quarterly-research/reading/historyIllustration';
import { serveReading } from '../serve';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = withAuditOutcome('quarterly-research/v3/history', async function (request: NextRequest) {
  return serveReading(request, buildIllustrativeHistory);
});

export const HEAD = withAuditOutcome('quarterly-research/v3/history', async function (request: NextRequest) {
  return serveReading(request, null);
});
