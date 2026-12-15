// @vitest-environment node
import JSZip from 'jszip';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import { readPitchBriefDocument } from '../brief-files';
import { documentIntakeSummary, markdownSource } from '../markdown-deck';
import { exportPitchV2Pdf } from '../export-pdf';
import { exportPitchV2Pptx } from '../export-pptx';
import { checkPitchBeforeSend } from '../executive-critic';
import { collectPitchGaps } from '../refine-gaps';
import { keepPitchAmountsTogether, wrapPitchParagraph } from '../text-layout';
import { generateDeckFromOutline } from '../generator';
import { refinePitchDeck } from '../refine';
import { pitchInterviewRequestSchema, runPitchInterview, type PitchInterviewRequest } from '../interview';
import { planPitchOutline, type PitchWritingPort } from '../planner';
import type { PitchDataPort } from '../server-data';
import { layoutPitchPage } from '../themes';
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

async function exports(deck: PitchDeck, checkPdfTokens?: (tokens: string[]) => void) {
  const [pdf, pptx] = await Promise.all([exportPitchV2Pdf(deck), exportPitchV2Pptx(deck)]);
  const zip = await JSZip.loadAsync(pptx);
  const extract = async (path: RegExp) => (await Promise.all(Object.keys(zip.files)
    .filter(name => path.test(name)).map(name => zip.file(name)!.async('string')))).join('\n');
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: pdf, useSystemFonts: false, useWorkerFetch: false });
  try {
    const document = await task.promise;
    const pages: string[] = [];
    const tokens: string[] = [];
    expect(document.numPages).toBe(deck.slides.length);
    for (let i = 1; i <= document.numPages; i++) {
      const page = await document.getPage(i);
      const content = await page.getTextContent();
      const textItems = content.items.flatMap(item => 'str' in item ? [item.str] : []);
      tokens.push(...textItems);
      pages.push(textItems.join(''));
    }
    checkPdfTokens?.(tokens);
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

    expect(write).toHaveBeenCalledWith(expect.objectContaining({ stage: 'document-enrich', batch: expect.objectContaining({ retry: 'fact_guard_rejected' }) }));
    expect(deck.generation).toMatchObject({ engineMode: 'ai', enriched: true, fallback: true, fallbackPageIds: [rule.id] });
    const protectedOriginal = original.slides.find(page => page.id === rule.id)!;
    const protectedAfter = deck.slides.find(page => page.id === rule.id)!;
    expect({ ...protectedAfter, speakerNotes: undefined }).toMatchObject({ ...protectedOriginal, speakerNotes: undefined,
      generationStatus: 'failed', failureMessage: expect.any(String) });
    expect(protectedAfter.speakerNotes).toContain('禁止未经审批的报销');
    expect(protectedAfter.speakerNotes).toContain('转场：接着看「整理审批记录」');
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
    expect(deck.generation).toMatchObject({ engineMode: 'structured', fallback: true, fallbackPageIds: [pageId] });
    expect(deck.slides).toMatchObject(original.slides);
    expect(deck.slides.find(page => page.id === pageId)).toMatchObject({ generationStatus: 'failed', failureMessage: expect.any(String) });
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
    const packet = write.mock.calls.map(([call]) => call.brief).join('\n');
    for (const term of terms) expect(packet).toContain(term);
    expect(packet).not.toContain('Internal machine example');
    expect(new Set(deck.slides.map(page => page.id)).size).toBe(deck.slides.length);
  });

  it('summarizes oversized combined attachments within the outline limit', async () => {
    const materials = Array.from({ length: 6 }, (_, document) => ({
      name: `批次${document + 1}.md`,
      text: [`# 手册批次${document + 1}`, ...Array.from({ length: 24 }, (_, page) =>
        `## 第${page + 1}节\n第${document + 1}批的验收记录由当班编制。`)].join('\n---\n'),
    }));
    const plan = await outline({ prompt: '合并这些手册做一份培训 PPT', intake: { answers: [], materials } });
    expect(plan.slides.length).toBeLessThanOrEqual(30);
    expect(plan.intake?.materials).toHaveLength(6);
    expect(plan.intake?.materials.at(-1)?.text).toContain('第6批的验收记录');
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

describe('remaining document audit cases', () => {
  it.each([
    ['行政活动预算', '## 会务采购\n- 会务场地租赁预算：人民币 18,500 元。\n- 茶歇预算：人民币 2,500 元。\n\n## 筹备安排\n签到台在二层大厅。', ['18,500', '2,500', '签到台']],
    ['校招培训经费', '## 校招活动场地租金\n- 校招活动场地租赁金额：人民币 48,500 元。\n- 校招活动场地需要无障碍通道。\n\n## 宣讲流程\n- 人事组先检查投影机。', ['48,500', '无障碍通道', '检查投影机']],
  ])('admits event venue budgets and requirements from %s alongside authored tenant rents', async (title, chapters, expected) => {
    const plan = await outline({ prompt: `# ${title}\n${chapters}\n\n## 写字楼方案\n- 办公选址租金预算：人民币 96,400 元。\n` });
    const write = vi.fn<PitchWritingPort>().mockResolvedValue({ pages: [] });
    await generateDeckFromOutline(plan, ports, { write });
    expect(write).toHaveBeenCalled();
    const brief = write.mock.calls.map(([call]) => call.brief).join('\n');
    for (const word of expected) expect(brief).toContain(word);
    expect(brief).toContain('96,400');
  });

  it.each([
    ['列表.md', '- 报到在东门\n- 下午演练\n- 值班主管核对名单', ['报到在东门', '下午演练', '值班主管核对名单']],
    ['下划线.md', '应急培训\n========\n\n集合要求\n--------\n北门黄色标志处集合', ['集合要求', '北门黄色标志处集合']],
    ['编号.md', '1. 检查物资\n2) 确认座位\n   记录空位\n3. 清点文件', ['检查物资', '确认座位', '清点文件']],
  ])('generates %s directly and keeps each entry in the slides and notes', async (name, text, words) => {
    const plan = await outline({ prompt: '把附件做成演示', intake: { answers: [], materials: [{ name, text }] }, documentMode: 'faithful' });
    const deck = await generateDeckFromOutline(plan, ports);
    const rendered = await exports(deck);
    for (const word of words) {
      expect(rendered.pdf).toContain(word);
      expect(rendered.slides).toContain(word);
      if (word !== '集合要求') expect(rendered.notes).toContain(word);
    }
  });

  it('applies the language and theme before pasted Markdown, with explicit selections taking precedence', async () => {
    const prompt = '请输出英文版，使用瑞士石板风格。\n\n# 安全演练\n## 集合地点\n北门黄色标志处集合。';
    const plan = await outline({ prompt, documentMode: 'faithful', themeId: undefined });
    expect(plan).toMatchObject({ language: 'en', themeId: 'swiss-slate' });
    const explicit = await outline({ prompt, language: 'zh', themeId: 'colliers-official' });
    expect(explicit).toMatchObject({ language: 'zh', themeId: 'colliers-official' });
    const deck = await generateDeckFromOutline(plan, ports, {
      write: async ({ brief }) => {
        const { pages } = JSON.parse(brief) as { pages: { pageId: string }[] };
        return { pages: pages.map(({ pageId }) => pageId === 'document-cover'
          ? { pageId, title: 'Safety drill', body: 'Safety drill' }
          : { pageId, title: 'Assembly point', body: 'Meet by the yellow sign at the north gate.' }) };
      },
    });
    expect(deck.title).toBe('Safety drill');
    expect(JSON.stringify(deck.slides)).not.toContain('请输出英文版');
  });

  it('marks a successful cover rewrite as partial when body pages are absent from the model response', async () => {
    const plan = await outline({ prompt: '# 消防演练\n## 撤离路线\n沿北门楼梯撤离。\n\n## 集合地点\n在停车区集合。\n\n## 现场点名\n培训组整理出席名单。' });
    const original = await generateDeckFromOutline({ ...plan, documentMode: 'faithful' }, ports);
    const deck = await generateDeckFromOutline(plan, ports, {
      write: async () => ({ pages: [{ pageId: 'document-cover', speakerNotes: '开场先介绍演练安排。' }] }),
    });
    expect(deck.generation).toMatchObject({ enriched: true, fallback: true });
    expect(deck.slides[0].speakerNotes).toContain('开场先介绍演练安排');
    expect(deck.slides.slice(1)).toMatchObject(original.slides.slice(1));
  });

  it('keeps both languages in faithful-mode slides, PDF, PPTX and notes', async () => {
    const plan = await outline({ language: 'bilingual', documentMode: 'faithful',
      prompt: '# 新员工消防培训\n## 应急流程\n听到警报后，从北门楼梯有序撤离。\n\n## 集合要求\n到楼外北侧停车区集合。' });
    const write = vi.fn<PitchWritingPort>().mockImplementation(async ({ brief }) => {
      const { pages } = JSON.parse(brief) as { pages: { pageId: string; title: string }[] };
      const copy: Record<string, [string, string]> = {
        新员工消防培训: ['Fire safety training', 'Fire safety training'],
        应急流程: ['Evacuation procedure', 'After the alarm, evacuate via the north staircase.'],
        集合要求: ['Assembly point', 'Gather in the north parking area outside.'],
      };
      return { pages: pages.map(({ pageId, title }) => ({ pageId, title: copy[title][0], body: copy[title][1] })) };
    });
    const deck = await generateDeckFromOutline(plan, ports, { write });
    expect(write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ stage: 'document-translation', language: 'en' }));
    expect(deck.generation?.fallback).toBeUndefined();
    const rendered = await exports(deck);
    for (const copy of Object.values(rendered)) {
      expect(copy).toContain('从北门楼梯有序撤离');
      expect(copy).toContain('evacuate via the north staircase');
      expect(copy).toContain('north parking area');
    }
    const offline = await generateDeckFromOutline(plan, ports);
    expect(offline.generation?.fallbackPageIds ?? []).toEqual([]);
    expect(offline.generation?.fallback).not.toBe(true);
    expect(JSON.stringify(offline.slides)).toContain('从北门楼梯有序撤离');
  });

  it('keeps signed amounts as one text run in a ten-column PDF and preserves the editable table value', async () => {
    const plan = await outline({ documentMode: 'faithful', prompt: `# 项目财务对照
## 合同明细表
| 项目 | 预算 | 到账 | 净额 | 审核 | 单位 | 期间 | 汇率 | 备注 | 源码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 机房验收 | 52,000 | 0 | -3,500.75 | 待核 | 元 | 四季度 | 3.1200 | 招采\\|应急 | 参照记录 RefXQ |
| 负荷检测 | 76,000 | 4,000 | 17,500 | 已核 | 元 | 八月 | 7.1000 | 完成确认 | 参照记录 RefYT |` });
    const deck = await generateDeckFromOutline(plan, ports);
    const comparison = deck.slides.findIndex(page => page.kind === 'comparison');
    const table = layoutPitchPage(deck, deck.slides[comparison], comparison).marks.find(mark => mark.kind === 'table');
    expect(table?.box.y).toBeLessThan(140);
    const rendered = await exports(deck, tokens => {
      for (const value of ['52,000', '-3,500.75', '3.1200']) expect(tokens.some(token => token.includes(value))).toBe(true);
    });
    expect(rendered.slides).toMatch(/<a:tc[ >][\s\S]*?-3,500\.75[\s\S]*?<\/a:tc>/);
  });

  it('compacts the original 52-rule list to five pages and retains all entries in editable speaker notes', async () => {
    const codes = Array.from({ length: 52 }, (_, i) => `Rule${String(i + 1).padStart(3, '0')}`);
    const rules = codes.map(code => `- 规则编号 ${code}：各负责人按清单检查，并由复核人确认异常项目。`).join('\n');
    const plan = await outline({ prompt: '请生成 5 页。\n\n# 数据治理制度\n## 执行条款\n' + rules, documentMode: 'faithful' });
    const deck = await generateDeckFromOutline(plan, ports);
    expect(deck.slides).toHaveLength(5);
    expect(deck.slides.filter(page => page.kind === 'agenda').flatMap(page => page.items).filter(item => item.title.includes('执行条款')).length).toBeLessThanOrEqual(1);
    const rendered = await exports(deck);
    expect(rendered.pdf).toContain('完整条目见演讲备注');
    expect(rendered.slides).toContain('Rule001');
    expect(rendered.notes.match(/Rule\d{3}/g)).toEqual(codes);
  });
});


describe('materials confirmation and preserved drafts', () => {
  const comparison = [
    '北京客户团队办公点评审',
    '', '请确认优先推进的办公点，给出应对方案。', '', '办公点对照',
    '| 方案 | 工位 | 24 个月费用 | 最早交付 |',
    '| --- | --- | --- | --- |',
    '| A | 132 | 413.20 | 2027-02-22 |',
    '| B | 148 | 406.80 | 2027-03-01 |',
    '| C | 156 | 379.20 | 2027-03-15 |',
    '', '分工与本次会后决策',
    '- 财务负责人：复核 24 个月的同口径费用。',
    '- 业务负责人：检查客户会议需求。',
    '', '交付条件与总价均获书面确认前，不得签订租赁合同或支付押金。',
  ].join('\n');

  it('recognizes plain sections, preserves rows and follow-up notes, and never queries unselected commercial sources', async () => {
    const fail = vi.fn(async () => { throw new Error('external source is unselected'); });
    const external = { searchBuildings: fail, getMarketTrends: fail, readAiReference: fail, readTopic: fail,
      searchBrochureHighlights: fail, readHandoff: fail } satisfies PitchDataPort;
    const parsed = markdownSource(comparison);
    expect(documentIntakeSummary(parsed)).toMatchObject({ chapterCount: 2, format: 'text',
      sections: [{ title: '北京客户团队办公点评审', chapters: ['办公点对照', '分工与本次会后决策'] }],
    });
    const interview = await runPitchInterview(pitchInterviewRequestSchema.parse({
      commercialSources: false, prompt: comparison,
      answers: [{ questionId: 'general-focus', optionIds: ['takeaways'] }],
    }), { ports: () => external });
    expect(interview).toMatchObject({ status: 'ready', questions: [], planInput: { scenario: 'general-business' } });
    const plan = await planPitchOutline(interview.planInput, external);
    const deck = await generateDeckFromOutline(plan, external, { write: async () => { throw new DOMException('Timeout', 'TimeoutError'); } });
    expect(deck.generation?.fallback).toBe(true);
    expect(deck.slides.find(slide => slide.kind === 'comparison')?.options.map(row => row.name)).toEqual(['A', 'B', 'C']);
    expect(deck.slides.map(slide => slide.speakerNotes).join(' ')).toContain('不得签订租赁合同或支付押金');
    expect(JSON.stringify(deck)).not.toContain('待补充');
    expect(fail).not.toHaveBeenCalled();
  });

  it('keeps questions and emphasis from producing an empty title-only presentation', async () => {
    const interview = await runPitchInterview(pitchInterviewRequestSchema.parse({
      commercialSources: false, scenario: 'general-document', prompt: '# 新员工首月入职',
      skip: true, answers: [{ questionId: 'general-focus', optionIds: ['takeaways'] }],
    }));
    expect(interview.planInput.intake?.answers).toEqual([{ id: 'general-focus', value: '核心要点' }]);
    await expect(planPitchOutline(interview.planInput, ports)).rejects.toThrow('PITCH_DOCUMENT_CONTENT_REQUIRED');
  });

  it('reports mixed PDF text and scanned pages instead of accepting an incomplete attachment', async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    pdf.addPage().drawText('Readable first page.', { font });
    const png = await pdf.embedPng('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jT2sAAAAASUVORK5CYII=');
    pdf.addPage().drawImage(png);
    const bytes = await pdf.save();
    await expect(readPitchBriefDocument(new File([new Uint8Array(bytes)], 'mixed.pdf')))
      .rejects.toThrow('PDF 第 2 页是扫描图像');
  });
});


describe('detailed documents', () => {
  const authored = [
    '# 文件交接指南',
    '供现场带教和主管确认交接。',
    '## 准备登记', '带教人提醒新员工出发前确认报到地点、到场时间和工位编号。', '行政准备到场指引，逐项复核办公设备清单及权限申请状态。', '资料入库前把工位编号录入共享表格，并在报到日前通知现场行政。', '如果现场会议室预订失败，行政把替代地点发给带教人与新人，随后确认到场指引已经更新。',
    '## 核验权限', '员工在个人账号开通后首次登录，检查内部工单和任务看板。', '未完成个人账号审批前，不得借用同事账号。', '发现账号异常时先记录工单编号、受影响任务和需要复核的权限范围。',
    '## 跟岗记录', '带教人示范一次如何确认需求，记录事项范围和验收证据。', '新员工复述任务安排，并确认遇到阻塞时的求助渠道。', '对于提前交付的练习，由带教人现场核对事项范围，将需要下一班同事处理的疑问逐条记录。',
    '## 交付检查', '主管查看新员工的小交付成果，提出可以立刻执行的改动。', '带教人记录更改内容并安排复核，反馈能否独立处理接下来的任务。', '交付物由主管核对存档路径，说明任务边界和后续维护需要谁接手。',
    '## 集中培训', '行政确认投屏和无障碍通道。会务预算 18,500 元。', '培训负责人安排小组练习，并确认可用工位及会议安排。', '培训议程发出后请带教人复核自己的协作时段，按需安排伙伴陪同参与场地和设备演练。',
    '## 异常处理', '缺席时由责任人约定补做时间，并同步更新首月交付记录。', '培训进度记录只用于安排后续支持，不得作为员工之间的公开排名。', '如果既定补做时间与业务窗口冲突，请当事人与主管重新安排，并注明可替代的观察任务。',
  ].join('\n\n');

  it('uses evidence for a detailed target and restores a legacy shell even when the writer times out', async () => {
    const plan = await outline({ prompt: authored, pageCount: 18, commercialSources: false,
      intake: { answers: [{ id: 'general-audience', value: '带教人和主管' }], materials: [] } });
    const detailed = await generateDeckFromOutline(plan, ports);
    expect(plan.slides).toHaveLength(18);
    expect(detailed.slides).toHaveLength(18);
    const [cover] = detailed.slides;
    const middle = detailed.slides.find(slide => slide.kind === 'freeform')!;
    const shell: PitchDeck = { ...detailed, slides: [cover,
      { ...middle, speakerNotes: undefined, sections: [{ heading: '核心要点', body: '—' }] }, detailed.slides.at(-1)!] };
    const documentWrite = vi.fn<PitchWritingPort>().mockRejectedValue(new DOMException('Timeout', 'TimeoutError'));
    const result = await refinePitchDeck({ deck: shell, activeSlideId: middle.id, instruction: '内容太少了', scope: 'deck',
      documentSource: { prompt: authored, pageCount: 18, intake: plan.intake } }, { documentWrite });
    expect(result.rejected).toBeUndefined();
    expect(result.deck.slides).toHaveLength(18);
    expect(result.deck.generation).toMatchObject({ fallback: true, targetPageCount: 18 });
    expect(documentWrite).toHaveBeenCalledWith(expect.objectContaining({ brief: expect.stringContaining('带教人和主管') }));
    const notes = result.deck.slides.map(slide => slide.speakerNotes ?? '');
    expect(notes.join(' ')).toContain('不得借用同事账号');
    expect(notes.join(' ')).toContain('补做时间');
    expect(shell.slides).toHaveLength(3);
  });

  it('keeps a shorter deck recoverable when the original is only a title', async () => {
    const plan = await outline({ prompt: first, documentMode: 'faithful' });
    const deck = await generateDeckFromOutline(plan, ports);
    const result = await refinePitchDeck({ deck, activeSlideId: deck.slides[0].id, scope: 'deck', instruction: '再详细些',
      documentSource: { prompt: '# 一个标题', pageCount: 18 } });
    expect(result).toMatchObject({ deck, rejected: true });
    expect(result.summary).toMatch(/当前.*目标 18 页.*返回需求/);
  });
});


describe('delivery craft', () => {
  it('uses the explicit cost unit, retains native values and speaks the table by row', async () => {
    const plan = await outline({ scenario: 'general-document', documentMode: 'faithful', prompt: [
      '# 租赁办公点评审', '金额单位为万元人民币。', '## 同口径比较', '',
      '月固定费包含租金和物业费；一次性投入包含基础装修和搬家费。24 个月合计 = 月固定费 × 24 + 一次性投入。可退押金、用电费及临时施工增项单列，待书面报价确认。', '',
      '| 方案 | 固定工位 | 步行至地铁 | 月固定费 | 一次性投入 | 24 个月合计 | 最早可交付 |',
      '| --- | --- | --- | --- | --- | --- | --- |', '| A | 132 | 6 分钟 | 14.80 | 58.00 | 413.20 | 2027-02-22 |',
      '| B | 148 | 8 分钟 | 13.95 | 72.00 | 406.80 | 2027-03-01 |', '',
      '影响结论的是交付日期与扩编余量。选址经办人须复核候选现场的通行条件和进场日期。', '',
      '## 分工与决策', '- 行政负责人：核对交付时间。', '- 业务负责人：确认客户会议窗口。', '',
      '本次会议只确认：是否先推进 B。',
    ].join('\n') });
    const deck = await generateDeckFromOutline(plan, ports);
    const table = deck.slides.find(slide => slide.kind === 'comparison')!;
    expect(table.sourceNote).toBe('金额单位：万元人民币');
    expect(table.speakerNotes).toContain('固定工位：132，步行至地铁：6 分钟，月固定费：14.80，一次性投入：58.00，24 个月合计：413.20');
    const tablePage = deck.slides.findIndex(page => page.id === table.id);
    expect(deck.slides.slice(tablePage - 1, tablePage + 2).map(page => page.title)).toEqual([
      '月固定费包含租金和物业费', '同口径比较', '影响结论的是交付日期与扩编余量',
    ]);
    expect(table.speakerNotes).toContain('依据：原稿「同口径比较」。');
    expect(table.speakerNotes).toContain('转场：接着看');
    expect(collectPitchGaps(deck)).toEqual([]);
    expect(checkPitchBeforeSend(deck)).toEqual([]);
    const roles = deck.slides.find(slide => slide.kind === 'team-roster')!;
    expect(roles.members.map(member => member.name)).toEqual(['行政负责人', '业务负责人']);
    expect(deck.slides.find(slide => slide.title.includes('执行说明'))?.kind).toBe('freeform');
    const stripped = { ...deck, slides: deck.slides.map(page => page.id === table.id ? { ...page, speakerNotes: undefined } : page) };
    expect(checkPitchBeforeSend(stripped)).toEqual([expect.objectContaining({ slideId: table.id, field: 'notes',
      message: expect.stringContaining('口播、依据和到下一页的转场') })]);
  });

  it('allows an explicit suggestion while rejecting an unmarked added claim', async () => {
    const plan = await outline({ prompt: '# 交付检查\n## 验收\n行政检查工位是否可用。' });
    const raw = await generateDeckFromOutline(plan, ports);
    const body = raw.slides.find(slide => slide.kind === 'freeform')!;
    const write = vi.fn<PitchWritingPort>().mockResolvedValue({ pages: [{ pageId: body.id, items: [
      { heading: '交付状态', body: '该流程已在各业务线落地。' },
      { heading: '建议复核', body: '建议在例会上复核现有执行安排。' },
    ] }] });
    const deck = await generateDeckFromOutline(plan, ports, { write });
    expect(JSON.stringify(deck)).toContain('建议在例会上复核现有执行安排');
    expect(JSON.stringify(deck)).not.toContain('该流程已在各业务线落地');
  });

  it('keeps grouped currency with its unit when the line wraps', () => {
    const text = '初始经费 1,280,500.00 元，审批后归档。';
    const lines = wrapPitchParagraph(text, 16.5, value => value.length);
    expect(lines.some(line => line.includes('1,280,500.00 元'))).toBe(true);
    expect(lines.some(line => line.startsWith('，'))).toBe(false);
    expect(keepPitchAmountsTogether(text)).toContain('1,280,500.00\u00a0元');
  });
});
