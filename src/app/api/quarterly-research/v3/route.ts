import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import type { NextRequest } from 'next/server';
import { buildOfficialReport } from '@/src/lib/quarterly-research/reading/officialReport';
import { serveReading } from './serve';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = withAuditOutcome('quarterly-research/v3', async function (request: NextRequest) {
  return serveReading(request, buildOfficialReport);
});

export const HEAD = withAuditOutcome('quarterly-research/v3', async function (request: NextRequest) {
  return serveReading(request, null);
});
