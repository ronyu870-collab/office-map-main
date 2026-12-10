import { monographImageSlots } from './bid-pages';
import { layoutProjectedLocation } from './location-projection';
import { encodePitchRuns, pitchTextRuns, plainPitchText, slicePitchRuns } from './emphasis';
import { pitchCopy } from './locale';
import { estimatePitchTextWidth, fitCompletePitchText, pitchTextLeading, wrapPitchParagraph } from './text-layout';
import { layoutPitchPage, pitchLocationGraphic, pitchStackingGraphicHeight, pitchTypography, type PitchMark } from './themes';
import { contiguousFloors, isAdvancedChart, layoutChartGraphic, stackingRowHeight, stackingSplitIndex } from './commercial-graphics';
import { isConsultingDiagramKind, pitchDeckSchema, type PitchDeck, type PitchSlide } from './types';
import type { PitchLanguage } from './locale';
import { isPlausiblePitchImage, pitchImageProbeKey, pitchSlideImages } from './image-source';
import { isNonOfficePitchScenario } from './scenarios';
import { PITCH_EVIDENCE_PAGE_ID } from './evidence-contract';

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

function unbrokenOverflow(text: string, w: number, size: number) {
  return (plainPitchText(text).match(/[\p{Script=Latin}\d\p{P}\p{S}]{24,}/gu) ?? [])
    .reduce((extra, token) => Math.max(extra, Math.ceil(estimatePitchTextWidth(token, size) / w) - 1), 0);
}

function textOverflow(text: string, w: number, h: number, size: number) {
  if (w <= 0 || h <= 0) return Number(Boolean(text.trim()));
  const lines = Math.max(1, 1 + Math.floor((h - size * 1.21) / (size * 1.31)));
  return Math.max(0, unbrokenOverflow(text, w, size), estimateWrappedLines(plainPitchText(text), w, size) - lines);
}

function pageOverflow(deck: PitchDeck, slide: PitchSlide, index: number, slots?: Map<string, number>) {
  const page = layoutPitchPage(deck, slide, index);
  const marks = page.marks.flatMap(mark => mark.kind === 'chart' && isAdvancedChart(mark.chart)
    ? layoutChartGraphic(mark.chart, mark.box, page, mark.showLegend) : [mark]);
  let overflow = 0;
  function add(slot: string, lines: number) {
    overflow += lines;
    if (lines > 0) slots?.set(slot, lines);
  }
  if (slide.kind === 'location-schematic') {
    add('location-labels', layoutProjectedLocation(slide, pitchLocationGraphic, page)?.unresolved ?? 0);
  }
  if (page.diagram) {
    const { box } = page.diagram;
    const outside = (x: number, y: number) => !Number.isFinite(x) || !Number.isFinite(y)
      || x < box.x || y < box.y || x > box.x + box.w || y > box.y + box.h;
    page.diagram.marks.forEach((mark, index) => {
      const invalid = mark.kind === 'line' ? outside(mark.x1, mark.y1) || outside(mark.x2, mark.y2)
        : mark.kind === 'polygon' ? mark.points.some(({ x, y }) => outside(x, y))
          : mark.box.w <= 0 || mark.box.h <= 0 || outside(mark.box.x, mark.box.y)
            || outside(mark.box.x + mark.box.w, mark.box.y + mark.box.h);
      add(`diagram:${index}`, Number(invalid));
    });
  }
  for (const [markIndex, mark] of marks.entries()) {
    if (mark.kind === 'text') {
      const minSize = mark.minSize ?? Math.min(mark.size, 12);
      const resized = mark.complete && !unbrokenUrl.test(mark.text)
        ? fitCompletePitchText(mark.text, mark.box.w - (mark.bold ? .5 : .1), mark.box.h, mark.size, estimatePitchTextWidth, mark.balanced, mark.minSize)
        : undefined;
      const overflow = resized?.fits && resized.size >= minSize ? unbrokenOverflow(mark.text, mark.box.w, resized.size)
        : Math.max(resized && !resized.fits ? 1 : 0, textOverflow(mark.text, mark.box.w, mark.box.h, resized ? minSize : mark.size));
      add(`text:${markIndex}:${mark.box.x}:${mark.box.y}`, overflow);
    } else if (mark.kind === 'table') {
      for (const { mark: cell, row, col } of tableTextMarks(mark)) {
        add(`table:${markIndex}:${row}:${col}`, tableTextOverflow(cell));
      }
    }
  }
  if (slide.kind === 'stacking-plan' && slide.floors.length) {
    const row = stackingRowHeight(pitchStackingGraphicHeight, slide.floors.length, !slide.stackingReference && !!contiguousFloors(slide.floors));
    // Allow a 20 pt label and 6 pt breathing room on each side of the row.
    if (row < 32) add('stacking-rows', Math.ceil((32 - row) * slide.floors.length / 32));
  }
  return overflow;
}

export function hasConsultingDiagramOverflow(slide: PitchSlide, language?: PitchLanguage) {
  return isConsultingDiagramKind(slide.kind) && pageOverflow({
    title: slide.title, themeId: 'colliers-official', slides: [slide], language,
  }, slide, 0) > 0;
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
    case 'process-flow': case 'funnel-stages': case 'matrix-2x2': case 'layered-architecture': case 'pros-cons-split':
      slide.diagram.nodes.forEach(item => texts.push(item.body));
      break;
    case 'cover':
      texts.push(slide.recommendation);
      slide.meta?.forEach(item => texts.push(item.label, item.value));
      break;
    case 'agenda':
      slide.items.forEach(item => texts.push(item.title, item.summary ?? ''));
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
    case 'scenario-options':
      slide.scenarios.forEach(s => texts.push(s.name, s.headline, s.metric, s.timing ?? '', ...s.benefits, ...s.considerations));
      slide.criteria?.forEach(c => texts.push(c.label, ...c.values));
      break;
    case 'case-study':
      texts.push(slide.client, slide.challenge, slide.strategy, slide.outcome);
      slide.facts.forEach(f => texts.push(f.label, f.value));
      slide.records?.forEach(r => texts.push(r.client, r.location, r.service, r.scale, r.highlight));
      break;
    case 'fee-structure':
      texts.push(slide.basis ?? '', slide.totalLabel ?? '', slide.totalValue ?? '');
      slide.rows.forEach(r => texts.push(r.stage, r.deliverable, r.fee, r.trigger));
      slide.commitments.forEach(c => texts.push(c.heading, c.body));
      break;
    case 'workstream-roadmap':
      texts.push(...slide.periods, slide.checkpoint?.label ?? '', slide.checkpoint?.value ?? '');
      slide.streams.forEach(s => texts.push(s.name, ...s.tasks.map(t => t.label)));
      break;
    case 'market-overview':
      texts.push(slide.periodLabel ?? '', slide.takeaway);
      slide.metrics.forEach(m => texts.push(m.label, m.value, m.delta ?? ''));
      slide.submarkets.forEach(s => texts.push(s.name, s.rent, s.vacancy, s.supply, s.signal));
      slide.trends.forEach(t => texts.push(t.trend, t.impact));
      break;
    case 'project-highlights':
      texts.push(slide.projectName, slide.positioning);
      slide.specs.forEach(s => texts.push(s.label, s.value));
      slide.highlights.forEach(h => texts.push(h.heading, h.metric ?? '', h.body));
      break;
    case 'team-roster':
      texts.push(slide.governanceNote ?? '', slide.supportNote ?? '');
      slide.members.forEach(m => texts.push(m.name, m.title, m.roleTag, m.experience, ...m.credentials));
      break;
    case 'value-proposition':
      texts.push(slide.clientContext, slide.commitment);
      slide.demands.forEach(d => texts.push(d.need, d.response));
      slide.pillars.forEach(p => texts.push(p.stat, p.heading, p.body));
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
    case 'process-flow': case 'funnel-stages': case 'matrix-2x2': case 'layered-architecture': case 'pros-cons-split':
      return { ...base, diagram: { ...base.diagram, nodes: base.diagram.nodes.map(item => ({ ...item, body: roundLongDecimals(item.body) })) } } as PitchSlide;
    case 'cover': return { ...base, recommendation: roundLongDecimals(base.recommendation),
      meta: base.meta?.map(item => ({ label: roundLongDecimals(item.label), value: roundLongDecimals(item.value) })) };
    case 'agenda': return { ...base, items: base.items.map(item => ({
      title: roundLongDecimals(item.title), ...(item.summary !== undefined && { summary: cleanText(item.summary) }),
    })) };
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
    case 'scenario-options': return {
      ...base,
      scenarios: base.scenarios.map(s => ({
        ...s,
        name: roundLongDecimals(s.name),
        headline: roundLongDecimals(s.headline),
        metric: roundLongDecimals(s.metric),
        benefits: s.benefits.map(roundLongDecimals),
        considerations: s.considerations.map(roundLongDecimals),
        ...(s.timing !== undefined && { timing: cleanText(s.timing) }),
      })),
      ...(base.criteria && { criteria: base.criteria.map(c => ({ label: roundLongDecimals(c.label), values: c.values.map(roundLongDecimals) })) }),
    };
    case 'case-study': return {
      ...base,
      client: roundLongDecimals(base.client),
      facts: base.facts.map(cleanFact),
      challenge: roundLongDecimals(base.challenge),
      strategy: roundLongDecimals(base.strategy),
      outcome: roundLongDecimals(base.outcome),
      ...(base.records && {
        records: base.records.map(r => ({
          client: roundLongDecimals(r.client), location: roundLongDecimals(r.location),
          service: roundLongDecimals(r.service), scale: roundLongDecimals(r.scale), highlight: roundLongDecimals(r.highlight),
        })),
      }),
    };
    case 'fee-structure': return {
      ...base,
      ...(base.basis !== undefined && { basis: cleanText(base.basis) }),
      ...(base.totalLabel !== undefined && { totalLabel: cleanText(base.totalLabel) }),
      ...(base.totalValue !== undefined && { totalValue: cleanText(base.totalValue) }),
      rows: base.rows.map(r => ({
        stage: roundLongDecimals(r.stage), deliverable: roundLongDecimals(r.deliverable),
        fee: roundLongDecimals(r.fee), trigger: roundLongDecimals(r.trigger),
      })),
      commitments: base.commitments.map(cleanNote),
    };
    case 'workstream-roadmap': return {
      ...base,
      periods: base.periods.map(roundLongDecimals),
      streams: base.streams.map(s => ({
        name: roundLongDecimals(s.name),
        tasks: s.tasks.map(t => ({ ...t, label: roundLongDecimals(t.label) })),
      })),
      ...(base.checkpoint && { checkpoint: cleanFact(base.checkpoint) }),
    };
    case 'market-overview': return {
      ...base,
      ...(base.periodLabel !== undefined && { periodLabel: cleanText(base.periodLabel) }),
      metrics: base.metrics.map(m => ({ label: roundLongDecimals(m.label), value: roundLongDecimals(m.value), ...(m.delta !== undefined && { delta: cleanText(m.delta) }) })),
      submarkets: base.submarkets.map(s => ({
        name: roundLongDecimals(s.name), rent: roundLongDecimals(s.rent), vacancy: roundLongDecimals(s.vacancy),
        supply: roundLongDecimals(s.supply), signal: roundLongDecimals(s.signal),
      })),
      trends: base.trends.map(t => ({ trend: roundLongDecimals(t.trend), impact: roundLongDecimals(t.impact) })),
      takeaway: roundLongDecimals(base.takeaway),
    };
    case 'project-highlights': return {
      ...base,
      projectName: roundLongDecimals(base.projectName),
      positioning: roundLongDecimals(base.positioning),
      specs: base.specs.map(cleanFact),
      highlights: base.highlights.map(h => ({
        heading: roundLongDecimals(h.heading),
        ...(h.metric !== undefined && { metric: cleanText(h.metric) }),
        body: roundLongDecimals(h.body),
      })),
    };
    case 'team-roster': return {
      ...base,
      ...(base.governanceNote !== undefined && { governanceNote: cleanText(base.governanceNote) }),
      ...(base.supportNote !== undefined && { supportNote: cleanText(base.supportNote) }),
      members: base.members.map(m => ({
        ...m,
        name: roundLongDecimals(m.name), title: roundLongDecimals(m.title), roleTag: roundLongDecimals(m.roleTag),
        experience: roundLongDecimals(m.experience), credentials: m.credentials.map(roundLongDecimals),
      })),
    };
    case 'value-proposition': return {
      ...base,
      clientContext: roundLongDecimals(base.clientContext),
      demands: base.demands.map(d => ({ need: roundLongDecimals(d.need), response: roundLongDecimals(d.response) })),
      pillars: base.pillars.map(p => ({ stat: roundLongDecimals(p.stat), heading: roundLongDecimals(p.heading), body: roundLongDecimals(p.body) })),
      commitment: roundLongDecimals(base.commitment),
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
    case 'renewal-relocation': return { ...base, plans: base.plans.map(plan => ({ ...plan, name: roundLongDecimals(plan.name) })) as typeof base.plans };
    case 'mep-esg': return { ...base, buildings: base.buildings.map(roundLongDecimals),
      rows: base.rows.map(row => ({ label: roundLongDecimals(row.label), values: row.values.map(roundLongDecimals) })),
      verification: cleanText(base.verification) };
    case 'monograph-spread': return { ...base, positioning: cleanText(base.positioning), facts: base.facts.map(cleanFact) as typeof base.facts };
    case 'stacking-plan': return { ...base, specs: base.specs.map(cleanFact), delivery: base.delivery && cleanFact(base.delivery) };
    case 'credentials-team': return { ...base, method: base.method.map(cleanNote), trackRecord: base.trackRecord?.map(cleanFact), commitment: base.commitment && cleanFact(base.commitment) };
    case 'closing-contact': return { ...base, message: cleanText(base.message) };
  }
}

export function auditPitchDeck(deck: PitchDeck, failedImages?: ReadonlySet<string>): VisualAuditIssue[] {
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
      || (slide.kind === 'dual-showcase' && slide.properties.some(property => !property.image))
      || (slide.kind === 'monograph-spread' && monographImageSlots.some(key => !slide[key]));
    const brokenImage = [...pitchSlideImages(slide), ...(slide.kind === 'cover' ? [deck.clientLogo] : [])]
      .some(image => image && (!isPlausiblePitchImage(image.src) || failedImages?.has(image.src) || failedImages?.has(pitchImageProbeKey(image))));
    if (missingEditorialImage || brokenImage) {
      issues.push({
        id: `${slide.id}:missing-photo`, slideId: slide.id, slideIndex, kind: 'missing-photo',
        message: brokenImage ? `第 ${pageNum} 页有图片无法读取。` : `第 ${pageNum} 页的画册版式缺少配图。`,
        suggestion: '重新选择图片后再导出。',
        autoFixable: false,
      });
    }

    // 2. Crowded comparison cards
    if (slide.kind === 'comparison' && slide.variant !== 'matrix-table' && slide.variant !== 'matrix-transposed'
      && !slide.rowHeading && !isNonOfficePitchScenario(deck.scenario) && (slide.options.length >= 4 || slide.columns.length >= 5)) {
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

    const overflowCount = pageOverflow(deck, slide, slideIndex);
    const splittable = overflowCount > 0 && Boolean(improvingSplit(deck, slide, slideIndex, overflowCount));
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

export function hasPitchVisualRegression(before: PitchDeck, after: PitchDeck) {
  const knownIssues = new Set(auditPitchDeck(before).map(issue => issue.id));
  const issues = auditPitchDeck(after);
  if (issues.some(issue => !knownIssues.has(issue.id))) return true;
  const overflowing = new Set(issues.filter(issue => issue.kind === 'text-overflow').map(issue => issue.slideId));
  const originalPages = new Map(before.slides.map((slide, index) => [slide.id, { slide, index }]));
  return after.slides.some((slide, index) => {
    const original = originalPages.get(slide.id);
    if (!original || !overflowing.has(slide.id)) return false;
    if (slide.variant !== original.slide.variant) return true;
    const beforeSlots = new Map<string, number>();
    const afterSlots = new Map<string, number>();
    pageOverflow(before, original.slide, original.index, beforeSlots);
    pageOverflow(after, slide, index, afterSlots);
    return [...afterSlots].some(([slot, overflow]) => overflow > (beforeSlots.get(slot) ?? 0));
  });
}

type SlidePair = [PitchSlide, PitchSlide];
type SplitNote = { body: string };

function balancedIndex<T>(items: T[], weight: (item: T) => number) {
  const half = items.reduce((sum, item) => sum + weight(item), 0) / 2;
  let left = 0;
  let best = 1;
  let difference = Infinity;
  for (let i = 1; i < items.length; i++) {
    left += weight(items[i - 1]);
    if (Math.abs(left - half) <= difference) {
      best = i;
      difference = Math.abs(left - half);
    }
  }
  return best;
}

function splitProse(value: string): [string, string] | undefined {
  const plain = plainPitchText(value);
  const midpoint = plain.length / 2;
  // Whitespace alone can sit between a price and its unit. An English period
  // is eligible only after a word and before a sentence-like capitalized word.
  const boundaries = /[。！？；!?;]+[”’」』）)]*\s*|(?<=[A-Za-z]{3})\.(?:["')]+)?\s+(?=[A-Z][a-z]{2})/gu;
  const middle = [...plain.matchAll(boundaries)].map(match => match.index + match[0].length)
    .filter(index => index > plain.length / 3 && index < plain.length * 2 / 3)
    .sort((a, b) => Math.abs(a - midpoint) - Math.abs(b - midpoint))[0];
  if (middle === undefined) return;
  const runs = pitchTextRuns(value);
  return [encodePitchRuns(slicePitchRuns(runs, 0, middle)), encodePitchRuns(slicePitchRuns(runs, middle))];
}

function proposedSplit(slide: PitchSlide): SlidePair | null {
  function split<T>(items: T[], at: number, build: (items: T[]) => PitchSlide): SlidePair {
    return [build(items.slice(0, at)), build(items.slice(at))];
  }
  function splitNotes<T extends SplitNote>(items: T[], build: (items: T[]) => PitchSlide): SlidePair | null {
    if (items.length > 1) return split(items, balancedIndex(items, item => 16 + plainPitchText(item.body).length), build);
    const halves = items[0] && splitProse(items[0].body);
    return halves ? [build([{ ...items[0], body: halves[0] }]), build([{ ...items[0], body: halves[1] }])] : null;
  }

  switch (slide.kind) {
    case 'cover': {
      const halves = splitProse(slide.recommendation);
      return halves ? [{ ...slide, recommendation: halves[0] }, { ...slide, recommendation: halves[1] }] : null;
    }
    case 'executive-summary': return splitNotes(slide.actions, actions => ({ ...slide, actions }));
    case 'key-points': return splitNotes(slide.points, points => ({ ...slide, points }));
    case 'freeform': return splitNotes(slide.sections, sections => ({ ...slide, sections }));
    case 'timeline': return splitNotes(slide.milestones, milestones => ({ ...slide, milestones }));
    case 'comparison': {
      if (slide.columns.length < 2) return null;
      // Sync fills all candidate buildings. Split only the dimensions so both pages retain their building ranges.
      return split(slide.columns, Math.ceil(slide.columns.length / 2), columns => ({
        ...slide, columns, options: slide.options.map(option => ({
          ...option, values: Object.fromEntries(columns.flatMap(({ key }) => Object.hasOwn(option.values, key) ? [[key, option.values[key]]] : [])),
        })),
      }));
    }
    case 'stacking-plan': {
      const at = !slide.stackingReference ? stackingSplitIndex(slide.floors) : undefined;
      return at === undefined ? null : split(slide.floors, at, floors => ({ ...slide, floors }));
    }
    case 'spotlight': return splitNotes(slide.highlights, highlights => ({ ...slide, highlights }));
    case 'chart-insight': return splitNotes(slide.insights, insights => ({ ...slide, insights }));
    case 'cost-waterfall': return splitNotes(slide.actions, actions => ({ ...slide, actions }));
    case 'positioning-matrix':
    case 'location-schematic':
      return splitNotes(slide.insights, insights => ({ ...slide, insights }));
    default: return null;
  }
}

function improvingSplit(deck: PitchDeck, slide: PitchSlide, index: number, original = pageOverflow(deck, slide, index)): SlidePair | null {
  if (!original) return null;
  const pages = proposedSplit(slide);
  if (!pages) return null;
  const [first, next] = pages;
  const second = continuationPage(next, deck);
  return pageOverflow(deck, first, index) + pageOverflow(deck, second, index + 1) < original ? [first, second] : null;
}

function continuationPage(slide: PitchSlide, deck: PitchDeck): PitchSlide {
  const suffix = pitchCopy(deck.language, '（续）', ' (continued)');
  const title = slide.title.endsWith(suffix) ? slide.title : slide.title + suffix;
  return { ...slide, id: `${slide.id}-cont`, title, speakerNotes: undefined };
}

function uniqueContinuationId(id: string, used: Set<string>) {
  let next = id;
  while (used.has(next)) next += '-2';
  return next;
}

export function paginatePitchTimelines(deck: PitchDeck, eligible?: ReadonlySet<string>, measure = estimatePitchTextWidth): PitchDeck {
  const ids = new Set(deck.slides.map(({ id }) => id));
  let changed = false;
  function splitTimeline(slide: PitchSlide, index: number): PitchSlide[] {
    if (slide.kind !== 'timeline') return [slide];
    const overflow = layoutPitchPage(deck, slide, index).marks.some(mark => mark.kind === 'text' && mark.minSize !== undefined
      && !fitCompletePitchText(mark.text, mark.box.w - .1, mark.box.h, mark.size, measure, mark.balanced, mark.minSize).fits);
    if (!overflow) return [slide];

    let pair = proposedSplit(slide);
    if (!pair) {
      const [milestone] = slide.milestones;
      const runs = pitchTextRuns(milestone.body);
      const text = runs.map(run => run.text).join('');
      const glyphs = Array.from(text);
      if (glyphs.length < 2) return [slide];
      const middle = glyphs.slice(0, Math.ceil(glyphs.length / 2)).join('').length;
      const bodies = [slicePitchRuns(runs, 0, middle), slicePitchRuns(runs, middle)];
      pair = [{ ...slide, milestones: [{ ...milestone, body: encodePitchRuns(bodies[0]) }] },
        { ...slide, milestones: [{ ...milestone, body: encodePitchRuns(bodies[1]) }] }];
    }
    const next = continuationPage(pair[1], deck);
    const id = uniqueContinuationId(next.id, ids);
    ids.add(id);
    changed = true;
    return [...splitTimeline(pair[0], index), ...splitTimeline({ ...next, id }, index + 1)];
  }
  const slides = deck.slides.flatMap((slide, index) => eligible && !eligible.has(slide.id) ? [slide] : splitTimeline(slide, index));
  return changed ? { ...deck, slides } : deck;
}

export function splitPitchDeckPage(deck: PitchDeck, slideId: string, allowFittingPage = false): PitchDeck {
  const index = deck.slides.findIndex(slide => slide.id === slideId);
  if (index < 0) return deck;
  const pair = improvingSplit(deck, deck.slides[index], index) ?? (allowFittingPage ? proposedSplit(deck.slides[index]) : null);
  if (!pair) return deck;
  const [first, next] = pair;
  const second = next.id === slideId ? continuationPage(next, deck) : next;
  const id = uniqueContinuationId(second.id, new Set(deck.slides.map(slide => slide.id)));
  return { ...deck, slides: [...deck.slides.slice(0, index), first, { ...second, id }, ...deck.slides.slice(index + 1)] };
}

export function autoFixPitchDeck(deck: PitchDeck, onlySlideId?: string, options?: { preserveNumbers?: boolean }): { deck: PitchDeck; fixes: string[] } {
  const issues = auditPitchDeck(deck).filter(item => (!onlySlideId || item.slideId === onlySlideId)
    && !item.slideId.startsWith(PITCH_EVIDENCE_PAGE_ID) && (!options?.preserveNumbers || item.kind !== 'long-decimal'));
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
      const split = improvingSplit(deck, slide, i);
      if (split) {
        const [first, second] = split;
        const nextId = uniqueContinuationId(second.id, usedIds);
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

type TextFit = Pick<Extract<PitchMark, { kind: 'text' }>, 'text' | 'size' | 'box' | 'bold' | 'complete'>;
const fitProtected = new Set(['id', 'kind', 'variant', 'key', 'type', 'status', 'preferred', 'speakerNotes', 'stackingReference', 'chart', 'matrix', 'sourcePageIds', 'src', 'fallbackSrc', 'alt', 'fit']);
const oneLine = (text: string) => plainPitchText(text).replace(/\s+/g, ' ').trim();
const wordSegments = new Intl.Segmenter(undefined, { granularity: 'word' });
const unbrokenUrl = /^https?:\/\/\S{24,}$/i;

function fitLines(text: string, mark: TextFit) {
  const width = mark.box.w - (mark.bold ? .5 : .1);
  const measure = (line: string) => estimatePitchTextWidth(line, mark.size);
  return text.replace(/\r\n?/g, '\n').split('\n').flatMap(line => wrapPitchParagraph(line, width, measure));
}

function fitsGeneratedText(text: string, mark: TextFit, singleLine: boolean) {
  if (singleLine) return estimatePitchTextWidth(text, mark.size) <= mark.box.w - 1;
  const lines = Math.max(1, 1 + Math.floor((mark.box.h - mark.size * 1.21) / (mark.size * pitchTextLeading)));
  return fitLines(text, mark).length <= lines;
}

function tableTextOverflow(mark: TextFit) {
  const text = plainPitchText(mark.text);
  if (!text.trim()) return 0;
  const capacity = Math.max(0, 1 + Math.floor((mark.box.h - mark.size * 1.21 + 1e-6) / (mark.size * pitchTextLeading)));
  const width = mark.box.w - (mark.bold ? .5 : .1);
  const lines = fitLines(text, mark);
  return Math.max(0, lines.length - capacity, Number(lines.some(line => estimatePitchTextWidth(line, mark.size) > width)));
}

function generatedTextMarks(deck: PitchDeck, slide: PitchSlide, index: number) {
  const page = layoutPitchPage(deck, slide, index);
  const marks = page.marks.flatMap(mark => mark.kind === 'chart' && isAdvancedChart(mark.chart)
    ? layoutChartGraphic(mark.chart, mark.box, page, mark.showLegend) : [mark]);
  return marks.flatMap<TextFit>(mark => {
    if (mark.kind === 'text') return [mark];
    if (mark.kind !== 'table') return [];
    return tableTextMarks(mark).map(({ mark: cell }) => cell);
  });
}

function tableTextMarks(mark: Extract<PitchMark, { kind: 'table' }>) {
  // Use the PDF table's font, horizontal insets and minimum vertical padding.
  const rows = mark.showHeader ? [mark.columns.map(column => column.label), ...mark.rows] : mark.rows;
  const inset = mark.showHeader ? 8 : 4;
  const size = mark.showHeader ? pitchTypography.table : pitchTypography.caption;
  return rows.flatMap((cells, row) => cells.map((text, col) => {
    const bold = (mark.showHeader && row === 0) || (col === 0
      && Boolean(mark.highlightRows?.includes(row - Number(mark.showHeader))));
    const box = { ...mark.box, w: mark.columns[col].width - 2 * inset, h: mark.rowHeight - 2 + .1 };
    return { row, col, mark: { text, size, bold, box } };
  }));
}

function prefixCuts(text: string) {
  const safe = (end: number) => !/[$¥€£]\s*$/.test(text.slice(0, end))
    && !/^[\s,，]*(?:[.%％]|㎡|m²|m2|RMB\b|USD\b|(?:万|亿)?元|平方米|个?月|年|天|日)/i.test(text.slice(end))
    && !(/\d$/.test(text.slice(0, end)) && /^[,.\d]/.test(text.slice(end)));
  const sentenceEnds = /[。！？；;!?\n]+|(?<=[A-Za-z]{3})\.\s+(?=[A-Z][a-z])/gu;
  const sentences = [...text.matchAll(sentenceEnds)].map(match => match.index + match[0].length).filter(safe).reverse();
  const words = [...wordSegments.segment(text)].filter(({ isWordLike }) => isWordLike)
    .map(({ index, segment }) => index + segment.length).filter(safe).reverse();
  return { sentences, words };
}

const figureUnit = '(?:[%％‰]|(?:万|亿)?元(?:[/每](?:㎡|m²|平方米)(?:[/每](?:天|日|月|年))?)?|(?:万|亿)?(?:m²|㎡|平方米|平米)|个?月|年|天|日|万|亿|场|人|项|\\b(?:million|billion|months?|years?|days?|[KMB])\\b)';
const figurePattern = new RegExp([
  `(?:(?:人民币|[¥￥$€£]|\\b(?:RMB|CNY|USD|HKD|EUR|GBP)\\b)\\s*)?[-+−]?(?:\\p{Nd}{1,3}(?:[,，]\\p{Nd}{3})+|\\p{Nd}+)(?:[.．]\\p{Nd}+)?(?:(?:[-–—/]Q?|第|Q)\\p{Nd}{1,4})*(?:\\s*${figureUnit})?`,
  `[零〇一二两三四五六七八九十百千万亿]{2,}${figureUnit}`,
].join('|'), 'giu');

function visibleFigures(value: string) {
  return [...value.matchAll(figurePattern)].map(match => ({ text: match[0].trim(), start: match.index, end: match.index + match[0].length }));
}

function fittingCopy(value: string, text: string, fits: (text: string) => boolean): string | undefined {
  if (unbrokenUrl.test(text)) {
    const points = Array.from(text);
    let start = 1;
    let end = points.length - 1;
    while (start < end) {
      const middle = Math.ceil((start + end) / 2);
      if (fits(points.slice(0, middle).join('') + '…')) start = middle;
      else end = middle - 1;
    }
    const excerpt = points.slice(0, start).join('') + '…';
    if (fits(excerpt)) return excerpt;
  }
  const figures = visibleFigures(text);
  const keepsFigures = (candidate: string) => {
    const shown = visibleFigures(candidate).map(figure => figure.text);
    return figures.length === shown.length && figures.every(({ text }, i) => text === shown[i]);
  };
  const fitsFactually = (candidate: string) => keepsFigures(candidate) && fits(candidate);
  // Keep numerical conclusions even when they occur after a long setup. Whole clauses are
  // preferred because their labels, units, and qualifiers stay beside the value.
  function evidenceExcerpt(): string | undefined {
    if (!figures.length) return;
    const clauses = text.split(/[；;。！？]\s*|(?<=[A-Za-z])\.\s+(?=[A-Z])/u).filter(clause => visibleFigures(clause).length);
    const extract = clauses.join(' · ').trim();
    if (extract !== text && fitsFactually(extract)) return extract;
    const words = [...wordSegments.segment(text)].map(({ index }) => index);
    for (const context of [40, 24, 12]) {
      const selected: { start: number; end: number }[] = [];
      for (const { start, end } of figures) {
        const left = words.find(index => index >= start - context) ?? start;
        const right = words.find(index => index >= end + context) ?? text.length;
        const previous = selected.at(-1);
        if (previous && left <= previous.end) previous.end = right;
        else selected.push({ start: Math.min(start, left), end: right });
      }
      const snippets = selected.map(({ start, end }) => text.slice(start, end).trim());
      const next = snippets.join(' … ');
      if (next !== text && fitsFactually(next)) return next;
    }
  }

  const numeric = evidenceExcerpt();
  if (numeric) return numeric;
  const cuts = prefixCuts(text);
  const run = pitchTextRuns(value);
  const plain = plainPitchText(value);
  const toDisplay = (next: string) => {
    const prefix = next.replace(/…$/, '');
    return plain.startsWith(prefix) ? encodePitchRuns(slicePitchRuns(run, 0, prefix.length)) + next.slice(prefix.length) : next;
  };
  const pair = text.split(/\s+\/\s+/);
  if (pair.length === 2 && /\p{Script=Han}/u.test(pair[0]) && /[A-Za-z]/.test(pair[1])) {
    const [zh, en] = pair;
    const splitCuts = [prefixCuts(zh), prefixCuts(en)];
    for (const ratio of [.9, .75, .6, .45, .3, .2]) {
      const parts = [zh, en].map((part, index) => {
        const end = [...splitCuts[index].sentences, ...splitCuts[index].words].find(cut => cut <= part.length * ratio);
        return end ? `${part.slice(0, end).trimEnd().replace(/[。；;.]$/, '')}…` : part;
      });
      const next = parts.join(' / ');
      if (next !== text && fitsFactually(next)) return next;
    }
    return;
  }
  for (const end of cuts.sentences) {
    const next = text.slice(0, end).trimEnd().replace(/[。；;.]$/, '');
    if (next && fitsFactually(next)) return toDisplay(next);
  }
  for (const end of cuts.words) {
    const next = `${text.slice(0, end).trimEnd()}…`;
    if (next.length < text.length && fitsFactually(next)) return toDisplay(next);
  }
}

/** Compact new drafts with the shared canvas metrics, keeping complete excerpts in notes. */
export function fitGeneratedPitchDeck(deck: PitchDeck, eligible?: ReadonlySet<string>): PitchDeck {
  const paged = paginatePitchTimelines(deck, eligible);
  if (eligible && paged !== deck) {
    const originalIds = new Set(deck.slides.map(({ id }) => id));
    eligible = new Set([...eligible, ...paged.slides.flatMap(({ id }) => originalIds.has(id) ? [] : [id])]);
  }
  deck = paged;
  const issues = auditPitchDeck(deck);
  const photoFallback = new Set(issues.filter(issue => issue.kind === 'missing-photo' && issue.autoFixable).map(issue => issue.slideId));
  const comparisonFallback = new Set(issues.filter(issue => issue.kind === 'crowded-comparison').map(issue => issue.slideId));
  const slides = deck.slides.map((original, index) => {
    if (eligible && !eligible.has(original.id)) return original;
    let slide = original;
    if (photoFallback.has(slide.id)) {
      if (slide.kind === 'spotlight') slide = { ...slide, variant: 'data-only' };
      if (slide.kind === 'freeform') slide = { ...slide, variant: 'two-column-story' };
    }
    if (comparisonFallback.has(slide.id) && slide.kind === 'comparison') slide = { ...slide, variant: 'matrix-table' };
    const excerpts = new Set<string>();
    for (let pass = 0; pass < 3; pass++) {
      const marks = generatedTextMarks(deck, slide, index).filter(mark => {
        const text = plainPitchText(mark.text);
        return (!mark.complete || unbrokenUrl.test(text)) && !fitsGeneratedText(text, mark, unbrokenUrl.test(text));
      });
      if (!marks.length) break;
      let changed = false;
      function visit(value: unknown, key?: string): unknown {
        if (key && fitProtected.has(key)) return value;
        if (typeof value === 'string') {
          const text = oneLine(value);
          if (text.length < 8) return value;
          const matches = marks.map(mark => ({ mark, rendered: oneLine(mark.text) }))
            .filter(({ rendered }) => rendered === text || text.length >= 14 && rendered.includes(text));
          if (!matches.length) return value;
          const next = fittingCopy(value, text, candidate => matches.every(({ mark, rendered }) =>
            fitsGeneratedText(rendered.replace(text, () => candidate), mark, unbrokenUrl.test(rendered))));
          if (!next || next === value) return value;
          changed = true;
          if (![...excerpts].some(original => oneLine(original).startsWith(text.replace(/…$/, '')))) excerpts.add(value);
          return next;
        }
        if (Array.isArray(value)) return value.map(item => visit(item, key));
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([field, child]) => [field, visit(child, field)]));
        return value;
      }
      slide = visit(slide) as PitchSlide;
      if (!changed) break;
    }
    if (!excerpts.size) return slide;
    return { ...slide, speakerNotes: [slide.speakerNotes, pitchCopy(deck.language, '完整表述', 'Full wording'), ...excerpts].filter(Boolean).join('\n\n') };
  });
  return pitchDeckSchema.parse({ ...deck, slides });
}
