import { expect, it, vi } from 'vitest';
import { consultingDiagramPreview } from '../consulting-diagram';
import { refinePitchDeck, type PitchRefineWritingPort } from '../refine';
import { consultingDiagramVariants, type ConsultingDiagramKind, type PitchSlide } from '../types';

const request = (slide: PitchSlide) => ({ deck: { title: '顾问决策', themeId: 'colliers-official' as const,
  scenario: 'executive-report' as const, slides: [slide] }, activeSlideId: slide.id, scope: 'slide' as const,
  instruction: '把本页第一项说明精简为短句' });

it.each(Object.keys(consultingDiagramVariants) as ConsultingDiagramKind[])('精修图示节点正文：%s', async kind => {
  const slide = consultingDiagramPreview(kind);
  const write = vi.fn<PitchRefineWritingPort>().mockResolvedValue({ 'diagram.nodes.0.body': '先核对交付条件' });
  const result = await refinePitchDeck(request(slide), { write });
  expect(write.mock.calls[0][0].slots).toContainEqual(expect.objectContaining({ path: 'diagram.nodes.0.body', text: slide.diagram.nodes[0].body }));
  expect(result.deck.slides[0]).toMatchObject({ kind, diagram: { nodes: [
    { heading: slide.diagram.nodes[0].heading, body: '先核对交付条件' }, ...slide.diagram.nodes.slice(1),
  ] } });
});

it('定量漏斗只改说明，模型改阶段名、度量或数值均退回原稿', async () => {
  const original = consultingDiagramPreview('funnel-stages');
  const slide = { ...original, diagram: { ...original.diagram, measure: { label: '机会数', unit: '项', values: [120, 66, 18] } } };
  const write = vi.fn<PitchRefineWritingPort>().mockResolvedValueOnce({ 'diagram.nodes.0.body': '先复查本阶段交付依据' });
  const result = await refinePitchDeck(request(slide), { write });
  expect(write.mock.calls[0][0].slots.map(slot => slot.path)).not.toContain('diagram.nodes.0.heading');
  expect(result.deck.slides[0]).toMatchObject({ diagram: { measure: slide.diagram.measure, nodes: [
    { ...slide.diagram.nodes[0], body: '先复查本阶段交付依据' }, ...slide.diagram.nodes.slice(1),
  ] } });
  for (const field of ['diagram.nodes.0.heading', 'diagram.measure.label', 'diagram.measure.values.0']) {
    write.mockResolvedValueOnce({ [field]: '新内容' });
    await expect(refinePitchDeck(request(slide), { write })).resolves.toMatchObject({ rejected: true, deck: request(slide).deck });
  }
});
