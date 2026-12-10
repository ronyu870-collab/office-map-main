import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { PitchEvidenceReference } from './evidence-contract';

type ReferenceBody = Omit<PitchEvidenceReference, 'signature'>;

function evidenceSignature(body: ReferenceBody, actorId: string) {
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!secret) throw new Error('QUERY_AUTHORITY_UNAVAILABLE');
  return createHmac('sha256', secret).update('pitch-v2:evidence:v1\0').update(actorId).update('\0')
    .update(JSON.stringify(body)).digest('hex');
}

export function signPitchEvidence(body: ReferenceBody, actorId: string): PitchEvidenceReference {
  return { ...body, signature: evidenceSignature(body, actorId) };
}

export function verifyPitchEvidence({ signature, ...body }: PitchEvidenceReference, actorId: string) {
  const received = Buffer.from(signature, 'hex');
  const expected = Buffer.from(evidenceSignature(body, actorId), 'hex');
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) throw new Error('PITCH_SOURCE_CHANGED');
}
