// @vitest-environment node
import { createRequire } from 'node:module';
import { Document, Packer, Paragraph, Table, TableCell, TableRow } from 'docx';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import * as xlsx from 'xlsx';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readPitchBriefDocument } from '../brief-files';
import { buildVerifiedFactLedger } from '../fact-ledger';
import { generateDeckFromOutline } from '../generator';
import { planPitchOutline, type PitchWritingPort } from '../planner';
import type { PlanPitchRequest } from '../outline-types';
import type { PitchDataPort } from '../server-data';
import { withPitchUploadedPhotos } from '../uploaded-photos';

const ports: PitchDataPort = {
  searchBuildings: vi.fn(async () => []), getMarketTrends: vi.fn(async () => undefined),
  readAiReference: vi.fn(async () => ({ title: '', caption: '', sections: [], buildingIds: [] })),
  readTopic: vi.fn(async () => ({ title: '', caption: '', sections: [], available: false })),
  searchBrochureHighlights: vi.fn(async () => []),
};

const cover = (title: string) => ({ title, kind: 'cover', variant: 'colliers-editorial', purpose: '交代本次主题' });
const points = (title: string, sectionIds: string[] = []) => ({ title, kind: 'key-points', variant: 'structured-grid', purpose: '核对依据与取舍', sectionIds });
const freeform = (title: string, sectionIds: string[] = []) => ({ title, kind: 'freeform', variant: 'two-column-story', purpose: '交代需要确认的背景', sectionIds });
const diagram = (title: string, kind: string, variant: string, sectionIds: string[] = []) =>
  ({ title, kind, variant, purpose: '明确执行依据', sectionIds });
const outline = (title: string, slides: object[]) => ({ title, summary: '把关键条件和执行动作说清楚', slides });

function director(reply: (brief: Record<string, unknown>) => unknown) {
  return vi.fn<PitchWritingPort>(async ({ stage, brief }) => stage === 'outline' ? reply(JSON.parse(brief)) : undefined);
}

function plan(input: Partial<PlanPitchRequest> & Pick<PlanPitchRequest, 'prompt'>, write?: PitchWritingPort) {
  return planPitchOutline({ authoring: 'guided', commercialSources: false, ...input }, ports, { write });
}

afterEach(() => vi.unstubAllGlobals());

describe('PPT Studio 多源 AI 导演', () => {
  it('routes a one-line HR request to the director and rejects an invented hiring target', async () => {
    const title = '校招执行方案';
    const writer = director(brief => {
      expect(brief.directorProfile).toEqual({ domain: 'people-organization', framework: 'STAR' });
      return outline(title, [cover(title), points('先确认岗位需求'), freeform('按候选人特点选择招聘渠道'),
        diagram('串起面试与录用流程', 'process-flow', 'stage-sequence')]);
    });
    const valid = await plan({ prompt: '做一份校招方案', pageCount: 4 }, writer);
    expect(writer).toHaveBeenCalledTimes(1);
    expect(valid).toMatchObject({ scenario: 'general-business', engineMode: 'ai', directorProfile: { framework: 'STAR' } });
    expect(valid.slides.map(slide => slide.kind)).toEqual(['cover', 'key-points', 'freeform', 'process-flow']);
    const invalid = await plan({ prompt: '做一份校招方案', pageCount: 3 },
      director(() => outline(title, [cover(title), points('校招目标是录用120人'), freeform('确定招聘渠道')])));
    expect(invalid.generationFallback).toBe(true);
    expect(JSON.stringify(invalid.slides)).not.toContain('120人');
    const deck = await generateDeckFromOutline(valid, ports);
    expect(deck.title).toBe(title);
  });

  it('sends untitled notes to the director and keeps the adopted decision in the generated deck', async () => {
    const prompt = ['渠道反馈集中在入驻说明难找，推广先暂停。', '周会上确定把入驻流程与责任人先补齐。', '运营负责复核页面；产品收集一线问题后再定下一轮安排。'].join('\n');
    const title = '入驻流程与推广安排';
    const writer = director(brief => {
      const sections = brief.documentSections as { id: string; excerpt: string }[];
      expect(sections[0].excerpt).toContain('推广先暂停');
      return outline(title, [cover(title), points('补齐入驻流程后再排推广', [sections[0].id]),
        freeform('按责任人核对页面与反馈')]);
    });
    const result = await plan({ prompt, pageCount: 3 }, writer);
    expect(result.engineMode).toBe('ai');
    const deck = await generateDeckFromOutline(result, ports);
    expect(deck.slides[1].speakerNotes).toContain('推广先暂停');
  });

  it('cleans duplicated cover headings and separates assessment from positioning and governance', async () => {
    const prompt = [
      '# 总部选址决策', '汇报对象：项目委员会', '决策任务：确认候选楼宇与交付边界', '## 总部选址决策',
      '目标：先确认交付条件', '## 一、方案评估（极长段落压力测试）', '### 加权评分', '聚焦交付、通勤与成本。',
      '### 四象限', '从交付确定性和投入强度两个维度识别优先项。',
      '## 二、推进安排', '### 阶段流程', '先现场核验，再对齐方案。', '### 治理架构', '由项目委员会决策，工作组执行。',
    ].join('\n\n');
    const title = '总部选址决策';
    const writer = director(brief => {
      const sections = brief.documentSections as { id: string; title: string }[];
      const source = (heading: string) => sections.filter(section => section.title.includes(heading)).map(section => section.id);
      return outline(title, [cover(title),
        { ...points('提案结构与核心脉络'), kind: 'agenda', variant: 'colliers-agenda' },
        freeform('一、总部选址决策（待确认草稿）', source('项目背景')),
        points('二、按交付、通勤与成本评估方案（极长段落压力测试）', source('加权评分')),
        diagram('识别交付确定且投入可控的方案', 'matrix-2x2', 'strategy-quadrants', source('四象限')),
        diagram('先现场核验再确认方案', 'process-flow', 'stage-sequence', source('阶段流程')),
        diagram('明确治理分工与审批路径', 'layered-architecture', 'layer-stack', source('治理架构')),
      ]);
    });
    const result = await plan({ prompt }, writer);
    const sections = JSON.parse(writer.mock.calls[0][0].brief).documentSections;
    expect(sections.filter((section: { title: string }) => section.title.includes('项目背景'))).toHaveLength(2);
    expect(result.engineMode).toBe('ai');
    expect(result.slides[2].title).toBe('项目背景与硬约束');
    expect(result.slides.map(slide => slide.title).join('|')).not.toMatch(/待确认草稿|压力测试|[一二]、/);
    expect(result.slides.map(slide => slide.kind)).toEqual(expect.arrayContaining(['matrix-2x2', 'process-flow', 'layered-architecture']));
    const deck = await generateDeckFromOutline(result, ports);
    const agenda = deck.slides.filter(slide => slide.kind === 'agenda');
    expect(agenda).toHaveLength(1);
    expect(agenda[0].items.map(item => item.title)).not.toContain(title);
    expect(deck.slides[2].speakerNotes).toContain('汇报对象');
    const faithful = director(() => { throw new Error('faithful has no director'); });
    expect((await plan({ prompt, documentMode: 'faithful' }, faithful)).engineMode).toBe('structured');
    expect(faithful).not.toHaveBeenCalled();
  });

  it('extracts Word, XLSX, CSV and PDF facts, then uses the newest spreadsheet number and reports the difference', async () => {
    const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
      JSDOM: new () => { window: { DOMParser: typeof DOMParser; close: () => void } };
    };
    const dom = new JSDOM();
    vi.stubGlobal('DOMParser', dom.window.DOMParser);
    const row = (...values: string[]) => new TableRow({ children: values.map(value => new TableCell({ children: [new Paragraph(value)] })) });
    const doc = await Packer.toBuffer(new Document({ sections: [{ children: [
      new Paragraph('预算上限约 4,000 万元'),
      new Table({ rows: [row('项目', '状态'), row('交付', '会后确认')] }),
    ] }] }));
    const book = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet([['指标', '金额（万元）'], ['预算上限', 4200]]), '财务');
    const spreadsheet = xlsx.write(book, { bookType: 'xlsx', type: 'buffer' }) as Uint8Array<ArrayBuffer>;
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const page = pdf.addPage();
    for (const [index, values] of [['Series', 'Rate'], ['A', '18%'], ['B', '22%']].entries()) {
      page.drawText(values[0], { x: 50, y: 700 - 20 * index, font });
      page.drawText(values[1], { x: 210, y: 700 - 20 * index, font });
    }
    const files = [[new File([new Uint8Array(doc)], '访谈纪要.docx'), 1],
      [new File([spreadsheet], '最新预算.xlsx'), 3],
      [new File(['指标,金额（万元）\n预算上限,4100'], '历史预算.csv'), 2],
      [new File([new Uint8Array(await pdf.save())], 'market.pdf'), 1]] as const;
    const materials = await Promise.all(files.map(async ([file, updatedAt]) => ({
      name: file.name, text: (await readPitchBriefDocument(file)).text, updatedAt,
    })));
    expect(materials[0].text).toContain('| 交付 | 会后确认 |');
    expect(materials[3].text).toContain('| B | 22% |');
    const writer = director(brief => {
      expect(JSON.stringify(brief.documentSections)).not.toContain('4,000');
      const facts = brief.factLedger as { id: string; label: string; value: string }[];
      const budget = facts.find(fact => fact.label === '预算上限' && fact.value === '4200 万元');
      expect(budget).toBeDefined();
      return outline('明确预算口径', [cover('明确预算口径'), { ...points('先核对预算与交付节奏'), evidenceIds: [budget!.id] }, freeform('对齐资料口径')]);
    });
    const result = await plan({ prompt: '整理财务与交付安排', pageCount: 3, intake: { answers: [], materials } }, writer);
    expect(result.engineMode).toBe('ai');
    expect(result.dataNotes.join(' ')).toMatch(/最新预算\.xlsx.*4200.*4,000/);
    expect(buildVerifiedFactLedger({ plan: result }).facts.filter(fact => fact.label === '预算上限').map(fact => fact.value))
      .toEqual(['4200 万元']);
    const deck = await generateDeckFromOutline(result, ports);
    expect(deck.slides[1].speakerNotes).toContain('4,000');
    dom.window.close();
  });

  it('skips navigation for a three-page flash report', async () => {
    const title = '交付快报';
    const result = await plan({ prompt: '交付快报，三页', scenario: 'general-document', pageCount: 3 },
      director(() => outline(title, [cover(title), points('先核对交付进度'), freeform('划定需要协调的事项')])));
    expect(result.engineMode).toBe('ai');
    expect(result.slides).toHaveLength(3);
    expect(result.slides.some(slide => ['agenda', 'chapter-divider'].includes(slide.kind))).toBe(false);
  });

  it('covers the last source chapter in a bounded brief and keeps an eighteen-page plan and one agenda', async () => {
    const title = '系统交付提案';
    const chapters = Array.from({ length: 60 }, (_, index) =>
      `## 议题 ${index + 1}\n${'核对执行条件与风险。'.repeat(38)}${index === 59 ? '最终验收由联合工作组确认。' : ''}`);
    const writer = director(brief => {
      const sections = brief.documentSections as { id: string; excerpt: string }[];
      expect(sections).toHaveLength(60);
      expect(sections.at(-1)?.excerpt).toContain('联合工作组确认');
      expect(JSON.stringify(sections).length).toBeLessThan(23_000);
      const body = Array.from({ length: 13 }, (_, index) => (index % 2 ? points : freeform)(
        `落实${'甲乙丙丁戊己庚辛壬癸子丑寅'[index]}类交付条件`,
        sections.slice(index * 5, index * 5 + 5).map(section => section.id)));
      return outline(title, [cover(title), ...body,
        { kind: 'closing-contact', title: '确认执行安排', variant: 'colliers-signature', purpose: '说明会后动作' }]);
    });
    const result = await plan({ prompt: title, pageCount: 18,
      intake: { answers: [], materials: [{ name: '提案.md', text: ['# 系统交付提案', ...chapters].join('\n\n') }] } }, writer);
    const [, , last] = result.slides;
    expect(result.engineMode, JSON.stringify({ page: last, call: writer.mock.calls.length })).toBe('ai');
    expect(result.slides).toHaveLength(18);
    expect(result.slides.filter(slide => slide.kind === 'agenda')).toHaveLength(1);
    expect(result.slides.filter(slide => slide.kind === 'chapter-divider')).toHaveLength(3);
  });

  it('renders a requested native chart from a linked source table when page writing is unavailable', async () => {
    const title = '渠道数据回顾';
    const prompt = '# 渠道数据回顾\n## 渠道统计\n| 渠道 | 报名人数（人） |\n| --- | --- |\n| 线上 | 18 |\n| 线下 | 12 |';
    const writer = director(brief => {
      const sections = brief.documentSections as { id: string }[];
      return outline(title, [cover(title),
        { ...diagram('对照渠道报名情况', 'chart-insight', 'wide-chart', [sections[0].id]), visualIntent: 'chart' },
        freeform('核对后续安排')]);
    });
    const result = await plan({ prompt, pageCount: 3 }, writer);
    expect(result.engineMode).toBe('ai');
    const deck = await generateDeckFromOutline(result, ports);
    expect(deck.slides[1]).toMatchObject({ kind: 'chart-insight',
      chart: { type: 'horizontal-bar', categories: ['线上', '线下'], unit: '人', series: [{ values: [18, 12] }] } });
  });

  it('assigns the customer photo to a requested scene before using any remaining cover slots', async () => {
    const title = '客户工作场地';
    const result = await plan({ prompt: '做办公空间介绍', scenario: 'general-document', pageCount: 3 }, director(() => outline(title,
      [cover(title), { ...freeform('查看空间现状'), visualIntent: 'photo' }, points('对齐验收需求')])));
    const deck = await generateDeckFromOutline(result, ports);
    const photo = 'data:image/jpeg;base64,YWJj';
    const illustrated = withPitchUploadedPhotos({ ...deck, slides: deck.slides.map((page, index) => index !== 1 ? page : {
      id: page.id, title: page.title, kind: 'freeform', variant: 'two-column-story', sections: [{ heading: '场地', body: '查看客户工作场地' }],
    }) }, result, [{ name: '现场实拍.jpg', photo }]);
    expect(illustrated.slides[1]).toMatchObject({ kind: 'freeform', variant: 'photo-notes', images: [{ src: photo, origin: 'client-upload' }] });
    expect(JSON.stringify(illustrated.slides[0])).not.toContain(photo);
  });
});
