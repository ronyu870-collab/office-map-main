import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { VerifiedQueryIdentity } from '../../business-core/authority';
import { PARSER_VERSION } from '../../intelligence/knowledge/parser';
import { DATA_CLASSIFICATIONS } from '../models/policy';

export const HYBRID_KNOWLEDGE_VERSION = 'knowledge-hybrid/1';
export const EMBEDDING_DIMENSION = 1024;
export const EMBEDDING_BATCH_SIZE = 32;
export const MAX_KNOWLEDGE_RESULTS = 50;

export const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
export const classificationSchema = z.enum(DATA_CLASSIFICATIONS);
export const embeddingModelSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/);
const vectorSchema = z.array(z.number()).length(EMBEDDING_DIMENSION);
export const embeddingVectorSchema = vectorSchema.refine(vector =>
  Math.abs(Math.hypot(...vector) - 1) <= 1e-5);
export const embeddingResponseSchema = z.object({
  data: z.array(z.object({ index: z.number().int().nonnegative(), embedding: vectorSchema })).max(EMBEDDING_BATCH_SIZE),
});
export const externalModelSchema = z.enum(['prohibited', 'requires_disclosure_check']);
export const embeddingInputSchema = z.strictObject({
  texts: z.array(z.string().min(1).max(1200)).min(1).max(EMBEDDING_BATCH_SIZE).readonly(),
  classification: classificationSchema,
  externalModel: externalModelSchema.optional(),
});
export type EmbeddingInput = z.infer<typeof embeddingInputSchema> & Readonly<{ signal?: AbortSignal }>;
export type EmbeddingProvider = Readonly<{
  execution?: 'local' | 'remote';
  modelId: string;
  embed(input: EmbeddingInput): Promise<readonly (readonly number[])[]>;
}>;

const distinct = <T>(values: T[]) => new Set(values).size === values.length;
const ids = z.array(z.uuid()).min(1).max(100).refine(distinct);
export const knowledgeFiltersSchema = z.strictObject({
  documentIds: ids.optional(),
  documentTypes: z.array(z.string().trim().min(1).max(150)).min(1).max(20).refine(distinct).optional().describe('原件 MIME 类型，例如 application/pdf'),
  buildingIds: ids.optional(),
  submarkets: z.array(z.string().trim().min(1).max(100)).min(1).max(100).refine(distinct).optional(),
});
export const hybridSearchInputSchema = z.strictObject({
  query: z.string().trim().min(1).max(512),
  filters: knowledgeFiltersSchema.default({}),
  limit: z.number().int().min(1).max(MAX_KNOWLEDGE_RESULTS).default(12),
});
export type HybridSearchInput = z.input<typeof hybridSearchInputSchema>;

const lineNumber = z.number().int().positive().nullable();
const passageFields = {
  chunkId: z.uuid(),
  documentId: z.uuid(),
  buildingId: z.uuid(),
  buildingName: z.string().min(1),
  submarket: z.string().nullable(),
  title: z.string().min(1).max(160),
  documentType: z.string().min(1),
  sourceVersion: sha256Schema,
  sourceSha256: sha256Schema,
  parserVersion: z.literal(PARSER_VERSION),
  chunkSha256: sha256Schema,
  pageNumber: z.number().int().min(1).max(500).nullable(),
  sectionLabel: z.string().min(1).max(160).nullable(),
  lineStart: lineNumber,
  lineEnd: lineNumber,
  locator: z.string().min(1).max(160),
  excerpt: z.string().min(1).max(1200),
  classification: classificationSchema,
  externalModel: externalModelSchema.optional(),
};
function hasValidLines(passage: { lineStart: number | null; lineEnd: number | null }) {
  return passage.lineStart === null
    ? passage.lineEnd === null
    : passage.lineEnd !== null && passage.lineStart <= passage.lineEnd;
}
export const knowledgePassageSchema = z.strictObject(passageFields).refine(hasValidLines);
export const knowledgeCandidateSchema = z.strictObject({
  ...passageFields,
  vectorScore: z.number().min(-1.000001).max(1.000001).nullable(),
  keywordScore: z.number().min(0).max(1).nullable(),
  rrfScore: z.number().positive().max(2 / 61),
}).refine(hasValidLines).refine(value => value.vectorScore !== null || value.keywordScore !== null);
export type KnowledgePassage = z.infer<typeof knowledgePassageSchema>;
export type KnowledgeCandidate = z.infer<typeof knowledgeCandidateSchema>;

const versionedAccess = {
  allowed: z.literal(true),
  permission_revision: sha256Schema,
  version: z.literal(HYBRID_KNOWLEDGE_VERSION),
};
export const knowledgeDeniedSchema = z.strictObject({ allowed: z.literal(false) });
export const hybridSearchResponseSchema = z.discriminatedUnion('allowed', [
  knowledgeDeniedSchema,
  z.strictObject({ ...versionedAccess, unindexedAuthorizedCount: z.number().int().nonnegative(), candidates: z.array(knowledgeCandidateSchema).max(MAX_KNOWLEDGE_RESULTS) }),
]);

export const passageReadInputSchema = z.strictObject({
  documentId: z.uuid(),
  chunkId: z.uuid(),
  expectedSourceSha256: sha256Schema,
  expectedSourceVersion: sha256Schema.optional(),
  expectedChunkSha256: sha256Schema.optional(),
  expectedPermissionRevision: sha256Schema.optional(),
});
export type PassageReadInput = z.infer<typeof passageReadInputSchema>;
export const originalAccessInputSchema = passageReadInputSchema.required({
  expectedSourceVersion: true,
  expectedChunkSha256: true,
  expectedPermissionRevision: true,
});
export type OriginalAccessInput = z.infer<typeof originalAccessInputSchema>;
export const passageReadResponseSchema = z.discriminatedUnion('allowed', [
  knowledgeDeniedSchema,
  z.strictObject({
    ...versionedAccess,
    passage: knowledgePassageSchema,
    original: z.strictObject({
      storagePath: z.string().min(1).max(200),
      originalName: z.string().min(1).max(255),
      mimeType: z.string().min(1),
      fileSize: z.number().int().min(1).max(536870912),
    }),
  }),
]);

export const rerankerInputSchema = z.strictObject({
  query: hybridSearchInputSchema.shape.query,
  passages: z.array(z.strictObject({
    chunkId: z.uuid(),
    excerpt: passageFields.excerpt,
    classification: classificationSchema,
  })).min(2).max(MAX_KNOWLEDGE_RESULTS).readonly(),
});
export const rerankerOutputSchema = z.array(z.uuid()).min(2).max(MAX_KNOWLEDGE_RESULTS).refine(distinct);
export type RerankerProvider = Readonly<{
  // local runs within the trusted boundary. External hooks receive only public data.
  execution: 'local' | 'external';
  rerank(input: z.infer<typeof rerankerInputSchema> & Readonly<{ signal?: AbortSignal }>): Promise<readonly string[]>;
}>;

/** Created from verified server identity and a server-side service-role client. */
export type KnowledgeContext = Readonly<{
  client: Pick<SupabaseClient, 'rpc'>;
  identity: VerifiedQueryIdentity;
  signal: AbortSignal;
}>;
