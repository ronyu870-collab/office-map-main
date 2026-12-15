// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { parseDocument } from '../../intelligence/knowledge/parser';
import { fuseKnowledge, lexicalScore } from './hybrid';
vi.mock('server-only', () => ({}));

it('长表逐行分块，重复表头和标题，正文无断字、丢行、串章', async () => {
  const rows = Array.from({ length: 150 }, (_, i) => '| 乘客电梯 ' + i + ' | 双层轿厢 |');
  const header = '| 设备 | 参数 |\n| --- | --- |';
  const chunks = await parseDocument(Buffer.from(['# 北京', '## CBD', header, ...rows, '## 丽泽', '🚇'.repeat(1200)].join('\n')),
    'text/markdown; charset=utf-8');
  expect(chunks.every(chunk => chunk.text.length <= 1120 && chunk.text.isWellFormed())).toBe(true);
  const table = chunks.filter(c => c.location.includes('CBD'));
  expect(table.length).toBeGreaterThan(1);
  expect(table.every(c => c.text.startsWith('北京 / CBD\n' + header))).toBe(true);
  expect(table.flatMap(c => c.text.split('\n').slice(3))).toEqual(rows);
  expect(chunks.at(-1)?.text).toContain('北京 / 丽泽');
});
it('识别 md 文件，拒收损坏的 UTF-8', async () => {
  expect(await parseDocument(Buffer.from('# 报价\n净租金'), '楼书.md')).toHaveLength(1);
  await expect(parseDocument(Buffer.from([0xff]), 'text/markdown')).rejects.toThrow('UNSAFE_DOCUMENT');
});
it('表格字段加权、同义词与向量交叉命中优先', () => {
  const query = '载客电梯有几部';
  const rows = ['配套齐全', '配有客梯', '| 客梯 | 18 部 |'].map((excerpt, i) =>
    ({ excerpt, vectorScore: [0.8, 0.2, 0.9][i], keywordScore: null }));
  expect(lexicalScore(query, rows[2].excerpt)).toBeGreaterThan(lexicalScore(query, rows[1].excerpt));
  expect(fuseKnowledge(query, rows)[0].hit).toBe(rows[2]);
});
