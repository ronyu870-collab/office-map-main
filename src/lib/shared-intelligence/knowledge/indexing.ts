import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { bytesDigest, documentTokens, parseDocument, PARSER_VERSION } from '../../intelligence/knowledge/parser';
import { documentMetadata, readIndexSource } from '../../intelligence/knowledge/research';
import { assertKnowledgeTextSafe, createDeterministicLocalEmbeddingProvider, permitsRemoteEmbedding, validateEmbeddingVector } from './embeddings';
import { hasCurrentKnowledgeIdentity, knowledgeRpc } from './service';
import { classificationSchema, EMBEDDING_BATCH_SIZE, embeddingModelSchema, externalModelSchema, knowledgeDeniedSchema, knowledgeFiltersSchema, sha256Schema,
  type EmbeddingProvider, type KnowledgeContext } from './types';

const denied = { allowed: false } as const;
const sourceBindingSchema = z.strictObject({
  documentId: z.uuid(),
  expectedSourceSha256: sha256Schema,
  expectedSourceVersion: sha256Schema,
  externalModel: externalModelSchema.optional(),
});
type DocumentSourceBinding = z.infer<typeof sourceBindingSchema>;
type IndexContext = KnowledgeContext & Readonly<{ client: SupabaseClient }>;
type KnowledgeSearchFilters = z.input<typeof knowledgeFiltersSchema>;
const preflightSchema = z.discriminatedUnion('allowed', [knowledgeDeniedSchema, z.strictObject({
  allowed: z.literal(true), permission_revision: sha256Schema, classification: classificationSchema,
  externalModel: externalModelSchema.optional(), indexed_count: z.number().int().min(1).max(2000).nullish(),
})]);
const writeSchema = z.discriminatedUnion('allowed', [knowledgeDeniedSchema, z.strictObject({
  allowed: z.literal(true), permission_revision: sha256Schema, count: z.number().int().min(1).max(2000),
})]);

const parserSkipReasons = ['KNOWLEDGE_FORMAT_UNSUPPORTED', 'KNOWLEDGE_NO_EXTRACTABLE_TEXT', 'KNOWLEDGE_DOCUMENT_LIMIT',
  'KNOWLEDGE_UNSAFE_DOCUMENT', 'KNOWLEDGE_PDF_UNREADABLE', 'KNOWLEDGE_OFFLINE_INDEX_REQUIRED'] as const;
type SkipReason = typeof parserSkipReasons[number];
const embeddingDisclosureDenied = 'KNOWLEDGE_EMBEDDING_DISCLOSURE_DENIED';
type OnSkip = (entry: { documentId: string; reason: SkipReason | typeof embeddingDisclosureDenied }) => void;
class UnindexableKnowledgeDocument extends Error {
  constructor(readonly reason: SkipReason) { super(reason); }
}

export async function prepareKnowledgeChunks(bytes: Uint8Array, mime: string, expectedSourceSha256: string) {
  if (bytesDigest(bytes) !== sha256Schema.parse(expectedSourceSha256)) throw new Error('KNOWLEDGE_SOURCE_CHANGED');
  const chunks = await parseDocument(bytes, mime).catch((error: unknown) => {
    if (error instanceof Error) {
      const reason = parserSkipReasons.find(code => code === error.message);
      if (reason) throw new UnindexableKnowledgeDocument(reason);
      if (mime === 'application/pdf' && ['InvalidPDFException', 'PasswordException', 'FormatError'].includes(error.name)) {
        throw new UnindexableKnowledgeDocument('KNOWLEDGE_PDF_UNREADABLE');
      }
    }
    throw error;
  });
  if (!chunks.length) throw new UnindexableKnowledgeDocument('KNOWLEDGE_NO_EXTRACTABLE_TEXT');
  return chunks.map(chunk => {
    // A legacy character split can end between UTF-16 surrogates. PostgreSQL stores UTF-8.
    const text = chunk.text.toWellFormed();
    assertKnowledgeTextSafe(text);
    return { ...chunk, text, tokens: documentTokens(text), chunkSha256: bytesDigest(Buffer.from(text, 'utf8')) };
  });
}

/** Index an authorized, version-bound original. Compute vectors before the single atomic publish. */
export async function synchronizeKnowledgeDocument(context: IndexContext, input: DocumentSourceBinding, provider: EmbeddingProvider,
  expectedPermissionRevision?: string) {
  return indexDocument(context, input, provider, expectedPermissionRevision, false);
}

async function indexDocument(context: IndexContext, input: DocumentSourceBinding, provider: EmbeddingProvider,
  expectedPermissionRevision: string | undefined, allowOfflinePdf: boolean) {
  if (!hasCurrentKnowledgeIdentity(context)) return denied;
  const { documentId, expectedSourceSha256, expectedSourceVersion, externalModel } = sourceBindingSchema.parse(input);
  const modelId = embeddingModelSchema.parse(provider.modelId);
  const args = {
    p_document_id: documentId, p_source_sha256: expectedSourceSha256, p_source_version: expectedSourceVersion,
    p_parser_version: PARSER_VERSION, p_embedding_model: modelId,
  };
  const { client, identity, signal } = context;
  const preflight = async () => {
    const parsed = preflightSchema.safeParse(await knowledgeRpc(context, 'ai_knowledge_upsert_chunk_embeddings', { ...args, p_chunks: null,
      p_expected_permission_revision: null, p_expected_classification: null }));
    if (!parsed.success) throw new Error('KNOWLEDGE_INVALID_RESPONSE');
    return parsed.data;
  };
  const initial = await preflight();
  if (!initial.allowed || (expectedPermissionRevision && initial.permission_revision !== expectedPermissionRevision)) return denied;
  // A local vector must be published under its own model. Its lexical terms remain searchable across models.
  let indexer = provider;
  const selectLocal = async () => {
    indexer = createDeterministicLocalEmbeddingProvider();
    args.p_embedding_model = indexer.modelId;
    const local = await preflight();
    return local.allowed && local.permission_revision === initial.permission_revision
      && local.classification === initial.classification ? local : denied;
  };
  const localOnly = externalModel === 'prohibited' || !permitsRemoteEmbedding(initial);
  const admission = localOnly && provider.execution !== 'local' ? await selectLocal() : initial;
  if (!admission.allowed) return denied;
  // The RPC checks the current ACL and the exact source, parser and embedding model before reuse.
  if (admission.indexed_count) return { allowed: true as const, permissionRevision: admission.permission_revision, count: admission.indexed_count };
  const checkAdmission = async () => {
    const current = await preflight();
    return current.allowed && current.permission_revision === initial.permission_revision
      && current.classification === initial.classification
      && (indexer.execution === 'local' || permitsRemoteEmbedding(current));
  };

  let chunks: Awaited<ReturnType<typeof prepareKnowledgeChunks>>;
  try {
    // Reuse the legacy proxy's storage-path, size, source-hash and post-read ACL checks.
    const { documents } = await documentMetadata(client, identity, signal, [documentId]);
    const document = documents[0];
    if (!document?.online || document.id !== documentId || document.sha256 !== expectedSourceSha256 || document.version !== expectedSourceVersion) return denied;
    if (indexer.execution !== 'local' && document.externalModel === 'prohibited') {
      const local = await selectLocal();
      if (!local.allowed) return denied;
      if (local.indexed_count) return { allowed: true as const, permissionRevision: local.permission_revision, count: local.indexed_count };
    }
    // Live indexing may only read the version-bound Markdown rendition for PDFs.
    const mode = document.mime === 'application/pdf' && !allowOfflinePdf ? 'markdown' : 'offline';
    const source = await readIndexSource(client, identity, signal, document, mode);
    chunks = await prepareKnowledgeChunks(source.bytes, source.mime, source.digest);
  } catch (error) {
    if (error instanceof Error && error.message === 'QUERY_DENIED') return denied;
    // The original proxy can reject oversized uploads before the parser sees them.
    const skipped = error instanceof UnindexableKnowledgeDocument ? error
      : error instanceof Error && (error.message === 'KNOWLEDGE_DOCUMENT_LIMIT' || error.message === 'KNOWLEDGE_NO_EXTRACTABLE_TEXT'
        || error.message === 'KNOWLEDGE_OFFLINE_INDEX_REQUIRED')
        ? new UnindexableKnowledgeDocument(error.message) : null;
    if (skipped) {
      if (!await checkAdmission()) return denied;
      throw skipped;
    }
    throw error;
  }

  const rows: (typeof chunks[number] & { embedding: number[] })[] = [];
  for (let offset = 0; offset < chunks.length; offset += EMBEDDING_BATCH_SIZE) {
    if (!await checkAdmission()) return denied;
    const batch = chunks.slice(offset, offset + EMBEDDING_BATCH_SIZE);
    const vectors = await indexer.embed({ texts: batch.map(chunk => chunk.text), classification: initial.classification, signal });
    signal.throwIfAborted();
    if (vectors.length !== batch.length) throw new Error('KNOWLEDGE_INVALID_EMBEDDING');
    batch.forEach((chunk, index) => rows.push({ ...chunk, embedding: validateEmbeddingVector(vectors[index]) }));
  }
  const response = writeSchema.safeParse(await knowledgeRpc(context, 'ai_knowledge_upsert_chunk_embeddings', { ...args, p_chunks: rows,
    p_expected_permission_revision: initial.permission_revision, p_expected_classification: initial.classification }));
  if (!response.success) throw new Error('KNOWLEDGE_INVALID_RESPONSE');
  if (!response.data.allowed) return denied;
  if (response.data.permission_revision !== initial.permission_revision) return denied;
  if (response.data.count !== chunks.length) throw new Error('KNOWLEDGE_INVALID_RESPONSE');
  return { allowed: true as const, permissionRevision: response.data.permission_revision, count: response.data.count };
}

export async function synchronizeAuthorizedKnowledge(context: IndexContext, provider: EmbeddingProvider,
  onSkip?: OnSkip) {
  const scope = await knowledgeRpc(context, 'ai_knowledge_sync_documents', {});
  // Only the offline indexing script uses this full, administrator-scoped entry.
  return synchronizeKnowledgeBatch(context, provider, scope, 100, onSkip, undefined, true);
}

export async function synchronizePendingKnowledge(context: IndexContext, provider: EmbeddingProvider,
  { filters = {}, maxDocuments = 5, onSkip, expectedPermissionRevision }: {
    filters?: KnowledgeSearchFilters; maxDocuments?: number; onSkip?: OnSkip; expectedPermissionRevision?: string;
  } = {}) {
  const limit = z.number().int().min(1).max(20).parse(maxDocuments);
  const scope = await knowledgeRpc(context, 'ai_knowledge_pending_sync_documents', {
    p_parser_version: PARSER_VERSION, p_embedding_model: embeddingModelSchema.parse(provider.modelId),
    p_filters: knowledgeFiltersSchema.parse(filters), p_limit: limit,
  });
  return synchronizeKnowledgeBatch(context, provider, scope, limit, onSkip, expectedPermissionRevision);
}

async function synchronizeKnowledgeBatch(context: IndexContext, provider: EmbeddingProvider,
  response: unknown, limit: number, onSkip?: OnSkip, expectedPermissionRevision?: string, allowOfflinePdf = false) {
  const scope = z.discriminatedUnion('allowed', [knowledgeDeniedSchema, z.strictObject({
    allowed: z.literal(true), documents: z.array(sourceBindingSchema).max(limit),
  })]).parse(response);
  if (!scope.allowed) throw new Error('QUERY_DENIED');
  let indexed = 0;
  for (const document of scope.documents) {
    try {
      const result = await indexDocument(context, document, provider, expectedPermissionRevision, allowOfflinePdf);
      if (!result.allowed) throw new Error('KNOWLEDGE_INDEX_AUTHORITY_CHANGED');
      indexed++;
    } catch (error) {
      const reason = error instanceof UnindexableKnowledgeDocument ? error.reason
        : error instanceof Error && error.message === embeddingDisclosureDenied ? embeddingDisclosureDenied : undefined;
      if (!reason) throw error;
      onSkip?.({ documentId: document.documentId, reason });
    }
  }
  return indexed;
}
