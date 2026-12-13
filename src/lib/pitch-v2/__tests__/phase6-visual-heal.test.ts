import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { SlideCanvas } from '@/src/components/pitch-v2/SlideCanvas';
import { generateDeckFromOutline } from '../generator';
import type { PitchOutlinePlan } from '../outline-types';
import { refinePitchDeck } from '../refine';
import type { PitchDataPort } from '../server-data';
import { layoutPitchPage } from '../themes';
import { auditPitchDeck, hasPitchVisualRegression, healPitchDeck, healPitchDeckSync, preservesPitchFigures } from '../visual-audit';
import type { VerifiedFactLedger } from '../fact-ledger';
import type { PitchDeck, PitchSlide } from '../types';

const deckOf = (...slides: PitchSlide[]): PitchDeck => ({ title: '项目评审', themeId: 'colliers-official', scenario: 'project-review', slides });
const story = (sections: { heading: string; body: string }[], overrides: Partial<Extract<PitchSlide, { kind: 'freeform' }>> = {}): PitchSlide => ({
  id: 'work', title: '办公条件与运营方案', kind: 'freeform', variant: 'open-story', sections, ...overrides,
});
const overflow = (deck: PitchDeck) => auditPitchDeck(deck).filter(issue => issue.kind === 'text-overflow');

describe('automatic slide repair', () => {
  it('tries a roomier layout without calling the writer or changing source figures', async () => {
    const page = story([{ heading: '方案判断', body: '候选办公楼已核实日租金 12.3456 元/㎡/天。' +
      '同步保留装修和迁移计划，核对进场时间及周末施工要求，并安排现场测量和物业交接。'.repeat(9) }],
    { variant: 'gallery-strip', images: [{ src: '/images/example.jpg', alt: '项目实景' }] });
    const write = vi.fn();
    expect(overflow(deckOf(page))).toHaveLength(1);
    const result = await healPitchDeck(deckOf(page), { write });
    expect(write).not.toHaveBeenCalled();
    expect(result.deck.slides[0]).toEqual({ ...page, variant: 'open-story' });
    expect(overflow(result.deck)).toEqual([]);
  });

  it('sends the exact overflowing field and rejects changing its units or other fields', async () => {
    const claim = '北区租金 187.25 元/㎡/月';
    const filler = '需要说明的是，';
    const subtitle = [filler + claim, ...Array.from({ length: 17 }, () => filler + '合同需完成复核')].join('。');
    const page = story([{ heading: '北区现场', body: '现场交接仍需安排施工通道与登记时间。' }], { subtitle });
    const write = vi.fn(async () => ({ edits: [{ path: 'subtitle', text: `${claim.replace('月', '日')}。合同需完成复核` },
      { path: 'sections.0.body', text: '无需现场交接' }] }));
    const result = await healPitchDeck(deckOf(page), { write });
    expect(write).toHaveBeenCalledOnce();
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ targets: [expect.objectContaining({
      path: 'subtitle', original: subtitle, maxLines: expect.any(Number), maxCharacters: expect.any(Number),
    })] }));
    expect(result.deck.slides[0]).toMatchObject({ subtitle: `${claim}。合同需完成复核。`, sections: [{ heading: '北区现场', body: '现场交接仍需安排施工通道与登记时间。' }] });
    expect(overflow(result.deck)).toEqual([]);
    const accepted = await healPitchDeck(deckOf(page), { write: async () => ({ edits: [{ path: 'subtitle', text: `${claim}。合同需完成复核` }] }) });
    expect(accepted.deck.slides[0].subtitle).toBe(`${claim}。合同需完成复核`);
  });

  it('never substitutes a different exact figure, qualifier or measured rate', () => {
    const original = '报价为 RMB 1,222.25/m²/mo，比上期高 2.5个百分点，免租一个月，交付面积 350 square metres。';
    for (const changed of [original.replace('mo', 'day'), original.replace('2.5个百分点', '2.5%'),
      original.replace('一个月', '一年'), original.replace('metres', 'feet'), original.replace('1,222.25', '1,222.2')]) {
      expect(preservesPitchFigures(original, changed)).toBe(false);
    }
    expect(preservesPitchFigures(original, original.replace('报价为', '报价'))).toBe(true);
  });

  it('fits genuinely shorter, fact-grounded copy without changing business scope', async () => {
    const subtitle = [
      '在这里需要说明的是，仅在业主签署消防验收单之后，项目组才可以在2026年12月将验收单上传到双方共享目录，并且以书面的方式通知运营组进行查收',
      '需要指出的是，在物业完成许可审核之前，承包商需要对南区施工清单进行复核，未经物业书面同意不得入场',
      '有必要补充说明的是，青禾中心2026年12月的净有效租金为187.25 元/㎡/月，报价不含物业管理费',
    ].join('；');
    const concise = [
      '仅在业主签署消防验收单后，项目组才可在2026年12月将验收单上传至双方共享目录，并书面通知运营组查收',
      '物业完成许可审核前，承包商需对南区施工清单复核，未经物业书面同意不得入场',
      '青禾中心2026年12月的净有效租金为187.25 元/㎡/月，报价不含物业管理费',
    ].join('；');
    const page = story([{ heading: '交付安排', body: '按双方确认的清单交付' }], { subtitle });
    const deck: PitchDeck = { ...deckOf(page), scenario: 'site-selection' };
    const rent = { id: 'quoted-rent', source: 'building', label: '净有效租金', subject: '青禾中心', period: '2026年12月', value: '187.25 元/㎡/月' } as const;
    const ledger: VerifiedFactLedger = { office: true, propertyNames: ['青禾中心', '青岚中心'], facts: [rent] };
    const write = (text: string) => vi.fn(async () => ({ edits: [{ path: 'subtitle', text }] }));
    expect(overflow(deck)).toHaveLength(1);
    expect(healPitchDeckSync(deck).deck).toBe(deck);
    const approved = write(concise);
    const fixed = await healPitchDeck(deck, { write: approved, ledger });
    expect(approved).toHaveBeenCalledWith(expect.objectContaining({ factLedger: [rent] }));
    expect(fixed.deck.slides[0]).toMatchObject({ ...page, subtitle: concise });
    expect(overflow(fixed.deck)).toEqual([]);

    for (const [description, changed] of [
      ['quantity', concise.replace('187.25', '178.25')],
      ['unit', concise.replace('/月', '/天')],
      ['entity', concise.replace('青禾中心', '青岚中心')],
      ['condition', concise.replace('仅在业主签署消防验收单后，', '')],
      ['exclusive condition', concise.replace('仅在业主签署消防验收单后', '业主签署消防验收单后')],
      ['polarity', concise.replace('不得入场', '可以入场')],
      ['time boundary', concise.replace('物业完成许可审核前', '物业完成许可审核后')],
      ['scope', concise.replace('报价不含物业管理费', '')],
      ['clause attachment', concise.replace('验收单后，', '验收单后；')],
    ] as const) {
      expect((await healPitchDeck(deck, { write: write(changed), ledger })).deck, description).toBe(deck);
    }
  });

  it('condenses different phrasings of the same handover instruction while retaining its deadline', async () => {
    const subtitle = [
      '在这里需要说明的是，在北区签收验收单之前，项目组需要将交付清单上传到共享目录，并且以书面的方式通知运营组进行查收',
      '需要指出的是，北区签收验收单前，项目组需要将交付清单上传至共享目录，并采用书面形式通知运营组查收',
      '有必要补充说明的是，在北区签收验收单之前，项目组需将交付清单上传至共享目录，并以书面形式通知运营组进行查收',
      '值得注意的是，北区签收验收单前，项目组需将交付清单上传到共享目录，并且书面通知运营组查收',
      '需要说明的是，在北区签收验收单之前，项目组需要将交付清单上传到共享目录，并书面通知运营组进行查收',
      '在这里需要指出的是，北区签收验收单前，项目组需要将交付清单上传至共享目录，并以书面的方式通知运营组查收',
    ].join('。');
    const concise = '北区签收验收单前，项目组需将交付清单上传至共享目录，并书面通知运营组查收';
    const deck = deckOf(story([{ heading: '交接安排', body: '交付安排由项目组负责' }], { subtitle }));
    const ledger: VerifiedFactLedger = { office: false, propertyNames: [], facts: [
      { id: 'original-instructions', source: 'document', label: '原稿', value: subtitle },
    ] };
    const write = (text: string) => async () => ({ edits: [{ path: 'subtitle', text }] });
    expect(subtitle.length).toBeGreaterThan(280);
    expect(concise.length).toBeLessThan(40);
    expect(overflow(deck)).toHaveLength(1);
    expect(healPitchDeckSync(deck).deck).toBe(deck);
    const fixed = await healPitchDeck(deck, { write: write(concise), ledger });
    expect(fixed.deck.slides[0].subtitle).toBe(concise);
    expect(overflow(fixed.deck)).toEqual([]);
    const missingDeadline = await healPitchDeck(deck, { write: write(concise.replace('北区签收验收单前，', '')), ledger });
    expect(missingDeadline.deck).toBe(deck);
  });

  it('creates adjacent conclusion pages only after validating ordered independent groups that both fit', async () => {
    const north = Array.from({ length: 27 }, (_, index) => `北区第${index + 1}项已逐一核对设备清单和验收记录`).join('；');
    const south = Array.from({ length: 27 }, (_, index) => `南区工序${index + 1}由承包商复核进场时段和消防通道`).join('；');
    const page = story([{ heading: '优先复核北区交接清单', body: north },
      { heading: '确认南区下周施工安排', body: south }], { speakerNotes: '保留原来口播' });
    const tail = story([{ heading: '区域更新', body: '在下周项目会上提交签批。' }], { id: 'tail' });
    const write = vi.fn(async () => ({ edits: [] }));
    const split = vi.fn(async () => ({ groups: [{ title: '优先复核北区交接清单', indices: [0] },
      { title: '确认南区下周施工安排', indices: [1] }] }));
    expect(overflow(deckOf(page))).toHaveLength(1);
    const result = await healPitchDeck(deckOf(page, tail), { write, split, eligible: new Set(['work']) });
    expect(write).toHaveBeenCalledOnce();
    expect(split).toHaveBeenCalledOnce();
    expect(result.deck.slides).toEqual([
      { ...page, title: '优先复核北区交接清单', subtitle: page.title, sections: [{ heading: '—', body: north }] },
      { ...page, id: 'work-topic', title: '确认南区下周施工安排', subtitle: undefined, speakerNotes: undefined,
        sections: [{ heading: '—', body: south }] },
      tail,
    ]);
    expect(overflow(result.deck)).toEqual([]);
    const retry = await healPitchDeck(deckOf(page), { allowSplit: false, write, split });
    expect(retry.deck.slides).toEqual([page]);
    expect(split).toHaveBeenCalledOnce();
    const bad = await healPitchDeck(deckOf(page), { split: async () => ({ groups: [{ title: '核对事项', indices: [0] },
      { title: '核对事项（续）', indices: [1] }] }) });
    expect(bad.deck.slides).toEqual([page]);
    const repeated = story([{ heading: '优先复核北区交接清单', body: north },
      { heading: '建议核对交接前北区的清单', body: north.replaceAll('逐一', '逐项') }]);
    const duplicateTopics = await healPitchDeck(deckOf(repeated), { split: async () => ({ groups: [
      { title: '优先复核北区交接清单', indices: [0] }, { title: '建议核对交接前北区的清单', indices: [1] },
    ] }) });
    expect(duplicateTopics.deck.slides).toEqual([repeated]);
  });

  it('keeps locked and original-source pages intact and treats intentionally airy pages separately', async () => {
    const body = '需要说明的是，'.repeat(125) + '核对排期';
    const locked = story([{ heading: '核对排期', body }], { locked: true });
    const source = story([{ heading: '核对排期', body }], { id: 'source', sourcePageIds: ['attachment-1'] });
    const sparse = story([{ heading: '下周复核', body: '确认排期' }], { id: 'sparse', variant: 'two-column-story' });
    const divider: PitchSlide = { id: 'divider', kind: 'chapter-divider', variant: 'dark-split', title: '计划', chapter: 2, verdict: '复核', agenda: [] };
    const deck = deckOf(locked, source, sparse, divider);
    const write = vi.fn();
    const split = vi.fn();
    const fixed = await healPitchDeck(deck, { write, split });
    expect(write).not.toHaveBeenCalled();
    expect(split).not.toHaveBeenCalled();
    expect(auditPitchDeck(deck).filter(issue => issue.kind === 'sparse-body').map(issue => issue.slideId)).toEqual(['sparse']);
    expect(fixed.deck.slides).toEqual([locked, source, { ...sparse, variant: 'open-story' }, divider]);
    expect(healPitchDeckSync(deck)).toEqual(fixed);
  });

  it('keeps the compact content geometry in the canvas and export layout while locked', () => {
    const original = story([{ heading: '下周复核', body: '确认排期' }]);
    const locked = { ...original, locked: true };
    const markup = (slide: PitchSlide) => renderToStaticMarkup(createElement(SlideCanvas, {
      slide, themeId: 'colliers-official', deckTitle: '项目评审', pageNumber: 1, onChange: () => undefined,
    }));
    expect(markup(original)).toContain('data-compact="true"');
    expect(markup(locked)).toBe(markup(original));
    const geometry = layoutPitchPage(deckOf(original), original, 0);
    expect(geometry.marks).toContainEqual(expect.objectContaining({ text: '确认排期', box: expect.objectContaining({ y: 163 }) }));
    expect(layoutPitchPage(deckOf(locked), locked, 0)).toEqual(geometry);
  });

  it('rolls back an overflowing variant independently and previews the successful reflow', async () => {
    const crowded = story([{ heading: '项目情况', body: Array.from({ length: 25 }, (_, index) => `候选空间第${index + 1}项已核实施工位置和运营条件`).join('。') }],
      { variant: 'gallery-strip', images: [{ src: '/images/example.jpg', alt: '项目实景' }] });
    const sparse = story([{ heading: '下周复核', body: '确认排期' }], { id: 'sparse', variant: 'two-column-story' });
    const deck = deckOf(crowded, sparse);
    expect(overflow(deck).map(issue => issue.slideId)).toEqual(['work']);
    const fixed = await healPitchDeck(deck);
    expect(fixed.deck.slides).toEqual([crowded, { ...sparse, variant: 'open-story' }]);
    expect(fixed.fixes).toEqual(['第 2 页已调整排版']);
    expect(hasPitchVisualRegression(deck, fixed.deck)).toBe(false);
    expect(healPitchDeckSync(deck)).toEqual(fixed);
    const result = await refinePitchDeck({ deck, activeSlideId: 'work', scope: 'deck', instruction: '优化排版', visualRepair: true });
    expect(result.rejected).toBeUndefined();
    expect(result.affectedSlideIds).toEqual(['sparse']);
    expect(result.deck.slides).toEqual(fixed.deck.slides);
  });

  it('withholds private original fields and split topics from both writers while still fixing layout locally', async () => {
    const north = Array.from({ length: 27 }, (_, index) => `北区第${index + 1}项已逐一核对设备清单和验收记录`).join('；');
    const south = Array.from({ length: 27 }, (_, index) => `南区工序${index + 1}由承包商复核进场时段和消防通道`).join('；');
    const secret = story([{ heading: '优先复核北区交接清单', body: `北区租金 187.25 元/㎡/月。${north}` },
      { heading: '确认南区下周施工安排', body: south }]);
    const sparse = story([{ heading: '下周复核', body: '确认排期' }], { id: 'sparse', variant: 'two-column-story' });
    const open = deckOf(secret, sparse);
    const write = vi.fn(async () => ({ edits: [] }));
    const split = vi.fn(async () => ({ groups: [] }));
    expect(overflow(open)).toHaveLength(1);
    await healPitchDeck(open, { write, split });
    expect(write).toHaveBeenCalledOnce();
    expect(split).toHaveBeenCalledOnce();
    write.mockClear();
    split.mockClear();
    const deck: PitchDeck = { ...open, privateBrief: true };
    const resolveLedger = vi.fn();
    const repaired = await healPitchDeck(deck, { write, split, resolveLedger });
    const refined = await refinePitchDeck({ deck, activeSlideId: 'work', scope: 'deck', instruction: '优化排版', visualRepair: true },
      { writeVisualCompression: write, splitVisualPage: split, loadFactLedger: resolveLedger });
    expect(write).not.toHaveBeenCalled();
    expect(split).not.toHaveBeenCalled();
    expect(resolveLedger).not.toHaveBeenCalled();
    expect(repaired.deck.slides).toEqual([secret, { ...sparse, variant: 'open-story' }]);
    expect(refined.deck.slides).toEqual(repaired.deck.slides);
  });

  it('keeps a named contact field out of visual model inputs on a public deck', async () => {
    const names = '林晓宁、周宜安、陈其文、'.repeat(55) + '赵向明';
    const subtitle = '北区验收安排须与承包商施工排期及物业准入条件对齐。'.repeat(12);
    const page = story([{ heading: '客户联系人', body: names }, { heading: '确认南区下周施工安排', body: '资料经物业签收后交接。' }], { subtitle });
    const write = vi.fn(async () => ({ edits: [] }));
    const split = vi.fn(async () => ({ groups: [] }));
    await healPitchDeck(deckOf(page), { write, split });
    expect(write).toHaveBeenCalledWith(expect.objectContaining({
      targets: [expect.objectContaining({ path: 'subtitle', original: subtitle })],
    }));
    expect(split).not.toHaveBeenCalled();
  });

  it('propagates the private brief marker before the generator chooses a rendering branch', async () => {
    const ports: PitchDataPort = {
      readAiReference: vi.fn(), readTopic: vi.fn(), searchBuildings: async () => [], getMarketTrends: async () => undefined,
      searchBrochureHighlights: async () => [],
    };
    const purpose = ['项目组需复核完整现场记录', ...Array<string>(13).fill('需要说明的是，项目组需复核完整现场记录')].join('。');
    const plan: PitchOutlinePlan = {
      title: '北区交接安排', clientSummary: '核对验收与交付安排', prompt: '北区项目复盘与交接安排', themeId: 'colliers-official',
      authoring: 'guided', scenario: 'project-review', assumptions: { areaSqm: 1, termMonths: 1, fitOutPerSqm: 0, depositMonths: 0 },
      candidates: [], dataNotes: [], engineMode: 'structured',
      slides: [{ id: 'handover', kind: 'closing-contact', variant: 'colliers-signature', title: '核对验收范围', purpose, manualPurpose: true }],
    };
    const compress = vi.fn(async () => ({ edits: [] }));
    await generateDeckFromOutline(plan, ports, { writeVisualCompression: compress });
    expect(compress).toHaveBeenCalledOnce();
    compress.mockClear();
    const privatePlan: PitchOutlinePlan = { ...plan, briefMaterial: { quotes: [], markets: [], review: ['private-boundary'] } };
    const generated = await generateDeckFromOutline(privatePlan, ports, { writeVisualCompression: compress });
    const document = await generateDeckFromOutline({ ...privatePlan, scenario: 'general-document',
      prompt: '# 北区交接安排\n\n## 资料流转\n\n承包商先核对验收记录，再交给运营组确认。',
    }, ports, { writeVisualCompression: compress });
    expect(compress).not.toHaveBeenCalled();
    expect(generated).toMatchObject({ privateBrief: true });
    expect(document).toMatchObject({ privateBrief: true });
    expect(overflow(generated)).toEqual([]);
  });
});

it('交付优化对 300 字墙按原顺序拆解，完整保留表格、数字、锁页位置和原稿', async () => {
  const body = Array.from({ length: 15 }, (_, i) => `第${i + 1}区预算${112 + i}.50万元，需签字确认后再施工。`).join('');
  const wall = story([{ heading: '施工前先确认预算', body }], { speakerNotes: '这是内部讲稿' });
  const columns = Array.from({ length: 5 }, (_, i) => ({ key: 'c' + i, label: '成本' + i }));
  const comparison: PitchSlide = { id: 'compare', kind: 'comparison', variant: 'cards-2-3', title: '按阶段比较投入',
    columns, options: Array.from({ length: 4 }, (_, row) => ({ name: '园区' + row,
      values: Object.fromEntries(columns.map(({ key }, i) => [key, row * 100 + i])) })) };
  const locked = { ...wall, id: 'lock', locked: true };
  const source = { ...wall, id: 'faithful', sourcePageIds: ['origin'] };
  const deck: PitchDeck = { ...deckOf(wall, comparison, locked, source), scenario: 'site-selection' };
  const write = vi.fn(async () => ({ edits: [{ path: 'sections.0.body', text: '改为 999 万元。' }] }));
  const result = await refinePitchDeck({ deck, activeSlideId: wall.id, scope: 'deck', instruction: '优化排版', visualRepair: true },
    { writeVisualCompression: write });
  expect(write).toHaveBeenCalledOnce();
  expect(result.deck.slides.length, result.summary).toBeGreaterThan(4);
  expect(result.deck.slides.slice(2, 4)).toEqual([locked, source]);
  expect(result.deck.slides[1]).toEqual({ ...comparison, variant: 'matrix-table' });
  const parts = result.deck.slides.filter(page => page.id.startsWith('work'));
  expect(parts.flatMap(page => page.kind === 'freeform' ? page.sections.map(item => item.body) : []).join('')).toBe(body);
  expect(parts[0].speakerNotes).toContain(body);
  expect(parts[0].speakerNotes).toContain('这是内部讲稿');
  expect(overflow(deckOf(...parts))).toEqual([]);
  expect(healPitchDeckSync(deck, { delivery: true }).deck.slides).toEqual(result.deck.slides);
});

it('把原稿明示的三项指标排为开放三列，保留原文及既有备注', () => {
  const descriptions = ['1.2 公里：往返不同楼宇', '118 万元：额外支出', '+5%：续租涨幅'];
  const body = descriptions.map(value => value + '，核对现场条件并确认交付安排'.repeat(6) + '。').join('');
  expect(body.length).toBeGreaterThan(260);
  const page = story([{ heading: '三项搬迁依据', body }], { speakerNotes: '仅供会前讨论' });
  const result = healPitchDeckSync(deckOf(page), { delivery: true });
  expect(result.deck.slides).toHaveLength(1);
  expect(result.deck.slides[0]).toMatchObject({ variant: 'open-columns',
    points: [{ heading: '1.2 公里' }, { heading: '118 万元' }, { heading: '+5%' }] });
  expect(result.deck.slides[0].speakerNotes).toContain(body);
  expect(result.deck.slides[0].speakerNotes).toContain('仅供会前讨论');
});
