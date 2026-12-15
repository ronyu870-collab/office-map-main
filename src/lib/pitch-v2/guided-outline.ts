import { coreScenario, type CoreScenario } from './scenarios';
import { pitchCoverStyles } from './theme-covers';
import { inferDirectorProfile } from './director-profile';
import { pitchDocumentPair } from './document-copy';
import { balancePitchRhythm, createDocumentShell } from './business-slides';
import { createDocumentPage } from './document-page';
import { documentText, markdownSource, parseMarkdownDeck, parseMarkdownDocuments } from './markdown-deck';
import { pitchCopy, type PitchLanguage } from './locale';
import { MAX_PITCH_OUTLINE_PAGES, type OutlineSlideDraft, type PitchOutlinePlan, type PitchScenario } from './outline-types';
import type { PitchSlide, PitchThemeId, SlideKind } from './types';
import { isNonOfficePitchScenario } from './scenarios';
import { officePitchContent, pitchModelInstruction } from './copy-guard';

type Role = readonly [id: string, kind: SlideKind, zh: string, en: string];
const executive = ['summary', 'executive-summary', '关键结论', 'Executive summary'] as const;
const market = ['market', 'market-overview', '市场对标与判断', 'Market benchmarks and implications'] as const;
const options = ['decisions', 'scenario-options', '备选方案与决策条件', 'Options and decision criteria'] as const;
const roadmap = ['delivery', 'workstream-roadmap', '工作安排与核验节点', 'Workstreams and checkpoints'] as const;
const team = ['team', 'team-roster', '项目分工与责任', 'Roles and responsibilities'] as const;
const fees = ['fees', 'fee-structure', '费用口径与确认事项', 'Fees and open terms'] as const;
const caseStudy = ['case', 'case-study', '项目结果与可复用经验', 'Results and lessons'] as const;
const highlight = ['highlights', 'project-highlights', '项目要点与依据', 'Project highlights and evidence'] as const;
const value = ['value', 'value-proposition', '需求与建议的对应关系', 'Priorities and recommended response'] as const;
const kpis = ['metrics', 'kpi-showcase', '关键指标与实际达成', 'Key performance metrics'] as const;
const responses = ['constraints', 'key-points', '主要卡点与应对', 'Blockers and responses'] as const;
const comparison = ['comparison', 'comparison', '候选楼宇对照', 'Shortlist comparison'] as const;
const spotlight = ['property-profile', 'spotlight', '楼宇数据与现场核验', 'Building data and site checks'] as const;
const rentTrend = ['rent-trend', 'chart-insight', '净有效租金走势', 'Net effective rent trend'] as const;
const vacancyTrend = ['vacancy-trend', 'chart-insight', '空置率走势', 'Vacancy rate trend'] as const;
const metricRoles = [
  { metric: 'rent', role: rentTrend, term: '净有效租金|租金|(?:net effective )?rent' },
  { metric: 'vacancy', role: vacancyTrend, term: '空置率?|vacancy(?: rate)?' },
] as const;

const officeDetail: readonly Role[] = [
  ['requirements', 'key-points', '需求与筛选条件', 'Requirements and screening criteria'],
  ['evidence', 'freeform', '现有依据与待核事项', 'Evidence and open items'],
  ['positioning', 'freeform', '适配条件与限制', 'Fit and constraints'],
  ['quality', 'freeform', '关键条件的核验方法', 'How to verify the key terms'],
  ['commercial', 'freeform', '商务条款与确认顺序', 'Commercial terms to confirm'],
  ['risks', 'freeform', '主要风险与应对', 'Risks and responses'],
  ['follow-up', 'freeform', '后续确认事项', 'Follow-up items'],
];
const reportDetail: readonly Role[] = [
  ['outcomes', 'key-points', '主要成果与依据', 'Outcomes and evidence'],
  ['constraints', 'freeform', '当前卡点与影响', 'Constraints and impact'],
  ['resources', 'freeform', '资源安排与依赖', 'Resources and dependencies'],
  ['metrics', 'freeform', '指标与核对口径', 'Metrics and definitions'],
  ['risks', 'freeform', '风险与处置', 'Risks and responses'],
  ['lessons', 'freeform', '经验与改进', 'Lessons and improvements'],
  ['follow-up', 'freeform', '下一步待确认事项', 'Open actions'],
  ['scope', 'freeform', '任务范围与目标', 'Scope and objectives'],
  ['dependencies', 'freeform', '跨团队协作事项', 'Cross-team dependencies'],
  ['checkpoint', 'freeform', '进展核对与复盘', 'Progress and checkpoints'],
];
const profiles: Record<CoreScenario, { title: readonly [string, string]; roles: readonly Role[] }> = {
  'site-selection': { title: ['选址与续租决策', 'Site selection and renewal'], roles: [executive, value, options, market, highlight, roadmap, fees, team, caseStudy, ...officeDetail] },
  'landlord-leasing': { title: ['招商代理提案', 'Leasing agency proposal'], roles: [executive, highlight, market, value, roadmap, team, fees, options, caseStudy, ...officeDetail] },
  'quarterly-brief': { title: ['写字楼季度市场简报', 'Quarterly office market brief'], roles: [executive, market, options, roadmap, ...officeDetail, highlight, value] },
  'general-business': { title: ['工作汇报', 'Business update'], roles: [executive,
    ['context', 'freeform', '明确目标与限制条件', 'Establish the objective and constraints'],
    ['analysis', 'key-points', '梳理关键问题与判断依据', 'Identify the issues and supporting evidence'],
    options, roadmap, team, ...reportDetail,
  ] },
};

const variants: Partial<Record<SlideKind, string>> = {
  cover: 'atelier-editorial', agenda: 'clean-index', 'chapter-divider': 'dark-split',
  'closing-contact': 'contact', 'executive-summary': 'board-brief', 'market-overview': 'pulse-submarkets',
  'project-highlights': 'hero-pillars', 'team-roster': 'advisory-grid', 'value-proposition': 'brief-alignment',
  'scenario-options': 'decision-table', 'case-study': 'editorial-case', 'fee-structure': 'milestone-fees',
  'workstream-roadmap': 'swimlane-gantt', 'key-points': 'anchor-split', 'kpi-showcase': 'hero-four-up', freeform: 'two-column-story',
  timeline: 'horizontal-milestones', 'process-flow': 'stage-sequence', comparison: 'matrix-table', spotlight: 'data-only', 'chart-insight': 'wide-chart',
};
const officialVariants: Partial<Record<SlideKind, string>> = {
  cover: 'colliers-editorial', agenda: 'colliers-agenda', 'chapter-divider': 'colliers-midnight',
  'closing-contact': 'colliers-signature',
};

function briefTitle(prompt: string, language?: PitchLanguage, explicitOnly = false) {
  if (pitchModelInstruction.test(prompt)) return;
  const explicit = /(?:^|\n)\s*(?:标题|主题|题目|title|subject)\s*[:：]\s*([^\n。！？；;]+)/i.exec(prompt)?.[1];
  if (explicitOnly && !explicit) return;
  const candidate = (explicit ?? prompt.split(/[\n。！？；;]/, 1)[0])
    .replace(/^\s*#{1,6}\s+/, '').replace(/^\s*(?:请|帮我|麻烦)\s*/, '')
    .replace(/^(?:做|写|制作|生成|准备|create|make|draft|prepare)\s*(?:一份|一个|个|a\s+|an\s+)?\s*/i, '')
    .replace(/^\d{1,2}\s*(?:页|slides?\b|pages?\b)\s*(?:的\s*)?/i, '')
    .replace(/^(?:PPT|演示稿|presentation)\s*[:：]\s*/i, '')
    .split(/[，,](?=\s*(?:[0-9]+\s*页|给|用于|包含|重点|受众|结论|指标|结果|for\b|audience\b))/i)[0]
    .replace(/\s*[，,：:—-]?\s*(?:制作|生成|做|写)?\s*(?:一份)?(?:PPT|演示稿)\s*$/i, '')
    .trim();
  if (!explicit && /(?:国贸|CBD).{0,12}(?:候选|写字楼|选址)|租期|租金测算/i.test(candidate)) return;
  if (!candidate || candidate.length > 76 || /^(?:做|写|制作|生成)?\s*(?:PPT|演示稿|商务演示|商务汇报|季度汇报|部门月报|项目复盘|全量复盘|根据已提供资料制作演示稿|Business presentation|Business update|Project review|for the board|presentation from the supplied brief)$/i.test(candidate)) return;
  const pair = candidate.split(' / ');
  const title = pair.length === 2 ? pitchCopy(language, pair[0], pair[1]) : candidate;
  if (language !== 'en' || !/\p{Script=Han}/u.test(title)) return title;
}

export function buildGuidedOutline(scenario: PitchScenario, theme: PitchThemeId, language?: PitchLanguage, pageCount = 8,
  brief?: { prompt: string; material: string; candidateCount?: number; marketMetrics?: ('rent' | 'vacancy')[]; marketFocus?: string }) {
  const profile = profiles[coreScenario(scenario)];
  const make = ([id, kind, zh, en]: Role): OutlineSlideDraft => {
    const title = pitchCopy(language, zh, en);
    return { id, kind, title, purpose: title, variant: kind === 'cover' ? pitchCoverStyles[theme].variant : (theme === 'colliers-official' && officialVariants[kind]) || variants[kind]! };
  };
  const cover = make(['opening', 'cover', ...profile.title]);
  const internal = isNonOfficePitchScenario(scenario);
  if (brief) {
    const title = briefTitle(brief.prompt, language, !internal);
    if (title && (!internal || !officePitchContent.test(title))) cover.title = title;
  }
  const close = make(['close', 'closing-contact', '后续沟通', 'Follow-up']);
  const agenda = make(['agenda', 'agenda', '目录', 'Agenda']);
  const findings = make(['basis', 'chapter-divider', '结论与主要依据', 'Findings and evidence']);
  const long = pageCount >= 12;
  const short = pageCount <= 6;
  const useSections = long || (!short && theme === 'colliers-official');
  const marketFocus = brief?.marketFocus || brief?.prompt || '';
  const trends = scenario === 'quarterly-brief' ? metricRoles.flatMap(({ metric, role, term }) => {
    const excluded = new RegExp(`(?:不看|不展示|不含|without|exclude|omit)\\s*(?:${term})`, 'i').test(marketFocus);
    const mention = marketFocus.search(new RegExp(term, 'i'));
    return brief?.marketMetrics?.includes(metric) && !excluded ? [{ role, rank: mention < 0 ? Infinity : mention }] : [];
  }).sort((a, b) => a.rank - b.rank).map(({ role }) => role) : [];
  const officePriority = scenario === 'site-selection' && short && (brief?.candidateCount ?? 0) >= 2 ? comparison
    : scenario === 'landlord-leasing' && brief?.candidateCount === 1 ? spotlight : undefined;
  const priority = officePriority ?? (scenario === 'quarterly-brief' ? trends[0] ?? market
    : scenario === 'landlord-leasing' ? highlight : options);
  if (pageCount <= 2) return {
    title: cover.title,
    slides: pageCount === 1 ? [{ ...make(executive), title: cover.title }] : [cover, make(executive)],
  };
  if (scenario === 'general-business' && brief && inferDirectorProfile(brief.prompt, brief.material).domain === 'people-organization') {
    const roles: Role[] = [executive,
      ['hiring-goals', 'key-points', '先确认招聘目标与岗位需求', 'Confirm the hiring objectives and roles'],
      ['candidate-pool', 'freeform', '按目标人群选择校招渠道', 'Choose channels for the target applicants'],
      ['hiring-flow', 'process-flow', '串起筛选、面试与录用流程', 'Connect screening, interviews and offers'],
      ['hiring-review', 'timeline', '确定进度检查与复盘节点', 'Set the checkpoints and review cadence'],
      team,
    ];
    const body = roles.slice(0, pageCount - 2).map(make);
    if (pageCount <= 8) return { title: cover.title, slides: [cover, ...body, close] };
  }
  let roles = short && pageCount >= 4
    ? [executive, priority, ...profile.roles.filter(role => role[0] !== executive[0] && role[0] !== priority[0])]
    : [...profile.roles];
  if (scenario === 'general-business' && pageCount <= 4) roles = profile.roles.slice();
  if (!short && officePriority) roles.splice(2, 0, officePriority);
  if (trends.length) roles.splice(2, 0, ...trends.filter(role => !roles.includes(role)));
  if (internal && brief) {
    const text = [brief.prompt, brief.material].join('\n');
    const quantified = /(?:KPI|完成率|达成率|净利润|营收|预算执行率|收入|增长率|转化率|指标|续约率|revenue|margin|completion rate|conversion|metric|growth)[^\n；;。]{0,28}[:：=\t ]\s*(?:(?:CNY|USD|RMB|人民币|[¥$€])\s*)?\d|(?:完成|交付|实现|签约|节约)\s*\d[\d.]*\s*(?:项|场|笔|单|%|％|万|亿)|\b(?:completed|delivered|closed|saved)\s+\d+\b/i.test(text);
    const actionable = /卡点|阻塞|挑战|应对|改进|处置|blockers?|challenges?|mitigation|improvement/i.test(text);
    const caseEvidence = /项目挑战|客户案例|case study/i.test(text);
    const promoted: Role[] = [...(quantified ? [kpis] : []), ...(actionable ? [responses] : []), ...(caseEvidence ? [caseStudy] : [])];
    roles = [executive, ...promoted, ...roles.filter(role => role[0] !== executive[0] && !promoted.some(item => item[0] === role[0]))];
  }
  const shellPages = long ? 5 : useSections ? 4 : 2;
  const body = Array.from({ length: Math.max(0, pageCount - shellPages) }, (_, index) => {
    const role = roles[index];
    return make(role ?? [`appendix-${index - roles.length + 1}`, 'freeform',
      `补充材料 ${index - roles.length + 1}`, `Supporting evidence ${index - roles.length + 1}`]);
  });
  if (long) {
    const divider = Math.ceil(body.length / 2);
    return { title: cover.title, slides: balancePitchRhythm([cover, agenda, findings, ...body.slice(0, divider),
      make(['actions', 'chapter-divider', '行动与后续确认', 'Actions and follow-up']), ...body.slice(divider), close]) };
  }
  return { title: cover.title, slides: balancePitchRhythm([cover, ...(useSections ? [agenda, findings] : []), ...body, ...(pageCount > 1 ? [close] : [])]) };
}

type DocumentInput = Pick<PitchOutlinePlan, 'prompt' | 'intake' | 'language' | 'themeId' | 'pageCount' | 'documentMode'>;

export function buildDocumentPresentation(input: DocumentInput) {
  const { prompt, intake, language = 'zh', themeId, pageCount } = input;
  const markdown = markdownSource(prompt, intake?.materials);
  const title = briefTitle(prompt, language) ?? pitchCopy(language, '演示文档', 'Presentation');
  const audience = intake?.answers.find(answer => answer.id === 'general-audience')?.value;
  const suppliedContent = intake?.answers.find(answer => answer.id === 'general-content')?.value;
  const details = suppliedContent ?? intake?.answers.find(answer => answer.id === 'general-focus')?.value;
  const topics = details?.split(/\s+·\s+|[\n；;]/).flatMap(topic => {
    const detail = pitchDocumentPair.exec(topic.trim());
    return detail ? [`## ${detail[1].trim()}`, detail[3]] : suppliedContent ? [topic.trim()] : [];
  }).filter(Boolean) ?? [];
  const merged = markdown && parseMarkdownDocuments(markdown, language, pageCount, input.documentMode === 'enrich');
  const source = merged?.text ?? [
    `# ${title}`, audience && documentText(audience, language),
    ...(topics.length && !topics[0].startsWith('## ') ? [`## ${title}`] : []), ...topics,
  ].filter(Boolean).join('\n');
  const parsed = merged?.parsed ?? parseMarkdownDeck(source, language, pageCount, true, input.documentMode === 'enrich');
  if ((!markdown && !topics.length)
    || !parsed.pages.some(page => !page.divider && page.blocks.some(block => block.kind !== 'heading'))
      && !parsed.translationSources.size && !parsed.intro.some(block => block.kind !== 'heading')) {
    throw new Error('PITCH_DOCUMENT_CONTENT_REQUIRED');
  }
  const body = parsed.pages.map((page): PitchSlide => {
    const slide = createDocumentPage(page, language);
    if (slide.kind !== 'freeform' || slide.images?.length || slide.sections.length !== 2
      || slide.sections.some(section => section.heading !== '—')) return slide;
    const [facts, conclusion] = slide.sections;
    const parts = facts.body.split(/[，。；]/u).map(text => text.trim()).filter(Boolean);
    const measures = parts.map(part => /^([^\d]{2,16}?)\s*(\d+(?:\.\d+)?\s*(?:%|人|名|份|所|次|家|项|天|万元|元))$/u.exec(part));
    if (parts.length < 3 || parts.length > 4 || !measures.every(match => match !== null) || conclusion.body.length > 85) return slide;
    const sentences = conclusion.body.split(/(?<=[。！？])(?=.)/u);
    const summary = sentences.shift()!;
    return { id: slide.id, title: slide.title, speakerNotes: slide.speakerNotes, kind: 'executive-summary',
      variant: 'decision-split', partialEvidence: true, verdict: summary, actions: [],
      metrics: measures.map(match => ({ label: match![1].trim(), value: match![2] })),
      rationale: [{ heading: '—', body: sentences.join('') || summary }] };
  });
  const slides: PitchSlide[] = balancePitchRhythm(createDocumentShell(parsed, body, themeId, language));
  if (slides.length > MAX_PITCH_OUTLINE_PAGES) throw new Error('PITCH_DOCUMENT_TOO_MANY_PAGES');
  const sectionTitles = new Map(parsed.pages.map(page => [page.id, page.sectionTitle ?? page.title]));
  return { slides, sectionTitles, source, translationSources: parsed.translationSources };
}

export function buildDocumentOutline(input: DocumentInput) {
  const { slides, translationSources } = buildDocumentPresentation(input);
  return {
    needsTranslation: translationSources.size > 0,
    outline: { title: slides[0].title, slides: slides.map(({ id, kind, variant, title, subtitle, speakerNotes }): OutlineSlideDraft => ({
      id, kind, variant, title, purpose: (subtitle || speakerNotes || title).slice(0, 300).trimEnd(),
    })) },
  };
}
