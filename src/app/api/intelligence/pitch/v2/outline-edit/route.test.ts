// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

const { write } = vi.hoisted(() => ({ write: vi.fn() }));
vi.mock('@/src/lib/pitch-v2/http', () => ({
  pitchJson: (body: unknown, status = 200) => Response.json(body, { status }),
  pitchOutlineEditing: write,
  withPitchRequest: (handler: (context: { request: Request }) => Promise<Response>) => (request: Request) => handler({ request }),
}));

import { POST } from './route';

const source = { id: 'source', kind: 'freeform', variant: 'two-column-story', title: '正式原页', purpose: '保密原文', handoffEvidence: true };
const intro = { id: 'intro', kind: 'cover', variant: 'colliers-editorial', title: '项目复盘', purpose: '核对交付' };
const details = { id: 'review', kind: 'key-points', variant: 'structured-grid', title: '交付过程', purpose: '按阶段确认待办' };
const chapter = { id: 'chapter', kind: 'chapter-divider', variant: 'colliers-light', title: '交付章节', purpose: '说明交付顺序' };
const input = { scenario: 'project-review', slides: [intro, chapter, details, source] };
function post(instruction: string, changes: object = {}) {
  return POST(new Request('https://example.test/api/intelligence/pitch/v2/outline-edit', {
    method: 'POST', body: JSON.stringify({ ...input, instruction, ...changes }),
  }));
}

describe('one-line outline editing', () => {
  it('can resize, move a chapter, change a layout and add a page without sending source copy to the model', async () => {
    write.mockResolvedValueOnce({ pages: [{ page: 2 }, { page: 1 }, { page: 3, kind: 'process-flow', variant: 'stage-sequence' },
      { kind: 'chapter-divider', variant: 'colliers-light', title: '后续安排', purpose: '汇总后续待办' }, { page: 4 }] });
    const response = await post('控到五页，第一章提前，补一章后续安排，交付改流程图');
    expect(response.status).toBe(200);
    const { slides } = await response.json();
    expect(slides.map((page: { kind: string }) => page.kind)).toEqual(['chapter-divider', 'cover', 'process-flow', 'chapter-divider', 'freeform']);
    expect(slides.at(-1)).toEqual(source);
    const brief = JSON.parse(write.mock.lastCall?.[1]);
    expect(brief.pages.at(-1)).toEqual({ page: 4, locked: true });
    expect(brief.target).toBe(5);
    expect(JSON.stringify(brief)).not.toContain(source.purpose);
  });

  it.each([
    [{ page: 1 }, { page: 2 }, { page: 3 }],
    [{ page: 1 }, { page: 2 }, { page: 4, title: '伪造原页' }],
    [{ page: 1 }, { page: 2 }, { page: 3, title: '收入达到100万元' }, { page: 4 }],
  ])('rejects unsafe proposals and does not return a replacement outline %#', async (...pages) => {
    write.mockResolvedValueOnce({ pages });
    const response = await post('调整各章节标题');
    expect(response.status).toBe(422);
    expect(await response.json()).not.toHaveProperty('slides');
  });

  it('rejects any result that does not meet the requested page count', async () => {
    write.mockResolvedValueOnce({ pages: [{ page: 1 }, { page: 4 }] });
    expect((await post('压缩到3页')).status).toBe(422);
  });

  it('does not call the model for a withheld brief', async () => {
    const count = write.mock.calls.length;
    expect((await post('请重排大纲', { modelWithheld: true })).status).toBe(422);
    expect(write.mock.calls).toHaveLength(count);
  });
  it('splits and merges in one request, preserves a manual title and keeps a locked page at its original index', async () => {
    const locked = { ...source, locked: true };
    const manual = { ...details, title: '我确认的交付结论', manualTitle: true, sectionIds: ['source-1-2'] };
    write.mockResolvedValueOnce({ pages: [
      { page: 1 },
      { page: 3 },
      { page: 2, kind: 'freeform', variant: 'photo-notes', visualIntent: 'photo', title: '模型重写标题', from: [4] },
      { kind: 'process-flow', variant: 'stage-sequence', title: '串起交付与反馈', purpose: '核对先后顺序', from: [2] },
    ] });
    const response = await post('拆出流程页并合并补充说明，把第 2 页改成实景页，压到 4 页', {
      scenario: 'general-document', slides: [intro, manual, locked, chapter], lockedIds: [locked.id],
    });
    // Moving the locked page would change its absolute position.
    expect(response.status).toBe(422);
    write.mockResolvedValueOnce({ pages: [
      { page: 1 },
      { page: 2, kind: 'freeform', variant: 'photo-notes', visualIntent: 'photo', title: '模型重写标题', from: [4] },
      { page: 3 },
      { kind: 'process-flow', variant: 'stage-sequence', title: '串起交付与反馈', purpose: '核对先后顺序', from: [2] },
    ] });
    const good = await post('拆出流程页并合并补充说明，把第 2 页改成实景页，压到 4 页', {
      scenario: 'general-document', slides: [intro, manual, locked, chapter], lockedIds: [locked.id],
    });
    expect(good.status).toBe(200);
    const { slides } = await good.json();
    expect(slides[1]).toMatchObject({ id: manual.id, title: manual.title, manualTitle: true, visualIntent: 'photo' });
    expect(slides[2]).toEqual(locked);
    expect(slides[3]).toMatchObject({ kind: 'process-flow', sectionIds: ['source-1-2'] });
  });

});
