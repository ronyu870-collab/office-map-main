// @vitest-environment node
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import { exportPitchV2Pdf } from '../export-pdf';
import { exportPitchV2Pptx } from '../export-pptx';
import { generateDeckFromOutline } from '../generator';
import { classicPitchHref, pitchEntryInput } from '../handoff';
import { pitchTones, pitchWritingStyle } from '../locale';
import { pitchIntent, planPitchOutline } from '../planner';
import { refinePitchDeck } from '../refine';
import { createPitchPreset, pitchPresets } from '../sample-deck';
import type { PitchDataPort } from '../server-data';
import { layoutPitchPage } from '../themes';
import { auditPitchDeck } from '../visual-audit';
import type { PitchSlide } from '../types';

const sample = createPitchPreset('law-firm').deck;
const a = '11111111-1111-4111-8111-111111111111';
const b = '22222222-2222-4222-8222-222222222222';
const projectId = '33333333-3333-4333-8333-333333333333';

describe('工作台语言与行业语气', () => {
  it('四套预设在三种语言下都通过版面审计，并保持测算数字', () => {
    for (const { id } of pitchPresets) {
      for (const language of ['zh', 'en', 'bilingual'] as const) {
        const { deck, plan } = createPitchPreset(id, language);
        expect(plan.language).toBe(language);
        expect(deck.language).toBe(language);
        expect(auditPitchDeck(deck)).toEqual([]);
      }
    }
    expect(Object.keys(pitchTones)).toHaveLength(4);
    expect(new Set(Object.keys(pitchTones).map(tone => pitchWritingStyle('en', tone as keyof typeof pitchTones))).size).toBe(4);
  });

  it.each(['en', 'bilingual'] as const)('原生 %s PDF、PPTX 与英文演讲备注', async language => {
    const preset = createPitchPreset('law-firm', language);
    const deck = { ...preset.deck, slides: preset.deck.slides.slice(0, 4) };
    const [pdf, pptx] = await Promise.all([exportPitchV2Pdf(deck), exportPitchV2Pptx(deck)]);
    const document = await PDFDocument.load(pdf);
    expect(document.getPageCount()).toBe(4);
    const zip = await JSZip.loadAsync(pptx);
    const cover = await zip.file('ppt/slides/slide1.xml')!.async('string');
    expect(cover).toContain('Colliers');
    expect(cover).toContain('en-US');
    if (language === 'bilingual') expect(cover).toContain('律所北京选址');
    expect(await zip.file('ppt/notesSlides/notesSlide2.xml')!.async('string')).toContain('RMB 5.40m');
    const summary = layoutPitchPage(deck, deck.slides[1], 1);
    expect(summary.marks.some(mark => mark.kind === 'text' && mark.text.includes('Next steps'))).toBe(true);
  }, 25_000);
});

describe('新版式调稿', () => {
  const kinds = [
    ['executive-summary', '执行摘要'], ['dual-showcase', '楼宇对标'], ['cost-waterfall', '谈判成本瀑布'],
    ['positioning-matrix', '四象限矩阵'], ['location-schematic', '区位交通'],
    ['stacking-plan', '楼层叠楼销控'], ['credentials-team', '顾问团队'], ['closing-contact', '封底'],
  ] as const;
  it.each(kinds)('按要求插入 %s 原生版式', async (kind, topic) => {
    const result = await refinePitchDeck({ deck: sample, activeSlideId: sample.slides[0].id, instruction: `加一页${topic}`, scope: 'slide' });
    expect(result.deck.slides[1].kind).toBe(kind);
    expect(result.focusSlideId).toBe(result.deck.slides[1].id);
  });

  it('整套润色覆盖正文，保留图表、点位、楼层与讲稿；备注按明确指令更新', async () => {
    const result = await refinePitchDeck({ deck: { ...sample, tone: 'corporate-finance' }, activeSlideId: sample.slides[1].id, instruction: '精炼正文', scope: 'deck' }, {
      write: async ({ slots, tone }) => {
        expect(tone).toBe('corporate-finance');
        expect(slots.some(slot => slot.path.endsWith('speakerNotes'))).toBe(false);
        const updates: Record<string, string> = {
          's1.actions.0.body': '核对空间及客户动线', 's3.actions.0.body': '要求书面确认免租', 's8.message': '请与顾问确认带看安排',
        };
        return Object.fromEntries(slots.filter(({ path }) => Object.hasOwn(updates, path)).map(({ path }) => [path, updates[path]]));
      },
    });
    expect(result.mode).toBe('ai');
    const exec = result.deck.slides[1];
    const original = sample.slides[1];
    expect(exec).toMatchObject({ kind: 'executive-summary', actions: [{ body: '核对空间及客户动线' }, expect.anything(), expect.anything()] });
    expect(exec.speakerNotes).toBe(original.speakerNotes);
    expect(exec.kind === 'executive-summary' && exec.bars).toEqual(original.kind === 'executive-summary' && original.bars);
    expect(result.deck.slides[3]).toMatchObject({ kind: 'cost-waterfall', adjustments: [{ value: -68 }, { value: -52 }, { value: 15 }] });
    expect(result.deck.slides[4]).toEqual(sample.slides[4]);
    expect(result.deck.slides[6]).toEqual(sample.slides[6]);
    expect(auditPitchDeck(result.deck)).toEqual([]);
    const write = vi.fn();
    const privateText = '商务底线  80 万元';
    const notes = await refinePitchDeck({
      deck: { ...sample, slides: sample.slides.map(slide => slide.id === original.id ? { ...slide, speakerNotes: privateText } : slide) },
      activeSlideId: original.id, instruction: `调整演讲备注：${privateText}`, scope: 'slide',
    }, { write });
    expect(notes.deck.slides[1].speakerNotes).toBe('商务底线 80 万元');
    expect(write).not.toHaveBeenCalled();
  });
});

describe('跨模块入稿', () => {
  it('在 V2 保留比较字段和分楼季度，重新读取获权数据并继承项目租期面积', async () => {
    const source = { kind: 'buildings', buildingIds: [a, b],
      comparison: { targetId: a, fields: ['vacant_area', 'net_effective_rent'], periods: ['2026-Q1', '2025-Q4'] } } as const;
    const hash = '#add-to-pitch=' + encodeURIComponent(JSON.stringify({ source, language: 'en', caseProject: projectId }));
    const route = pitchEntryInput(new URL('https://example.test/intelligence/pitch?project=' + projectId + hash));
    expect(route).toMatchObject({ classic: false, language: 'en', projectId, handoff: { source } });
    expect(pitchEntryInput(new URL('https://example.test/intelligence/pitch?classic=1' + hash)).classic).toBe(true);
    const compare: PitchSlide = { id: 'handoff-reference-1', kind: 'comparison', variant: 'matrix-table', title: 'Selected comparison',
      columns: [{ key: 'space', label: 'Available area' }],
      options: [{ name: 'CP Center', values: { space: 900 } }, { name: 'FFC', values: { space: 1400 } }] };
    const readHandoff = vi.fn(async () => ({ buildingIds: [a, b], period: '2026-Q1', periods: { [a]: '2026-Q1', [b]: '2025-Q4' },
      pages: [compare], fingerprint: 'a'.repeat(64), brief: '1,500 sqm for 48 months · 谈判底线每月 80 万元' }));
    const searchBuildings = vi.fn<PitchDataPort['searchBuildings']>(async ({ buildingIds, period }) => (buildingIds ?? []).map(id =>
      ({ id, name: id === a ? '正大中心' : '财富金融中心', submarket: 'CBD', quarterLabel: period })));
    const ports: PitchDataPort = { readHandoff, searchBuildings, getMarketTrends: async () => undefined,
      searchBrochureHighlights: async () => [], readTopic: vi.fn(), readAiReference: vi.fn() };
    const plan = await planPitchOutline({ prompt: 'Compare the shortlisted buildings', handoff: route.handoff!, language: route.language,
      projectId: route.projectId, tone: 'professional-services' }, ports);
    expect(plan.assumptions).toMatchObject({ areaSqm: 1500, termMonths: 48 });
    expect(plan.clientSummary).not.toMatch(/底线|80 万元/);
    expect(plan.handoffFingerprint).toBe('a'.repeat(64));
    expect(plan.candidates.map(item => [item.id, item.quarterLabel])).toEqual([[a, '2026-Q1'], [b, '2025-Q4']]);
    expect(plan.slides[1]).toMatchObject({ id: compare.id, handoffEvidence: true });
    const deck = await generateDeckFromOutline(plan, ports);
    expect(readHandoff).toHaveBeenCalledTimes(2);
    expect(searchBuildings).toHaveBeenCalledWith({ buildingIds: [b], limit: 1, period: '2025-Q4' });
    readHandoff.mockImplementationOnce(async () => ({ buildingIds: [a,b], period: '2026-Q1', periods: { [a]: '2026-Q1', [b]: '2025-Q4' },
      pages: [compare], fingerprint: 'b'.repeat(64), brief: '1,500 sqm for 48 months' }));
    await expect(generateDeckFromOutline(plan, ports)).rejects.toThrow('PITCH_HANDOFF_CHANGED');
    expect(deck.handoffFingerprint).toBe(plan.handoffFingerprint);
    expect(deck).toMatchObject({ language: 'en', tone: 'professional-services', restrictedSource: true, slides: [expect.anything(), compare, ...deck.slides.slice(2)] });
  });

  it('季度研究引用带原版期次，直接打开新版', () => {
    const source = { kind: 'quarterly-research', edition: '2026Q2' };
    const route = pitchEntryInput(new URL('https://example.test/intelligence/pitch#add-to-pitch=' +
      encodeURIComponent(JSON.stringify({ source, language: 'bilingual' }))));
    expect(route).toMatchObject({ classic: false, language: 'bilingual', handoff: { source } });
  });
});

it('项目原链接打开原稿，独立参数启动新版，返回路径保留项目 ID', () => {
  const base = 'https://example.test/intelligence/pitch';
  expect(pitchEntryInput(new URL(base + '?project=' + projectId))).toMatchObject({ classic: true, projectId });
  expect(pitchEntryInput(new URL(base + '?fromProject=' + projectId))).toMatchObject({ classic: false, projectId });
  expect(classicPitchHref(projectId)).toContain('project=' + projectId);
});

it.each([
  ['预计装修 6 个月，租期 5 年', 60, false],
  ['租期五年', 60, false],
  ['租期三十六个月', 36, false],
  ['预计装修 6 个月', 36, true],
  ['先装修三个月，五年租期', 60, false],
])('租期参数优先于装修期 %s', (prompt, termMonths, assumedTerm) => {
  expect(pitchIntent(prompt)).toMatchObject({ termMonths, assumedTerm });
});

it.each(['en', 'bilingual'] as const)('模型不可用时专题页仍使用 %s', async language => {
  const { deck } = createPitchPreset('law-firm', language);
  const output = await refinePitchDeck({ deck, activeSlideId: deck.slides[0].id, scope: 'slide', instruction: 'Add a slide on commute' },
    { write: async () => { throw new Error('timeout'); } });
  const inserted = output.deck.slides[1];
  expect(inserted).toMatchObject({ kind: 'freeform', subtitle: expect.stringContaining('Verify conditions') });
  expect(inserted.kind === 'freeform' && inserted.sections[0].body).toContain('Time the commute');
  const copy = JSON.stringify(inserted);
  if (language === 'en') expect(copy).not.toMatch(/\p{Script=Han}/u);
  else expect(copy).toContain('现场核验');
});

it('无候选楼宇时封面也不会带出项目私密备注，测算保留解析后的租期', async () => {
  const ports: PitchDataPort = {
    readHandoff: async () => ({ buildingIds: [], pages: [], brief: '内部客户名：阿尔法。谈判底线每月 80 万元。租期五年' }),
    searchBuildings: async () => [], searchBrochureHighlights: async () => [], getMarketTrends: async () => undefined,
    readTopic: vi.fn(), readAiReference: vi.fn(),
  };
  const plan = await planPitchOutline({ prompt: '生成办公选址方案', projectId }, ports);
  expect(plan.assumptions.termMonths).toBe(60);
  const deck = await generateDeckFromOutline(plan, ports);
  expect(JSON.stringify(deck)).not.toMatch(/阿尔法|底线|80 万元/);
});
