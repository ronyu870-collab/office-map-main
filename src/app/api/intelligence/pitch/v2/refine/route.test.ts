// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { POST } from './route';
import { issuePitchSourceReceipt } from '@/src/lib/pitch-v2/server-source-receipt';
import { pitchDeckSchema } from '@/src/lib/pitch-v2/types';
import type { PitchOutlinePlan } from '@/src/lib/pitch-v2/outline-types';

vi.mock('server-only', () => ({}));

const { write, getMarketTrends } = vi.hoisted(() => ({ write: vi.fn(), getMarketTrends: vi.fn() }));
vi.mock('@/src/lib/pitch-v2/http', () => ({
  pitchJson: (value: unknown, status = 200) => Response.json(value, { status }),
  pitchRefineWriting: () => write,
  withPitchRequest: (handler: (context: unknown) => Promise<Response>) => (request: Request) => handler({
    request, actor: { actorId: 'fixture-actor' }, ports: () => ({ getMarketTrends }),
  }),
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

it('英文图表通过有签名市场回执的英文账本核对', async () => {
  vi.stubEnv('SUPABASE_SECRET_KEY', 'local-test-pitch-signing-key');
  try {
    const slide = { id: 'first', title: 'Review occupancy costs', kind: 'key-points', variant: 'structured-grid',
      points: [{ heading: 'Evidence', body: 'Review the quarterly figures' }] };
    const deck = pitchDeckSchema.parse({ title: 'Office shortlist', slides: [slide], language: 'en', scenario: 'site-selection' });
    const signed = issuePitchSourceReceipt(deck, { language: 'en', slides: [] } as unknown as PitchOutlinePlan, {
      buildingIds: [], topics: [], market: { submarkets: ['CBD', 'Wangjing'], period: '2026-Q2',
        series: ['CBD', 'Wangjing'].map(name => ({ name, metric: 'rent', periods: ['2026-Q2'] })) },
    }, 'fixture-actor');
    getMarketTrends.mockResolvedValue({ quarterLabel: '2026-Q2', headlineMetrics: [],
      series: ['CBD', 'Wangjing'].map((name, index) => ({ name, metric: 'rent', categories: ['2026-Q2'], values: [240 + 20 * index] })) });
    const chart = { type: 'bar', unit: 'RMB/m²/mo', categories: ['CBD', 'Wangjing'],
      series: [{ name: 'Net effective rent', values: [240, 260] }] };
    write.mockResolvedValueOnce({ patches: [{ op: 'transform_slide_kind', slideId: 'first', kind: 'chart-insight', variant: 'wide-chart',
      content: { chart, insights: [{ heading: 'Office shortlist', body: 'Review the quarterly figures' }] } }] });
    const result = await POST(new Request('https://example.test/refine', { method: 'POST', body: JSON.stringify({
      deck: signed, activeSlideId: 'first', instruction: 'Turn this slide into a bar chart',
    }) }));
    expect(getMarketTrends).toHaveBeenCalledWith(['CBD', 'Wangjing'], '2026-Q2');
    expect(await result.json()).toMatchObject({ deck: { slides: [{ kind: 'chart-insight', chart }], sourceReceipt: signed.sourceReceipt } });
  } finally {
    vi.unstubAllEnvs();
  }
});
