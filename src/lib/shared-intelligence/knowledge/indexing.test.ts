// @vitest-environment node
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { describe, expect, it, vi } from 'vitest';
import { bytesDigest } from '../../intelligence/knowledge/parser';
import { createDeterministicLocalEmbeddingProvider } from './embeddings';
import { prepareKnowledgeChunks, synchronizeKnowledgeDocument } from './indexing';

vi.mock('server-only', () => ({}));

const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const xlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const hash = (text: string) => bytesDigest(Buffer.from(text));

async function word(text: string) {
  const zip = new JSZip();
  zip.file('word/document.xml', '<w:document><w:p><w:r><w:t>' + text + '</w:t></w:r></w:p></w:document>');
  return zip.generateAsync({ type: 'uint8array' });
}

async function fixture(text = '示例楼宇空调采用四管制', revokeAfterDownload = false) {
  const bytes = await word(text);
  const documentId = randomUUID(), buildingId = randomUUID(), actorId = randomUUID();
  const sourceVersion = hash('source version'), sourceSha256 = bytesDigest(bytes), revision = hash('grant');
  const document = { id: documentId, buildingId, title: '技术规格', version: sourceVersion, sha256: sourceSha256, mime: docx,
    size: bytes.length, date: null, updatedAt: new Date().toISOString(), online: true, indexed: false };
  let granted = true;
  const policy = { revision, classification: 'internal' };
  const downloads = vi.fn(async () => {
    if (revokeAfterDownload) granted = false;
    return { data: new Blob([new Uint8Array(bytes)]), error: null };
  });
  const rpc = vi.fn((name: string, args: Record<string, unknown>) => ({
    abortSignal: async () => {
      let data: unknown;
      if (name === 'ai_knowledge_access') {
        data = { allowed: true, revision, documents: [{ ...document, storagePath: buildingId + '/' + documentId + '/original.docx' }] };
      } else if (!granted) {
        data = { allowed: false };
      } else if (Array.isArray(args.p_chunks)) {
        if (args.p_expected_permission_revision !== policy.revision || args.p_expected_classification !== policy.classification) {
          return { data: null, error: { message: 'KNOWLEDGE_INDEX_AUTHORITY_CHANGED' } };
        }
        data = { allowed: true, permission_revision: policy.revision, count: args.p_chunks.length };
      } else {
        data = { allowed: true, permission_revision: policy.revision, classification: policy.classification };
      }
      return { data, error: null };
    },
  }));
  const client = { rpc, storage: { from: vi.fn(() => ({ download: downloads })) } } as unknown as SupabaseClient;
  const context = { client, signal: new AbortController().signal, identity: {
    actorId, effectiveUserId: actorId, sessionId: randomUUID(), expiresAt: Date.now() + 60_000,
  } };
  const input = { documentId, expectedSourceSha256: sourceSha256, expectedSourceVersion: sourceVersion };
  return { context, input, rpc, policy };
}

describe('knowledge indexing', () => {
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
      p_parser_version: 'local-text/1', p_embedding_model: 'local-deterministic-1024',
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
