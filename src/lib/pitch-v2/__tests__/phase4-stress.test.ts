// @vitest-environment node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { SaxesParser } from 'saxes';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { exportPitchV2Pdf } from '../export-pdf';
import { exportPitchV2Pptx } from '../export-pptx';
import { generateDeckFromOutline } from '../generator';
import { pitchInterviewRequestSchema, runPitchInterview, type PitchInterviewRequest } from '../interview';
import { planPitchOutline, type PitchWritingPort } from '../planner';
import { refinePitchDeck, type PitchRefineWritingPort, type RefinePitchRequest } from '../refine';
import type { PitchBuilding, PitchDataPort } from '../server-data';
import { layoutPitchPage, pitchCanvas, type PitchPage } from '../themes';
import type { PitchDeck } from '../types';
import { auditPitchDeck } from '../visual-audit';

// Business scripts use fictional deal terms and operational records. The market
// replay below reads only the disclosed levels of the versioned Colliers report.
const buildings: PitchBuilding[] = [
  { id: 'tower-one', name: '国贸三期', submarket: 'CBD', grade: 'P', effectiveRent: 356.25, vacancyRate: .116, totalArea: 120000, quarterLabel: '2026-Q3' },
  { id: 'tower-two', name: '北京嘉里中心', submarket: 'CBD', grade: 'A', effectiveRent: 302.5, vacancyRate: .082, totalArea: 83000, quarterLabel: '2026-Q3' },
  { id: 'tower-three', name: '华贸中心', submarket: 'CBD', grade: 'A', effectiveRent: 274, vacancyRate: .153, totalArea: 65700, quarterLabel: '2026-Q3' },
];
const internalPollution = /写字楼|候选楼宇|净有效租金|租赁成本|免租|\bCBD\b|4,200|office leasing|shortlisted buildings/i;
const contact = /phase4\.private@example\.invalid|139\.1234\.5678|13912345678/;
const han = /\p{Script=Han}/u;
const output = process.env.PITCH_PHASE4_ARTIFACT_DIR;

function fixturePorts(overrides: Partial<PitchDataPort> = {}) {
  return {
    searchBuildings: vi.fn<PitchDataPort['searchBuildings']>(async ({ buildingIds, keyword, submarkets }) =>
      buildings.filter(row => (!buildingIds || buildingIds.includes(row.id))
        && (!keyword || row.name.includes(keyword) || keyword.includes(row.name))
        && (!submarkets?.length || submarkets.includes(row.submarket)))),
    getMarketTrends: vi.fn<PitchDataPort['getMarketTrends']>(async () => undefined),
    searchBrochureHighlights: vi.fn<PitchDataPort['searchBrochureHighlights']>(async () => []),
    readAiReference: vi.fn<PitchDataPort['readAiReference']>(),
    readTopic: vi.fn<PitchDataPort['readTopic']>(),
    readHandoff: vi.fn<NonNullable<PitchDataPort['readHandoff']>>(),
    ...overrides,
  } satisfies PitchDataPort;
}

type InterviewBrief = Omit<PitchInterviewRequest, 'round' | 'answers' | 'askedQuestionIds' | 'skip'>;
type InterviewResult = Awaited<ReturnType<typeof runPitchInterview>>;

async function generate(brief: InterviewBrief, data = fixturePorts(), options: {
  answers?: PitchInterviewRequest['answers']; skipAll?: boolean; write?: PitchWritingPort;
} = {}) {
  const ask = (step: Partial<PitchInterviewRequest> = {}) => runPitchInterview(pitchInterviewRequestSchema.parse({
    themeId: 'colliers-official', ...brief, ...step,
  }), { ports: () => data, write: options.write });
  const first = await ask();
  const rounds: InterviewResult[] = [first];
  let ready = first;
  if (first.status === 'questions') {
    const askedQuestionIds: string[] = first.questions.map(question => question.id);
    const answers = (options.answers ?? []).filter(answer => askedQuestionIds.includes(answer.questionId));
    const second = await ask({ scenario: first.planInput.scenario, round: 2, askedQuestionIds, answers, skip: options.skipAll });
    rounds.push(second);
    if (second.status === 'questions') {
      const secondIds: string[] = second.questions.map(question => question.id);
      ready = await ask({ scenario: second.planInput.scenario, round: 2, askedQuestionIds: [...askedQuestionIds, ...secondIds], skip: true,
        answers: [...answers, ...(options.answers ?? []).filter(answer => secondIds.includes(answer.questionId))] });
    } else ready = second;
  }
  expect(ready.status).toBe('ready');
  expect(ready.questions).toEqual([]);
  const outline = await planPitchOutline(ready.planInput, data, { write: options.write });
  const deck = await generateDeckFromOutline(outline, data, { write: options.write });
  expect(deck.slides).toHaveLength(outline.slides.length);
  expect(deck.themeId).toBe('colliers-official');
  expect(deck.slides.map(slide => slide.id)).toEqual(outline.slides.map(slide => slide.id));
  expect(auditPitchDeck(deck).filter(issue => issue.kind === 'text-overflow' || issue.kind === 'missing-photo')).toEqual([]);
  return { first, rounds, ready, outline, deck };
}

async function edit(deck: PitchDeck, instruction: string, options: Partial<RefinePitchRequest> = {}, write?: PitchRefineWritingPort) {
  const result = await refinePitchDeck({
    deck, activeSlideId: deck.slides[0].id, instruction, scope: 'deck', ...options,
  }, { write });
  expect(result.rejected, result.summary).not.toBe(true);
  return result;
}

type ArtifactChecks = {
  required?: string[];
  pageRequired?: Record<string, string[]>;
  forbidden?: RegExp;
  english?: boolean;
  chart?: boolean;
  highlights: string[];
};

async function verifySlideImages(archive: JSZip, xml: string, layout: PitchPage, kind: PitchDeck['slides'][number]['kind'], index: number) {
  const images = layout.marks.filter(mark => mark.kind === 'image');
  // Full-height agenda and closing photos sit behind editable foreground objects.
  const backgroundExpected = images.some(({ box, logo }) => !logo && box.x === 0 && box.y === 0 &&
    box.h === pitchCanvas.height && (kind === 'agenda' || kind === 'closing-contact' && box.w === pitchCanvas.width));
  const foreground = [...xml.matchAll(/<p:pic\b[^>]*>[\s\S]*?<\/p:pic>/g)].map(([pic]) => pic);
  const background = [...xml.matchAll(/<p:bg\b[^>]*>[\s\S]*?<\/p:bg>/g)]
    .map(([bg]) => bg).filter(bg => /<a:blipFill\b/.test(bg));
  expect(background, `PPTX page ${index}: image background`).toHaveLength(Number(backgroundExpected));
  expect(foreground, `PPTX page ${index}: editable images`).toHaveLength(images.length - Number(backgroundExpected));
  const parts = [...foreground, ...background];
  if (!parts.length) return;

  const rels = await archive.file(`ppt/slides/_rels/slide${index}.xml.rels`)?.async('string');
  expect(rels, `PPTX page ${index}: slide relationships`).toBeTruthy();
  const imageRels = new Map<string, string>();
  const parser = new SaxesParser();
  parser.on('opentag', ({ name, attributes }) => {
    if (name === 'Relationship' && attributes.Type?.endsWith('/image') && attributes.TargetMode !== 'External')
      imageRels.set(attributes.Id, attributes.Target);
  });
  parser.write(rels!).close();

  for (const part of parts) {
    const blips = [...part.matchAll(/<a:blip\b[^>]*\br:embed="([^"]+)"/g)];
    expect(blips, `PPTX page ${index}: embedded image reference`).toHaveLength(1);
    const target = imageRels.get(blips[0][1]);
    expect(target, `PPTX page ${index}: ${blips[0][1]} image relationship`).toBeTruthy();
    const path = target!.startsWith('/') ? target!.slice(1) : posix.normalize(posix.join('ppt/slides', target!));
    expect(path).toMatch(/^ppt\/media\//);
    const media = archive.file(path);
    expect(media, path).toBeTruthy();
    const metadata = await sharp(await media!.async('nodebuffer')).metadata();
    expect(metadata.width, path).toBeGreaterThan(0);
    expect(metadata.height, path).toBeGreaterThan(0);
  }
}

async function verifyExports(file: string, deck: PitchDeck, checks: ArtifactChecks) {
  const issues = auditPitchDeck(deck);
  expect(issues.filter(issue => issue.kind === 'text-overflow' || issue.kind === 'missing-photo')).toEqual([]);
  const [pdf, pptx] = await Promise.all([exportPitchV2Pdf(deck), exportPitchV2Pptx(deck)]);
  const document = await PDFDocument.load(pdf);
  expect(document.getPageCount()).toBe(deck.slides.length);
  for (const page of document.getPages()) expect([page.getWidth(), page.getHeight()]).toEqual([960, 540]);
  const archive = await JSZip.loadAsync(pptx);
  const slideFiles = archive.file(/^ppt\/slides\/slide\d+\.xml$/);
  expect(slideFiles).toHaveLength(deck.slides.length);
  const chartFiles = archive.file(/^ppt\/charts\/chart\d+\.xml$/);
  if (checks.chart) {
    expect(chartFiles.length).toBeGreaterThan(0);
    expect(archive.file(/^ppt\/embeddings\/.*\.xlsx$/).length).toBeGreaterThan(0);
  }

  const layouts = deck.slides.map((slide, index) => layoutPitchPage(deck, slide, index));
  const xml = await Promise.all(deck.slides.map((_, index) => archive.file(`ppt/slides/slide${index + 1}.xml`)!.async('string')));
  const nativeText = xml.map(page => Array.from(page.matchAll(/<a:t>([^<]+)<\/a:t>/g), match => match[1]).join(' '));
  const chartText = (await Promise.all(chartFiles.map(chart => chart.async('string'))))
    .flatMap(chart => Array.from(chart.matchAll(/<c:v>([^<]+)<\/c:v>/g), match => match[1])).join(' ');
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: pdf.slice(), useSystemFonts: false, useWorkerFetch: false });
  try {
    const rendered = await task.promise;
    const pdfText = [];
    for (const [index, layout] of layouts.entries()) {
      const page = await rendered.getPage(index + 1);
      const slideId = deck.slides[index].id;
      const { items } = await page.getTextContent();
      const text = items.flatMap(item => {
        if (!('str' in item) || !item.str.trim()) return [];
        const [, , , , x, y] = item.transform;
        expect(x, `${file} page ${index + 1}: ${item.str}`).toBeGreaterThanOrEqual(0);
        expect(x + item.width, item.str).toBeLessThanOrEqual(961);
        expect(y, item.str).toBeGreaterThanOrEqual(0);
        expect(y + item.height, item.str).toBeLessThanOrEqual(541);
        return [item.str];
      }).join(' ');
      expect(text.trim().length, `${file} PDF page ${index + 1}`).toBeGreaterThan(0);
      expect(nativeText[index].trim().length, `${file} PPTX page ${index + 1}`).toBeGreaterThan(0);
      await verifySlideImages(archive, xml[index], layout, deck.slides[index].kind, index + 1);
      for (const value of checks.pageRequired?.[slideId] ?? []) {
        const normalize = (copy: string) => copy.normalize('NFKC').replace(/\s/gu, '');
        const expected = normalize(value);
        expect(normalize(text), `${file}/${slideId}: visible ${value}`).toContain(expected);
        const nativeChart = await archive.file(`ppt/slides/_rels/slide${index + 1}.xml.rels`)?.async('string');
        const linked = /Target="(?:\.\.\/|\/ppt\/)charts\/(chart\d+\.xml)"/.exec(nativeChart ?? '')?.[1];
        const data = linked ? await archive.file(`ppt/charts/${linked}`)!.async('string') : '';
        const chartValues = Array.from(data.matchAll(/<c:v>([^<]+)<\/c:v>/g), match => match[1]).join(' ');
        expect(normalize(nativeText[index] + chartValues), `${file}/${slideId}: editable ${value}`).toContain(expected);
      }
      pdfText.push(text);
    }
    for (const text of [pdfText.join('\n'), nativeText.join('\n') + chartText]) {
      if (checks.forbidden) expect(text).not.toMatch(checks.forbidden);
      if (checks.english) expect(text).not.toMatch(han);
      for (const value of checks.required ?? []) {
        expect(text.replace(/\s/g, ''), `${file}: visible ${value}`).toContain(value.replace(/\s/g, ''));
      }
    }
    if (output) {
      await mkdir(output, { recursive: true });
      const metadata = {
        file, pages: deck.slides.map(({ id, title }, index) => ({ id, title,
          images: layouts[index].marks.filter(mark => mark.kind === 'image').length })),
        audit: issues, required: checks.required ?? [], pageRequired: checks.pageRequired, forbidden: checks.forbidden?.source,
        english: checks.english, highlights: checks.highlights,
      };
      await Promise.all([
        writeFile(join(output, `${file}.pdf`), pdf),
        writeFile(join(output, `${file}.pptx`), pptx),
        writeFile(join(output, `${file}.json`), JSON.stringify(metadata, null, 2)),
      ]);
    }
  } finally {
    await task.destroy();
  }
}

const reportBrief = `标题：华北顾问业务季度汇报
汇报对象：管理层
汇报期间：2026-Q3
拍板事项：批准运营组承担跨线索分配
完成率：97.125%
营收：860 万元
关键成果：核验并交付 27 份客户方案
卡点：跨条线线索重复登记，延迟二次跟进
应对：每周由运营组复核重复记录
下一步：审批后统一顾问线索台账`;
const details = [
  '客户交付组在周会上逐项核对里程碑、验收记录及后续承诺，未签字事项留在跟进清单。',
  '运营组按涉及客户、交付范围和责任归属汇总未关闭事项，审批后再更新本季度台账。',
  '质量组对客户材料核验数据来源，逐项检查本期与上期的统计口径，再同步项目团队。',
];
const reportMinutes = [
  reportBrief,
  ...Array.from({ length: 65 }, (_, index) => `会议讨论：${details[index % details.length]}`),
  'phase4.private@example.invalid 139.1234.5678',
].join('\n');

const lawBrief = {
  prompt: '标题：外资律所北京办公选址竞标\n给客户决策团队\n商圈：CBD\n面积：2300 ㎡\n租期：60 个月\n拍板事项：批准两栋楼进入尽调',
  scenario: 'site-selection',
  pageCount: 16,
  pinnedBuildingIds: buildings.slice(0, 2).map(({ id }) => id),
  intake: { answers: [], materials: [{ name: '律所需求与工作计划', text: `需求 | 应对
双入口隔离客户与员工 | 首轮核对核心筒与安全门禁
保留视频会议室静音标准 | 带看同步检查隔墙条件

备选方案 | 说明 | 指标 | 优势 | 取舍 | 实施时间
留在原址 | 续租并改造接待区 | 2300 ㎡ | 交付连续 | 施工分期 | 2027-03-31
核心区搬迁 | 比较两栋楼实际报价 | 60 个月 | 独立访客动线 | 需核对交付 | 2027-06-30

姓名 | 职务 | 分工 | 履历 | 资质
周宁 | 交易顾问 | 商务负责人 | 曾负责搬迁谈判 | MRICS
许睿 | 项目经理 | 工程负责人 | 曾组织物业交接 | PMP
吴琪 | 研究经理 | 复核商圈 | 维护正式季报口径 | CFA
沈清 | 执行顾问 | 安排带看 | 对接客户档期 | 待补充
贺盈 | 交易经理 | 整理商务报价 | 审核报价表 | 待补充
顾雪 | 顾问 | 汇总核验问题 | 整理项目交付台账 | 待补充
杜川 | 工程经理 | 核对施工要求 | 审核进场条件 | 待补充
待补充 | 待补充 | 团队负责人 | 待补充 | 待补充` }] },
} satisfies InterviewBrief;

describe('PPT Studio 第四阶段端到端压测', () => {
  it('① 5 字季度汇报，从两轮内的关键问题到可导出成稿', async () => {
    const prompt = '做季度汇报';
    expect(prompt).toHaveLength(5);
    const data = fixturePorts();
    const { first, deck } = await generate({ prompt }, data, { answers: [
      { questionId: 'audience', optionIds: ['executives'] },
      { questionId: 'page-count', optionIds: ['4'] },
      { questionId: 'kpi-results', text: '完成 27 场客户复盘' },
      { questionId: 'decision', text: '批准下期交付排期' },
    ] });
    expect(first.planInput.scenario).toBe('general-business');
    expect(deck.scenario).toBe('general-business');
    expect(first.questions.map(({ id }) => id)).toEqual(['audience', 'kpi-results', 'page-count']);
    expect(first.questions.every(question => question.options.length >= 3 && question.options.length <= 4)).toBe(true);
    expect(data.searchBuildings).not.toHaveBeenCalled();
    const result = await edit(deck, '整套保持 4 页');
    expect(result.deck.slides).toHaveLength(4);
    await verifyExports('01-short', result.deck, { forbidden: internalPollution, pageRequired: { summary: ['27 场'] }, highlights: ['opening', 'summary'] });
  }, 45_000);

  it('② 逾 3000 字内部季报，复用已有答案并全程脱敏', async () => {
    expect(reportMinutes.length).toBeGreaterThan(3000);
    const data = fixturePorts();
    const write = vi.fn<PitchWritingPort>(async input => input.stage === 'interview'
      ? { order: ['blockers'] } : { pages: [] });
    const { first, outline, deck } = await generate({ prompt: '标题：华北顾问业务季度汇报', pageCount: 8,
      intake: { answers: [], materials: [{ name: '顾问业务会议纪要', text: reportMinutes }] },
    }, data, { write });
    expect(first.notices.map(notice => notice.code)).toContain('private-material');
    for (const answered of ['audience', 'reporting-period', 'page-count', 'decision', 'kpi-results']) {
      expect(first.missing, answered).not.toContain(answered);
    }
    expect(JSON.stringify([first, outline, deck, write.mock.calls])).not.toMatch(contact);
    expect(data.searchBuildings).not.toHaveBeenCalled();
    expect(data.getMarketTrends).not.toHaveBeenCalled();
    const constraints = deck.slides.find(slide => slide.id === 'constraints');
    expect(JSON.stringify(constraints)).not.toMatch(/会议讨论|复核邮箱|备用回拨/);
    const result = await edit(deck, '整套保持 8 页');
    await verifyExports('02-internal-quarter', result.deck, { forbidden: new RegExp(`${internalPollution.source}|${contact.source}`, 'i'),
      required: ['97.125%', '860 万元'], pageRequired: { constraints: ['跨条线线索重复登记'] }, highlights: ['summary', 'metrics'] });
  }, 45_000);

  it('③ 外企律所 16 页竞标，控到 10 页再一句话回填负责人', async () => {
    const { outline, deck } = await generate(lawBrief);
    expect(outline.slides).toHaveLength(16);
    expect(outline.slides.map(({ kind }) => kind)).toEqual(expect.arrayContaining(['agenda', 'chapter-divider', 'scenario-options', 'workstream-roadmap', 'key-points']));
    expect(auditPitchDeck(deck).filter(issue => issue.kind === 'text-overflow')).toEqual([]);
    const reduced = await edit(deck, '整套压到 10 页', { activeSlideId: 'team' });
    expect(reduced.deck.slides).toHaveLength(10);
    const team = reduced.deck.slides.find(slide => slide.id === 'team');
    expect(JSON.stringify(team)).not.toContain('待补充');
    const updated = await generate({ ...lawBrief, intake: { answers: [], materials: lawBrief.intake.materials.map(item => ({
      ...item, text: item.text.replace('待补充 | 待补充 | 团队负责人 | 待补充 | 待补充', '林晨 | 执行董事 | 团队负责人 | 15 年经验 | MRICS'),
    })) } });
    expect(JSON.stringify(updated.deck)).toContain('林晨');
    await verifyExports('03-law-bid', updated.deck, { required: ['林晨'], highlights: ['opening', 'team'] });
  }, 45_000);

  it('④ 招商代理提案将业主去化目标和工作计划带到成稿', async () => {
    const { deck } = await generate({
      prompt: '标题：国贸三期招商代理提案\n项目名称：国贸三期\n给业主汇报\n拍板事项：批准分阶段招商委托',
      scenario: 'leasing-agency', pageCount: 10,
      intake: { answers: [], materials: [{ name: '招商任务书', text: `项目名称：国贸三期
空置面积：6400 ㎡
项目定位：优先争取总部扩租与整层需求
技术参数：整层交付批次可分开安排
亮点：主入口可安排独立客户接待
亮点：顾问可协调先行看样板楼层
亮点：常用商务配套在步行范围内
目标：优先去化 6400 ㎡
卡点：交付和价格权限需分开确认
下一步：锁定专业服务客户并安排样板层带看
工作流 | 任务 | 日期 | 截止
定位 | 完成竞品报价复核 | 2026-10-08 | 2026-10-20
推广 | 完成经纪渠道说明会 | 2026-10-20 | 2026-11-10
带看 | 跟进交付约束与书面意向 | 2026-11-10 | 2026-12-04` }] },
    });
    expect(deck.slides.some(slide => slide.kind === 'timeline' || slide.kind === 'workstream-roadmap')).toBe(true);
    expect(['spotlight', 'project-highlights']).toContain(deck.slides.find(slide => slide.id === 'highlights')?.kind);
    const result = await edit(deck, '整套保持 10 页');
    await verifyExports('04-leasing-agency', result.deck, { required: ['6400', '锁定专业服务客户'], highlights: ['highlights', 'delivery'] });
  }, 45_000);

  it('⑤ 单楼推介只接受精确楼名，近似匹配时保持楼宇指标空缺', async () => {
    const data = fixturePorts();
    const exact = await generate({ prompt: '标题：华贸中心单楼推介\n项目名称：华贸中心', scenario: 'single-building', pageCount: 6 }, data);
    expect(exact.outline.candidates.map(({ name }) => name)).toEqual(['华贸中心']);
    const exactEdit = await edit(exact.deck, '整套保持 6 页');
    await verifyExports('05-single', exactEdit.deck, { required: ['华贸中心', '274'], highlights: ['property-profile'] });
    const missing = await generate({ prompt: '标题：华贸中心北馆项目推介\n项目名称：华贸中心北馆',
      scenario: 'single-building', pageCount: 6 }, data, { skipAll: true });
    expect(missing.first.notices.map(notice => notice.code)).toContain('no-match');
    expect(missing.outline.candidates).toEqual([]);
    const result = await edit(missing.deck, '整套保持 6 页');
    await verifyExports('05-unmatched', result.deck, { required: ['华贸中心北馆', '本页未生成'], forbidden: /候选楼宇待确认|项目信息待核实|15\.3%|65,?700|274/, highlights: ['highlights'] });
  }, 45_000);

  it('⑥ 北京市场简报从正式研报回放租金和空置率图，导出原生图表', async () => {
    const { pack }: { pack: Record<'metrics' | 'prior_disclosed', { area: string; rent: string; vacancy: string }[]> } = JSON.parse(
      await readFile('private/quarterly-research/source/2026Q3/季度内容包/q3.json', 'utf8'));
    const byCity = [pack.prior_disclosed, pack.metrics].map(rows => rows.find(row => row.area === '全市')!);
    const getMarketTrends = vi.fn<PitchDataPort['getMarketTrends']>(async (scope, period) => {
      if (period !== '2026-Q3' || scope.length && !scope.includes('北京')) return;
      const categories = ['2026-Q2', '2026-Q3'];
      return { quarterLabel: '2026-Q3', sourceNote: '高力国际《2026年三季度北京甲级写字楼市场概览》', headlineMetrics: [
        { label: '北京净有效租金', value: `${byCity[1].rent} 元/㎡/月`, detail: '2026-Q3' },
        { label: '北京空置率', value: byCity[1].vacancy, detail: '2026-Q3' },
      ], series: [
        { metric: 'rent', name: '北京', categories, values: byCity.map(row => Number(row.rent)) },
        { metric: 'vacancy', name: '北京', categories, values: byCity.map(row => Number.parseFloat(row.vacancy) / 100) },
      ] };
    });
    const { deck } = await generate({ prompt: '标题：北京甲级写字楼季度市场简报\n期间：2026-Q3\n北京全市\n指标：租金与空置率',
      scenario: 'quarterly-brief', pageCount: 8 }, fixturePorts({ getMarketTrends }));
    expect(getMarketTrends).toHaveBeenCalledWith([], '2026-Q3');
    const charts = deck.slides.flatMap(slide => slide.kind === 'chart-insight' ? [slide.chart] : []);
    expect(charts).toEqual(expect.arrayContaining([
      expect.objectContaining({ unit: expect.stringContaining('租金'), series: [{ name: '北京', values: [208.2, 199.66] }] }),
      expect.objectContaining({ unit: expect.stringContaining('空置率'), series: [{ name: '北京', values: [17.5, 19.8] }] }),
    ]));
    const result = await edit(deck, '整套保持 8 页');
    const coverTitle = layoutPitchPage(result.deck, result.deck.slides[0], 0).marks.find(mark =>
      mark.kind === 'text' && mark.text === '北京甲级写字楼季度市场简报');
    expect(coverTitle?.kind === 'text' && coverTitle.size).toBeLessThan(27);
    await verifyExports('06-market', result.deck, { chart: true, highlights: ['rent-trend', 'vacancy-trend'],
      pageRequired: { opening: ['199.66', '19.8%'], 'rent-trend': ['208.2', '199.66'], 'vacancy-trend': ['17.5', '19.8'] } });
    const focused = await generate({ prompt: '2026-Q3 北京全市季度市场简报，只看空置率，不看租金',
      scenario: 'quarterly-brief', pageCount: 4 }, fixturePorts({ getMarketTrends }));
    expect(focused.deck.slides.flatMap(slide => slide.kind === 'chart-insight' ? [slide.id] : [])).toEqual(['vacancy-trend']);
  }, 45_000);

  it('⑦ 大客户年度项目复盘切换管理层口吻并保住事实', async () => {
    const data = fixturePorts();
    const { deck } = await generate({
      prompt: '标题：北辰客户年度项目复盘\n受众：项目执行团队\n拍板事项：批准统一验收流程',
      pageCount: 8, intake: { answers: [], materials: [{ name: '北辰客户交付纪要', text: `项目范围：华北区域集中交付
完成率：98.25%
关键成果：完成 36 项验收
客户 | 项目挑战 | 采取措施 | 结果 | 地点 | 服务范围
北辰客户 | 验收口径分散 | 统一签字清单 | 完成 36 项验收 | 北京 | 全国协作试点

经验：交付负责人提前复核验收签字
下一步：安排各团队共同确认例外处理规则` }] },
    }, data);
    expect(deck.scenario).toBe('general-business');
    expect(data.searchBuildings).not.toHaveBeenCalled();
    const summaryPath = `s${deck.slides.findIndex(slide => slide.id === 'summary')}.title`;
    const write = vi.fn<PitchRefineWritingPort>(async ({ slots }) => {
      const title = slots.find(slot => slot.path === summaryPath);
      return title ? { [title.path]: '统一验收流程须由管理层确认' } : {};
    });
    const refined = await edit(deck, '面向管理层改口吻', { activeSlideId: 'summary' }, write);
    expect(refined.mode).toBe('ai');
    expect(refined.affectedSlideIds).toEqual(['summary']);
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ audience: 'management', scope: 'deck' }));
    await verifyExports('07-project-review', refined.deck, { forbidden: internalPollution,
      pageRequired: { summary: ['统一验收流程须由管理层确认'], case: ['36 项验收'] }, highlights: ['summary', 'case'] });
  }, 45_000);

  it('⑧ 全英文高管简报，无中文残留且文本在纸面范围内', async () => {
    const { first, deck } = await generate({
      prompt: 'Title: Regional Delivery Executive Briefing\nDecision requested: Approve shared quality controls',
      scenario: 'executive-report', language: 'en', pageCount: 8,
      intake: { answers: [], materials: [{ name: 'Regional operations review', text: `Reporting period: 2026-Q3
Completion rate: 96.75%
Revenue: CNY 8.6 million
Outcome: Delivered 42 customer readiness assessments
Blocker: Regional sign-off takes longer when the acceptance records sit with separate teams
Response: Consolidate the acceptance register and ask each delivery lead to verify outstanding items
Next action: Assign a process owner before the next commissioning round` }] },
    });
    expect(JSON.stringify(first.questions)).not.toMatch(han);
    expect(JSON.stringify(deck)).not.toMatch(han);
    const result = await edit(deck, 'Keep the entire deck at 8 slides');
    expect(result.summary).not.toMatch(han);
    await verifyExports('08-english', result.deck, { english: true, forbidden: internalPollution,
      required: ['96.75%', 'CNY 8.6 million'], pageRequired: { constraints: ['Consolidate the acceptance register'] }, highlights: ['summary', 'metrics'] });
  }, 45_000);

  it('⑨ 老板急件只有 4 页，真实候选楼宇在同页对比', async () => {
    const { outline, deck } = await generate({ prompt: '标题：CBD两栋楼宇对比\n给老板\n拍板事项：批准优先带看',
      scenario: 'site-selection', pageCount: 4, pinnedBuildingIds: buildings.slice(0, 2).map(({ id }) => id),
    });
    expect(outline.slides).toHaveLength(4);
    expect(deck.slides.some(slide => slide.kind === 'agenda' || slide.kind === 'chapter-divider')).toBe(false);
    const page = deck.slides.find(slide => slide.kind === 'comparison');
    expect(page?.options.map(option => option.name)).toEqual(['国贸三期', '北京嘉里中心']);
    const result = await edit(deck, '整套保持 4 页');
    await verifyExports('09-urgent', result.deck, { pageRequired: { comparison: ['国贸三期', '北京嘉里中心', '356.25', '302.5', '元/㎡/月'] }, highlights: ['comparison'] });
  }, 45_000);

  it('⑩ 跳过全部问题，无虚构指标，用一句话回填指定缺口', async () => {
    const { first, ready, deck } = await generate({ prompt: '做季度汇报', pageCount: 4 }, fixturePorts(), { skipAll: true });
    expect(first.questions.length).toBeGreaterThan(0);
    expect(ready.planInput.intake?.answers ?? []).toEqual([]);
    const body = deck.slides.filter(slide => slide.kind !== 'cover' && slide.kind !== 'closing-contact');
    expect(body.every(slide => ['freeform', 'key-points'].includes(slide.kind))).toBe(true);
    const slideCopy = body.map(({ title, ...content }) => JSON.stringify({ title, ...content })).join(' ');
    expect(slideCopy).not.toMatch(/\d+(?:[,.]\d+)*\s*(?:%|元|万|亿|项|场|笔|栋|㎡)/);
    expect(slideCopy).not.toMatch(/待补充|数据待核验|带看核验|形成取舍/);
    expect(body.some(page => page.generationStatus === 'failed' && page.failureMessage)).toBe(true);
    const { deck: revised } = await generate({ prompt: '做季度汇报，收入：137 万元', pageCount: 4 }, fixturePorts(), { skipAll: true });
    await verifyExports('10-skipped', revised, { forbidden: internalPollution, required: ['137 万元'], highlights: ['summary'] });
  }, 45_000);
});
