// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pitchInterviewRequestSchema, runPitchInterview } from '../interview';
import { cleanPitchText } from '../intake';
import { generateDeckFromOutline } from '../generator';
import { planRequestSchema } from '../outline-types';
import { planPitchOutline } from '../planner';
import type { PitchDataPort } from '../server-data';

afterEach(() => vi.useRealTimers());

const parse = pitchInterviewRequestSchema.parse.bind(pitchInterviewRequestSchema);
const ports = () => ({
  searchBuildings: vi.fn<PitchDataPort['searchBuildings']>().mockResolvedValue([]),
  getMarketTrends: vi.fn<PitchDataPort['getMarketTrends']>().mockResolvedValue(undefined),
  searchBrochureHighlights: vi.fn<PitchDataPort['searchBrochureHighlights']>(),
  readAiReference: vi.fn<PitchDataPort['readAiReference']>(),
  readTopic: vi.fn<PitchDataPort['readTopic']>(),
  readHandoff: vi.fn<NonNullable<PitchDataPort['readHandoff']>>(),
});

describe('PPT Studio guided interview', () => {
  it.each([true, false])('定制通用追问保留无冒号的原稿正文（选推荐项 %s）', async chosen => {
    const copy = '新员工先到前台核验入职材料并领取工牌，随后由导师带领熟悉办公区域并完成安全培训。';
    const preference = '突出导师陪同安排';
    const request = parse({ prompt: '做一份新员工入职培训 PPT', round: 2, skip: true, askedQuestionIds: ['general-focus'],
      answers: [{ questionId: 'general-focus', text: copy, optionIds: chosen ? ['choice-1'] : [],
        recommendations: chosen ? [preference] : [] }] });

    const { planInput } = await runPitchInterview(request);
    const staticResult = await runPitchInterview(parse({ ...request, answers: [{ questionId: 'general-focus', text: copy }] }));
    const data = ports();
    const plan = await planPitchOutline(planInput, data);
    const deck = await generateDeckFromOutline(plan, data);
    const staticPlan = await planPitchOutline(staticResult.planInput, data);
    expect(planInput.intake?.answers).toEqual([
      ...(chosen ? [{ id: 'focus:general-focus', value: preference }] : []),
      { id: 'general-focus', value: copy },
      { id: 'general-content', value: copy },
    ]);
    expect(plan.slides).toEqual(staticPlan.slides);
    expect(JSON.stringify(deck.slides)).toContain('核验入职材料并领取工牌');
    expect(JSON.stringify(deck.slides)).not.toContain(preference);
  });

  it.each([
    ['做个季度汇报', 'general-business', 'kpi-results'],
    ['项目复盘', 'general-business', 'project-scope'],
    ['做选址方案', 'site-selection', 'search-area'],
    ['做楼宇招商代理提案', 'landlord-leasing', 'leasing-goal'],
    ['做单楼项目推介', 'landlord-leasing', 'property'],
    ['做季度市场简报', 'quarterly-brief', 'market-scope'],
  ])('识别 %s 并提出场景需要的问题', async (prompt, scenario, field) => {
    const out = await runPitchInterview(parse({ prompt, language: 'bilingual' }));
    expect(out.planInput).toMatchObject({ scenario, authoring: 'guided', language: 'bilingual' });
    expect(out.questions).toHaveLength(3);
    expect(out.questions.find(q => q.id === field)).toBeDefined();
    for (const q of out.questions) {
      expect(q.prompt).toMatch(/\p{Script=Han}.+ \/ [A-Z]/u);
      expect(q.options.length).toBeGreaterThanOrEqual(3);
      expect(q.options.length).toBeLessThanOrEqual(4);
      expect(q.options.every(option => option.label.includes(' / '))).toBe(true);
    }
    expect(planRequestSchema.safeParse(out.planInput).success).toBe(true);
  });

  it('从长会议纪要与多份材料找到已有信息，不重复追问', async () => {
    const material = [
      '客户会议纪要。'.repeat(500), '汇报给管理层。', '本次覆盖 2026 年第三季度。',
      '核心成果：签约 12 个项目并交付客户培训。', '卡点：法务复核等待两个工作组排期。',
      '拍板事项：确认追加运营资源。', '演示控制在 4 页。'
    ].join('\n');
    const write = vi.fn();
    const getPorts = vi.fn(ports);
    const out = await runPitchInterview(parse({
      prompt: '做个季度汇报', intake: { materials: [
        { name: '纪要.txt', text: material }, { name: '成果摘要.txt', text: '收入同比增长 8%。' },
      ] },
    }), { write, ports: getPorts });
    expect(out).toMatchObject({ status: 'ready', questions: [], missing: [], planInput: { pageCount: 4, scenario: 'general-business' } });
    expect(out.planInput.intake?.materials[0].text).toContain('签约 12 个项目');
    expect(write).not.toHaveBeenCalled();
    expect(getPorts).not.toHaveBeenCalled();
  });

  it('第二轮保留选项和补充文字，跳过后给出可生成的需求', async () => {
    const base = { prompt: '做个季度汇报', language: 'en' };
    const first = await runPitchInterview(parse(base));
    const askedQuestionIds = first.questions.map(({ id }) => id);
    const answers = [
      { questionId: 'audience', optionIds: ['executives'], text: 'Regional committee' },
      { questionId: 'page-count', optionIds: ['4'] },
    ];
    const second = await runPitchInterview(parse({ ...base, round: 2, askedQuestionIds, answers }));
    expect(second.questions).toHaveLength(3);
    expect(second.questions.every(q => !askedQuestionIds.includes(q.id))).toBe(true);
    expect(second.planInput).toMatchObject({ pageCount: 4, intake: { answers: [
      { id: 'audience', value: 'Executive leadership · Regional committee' }, { id: 'page-count', value: '4-slide executive summary' },
    ] } });
    const write = vi.fn();
    const skipped = await runPitchInterview(parse({ ...base, round: 2, askedQuestionIds, answers, skip: true }), { write });
    expect(skipped).toMatchObject({ round: 2, status: 'ready', questions: [], planInput: second.planInput });
    expect(write).not.toHaveBeenCalled();
  });

  it.each([undefined, 'zh'] as const)('从英文旧项目继承语言，保留用户的显式语言 %s', async language => {
    const data = ports();
    const projectId = '76880166-b1a8-4ace-a16e-8dd20c43c438';
    data.readHandoff.mockImplementation(async input => ({
      buildingIds: [], brief: 'London office project', pages: [], language: input.language ?? 'en',
    }));
    const input = parse({ prompt: '选址方案', projectId, language });
    const result = await runPitchInterview(input, { ports: () => data });
    const effectiveLanguage = language ?? 'en';
    expect(result.planInput).toMatchObject({ projectId, language: effectiveLanguage });
    expect(result.questions.find(question => question.id === 'audience')?.options[0].label)
      .toBe(language === 'zh' ? '管理层' : 'Executive leadership');
    expect(data.readHandoff).toHaveBeenCalledOnce();
    const ready = await runPitchInterview({ ...input, skip: true, answers: [{ questionId: 'audience', optionIds: ['executives'] }] },
      { ports: () => data });
    expect(ready.planInput.intake?.answers[0].value).toBe(language === 'zh' ? '管理层' : 'Executive leadership');
    expect(await planPitchOutline(ready.planInput, data)).toMatchObject({ projectId, language: effectiveLanguage });
  });

  it('旧项目语言暂未查到时，大纲输入仍允许后续继承语言', async () => {
    const data = ports();
    data.readHandoff.mockRejectedValueOnce(new Error('temporary failure'))
      .mockResolvedValue({ buildingIds: [], brief: 'London office project', language: 'en', pages: [] });
    const result = await runPitchInterview(parse({
      prompt: '选址方案', projectId: '76880166-b1a8-4ace-a16e-8dd20c43c438', skip: true,
    }), { ports: () => data });
    expect(result.planInput.language).toBeUndefined();
    expect(result.notices.map(notice => notice.code)).toContain('data-unavailable');
    expect((await planPitchOutline(result.planInput, data)).language).toBe('en');
  });

  it('内部汇报和项目复盘不构造楼宇端口，给外部模型的请求不含私密标签或姓名', async () => {
    const getPorts = vi.fn(ports);
    const write = vi.fn();
    const out = await runPitchInterview(parse({
      scenario: 'project-review', prompt: '跨团队复盘\n客户实名：示例赵某\n底价：999888 元\n对外资料：\n项目名称：年度协作',
      intake: { materials: [{ name: '内部备注', text: '仅内部：秘密客户代号 QQQ-771' }, { name: '复盘.txt', text: '经验：提前安排复核。' }] },
      pinnedBuildingIds: ['building-1'], briefMaterial: { areaSqm: 4200, markets: ['CBD'], quotes: [] },
    }), { ports: getPorts, write });
    expect(getPorts).not.toHaveBeenCalled();
    expect(write).toHaveBeenCalledOnce();
    const payload = write.mock.calls[0][0].brief;
    expect(payload).toContain('提前安排复核');
    expect(payload).not.toMatch(/示例赵某|999888|QQQ-771/);
    expect(JSON.stringify(out)).not.toMatch(/示例赵某|999888|QQQ-771|building-1|4200|CBD/);
    expect(out.planInput.privateBrief).toBe(true);
    expect(out.notices.some(({ code }) => code === 'private-material')).toBe(true);
  });

  it('个人联系方式在访谈送模与回传之前清除，正常业务事实保留', async () => {
    const write = vi.fn().mockResolvedValue({ order: ['audience'] });
    const out = await runPitchInterview(parse({
      prompt: '项目复盘；原件寄给 alice@example.test；年度累计 16 场培训；已核对总额 13800123456 元。',
      handoffSummary: '跟进：frank＠example.test；+44 20 7946 0958；项目安排保持原定节点。',
      intake: { answers: [{ id: 'next-actions', value: '安排复核；136 0012 3456' }],
        materials: [{ name: '纪要 alice+work@example.test.txt', text: '变更获得批准。请抄送 bo\u200bb@example.test。' }] },
    }), { write });
    expect(write).toHaveBeenCalledOnce();
    expect(write.mock.calls[0][0].brief).toContain('年度累计 16 场培训');
    expect(write.mock.calls[0][0].brief).toContain('变更获得批准');
    expect(write.mock.calls[0][0].brief).not.toMatch(/example\.test|alice|frank|bob|7946 0958/);
    expect(JSON.stringify(out.planInput)).not.toMatch(/example\.test|alice|frank|bob|136 0012 3456|7946 0958/);
    expect(out.planInput.prompt).toContain('13800123456 元');
    expect(out.planInput.intake?.answers).toEqual([{ id: 'next-actions', value: '安排复核' }]);
    expect(out.notices).toContainEqual(expect.objectContaining({ code: 'private-material' }));
  });

  it('粘贴 Markdown 表格时把联系人整列从模型请求和需求回传中移除', async () => {
    const write = vi.fn().mockResolvedValue({ order: ['audience'] });
    const out = await runPitchInterview(parse({
      prompt: '项目复盘',
      intake: { materials: [{ name: '对接清单.md', text: [
        '| 项目 | 客户联系人 | 交付结果 |', '| --- | --- | --- |',
        '| 北区试点 | 王某甲 | 已交付 27 场培训 |', '| 西区试点 | 王某乙 | 完成验收 |',
      ].join('\n') }] },
    }), { write });
    expect(write).toHaveBeenCalledOnce();
    expect(write.mock.calls[0][0].brief).toContain('已交付 27 场培训');
    expect(write.mock.calls[0][0].brief).not.toMatch(/客户联系人|王某[甲乙]/);
    expect(out.planInput.intake?.materials[0]?.text).toBe([
      '| 项目 | 交付结果 |', '| --- | --- |', '| 北区试点 | 已交付 27 场培训 |', '| 西区试点 | 完成验收 |',
    ].join('\n'));
    expect(out.notices).toContainEqual(expect.objectContaining({ code: 'private-material' }));
  });

  it('Markdown 链接和行内格式包裹的联系人列不会进入模型或回传', async () => {
    const write = vi.fn().mockResolvedValue({ order: ['audience'] });
    const result = await runPitchInterview(parse({
      prompt: '项目复盘',
      intake: { materials: [{ name: '对接表.md', text: [
        '| 项目 | **[客户联系人](https://example.test/people(a) "目录")** | Client [`Contact`](#directory) | [<em>Contact  Name</em>][people] | 交付结果 |',
        '| --- | --- | --- | --- | --- |',
        '| 北区试点 | 对接人甲 | 对接人乙 | 对接人丙 | 已交付 27 场培训 |',
        '',
        '[people]: #directory',
      ].join('\n') }] },
    }), { write });
    expect(write).toHaveBeenCalledOnce();
    expect(write.mock.calls[0][0].brief).toContain('| 北区试点 | 已交付 27 场培训 |');
    expect(result.planInput.intake?.materials[0]?.text).toContain('| 北区试点 | 已交付 27 场培训 |');
    expect(JSON.stringify([write.mock.calls[0][0].brief, result.planInput])).not.toMatch(/对接人[甲乙丙]|客户联系人|Client.*Contact|example\.test/);
  });

  it.each(['联系人', 'Contact', '**Client Contact**', '`Contact Name`'])('保留 %s 相邻的列与转义竖线', heading => {
    const input = [
      `项目 | ${heading} | 实际结果`, ':--- | ---: | ---',
      '交付 \\| 培训 | 对接人甲 \\| 对接人乙 | 27 场', '',
      '| Contact |', '| --- |', '对接人丙', '', '后续：确认培训总结。',
    ].join('\r\n');
    const sanitized = cleanPitchText(input);
    expect(sanitized).toMatchObject({ redactedContact: true, privateMaterial: false });
    expect(sanitized.text).toContain('| 交付 \\| 培训 | 27 场 |');
    expect(sanitized.text).toContain('后续：确认培训总结。');
    expect(sanitized.text).not.toMatch(/对接人[甲乙丙]|Contact|联系人/);
  });

  it.each([
    ['> ', '> ', '| Contact | 交付结果 |', '> | 交付结果 |'],
    ['- ', '  ', 'Contact | 交付结果', '- | 交付结果 |'],
  ])('移除 %s 嵌套 Markdown 表格中的联系列', (marker, indent, originalHeader, header) => {
    const input = [
      `${marker}${originalHeader}`, `${indent}| --- | --- |`,
      `${indent}| 对接人甲 | 完成 27 场 |`, `${indent}对接人乙`, '', '后续项：确认培训总结。',
    ].join('\n');
    const { text } = cleanPitchText(input);
    expect(text).toContain(header);
    expect(text).toContain('完成 27 场');
    expect(text).toContain('确认培训总结');
    expect(text).not.toMatch(/对接人[甲乙]|Contact/);
  });

  it('页数只接受该题合法选项，手填页数仍能采用', async () => {
    const base = { prompt: '做个季度汇报', skip: true, language: 'en' };
    const invalid = await runPitchInterview(parse({
      ...base, answers: [{ questionId: 'page-count', optionIds: ['3'] }, { questionId: 'audience', optionIds: ['18', 'executives'] }],
    }));
    expect(invalid.planInput.pageCount).toBeUndefined();
    expect(invalid.planInput.intake?.answers).toEqual([{ id: 'audience', value: 'Executive leadership' }]);
    const selected = await runPitchInterview(parse({ ...base, answers: [{ questionId: 'page-count', optionIds: ['29', '18'] }] }));
    expect(selected.planInput.pageCount).toBe(18);
    const custom = await runPitchInterview(parse({ ...base, answers: [{ questionId: 'page-count', text: '5' }] }));
    expect(custom.planInput.pageCount).toBe(5);
  });

  it('没有候选时保留原筛选条件并提供来源选择，读取故障另行提示', async () => {
    const data = ports();
    const request = parse({ prompt: '外企选址，商圈：冷门测试区\n面积 800 平米' });
    const unmatched = await runPitchInterview(request, { ports: () => data });
    expect(data.searchBuildings).toHaveBeenCalledTimes(1);
    expect(data.searchBuildings).toHaveBeenCalledWith(expect.objectContaining({ submarkets: ['冷门测试区'], minAreaSqm: 800 }));
    expect(unmatched.questions.map(q => q.id).slice(0, 2)).toEqual(['no-match', 'no-match-scope']);
    expect(unmatched.notices).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'no-match' })]));

    data.searchBuildings.mockRejectedValue(new Error('offline'));
    const unavailable = await runPitchInterview(request, { ports: () => data });
    expect(unavailable.notices.map(({ code }) => code)).toContain('data-unavailable');
    expect(unavailable.notices.map(({ code }) => code)).not.toContain('no-match');
    data.searchBuildings.mockRejectedValue(new Error('QUERY_DENIED'));
    await expect(runPitchInterview(request, { ports: () => data })).rejects.toThrow('QUERY_DENIED');
  });

  it('同时保留口述、附件与季度报价，区分报价与净有效租金', async () => {
    const data = ports();
    data.searchBuildings.mockResolvedValue([{
      id: 'the-tower', name: '元辰大厦', submarket: 'CBD', rentPerSqmDay: 9, effectiveRent: 101, quarterLabel: '2026-Q3',
    }]);
    const out = await runPitchInterview(parse({
      scenario: 'site-selection', prompt: '候选楼宇：元辰大厦\n元辰大厦报价 8 元/平方米/天\n月度预算 200000 元/月',
      intake: { materials: [{ name: '业主报价表', text: '元辰大厦报价 7 元/平方米/天\n月度预算 220000 元/月' }] },
    }), { ports: () => data });
    const conflicts = out.notices.filter(notice => notice.code === 'source-conflict').map(notice => notice.message);
    expect(conflicts.join(' ')).toMatch(/200,000.*220,000/);
    expect(conflicts.join(' ')).toMatch(/243\.33.*212\.92.*2026-Q3.*273\.75/);
    expect(conflicts.join(' ')).not.toContain('101');
    expect(out.questions.map(q => q.id).slice(0, 2)).toEqual(['source-conflict', 'conflict-basis']);
  });

  it('只接受资料原文作为模型覆盖依据，忽略无效 ID 与虚构证据', async () => {
    const settings = parse({ prompt: '项目复盘。工作对象是北区交接试点。', language: 'en' });
    const write = vi.fn().mockResolvedValue({
      covered: [{ id: 'project-scope', quote: '工作对象是北区交接试点' }, { id: 'decision', quote: 'Approve the invented budget' },
        { id: 'audience', quote: '工作对象是北区交接试点' }],
      order: ['not-a-question', 'decision', 'project-results'],
    });
    const out = await runPitchInterview(settings, { write });
    expect(out.engineMode).toBe('ai');
    expect(out.missing).not.toContain('project-scope');
    expect(out.missing).toContain('decision');
    expect(out.missing).toContain('audience');
    expect(out.questions[0].id).toBe('decision');
    expect(out.questions.every(question => /^[A-Z]/.test(question.prompt))).toBe(true);
  });

  it('只选择指标类型时保留关注项，实际结果仍为缺项', async () => {
    const out = await runPitchInterview(parse({ prompt: '做个季度汇报', round: 2,
      answers: [{ questionId: 'kpi-results', optionIds: ['revenue'] }, { questionId: 'blockers', optionIds: ['none'] }],
      askedQuestionIds: ['kpi-results'], skip: true }));
    expect(out.planInput.intake?.answers).toEqual([
      { id: 'focus:kpi-results', value: '收入与目标完成率' }, { id: 'blockers', value: '当前无重大卡点' },
    ]);
    expect(out.missing).toContain('kpi-results');
    expect(out.missing).not.toContain('blockers');
  });

  it('动态追问基于脱敏资料，推荐项作为偏好，补写保留为回答', async () => {
    const input = { scenario: 'project-review', prompt: '请复盘库房搬迁。\n客户名称：星瀚资本',
      intake: { materials: [{ name: '纪要.txt', text: '联系人：王小宇；星瀚资本确认试搬完成后需切换值班。' }] } };
    const followup = { id: 'decision', prompt: '试搬结束后，听众需要决定哪项切换安排？', options: ['批准夜间切换', '留出并行值班窗口'] };
    const write = vi.fn().mockResolvedValue({ followups: [followup] });
    const first = await runPitchInterview(parse(input), { write });
    expect(write.mock.calls[0][0].brief).toContain('试搬完成后需切换值班');
    expect(write.mock.calls[0][0].brief).not.toMatch(/星瀚资本|王小宇/);
    expect(first.engineMode).toBe('ai');
    expect(first.questions[0]).toEqual({
      id: 'decision', dynamic: true, prompt: followup.prompt,
      options: [{ id: 'choice-1', label: '批准夜间切换' }, { id: 'choice-2', label: '留出并行值班窗口' }],
    });
    const second = await runPitchInterview(parse({ ...input, skip: true, askedQuestionIds: ['decision'],
      answers: [{ questionId: 'decision', recommendations: ['批准夜间切换', '假报价 88 万元'], text: '委员会还需确认应急人手' }] }), { write });
    expect(second).toMatchObject({ status: 'ready', questions: [], planInput: { intake: { answers: [
      { id: 'focus:decision', value: '批准夜间切换' }, { id: 'decision', value: '委员会还需确认应急人手' },
    ] } } });
    expect(write).toHaveBeenCalledOnce();
  });

  it('硬性费用口径优先，拒绝模型替换和未授权送模', async () => {
    const input = { scenario: 'site-selection', prompt: '办公选址，控制在八页',
      briefMaterial: { markets: [], quotes: [], review: ['budget-period'] } };
    const write = vi.fn().mockResolvedValue({ followups: [
      { id: 'confirm-units', prompt: '是否认可已确定的报价？', options: ['批准报价', '重新报价'] },
    ] });
    const withheld = await runPitchInterview(parse({ ...input, modelWithheld: true }), { write });
    expect(withheld.questions[0].id).toBe('confirm-units');
    expect(write).not.toHaveBeenCalled();
    const first = await runPitchInterview(parse(input), { write });
    expect(first.questions[0]).toEqual(withheld.questions[0]);
    expect(first.engineMode).toBe('structured');
    const skip = await runPitchInterview(parse({ ...input, skip: true }), { write });
    expect(skip.questions.map(({ id }) => id)).toEqual(['confirm-units']);
    expect((await runPitchInterview(parse({ ...input, skip: true, askedQuestionIds: ['confirm-units'] }), { write })).status).toBe('ready');
  });

  it('从 Markdown 表头提取项目和客户名，并遮蔽在需求和其他附件中的重复名称', async () => {
    const write = vi.fn().mockResolvedValue({ order: ['decision'] });
    await runPitchInterview(parse({
      scenario: 'project-review', prompt: '复盘星瀚资本的交接流程。',
      intake: { materials: [
        { name: '原表.md', text: '| **客户名称** | 事由 | 项目名称 |\n| --- | --- | --- |\n| 星瀚资本 | 分批交付 | 西塔升级 |' },
        { name: '进度.txt', text: '西塔升级完成试运行，星瀚资本确认可按原节点复盘。' },
      ] },
    }), { write });
    expect(write).toHaveBeenCalledOnce();
    const brief = write.mock.calls[0][0].brief;
    expect(brief).toContain('分批交付');
    expect(brief).toContain('完成试运行');
    expect(brief).not.toMatch(/星瀚资本|西塔升级/);
  });

  it('模糊通用演示采用项目复盘问法，不查询楼宇', async () => {
    const getPorts = vi.fn(ports);
    const out = await runPitchInterview(parse({ prompt: '帮我做一套 PPT' }), { ports: getPorts });
    expect(out.planInput.scenario).toBe('general-business');
    expect(getPorts).not.toHaveBeenCalled();
  });

  it('全市季度市场简报使用正式全市数据入口', async () => {
    const data = ports();
    data.getMarketTrends.mockResolvedValue({ quarterLabel: '2026-Q3', series: [], headlineMetrics: [], sourceNote: '本季度正式统计' });
    const out = await runPitchInterview(parse({ prompt: '北京写字楼季度市场简报' }), { ports: () => data });
    expect(data.getMarketTrends).toHaveBeenCalledWith([], undefined);
    expect(out.missing).not.toContain('market-scope');
    expect(out.notices.some(notice => notice.code === 'no-match')).toBe(false);
    data.getMarketTrends.mockResolvedValue(undefined);
    const unresolved = await runPitchInterview(parse({ prompt: '北京写字楼季度市场简报' }), { ports: () => data });
    expect(unresolved.questions.map(question => question.id).slice(0, 2)).toEqual(['market-no-match', 'market-no-match-scope']);
  });

  it('指定冷门商圈时不把全市统计当成该商圈的正式数据', async () => {
    const data = ports();
    data.getMarketTrends.mockResolvedValue({ quarterLabel: '2026-Q3', headlineMetrics: [], sourceNote: '本季度正式统计', series: [
      { name: '北京', categories: ['2026-Q3'], values: [20], metric: 'rent' },
    ] });
    const out = await runPitchInterview(parse({ prompt: '季度市场简报，子市场：冷门测试区' }), { ports: () => data });
    expect(data.getMarketTrends).toHaveBeenCalledWith(['冷门测试区'], undefined);
    expect(out.notices.some(notice => notice.code === 'no-match')).toBe(true);
  });

  it.each([new Error('rate-limited'), { questions: [{ prompt: 'unexpected shape' }] }])('保留输入并降级模型异常 %s', async failure => {
    const input = parse({ prompt: '做个季度汇报', intake: { answers: [{ id: 'audience', value: '经营管理层' }] } });
    const write = failure instanceof Error ? vi.fn().mockRejectedValue(failure) : vi.fn().mockResolvedValue(failure);
    const out = await runPitchInterview(input, { write });
    expect(out).toMatchObject({ engineMode: 'structured', planInput: { prompt: input.prompt, intake: input.intake } });
    expect(out.questions.every(question => question.id !== 'audience')).toBe(true);
    expect(out.notices).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'ai-fallback' })]));
  });

  it('模型超出耗时上限时取消模型操作并返回本地问题', async () => {
    vi.useFakeTimers();
    const onAbort = vi.fn();
    const out = runPitchInterview(parse({ prompt: '做个季度汇报' }), {
      write: ({ signal }) => new Promise((_resolve, reject) => signal?.addEventListener('abort', () => {
        onAbort(signal.reason);
        reject(signal.reason);
      }, { once: true })),
    });
    await vi.advanceTimersByTimeAsync(38_000);
    expect(await out).toMatchObject({ status: 'questions', engineMode: 'structured', notices: [{ code: 'ai-fallback' }] });
    expect(onAbort).toHaveBeenCalledWith(expect.objectContaining({ name: 'TimeoutError' }));
  });

  it('读取超时取消实际操作，延迟返回的交接资料不再触发后续选楼', async () => {
    vi.useFakeTimers();
    const data = ports();
    const resolveHandoff = Promise.withResolvers<Awaited<ReturnType<typeof data.readHandoff>>>();
    data.readHandoff.mockReturnValue(resolveHandoff.promise);
    const onAbort = vi.fn();
    const out = runPitchInterview(parse({ prompt: '选址方案', projectId: '76880166-b1a8-4ace-a16e-8dd20c43c438' }), {
      ports: signal => {
        signal.addEventListener('abort', onAbort, { once: true });
        return data;
      },
    });
    await vi.advanceTimersByTimeAsync(14_000);
    expect(await out).toMatchObject({ status: 'questions', notices: [{ code: 'data-unavailable' }] });
    expect(onAbort).toHaveBeenCalledOnce();
    resolveHandoff.resolve({ buildingIds: ['handoff-1'], pages: [] });
    await vi.advanceTimersByTimeAsync(0);
    expect(data.searchBuildings).not.toHaveBeenCalled();
  });

  it('改选项目复盘时只继承已知语言，访谈与大纲均不读取旧项目', async () => {
    const data = ports();
    data.readHandoff.mockResolvedValue({ buildingIds: ['handoff-1'], language: 'en', pages: [] });
    const out = await runPitchInterview(parse({
      prompt: 'Annual project retrospective',
      scenario: 'project-review',
      projectId: '76880166-b1a8-4ace-a16e-8dd20c43c438',
      handoff: { language: 'en', source: { kind: 'buildings', buildingIds: ['76880166-b1a8-4ace-a16e-8dd20c43c438'] } },
    }), { ports: () => data });
    expect(out.status).toBe('questions');
    expect(out.planInput.language).toBe('en');
    expect(out.planInput.projectId).toBeUndefined();
    expect(out.planInput.handoff).toBeUndefined();
    expect(out.planInput.pinnedBuildingIds).toBeUndefined();
    expect(out.questions[0]?.prompt).toMatch(/[A-Za-z]/);
    expect(data.searchBuildings).not.toHaveBeenCalled();

    const { planPitchOutline } = await import('../planner');
    const planned = await planPitchOutline(out.planInput, data);
    expect(planned.language).toBe('en');
    expect(planned.candidates).toEqual([]);
    expect(planned.slides[0]?.title).toBe('Annual project retrospective');
    expect(data.readHandoff).not.toHaveBeenCalled();
  });
});
