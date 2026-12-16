// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { callStructuredJson, parseStructuredJson } from './structuredJson';
import { resolveModelRoute } from './service';
vi.mock('server-only', () => ({}));

it('按角色分配主力模型、快查模型和部署上限', () => {
  const resolve = (role: Parameters<typeof resolveModelRoute>[0]['role']) =>
    resolveModelRoute({ role, actor: { id: 'a' }, dataClassification: 'internal' }, { NODE_ENV: 'test', DEEPSEEK_API_KEY: 'fixture' });
  expect(resolve('chat.basic')).toMatchObject({ route: { modelId: 'deepseek-flash' } });
  expect(resolve('research.deep')).toMatchObject({ route: { modelId: 'deepseek-v4-pro', timeoutMs: 110000,
    maxOutputTokens: 16384, limits: { maxRequestTokens: 128000, maxRequestUsd: 1.5 } } });
  expect(resolve('pitch.slide')).toMatchObject({ route: { modelId: 'deepseek-v4-pro', timeoutMs: 45000 } });
});
it.each(['{"a":1,"\\u0061":2}', '{"items":[{"a":1,"a":2}]}', '{"__proto__":1}', '{"a":{"constructor":{}}}',
  '{"prototype":1}', '{"a":1,}', '答案 {"a":1}', '{}{}'])('拒收 %s', text => {
  expect(() => parseStructuredJson(text)).toThrow(SyntaxError);
});
it('只去除完整围栏，允许同级不同对象各自拥有相同键', () => {
  expect(parseStructuredJson('```json\n[{"a":1},{"a":2}]\n```')).toEqual([{ a: 1 }, { a: 2 }]);
});
it('仅纠偏一次，包含 Zod 错误位置，不重试上游拒绝', async () => {
  const schema = z.strictObject({ title: z.string() });
  const send = vi.fn().mockResolvedValue('{}');
  await expect(callStructuredJson({ provider: 'openai', schema, strictOpenAI: true, send })).rejects.toThrow('schema_invalid');
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][0]).toMatchObject({ response_format: { type: 'json_schema' }, correction: expect.stringContaining('title') });
  send.mockClear().mockRejectedValue(new Error('denied'));
  await expect(callStructuredJson({ provider: 'deepseek', schema, send })).rejects.toThrow('denied');
  expect(send).toHaveBeenCalledTimes(1);
});
