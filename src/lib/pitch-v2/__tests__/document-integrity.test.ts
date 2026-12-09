// @vitest-environment node
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { exportPitchV2Pdf } from '../export-pdf';
import { exportPitchV2Pptx } from '../export-pptx';
import { generateDeckFromOutline } from '../generator';
import { pitchInterviewRequestSchema, runPitchInterview, type PitchInterviewRequest } from '../interview';
import { planPitchOutline, type PitchWritingPort } from '../planner';
import type { PitchDataPort } from '../server-data';
import type { PitchDeck } from '../types';

const ports = {
  searchBuildings: vi.fn(), readHandoff: vi.fn(), getMarketTrends: vi.fn(), searchBrochureHighlights: vi.fn(),
  readAiReference: vi.fn(), readTopic: vi.fn(), readStacking: vi.fn(),
} satisfies PitchDataPort;

const policy = `# 审批规则
## 预算口径
- 采购预算：人民币 38,400 元。
- 禁止未经审批的报销。

## 操作要求
项目组每周整理审批记录。`;

const first = '# 新人培训\n## 新人手册\n新员工须完成客户案例演练。';
const second = '# 应急值班\n## 值班手册\n应急小组须完成园区电梯联动演练。';

async function outline(input: Partial<PitchInterviewRequest>) {
  const result = await runPitchInterview(pitchInterviewRequestSchema.parse({
    themeId: 'colliers-official', ...input,
  }), { ports: () => ports });
  expect(result.status).toBe('ready');
  expect(result.questions).toEqual([]);
  return planPitchOutline(result.planInput, ports);
}

async function exports(deck: PitchDeck) {
  const [pdf, pptx] = await Promise.all([exportPitchV2Pdf(deck), exportPitchV2Pptx(deck)]);
  const zip = await JSZip.loadAsync(pptx);
  const extract = async (path: RegExp) => (await Promise.all(Object.keys(zip.files)
    .filter(name => path.test(name)).map(name => zip.file(name)!.async('string')))).join('\n');
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: pdf, useSystemFonts: false, useWorkerFetch: false });
  try {
    const document = await task.promise;
    const pages: string[] = [];
    expect(document.numPages).toBe(deck.slides.length);
    for (let i = 1; i <= document.numPages; i++) {
      const page = await document.getPage(i);
      const content = await page.getTextContent();
      pages.push(content.items.flatMap(item => 'str' in item ? [item.str] : []).join(''));
    }
    return {
      pdf: pages.join('\n'),
      slides: await extract(/^ppt\/slides\/slide\d+\.xml$/),
      notes: await extract(/^ppt\/notesSlides\/notesSlide\d+\.xml$/),
    };
  } finally {
    await task.destroy();
  }
}

describe('document integrity through guided generation and export', () => {
  it('keeps the original reimbursement rule in the deck, PDF, PPTX and speaker notes', async () => {
    const plan = await outline({ prompt: policy });
    const rule = plan.slides.find(page => page.title === '预算口径')!;
    const operational = plan.slides.find(page => page.title === '操作要求')!;
    const write = vi.fn<PitchWritingPort>().mockResolvedValue({ pages: [
      { pageId: rule.id, title: '允许未经审批的报销', insight: '提交后直接报销', speakerNotes: '无需审批，可以直接报销。' },
      { pageId: operational.id, title: '整理审批记录', speakerNotes: '先交代整理流程，再说明资料如何交接。' },
    ] });
    const original = await generateDeckFromOutline({ ...plan, documentMode: 'faithful' }, ports);
    const deck = await generateDeckFromOutline(plan, ports, { write });

    expect(write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ stage: 'document-enrich' }));
    expect(deck.generation).toEqual({ engineMode: 'ai', enriched: true, fallback: true });
    expect(deck.slides.find(page => page.id === rule.id)).toEqual(original.slides.find(page => page.id === rule.id));
    expect(deck.slides.find(page => page.id === operational.id)).toMatchObject({
      title: '整理审批记录', speakerNotes: expect.stringContaining('先交代整理流程'),
    });

    const rendered = await exports(deck);
    for (const text of Object.values(rendered)) {
      expect(text).toContain('禁止未经审批的报销');
      expect(text).not.toMatch(/允许未经审批的报销|无需审批|提交后直接报销/);
    }
  });

  it.each([
    { title: '访客权限', first: '访客仅可在行政人员陪同下进入机房。', second: '未经批准不得借出工牌。',
      language: 'zh' as const, changes: ['进入机房无须陪同', '工牌可以交给访客', '陪同条件取消'] },
    { title: '物料申领', first: '物料申领需审批。', second: '核验单由库管留档。',
      language: 'zh' as const, changes: ['通过登记即可领用', '现场按需发放物料。', '先发放物料再登记。'] },
    { title: 'Access rules', first: 'Visitors must sign in before entering the archive.', second: 'Only employees may handle the register.',
      language: 'en' as const, changes: ['Visitors may enter directly', 'Visitors are allowed into the archive without signing in.', 'Sign-in is optional.'] },
    { title: 'Release status', first: 'The supplier portal has not opened.', second: 'The current plan keeps requests in the queue.',
      language: 'en' as const, changes: ['The portal is open', 'Requests are processed immediately.', 'The rollout is complete.'] },
  ])('keeps conditions, roles and status on $title even when the rewrite omits rule words', async ({ title, first, second, language, changes }) => {
    const plan = await outline({ prompt: `# ${title}\n## ${title}\n### Scope\n${first}\n### Notes\n${second}`, language });
    const pageId = plan.slides.find(page => page.kind === 'key-points' || page.kind === 'freeform')!.id;
    const original = await generateDeckFromOutline({ ...plan, documentMode: 'faithful' }, ports);
    const write = vi.fn<PitchWritingPort>().mockResolvedValue({ pages: [{
      pageId, title: changes[0], insight: changes[1], speakerNotes: changes[2],
      items: [{ sourceIndex: 0, heading: changes[0], body: changes[1] }, { heading: 'Reminder', body: changes[2] }],
    }] });
    const deck = await generateDeckFromOutline(plan, ports, { write });
    expect(deck.generation).toEqual({ engineMode: 'structured', fallback: true });
    expect(deck.slides).toEqual(original.slides);
  });

  it('rejects a new permission in a different section of the same policy', async () => {
    const plan = await outline({ prompt: policy });
    const pageId = plan.slides.find(page => page.title === '操作要求')!.id;
    const write = vi.fn<PitchWritingPort>().mockResolvedValue({ pages: [
      { pageId, title: '资料交接安排', insight: '未经审批可以报销', speakerNotes: '行政部允许无审批报销。' },
    ] });
    const deck = await generateDeckFromOutline(plan, ports, { write });
    expect(deck.slides.find(page => page.id === pageId)?.title).toBe('资料交接安排');
    expect(JSON.stringify(deck)).not.toMatch(/未经审批可以报销|允许无审批报销/);
    expect(deck.generation?.fallback).toBe(true);
  });

  it('uses both uploaded Markdown documents, in order, in the deck and both export formats', async () => {
    const plan = await outline({
      prompt: '合并两份附件，做一份培训PPT', documentMode: 'faithful',
      intake: { answers: [], materials: [{ name: '第一份.md', text: first }, { name: '第二份.md', text: second }] },
    });
    const deck = await generateDeckFromOutline(plan, ports);
    expect(deck.title).toBe('新人培训');
    expect(deck.slides.filter(page => page.speakerNotes?.includes('演练')).map(page => page.title))
      .toEqual(['新人手册', '值班手册']);
    expect(deck.slides.some(page => page.title === '应急值班')).toBe(true);
    const rendered = await exports(deck);
    for (const text of Object.values(rendered)) {
      expect(text).toContain('新员工须完成客户案例演练');
      expect(text).toContain('应急小组须完成园区电梯联动演练');
    }
  });

  it('keeps pasted and attached sections independent, including shared dates, front matter and manual breaks', async () => {
    const pasted = '# 项目培训\n## 执行排期\n- 2026-08-11：北区冷机停机\n- 2026-08-12：北区水泵检修';
    const attachment = '---\ntitle: 设备协同\n---\n\n这份资料用于补充跨区域协调。\n\n## 执行排期\n- 2026-08-11：南区负荷联调\n- 2026-08-12：南区控制柜更换';
    const manual = '# 环境管理\n---\n## 准备确认\n巡检员检查安全箱。\n---\n## 完成登记\n值班员提交设备记录。\n\n```txt\nInternal machine example';
    const plain = '主管核对会场排布。\n会务组确认无障碍路线。';
    const plan = await outline({
      prompt: pasted,
      intake: { answers: [], materials: [
        { name: 'pasted-copy.md', text: pasted }, { name: 'schedule.md', text: attachment },
        { name: 'manual.md', text: manual }, { name: '场地补充.txt', text: plain },
      ] },
    });
    const write = vi.fn<PitchWritingPort>().mockResolvedValue({ pages: [{
      pageId: 'document-cover', insight: '确认项目培训与资料的交接安排。',
    }] });
    const deck = await generateDeckFromOutline(plan, ports, { write });
    const notes = deck.slides.map(page => page.speakerNotes ?? '').join('\n');
    const terms = ['北区冷机停机', '补充跨区域协调', '南区负荷联调', '巡检员检查安全箱', '值班员提交设备记录', '会务组确认无障碍路线'];
    let prior = -1;
    for (const term of terms) {
      expect(notes.indexOf(term)).toBeGreaterThan(prior);
      prior = notes.indexOf(term);
    }
    expect(notes.match(/北区冷机停机/g)).toHaveLength(1);
    expect(notes).not.toContain('Internal machine example');
    expect(deck.slides.filter(page => page.kind === 'timeline')).toHaveLength(2);
    const packet = write.mock.calls[0][0].brief;
    for (const term of terms) expect(packet).toContain(term);
    expect(packet).not.toContain('Internal machine example');
    expect(new Set(deck.slides.map(page => page.id)).size).toBe(deck.slides.length);
  });

  it('fails explicitly when the combined attachments exceed page capacity', async () => {
    const materials = Array.from({ length: 6 }, (_, document) => ({
      name: `批次${document + 1}.md`,
      text: [`# 手册批次${document + 1}`, ...Array.from({ length: 24 }, (_, page) =>
        `## 第${page + 1}节\n第${document + 1}批的验收记录由当班编制。`)].join('\n---\n'),
    }));
    await expect(outline({ prompt: '合并这些手册做一份培训 PPT', intake: { answers: [], materials } }))
      .rejects.toThrow('PITCH_DOCUMENT_TOO_MANY_PAGES');
  });

  it('infers mixed document language from every attachment and keeps non-primary text before the first heading', async () => {
    const plan = await outline({
      prompt: 'Combine the documents into a training deck', documentMode: 'faithful',
      intake: { answers: [], materials: [
        { name: '说明.txt', text: '园区安全须知。' },
        { name: 'safety.md', text: '# Safety briefing\n## Meeting point\nAssemble at the west entrance.' },
        { name: '核验.md', text: '# 复查指引\n## 工牌核验\n在北门核对工牌。' },
      ] },
    });
    const deck = await generateDeckFromOutline(plan, ports);
    const notes = deck.slides.map(page => page.speakerNotes ?? '').join('\n');
    expect(deck.title).toBe('Safety briefing');
    expect(notes).toMatch(/园区安全须知[\s\S]+Assemble at the west entrance[\s\S]+在北门核对工牌/);
    expect(notes).not.toContain('To translate from Chinese source');
  });
});
