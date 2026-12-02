import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';

export type EvidenceValue = null | boolean | number | string | readonly EvidenceValue[] | { readonly [key: string]: EvidenceValue };
export type EvidenceAccessPolicy = Readonly<{
  actorId: string;
  effectiveUserId: string;
  sessionId: string;
  policyVersion: string;
  permissionRevision: string;
  classification: 'public' | 'internal' | 'confidential' | 'restricted';
  exportAllowedAtRead: boolean;
  externalModel: 'prohibited' | 'requires_disclosure_check';
}>;
export type EvidenceInput = Readonly<{
  entityIds: readonly string[];
  sourceType: string;
  sourceVersion: string;
  observedAt: string | null;
  period: EvidenceValue;
  metric: string;
  value: EvidenceValue;
  unit: string | null;
  scope: EvidenceValue;
  quality: EvidenceValue;
  accessPolicy: EvidenceAccessPolicy;
}>;
export type Evidence = EvidenceInput & Readonly<{ evidenceId: string; digest: string }>;
export type EvidencePackage = Readonly<{
  version: 'evidence-package/1';
  packageId: string;
  evidence: readonly Evidence[];
  accessPolicies: readonly EvidenceAccessPolicy[];
  digest: string;
}>;

const text = z.string().min(1);
const json = z.custom<EvidenceValue>(value => value !== undefined);
const inputSchema = z.strictObject({
  entityIds: z.array(text), sourceType: text, sourceVersion: text, observedAt: text.nullable(),
  period: json, metric: text, value: json, unit: text.nullable(), scope: json, quality: json,
  accessPolicy: z.strictObject({
    actorId: text, effectiveUserId: text, sessionId: text, policyVersion: text, permissionRevision: text,
    classification: z.enum(['public', 'internal', 'confidential', 'restricted']),
    exportAllowedAtRead: z.boolean(), externalModel: z.enum(['prohibited', 'requires_disclosure_check']),
  }).refine(policy => policy.classification !== 'restricted' || policy.externalModel === 'prohibited'),
});

/** Canonical JSON snapshot with no live references, accessors or coercion. */
function canonical(value: unknown, ancestors = new Set<object>()): EvidenceValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value === 0 ? 0 : value;
  if (typeof value !== 'object' || ancestors.has(value)) throw new Error('EVIDENCE_INVALID_VALUE');
  ancestors.add(value);
  try {
    const read = (key: string) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor?.enumerable || !('value' in descriptor)) throw new Error('EVIDENCE_INVALID_VALUE');
      return canonical(descriptor.value, ancestors);
    };
    if (Array.isArray(value)) {
      if (Reflect.ownKeys(value).length !== value.length + 1) throw new Error('EVIDENCE_INVALID_VALUE');
      return Object.freeze(Array.from({ length: value.length }, (_, index) => read(String(index))));
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new Error('EVIDENCE_INVALID_VALUE');
    const keys = Reflect.ownKeys(value);
    if (keys.some(key => typeof key !== 'string')) throw new Error('EVIDENCE_INVALID_VALUE');
    return Object.freeze(Object.fromEntries((keys as string[]).sort().map(key => [key, read(key)])));
  } finally {
    ancestors.delete(value);
  }
}

const hash = (domain: string, value: unknown) =>
  createHash('sha256').update(domain).update('\0').update(JSON.stringify(value)).digest('hex');

export function createEvidence(input: EvidenceInput): Evidence {
  const snapshot = canonical(input) as EvidenceInput;
  if (!inputSchema.safeParse(snapshot).success) throw new Error('EVIDENCE_INVALID_INPUT');
  const payload = canonical({ ...snapshot, entityIds: [...new Set(snapshot.entityIds)].sort() }) as EvidenceInput;
  const evidenceId = 'ev1-' + hash('evidence-id/1', payload);
  const digest = hash('evidence-digest/1', [evidenceId, payload]);
  return Object.freeze({ ...payload, evidenceId, digest });
}

/** Integrity against the recorded digest. Origin and current ACL are verified separately. */
export function verifyEvidence(evidence: Evidence, trustedDigest?: string): boolean {
  try {
    const original = canonical(evidence) as Evidence;
    const { evidenceId, digest, ...input } = original;
    const expected = createEvidence(input);
    return (trustedDigest === undefined || trustedDigest === digest) && expected.evidenceId === evidenceId && expected.digest === digest
      && JSON.stringify(canonical(expected)) === JSON.stringify(original);
  } catch {
    return false;
  }
}

/** Every entry retains its own ACL. Callers must recheck all applicable policies before delivery. */
export function createEvidencePackage(entries: readonly Evidence[]): EvidencePackage {
  const evidence = entries.map(entry => {
    const copy = canonical(entry) as Evidence;
    if (!verifyEvidence(copy)) throw new Error('EVIDENCE_INTEGRITY_FAILED');
    return copy;
  }).sort((a, b) => a.evidenceId < b.evidenceId ? -1 : a.evidenceId > b.evidenceId ? 1 : 0);
  const unique = Object.freeze([...new Map(evidence.map(entry => [entry.evidenceId, entry])).values()]);
  const first = unique[0]?.accessPolicy;
  if (first && unique.some(({ accessPolicy: p }) => p.actorId !== first.actorId
    || p.effectiveUserId !== first.effectiveUserId || p.sessionId !== first.sessionId)) {
    throw new Error('EVIDENCE_ACCESS_SCOPE_MISMATCH');
  }
  const accessPolicies = Object.freeze([...new Map(unique.map(entry => [JSON.stringify(entry.accessPolicy), entry.accessPolicy])).values()]);
  const version = 'evidence-package/1';
  const digest = hash(version, unique.map(entry => entry.digest));
  return Object.freeze({ version, packageId: 'ep1-' + digest, evidence: unique, accessPolicies, digest });
}

/** Validate transferred bytes against a server-held digest when available. */
export function verifyEvidencePackage(bundle: EvidencePackage, trustedDigest?: string): boolean {
  try {
    const original = canonical(bundle) as EvidencePackage;
    const expected = createEvidencePackage(original.evidence);
    return (trustedDigest === undefined || trustedDigest === expected.digest)
      && JSON.stringify(canonical(expected)) === JSON.stringify(original);
  } catch {
    return false;
  }
}
