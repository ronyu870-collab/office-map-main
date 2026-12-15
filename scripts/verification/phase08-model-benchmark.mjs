import { createServer } from 'node:http';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { load, record } from './phase08-runtime.mjs';

const { callStructuredJson, assessModelBudget, modelBudgetLimits, estimateModelCharge } = load('../../src/lib/shared-intelligence/models/index.ts');
const net = (10 * 200 + 12 * 210 + 12 * 220.5);
const cases = [
  { id: '筛楼对比', prompt: '选北京甲级办公楼，整层≥1800㎡，地铁步行≤8分钟，月租单价≤220元。按月总租金升序列入围编号，说明淘汰原因。A 2000㎡/6分/215元，B 1900㎡/8分/200元，C 2100㎡/10分/180元，D 1750㎡/5分/190元。',
    schema: z.strictObject({ selected: z.array(z.string()), comparison: z.string() }),
    expected: { selected: ['B', 'A'], comparison: 'B月租38万元，A月租43万元。C通勤超时，D面积不足。' },
    check: v => v.selected.join() === 'B,A' && /C/.test(v.comparison) && /D/.test(v.comparison) },
  { id: '全租期成本', prompt: '2000㎡，租36个月，首年月单价200元/㎡，每满一年在上年递增5%，前2个月仅免租金，物业费30元/㎡/月全期照付。算全期每平方米月净有效租金（不含物业费，保留2位小数）和含物业费的总成本（元），列计算过程。',
    schema: z.strictObject({ netRent: z.number(), total: z.number(), calculation: z.string() }),
    expected: { netRent: Number((net / 36).toFixed(2)), total: (net + 36 * 30) * 2000, calculation: '租金单方合计 200×10+210×12+220.5×12，物业费另计36个月。' },
    check: v => Math.abs(v.netRent - net / 36) < 0.006 && v.total === (net + 36 * 30) * 2000 && v.calculation.length > 10 },
  { id: '走势与英文邮件', prompt: '情景题：北京甲级写字楼一季度新增供应57万㎡，净吸纳15万㎡，空置率升2.3个百分点，租金环比降4.1%。用中文分析空置变化，并起草给外企 CFO 的英文续租谈判邮件，包含租金跌幅、建议和风险。',
    schema: z.strictObject({ cause: z.string(), email: z.string() }),
    expected: { cause: '新增供应高于净吸纳，空置压力上升，不能仅据此断言需求下滑。',
      email: 'Dear CFO, rents fell 4.1% quarter on quarter. Seek a longer rent-free period before renewing, but check fit-out costs and delivery risk against a relocation offer. Best regards, Advisory' },
    check: v => /供应|供给/.test(v.cause) && /吸纳|需求/.test(v.cause) && /4\.1%/.test(v.email) && v.email.split(/\s+/).length > 15 },
];
const providers = [
  { provider: 'deepseek', env: 'DEEPSEEK_API_KEY', url: 'https://api.deepseek.com', model: 'deepseek-v4-pro', input: 1.32, output: 3.96 },
  { provider: 'openai', env: 'OPENAI_API_KEY', url: 'https://api.openai.com/v1', model: 'gpt-4.1-mini', input: 0.4, output: 1.6 },
];
const live = providers.filter(p => !!process.env[p.env]);
const requests = [], rows = [];
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString());
  const test = cases.find(c => c.prompt === body.messages[1].content);
  const format = body.response_format;
  const valid = req.url === '/v1/chat/completions' && test && (body.model === providers[0].model
    ? format?.type === 'json_object' : format?.type === 'json_schema' && format.json_schema.strict && format.json_schema.schema.type === 'object');
  if (!valid) return res.writeHead(400).end();
  const correction = body.messages[0].content.includes('上次结果未通过核验');
  requests.push({ model: body.model, id: test.id, format: format.type, correction });
  const raw = JSON.stringify(test.expected);
  const content = test === cases[1] && !correction ? '{"total":"invalid"}'
    : test === cases[2] ? '```json\n' + raw + '\n```' : raw;
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 145, completion_tokens: 82 } }));
});
if (!live.length) { server.listen(0, '127.0.0.1'); await once(server, 'listening'); }
try {
  for (const provider of live.length ? live : providers) for (const test of cases) {
    const start = performance.now(), attempts = [];
    const rates = { inputUsdPerMillion: provider.input, outputUsdPerMillion: provider.output, basis: 'planning only' };
    const limits = modelBudgetLimits(2048, null);
    let taskUsed = { tokens: 0, estimatedUsd: 0 };
    const row = { case: test.id, model: provider.model, provider: provider.provider, attempts, jsonValid: false, complete: false };
    rows.push(row);
    try {
      const answer = await callStructuredJson({ provider: provider.provider, schema: test.schema, strictOpenAI: true,
        send: async ({ response_format, correction }) => {
          const body = JSON.stringify({ model: provider.model, response_format, max_tokens: limits.maxOutputTokens,
            ...(provider.provider === 'deepseek' && { thinking: { type: 'disabled' } }),
            messages: [{ role: 'system', content: '只返回符合此结构的 JSON：' + JSON.stringify(z.toJSONSchema(test.schema)) + correction },
              { role: 'user', content: test.prompt }] });
          const reserved = assessModelBudget({ inputTokens: Buffer.byteLength(body), taskUsed }, limits, rates);
          if (!reserved) throw Error('BUDGET_EXCEEDED');
          const attempt = { format: response_format.type, correction: !!correction, reserved };
          attempts.push(attempt);
          const begin = performance.now();
          try {
            const url = live.length ? provider.url : 'http://127.0.0.1:' + server.address().port + '/v1';
            const response = await fetch(url + '/chat/completions', { method: 'POST', redirect: 'error', body,
              headers: { 'Content-Type': 'application/json', ...(live.length && { Authorization: 'Bearer ' + process.env[provider.env] }) },
              signal: AbortSignal.timeout(limits.timeoutMs) });
            attempt.status = response.status;
            if (!response.ok) throw Error('PROVIDER_ERROR');
            const { choices, usage } = await response.json();
            if (usage) attempt.charge = estimateModelCharge({ inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens }, rates);
            const text = choices[0].message.content;
            try { JSON.parse(text); attempt.rawJson = true; } catch { attempt.rawJson = false; }
            return choices[0].finish_reason === 'stop' ? text : '';
          } finally {
            attempt.ms = Math.round(performance.now() - begin);
            attempt.reported = !!attempt.charge;
            attempt.charge ??= reserved;
            taskUsed = { tokens: taskUsed.tokens + attempt.charge.tokens, estimatedUsd: taskUsed.estimatedUsd + attempt.charge.estimatedUsd };
          }
        } });
      row.jsonValid = true;
      row.complete = test.check(answer);
      row.answer = answer;
    } catch (error) { row.error = error.name; }
    row.elapsedMs = Math.round(performance.now() - start);
    row.settled = taskUsed;
  }
} finally { if (server.listening) server.close(); }
const report = { mode: live.length ? 'live' : 'loopback-fixtures', requests, rows,
  jsonCompliance: rows.filter(r => r.jsonValid).length / rows.length,
  completeRate: rows.filter(r => r.complete).length / rows.length,
  firstPassNativeAndValid: rows.filter(r => r.jsonValid && r.attempts.length === 1 && r.attempts[0].rawJson).length / rows.length };
record('model-benchmark', report);
assert.equal(report.jsonCompliance, 1);
assert.equal(report.completeRate, 1);
if (!live.length) assert.equal(requests.filter(r => r.correction).length, 2);
