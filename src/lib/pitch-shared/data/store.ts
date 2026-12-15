import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { loadDataAuthority, verifyQueryIdentity, type VerifiedQueryIdentity } from '@/src/lib/business-core/authority/serverAuthority';
import { fileReferenceSchema, type FileReference } from '../contracts/file-reference';
import { createHash } from 'node:crypto';

export type PitchContext = { client: SupabaseClient; identity: VerifiedQueryIdentity; signal: AbortSignal };
export type PitchDependencies = { client: SupabaseClient; enabled: boolean };
export function pitchDependencies(): PitchDependencies {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error('PITCH_UNAVAILABLE');
  return { client: createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.any([...(init?.signal ? [init.signal] : []), AbortSignal.timeout(15000)]) }) } }), enabled: true };
}
export async function authorizePitch(request: Request, dependencies: PitchDependencies, onVerified?: (identity: VerifiedQueryIdentity) => void): Promise<PitchContext> {
  // Reject all simulation headers, including self-targeting. A pilot must never
  // use a real admin token to expand an effective user's grants or private drafts.
  const identity = await verifyQueryIdentity(request, dependencies.client);
  onVerified?.(identity);
  if (!dependencies.enabled) throw new Error('PITCH_DENIED');
  await loadDataAuthority(dependencies.client, identity, request.signal, 'pitch');
  return { client: dependencies.client, identity, signal: AbortSignal.any([request.signal, AbortSignal.timeout(30000)]) };
}
export async function pitchRpc(ctx: PitchContext, input: Record<string, unknown>): Promise<unknown> {
  ctx.signal.throwIfAborted();
  if (ctx.identity.expiresAt <= Date.now()) throw new Error('PITCH_DENIED');
  return callPitchRpc(ctx, input);
}
async function callPitchRpc(ctx: PitchContext, input: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await ctx.client.rpc('pitch_studio_access', { p_actor: ctx.identity.actorId, p_session: ctx.identity.sessionId, p_input: input }).abortSignal(ctx.signal);
  if (error) {
    if (error.code === 'PT401') throw new Error('QUERY_UNAUTHENTICATED');
    if (error.code === '42501') throw new Error('PITCH_DENIED');
    if (error.code === '23505') throw new Error('PITCH_CONFLICT');
    if (error.message === 'PITCH_INVALID') throw new Error('PITCH_INVALID');
    throw new Error('PITCH_UNAVAILABLE');
  }
  return data;
}
export async function persistRenderExportFailure(ctx: PitchContext, input: {
  projectId: string; exportId: string; audience?: 'internal' | 'client';
  workerToken: string; beforeClaim: boolean; errorCode: string;
}) {
  // A live identity is required to settle a queued receipt. An already
  // committed claim can be settled using its token after identity expiry.
  const beforeClaim = input.beforeClaim && ctx.identity.expiresAt > Date.now();
  await callPitchRpc({ ...ctx, signal: AbortSignal.timeout(5000) }, { ...input, beforeClaim, action: 'export_fail' });
}
export const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export function makeFile(path: string, mime: string, bytes: Uint8Array): FileReference {
  return fileReferenceSchema.parse({ bucket: 'pitch-studio-private', path, mime, size: bytes.length, sha256: digest(bytes) });
}
export async function uploadFile(ctx: PitchContext, file: FileReference, bytes: Uint8Array) {
  fileReferenceSchema.parse(file);
  if (bytes.length !== file.size || digest(bytes) !== file.sha256) throw new Error('PITCH_INVALID');
  const { error } = await ctx.client.storage.from(file.bucket).upload(file.path, bytes, { contentType: file.mime, upsert: false });
  // Immutable paths; retries may only reuse identical bytes, never overwrite.
  if (error) {
    const prior = await ctx.client.storage.from(file.bucket).download(file.path);
    if (prior.error || !prior.data || prior.data.size !== file.size || digest(new Uint8Array(await prior.data.arrayBuffer())) !== file.sha256) throw new Error('PITCH_STORAGE_UNAVAILABLE');
  }
}
export async function readFile(ctx: PitchContext, file: FileReference): Promise<Uint8Array> {
  fileReferenceSchema.parse(file);
  const { data, error } = await ctx.client.storage.from(file.bucket).download(file.path);
  if (error || !data || data.size !== file.size) throw new Error('PITCH_STORAGE_UNAVAILABLE');
  const bytes = new Uint8Array(await data.arrayBuffer());
  if (digest(bytes) !== file.sha256) throw new Error('PITCH_SOURCE_CHANGED');
  return bytes;
}
export const mediaRowSchema = z.object({ id: z.uuid(), version: z.number().int().positive(), storage_path: z.string(), mime: z.string(), sha256: z.string(), size_bytes: z.coerce.number() });
