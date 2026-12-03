import { describe, expect, it } from 'vitest';
import cbdEdition from '../../../../data/submarket-research/2026-11-27/cbd.json';
import dongchengEdition from '../../../../data/submarket-research/2026-11-27/dongcheng.json';
import sijiqing from '../../../../data/submarket-research/2026-11-27/sijiqing.json';
import cbdGuide from '../../../../data/submarket-research/2026-12-03/cbd.json';
import { submarketGuideV2Schema, submarketIntelligenceV1Schema } from './submarketIntelligence';
import { buildResearchPresentation, customerResearchText } from './submarketResearchPresentation';

describe('CBD research presentation', () => {
  it('projects the complete v2 guide and curated projects without exposing evidence', () => {
    const guide = submarketGuideV2Schema.parse(cbdGuide);
    const view = buildResearchPresentation(guide);
    expect(view).toEqual({
      positioning: guide.positioning, summary: guide.summary, tags: guide.tags,
      guide: guide.guide, highlights: guide.highlights, regionalNotes: [],
      projects: guide.projects.map(({ buildingId, role, reason }) => ({ buildingId, role, reason })),
    });
    for (const source of guide.sources ?? []) {
      expect(JSON.stringify(view)).not.toContain(source.url);
      expect(JSON.stringify(view)).not.toContain(source.publisher);
    }
  });

  it('keeps the measured area and unit in the legacy 四季青 profile', () => {
    const view = buildResearchPresentation(submarketIntelligenceV1Schema.parse(sijiqing));
    expect(view.regionalNotes.find(note => note.title.includes('四季青科创中心建筑面积'))?.body).toContain('11 万㎡');
  });

  it('keeps legacy notes and project IDs while removing externally reported market numbers and attribution', () => {
    const cbd = submarketIntelligenceV1Schema.parse(cbdEdition);
    const view = buildResearchPresentation(cbd);
    expect(view.positioning).toBe(cbd.positioning.split('；')[0]);
    expect(view.guide).toBeNull();
    expect(view.regionalNotes).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: '核心区新增楼宇' }),
    ]));
    expect(view.regionalNotes.some(note => note.title === '2026Q3甲级空置率')).toBe(false);
    expect(view.projects.map(project => project.buildingId)).toEqual(cbd.projects.map(project => project.buildingId));
    expect(JSON.stringify(view)).not.toMatch(/20\.4|公开市场研究|https?:\/\//);
    expect(customerResearchText('莱坊独立样本显示CBD甲级空置率为20.4%。北京CBD功能区的商务配套成熟。', cbd)).toBe('北京CBD功能区的商务配套成熟。');
    expect(view.regionalNotes.find(note => note.title === '总部区位溢价仍在，但需与租赁成本分开判断')?.body)
      .toContain('CBD功能区聚集125家跨国公司地区总部');
    expect(cbd.sources.some(source => source.publisher === '莱坊')).toBe(true);
  });

  it('retains 東四地名 and actual business entities while stripping explicit citation text', () => {
    const research = submarketIntelligenceV1Schema.parse(dongchengEdition);
    const view = buildResearchPresentation(research);
    expect(view.regionalNotes.find(note => note.title === '东二环总部节点')?.body).toBe(research.facts[0].body);
    expect(view.regionalNotes.find(note => note.title === '总部节点与传统城区形成不同空间')?.body).toBe(research.observations[1].body);
    expect(customerResearchText('东四街道东部聚集总部楼宇[1]（来源：东四街道）。世邦魏理仕报告显示部分总部近期扩张。', research))
      .toBe('东四街道东部聚集总部楼宇。部分总部近期扩张。');
    expect(customerResearchText('世邦魏理仕租用了当地楼宇。东四街道发布了该政策。', research))
      .toBe('世邦魏理仕租用了当地楼宇。东四街道发布了该政策。');
  });
});
