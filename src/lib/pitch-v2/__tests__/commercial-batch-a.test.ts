// @vitest-environment node
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { contiguousFloors, layoutChartGraphic, waterfallChart, waterfallScale } from '../commercial-graphics';
import { commercialKinds } from '../commercial-templates';
import { exportPitchV2Pdf } from '../export-pdf';
import { exportPitchV2Pptx } from '../export-pptx';
import { createPitchPreset, createSampleSiteSelectionDeck, pitchPresets } from '../sample-deck';
import { layoutPitchPage, pitchThemes } from '../themes';
import { pitchChartSchema, type PitchChart } from '../types';
import { auditPitchDeck } from '../visual-audit';

const costs = { name: '租金', values: [120, 100, 110] };
const fitOut = { name: '装修', values: [20, 25, 30] };
const base = { unit: '万元', categories: ['正大中心', '财富金融中心', '望京浦项中心'] };
const graphics: PitchChart[] = [
  { ...base, type: 'stacked-bar', series: [costs, fitOut] },
  { ...base, type: 'horizontal-bar', series: [costs, fitOut] },
  { ...base, type: 'donut', series: [costs] },
  { ...base, type: 'combo', series: [costs, { name: '空置率', values: [8, 12, 15] }], secondaryUnit: '%' },
  { ...base, type: 'waterfall', categories: ['原方案', '免租', '谈判后'], series: [{ name: '成本', values: [1980, -90, 1890] }], budget: 1900 },
];

describe('商业模板和图表', () => {
  it('校验瀑布总数、自动断轴、预算线与落地柱', () => {
    const model = graphics.at(-1)!;
    const scale = waterfallScale(model);
    expect(scale.broken).toBe(true);
    expect(scale.floor).toBeGreaterThan(0);
    expect(scale.floor).toBeLessThan(1890);
    expect(scale.steps.at(-1)).toMatchObject({ start: 0, end: 1890, boundary: true });
    const { chart, highlightSoft, ...palette } = pitchThemes['warm-atelier'];
    const marks = layoutChartGraphic(model, { x: 0, y: 0, w: 570, h: 380 }, { palette, highlightSoft, chartColors: chart });
    expect(marks).toContainEqual(expect.objectContaining({ kind: 'line', dashed: true, color: palette.accent }));
    expect(marks).toContainEqual(expect.objectContaining({ kind: 'text', text: '-90' }));
    expect(pitchChartSchema.safeParse({ ...model, series: [{ name: '成本', values: [1980, -90, 1880] }] }).success).toBe(false);
    expect(pitchChartSchema.safeParse({ ...graphics[3], secondaryUnit: undefined }).success).toBe(false);
    expect(pitchChartSchema.safeParse({ ...graphics[2], series: [{ name: '占比', values: [0, 0, 0] }] }).success).toBe(false);
  });

  it('样稿覆盖六种商办模板，三楼对标保持照片齐边并标注每列参数', () => {
    const deck = createSampleSiteSelectionDeck();
    expect(auditPitchDeck(deck)).toEqual([]);
    expect(deck.slides.slice(-6).map(slide => slide.kind)).toEqual(commercialKinds);
    const showcase = layoutPitchPage(deck, deck.slides[2], 2);
    const photos = showcase.marks.flatMap(mark => mark.kind === 'image' ? [mark.box] : []);
    expect(new Set(photos.map(box => `${box.y}:${box.w}:${box.h}`)).size).toBe(1);
    expect(photos).toHaveLength(3);
    expect(showcase.marks.find(mark => mark.kind === 'image')).toMatchObject({ media: { src: '/pitch-studio/cover-architectural-facade.webp' } });
    expect(showcase.marks.filter(mark => mark.kind === 'text' && mark.text === '面积')).toHaveLength(3);
    const floor = deck.slides.find(slide => slide.kind === 'stacking-plan')!;
    expect(contiguousFloors(floor.floors)).toEqual({ label: '20–21 层', area: 1540 });
    const bridge = deck.slides.find(slide => slide.kind === 'cost-waterfall')!;
    expect(waterfallChart(bridge).series[0].values.at(-1)).toBe(1875);
  });

  it.each(pitchPresets)('$title 构成完整且通过排版审计', preset => {
    const { deck, plan } = createPitchPreset(preset.id);
    expect(auditPitchDeck(deck)).toEqual([]);
    expect(plan.scenario).toBe(preset.scenario);
    expect(plan.slides.map(page => page.id)).toEqual(deck.slides.map(page => page.id));
    expect(deck.slides[0]).toMatchObject({ kind: 'cover', image: { src: expect.stringMatching(/^\/pitch-studio\//) } });
    expect(deck.slides.at(-1)).toMatchObject({ kind: 'closing-contact' });
    expect(deck.slides.some(slide => slide.speakerNotes?.trim())).toBe(true);
  });

  it('窄图为折行后的瀑布横轴和断轴起算说明留出间距', () => {
    const bridge = createSampleSiteSelectionDeck().slides.find(slide => slide.kind === 'cost-waterfall')!;
    const { chart, highlightSoft, ...palette } = pitchThemes['warm-atelier'];
    const marks = layoutChartGraphic(waterfallChart(bridge), { x: 0, y: 0, w: 326, h: 326 }, { palette, highlightSoft, chartColors: chart });
    const label = marks.find(mark => mark.kind === 'text' && mark.text === '增加免租');
    const note = marks.find(mark => mark.kind === 'text' && mark.text.startsWith('纵轴从'));
    if (label?.kind !== 'text' || note?.kind !== 'text') throw new Error('缺少图形标注');
    expect(label.box.w).toBeLessThan(4 * label.size);
    expect(note.box.y - label.box.y).toBeGreaterThan(50);
  });

  it('原生 PPTX 备注保留中文、换行和 XML 特殊字符', async () => {
    const sample = createSampleSiteSelectionDeck();
    const deck = { ...sample, slides: [
      { ...sample.slides[0], speakerNotes: '先核对报价 & 交付\n明确 <免租起算> 后再推进' },
      { ...sample.slides[1], speakerNotes: '  ' },
    ] };
    const zip = await JSZip.loadAsync(await exportPitchV2Pptx(deck));
    const notes = await zip.file('ppt/notesSlides/notesSlide1.xml')!.async('string');
    const relations = await zip.file('ppt/slides/_rels/slide1.xml.rels')!.async('string');
    const main = await zip.file('ppt/slides/slide1.xml')!.async('string');
    const blank = await zip.file('ppt/notesSlides/notesSlide2.xml')!.async('string');
    expect(notes).toContain('先核对报价 &amp; 交付');
    expect(notes).toMatch(/交付\r?\n明确 &lt;免租起算&gt; 后再推进/);
    expect(relations).toContain('../notesSlides/notesSlide1.xml');
    expect(main).not.toContain('先核对报价');
    expect(blank).not.toContain('先核对报价');
  });

  it('图例与图题齐平，项目名避让矩阵坐标轴和交通线，通勤时长底端对齐', () => {
    const { deck } = createPitchPreset('law-firm');
    const getPage = (kind: typeof deck.slides[number]['kind']) => layoutPitchPage(deck, deck.slides.find(page => page.kind === kind)!, 0);
    const text = (page: ReturnType<typeof getPage>, match: string) => page.marks.find(mark => mark.kind === 'text' && mark.text === match);
    expect(text(getPage('executive-summary'), '租金物业')).toMatchObject({ box: { y: 194 } });
    const matrix = getPage('positioning-matrix');
    const west = text(matrix, '正大中心');
    const east = text(matrix, '财富金融中心');
    expect(west).toMatchObject({ align: 'right', box: { x: expect.any(Number) } });
    expect(east).toMatchObject({ align: 'left' });
    if (west?.kind !== 'text' || east?.kind !== 'text') throw new Error('缺少定位标签');
    expect(west.box.x + west.box.w).toBeLessThan(324);
    expect(east.box.x).toBeGreaterThan(324);
    expect(west.box.y + west.box.h).toBeLessThan(293);
    const map = getPage('location-schematic');
    const project = text(map, '正大中心');
    expect(project).toMatchObject({ align: 'right' });
    if (project?.kind !== 'text') throw new Error('缺少交通示意标签');
    expect(project.box.x + project.box.w).toBeLessThan(262);
    expect(text(map, '高峰通勤目标')).toMatchObject({ box: { y: 459 } });
  });

  it('五种新增图表均在 PDF 与 PPTX 实际生成可见图形和标签', async () => {
    const deck = createSampleSiteSelectionDeck();
    deck.slides = graphics.map((chart, i) => ({
      id: String(i), kind: 'chart-insight', variant: 'wide-chart', title: `图表验证 ${i + 1}`,
      chart: pitchChartSchema.parse(chart), insights: [{ heading: '业务判断', body: '核对比较口径' }],
    }));
    const [pdf, pptx] = await Promise.all([exportPitchV2Pdf(deck), exportPitchV2Pptx(deck)]);
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(5);
    const zip = await JSZip.loadAsync(pptx);
    const chartParts = Object.keys(zip.files).filter(name => /^ppt\/charts\/chart\d+\.xml$/.test(name));
    const workbooks = Object.keys(zip.files).filter(name => /^ppt\/embeddings\/.+\.xlsx$/.test(name));
    expect(chartParts).toHaveLength(4);
    expect(workbooks).toHaveLength(4);
    const types = await Promise.all(chartParts.map(name => zip.file(name)!.async('string')));
    expect(types.some(xml => xml.includes('grouping val="stacked"'))).toBe(true);
    expect(types.some(xml => xml.includes('barDir val="bar"'))).toBe(true);
    expect(types.some(xml => xml.includes('<c:doughnutChart>'))).toBe(true);
    const combo = types.find(xml => xml.includes('<c:lineChart>'))!;
    expect(combo).toContain('<c:barChart>');
    expect(combo.match(/<c:valAx>/g)).toHaveLength(2);
    for (let i = 0; i < types.length; i++) {
      expect(types[i]).toContain('<c:externalData');
      const workbook = await JSZip.loadAsync(await zip.file(workbooks[i])!.async('uint8array'));
      expect(await workbook.file('xl/worksheets/sheet1.xml')!.async('string')).toContain('<v>');
    }
    const bridge = await zip.file('ppt/slides/slide5.xml')!.async('string');
    expect(bridge).toContain('谈判后');
    expect(bridge).toContain('prstDash val="dash"');
    expect(bridge).not.toContain('<c:chart');
  });
});
