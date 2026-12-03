import { createClient } from '@supabase/supabase-js';
import type { NextRequest } from 'next/server';
import { MAP_SUBMARKETS, MAP_SUBMARKETS_SECONDARY, normalizeMapSubmarket } from '@/src/app/map/model/mapDomain';
import type { EffectiveRequestIdentity } from './impersonationAuth';

const allowedSubmarkets = new Set([...MAP_SUBMARKETS, ...MAP_SUBMARKETS_SECONDARY].filter(name => name !== '其他'));

export function submarketAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) return null;
  return createClient(url, secret, { auth: { autoRefreshToken: false, persistSession: false } });
}

export function validateName(request: NextRequest): string | null {
  const name = normalizeMapSubmarket(request.nextUrl.searchParams.get('submarket'));
  return allowedSubmarkets.has(name) ? name : null;
}

export function canReadSubmarketDraft(identity: EffectiveRequestIdentity): boolean {
  return identity.callerRole === 'admin' && identity.effectiveRole === 'admin' && !identity.isImpersonating;
}
