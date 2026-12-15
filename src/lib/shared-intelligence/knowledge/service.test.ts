// @vitest-environment node
import { createHash, randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { verifyEvidence } from '../../business-core/evidence';
import { createDeterministicLocalEmbeddingProvider } from './embeddings';
import { readKnowledgePassage, searchHybridKnowledge, verifyKnowledgeDocumentAccess } from './service';
import { HYBRID_KNOWLEDGE_VERSION, type KnowledgeCandidate, type KnowledgeContext, type KnowledgePassage } from './types';

vi.mock('server-only', () => ({}));

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const revision = hash('revision');
const allowed = { allowed: true, version: HYBRID_KNOWLEDGE_VERSION, permission_revision: revision };
const query = '座位参数 空调';

function passageFixture(patch: Partial<KnowledgePassage> = {}): KnowledgePassage {
  const excerpt = '中央空调：工作日 8:00-19:00';
  return {
    chunkId: randomUUID(), documentId: randomUUID(), buildingId: randomUUID(), buildingName: '示例大厦',
    submarket: '珠江新城', title: '楼书技术参数', documentType: 'application/pdf', sourceVersion: hash('source version'),
    sourceSha256: hash('source bytes'), parserVersion: 'local-text/1', chunkSha256: hash(excerpt),
    pageNumber: 7, sectionLabel: null, lineStart: null, lineEnd: null, locator: '第 7 页 · 字符 1001',
    excerpt, classification: 'internal', ...patch,
  };
}

function candidate(patch: Partial<KnowledgeCandidate> = {}): KnowledgeCandidate {
  return { ...passageFixture(), vectorScore: 0.85, keywordScore: 0.45, rrfScore: 0.03, ...patch };
}

function clientFor(...results: unknown[]) {
  const send = vi.fn().mockImplementation(async () => ({ data: results.shift(), error: null }));
  const rpc = vi.fn(() => ({ abortSignal: send }));
  const actorId = randomUUID();
  const context: KnowledgeContext = { client: { rpc } as unknown as KnowledgeContext['client'],
    identity: { actorId, effectiveUserId: actorId, sessionId: randomUUID(), expiresAt: Date.now() + 60_000 },
    signal: new AbortController().signal };
  return { context, rpc, send };
}

function readFixture(patch: Partial<KnowledgePassage> = {}) {
  const passage = passageFixture(patch);
  const original = { storagePath: passage.buildingId + '/' + passage.documentId + '/original.pdf', originalName: '楼书.pdf',
    mimeType: 'application/pdf', fileSize: 1024 };
  const reference = { documentId: passage.documentId, chunkId: passage.chunkId, expectedSourceSha256: passage.sourceSha256,
    expectedSourceVersion: passage.sourceVersion, expectedChunkSha256: passage.chunkSha256, expectedPermissionRevision: revision };
  return { passage, original, reference, result: { ...allowed, passage, original } };
}

describe('hybrid knowledge service', () => {
  it('passes the model and filters, counts unique originals and binds immutable Evidence to the RPC lineage', async () => {
    const first = candidate();
    const second = candidate({ documentId: first.documentId, buildingId: first.buildingId });
    const { context, rpc } = clientFor({ ...allowed, unindexedAuthorizedCount: 0, candidates: [first, second] });
    const filters = { buildingIds: [first.buildingId], submarkets: ['珠江新城'] };
    const output = await searchHybridKnowledge(context, { query, filters, limit: 2 }, {
      embeddingProvider: createDeterministicLocalEmbeddingProvider(),
    });
    expect(output).toMatchObject({ allowed: true, documentCount: 1, permissionRevision: revision, version: HYBRID_KNOWLEDGE_VERSION });
    expect(rpc).toHaveBeenCalledWith('ai_knowledge_hybrid_search', {
      p_actor: context.identity.actorId, p_effective: context.identity.actorId, p_session: context.identity.sessionId,
      p_query: query, p_embedding: expect.any(String), p_embedding_model: 'local-deterministic-1024-v4', p_filters: filters, p_limit: 6,
    });
    if (!output.allowed) throw new Error('expected authorized result');
    const citation = output.citations[0];
    expect(citation).toMatchObject({ ...first, modelAllowed: false });
    expect(citation.evidence).toMatchObject({
      sourceVersion: first.sourceVersion, value: first.excerpt,
      scope: { sourceSha256: first.sourceSha256, chunkSha256: first.chunkSha256, locator: first.locator, pageNumber: 7 },
      accessPolicy: { permissionRevision: revision, externalModel: 'prohibited' },
    });
    expect(Object.isFrozen(citation.evidence.scope)).toBe(true);
    expect(verifyEvidence(citation.evidence)).toBe(true);
    expect(verifyEvidence({ ...citation.evidence, value: 'altered' }, citation.evidence.digest)).toBe(false);
  });

  it.each(['confidential', 'restricted'] as const)('keeps %s query vectors local and still retrieves authorized results', async classification => {
    const { context, rpc } = clientFor({ ...allowed, unindexedAuthorizedCount: 0, candidates: [candidate({ classification })] });
    const embed = vi.fn();
    const result = await searchHybridKnowledge(context, { query }, { embeddingProvider: { modelId: 'remote', embed }, queryClassification: classification });
    expect(embed).not.toHaveBeenCalled();
    expect(result).toMatchObject({ allowed: true, documentCount: 1 });
    expect(rpc).toHaveBeenCalledWith('ai_knowledge_hybrid_search', expect.objectContaining({
      p_embedding_model: createDeterministicLocalEmbeddingProvider().modelId,
    }));
  });

  it('denies remote query embedding before transmitting the query and rechecks the search after embedding', async () => {
    const embed = vi.fn(async () => [Array.from({ length: 1024 }, (_, i) => Number(i === 0))]);
    const provider = { modelId: 'remote', embed };
    const { context, rpc } = clientFor({ allowed: false }, { allowed: true }, { allowed: false });
    await expect(searchHybridKnowledge(context, { query }, { embeddingProvider: provider })).resolves.toEqual({ allowed: false });
    expect(embed).not.toHaveBeenCalled();
    await expect(searchHybridKnowledge(context, { query }, { embeddingProvider: provider })).resolves.toEqual({ allowed: false });
    expect(embed).toHaveBeenCalledOnce();
    expect(rpc.mock.calls.map(call => call.at(0))).toEqual(['ai_knowledge_access_check', 'ai_knowledge_access_check', 'ai_knowledge_hybrid_search']);
  });

  it.each([0, 2])('returns the unindexed document count %i for an empty search', async count => {
    const { context } = clientFor({ ...allowed, unindexedAuthorizedCount: count, candidates: [] });
    await expect(searchHybridKnowledge(context, { query })).resolves.toMatchObject({ allowed: true, unindexedAuthorizedCount: count, citations: [] });
  });

  it('drops nonpositive and low-similarity results before creating citations or calling the reranker', async () => {
    const noise = [-0.22, 0, 0.04, 0.10].map(vectorScore => candidate({ vectorScore, keywordScore: null }));
    const { context } = clientFor({ ...allowed, unindexedAuthorizedCount: 0, candidates: noise });
    const rerank = vi.fn();
    await expect(searchHybridKnowledge(context, { query: '火星孢子如何繁殖？' }, { reranker: { execution: 'local', rerank } }))
      .resolves.toMatchObject({ allowed: true, unindexedAuthorizedCount: 0, documentCount: 0, citations: [] });
    expect(rerank).not.toHaveBeenCalled();
  });

  it('reorders the authorized shortlist before returning one table result', async () => {
    const text = '| 客梯 | 18 部 |';
    const field = candidate({ excerpt: text, chunkSha256: hash(text), keywordScore: null, vectorScore: 0.4 });
    const { context } = clientFor({ ...allowed, unindexedAuthorizedCount: 0, candidates: [
      candidate({ keywordScore: null, vectorScore: 0.42 }), field,
    ] });
    const result = await searchHybridKnowledge(context, { query: '载客电梯数量', limit: 1 },
      { embeddingProvider: createDeterministicLocalEmbeddingProvider() });
    expect(result).toMatchObject({ allowed: true, citations: [{ chunkId: field.chunkId }] });
  });

  it('keeps lexical matches and relevant vector-only matches', async () => {
    const lexical = candidate({ vectorScore: 0.04, keywordScore: 0.25 });
    const semantic = candidate({ vectorScore: 0.35, keywordScore: null });
    const { context } = clientFor({ ...allowed, unindexedAuthorizedCount: 0, candidates: [lexical, semantic] });
    await expect(searchHybridKnowledge(context, { query })).resolves.toMatchObject({
      allowed: true, documentCount: 2, citations: [{ chunkId: lexical.chunkId }, { chunkId: semantic.chunkId }],
    });
  });

  it('fails closed for denied, simulated, malformed and hash-mismatched responses', async () => {
    const f = clientFor({ allowed: false }, { ...allowed, unindexedAuthorizedCount: 0, candidates: [{ ...candidate(), title: 123 }] },
      { ...allowed, unindexedAuthorizedCount: 0, candidates: [candidate({ chunkSha256: hash('other excerpt') })] });
    await expect(searchHybridKnowledge(f.context, { query })).resolves.toEqual({ allowed: false });
    await expect(searchHybridKnowledge(f.context, { query })).rejects.toThrow('KNOWLEDGE_INVALID_RESPONSE');
    await expect(searchHybridKnowledge(f.context, { query })).rejects.toThrow('KNOWLEDGE_INVALID_RESPONSE');
    const simulated = { ...f.context, identity: { ...f.context.identity, effectiveUserId: randomUUID() } };
    await expect(searchHybridKnowledge(simulated, { query })).resolves.toEqual({ allowed: false });
    expect(f.rpc).toHaveBeenCalledTimes(3);
  });

  it('requires exact internal disclosure approval and follows the model provider policy', async () => {
    const entries = [candidate({ classification: 'public' }), candidate(), candidate(),
      candidate({ classification: 'confidential' }), candidate({ classification: 'restricted' })];
    const response = { ...allowed, unindexedAuthorizedCount: 0, candidates: entries };
    const { context } = clientFor(response, response);
    const authorizeInternal = vi.fn(({ passage }) => passage.chunkId === entries[1].chunkId);
    const deepseek = await searchHybridKnowledge(context, { query }, { modelDisclosure: { provider: 'deepseek', modelId: 'chat',
      authorizeInternal } });
    const openai = await searchHybridKnowledge(context, { query }, { modelDisclosure: { provider: 'openai', modelId: 'chat',
      authorizeInternal, env: { NODE_ENV: 'test' } } });
    expect(deepseek.allowed && deepseek.citations.map(c => c.modelAllowed)).toEqual([true, true, false, false, false]);
    expect(openai.allowed && openai.citations.map(c => c.modelAllowed)).toEqual([false, false, false, false, false]);
    expect(authorizeInternal).toHaveBeenCalledTimes(2);
    expect(authorizeInternal).toHaveBeenCalledWith(expect.objectContaining({ permissionRevision: revision, provider: 'deepseek',
      identity: context.identity, passage: entries[1] }));
  });

  it('does not disclose a database-prohibited public passage during external reranking or answering', async () => {
    const blocked = candidate({ classification: 'public', externalModel: 'prohibited' });
    const { context } = clientFor({ ...allowed, unindexedAuthorizedCount: 0, candidates: [blocked, candidate({ classification: 'public' })] });
    const rerank = vi.fn();
    const result = await searchHybridKnowledge(context, { query }, { queryClassification: 'public',
      reranker: { execution: 'external', rerank }, modelDisclosure: { provider: 'deepseek', modelId: 'chat' } });
    expect(rerank).not.toHaveBeenCalled();
    expect(result.allowed && result.citations.map(item => item.modelAllowed)).toEqual([false, true]);
  });

  it('allows a reranker to reorder eligible citations without modifying scores or disclosing private excerpts', async () => {
    const first = candidate({ classification: 'public' }), privatePassage = candidate(), last = candidate({ classification: 'public' });
    const { context } = clientFor({ ...allowed, unindexedAuthorizedCount: 0, candidates: [first, privatePassage, last] },
      { ...allowed, unindexedAuthorizedCount: 0, candidates: [first, privatePassage, last] });
    const rerank = vi.fn(async () => [last.chunkId, first.chunkId]);
    const reranker = { execution: 'external', rerank } as const;
    const defaultResult = await searchHybridKnowledge(context, { query }, { reranker });
    expect(defaultResult.allowed && defaultResult.citations.map(c => c.chunkId)).toEqual([first.chunkId, privatePassage.chunkId, last.chunkId]);
    expect(rerank).not.toHaveBeenCalled();
    const result = await searchHybridKnowledge(context, { query }, { queryClassification: 'public', reranker });
    expect(result.allowed && result.citations.map(c => c.chunkId)).toEqual([last.chunkId, privatePassage.chunkId, first.chunkId]);
    expect(rerank).toHaveBeenCalledWith({ query, passages: [first, last].map(({ chunkId, excerpt, classification }) =>
      ({ chunkId, excerpt, classification })), signal: context.signal });
  });

  it('reads exact page and line references, keeps storage metadata server-side, and rechecks after revocation', async () => {
    const { passage, reference, original, result } = readFixture({
      pageNumber: 7, sectionLabel: '技术规格', lineStart: 10, lineEnd: 12, locator: '第 7 页 · 技术规格 · 第 10–12 行',
    });
    const { context, rpc } = clientFor(result, result, { allowed: false });
    const read = await readKnowledgePassage(context, reference);
    expect(read).toMatchObject({ allowed: true, passage, evidence: { scope: { pageNumber: 7, lineStart: 10, lineEnd: 12 }, sourceVersion: passage.sourceVersion } });
    expect(read).not.toHaveProperty('original');
    await expect(verifyKnowledgeDocumentAccess(context, reference)).resolves.toMatchObject({
      allowed: true, original: { bucket: 'building-sales-materials', ...original }, sourceSha256: passage.sourceSha256,
    });
    await expect(verifyKnowledgeDocumentAccess(context, reference)).resolves.toEqual({ allowed: false });
    expect(rpc).toHaveBeenCalledTimes(3);
    expect(rpc).toHaveBeenLastCalledWith('ai_knowledge_read_passage', expect.objectContaining({
      p_document_id: reference.documentId, p_chunk_id: reference.chunkId, p_expected_source_sha256: reference.expectedSourceSha256,
    }));
  });

  it('denies drift in the original hash, version, chunk or permission and rejects malformed metadata', async () => {
    const { reference, result } = readFixture();
    const { context } = clientFor(result, result, result, result,
      { ...result, original: { ...result.original, storagePath: 'wrong/path.pdf' } },
      { ...result, passage: { ...result.passage, pageNumber: '7' } });
    for (const key of ['expectedSourceSha256', 'expectedSourceVersion', 'expectedChunkSha256', 'expectedPermissionRevision'] as const) {
      await expect(readKnowledgePassage(context, { ...reference, [key]: hash(key) })).resolves.toEqual({ allowed: false });
    }
    await expect(verifyKnowledgeDocumentAccess(context, reference)).rejects.toThrow('KNOWLEDGE_INVALID_RESPONSE');
    await expect(readKnowledgePassage(context, reference)).rejects.toThrow('KNOWLEDGE_INVALID_RESPONSE');
  });
});
