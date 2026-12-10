import { cleanPitchText } from './intake';
import { pitchTeamLeadRole } from './business-slides';
import { pitchCopy } from './locale';
import { englishPitchCopy } from './localized-copy';
import { collectPitchGaps, isPitchGapMarker, isRefineSourcePage, type PitchGap } from './refine-gaps';
import { pitchDisplayedEvidenceTopics } from './source-replay';
import { pitchSlideSchema, pitchVariants, type PitchDeck, type PitchSlide } from './types';
import type { DeckPatch } from './refine-patches';
import { preservesRefineData } from './refine-data';
import { hasPitchVisualRegression, splitPitchDeckPage } from './visual-audit';

const pageCountIntent = /(?:压(?:缩)?[至到为]?|控(?:制)?[制]?[至为到在]?|调整[至到为]|精简[至到为]|缩[至到为]|减[至到为]|改[为成到]|扩(?:充|展)?[至到为]|增[至到为]|做成|保持|保留|页数[至到为：:=]?)[ ]*([0-9]{1,4}|[零〇一二两三四五六七八九十百]+)\s*页/;
const englishPageCount = /\b(?:cut|condense|shorten|reduce|compress|trim|limit|resize|expand|extend|set|keep)(?:\s+\w+){0,5}\s+(?:(?:to|at)\s+)?([0-9]{1,4})\s+(?:pages?|slides?)\b/i;

export function readRefinePageCount(instruction: string) {
  const count = pageCountIntent.exec(instruction)?.[1] ?? englishPageCount.exec(instruction)?.[1];
  if (!count) return;
  if (/^\d+$/.test(count)) return Number(count);
  const digits = '零一二三四五六七八九';
  const digit = (text: string) => digits.indexOf(text === '两' ? '二' : text === '〇' ? '零' : text);
  const [tens, ones] = count.split('十');
  if (ones !== undefined) return (tens ? digit(tens) : 1) * 10 + (ones ? digit(ones) : 0);
  return digit(count);
}

function isEssentialPage(slide: PitchSlide) {
  if (isRefineSourcePage(slide)) return true;
  if (slide.kind === 'agenda' || slide.kind === 'chapter-divider') return false;
  return ['cover', 'closing-contact', 'executive-summary', 'decision-matrix'].includes(slide.kind)
    || /^(?:summary|decision|recommendation|conclusion)(?:-|$)/.test(slide.id)
    || /^(?:结论与|执行摘要|核心结论|关键结论|需拍板事项|决策建议|executive summary\b|key conclusions?\b|decision required\b)/i.test(slide.title);
}

const publishedMarketEvidence = /高力(?:国际)?[^。\n]{0,24}(?:季报|季度(?:数据|统计|报告|行情))|\bColliers (?:Beijing office data|(?:Beijing )?(?:office )?(?:quarterly (?:data|report)|market (?:statistics|report)))\b/i;
export function preservesRefineFunnel(before: PitchSlide, after: PitchSlide) {
  if (before.kind !== 'funnel-stages' || !before.diagram.measure) return true;
  return after.kind === 'funnel-stages' && JSON.stringify(after.diagram.measure) === JSON.stringify(before.diagram.measure)
    && after.diagram.nodes.length === before.diagram.nodes.length
    && after.diagram.nodes.every((node, index) => node.heading === before.diagram.nodes[index].heading);
}

export function canRestructureRefineSlide(slide: PitchSlide, deck: PitchDeck, variantOnly = false) {
  return !isRefineSourcePage(slide) && (variantOnly || !['cover', 'closing-contact'].includes(slide.kind)
    && !publishedMarketEvidence.test(slide.sourceNote ?? '')
    && !pitchDisplayedEvidenceTopics({ ...deck, slides: [slide] }).length);
}

export function mergeRefineSlides(deck: PitchDeck, firstIndex: number, secondIndex: number): PitchSlide | undefined {
  const first = deck.slides[firstIndex], second = deck.slides[secondIndex];
  const body = (slide?: PitchSlide) => slide?.kind === 'freeform' ? slide.sections : slide?.kind === 'key-points' ? slide.points : undefined;
  const a = body(first), b = body(second);
  if (secondIndex !== firstIndex + 1 || !a || !b || a.length + b.length > 4
    || !canRestructureRefineSlide(first, deck) || !canRestructureRefineSlide(second, deck)) return;
  return { id: first.id, title: first.title, subtitle: first.subtitle, kind: 'key-points', variant: 'anchor-split', points: [...a, ...b],
    sourceRecordId: first.sourceRecordId, sourceNote: [...new Set([first.sourceNote, second.sourceNote].filter(Boolean))].join(' · ') || undefined,
    sourcePageIds: first.sourcePageIds || second.sourcePageIds ? [...new Set([...first.sourcePageIds ?? [], ...second.sourcePageIds ?? []])] : undefined,
    speakerNotes: [first.speakerNotes, second.title, second.speakerNotes].filter(Boolean).join('\n\n') };
}

const firstRecommendation = /^(?:首选(?:推荐|方案|楼宇)|优先推荐|推荐首选|first choice\b|preferred (?:option|building)\b|primary recommendation\b)/i;

function pagePriority(slide: PitchSlide) {
  if (isEssentialPage(slide)) return 6;
  if (slide.kind === 'agenda' || slide.kind === 'chapter-divider') return 0;
  if (publishedMarketEvidence.test(slide.sourceNote ?? '') || /^(?:first-choice|primary-recommendation)(?:-|$)/.test(slide.id)
    || firstRecommendation.test(slide.title)) return 5;
  if (slide.kind === 'freeform' || slide.kind === 'key-points') return slide.sourceNote ? 3 : 1;
  if (slide.kind === 'timeline' || slide.kind === 'kpi-showcase' || slide.kind === 'cost-model') return 4;
  return 2;
}

export function resizeRefinePages(deck: PitchDeck, count: number, activeSlideId: string) {
  const tr = (zh: string, en: string) => pitchCopy(deck.language, zh, en);
  const previousIndex = deck.slides.findIndex(slide => slide.id === activeSlideId);
  if (previousIndex < 0) return { error: tr('指定页面不存在。', 'The specified slide does not exist.') };
  const current = deck.slides.length;
  const upper = Math.max(30, current);
  if (count < 1 || count > upper || !Number.isInteger(count)) {
    return { error: tr(`请输入 1–${upper} 页之间的目标页数。`, `Enter a page count between 1 and ${upper}.`) };
  }
  if (count === current) return { deck, focusSlideId: activeSlideId };
  if (count > current) {
    let expanded = deck;
    while (expanded.slides.length < count) {
      const candidates = expanded.slides.filter(slide => !isEssentialPage(slide)
        && (slide.kind === 'key-points' ? slide.points.length >= 2
          : slide.kind === 'freeform' ? slide.sections.length >= 2 : slide.kind === 'timeline' && slide.milestones.length >= 2));
      const next = candidates.map(page => splitPitchDeckPage(expanded, page.id, true))
        .find(proposed => proposed !== expanded && !hasPitchVisualRegression(expanded, proposed));
      if (!next) return { error: tr('现有内容不足以安全拆到目标页数，请先补充材料。', 'Add material before splitting to that page count.') };
      expanded = next;
    }
    return { deck: expanded, focusSlideId: activeSlideId };
  }
  const essentialCount = deck.slides.filter(isEssentialPage).length;
  if (essentialCount > count) return {
    error: tr(`保留封面、封底、关键结论与引用原件至少需要 ${essentialCount} 页。`,
      `At least ${essentialCount} slides are needed to retain the cover, closing, key conclusions and source pages.`),
  };
  const keep = new Set([...deck.slides].sort((a, b) => pagePriority(b) - pagePriority(a)
    || Number(b.id === activeSlideId) - Number(a.id === activeSlideId)).slice(0, count).map(slide => slide.id));
  const slides = deck.slides.filter(slide => keep.has(slide.id));
  const activeOrNeighbor = deck.slides.slice(previousIndex).find(slide => keep.has(slide.id)) ?? slides.at(-1);
  return { deck: { ...deck, slides }, focusSlideId: activeOrNeighbor?.id };
}

const layoutNames: Readonly<Record<string, RegExp>> = {
  'two-column-story': /双栏|两栏|two.columns?/i,
  'wide-chart': /通栏图表|宽图表|wide.chart/i,
  'matrix-table': /对照表|对比表格|comparison.table/i,
  'data-only': /纯参数|纯数据|data.only/i,
  'milestone-track': /里程碑|milestone/i,
  'decision-split': /左右决策|双栏决策|decision.split/i,
  'three-columns': /三栏|three.columns?/i,
  'decision-table': /决策表|方案表格|decision.table/i,
  'photo-top': /上图下文|图片置顶|photo.top/i,
  'photo-left': /左图右文|左图|photo.left/i,
  'numbered-brief': /编号列表|编号简报|numbered.brief/i,
};
export const refineLayoutIntent = /(?:换|改|切换|调整|优化)(?:.{0,8})?(?:排法|布局|版式|排版)|视觉体检|(?:change|switch|optimi[sz]e).{0,20}layout/i;

export function switchRefineLayout(deck: PitchDeck, slide: PitchSlide, instruction: string) {
  if (isRefineSourcePage(slide)) return slide;
  const variants: readonly PitchSlide['variant'][] = pitchVariants[slide.kind];
  const specified = variants.filter(variant => instruction.includes(variant) || layoutNames[variant]?.test(instruction));
  if (specified.length > 1) return slide;
  const [named] = specified;
  if (!named && Object.values(layoutNames).some(pattern => pattern.test(instruction))) return slide;
  const index = variants.indexOf(slide.variant);
  const candidates = named ? [named] : [...variants.slice(index + 1), ...variants.slice(0, index)];
  return candidates.reduce((selected, variant) => {
    if (selected !== slide || variant === slide.variant) return selected;
    const checked = pitchSlideSchema.safeParse({ ...slide, variant });
    if (!checked.success || !preservesRefineData(slide, checked.data)) return selected;
    const slides = deck.slides.map(page => page.id === slide.id ? checked.data : page);
    return hasPitchVisualRegression(deck, { ...deck, slides }) ? selected : checked.data;
  }, slide);
}

const leadInstruction = /^(?:请\s*)?(?:把|将)?\s*(?:团队负责人|项目负责人|团队主管|项目主管)\s*(?:改为|改成|更新为|换成|填写为|填成|是|为|:)?\s*(.+)$/i;
const englishLeadInstruction = /^(?:please )?(?:set|update|replace|change|fill in) (?:the )?(?:team|project) lead(?: (?:to|with|as)|:)?\s+(.+)$/i;

function updateLead(slide: PitchSlide, instruction: string, deck: PitchDeck): PitchSlide | undefined {
  const raw = (leadInstruction.exec(instruction) ?? englishLeadInstruction.exec(instruction))?.[1];
  if (!raw || (slide.kind !== 'team-roster' && slide.kind !== 'credentials-team')) return;
  const [name, title, experience] = raw.split(/[,、;\n]/).map(value => value.trim().replace(/[。.!?]+$/, ''));
  if (!name || name.length > 42 || (title && title.length > 52) || (experience && (experience.length > 65
    || !/(?:[0-9一二两三四五六七八九十]+\s*(?:年|years?\b)|经验|experience)/i.test(experience)))) return;
  const team = slide.kind === 'team-roster' ? slide.members : slide.team;
  const explicit = team.flatMap((person, index) => 'lead' in person && person.lead ? [index] : []);
  const marked = explicit.length ? explicit : team.flatMap((person, index) =>
    pitchTeamLeadRole.test('roleTag' in person ? person.roleTag : person.role) ? [index] : []);
  if (marked.length > 1) return;
  const position = marked[0] ?? team.findIndex(person => isPitchGapMarker(person.name));
  if (position < 0) return;
  if (slide.kind === 'team-roster') {
    return { ...slide, members: slide.members.map((person, index) => index === position
      ? { ...person, name, ...(title && { title }), ...(experience && { experience }), lead: true,
        roleTag: isPitchGapMarker(person.roleTag) ? pitchCopy(deck.language, '团队负责人', 'Team lead') : person.roleTag } : person) };
  }
  return { ...slide, team: slide.team.map((person, index) => index === position
    ? { ...person, name, ...(title && { role: title }), ...(experience && { experience }) } : person) };
}

const gapAction = /^(?:(?:请\s*)?(?:把|将)?\s*(?:补充|补全|回填|填写|核实|更新|设置|修正)|(?:please )?(?:fill|add|complete|confirm|provide|set|update)\b)\s*/i;
const gapDelimiter = /\s*(?:改为|改成|更新为|补充为|补为|填为|填写为|填写成|填成|设置为|确定为|实际为|为|是|[:：=＝]|\b(?:is|to)\b)\s*/i;
const placeholderInCopy = /\s*[「“【(（\[]?(?:待补充|待核实|待核对|待验证|\b(?:TBD|TBC|To add|To confirm|To verify|Verify fee|Pending confirmation|Market data pending|Shortlist pending)\b)[」”】)）\]]?/i;

function gapLabelVariants(label: string) {
  return [...new Set([label, ...label.split(' / ')].map(value => value.trim().toLowerCase()).filter(Boolean))];
}

function labeledGapValue(instruction: string, gap: PitchGap) {
  const clean = instruction.replace(gapAction, '').replace(/^(?:把|将)\s*/, '').replace(/^[「“"【]/, '');
  const label = gapLabelVariants(gap.label).sort((a, b) => b.length - a.length).find(value => clean.toLowerCase().startsWith(value));
  if (!label) return;
  const remainder = clean.slice(label.length).replace(/^[」”"】]/, '').trim();
  const delimiter = gapDelimiter.exec(remainder);
  if (delimiter?.index === 0) return remainder.slice(delimiter[0].length).trim();
}

function completeGapText(gap: PitchGap, value: string) {
  if (isPitchGapMarker(gap.value) || gap.completionHeading) return value;
  if (!placeholderInCopy.test(gap.value)) return;
  const remainder = gap.value.replace(placeholderInCopy, '').replace(/[\s:：.。]+$/, '');
  if (!remainder || gapLabelVariants(gap.label).includes(remainder.toLowerCase())
    || /^(?:主要结论|关键结论|findings?|main findings?)$/i.test(remainder)) return value;
  // Replace a stand-alone tentative figure. For a full sentence with figures,
  // only remove the marker when the user confirms that exact existing wording.
  const figure = /^[+−-]?\d[\d.,，]*(?:\s*(?:%|％|[\p{Script=Han}]{1,4}|[a-z]{1,4}|㎡))?$/iu;
  if (figure.test(remainder) && figure.test(value)) return value;
  if (remainder === value) return remainder;
  if (/\d/.test(remainder) && /\d/.test(value)) return;
  return gap.value.replace(placeholderInCopy, marker => `${marker.match(/^\s*/)?.[0] ?? ''}${value}`);
}

function setGapValue(slide: PitchSlide, gap: PitchGap, value: string, english: boolean): PitchSlide | undefined {
  if (gap.blocked || !value || value.length > 140 || /[\r\n]/.test(value)
    || isPitchGapMarker(value) || placeholderInCopy.test(value)) return;
  const next = structuredClone(slide);
  const trail = gap.path.split('.');
  const leaf = trail.pop()!;
  let parent: unknown = next;
  for (const segment of trail) {
    if (!parent || typeof parent !== 'object' || !Object.hasOwn(parent, segment)) return;
    parent = (parent as Record<string, unknown>)[segment];
  }
  if (!parent || typeof parent !== 'object' || !Object.hasOwn(parent, leaf)) return;
  const fields = parent as Record<string, unknown>;
  if (fields[leaf] !== gap.value) return;
  const completed = completeGapText(gap, value);
  const replacement = completed && (english ? englishPitchCopy(completed) : completed);
  if (!replacement) return;
  const checked = cleanPitchText(replacement);
  if (checked.privateMaterial || checked.redactedContact) return;
  fields[leaf] = replacement;
  if (gap.completionHeading && typeof fields.heading === 'string') {
    fields.heading = english ? englishPitchCopy(gap.completionHeading, 'Evidence') : gap.completionHeading;
  }
  return preservesRefineData(slide, next) && preservesRefineFunnel(slide, next) ? next : undefined;
}

export function fillRefineGap(deck: PitchDeck, active: PitchSlide, cleaned: ReturnType<typeof cleanPitchText>, scope: 'deck' | 'slide', gapPath?: string) {
  const { text: instruction, privateMaterial } = cleaned;
  const safe = !privateMaterial;
  const possibleLead = !gapPath && (leadInstruction.test(instruction) || englishLeadInstruction.test(instruction));
  if (possibleLead) {
    const canEdit = (slide: PitchSlide) => !isRefineSourcePage(slide) && (slide.kind === 'team-roster' || slide.kind === 'credentials-team');
    const teams = scope === 'deck' ? deck.slides.filter(canEdit) : [];
    const team = canEdit(active) ? active : teams.length === 1 ? teams[0] : undefined;
    if (team) return { attempted: true, slide: safe && (deck.language !== 'en' || !/\p{Script=Han}/u.test(
      (leadInstruction.exec(instruction) ?? englishLeadInstruction.exec(instruction))?.[1] ?? '',
    )) ? updateLead(team, instruction, deck) : undefined };
  }

  const gaps = collectPitchGaps(deck).filter(gap => (scope === 'deck' && !gapPath) || gap.slideId === active.id);
  const selected = gapPath ? gaps.find(gap => gap.path === gapPath) : undefined;
  if (gapPath && !selected) return { attempted: true };
  let gap: PitchGap | undefined = selected;
  let value = selected ? labeledGapValue(instruction, selected) : undefined;
  if (selected && value === undefined && !gapAction.test(instruction)) value = instruction;
  if (!selected) {
    const matching = gaps.flatMap(item => {
      const entry = labeledGapValue(instruction, item);
      return entry === undefined ? [] : [{ item, entry }];
    });
    const local = matching.filter(match => match.item.slideId === active.id);
    const matches = local.length ? local : matching;
    if (matches.length > 1) return { attempted: true };
    gap = matches[0]?.item;
    value = matches[0]?.entry;
  }
  if (!gap) return { attempted: possibleLead };
  const slide = deck.slides.find(page => page.id === gap.slideId);
  const latest = value?.replace(/[\s;；·]+$/u, '');
  if (latest && cleaned.redactedContact && gapLabelVariants(gap.label).includes(latest.toLowerCase())) return { attempted: true };
  const english = deck.language === 'en';
  const replacement = latest && (english ? englishPitchCopy(latest) : latest);
  return { attempted: true, slide: safe && slide && replacement && !isRefineSourcePage(slide)
    ? setGapValue(slide, gap, replacement, english) : undefined };
}

type PageAction =
  | { op: 'delete_slides' | 'merge_slides'; slideIds: string[] }
  | { op: 'split_slide'; slideId: string }
  | { op: 'reorder_slides'; slideId?: string; anchorSlideId?: string; position?: 'before' | 'after' }
  | { op: 'add_slide'; anchorSlideId?: string; position?: 'before' | 'after'; count: number };

const pageRef = String.raw`(?:第\s*(?:\d+|[一二两三四五六七八九十]+)\s*页|(?:最后一|末|第一|首|当前|这|本)页|(?:slides?|pages?)\s+\d+|(?:last|first|current|this)\s+(?:slide|page))`;
const pageJoin = String.raw`\s*(?:[,、]\s*(?:and\b)?|以及|和|与|及|\band\b|&)\s*`;
const pageList = String.raw`${pageRef}(?:${pageJoin}(?:${pageRef}|\d+))*`;
const pageDelete = String.raw`(?:删除|删掉|删|移除|去掉|\b(?:delete|remove|drop)\b)`;
const movePage = String.raw`(?:移到|移至|移动到|放到|放在|\b(?:move|put|place)\b)`;
const anchor = String.raw`(?:(${pageRef})\s*(之前|之后|前面|后面|前|后)|(before|after)\s+(?:the\s+)?(${pageRef})|(最前面|前面|开头|最后面|末尾|\b(?:to the )?(?:front|end)\b))`;
const deleteClause = new RegExp(String.raw`^${pageDelete}\s*(?:把|将|the\s+)?(${pageList})$|^(?:把|将)\s*(${pageList})\s*${pageDelete}$`, 'i');
const mergeClause = new RegExp(String.raw`^(?:合并|\bmerge\b)\s*(?:the\s+)?(${pageList})$|^(?:把|将)\s*(${pageList})\s*合并$`, 'i');
const splitClause = new RegExp(String.raw`^(?:拆分|拆开|\bsplit\b)\s*(?:the\s+)?(${pageRef})(?:\s*(?:拆成|分成|into)\s*(?:两页|2\s*页|two (?:pages|slides)))?$|^(?:把|将)?\s*(${pageRef})\s*(?:拆成|分成)\s*(?:两页|2\s*页)$`, 'i');
const reorderClause = new RegExp(String.raw`^(?:把|将)?\s*(${pageRef})\s*${movePage}\s*${anchor}$`, 'i');
const reorderEnglish = new RegExp(String.raw`^\b(?:move|put|place|reorder)\s+(?:the\s+)?(${pageRef})\s*${anchor}$`, 'i');
const addClause = /^(?:再)?(?:加|新增|增加|插入)\s*(一|两|[1-9]\d*)\s*页(?![码数])/i;
const anchoredInsert = new RegExp(String.raw`^在\s*(${pageRef})\s*(之前|之后|前面|后面|前|后)\s*(?=加|新增|增加|插入)`, 'i');
const insertionPlacement = new RegExp(String.raw`(?:放在|插在|放到|(?=before|after))\s*${anchor}$`, 'i');
const addEnglishClause = /^(?:add|insert)\s+(a|an|one|two|[1-9]\d*)\s+(?:new\s+)?(?:slides?|pages?)\b/i;

export function readRefinePageActions(command: string, deck: PitchDeck, activeSlideId: string): PageAction[] {
  const clauses = command.trim().replace(/[。.!?]+$/, '').split(
    /[。；;\n]|[,，](?!\s*(?:第\s*(?:\d+|[一二两三四五六七八九十]+)\s*页|(?:and\s+)?\d+\b))|(?:并且|然后|随后|同时|顺便|再(?=把|将|删|加|改|移|拆|合)|并(?=把|将|删|加|改|移|拆|合|重写))|\band\s+(?:then\s+)?(?=delete|remove|move|split|merge|add|insert|change|turn|rewrite)\b/i,
  );
  const resolve = (reference: string) => {
    if (/当前|这页|本页|current|this/i.test(reference)) return activeSlideId;
    const chinese = /^第\s*([一二两三四五六七八九十]+)\s*页$/.exec(reference);
    const number = chinese ? readRefinePageCount(`保留${chinese[1]}页`) ?? 0 : Number(reference.match(/\d+/)?.[0]);
    const index = /最后|末页|last/i.test(reference) ? deck.slides.length - 1 : /第一|首页|first/i.test(reference) ? 0 : number - 1;
    return deck.slides[index]?.id;
  };
  const selected = (list: string) => {
    const ids = list.split(new RegExp(pageJoin, 'i')).map(resolve);
    return ids.every((id): id is string => Boolean(id)) ? ids : [];
  };
  const target = ([beforePage, chinese, english, afterPage, edge]: (string | undefined)[]) => {
    const position = /前|开头|front/i.test(chinese ?? english ?? edge ?? '') || english === 'before' ? 'before' as const : 'after' as const;
    const reference = beforePage ?? afterPage;
    const anchorSlideId = reference ? resolve(reference) : (position === 'before' ? deck.slides[0] : deck.slides.at(-1))?.id;
    return anchorSlideId && { anchorSlideId, position };
  };
  const actions: PageAction[] = [];
  for (const raw of clauses) {
    const clause = raw.trim().replace(/^(?:请\s*|please\s+)/i, '').trim();
    const remove = deleteClause.exec(clause);
    const merge = mergeClause.exec(clause);
    const split = splitClause.exec(clause);
    const reorder = reorderClause.exec(clause) ?? reorderEnglish.exec(clause);
    const prefix = anchoredInsert.exec(clause);
    const insertion = prefix ? clause.slice(prefix[0].length) : clause;
    const insert = addClause.exec(insertion) ?? addEnglishClause.exec(insertion);
    if (remove) actions.push({ op: 'delete_slides', slideIds: selected(remove[1] ?? remove[2]) });
    else if (merge) actions.push({ op: 'merge_slides', slideIds: selected(merge[1] ?? merge[2]) });
    else if (split || /^(?:把这页)?(?:拆成|分成)两页$/.test(clause)) {
      const slideId = split ? resolve(split[1] ?? split[2]) : activeSlideId;
      if (slideId) actions.push({ op: 'split_slide', slideId });
    } else if (reorder) {
      const slideId = resolve(reorder[1]);
      const placement = target(reorder.slice(2));
      if (slideId && placement) actions.push({ op: 'reorder_slides', slideId, ...placement });
    } else if (/^(?:重排|调序|调整)\s*(?:整套|所有|全部)?\s*(?:页面(?:顺序)?|页序)$|^reorder\s+(?:the\s+)?(?:slides|pages)$/i.test(clause)) {
      actions.push({ op: 'reorder_slides' });
    } else if (insert) {
      const count = /^(?:两|two)$/i.test(insert[1]) ? 2 : Number(insert[1]) || 1;
      // Page numbers in the insertion topic do not authorize a move.
      const placement = insertionPlacement.exec(insertion.slice(insert[0].length).trim());
      const specified = prefix ? target(prefix.slice(1)) : placement && target(placement.slice(1));
      if ((!prefix && !placement) || specified) actions.push({ op: 'add_slide', count, ...specified });
    }
  }
  return actions;
}

export function requestedRefinePagePatches(actions: readonly PageAction[], patches: readonly DeckPatch[]) {
  if (actions.some(action => 'slideIds' in action && !action.slideIds.length)) return false;
  const deleted = new Set(actions.flatMap(action => action.op === 'delete_slides' ? action.slideIds : []));
  const additions = actions.filter(action => action.op === 'add_slide').map(action => ({ ...action }));
  const used = new Set<PageAction>();
  return patches.every(patch => {
    switch (patch.op) {
      case 'delete_slides': return patch.slideIds.every(id => deleted.delete(id));
      case 'add_slide': {
        const permitted = additions.find(action => action.count > 0 && (!action.anchorSlideId
          || action.anchorSlideId === patch.anchorSlideId && action.position === patch.position));
        if (!permitted) return false;
        permitted.count--;
        return true;
      }
      case 'reorder_slides': case 'split_slide': case 'merge_slides': {
        const permitted = actions.find(action => {
          if (action.op === 'split_slide' && patch.op === action.op) return action.slideId === patch.slideId;
          if (action.op === 'merge_slides' && patch.op === action.op) return action.slideIds.length === 2
            && action.slideIds.every(id => patch.slideIds.includes(id));
          if (action.op === 'reorder_slides' && patch.op === action.op) return !action.slideId
            || action.slideId === patch.slideId && action.anchorSlideId === patch.anchorSlideId && action.position === patch.position;
          return false;
        });
        if (!permitted || used.has(permitted) && (permitted.op !== 'reorder_slides' || permitted.slideId)) return false;
        used.add(permitted);
        return true;
      }
      default: return true;
    }
  }) && deleted.size === 0 && additions.every(action => action.count === 0)
    && actions.every(action => action.op === 'delete_slides' || action.op === 'add_slide' || used.has(action));
}
