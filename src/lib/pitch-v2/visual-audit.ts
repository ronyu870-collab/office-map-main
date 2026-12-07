import { layoutPitchPage } from './themes';
import { isAdvancedChart, layoutChartGraphic } from './commercial-graphics';
import { pitchDeckSchema, type PitchDeck, type PitchSlide } from './types';

export interface VisualAuditIssue {
  id: string;
  slideId: string;
  slideIndex: number;
  kind: 'missing-photo' | 'text-overflow' | 'crowded-comparison' | 'long-decimal';
  message: string;
  suggestion: string;
  autoFixable: boolean;
}

const longDecimalPattern = /\d+\.\d{4,}/g;

function estimateWrappedLines(text: string, width: number, fontSize: number): number {
  if (!text.trim() || width <= 0 || fontSize <= 0) return 1;
  const maxCharsPerLine = Math.max(4, Math.floor(width / (fontSize * 0.96)));
  let total = 0;
  for (const para of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (!para.trim()) {
      total += 1;
      continue;
    }
    let units = 0;
    for (const ch of para) {
      units += /[\u0000-\u00ff]/.test(ch) ? 0.56 : 1.0;
    }
    total += Math.max(1, Math.ceil(units / maxCharsPerLine));
  }
  return total;
}

function roundLongDecimals(value: string): string {
  return value.replace(longDecimalPattern, match => {
    const num = Number(match);
    return Number.isFinite(num) ? new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2, useGrouping: false }).format(num) : match;
  });
}

function slideHasLongDecimal(slide: PitchSlide): boolean {
  const texts: string[] = [slide.title, slide.subtitle ?? '', slide.sourceNote ?? ''];
  switch (slide.kind) {
    case 'cover':
      texts.push(slide.recommendation);
      slide.meta?.forEach(item => texts.push(item.label, item.value));
      break;
    case 'executive-summary':
      texts.push(slide.verdict);
      slide.metrics.forEach(m => texts.push(m.label, m.value, m.detail ?? '', m.delta ?? ''));
      slide.rationale.forEach(p => texts.push(p.heading, p.body));
      slide.actions.forEach(p => texts.push(p.heading, p.body, p.tag ?? ''));
      slide.bars?.forEach(bar => texts.push(bar.name, bar.sub ?? '', bar.totalLabel, bar.note ?? ''));
      break;
    case 'dual-showcase':
      texts.push(slide.takeaway, slide.takeawayMetric ?? '');
      slide.properties.forEach(p => {
        texts.push(p.name, p.submarket, p.tagline, p.note ?? '', p.specs ?? '', p.role ?? '', p.headlineMetric ?? '', p.strength ?? '', p.watchout ?? '');
        p.facts.forEach(f => texts.push(f.label, f.value));
      });
      break;
    case 'key-points': slide.points.forEach(p => texts.push(p.heading, p.body)); break;
    case 'chart-insight':
      slide.insights.forEach(p => texts.push(p.heading, p.body));
      slide.metrics?.forEach(m => texts.push(m.label, m.value, m.detail ?? ''));
      break;
    case 'spotlight':
      slide.facts.forEach(f => texts.push(f.label, f.value));
      slide.highlights.forEach(h => texts.push(h.heading, h.body));
      break;
    case 'kpi-showcase':
      slide.metrics.forEach(m => texts.push(m.label, m.value, m.detail ?? ''));
      texts.push(slide.conclusion);
      break;
    case 'property-gallery':
      slide.properties.forEach(p => p.facts.forEach(f => texts.push(f.label, f.value)));
      break;
    case 'comparison':
      slide.options.forEach(o => Object.values(o.values).forEach(v => { if (typeof v === 'string') texts.push(v); }));
      break;
    case 'freeform': slide.sections.forEach(s => texts.push(s.heading, s.body)); break;
    case 'timeline': slide.milestones.forEach(m => texts.push(m.period, m.heading, m.body)); break;
    case 'chapter-divider': texts.push(slide.verdict, ...slide.agenda); break;
    case 'decision-matrix':
      texts.push(slide.conclusion);
      slide.pillars?.forEach(p => texts.push(p.heading, p.body));
      break;
    case 'cost-model': break;
    case 'cost-waterfall':
      texts.push(slide.start.label, slide.endLabel, ...slide.adjustments.map(item => item.label));
      slide.actions.forEach(item => texts.push(item.heading, item.body));
      break;
    case 'positioning-matrix':
      texts.push(...Object.values(slide.axes), ...slide.points.map(point => point.name));
      slide.insights.forEach(item => texts.push(item.heading, item.body));
      break;
    case 'location-schematic':
      texts.push(...slide.properties.map(point => point.name), ...slide.routes.map(route => route.name));
      slide.insights.forEach(item => texts.push(item.heading, item.body));
      slide.commutes.forEach(item => texts.push(item.label, item.value));
      break;
    case 'stacking-plan':
      slide.specs.forEach(item => texts.push(item.label, item.value));
      if (slide.delivery) texts.push(slide.delivery.label, slide.delivery.value);
      break;
    case 'credentials-team':
      slide.method.forEach(item => texts.push(item.heading, item.body));
      slide.trackRecord?.forEach(item => texts.push(item.label, item.value));
      if (slide.commitment) texts.push(slide.commitment.label, slide.commitment.value);
      break;
    case 'closing-contact': texts.push(slide.message ?? ''); break;
  }
  return texts.some(t => /\d+\.\d{4,}/.test(t));
}

function cleanSlideDecimals(slide: PitchSlide): PitchSlide {
  const cleanText = (s?: string) => (s === undefined ? undefined : roundLongDecimals(s));
  const cleanNote = ({ heading, body }: { heading: string; body: string }) => ({
    heading: roundLongDecimals(heading), body: roundLongDecimals(body),
  });
  const cleanFact = ({ label, value }: { label: string; value: string }) => ({ label: roundLongDecimals(label), value: roundLongDecimals(value) });
  const base = {
    ...slide,
    title: roundLongDecimals(slide.title),
    ...(slide.subtitle !== undefined && { subtitle: cleanText(slide.subtitle) }),
    ...(slide.sourceNote !== undefined && { sourceNote: cleanText(slide.sourceNote) }),
  };
  switch (base.kind) {
    case 'cover': return { ...base, recommendation: roundLongDecimals(base.recommendation),
      meta: base.meta?.map(item => ({ label: roundLongDecimals(item.label), value: roundLongDecimals(item.value) })) };
    case 'executive-summary': return {
      ...base, verdict: roundLongDecimals(base.verdict),
      metrics: base.metrics.map(m => ({ ...m, label: roundLongDecimals(m.label), value: roundLongDecimals(m.value), detail: cleanText(m.detail), delta: cleanText(m.delta) })),
      rationale: base.rationale.map(cleanNote), actions: base.actions.map(item => ({ ...cleanNote(item), tag: cleanText(item.tag) })),
      bars: base.bars?.map(bar => ({ ...bar, name: roundLongDecimals(bar.name), sub: cleanText(bar.sub), note: cleanText(bar.note), totalLabel: roundLongDecimals(bar.totalLabel) })),
    };
    case 'dual-showcase': return {
      ...base, takeaway: roundLongDecimals(base.takeaway), takeawayMetric: cleanText(base.takeawayMetric),
      properties: base.properties.map(p => ({
        ...p, name: roundLongDecimals(p.name), submarket: roundLongDecimals(p.submarket),
        tagline: roundLongDecimals(p.tagline), note: cleanText(p.note), specs: cleanText(p.specs), role: cleanText(p.role),
        strength: cleanText(p.strength), watchout: cleanText(p.watchout), headlineMetric: cleanText(p.headlineMetric),
        facts: p.facts.map(f => ({ ...f, label: roundLongDecimals(f.label), value: roundLongDecimals(f.value) })),
      })),
    };
    case 'key-points': return { ...base, points: base.points.map(p => ({ heading: roundLongDecimals(p.heading), body: roundLongDecimals(p.body) })) };
    case 'chart-insight': return {
      ...base,
      insights: base.insights.map(p => ({ heading: roundLongDecimals(p.heading), body: roundLongDecimals(p.body) })),
      ...(base.metrics && { metrics: base.metrics.map(m => ({ ...m, label: roundLongDecimals(m.label), value: roundLongDecimals(m.value), ...(m.detail && { detail: roundLongDecimals(m.detail) }) })) }),
    };
    case 'spotlight': return {
      ...base,
      facts: base.facts.map(f => ({ label: roundLongDecimals(f.label), value: roundLongDecimals(f.value) })),
      highlights: base.highlights.map(h => ({ heading: roundLongDecimals(h.heading), body: roundLongDecimals(h.body) })),
    };
    case 'kpi-showcase': return {
      ...base,
      conclusion: roundLongDecimals(base.conclusion),
      metrics: base.metrics.map(m => ({ ...m, label: roundLongDecimals(m.label), value: roundLongDecimals(m.value), ...(m.detail && { detail: roundLongDecimals(m.detail) }) })),
    };
    case 'property-gallery': return {
      ...base,
      properties: base.properties.map(p => ({ ...p, facts: p.facts.map(f => ({ label: roundLongDecimals(f.label), value: roundLongDecimals(f.value) })) })),
    };
    case 'comparison': return {
      ...base,
      options: base.options.map(o => ({
        ...o,
        values: Object.fromEntries(Object.entries(o.values).map(([k, v]) => [k, typeof v === 'string' ? roundLongDecimals(v) : v])),
      })),
    };
    case 'freeform': return { ...base, sections: base.sections.map(s => ({ heading: roundLongDecimals(s.heading), body: roundLongDecimals(s.body) })) };
    case 'timeline': return { ...base, milestones: base.milestones.map(m => ({ period: roundLongDecimals(m.period), heading: roundLongDecimals(m.heading), body: roundLongDecimals(m.body) })) };
    case 'chapter-divider': return { ...base, verdict: roundLongDecimals(base.verdict), agenda: base.agenda.map(roundLongDecimals) };
    case 'decision-matrix': return {
      ...base,
      conclusion: roundLongDecimals(base.conclusion),
      ...(base.pillars && { pillars: base.pillars.map(p => ({ heading: roundLongDecimals(p.heading), body: roundLongDecimals(p.body) })) }),
    };
    case 'cost-model': return base;
    case 'cost-waterfall': return { ...base, start: { ...base.start, label: roundLongDecimals(base.start.label) },
      endLabel: roundLongDecimals(base.endLabel), adjustments: base.adjustments.map(item => ({ ...item, label: roundLongDecimals(item.label) })),
      actions: base.actions.map(cleanNote) };
    case 'positioning-matrix': return { ...base, axes: {
      xLow: roundLongDecimals(base.axes.xLow), xHigh: roundLongDecimals(base.axes.xHigh),
      yLow: roundLongDecimals(base.axes.yLow), yHigh: roundLongDecimals(base.axes.yHigh),
    }, points: base.points.map(point => ({ ...point, name: roundLongDecimals(point.name) })), insights: base.insights.map(cleanNote) };
    case 'location-schematic': return { ...base, insights: base.insights.map(cleanNote), commutes: base.commutes.map(cleanFact),
      properties: base.properties.map(point => ({ ...point, name: roundLongDecimals(point.name) })),
      routes: base.routes.map(route => ({ ...route, name: roundLongDecimals(route.name) })) };
    case 'stacking-plan': return { ...base, specs: base.specs.map(cleanFact), delivery: base.delivery && cleanFact(base.delivery) };
    case 'credentials-team': return { ...base, method: base.method.map(cleanNote), trackRecord: base.trackRecord?.map(cleanFact), commitment: base.commitment && cleanFact(base.commitment) };
    case 'closing-contact': return { ...base, message: cleanText(base.message) };
  }
}

export function auditPitchDeck(deck: PitchDeck): VisualAuditIssue[] {
  const issues: VisualAuditIssue[] = [];
  deck.slides.forEach((slide, slideIndex) => {
    const pageNum = slideIndex + 1;

    // 1. Missing photo on photo-dependent layouts
    if (slide.kind === 'spotlight' && slide.variant !== 'data-only' && !slide.image) {
      issues.push({
        id: `${slide.id}:missing-photo`,
        slideId: slide.id,
        slideIndex,
        kind: 'missing-photo',
        message: `第 ${pageNum} 页缺少楼宇实景图，当前图文版式会留空。`,
        suggestion: '自动切换为纯参数精讲版式，或为该楼宇补选实景图。',
        autoFixable: true,
      });
    }
    if (slide.kind === 'freeform' && (slide.variant === 'gallery-strip' || slide.variant === 'photo-notes') && !slide.images?.length) {
      issues.push({
        id: `${slide.id}:missing-photo`,
        slideId: slide.id,
        slideIndex,
        kind: 'missing-photo',
        message: `第 ${pageNum} 页为配图版式但尚未选择图片。`,
        suggestion: '自动切换为双栏文字版式，避免画面留空框。',
        autoFixable: true,
      });
    }
    const missingEditorialImage = (slide.kind === 'cover' && slide.variant === 'atelier-editorial' && !slide.image)
      || (slide.kind === 'dual-showcase' && slide.properties.some(property => !property.image));
    if (missingEditorialImage) {
      issues.push({
        id: `${slide.id}:missing-photo`, slideId: slide.id, slideIndex, kind: 'missing-photo',
        message: `第 ${pageNum} 页的画册版式缺少配图。`,
        suggestion: '为封面或楼宇选择一张照片。',
        autoFixable: false,
      });
    }

    // 2. Crowded comparison cards
    if (slide.kind === 'comparison' && slide.variant !== 'matrix-table' && (slide.options.length >= 4 || slide.columns.length >= 5)) {
      issues.push({
        id: `${slide.id}:crowded-comparison`,
        slideId: slide.id,
        slideIndex,
        kind: 'crowded-comparison',
        message: `第 ${pageNum} 页对比楼宇或维度较多，卡片版式容易拥挤。`,
        suggestion: '自动切换为横向对照表版式，提升多列对齐可读性。',
        autoFixable: true,
      });
    }

    // 3. Long unformatted decimals
    if (slideHasLongDecimal(slide)) {
      issues.push({
        id: `${slide.id}:long-decimal`,
        slideId: slide.id,
        slideIndex,
        kind: 'long-decimal',
        message: `第 ${pageNum} 页包含多位长小数，导出时可能挤压单位。`,
        suggestion: '自动收紧展示数值为最多两位小数。',
        autoFixable: true,
      });
    }

    // 4. Text overflow check against real slide layout geometry
    const page = layoutPitchPage(deck, slide, slideIndex);
    let overflowCount = 0;
    const marks = page.marks.flatMap(mark => mark.kind === 'chart' && isAdvancedChart(mark.chart)
      ? layoutChartGraphic(mark.chart, mark.box, page, mark.showLegend) : [mark]);
    for (const mark of marks) {
      if (mark.kind !== 'text') continue;
      const leading = mark.size * 1.31;
      const baseline = mark.size * 1.02;
      const maxLines = Math.max(1, 1 + Math.floor((mark.box.h - baseline - mark.size * 0.19) / leading));
      const needed = estimateWrappedLines(mark.text, mark.box.w, mark.size);
      if (needed > maxLines) overflowCount++;
    }
    const splittable =
      (slide.kind === 'key-points' && slide.points.length >= 4)
      || (slide.kind === 'freeform' && slide.sections.length >= 3)
      || (slide.kind === 'timeline' && slide.milestones.length >= 5);
    if (overflowCount > 0) {
      issues.push({
        id: `${slide.id}:text-overflow`,
        slideId: slide.id,
        slideIndex,
        kind: 'text-overflow',
        message: `第 ${pageNum} 页文字内容偏密，导出 PDF/PPT 时可能出现截断。`,
        suggestion: splittable ? '自动拆成两页舒展排布，保留全部正文。' : '建议精简该页文字或用底部一句话改稿压缩篇幅。',
        autoFixable: splittable,
      });
    }
  });
  return issues;
}

export function splitSlideIfDense(slide: PitchSlide): PitchSlide[] | null {
  if (slide.kind === 'key-points' && slide.points.length >= 4) {
    const mid = Math.ceil(slide.points.length / 2);
    return [
      { ...slide, points: slide.points.slice(0, mid) },
      { ...slide, id: `${slide.id}-cont`, title: `${slide.title}（续）`, points: slide.points.slice(mid) },
    ];
  }
  if (slide.kind === 'freeform' && slide.sections.length >= 3) {
    const mid = Math.ceil(slide.sections.length / 2);
    return [
      { ...slide, sections: slide.sections.slice(0, mid) },
      { ...slide, id: `${slide.id}-cont`, title: `${slide.title}（续）`, sections: slide.sections.slice(mid), images: undefined },
    ];
  }
  if (slide.kind === 'timeline' && slide.milestones.length >= 4) {
    const mid = Math.ceil(slide.milestones.length / 2);
    return [
      { ...slide, milestones: slide.milestones.slice(0, mid) },
      { ...slide, id: `${slide.id}-cont`, title: `${slide.title}（续）`, milestones: slide.milestones.slice(mid) },
    ];
  }
  return null;
}

export function autoFixPitchDeck(deck: PitchDeck, onlySlideId?: string): { deck: PitchDeck; fixes: string[] } {
  const issues = auditPitchDeck(deck).filter(item => !onlySlideId || item.slideId === onlySlideId);
  const bySlide = new Map<string, Set<VisualAuditIssue['kind']>>();
  for (const issue of issues) {
    const set = bySlide.get(issue.slideId) ?? new Set();
    set.add(issue.kind);
    bySlide.set(issue.slideId, set);
  }
  if (!bySlide.size) return { deck, fixes: [] };

  const fixes: string[] = [];
  const usedIds = new Set(deck.slides.map(s => s.id));
  const nextSlides: PitchSlide[] = [];

  for (let i = 0; i < deck.slides.length; i++) {
    let slide = deck.slides[i];
    const kinds = bySlide.get(slide.id);
    if (!kinds) {
      nextSlides.push(slide);
      continue;
    }
    const pageNum = i + 1;
    if (kinds.has('long-decimal')) {
      slide = cleanSlideDecimals(slide);
      fixes.push(`第 ${pageNum} 页数值收紧至两位小数`);
    }
    if (kinds.has('missing-photo')) {
      if (slide.kind === 'spotlight' && !slide.image) {
        slide = { ...slide, variant: 'data-only' };
        fixes.push(`第 ${pageNum} 页无图时切换为纯参数精讲`);
      } else if (slide.kind === 'freeform' && !slide.images?.length) {
        slide = { ...slide, variant: 'two-column-story' };
        fixes.push(`第 ${pageNum} 页无图时切换为双栏文字`);
      }
    }
    if (kinds.has('crowded-comparison') && slide.kind === 'comparison') {
      slide = { ...slide, variant: 'matrix-table' };
      fixes.push(`第 ${pageNum} 页切换为清爽横向对照表`);
    }
    if (kinds.has('text-overflow') && deck.slides.length + (nextSlides.length - i) < 30) {
      const split = splitSlideIfDense(slide);
      if (split) {
        const [first, second] = split;
        let nextId = second.id;
        while (usedIds.has(nextId)) nextId += '-2';
        usedIds.add(nextId);
        nextSlides.push(first, { ...second, id: nextId });
        fixes.push(`第 ${pageNum} 页内容偏密，已自动拆分为两页`);
        continue;
      }
    }
    nextSlides.push(slide);
  }

  return {
    deck: pitchDeckSchema.parse({ ...deck, slides: nextSlides }),
    fixes,
  };
}
