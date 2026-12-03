import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { bytesDigest, documentTokens, parseDocument, PARSER_VERSION } from '../../intelligence/knowledge/parser';
import { documentMetadata, readDocumentBytes } from '../../intelligence/knowledge/research';
import { assertKnowledgeTextSafe, validateEmbeddingVector } from './embeddings';
import { hasCurrentKnowledgeIdentity, knowledgeRpc } from './service';
import { classificationSchema, EMBEDDING_BATCH_SIZE, embeddingModelSchema, knowledgeDeniedSchema, sha256Schema,
  type EmbeddingProvider, type KnowledgeContext } from './types';

const denied = { allowed: false } as const;
const sourceBindingSchema = z.strictObject({
  documentId: z.uuid(),
  expectedSourceSha256: sha256Schema,
  expectedSourceVersion: sha256Schema,
});
type DocumentSourceBinding = z.infer<typeof sourceBindingSchema>;
type IndexContext = KnowledgeContext & Readonly<{ client: SupabaseClient }>;
const preflightSchema = z.discriminatedUnion('allowed', [knowledgeDeniedSchema, z.strictObject({
  allowed: z.literal(true), permission_revision: sha256Schema, classification: classificationSchema,
})]);
const writeSchema = z.discriminatedUnion('allowed', [knowledgeDeniedSchema, z.strictObject({
  allowed: z.literal(true), permission_revision: sha256Schema, count: z.number().int().min(1).max(2000),
})]);

export async function prepareKnowledgeChunks(bytes: Uint8Array, mime: string, expectedSourceSha256: string) {
  if (bytesDigest(bytes) !== sha256Schema.parse(expectedSourceSha256)) throw new Error('KNOWLEDGE_SOURCE_CHANGED');
  const chunks = await parseDocument(bytes, mime);
  if (!chunks.length) throw new Error('KNOWLEDGE_NO_EXTRACTABLE_TEXT');
  return chunks.map(chunk => {
    // A legacy character split can end between UTF-16 surrogates. PostgreSQL stores UTF-8.
    const text = chunk.text.toWellFormed();
    assertKnowledgeTextSafe(text);
    return { ...chunk, text, tokens: documentTokens(text), chunkSha256: bytesDigest(Buffer.from(text, 'utf8')) };
  });
}

/** Index an authorized, version-bound original. Compute vectors before the single atomic publish. */
export async function synchronizeKnowledgeDocument(context: IndexContext, input: DocumentSourceBinding, provider: EmbeddingProvider) {
  if (!hasCurrentKnowledgeIdentity(context)) return denied;
  const { documentId, expectedSourceSha256, expectedSourceVersion } = sourceBindingSchema.parse(input);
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
  if (!initial.allowed) return denied;

  let chunks: Awaited<ReturnType<typeof prepareKnowledgeChunks>>;
  try {
    // Reuse the legacy proxy's storage-path, size, source-hash and post-read ACL checks.
    const { documents } = await documentMetadata(client, identity, signal, [documentId]);
    const document = documents[0];
    if (document?.id !== documentId || document.sha256 !== expectedSourceSha256 || document.version !== expectedSourceVersion) return denied;
    const bytes = await readDocumentBytes(client, identity, signal, document);
    chunks = await prepareKnowledgeChunks(bytes, document.mime, expectedSourceSha256);
  } catch (error) {
    if (error instanceof Error && error.message === 'QUERY_DENIED') return denied;
    throw error;
  }

  const rows: (typeof chunks[number] & { embedding: number[] })[] = [];
  for (let offset = 0; offset < chunks.length; offset += EMBEDDING_BATCH_SIZE) {
    const admission = await preflight();
    if (!admission.allowed || admission.permission_revision !== initial.permission_revision
      || admission.classification !== initial.classification) return denied;
    const batch = chunks.slice(offset, offset + EMBEDDING_BATCH_SIZE);
    const vectors = await provider.embed({ texts: batch.map(chunk => chunk.text), classification: admission.classification, signal });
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

export async function synchronizeAuthorizedKnowledge(context: IndexContext, provider: EmbeddingProvider) {
  const scope = z.discriminatedUnion('allowed', [knowledgeDeniedSchema, z.strictObject({
    allowed: z.literal(true), documents: z.array(sourceBindingSchema).max(100),
  })]).parse(await knowledgeRpc(context, 'ai_knowledge_sync_documents', {}));
  if (!scope.allowed) throw new Error('QUERY_DENIED');
  for (const document of scope.documents) {
    const result = await synchronizeKnowledgeDocument(context, document, provider);
    if (!result.allowed) throw new Error('KNOWLEDGE_INDEX_AUTHORITY_CHANGED');
  }
  return scope.documents.length;
}
