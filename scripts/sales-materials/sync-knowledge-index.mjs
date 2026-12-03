import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { rolldown } from 'rolldown';

const root = fileURLToPath(new URL('../../', import.meta.url));
export async function loadKnowledgeIndexer(directory) {
  // Bundle just the host entry to resolve the same server-only TS aliases as Next.
  // Leave native/PDF worker packages installed at their normal Node locations.
  const entry = join(directory, 'index-entry.mjs'), output = join(directory, 'indexing.mjs');
  await writeFile(entry, "export {configuredKnowledgeEmbeddingProvider,createBgeM3EmbeddingProvider,createDeterministicLocalEmbeddingProvider} from '@/src/lib/shared-intelligence/knowledge/embeddings';\n"
    + "export {synchronizeAuthorizedKnowledge,synchronizeKnowledgeDocument} from '@/src/lib/shared-intelligence/knowledge/indexing';\n"
    + "export {verifyQueryIdentity} from '@/src/lib/intelligence/query/serverAuthority';\n");
  const bundle = await rolldown({ input: entry, platform: 'node',
    resolve: { alias: { '@': root, 'server-only': join(root, 'node_modules/next/dist/compiled/server-only/empty.js') } },
    external: id => !id.startsWith('.') && !isAbsolute(id) && !id.startsWith('@/') && id !== 'server-only' });
  try { await bundle.write({ file: output, format: 'esm', codeSplitting: false, paths: { 'next/server': 'next/server.js' } }); }
  finally { await bundle.close(); }
  return import(pathToFileURL(output).href);
}

async function main() {
  if (process.argv.includes('--help')) {
    console.log('knowledge:sync 同步当前登录账号全部获权且在线的原件。通过环境变量提供 NEXT_PUBLIC_SUPABASE_URL、SUPABASE_SECRET_KEY、KNOWLEDGE_SYNC_ACCESS_TOKEN，可选 KNOWLEDGE_EMBEDDING_API_URL / KNOWLEDGE_EMBEDDING_API_KEY。');
    return;
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  const token = process.env.KNOWLEDGE_SYNC_ACCESS_TOKEN;
  if (!url || !key || !token) throw new Error('缺少同步环境变量，使用 --help 查看用法。');
  const directory = await mkdtemp(join(root, '.knowledge-sync-'));
  try {
    const { verifyQueryIdentity, synchronizeAuthorizedKnowledge, configuredKnowledgeEmbeddingProvider } = await loadKnowledgeIndexer(directory);
    const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const identity = await verifyQueryIdentity(new Request(url, { headers: { Authorization: 'Bearer ' + token } }), client);
    const count = await synchronizeAuthorizedKnowledge({ client, identity, signal: AbortSignal.timeout(30 * 60_000) },
      configuredKnowledgeEmbeddingProvider(),
      ({ documentId, reason }) => console.warn('跳过不可索引原件 ' + documentId + ' · ' + reason));
    console.log('已同步 ' + count + ' 份获权原件。');
  } finally { await rm(directory, { recursive: true, force: true }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch(error => {
    console.error(/^(KNOWLEDGE_|QUERY_)[A-Z_]+$/.test(error.message) ? error.message : '索引同步失败，请检查授权、配置及来源。使用 --help 查看用法。');
    process.exitCode = 1;
  });
}
