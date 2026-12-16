import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { load, record, evidence } from './phase08-runtime.mjs';

const { parseDocument } = load('../../src/lib/intelligence/knowledge/parser.ts');
const { configuredKnowledgeEmbeddingProvider, createDeterministicLocalEmbeddingProvider } = load('../../src/lib/shared-intelligence/knowledge/embeddings.ts');
const { fuseKnowledge } = load('../../src/lib/shared-intelligence/knowledge/hybrid.ts');
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const root = 'data/submarket-research/2026-12-03/';
const cbd = read(root + 'cbd.json'), lize = read(root + 'lize.json');
const { pack } = read('private/quarterly-research/source/2026Q3/季度内容包/q3.json');
const samples = {
  cbd: ['# 北京 CBD 超甲级写字楼（示例）', '## 项目区位', cbd.positioning,
    '## 垂直交通与机电', '| 设备 | 配置 |', '| --- | --- |', '| 客梯 | 18 部，按高低区分组 |', '| 双回路供电 | 两路独立电源 |',
    '## 标准层', '| 项目 | 参数 |', '| --- | --- |', '| 吊顶净高 | 2.9 米 |', '| 架空地板 | 150 毫米 |'],
  lize: ['# 丽泽甲级写字楼（示例）', '## 商务环境', lize.positioning,
    '## 公共交通', '轨道交通规划包括大兴机场线丽泽城市航站楼站，开通日期以正式公告为准。',
    '## 租约条款', '| 条款 | 条件 |', '| --- | --- |', '| 免租期 | 五年租约给予 5 个月，物业费照付 |', '| 押金 | 三个月租金 |'],
  research: ['# 北京甲级写字楼市场 2026Q3', '## 供求关系', pack.headline, pack.intro, '## 存量与空置',
    '| 商圈 | 租金 | 空置率 |', '| --- | --- | --- |', ...pack.metrics.map(m => '| ' + m.area + ' | ' + m.rent + ' | ' + m.vacancy + ' |'),
    '## 总部选址', cbd.summary, lize.summary],
};
const hits = [];
for (const [id, lines] of Object.entries(samples)) {
  const md = lines.join('\n');
  writeFileSync(evidence + '/' + id + '.md', md);
  for (const c of await parseDocument(Buffer.from(md), 'text/markdown')) hits.push({ id, location: c.location, excerpt: c.text, keywordScore: null });
}
const questions = [
  ['载客电梯有几部？', 'cbd', '18 部'], ['网络地板抬升多少？', 'cbd', '150 毫米'],
  ['哪条机场快线连接城市航站楼？', 'lize', '大兴机场线'], ['租金减免几个月，管理费还收吗？', 'lize', '5 个月'],
  ['新入市面积与净去化情况如何？', 'research', '56.9'], ['三季度全市空置占比是多少？', 'research', '19.8%'],
];
const texts = [...hits.map(hit => hit.excerpt), ...questions.map(([text]) => text)];
const dir = [process.env.BGE_M3_MODEL_DIR, 'scripts/verification/bge-m3', '/tmp/bge-m3'].find(folder =>
  folder && ['model_int8.onnx', 'tokenizer.json'].every(file => existsSync(folder + '/' + file)));
let vectors, mode, fallbackReason;
if (process.env.KNOWLEDGE_EMBEDDING_API_URL) {
  try {
    const provider = configuredKnowledgeEmbeddingProvider();
    vectors = await provider.embed({ texts, classification: 'internal' });
    mode = provider.modelId;
  } catch { fallbackReason = 'configured BGE-M3 unavailable'; }
}
if (!vectors && dir) {
  const python = spawnSync('python3', ['-c', 'import sys,json,runpy,pathlib; f=runpy.run_path("scripts/verification/bge-m3-local.py"); print(json.dumps(f["load_encoder"](pathlib.Path(sys.argv[1]))(json.load(sys.stdin))))', dir],
    { encoding: 'utf8', input: JSON.stringify(texts), maxBuffer: 4_000_000 });
  if (python.status === 0) { vectors = JSON.parse(python.stdout); mode = 'BGE-M3 ONNX'; }
  else fallbackReason = 'local ONNX runtime or verified weights unavailable';
}
if (!vectors) {
  const provider = createDeterministicLocalEmbeddingProvider();
  mode = provider.modelId + ' + Chinese lexical RRF';
  fallbackReason ??= 'BGE-M3 URL and local pinned weights absent';
  vectors = await provider.embed({ texts, classification: 'internal' });
}
const rows = questions.map(([query, expected, evidence], i) => {
  const q = vectors[hits.length + i];
  const candidates = hits.map((hit, k) => ({ ...hit, vectorScore: vectors[k].reduce((sum, v, n) => sum + v * q[n], 0) }));
  const ranked = fuseKnowledge(query, candidates).map(({ hit, lexical, vector, score }) =>
    ({ id: hit.id, location: hit.location, excerpt: hit.excerpt, lexical, vector, rrf: score }));
  const correct = hit => hit.id === expected && hit.excerpt.includes(evidence);
  return { query, expected, evidence, top1: correct(ranked[0]), top3: ranked.slice(0, 3).some(correct), results: ranked.slice(0, 3), ranked };
});
record('kb-benchmark', { mode, fallbackReason, documents: Object.keys(samples).length, chunks: hits.length,
  top1: rows.filter(row => row.top1).length / rows.length, top3: rows.filter(row => row.top3).length / rows.length, rows });
assert.ok(rows.every(row => row.top3));
