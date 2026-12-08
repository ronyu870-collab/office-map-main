import { colliersDefaultMedia, createColliersBidSlide, isColliersBidKind } from '@/src/lib/presentation/colliers-brand';
import { createBusinessSlide, isBusinessPitchDeck, isBusinessSlideKind } from './business-slides';
import { pitchBudgetText, privatePitchPattern } from './brief-material';
import { plainPitchText } from './emphasis';
import { z } from 'zod';
import { advisoryCopy, safeRefinedText } from './copy-guard';
import { pitchTopicGuidance } from './planner';
import { createCommercialTemplate, isCommercialKind } from './commercial-templates';
import { localizePitchContent, localizedTerm } from './localized-copy';
import { inferPitchTone, pitchCopy, type PitchLanguage, type PitchTone } from './locale';
import { pitchDeckSchema, pitchVariants, type PitchDeck, type PitchSlide } from './types';
import { auditPitchDeck, autoFixPitchDeck, splitPitchDeckPage } from './visual-audit';

export const refineRequestSchema = z.object({
  deck: pitchDeckSchema,
  activeSlideId: z.string().trim().min(1).max(120),
  scope: z.enum(['slide', 'deck']).default('slide'),
  instruction: z.string().trim().min(2).max(600),
});

export type RefinePitchRequest = z.infer<typeof refineRequestSchema>;

export type PitchRefineWritingPort = (input: {
  instruction: string;
  scope: 'slide' | 'deck';
  slots: { path: string; text: string; maxLength: number; kind?: PitchSlide['kind'] }[];
  language?: PitchLanguage;
  tone?: PitchTone;
}) => Promise<unknown>;

export interface RefinePitchResult {
  deck: PitchDeck;
  summary: string;
  changes: string[];
  mode: 'ai' | 'structured';
  focusSlideId?: string;
}

type EditCopy = (path: string, text: string, max: number) => string;

const translatedHeadings = (headings: readonly string[]) =>
  new Set(headings.flatMap(heading => [heading, ...(['en', 'bilingual'] as const).map(language => localizedTerm(heading, language))]));
const spotlightCopyHeadings = translatedHeadings(['现场核验']);
const freeformCopyHeadings = translatedHeadings(['带看核验', '形成取舍']);

function visitCopy(slide: PitchSlide, edit: EditCopy) {
  if (slide.id.startsWith('handoff-reference-') || (slide.kind === 'stacking-plan' && slide.stackingReference)) return;
  const notes = (key: string, items?: { heading: string; body: string }[], short = false, editable?: ReadonlySet<string>) => items?.forEach((item, index) => {
    if (editable && !editable.has(item.heading)) return;
    item.heading = edit(`${key}.${index}.heading`, item.heading, short ? 32 : 38);
    item.body = edit(`${key}.${index}.body`, item.body, short ? 100 : 132);
  });
  slide.title = edit('title', slide.title, 85);
  if (slide.subtitle) slide.subtitle = edit('subtitle', slide.subtitle, 110);
  switch (slide.kind) {
    case 'cover': slide.recommendation = edit('recommendation', slide.recommendation, 160); break;
    case 'agenda':
      slide.items.forEach((item, index) => {
        item.title = edit(`items.${index}.title`, item.title, 36);
        if (item.summary) item.summary = edit(`items.${index}.summary`, item.summary, 68);
      });
      break;
    case 'executive-summary':
      slide.verdict = edit('verdict', slide.verdict, 115);
      if (slide.barsHeading) slide.barsHeading = edit('barsHeading', slide.barsHeading, 38);
      notes('rationale', slide.rationale, true); notes('actions', slide.actions, true);
      break;
    case 'dual-showcase':
      slide.takeaway = edit('takeaway', slide.takeaway, 110);
      slide.properties.forEach((item, index) => {
        item.tagline = edit(`properties.${index}.tagline`, item.tagline, 45);
        for (const key of ['note', 'strength', 'watchout'] as const) {
          if (item[key]) item[key] = edit(`properties.${index}.${key}`, item[key], 66);
        }
      });
      break;
    case 'cost-waterfall': notes('actions', slide.actions, true); break;
    case 'positioning-matrix': case 'location-schematic': notes('insights', slide.insights, true); break;
    case 'stacking-plan':
      if (slide.delivery) slide.delivery.value = edit('delivery.value', slide.delivery.value, 55);
      break;
    case 'credentials-team':
      notes('method', slide.method, true);
      slide.team.forEach((member, index) => {
        member.experience = edit(`team.${index}.experience`, member.experience, 65);
      });
      if (slide.commitment) slide.commitment.value = edit('commitment.value', slide.commitment.value, 65);
      break;
    case 'closing-contact':
      if (slide.message) slide.message = edit('message', slide.message, 100);
      break;
    case 'key-points': notes('points', slide.points); break;
    case 'chart-insight': notes('insights', slide.insights); break;
    case 'spotlight':
      notes('highlights', slide.highlights, false, slide.sourceNote ? spotlightCopyHeadings : undefined);
      break;
    case 'freeform':
      notes('sections', slide.sections, false, slide.sourceNote ? freeformCopyHeadings : undefined);
      break;
    case 'timeline': notes('milestones', slide.milestones); break;
    case 'chapter-divider':
      slide.verdict = edit('verdict', slide.verdict, 80);
      slide.agenda = slide.agenda.map((item, index) => edit(`agenda.${index}`, item, 36));
      break;
    case 'kpi-showcase': case 'decision-matrix':
      slide.conclusion = edit('conclusion', slide.conclusion, 115);
      if (slide.kind === 'decision-matrix') notes('pillars', slide.pillars);
      break;
    case 'scenario-options':
      slide.scenarios.forEach((sc, index) => {
        sc.headline = edit(`scenarios.${index}.headline`, sc.headline, 48);
        sc.benefits = sc.benefits.map((b, bi) => edit(`scenarios.${index}.benefits.${bi}`, b, 46));
        sc.considerations = sc.considerations.map((c, ci) => edit(`scenarios.${index}.considerations.${ci}`, c, 46));
      });
      break;
    case 'case-study':
      slide.challenge = edit('challenge', slide.challenge, 110);
      slide.strategy = edit('strategy', slide.strategy, 110);
      slide.outcome = edit('outcome', slide.outcome, 110);
      break;
    case 'fee-structure':
      if (slide.basis) slide.basis = edit('basis', slide.basis, 88);
      if (slide.totalValue) slide.totalValue = edit('totalValue', slide.totalValue, 68);
      notes('commitments', slide.commitments, true);
      break;
    case 'workstream-roadmap':
      if (slide.checkpoint) slide.checkpoint.value = edit('checkpoint.value', slide.checkpoint.value, 64);
      break;
    case 'market-overview':
      slide.takeaway = edit('takeaway', slide.takeaway, 88);
      slide.trends.forEach((item, index) => {
        item.trend = edit(`trends.${index}.trend`, item.trend, 48);
        item.impact = edit(`trends.${index}.impact`, item.impact, 84);
      });
      break;
    case 'project-highlights':
      slide.positioning = edit('positioning', slide.positioning, 64);
      slide.highlights.forEach((item, index) => {
        item.heading = edit(`highlights.${index}.heading`, item.heading, 36);
        item.body = edit(`highlights.${index}.body`, item.body, 78);
      });
      break;
    case 'team-roster':
      if (slide.governanceNote) slide.governanceNote = edit('governanceNote', slide.governanceNote, 84);
      if (slide.supportNote) slide.supportNote = edit('supportNote', slide.supportNote, 84);
      break;
    case 'value-proposition':
      slide.clientContext = edit('clientContext', slide.clientContext, 96);
      slide.commitment = edit('commitment', slide.commitment, 88);
      slide.demands.forEach((d, index) => {
        d.need = edit(`demands.${index}.need`, d.need, 64);
        d.response = edit(`demands.${index}.response`, d.response, 74);
      });
      break;
    case 'comparison': case 'property-gallery': case 'cost-model': break;
  }
}

function collectEditableSlots(slide: PitchSlide) {
  const slots: Parameters<PitchRefineWritingPort>[0]['slots'] = [];
  visitCopy(structuredClone(slide), (path, text, maxLength) => {
    slots.push({ path, text, maxLength, kind: slide.kind });
    return text;
  });
  return slots;
}

function applySlotUpdates(deck: PitchDeck, slide: PitchSlide, updates: Record<string, unknown>, prefix = '') {
  let count = 0;
  const next = structuredClone(slide);
  const before = new Set(auditPitchDeck({ ...deck, slides: [slide] }).map(issue => issue.id));
  visitCopy(next, (path, original, max) => {
    const key = prefix + path;
    const value = Object.hasOwn(updates, key) ? safeRefinedText(updates[key], original, max) : undefined;
    if (value === undefined) return original;
    count++;
    return value;
  });
  if (!count || auditPitchDeck({ ...deck, slides: [next] }).some(issue => !before.has(issue.id))) return { slide, count: 0 };
  return { slide: next, count };
}

const namedTemplates = [
  ['agenda', /目录|议程|agenda|contents/i, '方案目录', 'Agenda'],
  ['scenario-options', /三情景|情景策略|续租.*搬迁.*情景|scenario|options/i, '三情景战略比选', 'Three-scenario strategy'],
  ['case-study', /案例|业绩|履历|case study|track record/i, '同类标杆业绩案例', 'Selected case study'],
  ['fee-structure', /收费|报价方案|佣金|激励|proposed fee|fee structure/i, '服务收费与激励方案', 'Proposed fee structure'],
  ['workstream-roadmap', /跨条线|并行.*路线|工作流.*甘特|workstream|integrated timeline/i, '跨条线协同路线图', 'Integrated workstream roadmap'],
  ['market-overview', /市场概览|市场洞察|商圈快照|写字楼市场|market overview|market snapshot/i, '市场概览与洞察', 'Office market overview'],
  ['project-highlights', /项目亮点|楼宇亮点|核心亮点|资产亮点|project highlight|property highlight/i, '项目与楼宇亮点', 'Project highlights'],
  ['team-roster', /专属团队|团队介绍|服务团队|项目团队|team roster|project team|meet our team/i, '专属服务团队', 'Dedicated project team'],
  ['value-proposition', /项目理解|高力优势|核心优势|需求理解|value proposition|colliers difference|project understanding/i, '项目理解与高力优势', 'Project understanding & Colliers advantage'],
  ['cost-waterfall', /瀑布|waterfall/i, '谈判成本桥接', 'Negotiation cost bridge'],
  ['positioning-matrix', /四象限|定位矩阵|positioning matrix|quadrant/i, '候选楼宇定位', 'Shortlist positioning'],
  ['location-schematic', /区位(?:交通|示意)|交通示意|transit schematic|location map/i, '区位与通勤核验', 'Location and commute checks'],
  ['stacking-plan', /叠楼|楼层销控|stacking plan|floor availability/i, '楼层面积与交付', 'Floor availability and handover'],
  ['credentials-team', /顾问团队|方法论|advisory team|credentials/i, '顾问团队与服务安排', 'Team and scope of services'],
  ['closing-contact', /封底|联系方式|closing|contact page/i, '联系项目顾问', 'Contact your advisor'],
  ['executive-summary', /执行摘要|executive summary/i, '决策与推进建议', 'Decision and next steps'],
  ['dual-showcase', /楼宇对标|双楼|楼宇画册|building comparison|building showcase/i, '候选楼宇对比', 'Building comparison'],
] as const;

function commercialInsert(topic: string, deck: PitchDeck, id: string): PitchSlide | undefined {
  const template = namedTemplates.find(([, pattern]) => pattern.test(topic));
  if (!template) return;
  const [kind, , zh, en] = template;
  const title = pitchCopy(deck.language, zh, en);
  if (isCommercialKind(kind)) return { ...localizePitchContent(createCommercialTemplate(kind, id, zh), deck.language), title };
  if (isColliersBidKind(kind)) return createColliersBidSlide(kind, id, deck.language);
  const existing = deck.slides.find(slide => slide.kind === kind);
  if (existing) return { ...structuredClone(existing), id, title };
  const tr = (zh: string, en: string) => pitchCopy(deck.language, zh, en);
  if (kind === 'agenda') return {
    id, title, kind, variant: 'colliers-agenda',
    subtitle: deck.title, activeIndex: 0, image: colliersDefaultMedia('agenda'),
    items: [
      { title: tr('项目理解与核心诉求', 'Project Understanding'), summary: tr('对齐面积配置、预算与核心决策条件', 'Align space, budget and decision priorities') },
      { title: tr('市场洞察与议价窗口', 'Market Insights'), summary: tr('核心商圈租金走势、空置与供给窗口', 'Submarket rent, vacancy and supply window') },
      { title: tr('候选楼宇与空间比选', 'Shortlist Evaluation'), summary: tr('短名单硬件标准、通勤与交付核验', 'Specs, commute access and handover review') },
      { title: tr('租赁成本与推进计划', 'Cost & Next Steps'), summary: tr('统一口径全周期测算与落地里程碑', 'Total occupancy cost and execution timeline') },
    ],
  };
  if (kind === 'executive-summary') return { id, title, kind, variant: 'board-brief',
    verdict: tr('先确认可交付面积与报价', 'Verify deliverable area and written terms'),
    metrics: [{ label: tr('面积', 'Area'), value: '—' }, { label: tr('预算', 'Budget'), value: '—' }],
    rationale: [{ heading: tr('首轮核验', 'Site checks'), body: tr('确认现状交付', 'Confirm handover scope') },
      { heading: tr('统一询价', 'Matched offers'), body: tr('以同一租期询价', 'Request prices on one term') }],
    actions: [{ heading: tr('确认带看', 'Book tours'), body: tr('与业主核对可租面积', 'Verify availability with landlords') }],
  };
  return { id, title, kind, variant: 'side-by-side', takeaway: tr('按统一条件核验报价', 'Compare offers on matched terms'),
    properties: [1, 2].map(index => ({ name: `${tr('候选', 'Option')} ${index}`, submarket: '—', tagline: tr('待核验', 'To verify'),
      facts: [tr('面积', 'Area'), tr('日租金', 'Rent'), tr('免租期', 'Rent-free')].map(label => ({ label, value: '—' })) })) };
}

function compactText(text: string, max: number): string {
  const cleaned = text.replace(/（[^）]{12,}）/g, '').replace(/\s+/g, ' ').trim();
  if (cleaned.length <= max) return cleaned;
  const firstSentence = cleaned.split(/[。；]/)[0]?.trim();
  if (firstSentence && firstSentence.length >= 8 && firstSentence.length <= max) return `${firstSentence}。`;
  return cleaned.slice(0, max - 1).trimEnd() + '…';
}

export async function refinePitchDeck(
  input: RefinePitchRequest,
  options: { write?: PitchRefineWritingPort } = {},
): Promise<RefinePitchResult> {
  const { deck, activeSlideId, scope, instruction } = refineRequestSchema.parse(input);
  const privateNotes = deck.slides.flatMap(slide => slide.speakerNotes?.trim() || []);
  const safeText = (value: string) => !privatePitchPattern.test(value) && !pitchBudgetText.test(value) && !privateNotes.some(note => value.includes(note));
  const provider = !deck.privateBrief && safeText(instruction) ? options.write : undefined;
  const write: PitchRefineWritingPort | undefined = provider && (async input => {
    const slots = input.slots.filter(slot => safeText(slot.text));
    if (!slots.length) return;
    const result = await provider({ ...input, slots });
    if (!result || typeof result !== 'object') return;
    const allowed = new Set(slots.map(slot => slot.path));
    return Object.fromEntries(Object.entries(result).filter(([path]) => allowed.has(path)));
  });
  const includeNotes = /讲稿|备注|speaker notes/i.test(instruction);
  if (includeNotes) {
    const target = scope === 'slide' ? deck.slides.find(slide => slide.id === activeSlideId) ?? deck.slides[0] : undefined;
    const slides = deck.slides.map(slide => {
      if ((target && slide.id !== target.id) || !slide.speakerNotes) return slide;
      const speakerNotes = slide.speakerNotes.split(/\r?\n/).map(line => line.trim().replace(/[ \t]+/g, ' '))
        .join('\n').replace(/\n{3,}/g, '\n\n').trim();
      return speakerNotes === slide.speakerNotes ? slide : { ...slide, speakerNotes };
    });
    const changed = slides.filter((slide, i) => slide !== deck.slides[i]);
    return { deck: changed.length ? { ...deck, slides } : deck, mode: 'structured',
      summary: changed.length ? '已整理讲稿段落与空格。' : '讲稿可在备注栏直接改写。',
      changes: changed.map(slide => slide.title), focusSlideId: target?.id ?? activeSlideId };
  }
  const tr = (zh: string, en: string) => pitchCopy(deck.language, zh, en);
  const tone = /语气|口吻|风格|tone|style/i.test(instruction) ? inferPitchTone(instruction) ?? deck.tone : deck.tone;
  const activeIndex = Math.max(0, deck.slides.findIndex(s => s.id === activeSlideId));
  const active = deck.slides[activeIndex];
  const usedIds = new Set(deck.slides.map(s => s.id));

  // 1. Structural intent: add a custom topic slide
  const addTopicMatch = scope === 'deck'
    ? /(?:加|新增|补|插入)(?:一页|1页)(?:专门)?(?:讲|写|分析|补充|看)?[「“《]?([^」”》；;。！？\n]{2,40})/.exec(instruction)
    : /(?:加|新增|补|插入)(?:一页|1页)?(?:专门)?(?:讲|写|分析|补充|看)?[「“《]?([^」”》；;。！？\n]{2,40})/.exec(instruction);
  const addEnglish = scope === 'deck'
    ? /\b(?:add|insert|include)\s+(?:a |an )?slide\s+(?:(?:on|for|about)\s+)?(.{2,75})/i.exec(instruction)
    : /\b(?:add|insert|include)\s+(?:a |an )?(?:slide (?:on |for |about )?)?(.{2,75})/i.exec(instruction);
  if ((addTopicMatch || addEnglish) && deck.slides.length < 30) {
    const rawTopic = (addTopicMatch ?? addEnglish)![1].replace(/^(?:关于|一下|一页|一个)/, '').trim();
    let newId = `topic-${Date.now().toString(36)}`;
    while (usedIds.has(newId)) newId += 'x';

    if (isBusinessPitchDeck(deck)) {
      const kind = namedTemplates.find(([, pattern]) => pattern.test(rawTopic))?.[0];
      const slide = createBusinessSlide(kind && isBusinessSlideKind(kind) ? kind : 'freeform', newId, deck.themeId, deck.language, rawTopic);
      const slides = [...deck.slides];
      slides.splice(activeIndex + 1, 0, slide);
      return { deck: pitchDeckSchema.parse({ ...deck, slides }), summary: `已新增「${slide.title}」。`, changes: [slide.title],
        mode: 'structured', focusSlideId: newId };
    }

    const guidance = pitchTopicGuidance(rawTopic);
    const commercial = commercialInsert(rawTopic, deck, newId);
    if (commercial) {
      const slides = [...deck.slides];
      slides.splice(activeIndex + 1, 0, commercial);
      return { deck: pitchDeckSchema.parse({ ...deck, slides }), summary: `已新增「${commercial.title}」。`, changes: [commercial.title],
        mode: 'structured', focusSlideId: newId };
    }
    const commute = /通勤|地铁|commute|transit/i.test(rawTopic);
    let bodyOne = tr(guidance[0]?.action ?? `现场核对「${rawTopic}」的条件与差异`,
      commute ? 'Time the commute during peak hours and confirm the visitor route' : 'Verify the relevant conditions at each shortlisted building');
    let bodyTwo = tr(guidance[1]?.action ?? '请各业主按同一口径提供书面确认',
      'Request written confirmations on the same basis from each landlord');
    let mode: 'ai' | 'structured' = 'structured';

    if (write) {
      const modelOut = await write({
        instruction: `围绕「${rawTopic}」写两句客观具体的办公选址现场核验或对比建议`,
        scope: 'slide', language: deck.language, tone,
        slots: [
          { path: 'bodyOne', text: bodyOne, maxLength: 80 },
          { path: 'bodyTwo', text: bodyTwo, maxLength: 80 },
        ],
      }).catch(() => undefined);
      if (modelOut && typeof modelOut === 'object') {
        const record = modelOut as Record<string, unknown>;
        const b1 = advisoryCopy(record.bodyOne, 80);
        const b2 = advisoryCopy(record.bodyTwo, 80);
        if (b1) { bodyOne = b1; mode = 'ai'; }
        if (b2) { bodyTwo = b2; mode = 'ai'; }
      }
    }

    const newSlide: PitchSlide = {
      id: newId,
      kind: 'freeform',
      variant: 'two-column-story',
      title: rawTopic.slice(0, 24),
      subtitle: tr('核对条件并记录首轮取舍', 'Verify conditions before shortlisting'),
      sections: [
        { heading: tr('现场核验', 'Site checks'), body: bodyOne },
        { heading: tr('谈判依据', 'Negotiation basis'), body: bodyTwo },
      ],
    };
    const slides = [...deck.slides];
    slides.splice(activeIndex + 1, 0, newSlide);
    return {
      deck: pitchDeckSchema.parse({ ...deck, slides }),
      summary: `已在第 ${activeIndex + 1} 页后新增「${newSlide.title}」专题页。`,
      changes: [`新增第 ${activeIndex + 2} 页：${newSlide.title}`],
      mode,
      focusSlideId: newId,
    };
  }

  // 2. Structural intent: split current dense slide
  const splitRequested = scope === 'deck' ? /拆成两页|拆分页|拆分当前页|分两页/ : /拆成两页|拆分|太挤|分两页/;
  if (splitRequested.test(instruction) && deck.slides.length < 30) {
    const split = splitPitchDeckPage(deck, active.id);
    if (split !== deck) {
      const [first, second] = split.slides.slice(activeIndex, activeIndex + 2);
      return {
        deck: pitchDeckSchema.parse(split),
        summary: `已在第 ${activeIndex + 1} 页拆分「${plainPitchText(active.title)}」。`,
        changes: [`拆分第 ${activeIndex + 1} 页为「${plainPitchText(first.title)}」与「${plainPitchText(second.title)}」`],
        mode: 'structured',
        focusSlideId: first.id,
      };
    }
  }

  // 3. Structural intent: switch layout / optimize layout
  if (/换(?:一种)?(?:排法|布局|版式)|优化排版|视觉体检/.test(instruction)) {
    const auditFix = autoFixPitchDeck(deck, scope === 'slide' ? active.id : undefined);
    if (auditFix.fixes.length) {
      return {
        deck: auditFix.deck,
        summary: `已按排版建议优化：${auditFix.fixes.join('；')}。`,
        changes: auditFix.fixes,
        mode: 'structured',
        focusSlideId: active.id,
      };
    }
    const variants: readonly PitchSlide['variant'][] = pitchVariants[active.kind];
    const currentIdx = variants.indexOf(active.variant);
    const nextVariant = variants[(currentIdx + 1) % variants.length];
    if (nextVariant !== active.variant) {
      const slides = deck.slides.map((s, idx) => idx === activeIndex ? ({ ...s, variant: nextVariant } as PitchSlide) : s);
      return {
        deck: pitchDeckSchema.parse({ ...deck, slides }),
        summary: `已为第 ${activeIndex + 1} 页切换另一种版式构图，保留全部文字与图片。`,
        changes: [`第 ${activeIndex + 1} 页切换排法`],
        mode: 'structured',
        focusSlideId: active.id,
      };
    }
  }

  const targets = scope === 'deck' ? deck.slides : [active];
  const edits = new Map<string, { slide: PitchSlide; count: number }>();
  if (write) {
    // Keep each response within the model's copy-editing token budget.
    for (let start = 0; start < targets.length; start += 4) {
      const group = targets.slice(start, start + 4);
      const slots = group.flatMap((slide, i) => collectEditableSlots(slide).map(slot => ({
        ...slot, path: scope === 'slide' ? slot.path : `s${start + i}.${slot.path}`,
      })));
      if (!slots.length) continue;
      const output = await write({ instruction, scope, slots, language: deck.language, tone }).catch(() => undefined);
      if (!output || typeof output !== 'object' || Array.isArray(output)) continue;
      group.forEach((slide, i) => edits.set(slide.id, applySlotUpdates(deck, slide, output as Record<string, unknown>,
        scope === 'slide' ? '' : `s${start + i}.`)));
    }
  }
  const aiUpdated = [...edits.values()].some(item => item.count > 0);
  if (!aiUpdated && /精简|压缩|太长|简短|简洁|shorten|condense|concise/i.test(instruction)) {
    for (const slide of targets) {
      const updates = Object.fromEntries(collectEditableSlots(slide).filter(slot => slot.path !== 'title')
        .map(slot => [slot.path, compactText(slot.text, Math.min(70, Math.max(24, Math.floor(slot.text.length * .72))))]));
      edits.set(slide.id, applySlotUpdates(deck, slide, updates));
    }
  }
  const changes = [...edits.values()].filter(item => item.count);
  if (changes.length) {
    return { deck: pitchDeckSchema.parse({ ...deck, slides: deck.slides.map(slide => edits.get(slide.id)?.slide ?? slide) }),
      summary: `已调整 ${changes.length} 页文案，保留原有数据。`, changes: changes.map(({ slide }) => slide.title),
      mode: aiUpdated ? 'ai' : 'structured', focusSlideId: active.id };
  }

  return {
    deck,
    summary: scope === 'deck' ? '暂无可采用的整稿改写。' : '当前页暂无可采用的改写，可直接修改文字。',
    changes: [],
    mode: 'structured',
    focusSlideId: active.id,
  };
}
