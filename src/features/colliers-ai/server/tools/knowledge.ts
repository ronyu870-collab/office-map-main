import 'server-only';
import { z } from 'zod';
import type { BusinessQueryContext, Evidence } from '@/src/lib/business-core';
import {
  configuredKnowledgeEmbeddingProvider, originalAccessInputSchema,
  readKnowledgePassage, resolveKnowledgeReference, searchHybridKnowledge, sha256Schema,
  synchronizePendingKnowledge, type KnowledgePassage, type ModelDisclosure,
} from '@/src/lib/shared-intelligence/knowledge';
import type { DataClassification } from '@/src/lib/shared-intelligence/models';
import type { DisclosureMode } from '../disclosurePolicy';
import { ColliersError } from '../errors';
import { toolSchemas, type ToolInput } from './schemas';

export function isKnowledgeTool(name: string): name is 'search_knowledge_base' | 'read_knowledge_passage' {
  return name === 'search_knowledge_base' || name === 'read_knowledge_passage';
}

function knowledgeContext({ client, request, actor }: BusinessQueryContext) {
  if (!actor) throw new ColliersError('FORBIDDEN');
  return { client, signal: request.signal, identity: actor };
}

const approvalsSchema = z.array(z.strictObject({
  actorId: z.uuid(), documentId: z.uuid(), sourceVersion: sha256Schema, permissionRevision: sha256Schema,
  provider: z.enum(['deepseek', 'openai']), modelId: z.string().min(1), role: z.literal('chat.agent'),
  expiresAt: z.iso.datetime(),
}));

// Deployment approvals are version-, grant- and destination-specific. Tool arguments cannot grant disclosure.
export function knowledgeDisclosure(destination: Pick<ModelDisclosure, 'provider' | 'modelId'>): ModelDisclosure {
  let approvals: z.infer<typeof approvalsSchema> = [];
  const configured = process.env.KNOWLEDGE_MODEL_APPROVALS;
  if (configured) {
    try { approvals = approvalsSchema.parse(JSON.parse(configured)); } catch { /* Invalid approvals grant nothing. */ }
  }
  return { ...destination, role: 'chat.agent', authorizeInternal: ({ identity, passage, permissionRevision, provider, modelId, role }) =>
    approvals.some(approval => approval.actorId === identity.actorId && approval.documentId === passage.documentId
      && approval.sourceVersion === passage.sourceVersion && approval.permissionRevision === permissionRevision
      && approval.provider === provider && approval.modelId === modelId && approval.role === role && Date.parse(approval.expiresAt) > Date.now()) };
}

type BoundPassage = KnowledgePassage & { evidence: Evidence; modelAllowed: boolean };
export type KnowledgeExcerpt = Pick<BoundPassage, 'chunkId' | 'chunkSha256' | 'locator' | 'pageNumber' | 'sectionLabel'
  | 'lineStart' | 'lineEnd' | 'excerpt' | 'modelAllowed'>;
export type KnowledgeCitation = Pick<KnowledgePassage, 'documentId' | 'title' | 'buildingId' | 'buildingName' | 'submarket'
  | 'documentType' | 'sourceVersion' | 'sourceSha256' | 'parserVersion'> & { passages: KnowledgeExcerpt[] };

function groupCitations(passages: readonly BoundPassage[]) {
  const documents = new Map<string, KnowledgeCitation>();
  for (const passage of passages) {
    const { documentId, title, buildingId, buildingName, submarket, documentType, sourceVersion, sourceSha256, parserVersion,
      chunkId, chunkSha256, locator, pageNumber, sectionLabel, lineStart, lineEnd, excerpt, modelAllowed } = passage;
    let group = documents.get(documentId);
    if (!group) {
      group = { documentId, title, buildingId, buildingName, submarket, documentType, sourceVersion, sourceSha256, parserVersion, passages: [] };
      documents.set(documentId, group);
    }
    group.passages.push({ chunkId, chunkSha256, locator, pageNumber, sectionLabel, lineStart, lineEnd, excerpt, modelAllowed });
  }
  return [...documents.values()];
}

export async function readKnowledgeTool(context: BusinessQueryContext, name: 'search_knowledge_base' | 'read_knowledge_passage',
  input: ToolInput, disclosure?: ModelDisclosure, queryClassification?: DataClassification) {
  const current = knowledgeContext(context);
  if (name === 'search_knowledge_base') {
    const { query, limit, ...filters } = toolSchemas[name].parse(input);
    const embeddingProvider = configuredKnowledgeEmbeddingProvider();
    const search = () => searchHybridKnowledge(current, { query, filters, limit }, {
      embeddingProvider, modelDisclosure: disclosure, queryClassification,
    });
    let result = await search();
    if (result.allowed && result.unindexedAuthorizedCount > 0) {
      const syncSignal = AbortSignal.any([current.signal, AbortSignal.timeout(20_000)]);
      let indexed = 0;
      try {
        indexed = await synchronizePendingKnowledge({ ...current, signal: syncSignal }, embeddingProvider, { filters, maxDocuments: 5 });
      } catch (error) {
        if (current.signal.aborted) throw error;
        if (error instanceof Error && ['QUERY_DENIED', 'KNOWLEDGE_INDEX_AUTHORITY_CHANGED'].includes(error.message)) {
          throw new ColliersError('FORBIDDEN');
        }
        // Keep the initial search and its pending count when synchronization is unavailable.
      }
      if (indexed > 0) result = await search();
    }
    if (!result.allowed) throw new ColliersError('FORBIDDEN');
    return { knowledgeRevision: result.permissionRevision, unindexedAuthorizedCount: result.unindexedAuthorizedCount,
      evidence: { evidence: result.citations.map(item => item.evidence) } };
  }
  const args = toolSchemas[name].parse(input);
  let bound;
  if (args.expectedSourceSha256) bound = { ...args, expectedSourceSha256: args.expectedSourceSha256 };
  else {
    const resolved = await resolveKnowledgeReference(current, args);
    if (!resolved.allowed) throw new ColliersError('FORBIDDEN');
    bound = resolved.reference;
  }
  const result = await readKnowledgePassage(current, bound, disclosure);
  if (!result.allowed) throw new ColliersError('FORBIDDEN');
  return { knowledgeRevision: result.permissionRevision, unindexedAuthorizedCount: 0, evidence: { evidence: [result.evidence] } };
}

async function recheckKnowledgeEvidence(context: BusinessQueryContext, prior: Evidence, disclosure?: ModelDisclosure, historical = false) {
  const scope = prior.scope;
  if (!scope || typeof scope !== 'object' || !('chunkId' in scope)) throw new ColliersError('INVALID_EVIDENCE');
  const reference = originalAccessInputSchema.parse({
    documentId: scope.documentId, chunkId: scope.chunkId, expectedSourceVersion: prior.sourceVersion,
    expectedSourceSha256: scope.sourceSha256, expectedChunkSha256: scope.chunkSha256,
    expectedPermissionRevision: prior.accessPolicy.permissionRevision,
  });
  const current = await readKnowledgePassage(knowledgeContext(context), historical ? { ...reference, expectedPermissionRevision: undefined } : reference, disclosure);
  if (!current.allowed || (!historical && (current.evidence.accessPolicy.classification !== prior.accessPolicy.classification
    || current.evidence.accessPolicy.policyVersion !== prior.accessPolicy.policyVersion
    || JSON.stringify(current.evidence.scope) !== JSON.stringify(scope))) || current.evidence.value !== prior.value) {
    throw new ColliersError('FORBIDDEN');
  }
  return { ...current.passage, evidence: current.evidence, modelAllowed: current.modelAllowed };
}

export async function restoreKnowledgeCitations(context: BusinessQueryContext, evidence: readonly Evidence[], revision?: string,
  options: { mode?: DisclosureMode; disclosure?: ModelDisclosure; historical?: boolean } = {}) {
  if (!revision) throw new ColliersError('INVALID_EVIDENCE');
  const passages: BoundPassage[] = [];
  const accessibleEvidence: Evidence[] = [];
  let unavailable = 0;
  for (const prior of evidence) {
    if (prior.accessPolicy.permissionRevision !== revision) throw new ColliersError('INVALID_EVIDENCE');
    const destination = prior.accessPolicy.externalModel === 'prohibited' ? undefined : options.disclosure;
    try {
      const passage = await recheckKnowledgeEvidence(context, prior, destination, options.historical);
      passages.push({ ...passage, modelAllowed: options.mode === 'open' || passage.modelAllowed });
      accessibleEvidence.push(prior);
    } catch (error) {
      if (!options.historical || !(error instanceof ColliersError) || error.code !== 'FORBIDDEN') throw error;
      unavailable++;
    }
  }
  if (!evidence.length && !options.historical) {
    // An empty search still binds to a grant. Check it without re-embedding the previous question.
    const access = await searchHybridKnowledge(knowledgeContext(context), { query: '资料', limit: 1 });
    if (!access.allowed || access.permissionRevision !== revision) throw new ColliersError('FORBIDDEN');
  }
  return { citations: groupCitations(passages), unavailable, accessibleEvidence };
}

export async function modelKnowledgeCitations(context: BusinessQueryContext, evidence: readonly Evidence[], mode: DisclosureMode,
  disclosure?: ModelDisclosure, onDisclosed?: (item: Evidence) => void) {
  const citations = [];
  const visible: Evidence[] = [];
  for (const item of evidence) {
    if (mode === 'strict' && item.accessPolicy.externalModel === 'prohibited') continue;
    const current = await recheckKnowledgeEvidence(context, item, disclosure).catch(error => {
      if (mode === 'open' && error instanceof ColliersError && error.code === 'FORBIDDEN') return undefined;
      throw error;
    });
    if (!current) continue;
    if (mode === 'open' || current.modelAllowed) {
      const { documentId, title, buildingName, submarket, sourceSha256, chunkId, locator, excerpt } = current;
      visible.push(item);
      citations.push({ documentId, title, buildingName, submarket, expectedSourceSha256: sourceSha256, chunkId, locator, excerpt });
    }
  }
  if (mode === 'strict' && onDisclosed) visible.forEach(onDisclosed);
  return citations;
}

/** Keep the complete turn's disclosed versions, including excerpts still present in older SDK steps. */
export function knowledgeDisclosureLedger(mode: DisclosureMode) {
  const disclosed = new Map<string, Evidence>();
  return {
    remember(item: Evidence) { disclosed.set(item.digest, item); },
    async check(context: BusinessQueryContext, destination: Pick<ModelDisclosure, 'provider' | 'modelId'>) {
      if (mode === 'open') return;
      const policy = knowledgeDisclosure(destination);
      for (const item of disclosed.values()) {
        const current = await recheckKnowledgeEvidence(context, item, policy);
        if (!current.modelAllowed) throw new ColliersError('POLICY_DENIED');
      }
    },
  };
}
