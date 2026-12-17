// @vitest-environment node
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { expect, it } from 'vitest';
import { mediaSnapshot } from '@/src/lib/media-library/catalog';
import { pitchMediaIdentity } from '../image-source';
import { applyPitchTheme, pitchCoverStyles, themeCoverPhoto } from '../theme-covers';
import { exportPitchV2Pptx } from '../export-pptx';
import { exportPitchV2Pdf } from '../export-pdf';
import { pitchCopy, type PitchLanguage } from '../locale';
import { pitchDeckSchema, pitchThemeIds, type PitchDeck, type PitchThemeId } from '../types';
import { layoutPitchPage, pitchThemes } from '../themes';
import { pitchProtectedRanges, wrapPitchParagraph, wrapPitchTitle } from '../text-layout';

function boardBrief(language: PitchLanguage): PitchDeck {
  const t = (cn: string, en: string) => pitchCopy(language, cn, en);
  const title = t('董事会季度经营回顾', 'Quarterly board review');
  const topics = [t('需求回升', 'Demand recovery'), t('投资纪律', 'Investment discipline'), t('执行安排', 'Delivery plan')];
  return { title, language, themeId: 'colliers-official', scenario: 'general-document', slides: [
    { id: 'cover', kind: 'cover', variant: 'colliers-editorial', title, recommendation: t('按吸纳速度分期投入', 'Phase investment as demand recovers'),
      image: themeCoverPhoto('colliers-official', language), subtitle: 'Q3 2026' },
    { id: 'kpi', kind: 'kpi-showcase', variant: 'hero-four-up', title: t('需求回升，资本开支分期释放', 'Scale investment with demand'),
      metrics: [{ label: t('净吸纳量', 'Net Absorption'), value: language === 'en' ? '3,500 m²' : '3,500 ㎡', delta: 'QoQ +24.2%' },
        { label: t('资本化率', 'Cap Rate'), value: '5.25%' }, { label: t('租期', 'Lease term'), value: language === 'en' ? '60 months' : '60 个月' }],
      conclusion: t('先确认需求，再启动下一期投资。', 'Confirm demand before releasing the next tranche.') },
    { id: 'agenda', kind: 'agenda', variant: 'narrative-index', title: t('本次决策议程', 'Decision agenda'),
      items: topics.map((title, i) => ({ title, summary: [t('观察成交与吸纳', 'Review leasing activity'), t('核对租约条件', 'Check lease terms'), t('明确责任分工', 'Assign owners')][i] })) },
    { id: 'divider', kind: 'chapter-divider', variant: 'chapter-progress', chapter: 2, title: topics[1], verdict: t('按实际需求投入', 'Fund verified demand'), agenda: topics, progress: topics },
    { id: 'trend', kind: 'chart-insight', variant: 'dual-split', title: t('净吸纳量连续三季上升', 'Net Absorption rises for three quarters'),
      chart: { type: 'bar', categories: ['Q1', 'Q2', 'Q3'], unit: 'm²', series: [{ name: 'Net Absorption', values: [2400, 2818, 3500] }] },
      insights: [{ heading: 'QoQ +24.2%', body: t('第三季吸纳提速', 'Take-up accelerated in Q3') }] },
    { id: 'terms', kind: 'comparison', variant: 'matrix-table', locked: true, rowHeading: t('项目', 'Term'), title: t('租约边界保持稳定', 'Lease terms remain stable'),
      columns: [{ key: 'term', label: t('约定值', 'Agreed value') }, { key: 'review', label: t('核验方式', 'Verification') }],
      options: [{ name: t('计价', 'Pricing'), values: { term: language === 'en' ? 'RMB 161 per m² per month' : '161 元/㎡/月', review: t('核对租约', 'Check the lease') }, recommended: true },
        { name: t('预算', 'Budget'), values: { term: language === 'en' ? 'RMB 5.8 million' : '580 万元', review: 'Cap Rate 5.25%' } },
        { name: t('认证', 'Certification'), values: { term: language === 'en' ? 'LEED Gold' : 'LEED 金级', review: 'Flight to Quality' } }], speakerNotes: 'Approved terms' },
    { id: 'architecture', kind: 'layered-architecture', variant: 'layer-stack', title: t('各层分别承担决策、交付与跟踪', 'Separate decision, delivery and tracking'),
      diagram: { nodes: [{ heading: t('董事会', 'Board'), body: t('批准分期投资', 'Approve the investment schedule') },
        { heading: t('经营团队', 'Operations'), body: t('跟踪签约与投入', 'Track leases and investment') },
        { heading: t('项目团队', 'Project team'), body: t('核验交付条件', 'Verify delivery terms') }], focusIndex: 1 } },
    { id: 'closing', kind: 'closing-contact', variant: 'contact', title: t('确认下一期投资窗口', 'Confirm the next investment window'),
      message: t('下季按签约进度复核', 'Review leasing progress next quarter'), contacts: [] },
  ] };
}

const scenarios: Record<PitchThemeId, [string, string]> = {
  'colliers-official': ['总部办公选址决策', '按全周期成本与交付节点评估候选方案'],
  'warm-atelier': ['城市空间更新提案', '以到访体验决定首期改造范围'],
  'pine-editorial': ['可持续经营策略', '把资源优先投向可验证的运营改善'],
  'obsidian-bronze': ['资本配置与投资纪律', '按经营现金流分期释放资本开支'],
  'swiss-slate': ['总部空间规划', '以使用效率校准面积与功能分区'],
  'modern-slate': ['产品研发路线图', '优先交付客户可验证的核心能力'],
  'colliers-ink': ['生命科学研发规划', '以研究流程衔接实验与转化空间'],
  'architectural-stone': ['专业服务年度回顾', '以交付质量与续约需求安排团队'],
  'warm-editorial': ['校园人才发展计划', '围绕岗位需求组织招募与培养'],
  'executive-navy': ['城市投资峰会', '聚焦需求增长与长期资本安排'],
};

// Illustrative, bounded sample data for the picker; never mixed into a customer's deck.
const comparisons: Record<PitchThemeId, { title: string; headings: [string, string]; rows: string[][] }> = {
  'colliers-official': { title: '备选总部按全周期支出统一比选', headings: ['总支出', '交付窗口'], rows: [['方案甲', '3,620 万元', '9 月'], ['方案乙', '3,880 万元', '10 月'], ['方案丙', '4,120 万元', '11 月']] },
  'warm-atelier': { title: '先改善日常到访最密集的空间', headings: ['日均到访', '改造周期'], rows: [['入口大堂', '620 人', '6 周'], ['共享中庭', '410 人', '4 周'], ['屋顶花园', '150 人', '8 周']] },
  'pine-editorial': { title: '先实施回收期更短的节能改造', headings: ['年节电量', '回收周期'], rows: [['照明更新', '12 万度', '2 年'], ['冷站调优', '26 万度', '3 年'], ['围护改造', '18 万度', '5 年']] },
  'obsidian-bronze': { title: '优先投入回报高于资本成本的业务', headings: ['投入回报率', '资本成本'], rows: [['核心业务', '12.8%', '7.2%'], ['增长业务', '10.1%', '8.4%'], ['孵化业务', '6.9%', '9.1%']] },
  'swiss-slate': { title: '按实际使用强度重排功能面积', headings: ['使用率', '规划面积'], rows: [['协作区', '82%', '620 ㎡'], ['专注区', '74%', '480 ㎡'], ['共享会议', '68%', '340 ㎡']] },
  'modern-slate': { title: '先交付具备试点条件的产品能力', headings: ['试点团队', '发布窗口'], rows: [['智能检索', '6 组', 'Q1'], ['流程编排', '4 组', 'Q2'], ['数据连接', '3 组', 'Q3']] },
  'colliers-ink': { title: '按验证节点安排实验平台投入', headings: ['服务课题', '启用窗口'], rows: [['分析平台', '12 项', 'Q1'], ['中试平台', '8 项', 'Q2'], ['转化中心', '5 项', 'Q3']] },
  'architectural-stone': { title: '以续约需求安排专业服务产能', headings: ['服务项目', '续约比例'], rows: [['合规顾问', '24 项', '88%'], ['交易顾问', '18 项', '76%'], ['争议解决', '12 项', '72%']] },
  'warm-editorial': { title: '围绕关键岗位安排校招名额', headings: ['招聘名额', '培养周期'], rows: [['研发岗位', '36 人', '6 个月'], ['运营岗位', '24 人', '4 个月'], ['销售岗位', '18 人', '3 个月']] },
  'executive-navy': { title: '从需求和交付条件比较投资窗口', headings: ['需求增幅', '启动时间'], rows: [['城市更新', '16%', 'Q1'], ['产业园区', '12%', 'Q2'], ['交通枢纽', '9%', 'Q3']] },
};

it.each(pitchThemeIds)('renders %s using its own palette and photographic cover', async id => {
  const base = { ...boardBrief('bilingual'), scenario: 'site-selection' as const };
  const before = structuredClone(base);
  const deck = applyPitchTheme(base, id);
  expect(base).toEqual(before);
  expect(deck.slides.slice(1)).toEqual(base.slides.slice(1));
  expect(deck.slides[5]).toBe(base.slides[5]);
  expect(pitchDeckSchema.safeParse(deck).success).toBe(true);
  const palette = pitchThemes[id];
  expect(palette.chart[0]).toBe(palette.accent);
  expect(new Set(palette.chart).size).toBe(4);
  expect(layoutPitchPage(deck, deck.slides[1], 1).palette.canvas).toBe(palette.canvas);
  const cover = layoutPitchPage(deck, deck.slides[0], 0);
  expect(cover.marks.some(m => m.kind === 'image' && m.media.src === themeCoverPhoto(id).src)).toBe(true);
  const business = applyPitchTheme(boardBrief('bilingual'), id);
  const businessCover = layoutPitchPage(business, business.slides[0], 0);
  expect(businessCover.marks.flatMap(mark => mark.kind === 'image' && !mark.logo ? [mark.media] : [])).toEqual([
    expect.objectContaining({ src: '/brand/colliers/brand-3d-blue.jpg', alt: expect.stringContaining('几何') }),
  ]);
  expect(new Set(pitchThemeIds.map(theme => pitchCoverStyles[theme].photo)).size).toBe(10);
  const output = process.env.PITCH_THEME_OUTPUT;
  if (!output) return;
  const zh = applyPitchTheme({ ...boardBrief('zh'), scenario: base.scenario }, id);
  const [title, recommendation] = scenarios[id];
  const comparison = comparisons[id];
  const sampleCover = zh.slides[0];
  if (sampleCover.kind !== 'cover') throw new Error('Expected a photographic cover');
  const sample: PitchDeck = { ...zh, title, slides: [{ ...sampleCover, title, recommendation },
    { kind: 'comparison', id: 'body', variant: 'matrix-table', title: comparison.title, rowHeading: '评估对象',
      columns: comparison.headings.map((label, i) => ({ key: String(i), label, numeric: true })),
      options: comparison.rows.map(([name, first, second], i) => ({ name, recommended: i === 0, values: { '0': first, '1': second } })),
      sourceNote: '模板示例数据' }] };
  await mkdir(output, { recursive: true });
  await writeFile(join(output, id + '-preview.pdf'), await exportPitchV2Pdf(sample));
  if (process.env.PITCH_PREVIEWS_ONLY) return;
  async function exportPair(deck: PitchDeck, name: string, directory: string) {
    const [pdf, pptx] = await Promise.all([exportPitchV2Pdf(deck), exportPitchV2Pptx(deck)]);
    const zip = await JSZip.loadAsync(pptx, { checkCRC32: true });
    expect(zip.file(/^ppt\/slides\/slide\d+\.xml$/)).toHaveLength(deck.slides.length);
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(deck.slides.length);
    await Promise.all([writeFile(join(directory, name + '.pptx'), pptx), writeFile(join(directory, name + '.pdf'), pdf)]);
  }
  await exportPair(deck, id, output);
  if (id === 'swiss-slate') {
    await exportPair(applyPitchTheme({ ...boardBrief('en'), scenario: base.scenario }, id), 'english-board', output);
  }
}, 90_000);

it('keeps technical phrases, signed rates and quantities intact even at a narrow measure', () => {
  for (const term of ['3,500 ㎡', '60 个月', '580 万元', '161 元/㎡/月', 'LEED 金级', 'Cap Rate 5.25%', 'YoY −6.4%', 'QoQ +24.2%', 'Flight to Quality', 'Net Absorption']) {
    expect(pitchProtectedRanges(term)).toEqual([{ start: 0, end: term.length }]);
    expect(wrapPitchParagraph('比较 ' + term + ' 指标', 6, text => text.length)).toContain(term);
  }
  expect(wrapPitchTitle('季度经营业绩回顾', 6, text => text.length).at(-1)!.length).toBeGreaterThan(2);
});

it.each(['general-document', 'site-selection'] as const)(
  'keeps selected and locked photos on theme switch in %s', scenario => {
    const base = { ...boardBrief('en'), scenario };
    const cover = base.slides[0];
    if (cover.kind !== 'cover') throw new Error('Expected cover');
    const photos = (['client-upload', 'library-selection', 'auto-library'] as const).map(origin => ({
      src: '/pitch-studio/interior-grand-lobby.webp', alt: 'Selected photograph', origin, focalX: 12, focalY: 81,
    }));
    for (const photo of photos) {
      const slide = { ...cover, title: 'Edited title', image: photo };
      const changed = applyPitchTheme({ ...base, slides: [slide] }, 'warm-editorial');
      const unlocked = changed.slides[0];
      const automatic = scenario === 'general-document'
        ? { src: '/brand/colliers/brand-3d-blue.jpg', alt: 'Colliers · 3D Cobalt Geometry', origin: 'auto-library' }
        : themeCoverPhoto('warm-editorial', 'en');
      const image = photo.origin === 'auto-library' ? automatic : photo;
      expect(unlocked).toMatchObject({ title: slide.title, image });
      expect(layoutPitchPage(changed, unlocked, 0).marks).toContainEqual(expect.objectContaining({
        kind: 'image', media: expect.objectContaining(image),
      }));
      const locked = { ...slide, locked: true };
      expect(applyPitchTheme({ ...base, slides: [locked] }, 'warm-editorial').slides[0]).toBe(locked);
    }
  });

it('exports a themed Office master with resolvable chart axes and unique table and text object IDs', async () => {
  const deck = applyPitchTheme(boardBrief('en'), 'pine-editorial');
  const zip = await JSZip.loadAsync(await exportPitchV2Pptx(deck));
  const presentation = await zip.file('ppt/presentation.xml')!.async('string');
  expect(presentation.indexOf('<p:notesMasterIdLst>')).toBeLessThan(presentation.indexOf('<p:sldIdLst>'));
  const master = await zip.file('ppt/theme/theme1.xml')!.async('string');
  expect(master).toContain(`<a:accent1><a:srgbClr val="${pitchThemes['pine-editorial'].accent.slice(1)}"/>`);
  for (const part of zip.file(/^ppt\/slides\/slide\d+\.xml$/)) {
    const xml = await part.async('string');
    const ids = [...xml.matchAll(/<p:cNvPr id="(\d+)"/g)].map(match => match[1]);
    expect(new Set(ids).size, part.name).toBe(ids.length);
  }
  const chart = await zip.file(/^ppt\/charts\/chart\d+\.xml$/)[0].async('string');
  const axes = [...chart.matchAll(/<c:(?:catAx|valAx)>\s*<c:axId val="(\d+)"/g)].map(match => match[1]);
  const plot = chart.match(/<c:barChart>[\s\S]+?<\/c:barChart>/)![0];
  expect([...plot.matchAll(/<c:axId val="(\d+)"/g)].map(match => match[1])).toEqual(axes);
});

it('deduplicates cloud and bundled copies on theme switch without changing locked or selected photos', () => {
  const deck = { ...boardBrief('zh'), scenario: 'site-selection' as const };
  const cover = themeCoverPhoto('warm-editorial');
  const src = mediaSnapshot.find(asset => asset.id === 'functional-general-004')!.publicUrl;
  expect(pitchMediaIdentity(src)).toBe(pitchMediaIdentity(cover.src));
  const backup = '/brand/colliers/closing-waves.jpg';
  const closing = { id: 'end', kind: 'closing-contact', variant: 'colliers-signature', title: '谢谢',
    contacts: [], image: { src, alt: cover.alt, origin: 'auto-library', fallbackSrc: backup } } as const;
  const change = (slide: PitchDeck['slides'][number]) =>
    applyPitchTheme({ ...deck, slides: [deck.slides[0], slide] }, 'warm-editorial').slides;
  const [first, last] = change({ ...closing, contacts: [] });
  expect(first).toMatchObject({ image: cover });
  expect(last).toMatchObject({ image: { src: backup } });
  for (const locked of [true, false]) {
    const original = { ...closing, contacts: [], locked, image: { ...closing.image,
      origin: locked ? 'auto-library' as const : 'library-selection' as const } };
    const [updated, kept] = change(original);
    expect(kept).toBe(original);
    expect(updated).toMatchObject({ image: themeCoverPhoto(deck.themeId) });
  }
});
