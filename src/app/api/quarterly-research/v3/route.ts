import type { NextRequest } from 'next/server';
import { buildOfficialReport } from '@/src/lib/quarterly-research/reading/officialReport';
import { serveReading } from './serve';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  return serveReading(request, buildOfficialReport);
}

export async function HEAD(request: NextRequest) {
  return serveReading(request, null);
}
