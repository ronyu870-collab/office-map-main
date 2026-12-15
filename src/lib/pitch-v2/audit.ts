import 'server-only';
import { randomUUID } from 'node:crypto';
import { createRpcAuditPort } from '@/src/lib/shared-intelligence/operations/query-audit/auditStore';
import type { PitchEvidenceRequest, PitchEvidenceResult } from './evidence-contract';

export function pitchAuditKeys() {
  const keyId = process.env.AI_QUERY_AUDIT_KEY_ID;
  const encryption = process.env.AI_QUERY_AUDIT_ENCRYPTION_KEY;
  const digest = process.env.AI_QUERY_AUDIT_DIGEST_KEY;
  if (keyId && /^[A-Za-z0-9_-]{1,80}$/.test(keyId) && encryption && /^[a-f0-9]{64}$/i.test(encryption)
    && digest && /^[a-f0-9]{64}$/i.test(digest) && encryption.toLowerCase() !== digest.toLowerCase()) {
    return { keyId, encryptionKey: Buffer.from(encryption, 'hex'), digestKey: Buffer.from(digest, 'hex') };
  }
}

export function createPitchEvidenceAudit(client: Parameters<typeof createRpcAuditPort>[0],
  actor: Parameters<typeof createRpcAuditPort>[1], authority: Parameters<ReturnType<typeof createRpcAuditPort>['receive']>[0]['authority']) {
  return async (tool: PitchEvidenceRequest['tool'], action: () => Promise<PitchEvidenceResult>, relaxed?: readonly string[]): Promise<PitchEvidenceResult> => {
    const keys = pitchAuditKeys();
    if (!keys) return { status: 'error', facts: [] };
    const audit = createRpcAuditPort(client, actor, keys);
    const requestId = randomUUID();
    await audit.receive({ requestId, submittedText: '', plan: { operation: 'pitch_evidence', tool }, authority });
    await audit.append(requestId, 'running', { permissionRevision: authority.permissionRevision });
    await audit.append(requestId, 'tool_started', { tool, ...(relaxed?.length && { relaxed }) });
    let result: PitchEvidenceResult;
    try {
      result = await action();
    } catch (error) {
      await audit.append(requestId, 'tool_finished', { tool, status: 'error', evidence: [] });
      await audit.append(requestId, 'failed', { operation: 'pitch_evidence' });
      throw error;
    }
    await audit.append(requestId, 'tool_finished', { tool, status: result.status, evidence: result.facts.map(({ id }) => id) });
    await audit.append(requestId, result.status === 'denied' ? 'denied' : result.status === 'error' ? 'failed' : 'succeeded',
      { operation: 'pitch_evidence', status: result.status });
    return result;
  };
}
