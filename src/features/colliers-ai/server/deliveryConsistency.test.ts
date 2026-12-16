import { expect, it } from 'vitest';
import { checkDeliveryConsistency, cleanEnglishAnswer, stripEnglishAnswerComments } from './deliveryConsistency';

it('checks cited sources against those disclosed for this answer', () => {
  const evidence = { sources: ['季度指标库'] };
  expect(checkDeliveryConsistency('空置率回落。', evidence)).toEqual(['missing_source']);
  expect(checkDeliveryConsistency('空置率回落〔季度指标库〕〔旧报告〕。', evidence)).toEqual(['unknown_source']);
  expect(checkDeliveryConsistency('空置率回落〔季度指标库〕。', evidence)).toEqual([]);
  expect(checkDeliveryConsistency('你好。', { sources: [] })).toEqual([]);
});

it('requires permission and conflict boundaries when the tool reports them', () => {
  const evidence = { sources: [], conflicting: true, permissionDenied: true };
  expect(checkDeliveryConsistency('数值已确认。', evidence)).toEqual(['missing_permission_boundary', 'missing_conflict_boundary']);
  expect(checkDeliveryConsistency('资料口径不一致，需向物业核实。部分明细当前权限无法查看。', evidence)).toEqual([]);
});

it('strips hidden comments even when both delimiters span streamed deltas', async () => {
  const fragments = ['Sources 〔Lease Cost Estimate〕\n\nSubject: CBD Shortlist<', '!-', '- 〔租期成本试算〕',
    '\n<!-- verified', '-', '-', '>\nDear Alex,\nCNY 99,687.60 in savings.<!-- 未完成'];
  const tool = { type: 'tool-result', output: { original: '中文来源原件' } };
  const input = [
    { type: 'text-start', id: 'answer' },
    ...fragments.map(text => ({ type: 'text-delta', id: 'answer', text })),
    { type: 'text-end', id: 'answer' },
    tool,
  ];
  const stream = new ReadableStream<(typeof input)[number]>({ start(controller) {
    for (const part of input) controller.enqueue(part);
    controller.close();
  } });
  const reader = stripEnglishAnswerComments(stream).getReader();
  const output: typeof input = [];
  for (let part = await reader.read(); !part.done; part = await reader.read()) output.push(part.value);
  const answer = output.flatMap(part => part.type === 'text-delta' && 'text' in part ? [part.text] : []).join('');
  expect(answer).toBe('Sources 〔Lease Cost Estimate〕\n\nSubject: CBD Shortlist\nDear Alex,\nCNY 99,687.60 in savings.');
  expect(output.at(-1)).toEqual(tool);
  expect(cleanEnglishAnswer(fragments.join(''))).toBe(answer);
  expect(checkDeliveryConsistency(answer, { sources: ['Lease Cost Estimate'] })).toEqual([]);
  expect(cleanEnglishAnswer('Observed <!--来源--!>savings <')).toBe('Observed savings <');
});
