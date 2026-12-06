// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { looksLikePreToolNarration, suppressPreToolNarration } from './streamFilter';

type TestChunk =
  | { type: 'start-step' }
  | { type: 'text-start'; id: string }
  | { type: 'text-delta'; id: string; text: string }
  | { type: 'text-end'; id: string }
  | { type: 'tool-input-start'; id: string; toolName: string }
  | { type: 'finish-step' };

function streamFrom(chunks: TestChunk[]) {
  return new ReadableStream<TestChunk>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

async function collect(stream: ReadableStream<TestChunk>) {
  const result: TestChunk[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    result.push(value);
  }
  return result;
}

describe('suppressPreToolNarration', () => {
  it('detects common Chinese and English pre-tool narration prefixes without matching regular conclusions', () => {
    expect(looksLikePreToolNarration("I'll pull the CBD rent trend.")).toBe(true);
    expect(looksLikePreToolNarration('我先核实这三个商圈的最新正式季度覆盖情况。')).toBe(true);
    expect(looksLikePreToolNarration('我会先获取望京甲级办公楼候选。')).toBe(true);
    expect(looksLikePreToolNarration('租金和空置率应结合供需观察。')).toBe(false);
    expect(looksLikePreToolNarration('**核心判断：金融街租金最高。**')).toBe(false);
  });

  it('drops Chinese and English transition narration emitted before tool calls across multiple steps', async () => {
    const chunks: TestChunk[] = [
      { type: 'start-step' },
      { type: 'text-start', id: 't1' },
      { type: 'text-delta', id: 't1', text: "I'll pull the CBD rent trend." },
      { type: 'text-end', id: 't1' },
      { type: 'tool-input-start', id: 'call-1', toolName: 'query_market_trend' },
      { type: 'finish-step' },
      { type: 'start-step' },
      { type: 'text-start', id: 't2' },
      { type: 'text-delta', id: 't2', text: '我先核实一下望京的成交情况。' },
      { type: 'text-end', id: 't2' },
      { type: 'tool-input-start', id: 'call-2', toolName: 'query_transaction_summary' },
      { type: 'finish-step' },
      { type: 'start-step' },
      { type: 'text-start', id: 't3' },
      { type: 'text-delta', id: 't3', text: '**核心判断**：望京租金具备优势。' },
      { type: 'text-end', id: 't3' },
      { type: 'finish-step' },
    ];
    const output = await collect(suppressPreToolNarration(streamFrom(chunks)));
    const texts = output.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text);
    expect(texts).toEqual(['**核心判断**：望京租金具备优势。']);
    expect(output.filter(chunk => chunk.type === 'tool-input-start')).toHaveLength(2);
  });

  it('flushes a paused regular answer promptly so client cancellation remains responsive', async () => {
    let push!: (chunk: TestChunk) => void;
    let finish!: () => void;
    const source = new ReadableStream<TestChunk>({
      start(controller) {
        push = chunk => controller.enqueue(chunk);
        finish = () => controller.close();
      },
    });
    const reader = suppressPreToolNarration(source, 30).getReader();
    push({ type: 'start-step' });
    push({ type: 'text-start', id: 'cancel-1' });
    push({ type: 'text-delta', id: 'cancel-1', text: '租金和空置率应结合' });

    const first = await reader.read();
    const second = await reader.read();
    const third = await reader.read();
    expect([first.value, second.value, third.value]).toEqual([
      { type: 'start-step' },
      { type: 'text-start', id: 'cancel-1' },
      { type: 'text-delta', id: 'cancel-1', text: '租金和空置率应结合' },
    ]);

    finish();
    await reader.cancel();
  });

  it('drops trailing text-end emitted after tool-input-start by openai-compatible streams without breaking reused ids', async () => {
    const chunks: TestChunk[] = [
      { type: 'start-step' },
      { type: 'text-start', id: 'txt-0' },
      { type: 'text-delta', id: 'txt-0', text: '我会先核对望京商圈数据。' },
      { type: 'tool-input-start', id: 'call-0', toolName: 'query_market_metrics' },
      { type: 'tool-input-start', id: 'call-1', toolName: 'query_transaction_summary' },
      { type: 'text-end', id: 'txt-0' },
      { type: 'finish-step' },
      { type: 'start-step' },
      { type: 'text-start', id: 'txt-0' },
      { type: 'text-delta', id: 'txt-0', text: '**核心判断**：望京适合科技企业选址。' },
      { type: 'text-end', id: 'txt-0' },
      { type: 'finish-step' },
    ];
    const output = await collect(suppressPreToolNarration(streamFrom(chunks)));
    expect(output.filter(chunk => chunk.type === 'text-start')).toHaveLength(1);
    expect(output.filter(chunk => chunk.type === 'text-end')).toHaveLength(1);
    expect(output.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text)).toEqual([
      '**核心判断**：望京适合科技企业选址。',
    ]);
  });
});
