import { z } from 'zod';
import { advisoryCopy, pitchTopicGuidance } from './planner';
import { pitchDeckSchema, pitchVariants, type PitchDeck, type PitchSlide } from './types';
import { autoFixPitchDeck, splitSlideIfDense } from './visual-audit';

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
  slots: { path: string; text: string; maxLength: number }[];
}) => Promise<unknown>;

export interface RefinePitchResult {
  deck: PitchDeck;
  summary: string;
  changes: string[];
  mode: 'ai' | 'structured';
  focusSlideId?: string;
}

const forbiddenNumericOrFact = /(?:\d|０-９|%％|https?:|(?:已经|均已|已获|已确认|已通过|保证|达到|领先|最优))/i;

function safeRefinedText(next: unknown, original: string, maxLength: number): string | undefined {
  if (typeof next !== 'string') return undefined;
  const trimmed = next.trim();
  if (!trimmed || trimmed === original.trim() || trimmed.length > maxLength || /[\r\n]/.test(trimmed)) return undefined;
  // Never allow the model to introduce new numbers or percentages that weren't in the original slot.
  const origNumbers = new Set(original.match(/\d+(?:\.\d+)?%?/g) ?? []);
  const nextNumbers = trimmed.match(/\d+(?:\.\d+)?%?/g) ?? [];
  if (nextNumbers.some(token => !origNumbers.has(token))) return undefined;
  if (!origNumbers.size && forbiddenNumericOrFact.test(trimmed)) return undefined;
  return trimmed;
}

function collectEditableSlots(slide: PitchSlide): { path: string; text: string; maxLength: number }[] {
  const slots: { path: string; text: string; maxLength: number }[] = [
    { path: 'title', text: slide.title, maxLength: 32 },
  ];
  if (slide.subtitle) slots.push({ path: 'subtitle', text: slide.subtitle, maxLength: 80 });
  switch (slide.kind) {
    case 'cover':
      slots.push({ path: 'recommendation', text: slide.recommendation, maxLength: 160 });
      break;
    case 'key-points':
      slide.points.forEach((p, i) => {
        slots.push({ path: `points.${i}.heading`, text: p.heading, maxLength: 24 });
        slots.push({ path: `points.${i}.body`, text: p.body, maxLength: 110 });
      });
      break;
    case 'chart-insight':
      slide.insights.forEach((p, i) => {
        slots.push({ path: `insights.${i}.heading`, text: p.heading, maxLength: 24 });
        slots.push({ path: `insights.${i}.body`, text: p.body, maxLength: 110 });
      });
      break;
    case 'spotlight':
      slide.highlights.forEach((p, i) => {
        slots.push({ path: `highlights.${i}.heading`, text: p.heading, maxLength: 24 });
        slots.push({ path: `highlights.${i}.body`, text: p.body, maxLength: 110 });
      });
      break;
    case 'freeform':
      slide.sections.forEach((p, i) => {
        slots.push({ path: `sections.${i}.heading`, text: p.heading, maxLength: 24 });
        slots.push({ path: `sections.${i}.body`, text: p.body, maxLength: 110 });
      });
      break;
    case 'timeline':
      slide.milestones.forEach((m, i) => {
        slots.push({ path: `milestones.${i}.heading`, text: m.heading, maxLength: 24 });
        slots.push({ path: `milestones.${i}.body`, text: m.body, maxLength: 100 });
      });
      break;
    case 'chapter-divider':
      slots.push({ path: 'verdict', text: slide.verdict, maxLength: 80 });
      slide.agenda.forEach((item, i) => slots.push({ path: `agenda.${i}`, text: item, maxLength: 36 }));
      break;
    case 'kpi-showcase':
      slots.push({ path: 'conclusion', text: slide.conclusion, maxLength: 100 });
      break;
    case 'decision-matrix':
      slots.push({ path: 'conclusion', text: slide.conclusion, maxLength: 100 });
      slide.pillars?.forEach((p, i) => {
        slots.push({ path: `pillars.${i}.heading`, text: p.heading, maxLength: 24 });
        slots.push({ path: `pillars.${i}.body`, text: p.body, maxLength: 100 });
      });
      break;
    case 'comparison':
    case 'property-gallery':
    case 'cost-model':
      break;
  }
  return slots;
}

function applySlotUpdates(slide: PitchSlide, updates: Record<string, string>): { slide: PitchSlide; count: number } {
  let count = 0;
  const next = structuredClone(slide);
  const pick = (path: string, current: string, max: number) => {
    const valid = safeRefinedText(updates[path], current, max);
    if (valid) { count++; return valid; }
    return current;
  };
  next.title = pick('title', next.title, 32);
  if (next.subtitle) next.subtitle = pick('subtitle', next.subtitle, 80);

  switch (next.kind) {
    case 'cover':
      next.recommendation = pick('recommendation', next.recommendation, 160);
      break;
    case 'key-points':
      next.points.forEach((p, i) => {
        p.heading = pick(`points.${i}.heading`, p.heading, 24);
        p.body = pick(`points.${i}.body`, p.body, 110);
      });
      break;
    case 'chart-insight':
      next.insights.forEach((p, i) => {
        p.heading = pick(`insights.${i}.heading`, p.heading, 24);
        p.body = pick(`insights.${i}.body`, p.body, 110);
      });
      break;
    case 'spotlight':
      next.highlights.forEach((p, i) => {
        p.heading = pick(`highlights.${i}.heading`, p.heading, 24);
        p.body = pick(`highlights.${i}.body`, p.body, 110);
      });
      break;
    case 'freeform':
      next.sections.forEach((p, i) => {
        p.heading = pick(`sections.${i}.heading`, p.heading, 24);
        p.body = pick(`sections.${i}.body`, p.body, 110);
      });
      break;
    case 'timeline':
      next.milestones.forEach((m, i) => {
        m.heading = pick(`milestones.${i}.heading`, m.heading, 24);
        m.body = pick(`milestones.${i}.body`, m.body, 100);
      });
      break;
    case 'chapter-divider':
      next.verdict = pick('verdict', next.verdict, 80);
      next.agenda = next.agenda.map((item, i) => pick(`agenda.${i}`, item, 36));
      break;
    case 'kpi-showcase':
      next.conclusion = pick('conclusion', next.conclusion, 100);
      break;
    case 'decision-matrix':
      next.conclusion = pick('conclusion', next.conclusion, 100);
      next.pillars?.forEach((p, i) => {
        p.heading = pick(`pillars.${i}.heading`, p.heading, 24);
        p.body = pick(`pillars.${i}.body`, p.body, 100);
      });
      break;
    case 'comparison':
    case 'property-gallery':
    case 'cost-model':
      break;
  }
  return { slide: next, count };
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
  const activeIndex = Math.max(0, deck.slides.findIndex(s => s.id === activeSlideId));
  const active = deck.slides[activeIndex];
  const usedIds = new Set(deck.slides.map(s => s.id));

  // 1. Structural intent: add a custom topic slide
  const addTopicMatch = /(?:加|新增|补|插入)(?:一页|1页)?(?:专门)?(?:讲|写|分析|补充|看)?[「“《]?([^」”》；;。！？\n]{2,40})/.exec(instruction);
  if (addTopicMatch && deck.slides.length < 30) {
    const rawTopic = addTopicMatch[1].replace(/^(?:关于|一下|一页|一个)/, '').trim();
    const guidance = pitchTopicGuidance(rawTopic);
    let newId = `topic-${Date.now().toString(36)}`;
    while (usedIds.has(newId)) newId += 'x';

    let bodyOne: string = guidance[0]?.action ?? `结合本轮候选楼宇现场踏勘，逐项核对「${rawTopic}」的落地条件与差异。`;
    let bodyTwo: string = guidance[1]?.action ?? '请各业主按同一口径提供书面确认，作为首轮入围与议价依据。';
    let mode: 'ai' | 'structured' = 'structured';

    if (options.write) {
      const modelOut = await options.write({
        instruction: `围绕「${rawTopic}」写两句客观具体的办公选址现场核验或对比建议`,
        scope: 'slide',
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
      subtitle: `围绕「${rawTopic}」梳理核验要点与取舍建议。`,
      sections: [
        { heading: '现场核验重点', body: bodyOne },
        { heading: '决策与谈判建议', body: bodyTwo },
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
  if (/拆成两页|拆分|太挤|分两页/.test(instruction) && deck.slides.length < 30) {
    const split = splitSlideIfDense(active);
    if (split) {
      const [first, second] = split;
      let nextId = second.id;
      while (usedIds.has(nextId)) nextId += '-2';
      const slides = [...deck.slides];
      slides.splice(activeIndex, 1, first, { ...second, id: nextId });
      return {
        deck: pitchDeckSchema.parse({ ...deck, slides }),
        summary: `已将第 ${activeIndex + 1} 页「${active.title}」拆分为两页，留白更舒展。`,
        changes: [`拆分第 ${activeIndex + 1} 页为「${first.title}」与「${second.title}」`],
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

  // 4. Online-model copy refinement (strictly non-factual/no-new-numbers)
  const targetSlides = scope === 'deck'
    ? deck.slides.map((slide, idx) => ({ slide, idx })).slice(0, 12)
    : [{ slide: active, idx: activeIndex }];

  if (options.write) {
    const slots = scope === 'deck'
      ? targetSlides.map(({ slide, idx }) => ({ path: `s${idx}.title`, text: slide.title, maxLength: 24 }))
      : collectEditableSlots(active);

    if (slots.length) {
      const modelOut = await options.write({ instruction, scope, slots }).catch(() => undefined);
      if (modelOut && typeof modelOut === 'object' && !Array.isArray(modelOut)) {
        const record = modelOut as Record<string, string>;
        if (scope === 'deck') {
          let changed = 0;
          const changes: string[] = [];
          const slides = deck.slides.map((slide, idx) => {
            const valid = safeRefinedText(record[`s${idx}.title`], slide.title, 24);
            if (!valid) return slide;
            changed++;
            changes.push(`第 ${idx + 1} 页标题：「${slide.title}」→「${valid}」`);
            return { ...slide, title: valid };
          });
          if (changed > 0) {
            return {
              deck: pitchDeckSchema.parse({ ...deck, slides }),
              summary: `已按要求统一润色 ${changed} 页标题，所有正式楼宇数据保持原样。`,
              changes: changes.slice(0, 5),
              mode: 'ai',
              focusSlideId: active.id,
            };
          }
        } else {
          const { slide: nextSlide, count } = applySlotUpdates(active, record);
          if (count > 0) {
            const slides = deck.slides.map((s, idx) => idx === activeIndex ? nextSlide : s);
            return {
              deck: pitchDeckSchema.parse({ ...deck, slides }),
              summary: `已按要求优化第 ${activeIndex + 1} 页 ${count} 处文案，正式数据未改动。`,
              changes: [`润色第 ${activeIndex + 1} 页 ${count} 处文字表达`],
              mode: 'ai',
              focusSlideId: active.id,
            };
          }
        }
      }
    }
  }

  // 5. Deterministic concise tightening fallback when user asked to shorten/simplify
  if (/精简|压缩|太长|简短|简洁/.test(instruction)) {
    const updates: Record<string, string> = {};
    for (const slot of collectEditableSlots(active)) {
      if (slot.path === 'title') continue;
      const tightened = compactText(slot.text, Math.min(44, Math.max(24, Math.floor(slot.text.length * 0.72))));
      if (tightened !== slot.text) updates[slot.path] = tightened;
    }
    const { slide: nextSlide, count } = applySlotUpdates(active, updates);
    if (count > 0) {
      const slides = deck.slides.map((s, idx) => idx === activeIndex ? nextSlide : s);
      return {
        deck: pitchDeckSchema.parse({ ...deck, slides }),
        summary: `已精简第 ${activeIndex + 1} 页 ${count} 处正文，页面更利落。`,
        changes: [`精简第 ${activeIndex + 1} 页 ${count} 处文案`],
        mode: 'structured',
        focusSlideId: active.id,
      };
    }
  }

  return {
    deck,
    summary: '当前页已经较简洁，暂无需改动；你可以直接点文字修改，或尝试“拆成两页”“加一页讲周边配套”。',
    changes: [],
    mode: 'structured',
    focusSlideId: active.id,
  };
}
