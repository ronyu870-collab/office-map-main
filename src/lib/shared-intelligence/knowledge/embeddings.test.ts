// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createBgeM3EmbeddingProvider, createDeterministicLocalEmbeddingProvider } from './embeddings';

vi.mock('server-only', () => ({}));

const axis = (position: number, value = 1) => Array.from({ length: 1024 }, (_, index) => index === position ? value : 0);
const dot = (a: readonly number[], b: readonly number[]) => a.reduce((sum, value, index) => sum + value * b[index], 0);
const reply = (data: unknown) => new Response(JSON.stringify({ data }));

describe('knowledge embedding providers', () => {
  it('produces deterministic unit vectors and distinguishes Chinese CRE concepts', async () => {
    const provider = createDeterministicLocalEmbeddingProvider();
    const passage = { texts: ['中央空调运行时间', '冷气运行时段', '写字楼空置率', 'HVAC', '中央空调', '甲', '%'], classification: 'restricted' } as const;
    const vectors = await provider.embed(passage);
    expect(provider.modelId).toBe('local-deterministic-1024');
    expect(await provider.embed(passage)).toEqual(vectors);
    for (const vector of vectors) {
      expect(vector).toHaveLength(1024);
      expect(Math.hypot(...vector)).toBeCloseTo(1, 12);
    }
    const [query, related, unrelated, english, chinese] = vectors;
    expect(dot(query, related)).toBeGreaterThan(0.6);
    expect(dot(query, related)).toBeGreaterThan(dot(query, unrelated) + 0.4);
    expect(dot(english, chinese)).toBeCloseTo(1, 12);
  });

  it('posts a bounded, ordered BGE-M3 batch and normalizes the response', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(reply([
      { index: 1, embedding: axis(1, 3) }, { index: 0, embedding: axis(0, 2) },
    ]));
    const provider = createBgeM3EmbeddingProvider({
      baseUrl: 'https://embeddings.example.test/v1/', endpointTrust: 'compliant-internal', apiKey: 'fixture', fetcher,
    });
    await expect(provider.embed({ texts: ['车位', '空调'], classification: 'internal' })).resolves.toEqual([axis(0), axis(1)]);
    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toBe('https://embeddings.example.test/v1/embeddings');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer fixture' } });
    expect(JSON.parse(String(init?.body))).toEqual({ model: 'BAAI/bge-m3', input: ['车位', '空调'], encoding_format: 'float' });
  });

  it.each([
    [{ index: 0, embedding: [1, 2] }],
    [{ index: 0, embedding: axis(0, 0) }],
    [{ index: 1, embedding: axis(0) }],
  ])('rejects wrong dimensions, zero norms or invalid indices', async (row) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(reply([row]));
    const provider = createBgeM3EmbeddingProvider({ baseUrl: 'https://embeddings.example.test', fetcher });
    await expect(provider.embed({ texts: ['空调'], classification: 'public' })).rejects.toThrow('KNOWLEDGE_INVALID_EMBEDDING');
  });

  it('cancels a slow HTTP call and reports a timeout without retrying', async () => {
    const fetcher = vi.fn<typeof fetch>((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    }));
    const provider = createBgeM3EmbeddingProvider({ baseUrl: 'https://embeddings.example.test', timeoutMs: 5, fetcher });
    await expect(provider.embed({ texts: ['空调'], classification: 'public' })).rejects.toThrow('KNOWLEDGE_EMBEDDING_TIMEOUT');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('blocks private data on unvetted endpoints, and blocks restricted data and credentials on vetted endpoints', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const baseUrl = 'https://embeddings.example.test';
    const external = createBgeM3EmbeddingProvider({ baseUrl, fetcher });
    for (const classification of ['restricted', 'confidential', 'internal'] as const) {
      await expect(external.embed({ texts: ['未公开资料'], classification })).rejects.toThrow('KNOWLEDGE_EMBEDDING_DISCLOSURE_DENIED');
    }
    const internal = createBgeM3EmbeddingProvider({ baseUrl, endpointTrust: 'compliant-internal', fetcher });
    await expect(internal.embed({ texts: ['受限资料'], classification: 'restricted' })).rejects.toThrow('KNOWLEDGE_EMBEDDING_DISCLOSURE_DENIED');
    await expect(internal.embed({ texts: ['password=example-secret'], classification: 'internal' })).rejects.toThrow('KNOWLEDGE_SENSITIVE_CONTENT');
    expect(fetcher).not.toHaveBeenCalled();
  });
});
