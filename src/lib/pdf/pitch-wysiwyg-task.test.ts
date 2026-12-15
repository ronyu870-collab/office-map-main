// @vitest-environment node
import { PDFDocument } from 'pdf-lib';
import { afterEach, expect, it, vi } from 'vitest';
import { pitchWysiwygPrint } from '@/trigger/wysiwyg-pdf';
import type { PitchDeck } from '@/src/lib/pitch-v2/types';
import * as printer from './wysiwygPdf';

const mock = vi.hoisted(() => ({ set: vi.fn(), flush: vi.fn() }));
vi.mock('@trigger.dev/sdk', () => ({
  schemaTask: (task: unknown) => task,
  queue: (task: unknown) => task,
  metadata: mock,
}));
afterEach(() => vi.restoreAllMocks());

it('renders a whole deck with a single background browser and reports confirmed page counts', async () => {
  mock.flush.mockResolvedValue(undefined);
  const print = vi.fn(async (html: string) => {
    const batch = await PDFDocument.create();
    const pages = html.match(/<article /g)?.length ?? 0;
    for (let i = 0; i < pages; i++) batch.addPage([960, 540]);
    return Buffer.from(await batch.save());
  });
  const browser = vi.spyOn(printer, 'withLocalChromePrinter').mockImplementation(render => render(print));
  const task = pitchWysiwygPrint as unknown as {
    id: string;
    maxDuration: number;
    run: (input: { deck: PitchDeck; edition: 'internal' }) => Promise<{ base64: string }>;
  };
  const deck: PitchDeck = {
    title: '年度回顾', themeId: 'swiss-slate', scenario: 'general-business',
    slides: Array.from({ length: 13 }, (_, i) => ({
      id: `report-${i}`, title: '年度回顾', kind: 'freeform', variant: 'two-column-story',
      sections: [{ heading: '年度计划', body: '回顾经营结果，明确下一年度工作计划。' }],
    })),
  };
  expect(task.maxDuration).toBeGreaterThan(60);
  const result = await task.run({ deck, edition: 'internal' });
  expect(browser).toHaveBeenCalledExactlyOnceWith(expect.any(Function), true);
  expect(print).toHaveBeenCalledTimes(2);
  expect(mock.set.mock.calls).toEqual([['completed', 0], ['completed', 12], ['completed', 13]]);
  const pdf = await PDFDocument.load(Buffer.from(result.base64, 'base64'));
  expect(pdf.getPageCount()).toBe(13);
  pdf.getPages().forEach(page => expect(page.getSize()).toEqual({ width: 960, height: 540 }));
});
