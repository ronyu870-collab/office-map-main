import { NextResponse, type NextRequest } from 'next/server';
import { projectionDenial } from '@/src/lib/server/impersonationGuard';

// Every authenticated API request passes here, including routes using a
// privileged database client that would otherwise bypass table policies.
export async function proxy(request: NextRequest) {
  if (request.nextUrl.pathname.replace(/\/$/, '') === '/api/admin/impersonate') return NextResponse.next();
  return await projectionDenial(request) ?? NextResponse.next();
}

export const config = { matcher: '/api/:path*' };
