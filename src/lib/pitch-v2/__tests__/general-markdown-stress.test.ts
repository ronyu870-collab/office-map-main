// @vitest-environment node
import { adminPermissions } from '@/src/lib/permissions/testing';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import JSZip from 'jszip';
import { SaxesParser } from 'saxes';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/src/app/api/intelligence/pitch/v2/download/route';
import { generateDeckFromOutline } from '../generator';
import { pitchInterviewRequestSchema, runPitchInterview, type PitchInterviewRequest } from '../interview';
import type { PitchOutlinePlan } from '../outline-types';
import { planPitchOutline, type PitchWritingPort } from '../planner';
import { refinePitchDeck, type PitchRefineWritingPort } from '../refine';
import { resolvePitchScenario } from '../scenarios';
import type { PitchDataPort } from '../server-data';
import { layoutPitchPage, pitchCanvas } from '../themes';
import { pitchDeckSchema, type PitchDeck } from '../types';
import { auditPitchDeck } from '../visual-audit';

vi.mock('server-only', () => ({}));
vi.mock('@/src/lib/business-core', async original => ({
  ...await original<typeof import('@/src/lib/business-core')>(),
  verifyQueryIdentity: vi.fn(async () => ({})),
  loadDataAuthority: vi.fn(async () => ({ permissions: adminPermissions, grants: ['query:catalog', 'export:internal'], permissionRevision: 'test' })),
}));

// Department workflows use realistic, synthetic records and disposable contact details.
const contacts = /13800138000|13700137000|campus_private_wx|11010519491231002X|legal\.owner@example\.test/i;
const office = /候选楼宇|楼宇对比|净有效租金|Building shortlist|LEASE-SOURCE-ONLY|Phantom Tower/i;
const invented = /99\.9%\s*ROI|Harvard endorsed|Phantom Tower/i;
const han = /\p{Script=Han}/u;
const normalized = (value: string) => value.normalize('NFKC').replace(/\s/gu, '');
const table = (headers: string[], rows: string[][]) => [headers, headers.map(() => '---'), ...rows]
  .map(row => '| ' + row.join(' | ') + ' |').join('\n');

const hrHeaders = ['岗位', '城市', '部门', '学历', '名额', '批次', '面试', '审批'];
const hrRows = [
  ['研究助理', '北京', '研究部', '硕士', '2', '春招', '案例', '已批'],
  ['估值助理', '上海', '估值部', '本科', '3', '春招', '测评', '复核'],
  ['财务实习', '广州', '财务部', '本科', '1', '春招', '笔试', '已批'],
  ['人事实习', '深圳', '人力部', '本科', '2', '春招', '面谈', '已批'],
  ['品牌助理', '成都', '市场部', '本科', '2', '秋招', '作品', '复核'],
  ['数据助理', '杭州', '信息部', '硕士', '3', '秋招', '实操', '已批'],
  ['审计助理', '南京', '审计部', '硕士', '1', '秋招', '笔试', '已批'],
];
const hr = `---
title: 校招项目备忘
owner: campus-editor
---
# 2026 校园招聘全案
人力资源部校招执行手册
## 招聘准备
### 岗位授权
各部门主管确认本年度招聘编制。
### 院校沟通
就业中心提前确认线上宣讲入口。
### 报到准备
北京办公楼报到，签收工牌并办理入职。
### 面试校准
面试组统一评分尺度。
## 招聘编制
${table(hrHeaders, hrRows)}
## 校招排期
- 2026-03-12：开放网申
- 2026-04-08：校园宣讲
- 2026-05-20：集中面试
## 面试官分工
- 人才团队：资格初筛
- 部门主管：岗位评估
- 运营团队：组织群面
员工手机号：13800138000
微信账号：campus_private_wx
身份证号：11010519491231002X
<!-- 备选手机号 13700137000 -->
## 面试原则
> 用同一套记录标准，给每位候选人同等机会`;

const english = `---
title: Compliance and Security Training
owner: policy-editor
---
# Compliance and Security Training
A briefing for staff and contractors
## Handling rules
| Information class | Approved channel | Required action |
| --- | --- | --- |
| Client records | Restricted workspace | Confirm access approval |
| Public collateral | Shared drive | Use approved copy |
Information owner email: legal.owner@example.test
## Incident response timeline
- 2026-09-09: Detect suspicious activity
- 2026-09-10: Preserve the audit trail
- 2026-09-11: Review corrective actions
## Staff obligations
Report suspected disclosures through the incident portal.`;

function makePorts() {
  return {
    searchBuildings: vi.fn(), readHandoff: vi.fn(), getMarketTrends: vi.fn(), searchBrochureHighlights: vi.fn(),
    readAiReference: vi.fn(), readTopic: vi.fn(), readStacking: vi.fn(),
  } satisfies PitchDataPort;
}

async function generate(
  brief: Partial<PitchInterviewRequest>,
  options: { answers?: PitchInterviewRequest['answers']; write?: PitchWritingPort } = {},
) {
  const data = makePorts();
  const ports = vi.fn(() => data);
  const ask = (round: Partial<PitchInterviewRequest> = {}) => runPitchInterview(pitchInterviewRequestSchema.parse({
    themeId: 'colliers-official', ...brief, ...round,
  }), { ports, write: options.write });
  const first = await ask();
  const ready = options.answers
    ? await ask({ round: 2, answers: options.answers, askedQuestionIds: first.questions.map(question => question.id) })
    : first;
  expect(ready).toMatchObject({ status: 'ready', questions: [], planInput: { scenario: 'general-business' } });
  const outline = await planPitchOutline(ready.planInput, data, { write: options.write });
  const deck = await generateDeckFromOutline(outline, data, { write: options.write });
  expect(ports).not.toHaveBeenCalled();
  for (const read of Object.values(data)) expect(read).not.toHaveBeenCalled();
  expect(deck).toMatchObject({ scenario: 'general-business', themeId: 'colliers-official' });
  expect(deck.slides.map(page => page.id)).toEqual(outline.slides.map(page => page.id));
  expect(deck.slides[0].variant).toBe('colliers-editorial');
  expect(deck.slides.at(-1)?.variant).toBe('colliers-signature');
  expect(JSON.stringify([ready.planInput, outline, deck])).not.toMatch(contacts);
  expect(JSON.stringify(deck)).not.toMatch(office);
  return { first, ready, outline, deck };
}

function assertText(text: string, required: string[], language: PitchDeck['language']) {
  expect(text).not.toMatch(contacts);
  expect(text).not.toMatch(office);
  expect(text).not.toMatch(invented);
  if (language === 'en') expect(text).not.toMatch(han);
  for (const value of required) expect(normalized(text)).toContain(normalized(value));
}

async function inspectArchive(zip: JSZip): Promise<{ parts: Map<string, string[]>; workbooks: number }> {
  const parts = new Map<string, string[]>();
  for (const file of zip.file(/\.(?:xml|rels)$/i)) {
    const xml = await file.async('string');
    expect(xml, file.name).not.toMatch(/(?<![\w.-])(?:NaN|[+-]?Infinity)(?![\w.-])/);
    const text: string[] = [];
    const parser = new SaxesParser({ xmlns: true });
    parser.on('text', value => text.push(value));
    expect(() => parser.write(xml).close(), file.name).not.toThrow();
    parts.set(file.name, text);
  }
  const workbooks = zip.file(/\.xlsx$/i);
  for (const workbook of workbooks) {
    const nested = await inspectArchive(await JSZip.loadAsync(await workbook.async('uint8array')));
    expect(nested.parts.has('xl/workbook.xml')).toBe(true);
    expect(nested.parts.has('xl/worksheets/sheet1.xml')).toBe(true);
    expect(nested.parts.size).toBeGreaterThan(4);
  }
  return { parts, workbooks: workbooks.length };
}

async function verifyExports(name: string, plan: PitchOutlinePlan, deck: PitchDeck, required: string[], visual = false) {
  expect(pitchDeckSchema.safeParse(deck).success).toBe(true);
  expect(auditPitchDeck(deck).filter(issue => /overflow|missing-photo/.test(issue.kind))).toEqual([]);
  for (const [index, slide] of deck.slides.entries()) {
    const marks = layoutPitchPage(deck, slide, index).marks;
    expect(marks.some(mark => mark.kind === 'text' && mark.text.trim())).toBe(true);
    assertText(JSON.stringify([slide, marks]), [], deck.language);
  }
  const download = async (format: 'pdf' | 'pptx') => {
    const response = await POST(new Request('http://localhost/api/intelligence/pitch/v2/download', {
      method: 'POST', headers: { Authorization: 'Bearer fixture' }, body: JSON.stringify({ plan, deck, format }),
    }));
    expect(response.status, response.ok ? format : await response.text()).toBe(200);
    expect(response.headers.get('Content-Disposition')).toContain(`.${format}`);
    return new Uint8Array(await response.arrayBuffer());
  };
  const [pdf, pptx] = await Promise.all([download('pdf'), download('pptx')]);
  const zip = await JSZip.loadAsync(pptx);
  const { parts, workbooks } = await inspectArchive(zip);
  expect(zip.file(/^ppt\/slides\/slide\d+\.xml$/)).toHaveLength(deck.slides.length);
  const pptxPages = deck.slides.map((_, i) => parts.get(`ppt/slides/slide${i + 1}.xml`)!.join(' '));
  const notes = [...parts].filter(([path]) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(path));
  expect(notes.length).toBeGreaterThan(0);
  assertText([...parts.values()].flat().join(' '), [], undefined);
  assertText(notes.flatMap(([, text]) => text).join(' '), [], deck.language);
  assertText(pptxPages.join(' '), required, deck.language);

  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: pdf.slice(), useSystemFonts: false, useWorkerFetch: false });
  const pdfPages: string[] = [];
  try {
    const document = await task.promise;
    expect(document.numPages).toBe(deck.slides.length);
    for (const [index, slide] of deck.slides.entries()) {
      const page = await document.getPage(index + 1);
      const viewport = page.getViewport({ scale: 1 });
      expect([viewport.width, viewport.height]).toEqual([pitchCanvas.width, pitchCanvas.height]);
      const { items } = await page.getTextContent();
      const words = items.flatMap(item => 'str' in item && item.str.trim() ? [item] : []);
      expect(words.length, slide.title).toBeGreaterThan(0);
      expect(pptxPages[index].trim(), slide.title).not.toBe('');
      for (const word of words) {
        const [, , , , x, y] = word.transform;
        const label = `${name}/${index + 1} ${word.str}`;
        expect(x, label).toBeGreaterThanOrEqual(0);
        expect(y, label).toBeGreaterThanOrEqual(0);
        expect(x + word.width, label).toBeLessThanOrEqual(viewport.width + 1);
        expect(y + word.height, label).toBeLessThanOrEqual(viewport.height + 1);
      }
      pdfPages.push(words.map(word => word.str).join(' '));
    }
    assertText(pdfPages.join(' '), required, deck.language);
  } finally {
    await task.destroy();
  }
  const output = process.env.PPT_STUDIO_MD_ARTIFACT_DIR;
  if (visual && output) {
    await mkdir(output, { recursive: true });
    await Promise.all([
      writeFile(join(output, name + '.pdf'), pdf),
      writeFile(join(output, name + '.pptx'), pptx),
      writeFile(join(output, name + '.json'), JSON.stringify(deck.slides.map(({ title, kind }) => ({ title, kind })))),
    ]);
  }
  return { zip, workbooks, pptxPages, pdfPages };
}

describe('PPT Studio general Markdown department stress', () => {
  // Authentication is stubbed at the identity boundary. The route and both renderers run unchanged.
  beforeEach(() => {
    vi.stubEnv('PITCH_STUDIO_ENABLED', 'true');
  vi.stubEnv('PITCH_STUDIO_V2_ENABLED', 'true');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.invalid');
    vi.stubEnv('SUPABASE_SECRET_KEY', 'fixture-only');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', '');
    vi.stubGlobal('fetch', vi.fn(async input => {
      if (String(input) !== 'https://example.invalid/rest/v1/audit_logs') throw new Error('Unexpected request');
      return new Response(null, { status: 201 });
    }));
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it('redacts HR names from the canvas, PDF, PPTX and speaker notes while preserving role labels', async () => {
    const fields = ['员工姓名', '候选人姓名', '应聘者姓名', '面试者姓名', '入职人员姓名', '员工实名', '候选人',
      'Candidate Name', 'Employee Name', 'Applicant Name'];
    const names = ['张小明', '王小荣', '赵瑞琪', '刘晗雪', '陈默宇', '周景怡', '郑泽安', 'Hana Morton', 'Leo Sutton', 'Ada Chen'];
    const keyValues = ['侯迎秋', '李小花', '戴新竹', '方若林', '何蓉嘉', '徐昊宇', '杜星月', 'Mia Doyle', 'Rick Page', 'Eva Grant'];
    const forbidden = new RegExp([...names, ...keyValues].map(normalized).join('|'), 'i');
    const { deck, outline, ready } = await generate({ prompt: [
      '# 校招培训', '## 岗位记录', table(['岗位名称', ...fields, '部门名称'], [['研究助理', ...names, '人才管理部']]),
      '## 讲师与团队分工', '讲师：学习发展组', '团队分工：运营支持组',
      ...fields.map((field, index) => `${field}：${keyValues[index]}`), '请通知李小花领取材料。',
    ].join('\n') });
    const comparison = deck.slides.find(page => page.kind === 'comparison');
    expect(comparison).toMatchObject({ rowHeading: '岗位名称', columns: [{ label: '部门名称' }] });
    expect(deck.slides.find(page => page.kind === 'team-roster')?.members.map(member => member.name)).toEqual(['讲师', '团队分工']);
    const canvas = deck.slides.map((page, index) => layoutPitchPage(deck, page, index).marks);
    expect(normalized(JSON.stringify([ready.planInput, outline, deck, canvas]))).not.toMatch(forbidden);
    const { pdfPages, pptxPages, zip } = await verifyExports('hr-name-privacy', outline, deck,
      ['岗位名称', '部门名称', '研究助理', '人才管理部', '讲师', '团队分工', '学习发展组', '运营支持组']);
    const notes = await Promise.all(zip.file(/^ppt\/notesSlides\/notesSlide\d+\.xml$/)
      .map(file => file.async('string')));
    expect(normalized(notes.join(' '))).toContain('学习发展组');
    for (const rendered of [pdfPages, pptxPages, notes]) expect(normalized(rendered.join(' '))).not.toMatch(forbidden);
  }, 45_000);

  it.each([false, true])('keeps a campus training case with an incidental rent question out of office routing (attachment=%s)', async attachment => {
    const text = '# 校招培训\n## 案例讨论\n租金由谁审批？\n## 房租报销\n财务组登记申请。';
    const brief = attachment ? {
      prompt: '按附件制作 PPT', intake: { answers: [], materials: [{ name: '培训.md', text }] },
    } : { prompt: text };
    const { deck } = await generate(brief);
    expect(deck.slides.map(page => page.title)).toEqual(['校招培训', '案例讨论 · 房租报销', '谢谢']);
    expect(deck.slides[1].speakerNotes).toContain('租金由谁审批');
  });

  it.each([
    ['写字楼选址', 'site-selection'], ['总部续租', 'site-selection'], ['招商代理', 'landlord-leasing'],
    ['单楼推介', 'landlord-leasing'], ['写字楼市场行情', 'quarterly-brief'],
  ])('routes a genuine office topic %s even with a training section', (title, scenario) => {
    expect(resolvePitchScenario(`按附件制作 PPT\n# ${title}\n## 团队培训\n学习选址流程。`, undefined, false, true)).toBe(scenario);
  });

  it('uses the opening paragraph when a Markdown title is generic', () => {
    expect(resolvePitchScenario('# 工作指南\n本制度适用于\n所有校招新员工。\n\n## 案例\n请核对写字楼租金走势。')).toBe('general-business');
    expect(resolvePitchScenario('# 汇报资料\n面向管理层讨论\n总部续租方案。\n\n## 团队培训\n同步完成培训。')).toBe('site-selection');
  });

  it.each(['###', '####'])('preserves every body section at Markdown depth %s', async depth => {
    const text = `${depth} 入职安排\n请携带报到材料。\n${depth} 首次登录\n使用公司账号激活系统。`;
    const { ready, outline, deck } = await generate({ prompt: '按附件制作 PPT',
      intake: { answers: [], materials: [{ name: '入职.md', text }] } });
    expect(ready.notices.map(notice => notice.code)).toContain('document-structure');
    expect(outline.slides.slice(1, -1).map(page => page.title)).toEqual(['入职安排', '首次登录']);
    expect(deck.slides.slice(1, -1).map(page => page.speakerNotes)).toEqual([
      expect.stringContaining('请携带报到材料。'), expect.stringContaining('使用公司账号激活系统。'),
    ]);
  });

  it('keeps confidentiality policy sections and resumes only at the private Markdown section boundary', async () => {
    const policies = ['保密规则', '保密制度', '保密协议', '保密培训', '信息保密规范'];
    const { deck, outline, ready } = await generate({ prompt: [
      '# 校招培训', ...policies.flatMap(title => [`## ${title}`, `按${title}核查资料。`]),
      '## 内部机密数据', 'HIDDEN-A', '### 下属章节', 'HIDDEN-B',
      '```md', '## 围栏中的伪标题', 'HIDDEN-C', '```', '<!--', '## 注释中的伪标题', '-->', 'HIDDEN-D',
      '## 签到', '在入口登记到场时间。',
      '## 仅供内部', 'HIDDEN-E', '# 复核', '由运营组核对签到记录。', '## 归档', '在共享目录归档记录。',
    ].join('\n') });
    expect(deck.slides.filter(page => page.id.startsWith('markdown-')).flatMap(page => page.title.split(' · ')))
      .toEqual([...policies, '签到', '复核', '归档']);
    for (const title of policies) expect(deck.slides.find(page => page.title.split(' · ').includes(title))?.speakerNotes).toContain(`按${title}核查资料`);
    expect(deck.slides.find(page => page.title.split(' · ').includes('签到'))?.speakerNotes).toContain('在入口登记到场时间');
    expect(deck.slides.find(page => page.title === '复核')?.speakerNotes).toContain('由运营组核对签到记录');
    expect(ready.planInput.privateBrief).toBe(true);
    expect(JSON.stringify([ready.planInput, outline, deck])).not.toMatch(/HIDDEN-|内部机密数据|仅供内部|伪标题/);
  });

  const chineseOnboarding = {
    prompt: '按附件制作 PPT', language: 'en' as const,
    intake: { answers: [], materials: [{ name: '入职.md', text: [
      '# 新同事入职手册', '## 报到安排', '请携带报到材料。', '候选人姓名：李小花',
      '## 账号激活', '将登录账号与公司邮箱绑定。', '## 资料归档', '把报到记录归档。',
    ].join('\n') }] },
  };
  const placeholder = 'To translate from Chinese source';
  const sectionTitles = ['Section 1', 'Section 2', 'Section 3'];

  it('keeps each Chinese section in English-only placeholder pages and exports them without a writer', async () => {
    const { outline, deck } = await generate(chineseOnboarding);
    expect(outline.dataNotes).toContain('Sections from the Chinese source are marked for translation until English copy is available.');
    expect(JSON.stringify([outline.title, outline.slides, outline.dataNotes])).not.toMatch(han);
    const body = deck.slides.slice(1, -1);
    expect(body.map(page => page.title)).toEqual(sectionTitles);
    expect(body.every(page => ['freeform', 'key-points'].includes(page.kind) && page.speakerNotes === placeholder)).toBe(true);
    const { pptxPages, pdfPages } = await verifyExports('english-placeholders', outline, deck, [placeholder, ...sectionTitles]);
    for (const pages of [pptxPages, pdfPages]) {
      expect(pages.slice(1, -1).every((text, index) => text.includes(sectionTitles[index]) && text.includes(placeholder))).toBe(true);
    }
  });

  it('accepts guarded English rewriting and keeps rejected or failed translations as section placeholders', async () => {
    const write = vi.fn<PitchWritingPort>().mockResolvedValue({
      pages: [
        { pageId: 'markdown-1', title: 'Joining arrangements', body: 'Bring the onboarding documents.' },
        { pageId: 'markdown-2', title: 'Account setup', body: 'Activate 99 accounts.' },
        { pageId: 'markdown-3', title: 'Records', body: 'Archive 入职 records.' },
      ],
    });
    const { deck } = await generate(chineseOnboarding, { write });
    expect(write.mock.calls.map(([request]) => request.stage)).toEqual(['outline', 'document-translation']);
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ stage: 'document-translation', language: 'en',
      brief: expect.stringContaining('请携带报到材料') }));
    for (const [request] of write.mock.calls) expect(request.brief).not.toContain('李小花');
    expect(deck.generation).toMatchObject({ engineMode: 'ai', fallback: true, fallbackPageIds: expect.any(Array) });
    expect(deck.slides.slice(1, -1).map(page => [page.title, page.speakerNotes])).toEqual([
      ['Joining arrangements', expect.stringContaining('Bring the onboarding documents.')], ['Section 2', placeholder], ['Section 3', placeholder],
    ]);
    expect(JSON.stringify(deck)).not.toMatch(han);
    const contact = vi.fn<PitchWritingPort>().mockResolvedValue({
      pages: [{ pageId: 'markdown-1', title: 'Joining arrangements', body: 'Applicant name: Casey North' }],
    });
    const rejected = await generate(chineseOnboarding, { write: contact });
    expect(rejected.deck.slides[1]).toMatchObject({ title: 'Section 1', speakerNotes: placeholder });
    const unavailable = vi.fn<PitchWritingPort>().mockRejectedValue(new Error('writer unavailable'));
    const degraded = await generate(chineseOnboarding, { write: unavailable });
    expect(degraded.deck.generation).toMatchObject({ engineMode: 'structured', fallback: true, fallbackPageIds: expect.any(Array) });
    expect(degraded.deck.slides.slice(1, -1).map(page => page.title)).toEqual(sectionTitles);
  });

  it('01 HR · paginates real headcount rows, keeps the recruitment story and removes contact details', async () => {
    const { deck, ready, outline } = await generate({ prompt: '按高力模板生成 PPT', intake: { answers: [], materials: [{ name: '校招.md', text: hr }] } });
    expect(ready.notices.map(notice => notice.code)).toContain('document-structure');
    expect(deck.title).toBe('2026 校园招聘全案');
    expect(deck.slides.slice(0, 3).map(page => page.variant)).toEqual(['colliers-editorial', 'colliers-agenda', 'structured-grid']);
    expect(deck.slides[1]).toMatchObject({ items: ['招聘准备', '招聘编制', '校招排期', '面试官分工', '面试原则'].map(title => ({ title })) });
    const tables = deck.slides.flatMap((slide, index) => slide.kind === 'comparison' ? [{ slide, index }] : []);
    expect(tables.map(({ slide }) => slide.title)).toEqual(['招聘编制（1/2）', '招聘编制（2/2）']);
    const timeline = deck.slides.find(page => page.kind === 'timeline');
    expect(timeline?.milestones.map(({ period }) => period)).toEqual(['2026-03-12', '2026-04-08', '2026-05-20']);
    const roster = deck.slides.find(page => page.kind === 'team-roster');
    expect(roster?.members.map(({ name }) => name)).toEqual(['人才团队', '部门主管', '运营团队']);
    expect(roster?.speakerNotes).toContain('人才团队：资格初筛\n\n部门主管：岗位评估\n\n运营团队：组织群面');
    expect(deck.slides.find(page => page.variant === 'dark-quote-split')?.speakerNotes).toContain('给每位候选人同等机会');
    const exports = await verifyExports('01-hr', outline, deck, ['北京办公楼报到', '校园宣讲', '资格初筛', '给每位候选人同等机会'], true);
    for (const [{ index }, rows] of [[tables[0], hrRows.slice(0, 4)], [tables[1], hrRows.slice(4)]] as const) {
      const expected = [hrHeaders, ...rows].flat().join('');
      expect(normalized(exports.pdfPages[index])).toContain(expected);
      expect(normalized(exports.pptxPages[index])).toContain(expected);
      const xml = await exports.zip.file(`ppt/slides/slide${index + 1}.xml`)!.async('string');
      expect(xml.match(/<a:tr\b/g)).toHaveLength(rows.length + 1);
      expect(xml.match(/<a:tc\b/g)).toHaveLength((rows.length + 1) * 8);
    }
  });

  it('02 onboarding · asks three general questions and writes the answered brief in one round', async () => {
    const { deck, first, ready, outline } = await generate({ prompt: '做一份新员工入职培训 PPT' }, { answers: [
      { questionId: 'general-audience', optionIds: ['newcomers'] },
      { questionId: 'general-focus', text: '账户登录：首次登录后完成多因素认证；报到指引：携带录用通知并领取工牌' },
      { questionId: 'page-count', optionIds: ['4'] },
    ] });
    expect(first.status).toBe('questions');
    expect(first.questions.map(question => question.id)).toEqual(['general-audience', 'general-focus', 'page-count']);
    expect(JSON.stringify(first.questions)).not.toMatch(/KPI|卡点|经营/);
    expect(ready.planInput.pageCount).toBe(4);
    expect(deck.slides.map(page => page.title)).toEqual(['新员工入职培训', '账户登录', '报到指引', '谢谢']);
    await verifyExports('02-onboarding', outline, deck, ['新员工', '账户登录', '完成多因素认证', '报到指引', '领取工牌']);
  });

  it('03 performance · breaks a dense policy into readable sections and compares promotion tracks', async () => {
    const policies = [
      ['周期与资格', '回顾周期自一月起算，调岗员工由现任主管汇总原团队意见。员工与主管在绩效沟通前核对目标版本和考核口径。新入职员工以已完成的目标为基础说明工作表现。长期参与跨部门项目的员工，由项目负责人提供书面反馈，并由直属主管统一归档。'],
      ['绩效证据', '员工提交经项目负责人确认的交付物与客户反馈，原始记录须可追溯。项目记录应注明交付时间、负责范围和验收结果。团队成果由成员说明个人承担的部分。若客户反馈受保密要求约束，提交摘要并保留内部查阅路径。主管根据同一口径核对结果与申报内容。'],
      ['校准会议', '部门先核查评分分歧，再由跨部门委员会逐项复核证据。主持人在会议前分发材料，要求评委根据岗位职责形成初步判断。会上逐项核对证据与评分尺度，对证据有分歧的事项补做复核。对以往评分标准有调整的岗位，先形成书面口径再继续审议。'],
      ['晋升答辩', '候选人围绕岗位影响和团队贡献展开答辩，评委独立提交评分。候选人说明所处岗位的职责边界、跨团队协作情况及近期交付结果。评委按统一标准记录建议，注明需要补充的事实。会议秘书汇总各方意见后提交评审负责人，由其核实并记录最终结论。'],
      ['复核与申诉', '申诉材料直接送交人力资源部，委员会补充审阅并书面回复。部门收到签批结果后，与员工安排单独沟通并确认改进事项。人力资源部保管评审记录和申诉回执。涉及原评分记录修订时，补充修订原因和审批时间，并通知原评审相关人员更新记录。'],
    ];
    const longSection = policies.map(([topic, paragraph]) => `### ${topic}\n${paragraph}`).join('\n');
    expect(longSection.match(/\p{Script=Han}/gu)?.length).toBeGreaterThan(500);
    const { deck, outline } = await generate({ prompt: `# 年度绩效与晋升制度\n## 年度评审规则\n${longSection}\n## 晋升路径对比\n${table(
      ['维度', '专业路径', '管理路径', '横向调岗'], [['关键证据', '案例交付', '团队辅导', '接岗成果'], ['评审方式', '专业答辩', '跨部门面评', '接任评估']],
    )}` });
    const divider = deck.slides.findIndex(page => page.kind === 'chapter-divider');
    expect(deck.slides[divider]).toMatchObject({ title: '年度评审规则', variant: 'colliers-midnight' });
    const headings = deck.slides.slice(divider + 1).map(page => page.title);
    expect([...new Set(headings)].slice(0, 6)).toEqual([...policies.map(([topic]) => topic), '晋升路径对比']);
    expect(deck.slides.filter(page => page.kind === 'comparison')).toHaveLength(1);
    for (const [topic, paragraph] of policies) {
      const notes = deck.slides.filter(page => page.title === topic).map(page => page.speakerNotes).join('');
      expect(normalized(notes)).toContain(normalized(paragraph));
    }
    await verifyExports('03-performance', outline, deck, ['跨部门面评', '复核与申诉', '客户反馈'], true);
  });

  it('04 administration · honors explicit breaks without splitting fenced examples or redacting budgets', async () => {
    const { deck, outline } = await generate({ prompt: [
      '# 年度团建与预算', '行政部年度活动方案', '---', '## 执行安排', '先锁定场地与保险，再开放报名。',
      '````markdown', '```', '---', '## 围栏内伪标题', '```', '````',
      '---', '## 空章节', '<!-- 未填写 -->', '---', '## 预算分配',
      table(['费用', '国内预算', '海外预算'], [['活动及供应商', '人民币 13800138001 元', 'USD 12345678901234']]),
      '---', '## 审批节点', '行政与财务联合复核。',
    ].join('\n') });
    expect(deck.slides.map(page => page.title)).toEqual(['年度团建与预算', '执行安排', '预算分配', '审批节点', '谢谢']);
    expect(JSON.stringify(deck)).not.toMatch(/空章节|伪标题/);
    await verifyExports('04-admin', outline, deck, ['人民币 13800138001 元', 'USD 12345678901234', '联合复核'], true);
  });

  it('05 legal · ships English-only canvas, rendered files and notes with the owner email removed', async () => {
    const { deck, outline } = await generate({ prompt: '按高力模板生成 PPT', intake: { answers: [], materials: [{ name: 'security.md', text: english }] } });
    expect(deck.language).toBe('en');
    expect(deck.slides.find(page => page.kind === 'timeline')?.milestones.map(milestone => milestone.period))
      .toEqual(['2026-09-09', '2026-09-10', '2026-09-11']);
    expect(deck.slides.find(page => page.title === 'Handling rules')?.speakerNotes).not.toContain('Information owner');
    expect(deck.slides.find(page => page.title === 'Staff obligations')?.speakerNotes).toContain('incident portal');
    await verifyExports('05-legal', outline, deck, ['Compliance and Security Training', 'Restricted workspace', 'Preserve the audit trail', 'incident portal'], true);
  });

  it('06 marketing · guards writer selections and keeps the edited canvas across multiple AI rounds', async () => {
    const prompt = '# 品牌活动推广计划\n## 受众与渠道\n- 主渠道：客户简报邮件\n- 受众：区域研究订阅者\n- 目标：收集报名\n- 宣发物料：活动报名指南\n## 活动发布\n2026-10-10 发布报名页\n## 内容复盘\n归档合作方反馈';
    const write = vi.fn<PitchWritingPort>().mockResolvedValue({
      pages: [{ pageId: 'markdown-1', factIds: ['f9999'], title: '99.9% ROI', body: 'Harvard endorsed Phantom Tower' }],
    });
    const { deck, outline } = await generate({ prompt }, { write });
    expect(new Set(write.mock.calls.map(([request]) => request.stage))).toEqual(new Set(['outline', 'document-enrich']));
    expect(deck.generation).toMatchObject({ engineMode: 'structured', fallback: true, fallbackPageIds: expect.arrayContaining(['markdown-1']) });
    expect(deck.slides.slice(1, -1).map(page => page.title)).toEqual(['受众与渠道', '活动发布', '内容复盘']);
    let current = deck;
    const activeSlideId = deck.slides[1].id;
    const refine = (instruction: string, title: string) => {
      const write = vi.fn<PitchRefineWritingPort>().mockResolvedValue({ title });
      return refinePitchDeck({ deck: current, activeSlideId, scope: 'slide', instruction }, { write }).then(result => {
        expect(write).toHaveBeenCalledOnce();
        return result;
      });
    };
    const first = await refine('把本页标题改成更明确的渠道名称', '客户简报邮件');
    expect(first).toMatchObject({ mode: 'ai' });
    current = first.deck;
    for (const claim of ['99.9% ROI', 'Harvard endorsed', 'Phantom Tower']) {
      const rejected = await refine('重写本页标题', claim);
      expect(rejected).toMatchObject({ rejected: true, deck: current, changes: [] });
    }
    const second = await refine('改为本页的目标', '收集报名');
    expect(second).toMatchObject({ mode: 'ai' });
    expect(second.deck.slides.map(page => page.title)).toEqual(['品牌活动推广计划', '收集报名', '活动发布', '内容复盘', '谢谢']);
    await verifyExports('06-marketing', outline, second.deck, ['客户简报邮件', '收集报名', '归档合作方反馈']);
  });

  it('07 switching · re-detects Chinese Markdown and drops an explicitly superseded office source', async () => {
    const { deck: before, outline: englishOutline } = await generate({ prompt: english });
    expect(before.language).toBe('en');
    await verifyExports('07-before', englishOutline, before, ['Incident response timeline']);
    const { deck, ready, outline } = await generate({
      prompt: '# 校招报到安排\n## 资料清单\n携带签约材料与身份证复印件。\n## 报到地点\n到北京办公楼领取工牌。',
      scenario: 'general-document', pinnedBuildingIds: ['LEASE-SOURCE-ONLY'],
      handoff: { source: { kind: 'buildings', buildingIds: ['11111111-1111-4111-8111-111111111111'] }, language: 'en' },
      projectId: '33333333-3333-4333-8333-333333333333', handoffSummary: 'LEASE-SOURCE-ONLY 候选楼宇报价',
    });
    expect(ready.planInput).toMatchObject({ language: 'zh', pinnedBuildingIds: undefined, handoff: undefined, projectId: undefined, handoffSummary: undefined });
    expect(outline.candidates).toEqual([]);
    expect(deck.language).toBe('zh');
    expect(JSON.stringify([ready.planInput, outline, deck])).not.toMatch(/LEASE-SOURCE-ONLY|Compliance and Security/);
    await verifyExports('07-zh-switch', outline, deck, ['校招报到安排', '签约材料', '北京办公楼领取工牌']);
  });

  it.each([
    ['only-h2', '', '##'],
    ['h1-h3', '# 🧪📎\n', '###'],
  ])('08 malformed Markdown · exports %s, ten columns, empty tables and a native chart workbook', async (name, prefix, depth) => {
    const headers = ['校验项', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
    const url = 'https://example.test/' + 'unbroken-segment'.repeat(40);
    const raw = ['回归记录', 'A&B<>\u0001', url, '通过', '小计', '已核', '宜读', '留档', '记录', '最后一列'];
    const { deck, outline } = await generate({ prompt: [
      prefix + depth + ' 数据校验', table(headers, [raw]), depth + ' 空表', table(['字段', '空值'], []),
      depth + ' 附件备注', '复核 XML & <> 的转义。',
    ].join('\n') });
    expect(deck.slides.filter(page => page.kind === 'comparison')).toHaveLength(1);
    expect(deck.slides.some(page => page.title === '空表')).toBe(false);
    expect(deck.title).toBe('数据校验');
    expect(deck.slides.find(page => page.kind === 'comparison')?.speakerNotes).toContain(url);
    // An editable chart added alongside the Markdown table exercises the nested OOXML package.
    deck.slides.splice(-1, 0, {
      id: 'validation-chart', kind: 'chart-insight', variant: 'wide-chart', title: '校验项计数',
      chart: { type: 'bar', unit: '项', categories: ['分类 & <一>', '分类 > 二'], series: [{ name: '核验 & 记录', values: [2, 4] }] },
      insights: [{ heading: '有效记录', body: '两类记录均已复核' }],
    });
    const result = await verifyExports('08-' + name, outline, deck, ['最后一列', 'A&B<>', '校验项计数'], true);
    expect(result.workbooks).toBe(1);
    const chartParts = result.zip.file(/^ppt\/charts\/chart\d+\.xml$/);
    expect(chartParts).toHaveLength(1);
    const chartXml = await chartParts[0].async('string');
    expect(chartXml).toContain('<c:barChart>');
    expect(chartXml).toContain('<c:varyColors val="0"/>');
    expect(chartXml).not.toContain('<c:dPt>');
    const slideIndex = deck.slides.findIndex(page => page.kind === 'comparison');
    expect(result.pdfPages[slideIndex]).toContain('https:');
    expect(result.pptxPages[slideIndex]).toContain('…');
    expect(result.pptxPages[slideIndex]).not.toContain(url);
    const notes = await result.zip.file(`ppt/notesSlides/notesSlide${slideIndex + 1}.xml`)!.async('string');
    expect(notes).toContain(url);
    const xml = await result.zip.file(`ppt/slides/slide${slideIndex + 1}.xml`)!.async('string');
    expect(xml.match(/<a:gridCol\b/g)).toHaveLength(10);
    expect(xml).toContain('A&amp;B&lt;&gt;');
  });
});
