import type { PitchDataPort } from './server-data';
import { PITCH_EVIDENCE_MAX_REFERENCES, type PitchEvidenceRequest, type PitchEvidenceResult, type PitchRetrievedFact } from './evidence-contract';

export type PitchEvidenceTool = PitchEvidenceRequest['tool'];
export type PitchEvidenceDirector = (input: {
  brief: string;
  tools: readonly PitchEvidenceTool[];
  execute: (tool: PitchEvidenceTool) => Promise<PitchEvidenceResult>;
  signal?: AbortSignal;
}) => Promise<void>;

export async function directPitchEvidence(ports: PitchDataPort, requests: PitchEvidenceRequest[], required: ReadonlySet<PitchEvidenceTool>,
  brief: string, direct?: PitchEvidenceDirector, signal?: AbortSignal, prefetched?: Partial<Record<PitchEvidenceTool, Promise<PitchEvidenceResult>>>) {
  const read = ports.readEvidence;
  const factsByVersion = new Map<string, PitchRetrievedFact[]>();
  if (!read || !requests.length) return { facts: [], references: [], factsByVersion };
  const available = new Map(requests.map(request => [request.tool, request]));
  const reads = new Map<PitchEvidenceTool, Promise<PitchEvidenceResult>>();
  const execute = (name: PitchEvidenceTool) => {
    signal?.throwIfAborted();
    const result = reads.get(name);
    if (result) return result;
    const request = available.get(name);
    if (!request) return Promise.resolve({ status: 'denied' as const, facts: [] });
    const pending = prefetched?.[name] ?? read(request);
    reads.set(name, pending);
    return pending;
  };
  if (direct) await direct({ brief, tools: [...available.keys()], execute, signal });
  await Promise.all([...required].filter(name => available.has(name)).map(execute));
  const results = await Promise.all(reads.values());
  for (const { reference, facts } of results) if (reference) factsByVersion.set(reference.version, facts);
  return { factsByVersion, facts: results.flatMap(result => result.facts), references: results.flatMap(result => result.reference ?? []).slice(0, PITCH_EVIDENCE_MAX_REFERENCES) };
}
