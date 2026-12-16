import 'server-only';
import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { getShareStatus } from '@/src/lib/shared-intelligence/delivery';
import { pitchDependencies } from '../data/store';

const derive = promisify(scrypt);
// Advance this version when updated copy rules can invalidate an existing slide image.
export const CLIENT_SHARE_COPY_POLICY = 'client-copy/3';
const policySchema = z.strictObject({
  allowPdf: z.boolean(),
  password: z.strictObject({ salt: z.hex().length(32), digest: z.hex().length(64) }).optional(),
});
type Secret = NonNullable<z.infer<typeof policySchema>['password']>;
export async function sharePolicy(allowPdf: boolean, password?: string) {
  if (!password) return { allowPdf };
  const salt = randomBytes(16).toString('hex');
  const digest = (await derive(password, salt, 32) as Buffer).toString('hex');
  return { allowPdf, password: { salt, digest } };
}
export const shareCookie = (id: string) => 'pitch-share-' + id;
function ticket(id: string, secret: Secret, expires: string) {
  return createHmac('sha256', Buffer.from(secret.digest, 'hex')).update(id + '/' + expires).digest('hex');
}
function matches(a: string, b: string) {
  return /^[a-f0-9]{64}$/.test(a) && timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

// Service-only RPC revalidates the owner, project revision and expiry on every read.
// The policy is stripped by presentationDeckSchema before a scene crosses the server boundary.
async function loadShare(id: string) {
  const { client } = pitchDependencies();
  const { data, error } = await client.rpc('pitch_workspace_v2_share_read', { p_share: id })
    .abortSignal(AbortSignal.timeout(3500));
  if (error) throw new Error('PITCH_SHARE_UNAVAILABLE');
  if (data === null) return null;
  if (data.status === 'expired' || data.status === 'revoked') return { status: data.status as 'expired' | 'revoked' };
  if (data.status !== 'ready' || (data.edition !== undefined && data.edition !== 'client')
    || getShareStatus({ expires_at: data.expiresAt, revoked_at: data.revokedAt ?? data.revoked_at ?? null }) !== 'active') return { status: 'unavailable' } as const;
  // An older raster can contain source or footer copy absent from the reading view.
  if (data.deck?.clientCopyPolicy !== CLIENT_SHARE_COPY_POLICY) return { status: 'unavailable' } as const;
  const policy = policySchema.parse(data.deck.access === undefined ? { allowPdf: false } : data.deck.access);
  return { status: 'ready', data, policy } as const;
}

// A retry may return a prior receipt. Never present that link as using a different policy.
export async function verifySharePolicy(id: string, allowPdf: boolean, password?: string) {
  const saved = await loadShare(id);
  if (saved?.status !== 'ready' || saved.policy.allowPdf !== allowPdf) return false;
  const secret = saved.policy.password;
  if (!secret || !password) return !secret && !password;
  return matches((await derive(password, secret.salt, 32) as Buffer).toString('hex'), secret.digest);
}

export async function accessShare(id: string, request?: Request, password?: string) {
  const saved = await loadShare(id);
  if (saved?.status !== 'ready') return saved;
  const { policy, data } = saved;
  const secret = policy.password;
  if (secret) {
    const name = shareCookie(id);
    if (password !== undefined) {
      const digest = (await derive(password, secret.salt, 32) as Buffer).toString('hex');
      if (matches(digest, secret.digest)) {
        const expires = String(Math.min(Date.parse(data.expiresAt), Date.now() + 3600_000));
        return { status: 'unlocked', expires, value: expires + '.' + ticket(id, secret, expires) } as const;
      }
      return { status: 'locked' } as const;
    }
    const value = request ? request.headers.get('cookie')?.split(/;\s*/).find(c => c.startsWith(name + '='))?.slice(name.length + 1)
      : (await cookies()).get(name)?.value;
    const [expires, sig] = value?.split('.') ?? [];
    if (!(Number(expires) > Date.now()) || !sig || !matches(sig, ticket(id, secret, expires))) return { status: 'locked' } as const;
  }
  return { status: 'ready', data, allowPdf: policy.allowPdf } as const;
}
