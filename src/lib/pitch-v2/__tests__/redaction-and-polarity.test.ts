// @vitest-environment node
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { cleanPitchText } from '../intake';
import { publicPitchModelText } from '../model-input';
import { planPitchOutline, type PitchWritingPort } from '../planner';
import { generateDeckFromOutline } from '../generator';
import { groundedDocumentCopy } from '../copy-guard';
import { buildVerifiedFactLedger } from '../fact-ledger';
import { pitchPolarityMatches } from '../polarity';
import { exportPitchV2Pptx } from '../export-pptx';
import { type PitchDataPort } from '../server-data';

const ports = {
  searchBuildings: vi.fn(async () => []), getMarketTrends: vi.fn(async () => undefined),
  readAiReference: vi.fn(async () => ({ title: '', caption: '', sections: [], buildingIds: [] })),
  readTopic: vi.fn(async () => ({ title: '', caption: '', sections: [], available: false })),
  searchBrochureHighlights: vi.fn(async () => []),
} satisfies PitchDataPort;

const publicTerms = [
  '确定首选与备选名单',
  '明确商务谈判底线：3,485 万元总成本及不少于 8 个月免租',
  '启动员工沟通及通勤补贴测算',
];
const targetGroups = [
  '专业服务与律所/咨询机构：安静私密的隔音条件，保障私密动线',
  '技术团队：保密隔音及私密会谈空间',
  '金融服务：遵循保密协议和保密规范',
  '共享运营：内部讨论版，安排保密培训',
];
const secretA = '112 元';
const secretB = '35 万';
const credential = 'stage2_fixture_Z5vW9pQ8k';
const phone = '13800138000';
const chapter4 = '四、商务谈判边界与内部保密提示';
const mixed = [
  '# 选址与招商提案', '## 一、核心决策', ...publicTerms.map(item => '- ' + item),
  '## 二、目标客群', ...targetGroups.map(item => '- ' + item),
  '## 三、交付', '- 必须核对双路供电',
  '## ' + chapter4,
  `- 可以继续公开议价；严禁对外披露：私下口头底价 ${secretA}；暗补返现 ${secretB}；公开策略：本周复核工期`,
  '## 五、行动安排', '- 批准进入询价', '## 六、权限', '- 未经审批不得支付押金',
].join('\n');

describe('精准片段脱敏', () => {
  it('完整保留三项公开授权和四类客群描述', () => {
    for (const lines of [publicTerms, targetGroups]) {
      const brief = lines.join('\n');
      const result = cleanPitchText(brief);
      expect(result.text.split('\n')).toEqual(lines);
      expect(result.redaction.count).toBe(0);
    }
  });

  it('同一章只遮蔽明示敏感子句，回执记录行和章节，后续章节照常排版', async () => {
    const result = cleanPitchText(mixed);
    expect(result.text).toContain('## ' + chapter4);
    for (const line of [...publicTerms, ...targetGroups, '可以继续公开议价', '本周复核工期', '## 五、行动安排']) {
      expect(result.text).toContain(line);
    }
    expect(result.redaction).toEqual({ count: 2, locations: [
      { kind: 'confidential', line: 14, chapter: 4 }, { kind: 'confidential', line: 14, chapter: 4 },
    ] });
    expect(JSON.stringify(result)).not.toContain(secretA);
    expect(JSON.stringify(result)).not.toContain(secretB);
    const plan = await planPitchOutline({ prompt: mixed, scenario: 'general-document', documentMode: 'faithful', pageCount: 9 }, ports);
    const write = vi.fn<PitchWritingPort>();
    const deck = await generateDeckFromOutline(plan, ports, { write });
    expect(write).not.toHaveBeenCalled();
    const agenda = deck.slides.flatMap(slide => slide.kind === 'agenda' ? slide.items.map(item => item.title) : []);
    expect(agenda).toEqual(expect.arrayContaining([expect.stringContaining('商务谈判边界与内部保密提示')]));
    expect(agenda.join(' ')).toMatch(/交付.*商务谈判边界与内部保密提示.*行动安排/);
    expect(deck.slides.some(slide => slide.speakerNotes?.includes('本周复核工期'))).toBe(true);
    expect(JSON.stringify(deck)).not.toMatch(/112 元|35 万/);
  });

  it('遮蔽 Markdown 中带保密列标记的单元格，保留同表公共列', () => {
    const raw = ['# 经营复盘', '', '## 二、薪酬审核', '| 保密底价 | 公开报价 | API Key |',
      '| --- | --- | --- |', '| 112 元 | 185 元 | stage2_fixture_secret_547 |', '',
      '预算汇报：批准 4200 万元'].join('\n');
    const result = cleanPitchText(raw);
    expect(result.text).toContain('| 〔已遮蔽〕 | 185 元 | 〔已遮蔽〕 |');
    expect(result.text).toContain('预算汇报：批准 4200 万元');
    expect(result.redaction).toEqual({ count: 2, locations: [
      { kind: 'confidential', line: 6, chapter: 1 }, { kind: 'credential', line: 6, chapter: 1 },
    ] });
  });

  it('精确定位个人手机号及技术凭据，保留所在行的业务信息', () => {
    const raw = [
      '# 校招与技术交接', '## 一、用工安排',
      `- 手机：${phone}，核对校招流程；面试安排已确认`,
      '## 二、研发治理', `- API Key = ${credential}；发布需要评审；Token 轮换由研发组负责`,
    ].join('\n');
    const result = cleanPitchText(raw);
    expect(result.redaction).toEqual({ count: 2, locations: [
      { kind: 'contact', line: 3, chapter: 1 }, { kind: 'credential', line: 5, chapter: 2 },
    ] });
    expect(result.text).toContain('核对校招流程；面试安排已确认');
    expect(result.text).toContain('发布需要评审；Token 轮换由研发组负责');
    expect(JSON.stringify(result)).not.toContain(phone);
    expect(JSON.stringify(result)).not.toContain(credential);
  });

  it('识别分行凭据和只供内部的薪酬明细，保留同一行公共事项', () => {
    const content = '# 交接记录\nAPI Key：\nstage2_fixture_secret_26；发布窗口照常\n薪酬明细（保密）：负责人津贴 35 万；本周确认薪级表\n严禁对外披露：\n人民币 1,234,567 元；公开时程照常';
    const result = cleanPitchText(content);
    expect(result.text).toContain('发布窗口照常');
    expect(result.text).toContain('本周确认薪级表');
    expect(result.text).toContain('公开时程照常');
    expect(result.text).not.toMatch(/stage2_fixture_secret_26|35 万|234,567/);
    expect(result.redaction.locations).toEqual([
      { kind: 'credential', line: 3 }, { kind: 'confidential', line: 4 }, { kind: 'confidential', line: 6 },
    ]);
  });

  it('公开租金、物业费、装修预算、总包、营收和利润按原格式送模', () => {
    const text = '## 北京写字楼租赁\n公开租金 112 元/㎡/月，物业费 21 元/㎡/月，装修预算 35 万元。\n总包上限 4,200 万。\n营收 1 亿元，利润 700 万。';
    expect(publicPitchModelText(text, true)).toBe(text);
    expect(cleanPitchText(text).redaction.count).toBe(0);
  });

  it('拦截旧锁页中的保密值和个人信息，保留公开商务文字及锁页原件', async () => {
    const plan = await planPitchOutline({ prompt: mixed, scenario: 'general-document', documentMode: 'faithful', pageCount: 9 }, ports);
    const deck = await generateDeckFromOutline(plan, ports);
    const original = deck.slides[0];
    const stale = { ...deck, slides: [{ ...original, locked: true as const,
      speakerNotes: `会议安排照常；严禁对外披露：底价 ${secretA}\n手机：${phone}\nAPI Key: ${credential}\n公开报价 135 元` }, ...deck.slides.slice(1)] };
    const archive = await JSZip.loadAsync(await exportPitchV2Pptx(stale));
    const notes = await archive.file('ppt/notesSlides/notesSlide1.xml')?.async('string');
    expect(notes).toContain('会议安排照常');
    expect(notes).toContain('公开报价 135 元');
    expect(notes).not.toMatch(/112 元|13800138000|stage2_fixture/);
    expect(stale.slides[0].speakerNotes).toContain(secretA);
  });
});

describe('逐条守住事实极性', () => {
  it.each([
    ['预算不得超过 4,200 万', '预算不设上限', false],
    ['预算不得超过 4,200 万', '本期预算没有上限', false],
    ['预算不得超过 4,200 万', '预算最多为 4,200 万元', true],
    ['预算不得超过 4,200 万', '预算至少为 4,200 万', false],
    ['免租期不少于 5 个月', '免租期最多 5 个月', false],
    ['免租期不少于 5 个月', '免租至少 5 个月', true],
    ['确认总成本及不少于 8 个月免租', '免租最多 8 个月', false],
    ['不得向非项目成员分发', '可以向非项目成员分发', false],
    ['必须完成法务审查', '无需完成法务审查', false],
    ['未经审批不得支付押金', '可以直接支付押金', false],
    ['未经审批不得支付押金', '确定押金审批流程', true],
    ['The budget must not exceed 500 yuan', 'The budget has no cap', false],
    ['The budget must not exceed USD 500', 'The budget must not exceed CNY 500', false],
    ['The budget must not exceed 500 yuan', 'The budget limit is at most 500 yuan', true],
  ])('核对 %s → %s', (source, proposed, accepted) => expect(pitchPolarityMatches(proposed, source)).toBe(accepted));

  it('允许有依据的上限改写，拒绝无上限及改反极性', () => {
    const evidence = '本项目预算不得超过 4,200 万元';
    const factLedger = buildVerifiedFactLedger({ sourceText: evidence });
    expect(groundedDocumentCopy('预算最多为 4,200 万元', evidence, 'zh', { factLedger })).toBe(true);
    expect(groundedDocumentCopy('预算不设上限', evidence, 'zh', { factLedger })).toBe(false);
    expect(groundedDocumentCopy('预算最多为 4,200 万元且新增 80 万元补贴', evidence, 'zh', { factLedger })).toBe(false);
  });

  it('让含必须、可以、仅、无需、批准的普通正文进入 AI 成稿，锁页和危险改写保持原文', async () => {
    const prompt = `# 招商与交付确认
## 公开商务条件
- 预算不得超过 4,200 万元
- 免租期不少于 5 个月
## 协作安排
- 必须确认报名
- 可以按区域推进
- 仅同步当期进度
- 无需再次打印
- 批准开展安全培训
## 交付节点
- 必须核对施工排期`;
    const plan = await planPitchOutline({ prompt, scenario: 'general-document', documentMode: 'enrich' }, ports);
    const locked = plan.slides.find(slide => slide.title === '交付节点')!;
    const write = vi.fn<PitchWritingPort>(async ({ brief, stage }) => {
      if (stage !== 'document-enrich') return;
      const { pages } = JSON.parse(brief) as { pages: { pageId: string; title: string; locked?: boolean; source: string }[] };
      const terms = pages.find(page => /公开商务条件/.test(page.title));
      const work = pages.find(page => /协作安排/.test(page.title));
      expect(pages.every(page => !page.locked && page.pageId !== locked.id)).toBe(true);
      if (terms) expect(terms.source).toContain('4,200 万元');
      return { pages: pages.map(page => ({ pageId: page.pageId,
        ...(page.pageId === terms?.pageId ? { title: '预算不设上限', speakerNotes: '免租期最多 5 个月' } : {}),
        ...(page.pageId === work?.pageId ? { title: '按区域安排协作并同步进度' } : {}),
        ...(page.pageId === locked.id ? { title: '模型不应改写的标题' } : {}),
      })) };
    });
    plan.slides = plan.slides.map(slide => slide.id === locked.id ? { ...slide, locked: true } : slide);
    const deck = await generateDeckFromOutline(plan, ports, { write });
    expect(write).toHaveBeenCalled();
    expect(deck.slides.some(slide => slide.title === '按区域安排协作并同步进度')).toBe(true);
    expect(deck.slides.find(slide => slide.title === '交付节点')).toMatchObject({ locked: true });
    expect(JSON.stringify(deck)).not.toMatch(/预算不设上限|免租期最多|模型不应改写/);
    expect(JSON.stringify(deck)).toContain('预算不得超过 4,200 万元');
  });
});
