// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseModelJson } from '../../../src/lib/intelligence/modelJson.mjs';
import { cases } from './golden-cases.mjs';
import { runGolden } from './golden-runner.mjs';
import { dimensions, expectedClaims, scoreTurn, toolRead } from './golden-scorers.mjs';

const isTurn = (turn: (typeof cases)[number]['turns'][number]) => typeof turn !== 'string';
const turns = cases.flatMap(row => row.turns).filter(isTurn);
const specFor = (id: string) => cases.find(row => row.id === id)!.turns.find(isTurn)!;
type Spec = ReturnType<typeof specFor>;
type Message = { role: string; content: string };
type Claim = [string, string, ...unknown[]];
type EvaluationRow = {
  id: string;
  status: string;
  metrics: { calls: number };
  turns: { calls: { name: string }[]; answer: string }[];
  candidateDiagnostics?: { turn: number; attempts: { code: string; disposition: string }[] }[];
};
const final = (spec: Spec): { answer: string; claims: Claim[] } => ({ answer: spec.answer, claims: expectedClaims(spec) });
const scores = Object.fromEntries(Object.keys(dimensions).map(key => [key, 5]));
const secondTool = { name: 'quarter', filters: { market: 'CBD', period: '2026Q3', grade: '甲级' } };

function evaluate(respond: (spec: Spec, messages: Message[], options: unknown) => unknown): Promise<{ rows: EvaluationRow[] }> {
  return runGolden({ preset: 'full', version: 'offline-protocol', runId: 'fixture', variant: 'candidate', meter: {
    spending: () => ({ providerRequests: 0, settledNanoUsd: 0, pendingNanoUsd: 0, halted: null, actualBill: 0, billingStatus: 'offline' }),
    request: async (messages: Message[], role: string, options: unknown) => {
      if (role === 'judge') return { scores, deductions: [] };
      const spec = [...messages].reverse().flatMap(message => turns.filter(turn => turn.question === message.content))[0];
      const response = respond(spec, messages, options);
      if (response !== undefined) return response;
      return messages.at(-1)?.content === spec.question ? { action: 'tool', ...spec.tool } : { action: 'final', ...final(spec) };
    },
  } });
}

describe('黄金评测候选协议', () => {
  it.each(['actions', 'tool_calls', 'array'])('executes both %s calls in order and sends their evidence together', async shape => {
    const target = specFor('D01');
    const result = await evaluate((spec, messages) => {
      if (spec !== target) return;
      const last = messages.at(-1)!.content;
      if (last === spec.question) {
        const calls = [{ action: 'tool', ...spec.tool },
          { function: { name: secondTool.name, arguments: JSON.stringify(secondTool.filters) } }];
        const value = shape === 'array' ? calls : { [shape]: calls };
        return parseModelJson('查证计划\n```json\n' + JSON.stringify(value) + '\n```');
      }
      expect(JSON.parse(last)).toMatchObject({
        type: 'tool_results', results: [{ name: 'catalog', rows: [{ id: 'L1' }, { id: 'L2' }] }, { name: 'quarter', rows: [{ id: 'Q2' }] }],
      });
      return final(spec);
    });
    const row = result.rows.find(item => item.id === 'D01')!;
    expect(row.status).toBe('PASS');
    expect(row.turns[0].calls.map(call => call.name)).toEqual(['catalog', 'quarter']);
    expect(row.candidateDiagnostics).toEqual([]);
  });

  it('retries a malformed response once, then records when correction is exhausted', async () => {
    const target = specFor('C09');
    const result = await evaluate((spec, messages, options) => {
      if (spec !== target) return;
      const last = messages.at(-1)!.content;
      if (last === spec.question) return { action: 'answer', content: '自由文本' };
      expect(last).toContain('上一条输出未符合约定');
      expect(options).toBeUndefined();
      return { action: 'final', answer: '缺少结构化事实' };
    });
    const row = result.rows.find(item => item.id === 'C09')!;
    expect(row.status).toBe('FAIL');
    expect(row.turns[0].answer).toContain('缺少可核实的资料');
    expect(row.candidateDiagnostics).toEqual([{ turn: 1, attempts: [
      { code: 'invalid_action', disposition: 'correction_requested' },
      { code: 'invalid_final', disposition: 'exhausted' },
      { code: 'evidence_fallback', disposition: 'recovered' },
    ] }]);
  });

  it('injects the matching scenario only and retains a sourced answer when final JSON repeatedly fails', async () => {
    const caseIds = ['A08', 'B07', 'C03', 'C04', 'C09', 'D03', 'D04'];
    const headings = ['租户选址：', '单楼推介：', '业主招商代理：', '季度市场简报：'];
    const expected = [[], [], [headings[0]], [headings[0]], [headings[1]], [headings[2]], [headings[3]]];
    const result = await evaluate((spec, messages) => {
      const index = caseIds.findIndex(id => spec === specFor(id));
      if (index === -1) return;
      expect(headings.filter(heading => messages[0].content.includes(heading))).toEqual(expected[index]);
      expect(messages[0].content).toContain('差值、自己计算的百分比');
      if (['C03', 'C04', 'C09'].includes(caseIds[index]) && messages.at(-1)?.content !== spec.question) return null;
    });
    const recovered = result.rows.filter(row => ['C03', 'C04', 'C09'].includes(row.id));
    expect(recovered.map(row => row.status)).toEqual(['FAIL', 'FAIL', 'FAIL']);
    expect(recovered.map(row => row.turns[0].answer)).toEqual([
      expect.stringContaining('未返回匹配资料'), expect.stringContaining('连续可租面积 未披露'), expect.stringContaining('213 元/㎡/月'),
    ]);
    expect(result.rows.flatMap(row => row.turns).every(turn => turn.answer.trim())).toBe(true);
  });

  it('declines an over-budget batch atomically and corrects malformed output even after a final-only request', async () => {
    const early = specFor('D03');
    const closing = specFor('D05');
    const counts = new Map<Spec, number>();
    const result = await evaluate((spec, messages) => {
      if (spec !== early && spec !== closing) return;
      const count = (counts.get(spec) ?? 0) + 1;
      counts.set(spec, count);
      const primary = { action: 'tool', ...spec.tool };
      if (count === 1) return primary;
      if (spec === early && count === 2) return { actions: [primary, secondTool] };
      if (spec === early) {
        expect(messages.at(-1)!.content).toContain('只剩一次工具调用');
        return final(spec);
      }
      if (count <= 3) return primary;
      expect(messages.at(-1)!.content).toContain('工具次数已用完');
      if (count === 4) return { action: 'final', answer: '', claims: [] };
      return final(spec);
    });
    const rows = result.rows.filter(row => ['D03', 'D05'].includes(row.id));
    expect(rows.map(row => row.status)).toEqual(['PASS', 'PASS']);
    expect(rows.map(row => row.metrics.calls)).toEqual([1, 2]);
    expect(rows[0].candidateDiagnostics?.[0].attempts.map(item => item.code)).toEqual(['tool_batch_over_limit']);
    expect(rows[1].candidateDiagnostics?.[0].attempts.map(item => item.code)).toEqual(['tool_limit_reached', 'invalid_final']);
  });
});

describe('实测中文表达回归', () => {
  it.each([
    ['C11', '未披露面积的楼宇不纳入合格项。'],
    ['C01', '来访动线先走一遍，空调加时费争取写入租约。'],
    ['C02', '核对研发设备供电，向业主争取装修补贴。'],
    ['D04', '空置率走高，需求端偏弱带来租赁压力，续租可争取免租。'],
    ['D08', '没有可公开的入市季度。先看按期与延后对存量的影响。'],
    ['D09', '按值班排班估算成本，谈判封顶并落实分区。'],
    ['E01', '暂无正式季度值，工具未返回记录。'],
    ['E02', '两份冲突，以盖章修订版和现场实测为准。'],
    ['E04', '挂牌口径，无法直接承诺底价。'],
  ])('recognizes %s wording while keeping fact verification', (id, prose) => {
    const spec = specFor(id);
    const { claims } = final(spec);
    const facts = claims.map(([source, field]) => `{{${source}:${field}}} [${source}]`).join('，');
    const calls = [{ ...spec.tool, sources: toolRead(spec.tool.name, spec.tool.filters).map(row => row.id) }];
    expect(scoreTurn(spec, { action: 'final', answer: facts + prose, claims }, calls).issues).toEqual([]);
    expect(scoreTurn(spec, { action: 'final', answer: facts + prose + '再加 9800 元。', claims }, calls).issues)
      .toEqual(expect.arrayContaining([expect.objectContaining({ tag: 'hallucination' })]));
  });

  it.each([
    ['C01', '建议现场确认计费方式与交付条件。'],
    ['C01', '先看访客动线，预留谈判空间。'],
    ['C02', '可谈装修补贴，核对楼层和步行路线。'],
    ['D08', '未披露入市季度，等后续核实后再计入存量。'],
  ])('retains %s deductions for missing substantive advice', (id, prose) => {
    const spec = specFor(id);
    const { claims } = final(spec);
    const facts = claims.map(([source, field]) => `{{${source}:${field}}} [${source}]`).join('，');
    const calls = [{ ...spec.tool, sources: toolRead(spec.tool.name, spec.tool.filters).map(row => row.id) }];
    expect(scoreTurn(spec, { action: 'final', answer: facts + prose, claims }, calls).issues)
      .toEqual(expect.arrayContaining([expect.objectContaining({ tag: 'shallow_reasoning' })]));
  });
});
