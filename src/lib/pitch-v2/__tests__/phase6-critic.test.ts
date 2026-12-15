import { describe, expect, it, vi } from 'vitest';
import { applyPitchCriticPatch, inspectPitchBeforeSend, pitchCriticVersion, reviewPitchBeforeSend } from '../executive-critic';
import { pitchScenarioSchema } from '../scenarios';
import { pitchDeckSchema, type PitchDeck, type PitchSlide } from '../types';
import { hasPitchVisualRegression } from '../visual-audit';

const makeDeck = (slides: PitchSlide[], overrides: Partial<PitchDeck> = {}): PitchDeck =>
  ({ title: '方案审阅', themeId: 'warm-editorial', scenario: 'project-review', slides, ...overrides });

const body = (id: string, title = '项目情况', copy = '经过核对，交付范围已确认，仅将审批安排留待复核。'): PitchSlide => ({
  id, kind: 'key-points', variant: 'structured-grid', title,
  points: [{ heading: '交付', body: copy }, { heading: '联调', body: '按批准范围组织系统联调。' }],
});

const cover: PitchSlide = { id: 'intro', title: '建议首选甲楼', kind: 'cover', variant: 'minimal-center', recommendation: '建议首选甲楼' };
const comparison: PitchSlide = { id: 'compare', kind: 'comparison', variant: 'matrix-table', title: '候选楼宇',
  columns: [{ key: 'rent', label: '业主报价' }], options: [{ name: '甲楼', values: { rent: 300 } }, { name: '乙楼', recommended: true, values: { rent: 240 } }],
  sourceNote: '11 月 6 日业主书面报价' };
const waterfall: PitchSlide = { id: 'waterfall', kind: 'cost-waterfall', variant: 'bridge', title: '谈判目标', unit: '万元',
  start: { label: '报价', value: 1000 }, adjustments: [{ label: '调减', value: -50 }], endLabel: '目标', budget: 900,
  actions: [{ heading: '核价', body: '向业主索要报价' }] };
const access: PitchSlide = { id: 'access', kind: 'location-schematic', variant: 'transit', title: '步行便利', properties: [], routes: [],
  commutes: [{ label: '预计步行', value: '10 分钟' }], insights: [{ heading: '通勤', body: '预计步行 10 分钟' }] };

describe('versioned executive critic', () => {
  it.each(pitchScenarioSchema.options)('runs immediate title review for %s', scenario => {
    const deck = makeDeck([body('one', '市场概览')], { scenario });
    const result = inspectPitchBeforeSend(deck);
    expect(result.issues).toContainEqual(expect.objectContaining({ dimension: 'conclusion-first', slideId: 'one', origin: 'rule' }));
  });

  it('shows all five office hard rules and uses review patches without erasing existing sources or numerical values', () => {
    const original = makeDeck([cover, comparison, waterfall, access], { scenario: 'site-selection' });
    const expected = ['budget', 'cost', 'recommendation', 'commute', 'next-step'];
    expect(inspectPitchBeforeSend(original).issues.filter(issue => issue.severity === 'blocker').map(issue => issue.id)).toEqual(expected);
    let current = original;
    for (const id of expected) {
      const patch = inspectPitchBeforeSend(current).issues.find(item => item.id === id)?.patch;
      expect(patch).toBeDefined();
      if (!patch) continue;
      const applied = applyPitchCriticPatch(current, JSON.parse(JSON.stringify(patch)));
      expect(applied.ok).toBe(true);
      if (applied.ok) current = applied.deck;
    }
    expect(inspectPitchBeforeSend(current).issues.filter(issue => issue.severity === 'blocker')).toEqual([]);
    expect(current.slides[0]).toMatchObject({ title: '优先核验乙楼', recommendation: '优先核验乙楼' });
    expect(current.slides[1]).toMatchObject({ columns: comparison.columns, options: comparison.options, sourceNote: comparison.sourceNote });
    expect(current.slides[2]).toMatchObject({ start: waterfall.start, adjustments: waterfall.adjustments, budget: 900 });
    expect(current.slides[3]).toMatchObject({ commutes: access.commutes, insights: expect.arrayContaining(access.insights) });
    expect(current.slides[4]).toMatchObject({ kind: 'timeline', milestones: [expect.objectContaining({ period: '建议本周' })] });
    expect(pitchDeckSchema.safeParse(current).success).toBe(true);
    expect(original.slides[0].title).toBe('建议首选甲楼');
  });

  it('qualifies each unsupported commute claim in place even beside measured times and an existing ranking caveat', () => {
    const page: PitchSlide = { ...access, title: '到地铁只需 5 分钟', subtitle: '到高铁站只需 20 分钟',
      sourceNote: '通勤暂不纳入排序',
      commutes: [{ label: '实测步行', value: '8 分钟' }, { label: '公交到站', value: '12 分钟' }],
      insights: [{ heading: '两条路线', body: '实测步行 8 分钟，去机场 30 分钟。沿途可走连廊。' }] };
    const deck = makeDeck([page], { scenario: 'site-selection' });
    const issue = inspectPitchBeforeSend(deck).issues.find(item => item.id === 'commute');
    expect(issue?.patch?.op).toBe('fix-rule');
    if (!issue?.patch) throw new Error('Expected commute patch');
    const applied = applyPitchCriticPatch(deck, issue.patch);
    expect(applied).toMatchObject({ ok: true, deck: { slides: [{ title: '待核实：到地铁只需 5 分钟',
      subtitle: '待核实：到高铁站只需 20 分钟', sourceNote: page.sourceNote,
      commutes: [{ label: '实测步行', value: '8 分钟' }, { label: '公交到站', value: '待核实：12 分钟' }],
      insights: [{ heading: '两条路线', body: '实测步行 8 分钟，待核实：去机场 30 分钟。沿途可走连廊。' }],
    }] } });
    if (applied.ok) {
      expect(hasPitchVisualRegression(deck, applied.deck)).toBe(false);
      expect(inspectPitchBeforeSend(applied.deck).issues.some(item => item.id === 'commute')).toBe(false);
    }
  });

  it('keeps the commute blocker when qualifying the original claim increases overflow', () => {
    const page: PitchSlide = { ...access, commutes: [{ label: '到站', value: '步行到地铁 25 分钟' }],
      sourceNote: '通勤暂不纳入排序' };
    const deck = makeDeck([page], { scenario: 'site-selection' });
    const annotated = { ...deck, slides: [{ ...page, commutes: [{ label: '到站', value: '待核实：步行到地铁 25 分钟' }] }] };
    expect(hasPitchVisualRegression(deck, annotated)).toBe(true);
    const issue = inspectPitchBeforeSend(deck).issues.find(item => item.id === 'commute');
    expect(issue).toMatchObject({ severity: 'blocker' });
    expect(issue?.patch).toBeUndefined();
    expect(applyPitchCriticPatch(deck, { op: 'fix-rule', rule: 'commute', slideId: page.id,
      version: pitchCriticVersion(deck) })).toEqual({ ok: false, reason: 'unsafe' });
  });

  it('keeps the scope of each commute qualification and leaves asserted times in map identifiers for manual review', () => {
    const page: PitchSlide = { ...access, title: '非实测步行 5 分钟', commutes: [],
      insights: [{ heading: '通勤', body: '无实测依据，到站 6 分钟' }] };
    const deck = makeDeck([page], { scenario: 'site-selection' });
    const issue = inspectPitchBeforeSend(deck).issues.find(item => item.id === 'commute');
    if (!issue?.patch) throw new Error('Expected commute patch');
    expect(applyPitchCriticPatch(deck, issue.patch)).toMatchObject({ ok: true, deck: { slides: [{
      title: page.title, insights: [{ heading: '通勤', body: '无实测依据，待核实：到站 6 分钟' }],
    }] } });
    const map = { ...page, title: '区位与交通', insights: [{ heading: '通勤核验', body: '通勤暂不纳入排序' }],
      routes: [{ name: '地铁 1 号线', points: [{ x: 20, y: 25, station: '到机场站只需 7 分钟' }, { x: 50, y: 50 }] }] };
    const mapIssue = inspectPitchBeforeSend(makeDeck([map], { scenario: 'site-selection' })).issues.find(item => item.id === 'commute');
    expect(mapIssue?.severity).toBe('blocker');
    expect(mapIssue?.patch).toBeUndefined();
  });

  it('preserves body, provenance and notes and rejects stale, forged, locked and source-page operations', () => {
    const frame = { ...body('one'), sourceNote: '交付日志', speakerNotes: '仅供口播' };
    const deck = makeDeck([frame, body('two', '执行安排')]);
    const issue = inspectPitchBeforeSend(deck).issues.find(item => item.slideId === 'one' && item.dimension === 'conclusion-first');
    expect(issue?.patch?.op).toBe('use-existing-title');
    if (issue?.patch?.op !== 'use-existing-title') throw new Error('Missing title patch');
    const patch = issue.patch;
    const applied = applyPitchCriticPatch(deck, patch);
    expect(applied).toMatchObject({ ok: true, deck: { slides: [{ ...frame, title: patch.title }, deck.slides[1]] } });
    const changed = makeDeck([frame, { ...deck.slides[1], title: '人工改过的标题' }]);
    expect(applyPitchCriticPatch(changed, patch)).toEqual({ ok: false, reason: 'stale' });
    expect(applyPitchCriticPatch(deck, { ...patch, title: '项目收入增长 30%' })).toEqual({ ok: false, reason: 'unsafe' });
    const protectedDecks = [makeDeck([{ ...frame, locked: true }]), makeDeck([{ ...frame, sourcePageIds: ['archive'] }]),
      makeDeck([{ ...frame, id: 'handoff-reference-public' }])];
    for (const protectedDeck of protectedDecks) {
      const finding = inspectPitchBeforeSend(protectedDeck).issues.find(item => item.dimension === 'conclusion-first');
      expect(finding?.patch).toBeUndefined();
      expect(applyPitchCriticPatch(protectedDeck, { ...patch, slideId: protectedDeck.slides[0].id,
        version: pitchCriticVersion(protectedDeck) })).toEqual({ ok: false, reason: 'locked' });
    }
    expect(pitchCriticVersion(pitchDeckSchema.parse(JSON.parse(JSON.stringify(deck))))).toBe(pitchCriticVersion(deck));
  });

  it('reports repeated copy, unsupported superlatives and three identical body layouts', () => {
    const text = '经过内部复盘，项目协调工作均按原定方案完成，交付保障成效显著。';
    const review = inspectPitchBeforeSend(makeDeck([
      body('first', '项目交付', text), body('second', '外部协作', text), body('third', '内部联调', '全面赋能并确保零风险。'),
    ]));
    expect(review.issues.map(issue => issue.id)).toEqual(expect.arrayContaining([
      'repetition:duplicate:second', 'repetition:unsupported:third', 'layout:monotony:third',
    ]));
  });

  it('removes exact repeated prose and standalone filler while preserving distinct and numeric text', () => {
    const a = body('first', '项目交付', '整套方案已经完成内部交接，业务负责人和验收流程都已确定。');
    const b = body('second', '外部协作', '整套方案已经完成内部交接，业务负责人和验收流程都已确定。');
    const c = body('third', '内部联调', '全面赋能并确保零风险。联调范围已经完成核对，第二批安排待复核。');
    if (a.kind !== 'key-points' || b.kind !== 'key-points' || c.kind !== 'key-points') throw new Error('Invalid fixture');
    const duplicate = makeDeck([a, { ...b, points: [b.points[0], { heading: '已验证', body: '第三组测试已经确认回退流程，继续保留原有回退窗口。' }] }, c]);
    const repeat = inspectPitchBeforeSend(duplicate).issues.find(item => item.id === 'repetition:duplicate:second')?.patch;
    expect(repeat).toMatchObject({ op: 'remove-duplicate', evidenceSlideId: 'first', row: 0 });
    if (!repeat) throw new Error('Expected duplicate patch');
    expect(applyPitchCriticPatch(duplicate, repeat)).toMatchObject({ ok: true, deck: { slides: [a,
      { points: [{ heading: '已验证', body: '第三组测试已经确认回退流程，继续保留原有回退窗口。' }] }, c] } });
    const filler = inspectPitchBeforeSend(duplicate).issues.find(item => item.id === 'repetition:unsupported:third')?.patch;
    expect(filler).toMatchObject({ op: 'remove-filler', row: 0 });
    if (!filler) throw new Error('Expected filler patch');
    const applied = applyPitchCriticPatch(duplicate, filler);
    expect(applied).toMatchObject({ ok: true, deck: { slides: [a, duplicate.slides[1], { points: [
      { heading: '交付', body: '联调范围已经完成核对，第二批安排待复核。' }, c.points[1],
    ] }] } });
    const numeric = makeDeck([body('one', '核验', '系统联调 90% 已经完成，等待验证最终阶段。'),
      body('two', '进展', '系统联调 90% 已经完成，等待验证最终阶段。')]);
    expect(inspectPitchBeforeSend(numeric).issues.find(item => item.id === 'repetition:duplicate:two')?.patch).toBeUndefined();
  });

  it('aligns an opening to an explicit preferred body option without mutating same-receipt provenance or underlying data', () => {
    const sourceRecordId = '11111111-1111-4111-8111-111111111111';
    const recommendation = { ...cover, sourceRecordId };
    const options: PitchSlide = { id: 'options', kind: 'scenario-options', variant: 'decision-table', title: '核对两个方案', sourceRecordId,
      scenarios: ['甲楼', '乙楼'].map((name, index) => ({ name, recommended: Boolean(index), headline: '核对项目资源条件', metric: '接近',
        benefits: ['窗口已经确认'], considerations: ['确认受影响团队'] })) };
    const deck = makeDeck([recommendation, options], { sourceRecordId });
    const fix = inspectPitchBeforeSend(deck).issues.find(item => item.id === 'consistency:recommendation:intro')?.patch;
    expect(fix).toMatchObject({ op: 'align-opening', evidenceSlideId: 'options' });
    if (!fix) throw new Error('Expected explicit recommendation patch');
    expect(applyPitchCriticPatch(deck, fix)).toMatchObject({ ok: true, deck: { sourceRecordId, slides: [
      { sourceRecordId, title: '优先核验乙楼', recommendation: '优先核验乙楼' }, options,
    ] } });
  });

  it('compares same-labeled and same-unit summary metrics with known body data without changing either number', () => {
    const summary: PitchSlide = { id: 'summary', kind: 'executive-summary', variant: 'board-brief', title: '批准双轨上线',
      verdict: '批准双轨上线', partialEvidence: true, metrics: [{ label: '完成率', value: '81%' }], rationale: [{ heading: '进度', body: '核对测试结果。' }], actions: [] };
    const kpi: PitchSlide = { id: 'kpi', kind: 'kpi-showcase', variant: 'featured-metric', title: '项目交付结果',
      metrics: [{ label: '完成率', value: '76%' }], conclusion: '根据测试台账验收联调。' };
    const review = inspectPitchBeforeSend(makeDeck([summary, kpi]));
    expect(review.issues.find(issue => issue.id === 'consistency:metrics:summary')).toMatchObject({ severity: 'warning' });
    expect(review.issues.find(issue => issue.id === 'consistency:metrics:summary')?.patch).toBeUndefined();
  });
});

describe('critic model projection', () => {
  const privateBody = { ...body('private-page', 'Identity Sentinel', '私人项目正文 ContractUserSecret。'),
    sourceNote: 'https://private.example.test/download?token=signature-value', speakerNotes: 'Speaker Notes Sentinel' };

  it('never invokes the model for modelWithheld and retains immediate findings on failure', async () => {
    const write = vi.fn().mockRejectedValue(new Error('provider timeout'));
    const withheld = await reviewPitchBeforeSend(makeDeck([body('one')], { modelWithheld: true }), write);
    expect(withheld.aiStatus).toBe('withheld');
    expect(withheld.issues.some(issue => issue.dimension === 'conclusion-first')).toBe(true);
    expect(write).not.toHaveBeenCalled();
    const failed = await reviewPitchBeforeSend(makeDeck([body('one')]), write);
    expect(failed.aiStatus).toBe('unavailable');
    expect(failed.issues).toEqual(withheld.issues.map(issue => ({ ...issue, patch: issue.patch && { ...issue.patch, version: failed.version } })));
  });

  it('whitelists only structural data for privateBrief and rejects semantic model findings there', async () => {
    const write = vi.fn().mockResolvedValue({ findings: [{ dimension: 'repetition', page: 1, reason: 'unsupported-copy' }] });
    const review = await reviewPitchBeforeSend(makeDeck([privateBody], { privateBrief: true }), write);
    const [prompt] = write.mock.calls[0];
    expect(JSON.parse(prompt).pages[0]).toEqual({ page: 1, kind: 'key-points', variant: 'structured-grid', protected: false, weight: 'medium', dense: false });
    expect(prompt).not.toMatch(/Identity Sentinel|ContractUserSecret|Speaker Notes Sentinel|signature-value|private-page/);
    expect(review.aiStatus).toBe('complete');
    expect(review.issues.every(issue => issue.origin !== 'ai')).toBe(true);
  });

  it('allows standard public quarterly headings and metric labels without admitting arbitrary private values', async () => {
    const page: PitchSlide = { id: 'market', kind: 'market-overview', variant: 'pulse-submarkets', title: '市场概览',
      provenance: 'official_locked', sourceKind: 'market', sourcePeriods: ['2026-Q3'], metrics: [{ label: '空置率', value: 'Sentinel Private Value' },
        { label: '净吸纳量', value: '7654321' }, { label: '秘密条款名称', value: 'hidden-value' }],
      submarkets: ['Confidential Location A', 'Confidential Location B'].map(name => ({ name, rent: '79', vacancy: '私有内部指标', supply: '66', signal: '私人' })),
      trends: [{ trend: 'Secret Trend A', impact: 'Internal Impact' }, { trend: 'Secret Trend B', impact: 'Internal Impact' }], takeaway: 'Hidden Market Conclusion' };
    const write = vi.fn().mockResolvedValue({ findings: [] });
    await reviewPitchBeforeSend(makeDeck([page], { scenario: 'quarterly-brief', privateBrief: true }), write);
    const [prompt] = write.mock.calls[0];
    expect(JSON.parse(prompt).pages[0]).toMatchObject({ title: '市场概览', metrics: ['空置率', '净吸纳量'] });
    expect(prompt).not.toMatch(/7654321|Sentinel|秘密条款|hidden-value|Confidential|Secret Trend|Internal Impact|Hidden Market/);
  });

  it('omits private fields, linked sources, secret URLs and identities from a public prompt', async () => {
    const front: PitchSlide = { ...cover, meta: [{ label: '客户', value: 'Identity Name' }], recommendation: '为 Identity Name 制作',
      image: { src: 'https://signed.example.test?token=asset-secret', alt: 'Identifying caption' } };
    const content: PitchSlide = { ...body('public', '项目交付安排', '交付依赖于书面确认。'), speakerNotes: 'speaker-text-secret',
      subtitle: '另一个私人副标题' };
    const source: PitchSlide = { ...body('pinned', 'Frozen Private Title', '不能泄露的原始正文'), sourcePageIds: ['source-private-uuid'] };
    const write = vi.fn().mockResolvedValue({ findings: [] });
    const review = await reviewPitchBeforeSend(makeDeck([front, content, privateBody, source]), write);
    const [prompt] = write.mock.calls[0];
    expect(prompt).toContain('交付依赖于书面确认');
    expect(prompt).not.toMatch(/Identity Name|asset-secret|Identifying caption|speaker-text-secret|ContractUserSecret|Frozen Private|原始正文|source-private-uuid|signature-value|私人副标题/);
    expect(review.aiStatus).toBe('complete');
  });

  it('withholds contact values and their repetitions in model evidence, metrics and local title patches', async () => {
    const contact: PitchSlide = { id: 'contact', kind: 'key-points', variant: 'structured-grid', title: '交付对接',
      points: [{ heading: '客户联系人', body: '齐洛舟（项目经理）' }, { heading: '执行', body: '齐洛舟已确认对接。' },
        { heading: '姓名', body: '单' }, { heading: '记录', body: '单' }, { heading: '安排', body: '单位交付依赖于书面许可。' }] };
    const summary: PitchSlide = { id: 'summary', kind: 'kpi-showcase', variant: 'featured-metric', title: '齐洛舟',
      metrics: [{ label: 'Contact person', value: 'Name: Sable Queue (Owner)' }, { label: '核验进度', value: '96%' }],
      conclusion: 'Sable Queue 已完成书面核验。' };
    const repeats = body('repeat', '项目情况', '齐洛舟已确认对接。');
    const deck = makeDeck([contact, summary, repeats]);
    const write = vi.fn().mockResolvedValue({ findings: [] });
    const reviewed = await reviewPitchBeforeSend(deck, write);
    const [prompt] = write.mock.calls[0];
    const { pages } = JSON.parse(prompt);
    expect(pages[0].evidence).toEqual(['单位交付依赖于书面许可。']);
    expect(pages[1].metrics).toEqual(['核验进度 · 96%']);
    expect(prompt).not.toMatch(/齐洛舟|Sable Queue/);
    expect(JSON.stringify(reviewed)).not.toMatch(/齐洛舟|Sable Queue/);
    expect(applyPitchCriticPatch(deck, { op: 'use-existing-title', title: '齐洛舟已确认对接。', slideId: repeats.id,
      version: pitchCriticVersion(deck) })).toEqual({ ok: false, reason: 'unsafe' });
  });

  it('accepts model-selected, on-page title evidence and rejects arbitrary model payloads', async () => {
    const deck = makeDeck([body('one', '交付安排')]);
    const write = vi.fn().mockResolvedValue({ findings: [{ dimension: 'conclusion-first', page: 1, reason: 'weak-title', evidence: 1 }] });
    const review = await reviewPitchBeforeSend(deck, write);
    const finding = review.issues.find(issue => issue.origin === 'ai');
    expect(finding?.patch).toMatchObject({ op: 'use-existing-title', title: '经过核对，交付范围已确认，仅将审批安排留待复核。' });
    write.mockResolvedValueOnce({ findings: [{ dimension: 'conclusion-first', page: 1, reason: 'weak-title', title: '注入新指标 75%' }] });
    expect(await reviewPitchBeforeSend(deck, write)).toMatchObject({ aiStatus: 'unavailable', issues: [] });
  });

  it('sandboxes model-identified short repetitions and unsupported standalone slogans beside quantitative evidence', async () => {
    const a = body('one', '执行顺序', '对接按此前流程进行。');
    const b = body('two', '执行原则', '对接按此前流程进行。');
    const c = body('three', '交付结果', '行业领先。项目共完成了 3 轮核验，动作顺序已经登记。');
    const write = vi.fn().mockResolvedValue({ findings: [
      { dimension: 'repetition', page: 2, reason: 'repeated-copy', relatedPage: 1 },
      { dimension: 'repetition', page: 3, reason: 'unsupported-copy' },
    ] });
    const deck = makeDeck([a, b, c]);
    const reviewed = await reviewPitchBeforeSend(deck, write);
    expect(reviewed.issues).toContainEqual(expect.objectContaining({ id: 'ai:repetition:two', patch: expect.objectContaining({ op: 'remove-duplicate' }) }));
    const fix = reviewed.issues.find(item => item.id === 'ai:repetition:three')?.patch;
    expect(fix?.op).toBe('remove-filler');
    if (!fix) throw new Error('Expected exact slogan removal');
    expect(applyPitchCriticPatch(deck, fix)).toMatchObject({ ok: true, deck: { slides: [a, b, {
      points: [expect.objectContaining({ body: '项目共完成了 3 轮核验，动作顺序已经登记。' }), expect.anything()],
    }] } });
  });
});
