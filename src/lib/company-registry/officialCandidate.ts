import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { VerifiedQueryIdentity } from '@/src/lib/intelligence/query/serverAuthority';
import type { CompanyCandidate } from './names';

const validityMs = 20 * 60 * 1000;

function digest(secret: string, identity: VerifiedQueryIdentity, candidate: CompanyCandidate, expiry: number) {
  return createHmac('sha256', secret).update(JSON.stringify([
    'company-registry:official-candidate', identity.actorId, identity.sessionId, candidate.canonicalName, candidate.taxId ?? '', expiry,
  ])).digest();
}

export function signOfficialCandidate(secret: string, identity: VerifiedQueryIdentity, candidate: CompanyCandidate) {
  const expires = Date.now() + validityMs;
  return expires + '.' + digest(secret, identity, candidate, expires).toString('base64url');
}

export function validateOfficialCandidate(secret: string, identity: VerifiedQueryIdentity, candidate: CompanyCandidate, proof?: string) {
  const match = /^(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(proof ?? '');
  if (!match) return false;
  const expiry = Number(match[1]);
  if (expiry <= Date.now() || expiry > Date.now() + validityMs) return false;
  const signature = Buffer.from(match[2], 'base64url');
  const expected = digest(secret, identity, candidate, expiry);
  return signature.length === expected.length && timingSafeEqual(signature, expected);
}
