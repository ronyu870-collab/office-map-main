import 'server-only';
import { z } from 'zod';
import type { BusinessQueryContext, Evidence } from '@/src/lib/business-core';
import {
  configuredKnowledgeEmbeddingProvider, expandKnowledgeConcepts, hybridSearchInputSchema, originalAccessInputSchema,
  readKnowledgePassage, resolveKnowledgeReference, searchHybridKnowledge, sha256Schema,
  synchronizePendingKnowledge, type HybridSearchInput, type KnowledgePassage, type ModelDisclosure,
} from '@/src/lib/shared-intelligence/knowledge';
import type { DataClassification } from '@/src/lib/shared-intelligence/models';
import type { DisclosureMode } from '../disclosurePolicy';
import { ColliersError } from '../errors';
import { brochureCell, brochureTopics } from './brochureClauses';
import { toolSchemas, type KnowledgeTool, type ToolInput } from './schemas';

export type KnowledgeScheduler = (task: () => Promise<void>) => void;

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

type AllowedKnowledgeSearch = Extract<Awaited<ReturnType<typeof searchHybridKnowledge>>, { allowed: true }>;
type SearchCitation = AllowedKnowledgeSearch['citations'][number];
type Context = ReturnType<typeof knowledgeContext>;
type SearchFilters = NonNullable<HybridSearchInput['filters']>;
const indexingActors = new Set<string>();

function scheduleIndexing(schedule: KnowledgeScheduler | undefined, current: Context, filters: SearchFilters, revision: string) {
  if (!schedule || current.signal.aborted) return;
  const key = current.identity.actorId;
  if (indexingActors.has(key)) return;
  indexingActors.add(key);
  try {
    schedule(async () => {
      try {
        // The response signal has ended. Every RPC revalidates the captured session.
        const signal = AbortSignal.timeout(20_000);
        await synchronizePendingKnowledge({ ...current, signal }, configuredKnowledgeEmbeddingProvider(),
          { filters, maxDocuments: 5, expectedPermissionRevision: revision });
      } catch {
        // Pending documents are eligible on the next authorized request.
      } finally {
        indexingActors.delete(key);
      }
    });
  } catch {
    indexingActors.delete(key);
  }
}

function takeDistinctCitations(citations: readonly SearchCitation[], limit: number) {
  const distinct = new Map<string, SearchCitation>();
  for (const citation of citations) {
    if (!distinct.has(citation.chunkId)) distinct.set(citation.chunkId, citation);
    if (distinct.size === limit) break;
  }
  return [...distinct.values()];
}

function mergeSearchCitations(groups: readonly (readonly SearchCitation[])[], limit: number) {
  // Consider each query's best result before any query's second-best result.
  const ranked = groups.flatMap(group => group.map((citation, rank) => ({ citation, rank })))
    .sort((a, b) => a.rank - b.rank);
  return takeDistinctCitations(ranked.map(({ citation }) => citation), limit);
}

function balanceBuildingCitations(groups: readonly (readonly SearchCitation[])[], limit: number) {
  const byScore = (a: SearchCitation, b: SearchCitation) => b.rrfScore - a.rrfScore;
  const representatives = groups.flatMap(group => group.slice(0, 1)).sort(byScore);
  const remaining = groups.flatMap(group => group.slice(1)).sort(byScore);
  return takeDistinctCitations([...representatives, ...remaining], limit);
}

function knowledgeSearch(current: Context, disclosure?: ModelDisclosure, queryClassification?: DataClassification) {
  const embeddingProvider = configuredKnowledgeEmbeddingProvider();
  const embeddings = new Map<string, ReturnType<typeof embeddingProvider.embed>>();
  const searchProvider = { ...embeddingProvider, embed: (request: Parameters<typeof embeddingProvider.embed>[0]) => {
    // Reuse the same query vector across buildings. Each search still checks its own authority.
    const key = JSON.stringify(request.texts);
    const existing = embeddings.get(key);
    if (existing) return existing;
    const pending = embeddingProvider.embed(request);
    embeddings.set(key, pending);
    return pending;
  } };
  return async (args: HybridSearchInput, revision?: string) => {
    const result = await searchHybridKnowledge(current, args, {
      embeddingProvider: searchProvider, modelDisclosure: disclosure, queryClassification,
    });
    if (!result.allowed || (revision && result.permissionRevision !== revision)) throw new ColliersError('FORBIDDEN');
    return result;
  };
}

async function searchKnowledgeTool(current: Context, input: ToolInput, search: ReturnType<typeof knowledgeSearch>, schedule?: KnowledgeScheduler) {
  const { query, extraQueries = [], limit: requestedLimit, ...filters } = toolSchemas.search_knowledge_base.parse(input);
  const limit = hybridSearchInputSchema.shape.limit.parse(requestedLimit);
  const buildingIds = [...new Set(filters.buildingIds?.map(id => id.toLowerCase()))];
  if (filters.buildingIds) filters.buildingIds = buildingIds;
  const isComparison = buildingIds.length >= 2;
  const primary = await search({ query, filters, limit: isComparison ? 1 : limit });
  const knowledgeRevision = primary.permissionRevision;
  const expanded = expandKnowledgeConcepts(query).join(' ').slice(0, 512).trimEnd();
  const searchScope = async (scope: typeof filters, quota: number, first?: AllowedKnowledgeSearch) => {
    const main = first ?? await search({ query, filters: scope, limit: quota }, knowledgeRevision);
    const seen = new Set([query.normalize('NFKC').toLowerCase()]);
    const more = main.citations.length < 2 && expanded ? [...extraQueries, expanded] : extraQueries;
    const supplemental = more.filter(term => {
      const key = term.normalize('NFKC').toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const results = await Promise.all(supplemental.map(term => search({ query: term, filters: scope, limit: quota }, knowledgeRevision)));
    return mergeSearchCitations([main.citations, ...results.map(result => result.citations)], quota);
  };

  const scopes: Awaited<ReturnType<typeof searchScope>>[] = [];
  if (isComparison) {
    const concurrency = 8;
    for (let start = 0; start < buildingIds.length; start += concurrency) {
      scopes.push(...await Promise.all(buildingIds.slice(start, start + concurrency)
        .map(id => searchScope({ ...filters, buildingIds: [id] }, limit))));
    }
  } else {
    scopes.push(await searchScope(filters, limit, primary));
  }
  const citations = isComparison ? balanceBuildingCitations(scopes, limit) : scopes[0];
  if (primary.unindexedAuthorizedCount) scheduleIndexing(schedule, current, filters, knowledgeRevision);
  return { knowledgeRevision, unindexedAuthorizedCount: primary.unindexedAuthorizedCount,
    evidence: { evidence: citations.map(item => item.evidence) } };
}

async function compareBrochureClauses(current: Context, input: ToolInput, search: ReturnType<typeof knowledgeSearch>,
  schedule?: KnowledgeScheduler) {
  const { buildingIds: ids, topics } = toolSchemas.compare_brochure_clauses.parse(input);
  const buildingIds = ids.map(id => id.toLowerCase());
  const filters = { buildingIds };
  const { permissionRevision: knowledgeRevision, unindexedAuthorizedCount } =
    await search({ query: brochureTopics[topics[0]].query, filters, limit: 1 });
  const cells = buildingIds.flatMap(buildingId => topics.map(topic => ({ buildingId, topic })));
  const evidence = new Map<string, Evidence>();
  const concurrency = 8;
  for (let offset = 0; offset < cells.length; offset += concurrency) {
    const results = await Promise.all(cells.slice(offset, offset + concurrency).map(async ({ buildingId, topic }) => {
      const result = await search({ query: brochureTopics[topic].query, filters: { buildingIds: [buildingId] }, limit: 24 }, knowledgeRevision);
      if (result.citations.some(citation => citation.buildingId !== buildingId)) throw new ColliersError('INVALID_EVIDENCE');
      const cell = brochureCell(topic, groupCitations(result.citations));
      const chunks = new Set(cell.sources.map(source => source.chunkId));
      return result.citations.filter(citation => chunks.has(citation.chunkId));
    }));
    for (const citation of results.flat()) evidence.set(citation.chunkId, citation.evidence);
  }
  if (unindexedAuthorizedCount) scheduleIndexing(schedule, current, filters, knowledgeRevision);
  return { knowledgeRevision, unindexedAuthorizedCount, evidence: { evidence: [...evidence.values()] } };
}

export async function readKnowledgeTool(context: BusinessQueryContext, name: KnowledgeTool,
  input: ToolInput, disclosure?: ModelDisclosure, queryClassification?: DataClassification, schedule?: KnowledgeScheduler) {
  const current = knowledgeContext(context);
  if (name === 'search_knowledge_base') return searchKnowledgeTool(current, input, knowledgeSearch(current, disclosure, queryClassification), schedule);
  if (name === 'compare_brochure_clauses') return compareBrochureClauses(current, input, knowledgeSearch(current, disclosure, queryClassification), schedule);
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
  const liveEvidence: Evidence[] = [];
  const wrapper = evidence.find(item => item.sourceType === 'compare_brochure_clauses');
  const chunkEvidence = evidence.filter(item => item.sourceType !== 'compare_brochure_clauses');
  let unavailable = 0;
  const recheck = async (prior: Evidence) => {
    if (prior.accessPolicy.permissionRevision !== revision) throw new ColliersError('INVALID_EVIDENCE');
    const destination = prior.accessPolicy.externalModel === 'prohibited' ? undefined : options.disclosure;
    try {
      return await recheckKnowledgeEvidence(context, prior, destination, options.historical);
    } catch (error) {
      if (!options.historical || !(error instanceof ColliersError) || error.code !== 'FORBIDDEN') throw error;
      return undefined;
    }
  };
  const concurrency = 8;
  for (let offset = 0; offset < chunkEvidence.length; offset += concurrency) {
    const batch = chunkEvidence.slice(offset, offset + concurrency);
    const current = await Promise.all(batch.map(recheck));
    current.forEach((passage, index) => {
      if (!passage) unavailable++;
      else {
        passages.push({ ...passage, modelAllowed: options.mode === 'open' || passage.modelAllowed });
        accessibleEvidence.push(batch[index]);
        liveEvidence.push(passage.evidence);
      }
    });
  }
  if (!chunkEvidence.length && !options.historical) {
    // An empty search still binds to a grant. Check it without re-embedding the previous question.
    const access = await searchHybridKnowledge(knowledgeContext(context), { query: '资料', limit: 1 });
    if (!access.allowed || access.permissionRevision !== revision) throw new ColliersError('FORBIDDEN');
  }
  const combinedAccessible = wrapper && unavailable === 0 ? [wrapper, ...accessibleEvidence] : accessibleEvidence;
  return { citations: groupCitations(passages), unavailable, accessibleEvidence: combinedAccessible, liveEvidence };
}

export async function modelKnowledgeCitations(context: BusinessQueryContext, evidence: readonly Evidence[], mode: DisclosureMode,
  disclosure?: ModelDisclosure, onDisclosed?: (item: Evidence) => void) {
  const citations = [];
  const visible: Evidence[] = [];
  for (const item of evidence) {
    if (item.sourceType === 'compare_brochure_clauses') continue;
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
      const items = [...disclosed.values()];
      for (let offset = 0; offset < items.length; offset += 8) {
        const current = await Promise.all(items.slice(offset, offset + 8).map(item => recheckKnowledgeEvidence(context, item, policy)));
        if (current.some(item => !item.modelAllowed)) throw new ColliersError('POLICY_DENIED');
      }
    },
  };
}
