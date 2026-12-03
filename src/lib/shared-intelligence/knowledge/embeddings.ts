import 'server-only';
import { redactSubmittedCredentials } from '../../intelligence/query/auditCrypto';
import {
  EMBEDDING_DIMENSION, embeddingInputSchema, embeddingModelSchema, embeddingResponseSchema, embeddingVectorSchema,
  type EmbeddingInput, type EmbeddingProvider,
} from './types';

function normalizeVector(values: readonly number[]): number[] {
  const norm = Math.hypot(...values);
  if (!Number.isFinite(norm) || norm === 0) throw new Error('KNOWLEDGE_INVALID_EMBEDDING');
  return validateEmbeddingVector(values.map(value => value / norm));
}

export function validateEmbeddingVector(values: unknown): number[] {
  const parsed = embeddingVectorSchema.safeParse(values);
  if (!parsed.success) throw new Error('KNOWLEDGE_INVALID_EMBEDDING');
  return parsed.data;
}

export function assertKnowledgeTextSafe(text: string) {
  if (redactSubmittedCredentials(text).redacted
    || /(?:-----BEGIN [A-Z ]*PRIVATE KEY|\b(?:sk-|sb_secret_|eyJ)[A-Za-z0-9_-]{12,}|(?:access[_ -]?token|service[_ -]?role[_ -]?key)\s*[:=]\s*\S+)/i.test(text)) {
    throw new Error('KNOWLEDGE_SENSITIVE_CONTENT');
  }
}

type BgeM3Options = Readonly<{
  baseUrl: string;
  modelId?: string;
  apiKey?: string;
  timeoutMs?: number;
  // Deployment configuration, set only for a vetted, organization-controlled service.
  endpointTrust?: 'external' | 'compliant-internal';
  fetcher?: typeof fetch;
}>;

export function createBgeM3EmbeddingProvider(options: BgeM3Options): EmbeddingProvider {
  const { endpointTrust = 'external', timeoutMs = 10_000, apiKey, fetcher = fetch } = options;
  const modelId = embeddingModelSchema.parse(options.modelId ?? 'BAAI/bge-m3');
  const endpoint = new URL(options.baseUrl);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) {
    throw new Error('KNOWLEDGE_EMBEDDING_CONFIGURATION');
  }
  endpoint.pathname = endpoint.pathname.replace(/\/+$/, '') + '/embeddings';

  return {
    modelId,
    async embed({ signal, ...request }: EmbeddingInput) {
      const { texts, classification } = embeddingInputSchema.parse(request);
      signal?.throwIfAborted();
      if (classification === 'restricted' || (classification !== 'public' && endpointTrust !== 'compliant-internal')) {
        throw new Error('KNOWLEDGE_EMBEDDING_DISCLOSURE_DENIED');
      }
      for (const text of texts) assertKnowledgeTextSafe(text);
      const timeout = AbortSignal.timeout(timeoutMs);
      const admission = signal ? AbortSignal.any([signal, timeout]) : timeout;
      try {
        const response = await fetcher(endpoint, {
          method: 'POST', redirect: 'error', cache: 'no-store', signal: admission,
          headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: 'Bearer ' + apiKey } : {}) },
          body: JSON.stringify({ model: modelId, input: texts, encoding_format: 'float' }),
        });
        if (!response.ok) throw new Error('KNOWLEDGE_EMBEDDING_UNAVAILABLE');
        const raw: unknown = await response.json();
        admission.throwIfAborted();
        const parsed = embeddingResponseSchema.safeParse(raw);
        if (!parsed.success || parsed.data.data.length !== texts.length) throw new Error('KNOWLEDGE_INVALID_EMBEDDING');
        const ordered = [...parsed.data.data].sort((a, b) => a.index - b.index);
        return ordered.map(({ index, embedding }, position) => {
          if (index !== position) throw new Error('KNOWLEDGE_INVALID_EMBEDDING');
          return normalizeVector(embedding);
        });
      } catch (error) {
        signal?.throwIfAborted();
        if (timeout.aborted) throw new Error('KNOWLEDGE_EMBEDDING_TIMEOUT');
        if (error instanceof Error && error.message === 'KNOWLEDGE_INVALID_EMBEDDING') throw error;
        throw new Error('KNOWLEDGE_EMBEDDING_UNAVAILABLE');
      }
    },
  };
}

const synonyms = [
  ['net effective rent', '净有效租金', '净租金', 'ner'],
  ['property management fee', '物业管理费', '物业费', '管理费'],
  ['ceiling height', '净高', '吊顶高度', '室内净高'],
  ['air conditioning', 'central air', 'hvac', '中央空调', '空调', '冷气'],
  ['parking spaces', 'car parking', '停车位', '泊车位', '车位'],
  ['rent-free period', 'rent free period', '免租期', '免租'],
  ['floor plate', 'floorplate', '标准层面积', '标准层', '单层面积'],
  ['vacancy rate', '空置率', '空置比例'],
  ['fit-out', 'fitted', '带装修', '精装修', '精装'],
  ['office leasing', '写字楼租赁', '办公租赁'],
] as const;
const aliases = synonyms.flatMap(([concept, ...forms]) => [concept, ...forms].map(form => ({ concept, form })))
  .sort((a, b) => b.form.length - a.form.length);
const concepts = new Map<string, string>(aliases.map(({ concept, form }) => [form, concept]));
const aliasPattern = new RegExp(aliases.map(({ form }) =>
  /^[a-z]/.test(form) ? '\\b' + form + '\\b' : form).join('|'), 'gu');

function localVector(text: string): number[] {
  const vector = Array<number>(EMBEDDING_DIMENSION).fill(0);
  const add = (feature: string, weight: number) => {
    let hash = 2166136261;
    for (const character of feature) hash = Math.imul(hash ^ character.codePointAt(0)!, 16777619);
    vector[(hash >>> 0) % EMBEDDING_DIMENSION] += weight * (hash & 0x10000 ? -1 : 1);
  };
  const canonical = text.normalize('NFKC').toLowerCase().replace(aliasPattern, form => {
    const concept = concepts.get(form)!;
    add('concept:' + concept, 4);
    return ' ' + concept + ' ';
  });
  const words = canonical.match(/[\p{L}\p{N}]+/gu) ?? [];
  for (const word of words) {
    const chars = Array.from(word);
    if (chars.length === 1 || !/\p{Script=Han}/u.test(word)) add('word:' + word, 1);
    for (const size of [2, 3]) {
      for (let i = 0; i + size <= chars.length; i++) add(chars.slice(i, i + size).join(''), 1);
    }
  }
  if (!words.length) add('literal:' + canonical, 1);
  return normalizeVector(vector);
}

/** Offline validation only. Never use this model ID for BGE-M3 vectors. */
export function createDeterministicLocalEmbeddingProvider(): EmbeddingProvider {
  return {
    execution: 'local',
    modelId: 'local-deterministic-1024',
    async embed({ signal, ...request }) {
      const { texts } = embeddingInputSchema.parse(request);
      signal?.throwIfAborted();
      return texts.map(localVector);
    },
  };
}

export function configuredKnowledgeEmbeddingProvider() {
  const baseUrl = process.env.KNOWLEDGE_EMBEDDING_API_URL?.trim();
  return baseUrl ? createBgeM3EmbeddingProvider({ baseUrl, apiKey: process.env.KNOWLEDGE_EMBEDDING_API_KEY, endpointTrust: 'compliant-internal' })
    : createDeterministicLocalEmbeddingProvider();
}
