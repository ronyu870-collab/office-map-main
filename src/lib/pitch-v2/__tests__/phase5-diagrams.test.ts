// @vitest-environment node
import { writeFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream } from 'pdf-lib';
import { SaxesParser } from 'saxes';
import { describe, expect, it } from 'vitest';
import { consultingDiagramPreview } from '../consulting-diagram';
import { exportPitchV2Pdf } from '../export-pdf';
import { exportPitchV2Pptx } from '../export-pptx';
import { buildVerifiedFactLedger } from '../fact-ledger';
import { generateDeckFromOutline } from '../generator';
import { isScenarioLayout } from '../layout-catalog';
import type { PitchOutlinePlan } from '../outline-types';
import type { PitchDataPort } from '../server-data';
import { buildStructuredPage } from '../structured-page';
import { layoutPitchPage } from '../themes';
import { consultingDiagramVariants, pitchDeckSchema, type ConsultingDiagramKind, type ConsultingDiagramSlide, type PitchDeck } from '../types';
import { auditPitchDeck } from '../visual-audit';

const kinds = Object.keys(consultingDiagramVariants) as ConsultingDiagramKind[];
const slides = kinds.map(kind => ({ ...consultingDiagramPreview(kind), id: kind }));
const deck: PitchDeck = { title: '决策与交付', themeId: 'colliers-official', slides, language: 'zh' };
const funnel = consultingDiagramPreview('funnel-stages');
const measure = { label: '机会数', unit: '项', values: [120, 66, 18] };
const source = [
  '| 阶段 | 机会数（项） |',
  '| --- | ---: |',
  '| 接触 | 120 |',
  '| 确认需求 | 66 |',
  '| 提交方案 | 18 |',
  ...funnel.diagram.nodes.map(({ heading, body }) => `${heading}：${body}`),
].join('\n');

const ports: PitchDataPort = {
  searchBuildings: async () => [], getMarketTrends: async () => undefined,
  readTopic: async () => ({ title: '', caption: '', sections: [], available: false }),
  readAiReference: async () => ({ title: '', caption: '', sections: [], buildingIds: [] }),
  searchBrochureHighlights: async () => [],
};

function deckOfFunnel(): PitchDeck {
  return { ...deck, slides: slides.map(slide => slide.kind === 'funnel-stages'
    ? { ...slide, diagram: { ...slide.diagram, measure } } : slide) };
}

describe('Phase 5 consulting diagrams', () => {
  it.each(kinds)('registers %s outside real estate and fits Chinese and English copy', kind => {
    for (const language of ['zh', 'en'] as const) {
      const slide = consultingDiagramPreview(kind, language);
      const single = { ...deck, slides: [slide], language };
      expect(isScenarioLayout('project-review', slide.kind, slide.variant)).toBe(true);
      expect(pitchDeckSchema.safeParse(single).success).toBe(true);
      expect(auditPitchDeck(single)).toEqual([]);
      const layout = layoutPitchPage(single, slide, 0);
      expect(layout.diagram?.marks.filter(mark => mark.kind === 'text').every(mark => mark.size >= 15)).toBe(true);
      expect(layout.diagram?.marks.some(mark => mark.kind === 'line' || mark.kind === 'surface' || mark.kind === 'polygon')).toBe(true);
    }
  });

  it('audits overflowing labels without reducing diagram text size', () => {
    const slide = consultingDiagramPreview('process-flow');
    const crowded = { ...slide, diagram: { ...slide.diagram, nodes: slide.diagram.nodes.map(node => ({
      ...node, heading: '需要在预算窗口内逐项完成移交审批与交付范围核验'.repeat(2),
    })) } };
    expect(auditPitchDeck({ ...deck, slides: [crowded] }).some(issue => issue.kind === 'text-overflow')).toBe(true);
  });

  it('requires the original stage, series, unit and value for each numeric funnel band', () => {
    const base = { id: 'funnel', kind: 'funnel-stages' as const, variant: funnel.variant, title: funnel.title };
    const boundary = { ledger: buildVerifiedFactLedger({ sourceText: source }), sources: [source], language: 'zh' as const };
    const checked = (data: typeof measure) => buildStructuredPage({ diagram: { ...funnel.diagram, measure: data } }, base, boundary);
    expect(checked(measure)?.page.kind).toBe('funnel-stages');
    expect(checked({ ...measure, values: [120, 67, 18] })).toBeUndefined();
    expect(checked({ ...measure, unit: '%' })).toBeUndefined();
    expect(checked({ ...measure, values: [120, 18, 66] })).toBeUndefined();
  });

  it('generates an authored diagram through page writing without retaining fabricated numbers', async () => {
    const plan: PitchOutlinePlan = {
      title: deck.title, clientSummary: '核对各阶段的机会数', prompt: '请整理各阶段的机会数与下一步举措。',
      scenario: 'project-review', engineMode: 'structured', authoring: 'guided', themeId: deck.themeId,
      assumptions: { areaSqm: 100, termMonths: 12, fitOutPerSqm: 0, depositMonths: 0 },
      candidates: [], dataNotes: [],
      slides: [{ id: 'funnel', kind: 'funnel-stages', variant: funnel.variant, title: funnel.title, purpose: '核对各阶段的机会数' }],
      intake: { answers: [], materials: [{ name: '各阶段统计.md', text: source }] },
    };
    const generate = (values: number[]) => generateDeckFromOutline(plan, ports, {
      write: async ({ stage }) => stage === 'pages'
        ? { pages: [{ pageId: 'funnel', diagram: { ...funnel.diagram, measure: { ...measure, values } } }] } : undefined,
    });
    const valid = await generate(measure.values);
    expect(valid.slides[0]).toMatchObject({ kind: 'funnel-stages', diagram: { measure } });
    expect(valid.generation?.pageSources?.funnel).toBe('ai');
    expect((await generate([120, 99, 18])).slides[0]).not.toMatchObject({ kind: 'funnel-stages' });
  });

  it('exports all five diagrams as grouped editable PowerPoint shapes and PDF vector paths with text', async () => {
    const model = deckOfFunnel();
    expect(auditPitchDeck(model)).toEqual([]);
    const [pptx, pdf] = await Promise.all([exportPitchV2Pptx(model), exportPitchV2Pdf(model)]);
    const zip = await JSZip.loadAsync(pptx, { checkCRC32: true });
    const document = await PDFDocument.load(pdf);
    expect(document.getPageCount()).toBe(kinds.length);
    for (const [index, kind] of kinds.entries()) {
      const xml = await zip.file(`ppt/slides/slide${index + 1}.xml`)!.async('string');
      expect(() => new SaxesParser({ xmlns: true }).write(xml).close()).not.toThrow();
      expect(xml).not.toContain('<p:pic>');
      const group = xml.match(/<p:grpSp>[\s\S]*?<\/p:grpSp>/)?.[0];
      expect(group, kind).toBeDefined();
      expect(group).toContain('txBox="1"');
      expect(group).toContain((model.slides[index] as ConsultingDiagramSlide).diagram.nodes[0].heading);
      expect(group).toMatch(/<a:(?:prstGeom|custGeom)\b/);
      if (kind === 'funnel-stages') expect(group?.match(/<a:prstGeom prst="trapezoid">/g)).toHaveLength(3);
      const page = document.getPage(index);
      const contents = page.node.Contents();
      const content = (contents instanceof PDFArray ? contents.asArray() : contents ? [contents] : []).map(ref => {
        const stream = document.context.lookup(ref);
        return stream instanceof PDFRawStream ? new TextDecoder().decode(decodePDFRawStream(stream).decode()) : '';
      }).join('\n');
      expect(content).toMatch(/\bBT\b/);
      expect(content).toMatch(/\d (?:l|c)\n/);
      expect(content).not.toMatch(/\/\S+ Do/);
    }
    if (process.env.PITCH_PHASE5_DIAGRAM_ARTIFACT_DIR) {
      const path = process.env.PITCH_PHASE5_DIAGRAM_ARTIFACT_DIR;
      await Promise.all([writeFile(`${path}/diagrams.pdf`, pdf), writeFile(`${path}/diagrams.pptx`, pptx)]);
    }
  });
});
