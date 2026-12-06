import { z } from 'zod';
import { advisoryCopy, safeRefinedText } from './copy-guard';
import { pitchTopicGuidance } from './planner';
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
        if (slide.sourceNote && p.heading !== '现场核验') return;
        slots.push({ path: `highlights.${i}.heading`, text: p.heading, maxLength: 24 });
        slots.push({ path: `highlights.${i}.body`, text: p.body, maxLength: 110 });
      });
      break;
    case 'freeform':
      slide.sections.forEach((p, i) => {
        if (slide.sourceNote && p.heading !== '带看核验' && p.heading !== '形成取舍') return;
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
  const addTopicMatch = scope === 'deck'
    ? /(?:加|新增|补|插入)(?:一页|1页)(?:专门)?(?:讲|写|分析|补充|看)?[「“《]?([^」”》；;。！？\n]{2,40})/.exec(instruction)
    : /(?:加|新增|补|插入)(?:一页|1页)?(?:专门)?(?:讲|写|分析|补充|看)?[「“《]?([^」”》；;。！？\n]{2,40})/.exec(instruction);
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
  const splitRequested = scope === 'deck' ? /拆成两页|拆分页|拆分当前页|分两页/ : /拆成两页|拆分|太挤|分两页/;
  if (splitRequested.test(instruction) && deck.slides.length < 30) {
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

  const targets = deck.slides.flatMap((slide, index) => {
    if (scope === 'slide' && index !== activeIndex) return [];
    return [{ index, slide, slots: collectEditableSlots(slide), prefix: scope === 'deck' ? `s${index}.` : '' }];
  });
  const slots = targets.flatMap(({ slots, prefix }) => slots.map(slot => ({ ...slot, path: prefix + slot.path })));
  const model = options.write
    ? await options.write({ instruction, scope, slots }).catch(() => undefined) : undefined;
  const record = model && typeof model === 'object' && !Array.isArray(model)
    ? model as Record<string, string> : undefined;

  const apply = (mode: 'ai' | 'structured') => {
    const slides = [...deck.slides];
    const changes = targets.flatMap(({ slide, slots, index, prefix }) => {
      const updates = Object.fromEntries(slots.flatMap(({ path, text }) => {
        if (mode === 'ai') return record && Object.hasOwn(record, prefix + path) ? [[path, record[prefix + path]]] : [];
        if (path === 'title') return [];
        return [[path, compactText(text, Math.min(44, Math.max(24, Math.floor(text.length * 0.72))))]];
      }));
      if (!Object.keys(updates).length) return [];
      const result = applySlotUpdates(slide, updates);
      if (!result.count) return [];
      slides[index] = result.slide;
      return [`第 ${index + 1} 页调整 ${result.count} 处文字`];
    });
    if (!changes.length) return;
    return {
      deck: pitchDeckSchema.parse({ ...deck, slides }),
      summary: `已${mode === 'ai' ? '按要求改写' : '精简'} ${changes.length} 页文案。`,
      changes: changes.slice(0, 5),
      mode,
      focusSlideId: active.id,
    } satisfies RefinePitchResult;
  };

  const edited = (record ? apply('ai') : undefined)
    ?? (/精简|压缩|太长|简短|简洁/.test(instruction) ? apply('structured') : undefined);
  if (edited) return edited;

  return {
    deck,
    summary: scope === 'deck' ? '暂无可采用的整稿改写。' : '当前页暂无可采用的改写，可直接修改文字。',
    changes: [],
    mode: 'structured',
    focusSlideId: active.id,
  };
}
