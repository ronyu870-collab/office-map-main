// @vitest-environment node
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import * as XLSX from 'xlsx';
import { describe, expect, it, vi } from 'vitest';
import { bytesDigest } from '../../intelligence/knowledge/parser';
import { configuredKnowledgeEmbeddingProvider, createBgeM3EmbeddingProvider, createDeterministicLocalEmbeddingProvider } from './embeddings';
import { prepareKnowledgeChunks, synchronizeAuthorizedKnowledge, synchronizeKnowledgeDocument, synchronizePendingKnowledge } from './indexing';

vi.mock('server-only', () => ({}));

const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const xlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const hash = (text: string) => bytesDigest(Buffer.from(text));

async function word(text: string) {
  const zip = new JSZip();
  zip.file('word/document.xml', '<w:document><w:p><w:r><w:t>' + text + '</w:t></w:r></w:p></w:document>');
  return zip.generateAsync({ type: 'uint8array' });
}

type Original = { bytes: Uint8Array; mime: string; extension: string; size?: number; classification?: 'restricted' };
async function batchFixture(originals: Original[], revokeAfterDownload = false) {
  const buildingId = randomUUID(), actorId = randomUUID(), revision = hash('grant');
  const documents = originals.map(({ bytes, mime, extension, size = bytes.length }) => {
    const id = randomUUID();
    return { id, buildingId, title: '技术规格', version: hash(id), sha256: bytesDigest(bytes), mime,
      size, date: null, updatedAt: new Date().toISOString(), online: true, indexed: false,
      storagePath: buildingId + '/' + id + '/original.' + extension };
  });
  const inputs = documents.map(doc => ({
    documentId: doc.id, expectedSourceSha256: doc.sha256, expectedSourceVersion: doc.version,
  }));
  let granted = true;
  const policy = { revision, classification: 'internal', externalModel: undefined as 'prohibited' | undefined };
  const downloads = vi.fn(async (path: string) => {
    if (revokeAfterDownload) granted = false;
    const { bytes } = originals[documents.findIndex(doc => doc.storagePath === path)];
    return { data: new Blob([new Uint8Array(bytes)]), error: null };
  });
  const rpc = vi.fn((name: string, args: Record<string, unknown>) => ({
    abortSignal: async () => {
      const classification = originals[documents.findIndex(doc => doc.id === args.p_document_id)]?.classification ?? policy.classification;
      let data: unknown;
      if (!granted && name !== 'ai_knowledge_access') {
        data = { allowed: false };
      } else if (name === 'ai_knowledge_sync_documents' || name === 'ai_knowledge_pending_sync_documents') {
        data = { allowed: true, documents: inputs };
      } else if (name === 'ai_knowledge_access') {
        const { documentIds } = args.p_input as { documentIds: string[] };
        data = { allowed: true, revision, documents: documents.filter(doc => documentIds.includes(doc.id)) };
      } else if (Array.isArray(args.p_chunks)) {
        if (args.p_expected_permission_revision !== policy.revision || args.p_expected_classification !== classification) {
          return { data: null, error: { message: 'KNOWLEDGE_INDEX_AUTHORITY_CHANGED' } };
        }
        data = { allowed: true, permission_revision: policy.revision, count: args.p_chunks.length };
      } else {
        data = { allowed: true, permission_revision: policy.revision, classification, externalModel: policy.externalModel };
      }
      return { data, error: null };
    },
  }));
  const client = { rpc, storage: { from: vi.fn(() => ({ download: downloads })) } } as unknown as SupabaseClient;
  const context = { client, signal: new AbortController().signal, identity: {
    actorId, effectiveUserId: actorId, sessionId: randomUUID(), expiresAt: Date.now() + 60_000,
  } };
  return { context, inputs, documents, rpc, policy, downloads, revoke: () => { granted = false; } };
}

async function fixture(text = '示例楼宇空调采用四管制', revokeAfterDownload = false) {
  const batch = await batchFixture([{ bytes: await word(text), mime: docx, extension: 'docx' }], revokeAfterDownload);
  return { ...batch, input: batch.inputs[0] };
}

const image = { bytes: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aK1sAAAAASUVORK5CYII=', 'base64'),
  mime: 'image/png', extension: 'png' };

describe('knowledge indexing', () => {
  it('复用权限、版本与模型一致的完整索引，不下载文档或重复向量化', async () => {
    const { context, input, rpc, policy, downloads } = await fixture();
    rpc.mockReturnValueOnce({ abortSignal: async () => ({ data: { allowed: true, permission_revision: policy.revision,
      classification: 'internal', indexed_count: 2 }, error: null }) });
    const provider = { ...createDeterministicLocalEmbeddingProvider(), embed: vi.fn() };
    expect(await synchronizeKnowledgeDocument(context, input, provider)).toMatchObject({ allowed: true, count: 2 });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(downloads).not.toHaveBeenCalled();
    expect(provider.embed).not.toHaveBeenCalled();
  });

  it.each(['body', 'path', 'unsafe', 'empty'])('Markdown 优先，绝不读取原始 PDF (%s)', async mode => {
    const { context, documents, inputs, downloads, rpc } = await batchFixture([
      { bytes: Buffer.from('not a pdf'), mime: 'application/pdf', extension: 'pdf' },
    ]);
    const doc = documents[0], text = '# 丽泽\n免租期五个月';
    const path = doc.buildingId + '/' + doc.id + '/summary.md';
    Object.assign(doc, mode === 'empty' ? { markdownBody: '   ' } : mode === 'body' ? { markdownBody: text } : { markdownStoragePath: mode === 'path' ? path : '../other.md' });
    downloads.mockResolvedValue({ data: new Blob([text]), error: null });
    const result = synchronizeKnowledgeDocument(context, inputs[0], createDeterministicLocalEmbeddingProvider());
    if (mode === 'empty') await expect(result).rejects.toThrow('KNOWLEDGE_NO_EXTRACTABLE_TEXT');
    else if (mode === 'unsafe') await expect(result).resolves.toEqual({ allowed: false });
    else {
      await expect(result).resolves.toMatchObject({ allowed: true, count: 1 });
      expect(rpc.mock.calls.find(([, args]) => Array.isArray(args.p_chunks))?.[1].p_chunks).toMatchObject([{ text: '丽泽\n免租期五个月' }]);
    }
    expect(downloads.mock.calls.map(([file]) => file)).toEqual(mode === 'path' ? [path] : []);
  });

  it('rejects unlinked PDFs before any online download, parsing or embedding', async () => {
    const { context, inputs, downloads, rpc } = await batchFixture([
      { bytes: Buffer.from('raw PDF must never be read'), mime: 'application/pdf', extension: 'pdf' },
    ]);
    const provider = { ...createDeterministicLocalEmbeddingProvider(), embed: vi.fn() };
    await expect(synchronizeKnowledgeDocument(context, inputs[0], provider)).rejects.toThrow('KNOWLEDGE_OFFLINE_INDEX_REQUIRED');
    const onSkip = vi.fn();
    await expect(synchronizePendingKnowledge(context, provider, { onSkip })).resolves.toBe(0);
    expect(onSkip).toHaveBeenCalledExactlyOnceWith({ documentId: inputs[0].documentId, reason: 'KNOWLEDGE_OFFLINE_INDEX_REQUIRED' });
    expect(downloads).not.toHaveBeenCalled();
    expect(provider.embed).not.toHaveBeenCalled();
    expect(rpc.mock.calls.some(([, args]) => Array.isArray(args.p_chunks))).toBe(false);
  });
  it('syncs only the pending scope with the current identity, model, filters and default limit', async () => {
    const { context, inputs, rpc, downloads } = await batchFixture([
      image, { bytes: await word('受限技术资料'), mime: docx, extension: 'docx', classification: 'restricted' },
      { bytes: await word('可索引技术资料'), mime: docx, extension: 'docx' },
    ]);
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: [{ index: 0, embedding: Array(1024).fill(1) }] }));
    const provider = createBgeM3EmbeddingProvider({ baseUrl: 'https://bge.example.test', endpointTrust: 'compliant-internal', fetcher });
    const filters = { documentIds: inputs.map(input => input.documentId) };
    const onSkip = vi.fn();
    await expect(synchronizePendingKnowledge(context, provider, { filters, onSkip })).resolves.toBe(2);
    expect(rpc).toHaveBeenNthCalledWith(1, 'ai_knowledge_pending_sync_documents', {
      p_actor: context.identity.actorId, p_effective: context.identity.effectiveUserId, p_session: context.identity.sessionId,
      p_parser_version: 'local-text/1', p_embedding_model: provider.modelId, p_filters: filters, p_limit: 5,
    });
    expect(onSkip.mock.calls).toEqual([
      [{ documentId: inputs[0].documentId, reason: 'KNOWLEDGE_FORMAT_UNSUPPORTED' }],
    ]);
    expect(downloads).toHaveBeenCalledTimes(3);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body)).input).toEqual(['可索引技术资料']);
    const writes = rpc.mock.calls.filter(([name, args]) => name === 'ai_knowledge_upsert_chunk_embeddings' && Array.isArray(args.p_chunks));
    expect(writes.map(([, args]) => args.p_document_id)).toEqual([inputs[1].documentId, inputs[2].documentId]);
  });

  it.each([0, 21, 1.5])('rejects invalid pending batch size %s before any RPC', async maxDocuments => {
    const { context, rpc } = await batchFixture([]);
    await expect(synchronizePendingKnowledge(context, createDeterministicLocalEmbeddingProvider(), { maxDocuments })).rejects.toThrow();
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([false, true])('rejects revocation in the pending batch (after download: %s)', async afterDownload => {
    const { context, downloads, revoke } = await fixture(undefined, afterDownload);
    if (!afterDownload) revoke();
    await expect(synchronizePendingKnowledge(context, createDeterministicLocalEmbeddingProvider()))
      .rejects.toThrow(afterDownload ? 'KNOWLEDGE_INDEX_AUTHORITY_CHANGED' : 'QUERY_DENIED');
    expect(downloads).toHaveBeenCalledTimes(afterDownload ? 1 : 0);
  });

  it('skips images and no-text scans and publishes the later workbook', async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage().drawImage(await pdf.embedPng(image.bytes));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['车位', 1200]]), '技术参数');
    const { context, inputs, rpc, downloads } = await batchFixture([
      image,
      { bytes: await pdf.save(), mime: 'application/pdf', extension: 'pdf' },
      { bytes: XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }), mime: xlsx, extension: 'xlsx' },
    ]);
    const onSkip = vi.fn();
    await expect(synchronizeAuthorizedKnowledge(context, createDeterministicLocalEmbeddingProvider(), onSkip)).resolves.toBe(1);
    expect(onSkip.mock.calls).toEqual([
      [{ documentId: inputs[0].documentId, reason: 'KNOWLEDGE_FORMAT_UNSUPPORTED' }],
      [{ documentId: inputs[1].documentId, reason: 'KNOWLEDGE_NO_EXTRACTABLE_TEXT' }],
    ]);
    expect(downloads).toHaveBeenCalledTimes(3);
    const writes = rpc.mock.calls.filter(([name, args]) => name === 'ai_knowledge_upsert_chunk_embeddings' && args.p_chunks !== null);
    expect(writes).toHaveLength(1);
    expect(writes[0][1]).toMatchObject({ p_document_id: inputs[2].documentId, p_chunks: [{ text: '车位 | 1200' }] });
  });

  it('skips a legal upload above the parser size limit without downloading it', async () => {
    const { context, inputs, downloads } = await batchFixture([{ ...image, size: 25 * 1024 * 1024 }]);
    const onSkip = vi.fn();
    await expect(synchronizeAuthorizedKnowledge(context, createDeterministicLocalEmbeddingProvider(), onSkip)).resolves.toBe(0);
    expect(onSkip).toHaveBeenCalledExactlyOnceWith({ documentId: inputs[0].documentId, reason: 'KNOWLEDGE_DOCUMENT_LIMIT' });
    expect(downloads).not.toHaveBeenCalled();
  });

  it('indexes a restricted original locally and sends only the later eligible original to the remote embedder', async () => {
    const { context, inputs, rpc } = await batchFixture([
      { bytes: await word('受限原件内容'), mime: docx, extension: 'docx', classification: 'restricted' },
      { bytes: await word('普通楼宇技术参数'), mime: docx, extension: 'docx' },
    ]);
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      data: [{ index: 0, embedding: Array(1024).fill(1) }],
    }));
    const provider = createBgeM3EmbeddingProvider({ baseUrl: 'https://bge.example.test', endpointTrust: 'compliant-internal', fetcher });
    const onSkip = vi.fn();
    await expect(synchronizeAuthorizedKnowledge(context, provider, onSkip)).resolves.toBe(2);
    expect(onSkip).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body)).input).toEqual(['普通楼宇技术参数']);
    const writes = rpc.mock.calls.filter(([name, args]) => name === 'ai_knowledge_upsert_chunk_embeddings' && args.p_chunks !== null);
    expect(writes.map(([, args]) => args.p_document_id)).toEqual([inputs[0].documentId, inputs[1].documentId]);
    expect(writes.map(([, args]) => args.p_embedding_model)).toEqual([createDeterministicLocalEmbeddingProvider().modelId, provider.modelId]);
  });

  it('aborts the whole batch on authorization loss even if the first file cannot be indexed', async () => {
    const { context, downloads } = await batchFixture([image, { bytes: await word('空调参数'), mime: docx, extension: 'docx' }], true);
    const onSkip = vi.fn();
    await expect(synchronizeAuthorizedKnowledge(context, createDeterministicLocalEmbeddingProvider(), onSkip))
      .rejects.toThrow('KNOWLEDGE_INDEX_AUTHORITY_CHANGED');
    expect(onSkip).not.toHaveBeenCalled();
    expect(downloads).toHaveBeenCalledOnce();
  });

  it('aborts when the database fails during document admission', async () => {
    const { context, downloads, rpc } = await batchFixture([image, { bytes: await word('空调参数'), mime: docx, extension: 'docx' }]);
    const send = rpc.getMockImplementation()!;
    rpc.mockImplementation((name, args) => name === 'ai_knowledge_upsert_chunk_embeddings'
      ? { abortSignal: async () => ({ data: null, error: { message: 'connection failure' } }) }
      : send(name, args));
    const onSkip = vi.fn();
    await expect(synchronizeAuthorizedKnowledge(context, createDeterministicLocalEmbeddingProvider(), onSkip))
      .rejects.toThrow('KNOWLEDGE_UNAVAILABLE');
    expect(onSkip).not.toHaveBeenCalled();
    expect(downloads).not.toHaveBeenCalled();
  });

  it('preserves repeatable chunk hashes, source boundaries and worksheet row locations', async () => {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['停车位', 1200], ['标准层面积', 2350.5]]), '技术参数');
    const bytes = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
    const digest = bytesDigest(bytes);
    const chunks = await prepareKnowledgeChunks(bytes, xlsx, digest);
    expect(await prepareKnowledgeChunks(bytes, xlsx, digest)).toEqual(chunks);
    expect(chunks).toMatchObject([
      { ordinal: 0, location: '工作表 技术参数 · 第 1 行', page: null, chunkSha256: hash('停车位 | 1200') },
      { ordinal: 1, location: '工作表 技术参数 · 第 2 行', page: null, chunkSha256: hash('标准层面积 | 2350.5') },
    ]);
    await expect(prepareKnowledgeChunks(bytes, xlsx, hash('other version'))).rejects.toThrow('KNOWLEDGE_SOURCE_CHANGED');
  });

  it('reuses the verified original and publishes the identical versioned batch on repeated synchronization', async () => {
    const { context, input, rpc } = await fixture();
    const provider = createDeterministicLocalEmbeddingProvider();
    for (let i = 0; i < 2; i++) {
      await expect(synchronizeKnowledgeDocument(context, input, provider)).resolves.toMatchObject({ allowed: true, count: 1 });
    }
    const writes = rpc.mock.calls.filter(([name, args]) => name === 'ai_knowledge_upsert_chunk_embeddings' && args.p_chunks !== null);
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual(writes[0]);
    expect(writes[0][1]).toMatchObject({
      p_expected_permission_revision: hash('grant'), p_expected_classification: 'internal',
      p_document_id: input.documentId, p_source_sha256: input.expectedSourceSha256, p_source_version: input.expectedSourceVersion,
      p_parser_version: 'local-text/1', p_embedding_model: 'local-deterministic-1024-v4',
      p_chunks: [{ ordinal: 0, location: '正文第 1 段', page: null,
        chunkSha256: hash('示例楼宇空调采用四管制'), embedding: expect.any(Array) }],
    });
  });

  it.each(['revision', 'classification'] as const)('rejects a change of %s between embedding and atomic publication', async field => {
    const { context, input, policy } = await fixture();
    const local = createDeterministicLocalEmbeddingProvider();
    await expect(synchronizeKnowledgeDocument(context, input, { ...local, async embed(request) {
      policy[field] = field === 'revision' ? hash('changed grant') : 'confidential';
      return local.embed(request);
    } })).rejects.toThrow('KNOWLEDGE_INDEX_AUTHORITY_CHANGED');
  });

  it.each([
    ['confidential', 'none', 0], ['restricted', 'none', 0], ['internal', 'preflight', 0],
    ['public', 'binding', 0], ['internal', 'metadata', 0], ['public', 'none', 1], ['internal', 'none', 1],
  ] as const)('configured HTTP indexing %s / prohibition from %s sends %i requests', async (classification, source, requests) => {
    const { context, input, rpc, policy, documents } = await fixture('技术资料原文');
    policy.classification = classification;
    if (source === 'preflight') policy.externalModel = 'prohibited';
    if (source === 'metadata') Object.assign(documents[0], { externalModel: 'prohibited' });
    const binding = source === 'binding' ? { ...input, externalModel: 'prohibited' as const } : input;
    const receiver = vi.fn<typeof fetch>(async () => Response.json({ data: [{ index: 0, embedding: Array(1024).fill(1) }] }));
    vi.stubGlobal('fetch', receiver);
    vi.stubEnv('KNOWLEDGE_EMBEDDING_API_URL', 'https://bge.example.test');
    try {
      const configured = configuredKnowledgeEmbeddingProvider();
      await expect(synchronizeKnowledgeDocument(context, binding, configured)).resolves.toMatchObject({ allowed: true, count: 1 });
      expect(receiver).toHaveBeenCalledTimes(requests);
      const writes = rpc.mock.calls.filter(([, args]) => Array.isArray(args.p_chunks));
      expect(writes).toHaveLength(1);
      expect(writes[0][1]).toMatchObject({ p_embedding_model: requests ? configured.modelId : createDeterministicLocalEmbeddingProvider().modelId,
        p_expected_classification: classification, p_chunks: [{ text: '技术资料原文', tokens: expect.any(Array) }] });
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it('keeps a restricted replacement inside the local trust boundary', async () => {
    const { context, input, policy } = await fixture('更新后的受限原件内容');
    policy.classification = 'restricted';
    const fetcher = vi.fn();
    const provider = createBgeM3EmbeddingProvider({ baseUrl: 'https://bge.example.test', endpointTrust: 'compliant-internal', fetcher });
    await expect(synchronizeKnowledgeDocument(context, input, provider)).resolves.toMatchObject({ allowed: true, count: 1 });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('blocks credentials and a revoked grant before embedding or publishing', async () => {
    const sensitive = await fixture('password=fixture-secret');
    const revoked = await fixture('标准层面积2350平方米', true);
    const provider = { modelId: 'fixture-1024', embed: vi.fn() };
    await expect(synchronizeKnowledgeDocument(sensitive.context, sensitive.input, provider)).rejects.toThrow('KNOWLEDGE_SENSITIVE_CONTENT');
    await expect(synchronizeKnowledgeDocument(revoked.context, revoked.input, provider)).resolves.toEqual({ allowed: false });
    expect(provider.embed).not.toHaveBeenCalled();
    for (const { rpc } of [sensitive, revoked]) {
      expect(rpc.mock.calls.some(([name, args]) => name === 'ai_knowledge_upsert_chunk_embeddings' && args.p_chunks !== null)).toBe(false);
    }
  });
});
