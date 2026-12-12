// @vitest-environment node
import { PDFDocument } from 'pdf-lib';
import * as xlsx from 'xlsx';
import { describe, expect, it, vi } from 'vitest';
import { extractBriefMaterial, modelPitchBrief } from '../brief-material';
import { readPitchBriefFile } from '../brief-files';
import { checkPitchBeforeSend } from '../executive-critic';
import { generateDeckFromOutline } from '../generator';
import { planPitchOutline } from '../planner';
import { refinePitchDeck } from '../refine';
import type { PitchBuilding, PitchDataPort } from '../server-data';
import { canInsertTeamSlide, reusablePitchSlide } from '../team-slides';
import { pitchDeckSchema, type PitchDeck, type PitchSlide } from '../types';

const makeDeck = (...slides: PitchSlide[]): PitchDeck => ({ title: '北京选址', themeId: 'warm-atelier', slides });
const nextStep = { kind: 'timeline', id: 'timeline', variant: 'milestone-track', title: '安排带看',
  milestones: [{ period: '本周', heading: '确认行程', body: '安排现场核验' }] } as const;
const page = { ...nextStep, milestones: [...nextStep.milestones] };
const catalog: PitchBuilding[] = [
  { id: 'a', name: '望京大厦', submarket: '望京-酒仙桥', effectiveRent: 190, vacantArea: 3200, rentPerSqmDay: 6, managementFee: 28 },
  { id: 'b', name: '商务中心', submarket: 'CBD', effectiveRent: 260, vacantArea: 3800, rentPerSqmDay: 8, managementFee: 35 },
];
const candidatePort = () => ({
  searchBuildings: vi.fn(async ({ keyword, buildingIds }: { keyword?: string; buildingIds?: string[] }) => catalog.filter(row =>
    (!keyword || row.name.includes(keyword)) && (!buildingIds || buildingIds.includes(row.id)))),
  getMarketTrends: vi.fn(async () => undefined),
  searchBrochureHighlights: vi.fn(async () => []),
  readAiReference: vi.fn(), readTopic: vi.fn(),
} satisfies PitchDataPort);

describe('需求资料入稿', () => {
  it('从微信转发提取面积、预算、报价、商圈和租期，截断私密段落', () => {
    const input = '妈妈帮转：望京办公室面积 1,500 ㎡，预算 32 万元/月\n租期 3 年\n望京大厦：报价 5.8 元/㎡/天，物业 30 元/㎡/月，免租 3 个月\n# 内部底线\n商务中心：报价 2 元/㎡/天\n额度 77 万元\n# 对外备选\n候选：商务中心';
    const material = extractBriefMaterial(input);
    expect(material).toMatchObject({ areaSqm: 1500, monthlyBudget: 320000, termMonths: 36, markets: ['望京-酒仙桥'],
      quotes: [{ name: '望京大厦', dailyRent: 5.8, managementFee: 30, rentFreeMonths: 3 }, { name: '商务中心' }] });
    expect(material.quotes[1].dailyRent).toBeUndefined();
    expect(modelPitchBrief(input)).toContain('预算 32 万元/月');
    expect(modelPitchBrief(input)).not.toMatch(/77|内部底线|报价 2 元/);
    expect(modelPitchBrief('预算 1,200 万，望京')).toBe('预算 1,200 万，望京');
  });

  it.each(['xlsx', 'xls', 'csv'] as const)('%s 读取真实报价文件，从有单位的公开列带入条款', async ext => {
    const workbook = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(workbook, xlsx.utils.aoa_to_sheet([
      ['需求面积', '1200 ㎡'], ['租期', '36 个月'], ['预算', '25 万元/月'],
      ['楼宇名称', '报价 元/㎡/月', '免租(月)', '物业费 元/㎡/月', '商圈', '客户底线'],
      ['望京大厦', 182.5, 2, 28, '望京', 111],
    ]), '报价');
    const bytes = xlsx.write(workbook, { bookType: ext, type: 'array' }) as ArrayBuffer;
    const file = new File([bytes], `报价.${ext}`);
    const material = await readPitchBriefFile(file);
    expect(material).toMatchObject({ areaSqm: 1200, termMonths: 36, monthlyBudget: 250000,
      markets: ['望京-酒仙桥'], quotes: [{ name: '望京大厦', rentFreeMonths: 2, managementFee: 28 }] });
    expect(material.quotes[0].dailyRent).toBeCloseTo(6);
    expect(JSON.stringify(material)).not.toContain('111');
  });

  it('提取 PDF 文本并对扫描件、无效格式和截图给短提示', async () => {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage();
    page.drawText('Lease term: 24 months');
    const bytes = new Uint8Array(await pdf.save());
    await expect(readPitchBriefFile(new File([bytes], 'lease.pdf'))).resolves.toMatchObject({ termMonths: 24 });
    await expect(readPitchBriefFile(new File(['invalid'], 'fake.xlsx'))).rejects.toThrow('Excel 文件无效');
    await expect(readPitchBriefFile(new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10])], 'shot.png', { type: 'image/png' }))).rejects.toThrow('截图请粘贴关键文字');
  });

  it('附件结构进入大纲和测算，公开原文可写作，私密口径和备注不送模', async () => {
    const ports = candidatePort();
    const write = vi.fn();
    const briefMaterial = extractBriefMaterial('望京面积 1800 ㎡\n租期 4 年\n月预算 25 万元\n望京大厦 报价 5.8 元/㎡/天 免租 4 个月');
    const plan = await planPitchOutline({ prompt: '办公选址，比价，私密底线 123456', briefMaterial }, ports, { write });
    expect(plan).toMatchObject({ privateBrief: true, assumptions: { areaSqm: 1800, termMonths: 48 } });
    expect(plan.candidates[0].name).toBe('望京大厦');
    const deck = await generateDeckFromOutline({ ...plan, slides: [...plan.slides.slice(0, 1),
      { id: 'cash', kind: 'cost-model', variant: 'executive-ledger', title: '租赁成本', purpose: '统一口径' }] }, ports, { write });
    expect(deck.slides[1]).toMatchObject({ budget: 12000000, candidates: expect.arrayContaining([expect.objectContaining({ buildingName: '望京大厦', quoteRentPerSqmDay: 5.8, rentFreeMonths: 4 })]) });
    expect(JSON.stringify(deck)).not.toContain('123456');
    expect(write).toHaveBeenCalled();
    expect(JSON.stringify(write.mock.calls)).not.toContain('123456');
    write.mockClear();
    expect(ports.searchBrochureHighlights).toHaveBeenCalled();

    const plain = makeDeck({ ...page, speakerNotes: '512947 仅供口播' });
    await refinePitchDeck({ deck: plain, activeSlideId: page.id, scope: 'slide', instruction: '重写 512947 仅供口播' }, { write });
    expect(write).not.toHaveBeenCalled();
  });

  it('全期预算跨输入框和附件确认租期后写入测算，口径不明时停用预算', async () => {
    const ports = candidatePort();
    const term = extractBriefMaterial('租期 36 个月');
    const plan = await planPitchOutline({ prompt: '望京办公选址，面积 1800 ㎡，总预算 900 万元', briefMaterial: term }, ports);
    expect(plan.briefMaterial).toMatchObject({ monthlyBudget: 250000, budgetInput: { amount: 9000000, period: 'term' } });
    expect(plan.dataNotes.join(' ')).not.toContain('预算期间待核对');
    const cost = { id: 'cash', kind: 'cost-model', variant: 'executive-ledger', title: '租赁成本', purpose: '统一口径' } as const;
    const deck = await generateDeckFromOutline({ ...plan, assumptions: { ...plan.assumptions, termMonths: 48 }, slides: [plan.slides[0], cost] }, ports);
    expect(deck.slides[1]).toMatchObject({ budget: 9000000 });
    const unknown = await planPitchOutline({ prompt: '望京办公选址，面积 1800 ㎡，预算 900 万元', briefMaterial: term }, ports);
    expect(unknown.briefMaterial?.monthlyBudget).toBeUndefined();
    expect(unknown.dataNotes).toContain('预算期间待核对，暂未纳入筛选与测算');
  });
});

describe('发前检查', () => {
  const base = { id: 'opening', kind: 'cover', variant: 'minimal-center', title: '建议首选甲楼', recommendation: '首选甲楼' } as const;
  const cost = { id: 'comparison', kind: 'comparison', variant: 'matrix-table', title: '比较报价',
    columns: [{ key: 'rent', label: '租金报价' }], options: [{ name: '甲楼', values: { rent: 300 } }, { name: '乙楼', recommended: true, values: { rent: 240 } }] } as const;
  const compare = { ...cost, columns: [...cost.columns], options: [...cost.options] };
  const waterfall: PitchSlide = { id: 'waterfall', kind: 'cost-waterfall', variant: 'bridge', title: '谈判目标', unit: '万元',
    start: { label: '原价', value: 1000 }, adjustments: [{ label: '降价', value: -50 }], endLabel: '目标', budget: 900,
    actions: [{ heading: '核价', body: '向业主索要报价' }] };
  const location: PitchSlide = { id: 'location', kind: 'location-schematic', variant: 'transit', title: '地铁便捷',
    commutes: [{ label: '预计步行', value: '10 分钟' }], properties: [], routes: [], insights: [{ heading: '距离', body: '预计步行 10 分钟' }] };

  it('命中全部五种硬伤，每次最多三条，修补保留原始数字并可再次检查', () => {
    const original = makeDeck(base, compare, waterfall, location);
    expect(checkPitchBeforeSend(original).map(issue => issue.id)).toEqual(['budget', 'cost', 'recommendation']);
    let deck = original;
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const issue = checkPitchBeforeSend(deck)[0];
      expect(issue).toBeDefined();
      ids.push(issue.id);
      deck = pitchDeckSchema.parse(issue.apply(deck));
    }
    expect(ids).toEqual(['budget', 'cost', 'recommendation', 'commute', 'next-step']);
    expect(checkPitchBeforeSend(deck)).toEqual([]);
    expect(deck.slides.find(item => item.id === 'waterfall')).toMatchObject({ budget: 900, start: { value: 1000 } });
    expect(deck.slides.find(item => item.id === 'location')).toMatchObject({ commutes: location.commutes });
    expect(original.slides[0].title).toBe('建议首选甲楼');
  });

  it('识别有实测时长、测算口径和明确节点的稿件', () => {
    const locationWithTime = { ...location, commutes: [{ label: '实测步行', value: '8 分钟' }] };
    expect(checkPitchBeforeSend(makeDeck(locationWithTime, { ...compare, sourceNote: '36 个月净有效租金' }, page))).toEqual([]);
  });
});

describe('团队模板隐私', () => {
  it('按语境区分内部稿里的商圈招商和楼宇报价与普通招商招聘', () => {
    const page = (title: string, heading = '本周安排', body = '下周复核') => ({
      id: 'team-template', kind: 'freeform' as const, variant: 'two-column-story' as const, title, sections: [{ heading, body }],
    });
    for (const commercial of [
      page('CBD 招商方案'), page('国贸招商安排'), page('区域进展', '候选楼宇', '本轮书面报价已收到'),
      page('Weekly agenda', 'Building quotes', 'Review the numbers'),
    ]) {
      expect(canInsertTeamSlide(commercial, true)).toBe(false);
      expect(canInsertTeamSlide(commercial, false)).toBe(true);
    }
    for (const neutral of [page('秋季招聘方案'), page('渠道招商方案'), page('合作伙伴招商', '本周进展', '更新产品渠道报价')]) {
      expect(canInsertTeamSlide(neutral, true)).toBe(true);
    }
  });

  it('剥离私密备注、客户标记、预算和私图，仅留下公开图库与版式', () => {
    const draft = { kind: 'dual-showcase', id: 'private-project', variant: 'side-by-side', title: '候选对照',
      speakerNotes: '仅供我口播', clientLogo: { src: 'private-logo' }, sourceNote: '只在客户项目留存',
      takeaway: '客户底线 5555 元',
      properties: [
        { name: '甲楼', submarket: 'CBD', tagline: '甲楼', image: { src: 'data:image/jpeg;base64,private', alt: '私图' },
          facts: [{ label: '净高', value: '2.8m' }, { label: '客户名称', value: '机密公司' }, { label: '面积', value: '1200㎡' }] },
        { name: '乙楼', submarket: 'CBD', tagline: '乙楼', image: { src: '/pitch-studio/cover-headquarters-facade.webp', alt: '图库' },
          facts: [{ label: '净高', value: '2.7m' }, { label: '独立空调', value: '有' }, { label: '面积', value: '1300㎡' }] },
      ] };
    const reusable = reusablePitchSlide(draft);
    expect(reusable).toMatchObject({ id: 'team-template', title: '候选对照', properties: [{}, { image: draft.properties[1].image }] });
    expect(JSON.stringify(reusable)).not.toMatch(/speakernotes|private|私图|5555|机密公司|客户名称|只在客户项目/i);
  });
});
