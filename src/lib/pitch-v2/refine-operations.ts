import { cleanPitchText } from './intake';
import { pitchTeamLeadRole } from './business-slides';
import { pitchCopy } from './locale';
import { englishPitchCopy } from './localized-copy';
import { collectPitchGaps, isPitchGapMarker, isRefineSourcePage, type PitchGap } from './refine-gaps';
import { pitchSlideSchema, pitchVariants, type PitchDeck, type PitchSlide } from './types';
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
    if (!checked.success) return selected;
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
  return next;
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
