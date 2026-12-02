// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createEvidence, createEvidencePackage, verifyEvidence, verifyEvidencePackage, type EvidenceInput } from './index';

vi.mock('server-only', () => ({}));

const policy = { actorId: 'actor', effectiveUserId: 'actor', sessionId: 'session', policyVersion: 'v1', permissionRevision: 'r1',
  classification: 'internal', exportAllowedAtRead: true, externalModel: 'requires_disclosure_check' } as const;
const input = {
  entityIds: ['b', 'a', 'b'], sourceType: 'building_metrics', sourceVersion: 'source-v1',
  observedAt: null, period: { year: 2026, quarter: 2 }, metric: 'rent', value: { sample: [{ amount: '123.0000001' }] },
  unit: 'CNY/m2/month', scope: { inventory: 'tracked' }, quality: { valid: 1 }, accessPolicy: policy,
} satisfies EvidenceInput;

describe('evidence integrity', () => {
  it('canonicalizes order, deep-freezes values and detaches inputs', () => {
    const draft = structuredClone(input);
    const evidence = createEvidence(draft);
    draft.value.sample[0].amount = '999';
    expect(evidence.value).toEqual(input.value);
    expect(Object.isFrozen(evidence)).toBe(true);
    for (const object of [evidence.value, (evidence.value as typeof input.value).sample,
      (evidence.value as typeof input.value).sample[0], evidence.accessPolicy]) expect(Object.isFrozen(object)).toBe(true);
    const equivalent = createEvidence({ ...input, entityIds: ['a', 'b'], period: { quarter: 2, year: 2026 } });
    expect(equivalent).toEqual(evidence);
    expect(verifyEvidence(JSON.parse(JSON.stringify(evidence)))).toBe(true);
  });

  it('rejects changed values, version, policy, digest or ID', () => {
    const evidence = createEvidence(input);
    for (const edit of [{ value: 12 }, { sourceVersion: 'bogus' }, { digest: 'fake' }, { evidenceId: 'fake' },
      { accessPolicy: { ...policy, exportAllowedAtRead: false } }]) expect(verifyEvidence({ ...evidence, ...edit })).toBe(false);
    expect(() => createEvidence({ ...input, value: Infinity })).toThrow('EVIDENCE_INVALID_VALUE');
    expect(() => createEvidence({ ...input, value: [, 'sparse'] } as EvidenceInput)).toThrow('EVIDENCE_INVALID_VALUE');
  });

  it('builds deterministic packages and preserves per-entry export and disclosure policy', () => {
    const a = createEvidence(input);
    const b = createEvidence({ ...input, sourceVersion: 'source-v2', accessPolicy: { ...policy, permissionRevision: 'r2',
      classification: 'restricted', exportAllowedAtRead: false, externalModel: 'prohibited' } });
    const bundle = createEvidencePackage([a, b, a]);
    expect(bundle).toEqual(createEvidencePackage([b, a]));
    expect(bundle.evidence).toHaveLength(2);
    expect(bundle.accessPolicies).toContainEqual(b.accessPolicy);
    expect(Object.isFrozen(bundle.evidence)).toBe(true);
    expect(verifyEvidencePackage(JSON.parse(JSON.stringify(bundle)), bundle.digest)).toBe(true);
    expect(verifyEvidencePackage({ ...bundle, accessPolicies: [a.accessPolicy] })).toBe(false);
    expect(verifyEvidencePackage(bundle, 'unknown-digest')).toBe(false);
    expect(() => createEvidencePackage([{ ...a, value: 12 }])).toThrow('EVIDENCE_INTEGRITY_FAILED');
    expect(() => createEvidencePackage([a, createEvidence({ ...input, accessPolicy: { ...policy, sessionId: 'different' } })]))
      .toThrow('EVIDENCE_ACCESS_SCOPE_MISMATCH');
  });
});
