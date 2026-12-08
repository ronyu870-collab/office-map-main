// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { POST } from './route';

const write = vi.hoisted(() => vi.fn());
vi.mock('@/src/lib/pitch-v2/http', () => ({
  pitchJson: (value: unknown, status = 200) => Response.json(value, { status }),
  pitchRefineWriting: () => write,
  withPitchRequest: (handler: (context: { request: Request }) => Promise<Response>) => (request: Request) => handler({ request }),
}));

it('中止 HTTP 请求时取消写作并返回原改稿失败状态', async () => {
  const controller = new AbortController();
  const slide = { id: 'first', title: '经营进展', kind: 'key-points', variant: 'structured-grid',
    points: [{ heading: '验收', body: '先复核交付结果。' }] };
  let begin: (signal: AbortSignal) => void = () => {};
  const started = new Promise<AbortSignal>(resolve => { begin = resolve; });
  write.mockImplementationOnce(({ signal }: { signal: AbortSignal }) => new Promise(() => begin(signal)));
  const result = POST(new Request('https://example.test/refine', {
    method: 'POST', signal: controller.signal,
    body: JSON.stringify({ deck: { title: '经营汇报', slides: [slide] },
      activeSlideId: slide.id, instruction: '改成管理层口吻' }),
  }));
  const signal = await started;
  controller.abort();
  expect(signal.aborted).toBe(true);
  expect((await result).status).toBe(499);
});
