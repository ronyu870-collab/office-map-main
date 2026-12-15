// @vitest-environment node
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import JSZip from 'jszip';
import { SaxesParser } from 'saxes';
import { describe, expect, it, vi } from 'vitest';
import { readPitchBriefDocument, readPitchBriefFile } from '../brief-files';
import { renderDownload } from '../download';
import { generateDeckFromOutline } from '../generator';
import { pitchInterviewRequestSchema, runPitchInterview } from '../interview';
import { planPitchOutline } from '../planner';
import type { PitchBuilding, PitchDataPort } from '../server-data';
import { layoutPitchPage } from '../themes';
import { auditPitchDeck } from '../visual-audit';
import { pitchDeckSchema, type PitchDeck, type PitchSlide } from '../types';

const buildings: PitchBuilding[] = [
  '国贸三期', '北京嘉里中心', '华贸中心', '银泰中心', '环球金融中心', '远洋光华国际', '财富金融中心', '中海广场',
].map((name, index) => ({ id: 'cbd-' + index, name, submarket: 'CBD', quarterLabel: '2026-Q3',
  effectiveRent: 310 - index * 9, rentPerSqmDay: 10 - index / 5, vacancyRate: .08, totalArea: 80_000, vacantArea: 3_000 }));

function dataPort(inventory = buildings) {
  return {
    searchBuildings: vi.fn<PitchDataPort['searchBuildings']>(async ({ keyword, buildingIds, limit = 20 }) => {
      if (buildingIds) return buildingIds.flatMap(id => inventory.find(row => row.id === id) ?? []);
      return inventory.filter(row => !keyword || row.name.includes(keyword) || keyword.includes(row.name)).slice(0, limit);
    }),
    searchBrochureHighlights: vi.fn<PitchDataPort['searchBrochureHighlights']>(async () => []),
    getMarketTrends: vi.fn<PitchDataPort['getMarketTrends']>(async () => undefined),
    readAiReference: vi.fn<PitchDataPort['readAiReference']>(),
    readHandoff: vi.fn<NonNullable<PitchDataPort['readHandoff']>>(),
    readTopic: vi.fn<PitchDataPort['readTopic']>(),
  } satisfies PitchDataPort;
}

async function draft(brief: Record<string, unknown>, data = dataPort()) {
  const input = pitchInterviewRequestSchema.parse({ themeId: 'colliers-official', skip: true, ...brief });
  const interview = await runPitchInterview(input, { ports: () => data });
  expect(interview.status).toBe('ready');
  const plan = await planPitchOutline(interview.planInput, data);
  return { interview, plan, deck: await generateDeckFromOutline(plan, data) };
}

const control = '\u0000\u0002\u000B\u001F\uFFFE\uFFFF';
const longUrl = 'https://example.invalid/cbd/' + 'handoververification'.repeat(22);
const freeform = (id: string, title: string, body: string): PitchSlide => ({
  id, title, kind: 'freeform', variant: 'two-column-story',
  sections: [{ heading: '交付标准 / Handover', body }, { heading: '下一步 / Next step', body: '核对原件 / Verify the source' }],
});
const chart = (id: string, title: string, values: number[]): PitchSlide => ({
  id, title, kind: 'chart-insight', variant: 'dual-split',
  chart: { type: 'bar', unit: '人民币 / CNY', categories: ['一期 / Phase A', '二期 / Phase B', '调整 / Adjustment'],
    series: [{ name: '测算 / Model' + control, values }] },
  insights: [{ heading: '确认测算口径 / Review assumptions', body: '核对单位和量级 / Verify units and magnitude' }],
});
const columnLabels = ['租金 / Rent', '物业 / Fee', '面积 / Area', '层高 / Height', '机电 / MEP', '交通 / Access', '交付 / Timing',
  '免租 / Incentives', '电梯 / Lifts', '认证 / Rating'];
const wideTable: Extract<PitchSlide, { kind: 'comparison' }> = {
  id: 'wide-table', title: '十项条件对照 / Ten lease criteria', kind: 'comparison', variant: 'matrix-table',
  columns: columnLabels.map((label, index) => ({ key: 'dimension-' + index, label })),
  options: [
    { name: '国贸三期 / China World', values: Object.fromEntries(['300', '30', '1,500', '2.8 m', 'VAV', 'Line 1', 'Q1', '3 mo', '8', 'LEED']
      .map((value, index) => ['dimension-' + index, value])) },
    { name: '华贸中心 / China Central', values: Object.fromEntries(['290', '28', '1,450', '2.75 m', 'VAV', 'Line 1', 'Q2', '4 mo', '6', 'WELL']
      .map((value, index) => ['dimension-' + index, value])) },
  ],
};
const emptyTable: PitchSlide = { ...wideTable, id: 'empty-table', title: '等候报价 / Awaiting quotes', options: [] };
const badPhoto: PitchSlide = {
  id: 'bad-photo', title: '交付巡检 / Site inspection', kind: 'spotlight', variant: 'photo-left', buildingName: '华贸中心',
  facts: [{ label: '商圈 / District', value: 'CBD' }, { label: '交付 / Status', value: '复核 / Review' }],
  highlights: [{ heading: '现场核对 / Site check', body: '复核空调开放时段 / Confirm HVAC hours' }],
  image: { src: 'data:image/png;base64,AAAA', alt: '损坏的演练照片' },
};

const artifactDir = process.env.PITCH_CHAOS_ARTIFACT_DIR;
const nonFiniteNumber = /(?<![\p{L}\p{N}])(?:NaN|Infinity|INF)(?![\p{L}\p{N}])/u;

async function verifyOffice(archive: JSZip): Promise<number> {
  const xmlParts = archive.file(/\.(?:xml|rels)$/i);
  for (const part of xmlParts) {
    const xml = await part.async('string');
    expect(() => new SaxesParser({ xmlns: true }).write(xml).close(), part.name).not.toThrow();
    expect(xml, part.name).not.toMatch(nonFiniteNumber);
  }
  let count = xmlParts.length;
  for (const child of archive.file(/\.xlsx$/i)) count += await verifyOffice(await JSZip.loadAsync(await child.async('uint8array')));
  return count;
}

async function verifyExport(name: string, deck: PitchDeck) {
  const responses = await Promise.all([renderDownload(deck, 'pdf'), renderDownload(deck, 'pptx')]);
  expect(responses.map(response => response.status)).toEqual([200, 200]);
  const [pdf, pptx] = await Promise.all(responses.map(async response => new Uint8Array(await response.arrayBuffer())));
  const archive = await JSZip.loadAsync(pptx);
  const strictXmlParts = await verifyOffice(archive);
  expect(archive.file(/^ppt\/slides\/slide\d+\.xml$/)).toHaveLength(deck.slides.length);
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: pdf.slice(), useSystemFonts: false, useWorkerFetch: false });
  const pageText: string[] = [];
  try {
    const document = await task.promise;
    expect(document.numPages).toBe(deck.slides.length);
    for (let index = 1; index <= document.numPages; index++) {
      const page = await document.getPage(index);
      expect((await page.getOperatorList()).fnArray.length, name + ' page ' + index).toBeGreaterThan(10);
      const { items } = await page.getTextContent();
      const text = items.flatMap(item => {
        if (!('str' in item) || !item.str.trim()) return [];
        const [, , , , x, y] = item.transform;
        expect(x + item.width, item.str).toBeLessThanOrEqual(961);
        expect(y, item.str).toBeGreaterThanOrEqual(0);
        expect(y + item.height, item.str).toBeLessThanOrEqual(541);
        return [item.str];
      }).join(' ');
      expect(text.trim()).not.toBe('');
      pageText.push(text);
    }
  } finally {
    await task.destroy();
  }
  if (artifactDir) {
    await mkdir(artifactDir, { recursive: true });
    await Promise.all([
      writeFile(join(artifactDir, name + '.pdf'), pdf), writeFile(join(artifactDir, name + '.pptx'), pptx),
      writeFile(join(artifactDir, name + '.json'), JSON.stringify({
        pages: deck.slides.map(({ id, title }) => ({ id, title })), strictXmlParts,
      }, null, 2)),
    ]);
  }
  return { pageText, archive };
}

describe('PPT Studio extreme business cases', () => {
  it('keeps an English board report clean after Chinese leasing notes and stale project sources', async () => {
    const data = dataPort();
    const { interview, deck } = await draft({
      scenario: 'executive-report', language: 'en', pageCount: 4, projectId: '11111111-1111-4111-8111-111111111111',
      handoff: { source: { kind: 'buildings', buildingIds: ['22222222-2222-4222-8222-222222222222'] } }, pinnedBuildingIds: ['cbd-0'],
      prompt: 'Prepare an executive report. Decision: Approve handover checks. Revenue: USD 8,450',
      intake: { materials: [{ name: '北京租赁纪要', text: 'CBD 净有效租金：777.70 元/㎡/月\n空置率：77.7%\n交付完成率：94.6%' }] },
    }, data);
    expect(interview.planInput).toMatchObject({ projectId: undefined, handoff: undefined, pinnedBuildingIds: undefined });
    for (const port of Object.values(data)) expect(port).not.toHaveBeenCalled();
    expect(JSON.stringify(deck)).not.toMatch(/\p{Script=Han}|777\.70|77\.7|\bCBD\b/u);
    expect(JSON.stringify(deck)).toContain('8,450');
    await verifyExport('english-mixed-04', deck);
  });

  it('expands the four-page brief to cover all eight candidates without inventing rent history', async () => {
    const { plan, deck } = await draft({
      scenario: 'site-selection', prompt: '只要 4 页给区域管理层，但详细列出 CBD 8 栋写字楼 10 年历史租金。重点判断带看和议价。',
    });
    expect(plan.candidates).toHaveLength(8);
    expect(plan.slides).toHaveLength(5);
    expect(deck.slides.map(page => page.id)).toEqual(plan.slides.map(page => page.id));
    expect(deck.slides.flatMap(page => page.kind === 'comparison' ? page.options.map(item => item.name) : []))
      .toEqual(plan.candidates.map(row => row.name));
    expect(deck.slides.some(slide => slide.kind === 'comparison' || slide.kind === 'dual-showcase')).toBe(true);
    expect(deck.slides.every(slide => slide.kind !== 'chart-insight')).toBe(true);
    expect(JSON.stringify(deck.slides)).not.toMatch(/201[6-9]|202[0-5]/);
    expect(auditPitchDeck(deck).filter(issue => issue.kind === 'text-overflow')).toEqual([]);
    await verifyExport('decision-04', deck);
  });

  it('treats a named building with regex syntax literally and collapses repeat rows and aliases', async () => {
    const data = dataPort();
    const name = '华贸[A+B](一期)?';
    const absent = await draft({ scenario: 'single-building', prompt: '单楼推介\n楼名：' + name }, data);
    expect(data.searchBuildings).toHaveBeenCalledWith(expect.objectContaining({ keyword: name }));
    expect(absent.interview.notices).toContainEqual(expect.objectContaining({ code: 'no-match' }));
    expect(absent.plan.candidates).toEqual([]);
    expect(JSON.stringify(absent.deck.slides)).toContain(name);
    expect(auditPitchDeck(absent.deck).filter(issue => issue.kind === 'text-overflow')).toEqual([]);

    const first = buildings[0];
    const repeated = dataPort([first, first, { ...first, id: 'alias', name: '国贸 三期' }, buildings[1]]);
    const matched = await draft({ scenario: 'site-selection', prompt: 'CBD选址，请比较国贸三期、国贸三期、北京嘉里中心。' }, repeated);
    expect(matched.plan.candidates.map(row => row.id)).toEqual([first.id, buildings[1].id]);
    const subject = await draft({ scenario: 'single-building', prompt: '楼名：国贸三期' }, dataPort([first, first]));
    expect(subject.plan.candidates.map(row => row.id)).toEqual([first.id]);
  });

  it('rejects empty, binary and garbled text in both entry points, preserving valid Chinese encodings', async () => {
    for (const [name, data] of [
      ['blank.txt', ' \r\n\t'], ['empty.txt', ''], ['garbled.md', '租金\uFFFD'.repeat(12)],
      ['binary.csv', new Uint8Array([0x50, 0x4b, 3, 4, 0, 0xff])],
      ['invalid-utf16.txt', new Uint8Array([0xff, 0xfe, 0x16])], ['binary.txt', '%PDF-1.7 fake text'],
    ] as const) {
      const file = new File([data], name);
      await expect(readPitchBriefDocument(file)).rejects.toThrow(/文件为空|没有可读正文|乱码或二进制/);
      await expect(readPitchBriefFile(file)).rejects.toThrow(/文件为空|没有可读正文|乱码或二进制/);
    }
    // GB18030 for 北京租金 and a UTF-16 LE BOM followed by 北京.
    await expect(readPitchBriefDocument(new File([new Uint8Array([0xb1, 0xb1, 0xbe, 0xa9, 0xd7, 0xe2, 0xbd, 0xf0])], '租赁.txt')))
      .resolves.toMatchObject({ text: '北京租金' });
    await expect(readPitchBriefDocument(new File([new Uint8Array([0xff, 0xfe, 0x17, 0x53, 0xac, 0x4e])], '北京.txt')))
      .resolves.toMatchObject({ text: '北京' });
  });

  it('rejects UTF-8 re-saved mojibake while preserving normal multilingual files', async () => {
    const windows1252 = new TextDecoder('windows-1252');
    const corrupted = windows1252.decode(new TextEncoder().encode('写字楼租金统计与项目验收资料'));
    for (const text of [corrupted, 'Note: FranÃ§ais, rÃ©union, ï¿½', 'Ã¦Ã¥Ã¨ï¿½',
      'CafÃ©', 'Quarterly delivery notes for the whole team: CafÃ©', 'Ã©', 'Ã¼', 'æŸ']) {
      const file = new File([text], 'notes.txt');
      await expect(readPitchBriefDocument(file)).rejects.toThrow(/文本包含乱码/);
      await expect(readPitchBriefFile(file)).rejects.toThrow(/文本包含乱码/);
    }
    for (const text of ['写字楼租金统计与项目验收资料', 'Quarterly delivery and acceptance', '项目交付 Handover, 北京 Beijing',
      'Émilie François, Jürgen Müller, São Paulo', 'Élodie présente la réunion à Düsseldorf', 'Café']) {
      await expect(readPitchBriefDocument(new File([text], 'notes.txt'))).resolves.toMatchObject({ text });
    }
  });

  it.each([['zh', '演示页面'], ['en', 'Slide']] as const)('exports blank-after-cleaning %s titles as %s', async (language, title) => {
    const deck = pitchDeckSchema.parse({ title: '\u0000 \u0002', language, themeId: 'colliers-official', slides: [
      freeform('blank-title', '\u0000 \t \u0002', 'Confirm acceptance'),
      freeform('controls-title', control, 'Review criteria'),
    ] });
    const { pageText, archive } = await verifyExport(`blank-title-${language}`, deck);
    for (const [index, text] of pageText.entries()) {
      expect(text.replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '')).toContain(title);
      expect(await archive.file(`ppt/slides/slide${index + 1}.xml`)!.async('string')).toContain(`<a:t>${title}</a:t>`);
    }
  });

  it('exports a one-page decision and a 20-page bilingual deck with every hostile rendering case', async () => {
    const short = await draft({ scenario: 'executive-report', pageCount: 1, prompt: '一页给管理层审批交付验收。' });
    const shortExport = await verifyExport('decision-01', short.deck);
    expect(shortExport.pageText).toHaveLength(1);

    const long = await draft({ scenario: 'site-selection', language: 'bilingual', pageCount: 20,
      prompt: '北京 CBD 办公选址，给总部比较通勤、租期支出和交付安排。' });
    expect(long.deck.slides).toHaveLength(20);
    const extremes = [
      freeform('controls', '租赁条件 / Lease terms' + control, '核对甲方 & 顾问交付界面' + control),
      chart('large', '租赁成本情景 / Lease cost stress', [1e308, -1e308, 1e20]),
      chart('non-finite', '报价数据复核 / Rate check', [NaN, Infinity, -Infinity]),
      badPhoto, freeform('long-url', '原件索引 / Source reference', longUrl), emptyTable, wideTable,
    ];
    const deck: PitchDeck = { ...long.deck, title: '办公选址边界 / Office leasing' + control,
      slides: [...extremes, ...long.deck.slides.slice(extremes.length)] };
    expect(pitchDeckSchema.safeParse({ ...deck, slides: [emptyTable, wideTable] }).success).toBe(true);
    expect(auditPitchDeck({ ...deck, slides: [badPhoto, extremes[4], emptyTable, wideTable] }).map(issue => [issue.slideId, issue.kind]))
      .toEqual([['bad-photo', 'missing-photo'], ['long-url', 'text-overflow']]);
    const table = layoutPitchPage(deck, wideTable, 6).marks.find(mark => mark.kind === 'table');
    expect(table).toMatchObject({ rows: columnLabels.map(label => expect.arrayContaining([label])) });
    const result = await verifyExport('bilingual-stress-20', deck);
    expect(result.pageText).toHaveLength(20);
    expect(result.pageText[0]).toContain('Lease terms');
    expect(result.pageText[2]).toContain('Chart data unavailable');
    expect(result.pageText[3]).toContain('Confirm HVAC hours');
    expect(result.pageText[5]).toContain('暂无可比数据');
    expect(result.pageText[6]).toContain('WELL');
    expect(await result.archive.file('ppt/slides/slide7.xml')!.async('string')).toContain('<a:tbl>');
  }, 60_000);
});
