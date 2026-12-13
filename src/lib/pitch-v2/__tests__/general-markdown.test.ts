// @vitest-environment node
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import JSZip from 'jszip';
import { SaxesParser } from 'saxes';
import { describe, expect, it, vi } from 'vitest';
import { exportPitchV2Pdf } from '../export-pdf';
import { exportPitchV2Pptx } from '../export-pptx';
import { generateDeckFromOutline } from '../generator';
import { cleanPitchText } from '../intake';
import { runPitchInterview, pitchInterviewRequestSchema } from '../interview';
import { hasStructuredMarkdown, parseMarkdownDeck } from '../markdown-deck';
import { planPitchOutline, type PitchWritingPort } from '../planner';
import { refinePitchDeck, type PitchRefineWritingPort } from '../refine';
import { resolvePitchScenario } from '../scenarios';
import type { PitchDataPort } from '../server-data';
import { layoutPitchPage } from '../themes';
import type { PitchDeck } from '../types';
import { auditPitchDeck } from '../visual-audit';

const recruiting = `# 校园招聘方案
面向校招项目组的执行安排

## 招聘岗位
| 岗位分类 | 负责团队 | 岗位数 | 员工手机号 |
| --- | --- | ---: | --- |
| 技术 & 数据 | 技术组 | 12 | 13800138000 |
| 项目运营 | 运营组 | 8 | 13900139000 |

## 招聘排期
- 2026-03-12：发布简章
- 2026-04-08：校园宣讲
- 2026-05-20：集中面试

## 编制指标
- 技术岗：12 人
- 运营岗：8 人
- 签约率：85% 依据上年度校招记录

## 面试官分工
- 招聘组：简历筛选
- 技术组：技术评估
- 运营组：场景演练
- 联系方式：13700137000
- 微信号：recruit_private
- 微信账号：campus_contact_abc
- 身份证号：11010519491231002X
- 邮箱：recruit.person@example.test
<!-- 员工手机号 13600136000 -->

## 统一标准
> 所有面试使用同一套记录标准

## 经费说明
预算人民币 150,000 元，费用按实际发生记录。`;

const noOffice = /候选楼宇|楼宇对比|Building shortlist|13800138000|13900139000|13700137000|13600136000|recruit_private|campus_contact_abc|11010519491231002X|recruit\.person/i;
const makePorts = () => ({
  searchBuildings: vi.fn(), readHandoff: vi.fn(), getMarketTrends: vi.fn(), searchBrochureHighlights: vi.fn(),
  readAiReference: vi.fn(), readTopic: vi.fn(), readStacking: vi.fn(),
} satisfies PitchDataPort);

async function deckFrom(prompt: string) {
  const ports = makePorts();
  const plan = await planPitchOutline({ prompt, authoring: 'guided' }, ports);
  const deck = await generateDeckFromOutline(plan, ports);
  for (const read of Object.values(ports)) expect(read).not.toHaveBeenCalled();
  return deck;
}

async function verifyExports(deck: PitchDeck, name: string, extract: RegExp) {
  const [pdf, pptx] = await Promise.all([exportPitchV2Pdf(deck), exportPitchV2Pptx(deck)]);
  const output = process.env.PPT_STUDIO_ARTIFACT_DIR;
  if (output) {
    await mkdir(output, { recursive: true });
    await Promise.all([writeFile(join(output, name + '.pdf'), pdf), writeFile(join(output, name + '.pptx'), pptx)]);
  }
  const zip = await JSZip.loadAsync(pptx);
  const files = Object.keys(zip.files).filter(path => /\.(?:xml|rels)$/.test(path));
  expect(files.filter(path => /^ppt\/slides\/slide\d+\.xml$/.test(path))).toHaveLength(deck.slides.length);
  const xml = await Promise.all(files.map(async file => {
    const data = await zip.file(file)!.async('string');
    expect(() => new SaxesParser({ xmlns: true }).write(data).close(), file).not.toThrow();
    return data;
  }));
  expect(xml.join('')).not.toMatch(noOffice);
  const visible = xml.flatMap(data => [...data.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(match => match[1])).join(' ');
  expect(visible).toMatch(extract);
  if (deck.language === 'en') expect(visible).not.toMatch(/\p{Script=Han}/u);

  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: pdf, useSystemFonts: false, useWorkerFetch: false });
  try {
    const document = await task.promise;
    expect(document.numPages).toBe(deck.slides.length);
    const pages: string[] = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
      const page = await document.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const { items } = await page.getTextContent();
      const words = items.flatMap(item => 'str' in item && item.str.trim() ? [item] : []);
      expect(words.length).toBeGreaterThan(0);
      for (const word of words) {
        const [, , , , x, y] = word.transform;
        expect(x).toBeGreaterThanOrEqual(0);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(x + word.width).toBeLessThanOrEqual(viewport.width + 1);
        expect(y + word.height).toBeLessThanOrEqual(viewport.height + 1);
      }
      pages.push(words.map(word => word.str).join(' '));
    }
    const text = pages.join(' ');
    expect(text).not.toMatch(noOffice);
    expect(text).toMatch(extract);
    if (deck.language === 'en') expect(text).not.toMatch(/\p{Script=Han}/u);
    return { pptxPages: deck.slides.map((_, i) => xml[files.indexOf(`ppt/slides/slide${i + 1}.xml`)]), pdfPages: pages };
  } finally {
    await task.destroy();
  }
}

describe('general Markdown decks', () => {
  it.each(['微信账号', '微信帐号', '微信号码', '个人微信', '企业微信', 'wechat account', 'WeChat account number'])(
    'redacts the whole handle for %s in standalone fields and table columns', label => {
      const input = `## 校招流程\n${label}：campus_contact_abc\n\n| 岗位 | ${label} |\n| --- | --- |\n| 技术 | campus_contact_abc |\n\n请先阅读岗位说明`;
      const result = cleanPitchText(input);
      expect(result.redactedContact).toBe(true);
      expect(result.text).not.toContain('campus_contact_abc');
      expect(result.text).toContain('请先阅读岗位说明');
    });

  it('uses the uploaded source, preserves title and facts, and exports a real native table without exposing contact data', async () => {
    const ports = makePorts();
    const portFactory = vi.fn(() => ports);
    const writer = vi.fn();
    const interview = await runPitchInterview(pitchInterviewRequestSchema.parse({
      prompt: '按高力模板生成 PPT，预计 8 页', themeId: 'colliers-official',
      projectId: '33333333-3333-4333-8333-333333333333',
      intake: { materials: [{ name: '校招方案.md', text: recruiting }] },
    }), { ports: portFactory, write: writer });
    expect(interview).toMatchObject({ status: 'ready', prepared: true, questions: [], planInput: { scenario: 'general-document', pageCount: 8 } });
    expect(interview.planInput.projectId).toBeUndefined();
    expect(interview.notices.map(notice => notice.code)).toContain('document-structure');
    expect(JSON.stringify(interview.planInput)).not.toMatch(noOffice);
    const plan = await planPitchOutline(interview.planInput, ports);
    const deck = await generateDeckFromOutline(plan, ports);
    expect(portFactory).not.toHaveBeenCalled();
    expect(writer).not.toHaveBeenCalled();
    for (const read of Object.values(ports)) expect(read).not.toHaveBeenCalled();
    expect(deck.title).toBe('校园招聘方案');
    expect(deck.slides.map(slide => slide.variant), JSON.stringify(plan.intake)).toEqual([
      'colliers-editorial', 'colliers-agenda', 'matrix-table', 'milestone-track', 'hero-four-up', 'advisory-grid',
      'dark-quote-split', 'two-column-story', 'colliers-signature',
    ]);
    expect(deck.slides[0].subtitle).toBe('面向校招项目组的执行安排');
    expect(deck.slides[2]).toMatchObject({ rowHeading: '岗位分类', columns: [{ label: '负责团队' }, { label: '岗位数' }] });
    const marks = layoutPitchPage(deck, deck.slides[2], 2).marks;
    expect(marks).toContainEqual(expect.objectContaining({ kind: 'table', rows: [['技术 & 数据', '技术组', '12'], ['项目运营', '运营组', '8']] }));
    expect(JSON.stringify(deck)).not.toMatch(noOffice);
    expect(JSON.stringify(deck)).toMatch(/2026-03-12[\s\S]*150,000/);
    expect(auditPitchDeck(deck).filter(issue => /overflow/.test(issue.kind))).toEqual([]);
    await verifyExports(deck, 'general-recruiting', /岗位分类/);
  });

  it('splits a long section with a brand divider and varies repeated layouts', async () => {
    const input = '# 新员工手册\n## 课程安排\n' + ['准备', '入职', '实操', '复盘'].map(topic =>
      `### ${topic}\n${'了解课程内容并记录遇到的问题。'.repeat(9)}`).join('\n') + '\n## 后续\n课后请提交反馈';
    const deck = await deckFrom(input);
    expect(deck.slides.find(slide => slide.kind === 'chapter-divider')).toMatchObject({ title: '课程安排', variant: 'colliers-midnight' });
    const headings = deck.slides.map(slide => slide.title);
    expect(headings.indexOf('准备')).toBeLessThan(headings.indexOf('复盘'));
    expect(headings.indexOf('复盘')).toBeLessThan(headings.indexOf('后续'));
    expect(deck.slides.every((slide, index, pages) => index < 2 || !pages.slice(index - 2, index).every(item => item.variant === slide.variant))).toBe(true);
    expect(auditPitchDeck(deck).filter(issue => /overflow/.test(issue.kind))).toEqual([]);
  });

  it('keeps explicit separators, ignores fenced separators, and supports alternate heading depths', async () => {
    const input = '# 培训资料\n入门课程\n---\n## 第一模块\n### 活动一\n课堂演练\n### 活动二\n分组讨论\n***\n## 第二模块\n独立总结';
    const deck = await deckFrom(input);
    expect(deck.slides.map(slide => slide.title)).toEqual(['培训资料', '第一模块', '第二模块', '谢谢']);
    expect(hasStructuredMarkdown('说明\n```md\n# sample\n---\n```')).toBe(false);
    expect(parseMarkdownDeck('## 标题甲\n甲内容\n## 标题乙\n乙内容', 'zh').pages.map(page => page.title)).toEqual(['标题甲 · 标题乙']);
    expect(parseMarkdownDeck('# 培训\n### 开始\n甲\n### 结束\n乙', 'zh').pages.map(page => page.title)).toEqual(['开始', '结束']);
    expect(resolvePitchScenario(input, 'executive-report')).toBe('executive-report');
    expect(resolvePitchScenario('# 写字楼选址\n## 候选楼宇')).toBe('site-selection');
  });

  it('skips YAML metadata before choosing between heading pagination and explicit page breaks', async () => {
    const metadata = '---\ntitle: "校招执行手册"\nauthor: 编辑组\ntags:\n  - 校招\n---';
    const body = '## 网申安排\n先检查岗位说明\n## 面试安排\n再预约场地';
    const parsed = parseMarkdownDeck(`${metadata}\n${body}`, 'zh');
    expect(parsed).toMatchObject({ title: '校招执行手册', explicit: false });
    expect(parsed.pages.map(page => page.title)).toEqual(['网申安排 · 面试安排']);
    expect(parseMarkdownDeck(`${metadata}\n# 正式校招安排\n${body}`, 'zh').title).toBe('正式校招安排');
    expect(parseMarkdownDeck(`${metadata}\n${body.replace('## 面试', '---\n## 面试')}`, 'zh').explicit).toBe(true);
    const deck = await deckFrom(`${metadata}\n${body}`);
    expect(deck.slides.map(slide => slide.title)).toEqual(['校招执行手册', '网申安排 · 面试安排', '谢谢']);
    expect(JSON.stringify(deck)).not.toMatch(/author|编辑组|tags/);
  });

  it.each(['`', '~'])('ignores short and invalid closing %s fences and all enclosed headings and rules', marker => {
    const code = [marker.repeat(4) + 'md', marker.repeat(3), '---', '## 短围栏之后',
      marker.repeat(4) + ' still code', '## 带内容的围栏之后', '***',
      marker === '`' ? '~~~~' : '````', '## 另一种围栏之后', marker.repeat(5)].join('\n');
    expect(hasStructuredMarkdown(code)).toBe(false);
    const document = parseMarkdownDeck(`# 新员工培训\n## 准备\n阅读手册\n${code}\n## 签到\n核对名单`, 'zh');
    expect(document.explicit).toBe(false);
    expect(document.pages.map(page => page.title)).toEqual(['准备 · 签到']);
    expect(JSON.stringify(document)).not.toContain('围栏之后');
  });

  it('skips empty sections in heading and explicit pagination while retaining a section with a subsection', () => {
    const sections = '## 空章节\n<!-- 编辑备注 -->\n## 课程\n### 实操\n- 提交练习\n## 最后一个空章节';
    expect(parseMarkdownDeck('# 培训\n' + sections, 'zh').pages.map(page => page.title)).toEqual(['课程']);
    const explicit = sections.replaceAll('\n## ', '\n---\n## ');
    expect(parseMarkdownDeck('# 培训\n---\n' + explicit, 'zh').pages.map(page => page.title)).toEqual(['课程']);
  });

  it('exports every cell of a seven-row eight-column HR table across consecutive native table slides', async () => {
    const headers = ['岗位', '组别', '学历', '批次', '主管', '流程', '状态', '反馈'];
    const rows = Array.from({ length: 7 }, (_, row) => headers.map((_, col) => `HR${row + 1}C${col + 1}`));
    const table = [headers, headers.map(() => '---'), ...rows].map(row => '| ' + row.join(' | ') + ' |').join('\n');
    const source = '# 校招流程\n---\n## 岗位汇总\n' + table;
    const deck = await deckFrom(source);
    const tables = deck.slides.filter(slide => slide.kind === 'comparison');
    expect(tables.map(slide => slide.title)).toEqual(['岗位汇总（1/2）', '岗位汇总（2/2）']);
    expect(tables.map(slide => deck.slides.indexOf(slide))).toEqual([1, 2]);
    const expected = [rows.slice(0, 4), rows.slice(4)];
    tables.forEach((slide, index) => {
      const mark = layoutPitchPage(deck, slide, index + 1).marks.find(mark => mark.kind === 'table');
      expect(mark?.columns.map(column => column.label)).toEqual(headers);
      expect(mark?.rows).toEqual(expected[index]);
    });
    expect(auditPitchDeck(deck).filter(issue => /overflow/.test(issue.kind))).toEqual([]);
    const { pptxPages, pdfPages } = await verifyExports(deck, 'general-wide-hr-table', /HR7C8/);
    expected.forEach((body, index) => {
      const pptx = pptxPages[index + 1];
      const matrix = [...pptx.matchAll(/<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/g)].map(row =>
        [...row[1].matchAll(/<a:tc\b[^>]*>([\s\S]*?)<\/a:tc>/g)].map(cell =>
          [...cell[1].matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(text => text[1]).join('')));
      expect(matrix).toEqual([headers, ...body]);
      expect(pdfPages[index + 1].replace(/\s/g, '')).toContain([headers, ...body].flat().join(''));
    });
  });

  it('keeps all ten columns together when a table follows an ordinary heading', () => {
    const header = Array.from({ length: 10 }, (_, index) => `列${index + 1}`);
    const row = (cells: string[]) => '| ' + cells.join(' | ') + ' |';
    const parsed = parseMarkdownDeck(['# 招聘计划', '## 岗位表', row(header), row(header.map(() => '---')),
      row(header.map(value => value + '值'))].join('\n'), 'zh');
    expect(parsed.pages).toHaveLength(1);
    expect(parsed.pages[0].blocks[0]).toMatchObject({ headers: header, rows: [header.map(value => value + '值')] });
  });

  it.each([
    ['title', 'Acme University 背书'],
    ['title', 'Acme University'],
    ['title', '哈佛认证'],
    ['title', '权威背书'],
    ['sections.0.body', '获评行业优秀雇主'],
    ['sections.0.body', '与北大合作'],
  ])('rejects unsupported AI refinements of %s to %s', async (slot, copy) => {
    const deck = await deckFrom('# 校招安排\n## 关键事项\n- 招聘组：汇总简历\n- 面试组：确认场地');
    const page = deck.slides[1];
    const write = vi.fn<PitchRefineWritingPort>().mockResolvedValue({ [slot]: copy });
    const result = await refinePitchDeck({ deck, activeSlideId: page.id, scope: 'slide', instruction: '重写这页' }, { write });
    expect(write.mock.calls[0][0].slots.map(item => item.path)).toContain(slot);
    expect(result).toMatchObject({ rejected: true, deck, changes: [] });
  });

  it('allows an exact endorsement clause supplied as evidence for a slide rewrite', async () => {
    const deck = await deckFrom('# 校招安排\n## 关键事项\n- 招聘组：汇总简历\n- 面试组：确认场地');
    const write = vi.fn<PitchRefineWritingPort>().mockResolvedValue({ title: 'Acme University 背书' });
    const result = await refinePitchDeck({ deck, activeSlideId: deck.slides[1].id, scope: 'slide',
      instruction: '重写这页。补充材料：Acme University 背书。' }, { write });
    expect(result).toMatchObject({ mode: 'ai' });
    expect(result.deck.slides[1].title).toBe('Acme University 背书');
  });

  it('prioritizes recruiting over management reporting and treats an office building as an onboarding location', async () => {
    expect(resolvePitchScenario('部门招聘汇报')).toBe('general-document');
    const source = '# 校招执行方案\n## 入职安排\n北京办公楼入职报到，带齐材料\n## 培训安排\n部门介绍';
    expect(resolvePitchScenario(source)).toBe('general-document');
    expect(resolvePitchScenario('# 办公选址\n## 招聘扩员后需要租赁面积\n对比候选楼宇的报价与空置率')).toBe('site-selection');
    const recipe = pitchInterviewRequestSchema.parse({ prompt: '按高力模板生成 PPT', intake: { materials: [{ name: '报到.md', text: source }] } });
    const ports = vi.fn(makePorts);
    const interview = await runPitchInterview(recipe, { ports });
    expect(interview).toMatchObject({ status: 'ready', questions: [], planInput: { scenario: 'general-document' } });
    expect(ports).not.toHaveBeenCalled();
  });

  it('asks the three general questions once for an unstructured training topic', async () => {
    const portFactory = vi.fn(makePorts);
    const first = await runPitchInterview(pitchInterviewRequestSchema.parse({ prompt: '做一份新员工入职培训 PPT' }), { ports: portFactory });
    expect(first.planInput.scenario).toBe('general-document');
    expect(first.questions.map(question => question.id)).toEqual(['general-audience', 'general-focus', 'page-count']);
    const second = await runPitchInterview(pitchInterviewRequestSchema.parse({ prompt: first.planInput.prompt, round: 2 }), { ports: portFactory });
    expect(second).toMatchObject({ status: 'ready', questions: [] });
    expect(portFactory).not.toHaveBeenCalled();
  });

  it('automatically makes English source an English deck, including table and export labels', async () => {
    const deck = await deckFrom('# Campus recruiting\nA recruiting team briefing\n\n## Open roles\n| Career track | Headcount |\n| --- | --- |\n| Operations | 20 |\n\n## Schedule\n- 2026-03-12: Open applications\n- 2026-04-15: Review submissions');
    expect(deck.language).toBe('en');
    expect(JSON.stringify(deck)).not.toMatch(/\p{Script=Han}/u);
    expect(auditPitchDeck(deck).filter(issue => /overflow/.test(issue.kind))).toEqual([]);
    await verifyExports(deck, 'general-english', /Career track/);
  });

  it('only accepts existing page-local selections from the AI writer', async () => {
    const ports = makePorts();
    const plan = await planPitchOutline({ prompt: '# 入职培训\n## 准备事项\n- 账号：检查权限\n- 资料：阅读课程说明\n- 课程：完成 4 场练习\n- 反馈：记录疑问' }, ports);
    const write = vi.fn<PitchWritingPort>().mockResolvedValue({ pages: [{ pageId: 'markdown-1', factIds: ['f9999'] }] });
    const deck = await generateDeckFromOutline(plan, ports, { write });
    expect(write).toHaveBeenCalledTimes(2);
    expect(deck.generation).toMatchObject({ engineMode: 'structured', fallback: true, fallbackPageIds: ['markdown-1'] });
    expect(JSON.stringify(deck)).toContain('4 场练习');
    expect(JSON.stringify(deck)).not.toContain('9999');
  });
});
