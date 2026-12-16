import 'server-only';
import { fuseKnowledge } from './hybrid';
import { emergencyPaused } from '@/src/lib/permissions/server';
import { z } from 'zod';
import { createEvidence } from '../../business-core/evidence';
import { bytesDigest } from '../../intelligence/knowledge/parser';
import { SALES_MATERIAL_BUCKET } from '../../sales-materials/model';
import { mayDiscloseToModel, type DataClassification, type ModelProvider } from '../models/policy';
import type { ModelRole } from '../models/roles';
import { assertKnowledgeTextSafe, createDeterministicLocalEmbeddingProvider, permitsRemoteEmbedding, validateEmbeddingVector } from './embeddings';
import {
  HYBRID_KNOWLEDGE_VERSION, MAX_KNOWLEDGE_RESULTS, classificationSchema, embeddingModelSchema, hybridSearchInputSchema,
  hybridSearchResponseSchema, knowledgeDeniedSchema, originalAccessInputSchema, passageReadInputSchema, passageReadResponseSchema,
  rerankerInputSchema, rerankerOutputSchema,
  type EmbeddingProvider, type HybridSearchInput, type KnowledgeCandidate, type KnowledgeContext,
  type KnowledgePassage, type OriginalAccessInput, type PassageReadInput, type RerankerProvider,
} from './types';

const denied = Object.freeze({ allowed: false } as const);
// Match the cosine similarity cutoff in private.ai_hybrid_nearest.
const MIN_KNOWLEDGE_VECTOR_SCORE = 0.10;
export type ModelDisclosure = Readonly<{
  provider: ModelProvider;
  modelId: string;
  role?: ModelRole;
  env?: NodeJS.ProcessEnv;
  /** Trusted server-side decision for this exact passage, actor and destination. */
  authorizeInternal?: (input: Readonly<{
    passage: Readonly<KnowledgePassage>;
    identity: KnowledgeContext['identity'];
    permissionRevision: string;
    provider: ModelProvider;
    modelId: string;
    role: ModelRole;
  }>) => boolean;
}>;
type SearchOptions = Readonly<{
  embeddingProvider?: EmbeddingProvider;
  queryClassification?: DataClassification;
  reranker?: RerankerProvider;
  modelDisclosure?: ModelDisclosure;
}>;

export function hasCurrentKnowledgeIdentity({ identity, signal }: KnowledgeContext) {
  signal.throwIfAborted();
  return !emergencyPaused() && Number.isSafeInteger(identity.expiresAt) && identity.expiresAt > Date.now()
    && identity.actorId === identity.effectiveUserId;
}

export async function knowledgeRpc(context: KnowledgeContext, name: string, args: Record<string, unknown>): Promise<unknown> {
  if (!hasCurrentKnowledgeIdentity(context)) return denied;
  const { client, identity, signal } = context;
  const { data, error } = await client.rpc(name, {
    ...args, p_actor: identity.actorId, p_effective: identity.effectiveUserId, p_session: identity.sessionId,
  }).abortSignal(signal);
  if (!hasCurrentKnowledgeIdentity(context)) return denied;
  if (error) throw new Error(error.message === 'KNOWLEDGE_INDEX_AUTHORITY_CHANGED'
    ? 'KNOWLEDGE_INDEX_AUTHORITY_CHANGED' : 'KNOWLEDGE_UNAVAILABLE');
  return data;
}

function hasValidChunkDigest(passage: KnowledgePassage) {
  return bytesDigest(Buffer.from(passage.excerpt, 'utf8')) === passage.chunkSha256;
}

function bindEvidence(context: KnowledgeContext, passage: KnowledgePassage, revision: string, modelAllowed: boolean) {
  const { actorId, effectiveUserId, sessionId } = context.identity;
  return createEvidence({
    entityIds: [passage.buildingId, passage.documentId, passage.chunkId],
    sourceType: 'building_sales_materials',
    sourceVersion: passage.sourceVersion,
    observedAt: null,
    period: null,
    metric: 'original_text',
    value: passage.excerpt,
    unit: 'text',
    scope: {
      chunkId: passage.chunkId, documentId: passage.documentId, buildingId: passage.buildingId,
      buildingName: passage.buildingName, submarket: passage.submarket, title: passage.title,
      documentType: passage.documentType, sourceSha256: passage.sourceSha256, parserVersion: passage.parserVersion,
      chunkSha256: passage.chunkSha256, locator: passage.locator,
      pageNumber: passage.pageNumber, sectionLabel: passage.sectionLabel, lineStart: passage.lineStart, lineEnd: passage.lineEnd,
    },
    quality: { verification: 'unreviewed' },
    accessPolicy: {
      actorId, effectiveUserId, sessionId, permissionRevision: revision, policyVersion: HYBRID_KNOWLEDGE_VERSION,
      classification: passage.classification, exportAllowedAtRead: false,
      externalModel: modelAllowed ? 'requires_disclosure_check' : 'prohibited',
    },
  });
}

function canDisclosePassage(context: KnowledgeContext, passage: Readonly<KnowledgePassage>, permissionRevision: string, disclosure?: ModelDisclosure) {
  if (!disclosure || !permitsRemoteEmbedding(passage)) return false;
  const { provider, modelId, role = 'knowledge.answer' } = disclosure;
  if (!modelId.trim() || (provider !== 'deepseek' && provider !== 'openai')) return false;
  const identity = context.identity;
  if (!mayDiscloseToModel({ actor: { id: identity.actorId }, dataClassification: passage.classification,
    provider, modelId, role, now: Date.now() }, disclosure.env ?? process.env)) return false;
  if (passage.classification === 'public') return true;
  return disclosure.authorizeInternal?.({ passage, identity, permissionRevision, provider, modelId, role }) === true;
}

async function rerankCandidates(candidates: KnowledgeCandidate[], query: string, classification: DataClassification,
  reranker: RerankerProvider | undefined, signal: AbortSignal) {
  if (!reranker || (reranker.execution !== 'local' && classification !== 'public')) return candidates;
  const eligible = candidates.filter(candidate => reranker.execution === 'local' || (candidate.classification === 'public' && candidate.externalModel !== 'prohibited'));
  if (eligible.length < 2) return candidates;
  const passages = eligible.map(({ chunkId, excerpt, classification }) => ({ chunkId, excerpt, classification }));
  const request = rerankerInputSchema.parse({ query, passages });
  const ranked = rerankerOutputSchema.safeParse(await reranker.rerank({ ...request, signal }));
  signal.throwIfAborted();
  const byId = new Map(eligible.map(candidate => [candidate.chunkId, candidate]));
  if (!ranked.success || ranked.data.length !== eligible.length || ranked.data.some(id => !byId.has(id))) {
    throw new Error('KNOWLEDGE_INVALID_RERANKING');
  }
  const ordered = ranked.data.map(id => byId.get(id)!);
  return candidates.map(candidate => byId.has(candidate.chunkId) ? ordered.shift()! : candidate);
}

/** Returned citations are for authorized UI delivery. Model callers must select modelAllowed passages. */
export async function searchHybridKnowledge(context: KnowledgeContext, input: HybridSearchInput, options: SearchOptions = {}) {
  if (!hasCurrentKnowledgeIdentity(context)) return denied;
  const { query, filters, limit } = hybridSearchInputSchema.parse(input);
  const classification = classificationSchema.parse(options.queryClassification ?? 'internal');
  assertKnowledgeTextSafe(query);
  const embeddingProvider = options.embeddingProvider && options.embeddingProvider.execution !== 'local' && !permitsRemoteEmbedding({ classification })
    ? createDeterministicLocalEmbeddingProvider() : options.embeddingProvider;
  const modelId = embeddingProvider ? embeddingModelSchema.parse(embeddingProvider.modelId) : null;
  let queryVector: number[] | null = null;
  if (embeddingProvider) {
    if (embeddingProvider.execution !== 'local') {
      const admission = await knowledgeRpc(context, 'ai_knowledge_access_check', {});
      if (!z.strictObject({ allowed: z.literal(true) }).safeParse(admission).success) return denied;
    }
    const vectors = await embeddingProvider.embed({ texts: [query], classification, signal: context.signal });
    if (vectors.length !== 1) throw new Error('KNOWLEDGE_INVALID_EMBEDDING');
    queryVector = validateEmbeddingVector(vectors[0]);
  }
  // Rank a wider authorized shortlist so a top-one query can still benefit from table fields.
  const candidateLimit = embeddingProvider ? Math.min(MAX_KNOWLEDGE_RESULTS, limit * 3) : limit;
  const response = hybridSearchResponseSchema.safeParse(await knowledgeRpc(context, 'ai_knowledge_hybrid_search', {
    p_query: query, p_embedding: queryVector === null ? null : JSON.stringify(queryVector), p_embedding_model: modelId,
    p_filters: filters, p_limit: candidateLimit,
  }));
  if (!response.success) throw new Error('KNOWLEDGE_INVALID_RESPONSE');
  if (!response.data.allowed) return denied;
  const { candidates, permission_revision: revision, version } = response.data;
  if (candidates.length > candidateLimit || new Set(candidates.map(candidate => candidate.chunkId)).size !== candidates.length
    || candidates.some(candidate => !hasValidChunkDigest(candidate))) throw new Error('KNOWLEDGE_INVALID_RESPONSE');
  const relevant = candidates.filter(candidate =>
    (candidate.keywordScore ?? 0) >= 0.25 || (candidate.vectorScore ?? 0) > MIN_KNOWLEDGE_VECTOR_SCORE);
  const fused = embeddingProvider ? fuseKnowledge(query, relevant).map(row => row.hit) : relevant;
  const ranked = await rerankCandidates(fused.slice(0, limit), query, classification, options.reranker, context.signal);
  if (!hasCurrentKnowledgeIdentity(context)) return denied;
  const citations = ranked.map(candidate => {
    const passage = Object.freeze(candidate);
    const modelAllowed = canDisclosePassage(context, passage, revision, options.modelDisclosure);
    return Object.freeze({ ...passage, modelAllowed, evidence: bindEvidence(context, passage, revision, modelAllowed) });
  });
  const documentCount = new Set(citations.map(citation => citation.documentId)).size;
  return Object.freeze({ allowed: true as const, permissionRevision: revision, version, documentCount, unindexedAuthorizedCount: response.data.unindexedAuthorizedCount, citations: Object.freeze(citations) });
}

async function readBoundPassage(context: KnowledgeContext, input: PassageReadInput) {
  const reference = passageReadInputSchema.parse(input);
  const response = passageReadResponseSchema.safeParse(await knowledgeRpc(context, 'ai_knowledge_read_passage', {
    p_document_id: reference.documentId, p_chunk_id: reference.chunkId, p_expected_source_sha256: reference.expectedSourceSha256,
  }));
  if (!response.success) throw new Error('KNOWLEDGE_INVALID_RESPONSE');
  if (!response.data.allowed) return denied;
  const { passage, original, permission_revision: revision } = response.data;
  if (passage.documentId !== reference.documentId || passage.chunkId !== reference.chunkId
    || passage.sourceSha256 !== reference.expectedSourceSha256
    || (reference.expectedSourceVersion !== undefined && passage.sourceVersion !== reference.expectedSourceVersion)
    || (reference.expectedChunkSha256 !== undefined && passage.chunkSha256 !== reference.expectedChunkSha256)
    || (reference.expectedPermissionRevision !== undefined && revision !== reference.expectedPermissionRevision)) return denied;
  const prefix = passage.buildingId + '/' + passage.documentId + '/original.';
  if (!hasValidChunkDigest(passage) || original.mimeType !== passage.documentType
    || !original.storagePath.startsWith(prefix) || !/^[a-z0-9]+$/.test(original.storagePath.slice(prefix.length))) {
    throw new Error('KNOWLEDGE_INVALID_RESPONSE');
  }
  return response.data;
}

const resolvedReference = z.discriminatedUnion('allowed', [knowledgeDeniedSchema, z.strictObject({
  allowed: z.literal(true), reference: originalAccessInputSchema,
})]);

export async function resolveKnowledgeReference(context: KnowledgeContext, input: {
  documentId: string; chunkId?: string; expectedSourceSha256?: string;
}) {
  const result = resolvedReference.safeParse(await knowledgeRpc(context, 'ai_knowledge_reference', {
    p_document_id: input.documentId, p_chunk_id: input.chunkId ?? null, p_expected_source_sha256: input.expectedSourceSha256 ?? null,
  }));
  if (!result.success) throw new Error('KNOWLEDGE_INVALID_RESPONSE');
  if (!result.data.allowed) return denied;
  const { reference } = result.data;
  if (reference.documentId !== input.documentId || (input.chunkId && reference.chunkId !== input.chunkId)
    || (input.expectedSourceSha256 && reference.expectedSourceSha256 !== input.expectedSourceSha256)) return denied;
  return result.data;
}

export async function readKnowledgePassage(context: KnowledgeContext, input: PassageReadInput, disclosure?: ModelDisclosure) {
  const access = await readBoundPassage(context, input);
  if (!access.allowed) return denied;
  const modelAllowed = canDisclosePassage(context, access.passage, access.permission_revision, disclosure);
  return Object.freeze({
    modelAllowed, allowed: true as const, version: access.version, permissionRevision: access.permission_revision,
    passage: Object.freeze(access.passage),
    evidence: bindEvidence(context, access.passage, access.permission_revision, modelAllowed),
  });
}

/** Server-only storage metadata. The proxy checks bytes/hash and rechecks access before delivery. */
export async function verifyKnowledgeDocumentAccess(context: KnowledgeContext, input: OriginalAccessInput) {
  const access = await readBoundPassage(context, originalAccessInputSchema.parse(input));
  if (!access.allowed) return denied;
  return Object.freeze({
    allowed: true as const, permissionRevision: access.permission_revision,
    sourceVersion: access.passage.sourceVersion, sourceSha256: access.passage.sourceSha256,
    original: Object.freeze({ bucket: SALES_MATERIAL_BUCKET, ...access.original }),
  });
}
