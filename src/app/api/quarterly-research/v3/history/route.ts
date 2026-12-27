import type { NextRequest } from 'next/server';
import { buildIllustrativeHistory } from '@/src/lib/quarterly-research/reading/historyIllustration';
import { serveReading } from '../serve';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  return serveReading(request, buildIllustrativeHistory);
}

export async function HEAD(request: NextRequest) {
  return serveReading(request, null);
}
