import { describe, expect, it } from 'vitest';
import { checkPitchBeforeSend } from '../executive-critic';
import { collectPitchGaps, isPitchGapMarker } from '../refine-gaps';
import type { PitchDeck, PitchSlide } from '../types';

const makeDeck = (...slides: PitchSlide[]): PitchDeck => ({ title: '部门季度汇报', themeId: 'colliers-official', scenario: 'executive-report', slides });

describe('成稿待补充项', () => {
  it('识别同页独立缺口，忽略来源说明和备注，并随成稿变更消失', () => {
    const page: PitchSlide = { id: 'results', kind: 'key-points', variant: 'anchor-split', title: '经营指标',
      points: [{ heading: '签约佣金', body: '待补充 / To confirm' }, { heading: '回款', body: '125 万元（待核实）' }],
      speakerNotes: '待补充讲稿', sourceNote: '资料来源待核实' };
    expect(collectPitchGaps(makeDeck(page))).toMatchObject([
      { id: 'results:points.0.body', slideId: 'results', slideNumber: 1, path: 'points.0.body', label: '签约佣金', instruction: '补充「签约佣金」：' },
      { path: 'points.1.body', label: '回款', value: '125 万元（待核实）' },
    ]);
    expect(isPitchGapMarker(page.points[0].body)).toBe(true);
    expect(isPitchGapMarker(page.points[1].body)).toBe(false);
    expect(collectPitchGaps(makeDeck({ ...page, points: [{ heading: '签约佣金', body: '250 万元' }] }))).toEqual([]);
  });

  it('把空白成稿引导定位到实际正文，同时识别团队主责人的占位职务', () => {
    const empty: PitchSlide = { id: 'empty', kind: 'freeform', variant: 'two-column-story', title: '本季复盘',
      sections: [{ heading: '待补充', body: '补充本页的事实、数据或确认事项' }] };
    const member = { name: '张三', title: '执行董事', experience: '15 年', lead: true, roleTag: '执行', credentials: ['已提供'] };
    const team: PitchSlide = { id: 'delivery', kind: 'team-roster', variant: 'advisory-grid', title: '项目团队',
      members: [{ ...member, title: '—' }, { ...member, lead: false, name: '王敏' }, { ...member, lead: false, name: '李晨' }] };
    expect(collectPitchGaps(makeDeck(empty, team))).toMatchObject([
      { path: 'sections.0.body', label: '本季复盘', completionHeading: '已确认事项' },
      { path: 'members.0.title', label: '团队负责人 · 职务', slideNumber: 2 },
    ]);
  });

  it('内部汇报与项目复盘的发前检查不会带入选址建议', () => {
    const deck = makeDeck({ id: 'summary', title: '项目成果', kind: 'freeform', variant: 'two-column-story',
      sections: [{ heading: '等待确认', body: '待补充' }] });
    expect(collectPitchGaps(deck)).toHaveLength(1);
    expect(checkPitchBeforeSend(deck)).toEqual([]);
    expect(checkPitchBeforeSend({ ...deck, scenario: undefined })).toEqual([]);
    expect(checkPitchBeforeSend({ ...deck, scenario: 'project-review' })).toEqual([]);
    expect(checkPitchBeforeSend({ ...deck, scenario: 'site-selection' })[0].id).toBe('next-step');
  });

  it('标记只能核对原件或联系方式的缺口', () => {
    const original: PitchSlide = { id: 'handoff-reference-1', kind: 'freeform', variant: 'two-column-story',
      title: '资料原件', sections: [{ heading: '面积', body: '待核实' }] };
    const closing: PitchSlide = { id: 'closing', kind: 'closing-contact', variant: 'colliers-signature',
      title: '联系方式', contacts: [{ label: '联系电话', value: '待补充' }] };
    expect(collectPitchGaps(makeDeck(original, closing))).toMatchObject([
      { path: 'sections.0.body', blocked: 'source' }, { path: 'contacts.0.value', blocked: 'contact' },
    ]);
  });

  it('识别英文缺口标签，保留带有确认动作的自然句', () => {
    const page: PitchSlide = { id: 'en', kind: 'freeform', variant: 'two-column-story', title: 'Next steps',
      sections: [{ heading: 'Action', body: 'Ask the landlord to confirm availability and opening asks' },
        { heading: 'Budget', body: 'To confirm' }, { heading: 'Findings', body: 'Findings pending confirmation' }] };
    const gaps = collectPitchGaps({ ...makeDeck(page), language: 'en' });
    expect(gaps.map(gap => gap.label)).toEqual(['Budget', 'Findings']);
  });
});
