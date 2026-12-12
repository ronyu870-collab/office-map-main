import { z } from 'zod';
import { monographImageSlots } from './bid-pages';
import { layoutProjectedLocation } from './location-projection';
import { editPlainPitchText, encodePitchRuns, pitchTextRuns, plainPitchText, simplifyPitchSelection, slicePitchRuns } from './emphasis';
import { pitchCopy } from './locale';
import { pitchProtectedRanges, estimatePitchTextWidth, fitCompletePitchText, pitchTextLeading, wrapPitchParagraph } from './text-layout';
import { pitchCanvas, layoutPitchPage, pitchLocationGraphic, pitchStackingGraphicHeight, pitchTypography, type PitchMark } from './themes';
import { contiguousFloors, isAdvancedChart, layoutChartGraphic, stackingRowHeight, stackingSplitIndex } from './commercial-graphics';
import { isConsultingDiagramKind, pitchDeckSchema, pitchSlideSchema, pitchVariants, type PitchDeck, type PitchSlide } from './types';
import type { PitchLanguage } from './locale';
import { isPlausiblePitchImage, pitchImageProbeKey, pitchSlideImages } from './image-source';
import { isNonOfficePitchScenario } from './scenarios';
import { PITCH_EVIDENCE_PAGE_ID } from './evidence-contract';
import { isPinnedPitchSourcePage } from './source-replay';
import { compactFactLedger, type VerifiedFactLedger } from './fact-ledger';
import { publicPitchModelText } from './model-input';
import { groundedDocumentCopy } from './copy-guard';
import { hasSparsePitchBody, usesCompactPitchStory, visiblePitchCopy } from './document-copy';
import { isPitchContactHeader } from './intake';

export interface VisualAuditIssue {
  id: string;
  slideId: string;
  slideIndex: number;
  kind: 'text-wall' | 'missing-photo' | 'text-overflow' | 'crowded-comparison' | 'long-decimal' | 'sparse-body';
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

type TextMark = Extract<PitchMark, { kind: 'text' }>;

function textMarkOverflow(mark: TextMark) {
  const minSize = mark.minSize ?? Math.min(mark.size, 12);
  const resized = mark.complete && !unbrokenUrl.test(mark.text)
    ? fitCompletePitchText(mark.text, mark.box.w - (mark.bold ? .5 : .1), mark.box.h, mark.size, estimatePitchTextWidth, mark.balanced, mark.minSize)
    : undefined;
  return resized?.fits && resized.size >= minSize ? unbrokenOverflow(mark.text, mark.box.w, resized.size)
    : Math.max(resized && !resized.fits ? 1 : 0, textOverflow(mark.text, mark.box.w, mark.box.h, resized ? minSize : mark.size));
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
      add(`text:${markIndex}:${mark.box.x}:${mark.box.y}`, textMarkOverflow(mark));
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
        suggestion: '为完整数值与单位留出足够的版面宽度。',
        autoFixable: true,
      });
    }

    const overflowCount = pageOverflow(deck, slide, slideIndex);
    if (!overflowCount && wallItems(slide)) {
      issues.push({ id: slide.id + ':wall', slideId: slide.id, slideIndex, kind: 'text-wall',
        message: `第 ${pageNum} 页正文过长，投屏时难以扫读。`, suggestion: '先精炼要点，必要时拆成总览和细项。', autoFixable: !protectedVisualPage(slide) });
    }
    if (overflowCount > 0) {
      const fixable = !protectedVisualPage(slide) && (roomierPage(deck, slide, slideIndex) !== slide
        || measuredFields(deck, slide, slideIndex).some(({ path, original }) => path !== 'title' || removeVisualRepetition(original) !== original)
        || Boolean(splitItems(slide)?.filter(item => splitConclusions(item).length).length === 2));
      issues.push({
        id: `${slide.id}:text-overflow`,
        slideId: slide.id,
        slideIndex,
        kind: 'text-overflow',
        message: `第 ${pageNum} 页文字内容偏密，导出 PDF/PPT 时可能出现截断。`,
        suggestion: fixable ? '先调整版面，再压缩溢出的文字。' : '检查该页正文长度与图表标签。',
        autoFixable: fixable,
      });
    }
    if (!overflowCount && textOnlyDocumentScenarios(deck, slide)) {
      issues.push({
        id: `${slide.id}:sparse-body`, slideId: slide.id, slideIndex, kind: 'sparse-body',
        message: `第 ${pageNum} 页的条目适合按正文要点展示。`,
        suggestion: '切换到要点版式，让正文占据主要版面。',
        autoFixable: !protectedVisualPage(slide) && roomierPage(deck, slide, slideIndex) !== slide,
      });
    }
    if (!overflowCount && sparseBodyPage(slide) && !(slide.kind === 'freeform' && usesCompactPitchStory(slide))) {
      issues.push({
        id: `${slide.id}:sparse-body`, slideId: slide.id, slideIndex, kind: 'sparse-body',
        message: `第 ${pageNum} 页的正文较少，主要内容只占页面一小部分。`,
        suggestion: compactSparsePage(slide) !== slide ? '收拢正文与标题的阅读距离。' : '补充支撑结论的证据，或与相关页合并。',
        autoFixable: !protectedVisualPage(slide) && compactSparsePage(slide) !== slide,
      });
    }
  });
  return issues;
}

export function hasPitchVisualRegression(before: PitchDeck, after: PitchDeck) {
  const knownIssues = new Set(auditPitchDeck(before).map(issue => issue.id));
  const issues = auditPitchDeck(after);
  if (issues.some(issue => issue.kind !== 'sparse-body' && issue.kind !== 'text-wall' && !knownIssues.has(issue.id))) return true;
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

const areaUnit = '(?:㎡|m²|m2|sqm|平方米|平米|平方英尺|sq\\.?\\s*(?:ft|m)\\b|square\\s+(?:feet|foot|met(?:ers?|res?))\\b)';
const timeUnit = '(?:个?月|年|天|日|周|小时|分钟|mo(?:nths?)?\\b|years?\\b|yr\\b|days?\\b|weeks?\\b|hours?\\b)';
const rateDenominator = `(?:[ \\t]*[/／每][ \\t]*(?:${areaUnit}|${timeUnit}))`;
const rateUnit = `${rateDenominator}{0,2}`;
const figureUnit = `(?:个百分点|百分點|[%％‰]|(?:万|萬|亿|億|千)?元(?:人民币)?${rateUnit}|(?:美元|港元|欧元|英镑|RMB\\b|USD\\b|HKD\\b|EUR\\b|GBP\\b)${rateUnit}|(?:万|萬|亿|億)?${areaUnit}${rateUnit}|${rateDenominator}{1,2}|${timeUnit}|万|萬|亿|億|场|人|项|层|座|栋|个|次|份|公里|米|倍|折|\\b(?:per\\s*cent|percentage\\s+points?|(?:million|billion)(?:\\s+(?:RMB|USD|HKD|EUR|GBP))?|units?|floors?|storeys?|people|projects?|[KMB])\\b)`;
const countWord = '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion)';
const figurePattern = new RegExp([
  `\\b(?:Q[1-4][ \\t-]+\\p{Nd}{4}|\\p{Nd}{4}[ \\t-]+Q[1-4])\\b`,
  `\\b${countWord}(?:[ \\t-]+(?:and[ \\t]+)?${countWord})*[ \\t]+${figureUnit}`,
  `(?:百分之|千分之)?[零〇一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟]+${figureUnit}`,
  `(?:百分之|千分之)[零〇一二两三四五六七八九十百千万亿点]+`,
  `(?:(?:人民币|[¥￥$€£]|\\b(?:RMB|CNY|USD|HKD|EUR|GBP)\\b)[ \\t]*)?[-+−]?(?:\\p{Nd}{1,3}(?:[,，\\u00a0]\\p{Nd}{3})+|\\p{Nd}+)(?:[.．]\\p{Nd}+)?(?:(?:[-–—/]Q?|第|Q)\\p{Nd}{1,4})*(?:[ \\t]*${figureUnit})?`,
].join('|'), 'giu');

function visibleFigures(value: string) {
  return [...value.matchAll(figurePattern)].map(match => ({ text: match[0].trim(), start: match.index, end: match.index + match[0].length }));
}

export function preservesPitchFigures(original: string, replacement: string) {
  const figures = (value: string) => visibleFigures(plainPitchText(value)).map(({ text }) => text);
  const before = figures(original);
  const after = figures(replacement);
  return before.length === after.length && before.every((figure, index) => figure === after[index]);
}

type VisualItem = { heading: string; body: string };
type VisualField = { path: string; original: string; maxCharacters: number; maxLines: number };

export const pitchVisualCompressionResultSchema = z.strictObject({
  edits: z.array(z.strictObject({ path: z.string().max(160), text: z.string().trim().min(1).max(4000) })).max(24),
});

const pitchVisualTopicSchema = z.strictObject({ title: z.string().trim().min(1).max(100),
  indices: z.array(z.number().int().min(0).max(5)).min(1).max(6) });

const pitchVisualTopicsSchema = z.tuple([pitchVisualTopicSchema, pitchVisualTopicSchema]);
export const pitchVisualSplitResultSchema = z.strictObject({ groups: z.union([pitchVisualTopicsSchema, z.tuple([])]) });

export type PitchVisualCompressionWriter = (input: {
  targets: VisualField[]; factLedger: ReturnType<typeof compactFactLedger>; language?: PitchLanguage; signal?: AbortSignal;
}) => Promise<unknown>;

export type PitchVisualSplitWriter = (input: {
  title: string; items: (VisualItem & { index: number })[]; language?: PitchLanguage; signal?: AbortSignal;
}) => Promise<unknown>;

type VisualScope = { delivery?: boolean; eligible?: ReadonlySet<string>; protectedPageIds?: ReadonlySet<string> };
type VisualHealingOptions = VisualScope & {
  allowSplit?: boolean; write?: PitchVisualCompressionWriter; split?: PitchVisualSplitWriter; ledger?: VerifiedFactLedger;
  resolveLedger?: (slide: PitchSlide) => VerifiedFactLedger | undefined; signal?: AbortSignal;
  reservedPageIds?: ReadonlySet<string>;
};

function protectedVisualPage(slide: PitchSlide, protectedPageIds?: ReadonlySet<string>) {
  return slide.locked || !!slide.sourcePageIds?.length || isPinnedPitchSourcePage(slide) || protectedPageIds?.has(slide.id);
}

function visualBodyItems(slide: PitchSlide) {
  if (slide.kind === 'key-points') return slide.points;
  if (slide.kind === 'freeform' && !slide.images?.length && !slide.variant.startsWith('dark-quote')) return slide.sections;
}

function sparseBodyPage(slide: PitchSlide) {
  const items = visualBodyItems(slide);
  return !!items && hasSparsePitchBody(items);
}

function compactSparsePage(slide: PitchSlide): PitchSlide {
  if (slide.kind === 'freeform' && slide.variant === 'two-column-story') {
    const compact = { ...slide, variant: 'open-story' as const };
    if (usesCompactPitchStory(compact)) return compact;
  }
  return slide;
}

function visualAlternatives(slide: PitchSlide): readonly string[] {
  switch (slide.kind) {
    case 'freeform': return ['open-story', 'two-column-story', ...(slide.images?.length ? ['photo-notes', 'gallery-strip'] : [])];
    case 'comparison': return slide.options.some(option => option.score !== undefined) ? [] : ['matrix-table', 'matrix-transposed'];
    case 'spotlight': return slide.image ? ['photo-left', 'photo-top', 'banner-trio'] : ['data-only'];
    case 'scenario-options': return slide.scenarios.every(item => item.benefits.length <= 1 && item.considerations.length <= 1) ? pitchVariants[slide.kind] : [];
    case 'chart-insight': return slide.metrics?.length ? [] : ['dual-split', 'wide-chart'];
    case 'key-points': case 'timeline': case 'mep-esg': case 'monograph-spread': return pitchVariants[slide.kind];
    default: return [];
  }
}

function textOnlyDocumentScenarios(deck: PitchDeck, slide: PitchSlide) {
  if (deck.scenario !== 'general-document' || slide.kind !== 'scenario-options' || slide.criteria?.length
    || slide.scenarios.some(item => item.recommended || visiblePitchCopy(item.metric) || visiblePitchCopy(item.timing)
      || [...item.benefits, ...item.considerations].some(visiblePitchCopy))) return;
  return slide.scenarios.map(({ name, headline }) => ({ heading: name, body: headline }));
}

function roomierPage(deck: PitchDeck, slide: PitchSlide, index: number) {
  const original = pageOverflow(deck, slide, index);
  const sparseScenarios = textOnlyDocumentScenarios(deck, slide);
  if (sparseScenarios) {
    const candidate = pitchSlideSchema.safeParse({ ...slide, kind: 'key-points', variant: 'anchor-split', points: sparseScenarios });
    if (candidate.success && pageOverflow(deck, candidate.data, index) <= original) return candidate.data;
  }
  const missingPhoto = slide.kind === 'spotlight' && !slide.image && slide.variant !== 'data-only'
    || slide.kind === 'freeform' && !slide.images?.length && ['gallery-strip', 'photo-notes'].includes(slide.variant);
  const crowded = slide.kind === 'comparison' && ['cards-2-3', 'score-cards'].includes(slide.variant)
    && !slide.rowHeading && !isNonOfficePitchScenario(deck.scenario) && (slide.options.length >= 4 || slide.columns.length >= 5);
  if (!original && !missingPhoto && !crowded) return slide;
  let best = slide;
  let score = original + Number(missingPhoto || crowded);
  for (const variant of visualAlternatives(slide)) {
    if (variant === slide.variant) continue;
    const candidate = pitchSlideSchema.safeParse({ ...slide, variant });
    if (!candidate.success) continue;
    const measured = pageOverflow(deck, candidate.data, index);
    if (measured < score) {
      score = measured;
      best = candidate.data;
    }
  }
  return best;
}

const writableVisualFields = new Set(['title', 'subtitle', 'heading', 'body', 'headline', 'recommendation', 'verdict', 'conclusion', 'takeaway', 'positioning', 'message', 'summary']);

type MeasuredField = VisualField & { value: string; contact: boolean };

function contactVisualHeading(heading: unknown) {
  return typeof heading === 'string' && isPitchContactHeader(plainPitchText(heading));
}

function editVisualField(slide: PitchSlide, path: string, text: string) {
  const keys = path.split('.');
  const copy = structuredClone(slide);
  type Fields = Record<string, unknown>;
  const parent = keys.slice(0, -1).reduce((fields, key) => fields[key] as Fields, copy as unknown as Fields);
  parent[keys.at(-1)!] = text;
  return copy;
}

function measuredFields(deck: PitchDeck, slide: PitchSlide, index: number, delivery = false): MeasuredField[] {
  const marks = layoutPitchPage(deck, slide, index).marks;
  const overflowing = marks.flatMap((mark, index) => mark.kind === 'text' && textMarkOverflow(mark) > 0 ? [{ index, mark }] : []);
  const results: MeasuredField[] = [];
  if (delivery) wallItems(slide)?.forEach((item, i) => {
    const original = plainPitchText(item.body);
    if (original.length >= 260) results.push({ path: (slide.kind === 'freeform' ? 'sections.' : 'points.') + i + '.body',
      value: item.body, original, maxCharacters: 158, maxLines: 5, contact: contactVisualHeading(item.heading) });
  });
  if (!overflowing.length) return results;
  const probe = '视觉排版核对字段';
  function visit(node: unknown, path: string[], contact = false) {
    const key = path.at(-1);
    if (key && fitProtected.has(key)) return;
    if (typeof node === 'string' && key && writableVisualFields.has(key)) {
      const original = plainPitchText(node);
      if (original.length < 10 || unbrokenUrl.test(original)) return;
      const candidates = overflowing.filter(({ mark }) => oneLine(mark.text).includes(oneLine(original)));
      if (!candidates.length) return;
      const field = path.join('.');
      // Resolve identical rendered strings back to the specific field that owns the mark.
      const inspected = layoutPitchPage(deck, editVisualField(slide, field, probe), index).marks;
      for (const { index: i, mark } of candidates) {
        const replacement = inspected[i];
        if (replacement?.kind !== 'text' || !plainPitchText(replacement.text).includes(probe)) continue;
        const size = mark.complete ? Math.min(mark.size, mark.minSize ?? 12) : mark.size;
        const maxLines = Math.max(0, 1 + Math.floor((mark.box.h - size * 1.21 + 1e-6) / (size * pitchTextLeading)));
        const affix = oneLine(mark.text).replace(oneLine(original), '');
        const capacity = maxLines * (mark.box.w - (mark.bold ? .5 : .1)) - estimatePitchTextWidth(affix, size);
        const maxCharacters = Math.min(original.length - 1, Math.floor(capacity / Math.max(1, estimatePitchTextWidth(original, size) / original.length)));
        if (maxLines && maxCharacters > 0) results.push({ path: field, value: node, original, maxLines, maxCharacters, contact });
      }
      return;
    }
    if (node && typeof node === 'object') {
      const contactHeading = contactVisualHeading((node as Partial<VisualItem>).heading);
      Object.entries(node).forEach(([child, value]) => visit(value, [...path, child], child === 'body' && contactHeading));
    }
  }
  visit(slide, []);
  const fields = new Map<string, MeasuredField>();
  for (const result of results) {
    if (result.maxCharacters < (fields.get(result.path)?.maxCharacters ?? Infinity)) fields.set(result.path, result);
  }
  return [...fields.values()];
}

const visualClauses = /(?<=[。！？；!?;])\s*|(?<=[A-Za-z]{3}\.)\s+(?=[A-Z])|\r?\n/u;

function removeVisualRepetition(value: string) {
  const clauses = simplifyPitchSelection(value).split(visualClauses);
  const used = new Set<string>();
  return clauses.filter(clause => {
    const key = clause.trim().replace(/[。！？；!?;.]+$/, '');
    if (!key || used.has(key)) return false;
    used.add(key);
    return true;
  }).join(/\p{Script=Han}/u.test(value) ? '' : ' ').trim();
}

function visualMeaning(value: string) {
  return removeVisualRepetition(value).normalize('NFKC').replace(/[。！？；!?;.]+$/, '').replace(/\s+/g, ' ').trim();
}

function visualCopyIsPublic(text: string, office: boolean) {
  const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();
  return normalize(publicPitchModelText(text, office)) === normalize(text);
}

function compressionClauses(value: string) {
  const quoted = /["“”「」『』《》]/u.test(value);
  const claims: string[] = [];
  const parts = value.normalize('NFKC').replace(/\r\n?/g, '\n')
    .split(/([。!?;]+|(?<=[A-Za-z]{3})\.(?=[ \t]+[A-Z])|\.$|\n)/u);
  for (let index = 0; index < parts.length; index += 2) {
    let clause = parts[index].trim().replace(/\s+/g, ' ');
    const punctuation = parts[index + 1] ?? '';
    const boundary = /^[。.]$/u.test(punctuation) ? '' : punctuation;
    if (!quoted) {
      // Only contract explicit grammatical constructions. Business nouns and
      // predicates stay in order alongside their scope, conditions and polarity.
      clause = clause
        .replace(/^(?:在这里)?(?:需要说明的是|需要指出的是|值得注意的是|有必要补充说明的是)[,:]\s*/u, '')
        .replace(/^(?:it is worth noting that|it is important to note that)\s+/iu, '')
        .replace(/(^|,\s*|并且?)(在|仅在|只在)([^,。;!?]{2,36}?)(之前|之后)(?=,|才|书面)/gu,
          (_, lead: string, frame: string, event: string, timing: string) => lead + (frame === '在' ? '' : frame) + event + (timing === '之前' ? '前' : '后'))
        .replace(/需要(?=在|对|将|把|复核|核对|确认|上传)/gu, '需')
        .replace(/才可以(?=在|安排|启动|使用|进场|提交|上传)/gu, '才可')
        .replace(/上传到/gu, '上传至')
        .replace(/(?:以书面(?:的)?(?:方式|形式)|采用书面形式)(?=通知|确认|同意|报送|回复)/gu, '书面')
        .replace(/进行(?=(?:复核|核对|检查|查收)(?:[,.:]|$))/gu, '')
        .replace(/(?<=,)并且(?=书面(?:通知|确认|同意|报送|回复))/gu, '并')
        .replace(/\bin the event that\b/giu, 'if')
        .replace(/\bprior to\b/giu, 'before')
        .replace(/\bfollowing the completion of\b/giu, 'after completion of')
        .replace(/\bby means of a written notice\b/giu, 'by written notice');
    }
    // Keep semicolons, line breaks and question marks attached to their
    // clauses. Duplicate independent sentences can collapse only in place.
    if (boundary || clause && clause !== claims.at(-1)) claims.push(clause + boundary);
  }
  return claims;
}

function preservesLedgerReferences(original: string, candidate: string, ledger: VerifiedFactLedger) {
  const references = new Set([...ledger.propertyNames, ...ledger.facts.flatMap(({ subject, period, relativeTo }) =>
    [subject, period, relativeTo?.left, relativeTo?.right].flatMap(text => text?.trim() ? [text.normalize('NFKC')] : []))]);
  const before = original.normalize('NFKC');
  const after = candidate.normalize('NFKC');
  return [...references].every(reference => before.includes(reference) === after.includes(reference));
}

function validateCompression(target: MeasuredField, candidate: string, ledger: VerifiedFactLedger | undefined, language?: PitchLanguage) {
  const { original, value, maxCharacters } = target;
  if (candidate === original || candidate.length > maxCharacters || !preservesPitchFigures(original, candidate)) return;
  const before = compressionClauses(original);
  const after = compressionClauses(candidate);
  if (!after.length || before.length !== after.length || before.some((clause, index) => clause !== after[index])) return;
  if (ledger && (!preservesLedgerReferences(original, candidate, ledger)
    || !groundedDocumentCopy(after.join('\n'), [original, ...before].join('\n'), language, { factLedger: ledger }))) return;
  return editPlainPitchText(value, candidate);
}

function applyVisualCompression(deck: PitchDeck, slide: PitchSlide, index: number, fields: MeasuredField[],
  edits: { path: string; text: string }[], ledger?: VerifiedFactLedger) {
  const byPath = new Map(fields.map(field => [field.path, field]));
  const received = new Set<string>();
  let next = slide;
  for (const { path, text } of edits) {
    const target = byPath.get(path);
    if (!target || received.has(path)) return slide;
    received.add(path);
    const candidate = validateCompression(target, text, ledger, deck.language);
    if (!candidate) return slide;
    next = editVisualField(next, path, candidate);
  }
  const checked = pitchSlideSchema.safeParse(next);
  if (!checked.success || next === slide) return slide;
  const before = new Map<string, number>();
  const after = new Map<string, number>();
  const original = pageOverflow(deck, slide, index, before);
  const measured = pageOverflow(deck, checked.data, index, after);
  return (measured < original || !measured && wallItems(slide) && !wallItems(checked.data)) && [...after].every(([slot, overflow]) => overflow <= (before.get(slot) ?? 0)) ? checked.data : slide;
}

function splitItems(slide: PitchSlide) {
  if (slide.sourceNote || /(?:（续）|\bcontinued\b|接上页)/i.test(slide.title)) return;
  const items = visualBodyItems(slide);
  return items && items.length >= 2 ? items : undefined;
}

function topicTitle(value: string) {
  return plainPitchText(value).trim().replace(/[。！？.!?]+$/, '');
}

function isConclusion(value: string) {
  if (value.length < 6 || value.length > 100 || /^(?:要点|优势|补充|继续|其余|下篇|续页|接上页|More|Continued|Part\b|Point\b)/i.test(value)) return false;
  return /(?:建议|优先|以.+为|先[查核定选确做看验谈]|应|安排|比较|推进|选择|保持|保留|降低|提升|转向|通过|采用|锁定|补齐|压缩|集中|留出|复核|核验|确认|纳入|交由|延期|改为|高于|低于|达[到标]|完成|不足|减少|增加|超过|改善|扩大|收窄|上升|下降|推迟|停用|统一|保障|决定)/u.test(value)
    || /\b(?:choose|prefer|prioriti[sz]e|maintain|keep|use|review|verify|reduce|increase|avoid|adopt|compare|confirm|focus|allocate|defer|retain|move|improve|protect|require[sd]?|remain[s]?|fell|rose|reached|improved|completed|cut|exceed[s]?|outperform[s]?|is|are|will|should)\b/i.test(value);
}

function splitConclusions(item: VisualItem) {
  const sentence = item.body.split(visualClauses, 1)[0];
  return [topicTitle(item.heading), topicTitle(sentence)].filter(isConclusion);
}

function topicSubstance(title: string) {
  return title.replace(/^(?:建议|优先|以|先|应当|应|安排|比较|推进|选择|保持|保留|降低|提升|采用|锁定|复核|核验|核对|确认|逐项|现场)+/u, '')
    .replace(/^(?:(?:choose|prefer|prioriti[sz]e|maintain|keep|use|review|verify|reduce|increase|adopt|compare|confirm|focus|retain|the)\s+)+/i, '')
    .normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
}

function sharedTopicEvidence(left: VisualItem[], right: VisualItem[]) {
  const body = ({ body }: VisualItem) => visualMeaning(plainPitchText(body)).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const a = left.map(body);
  const b = right.map(body);
  if (a.some(copy => copy && b.includes(copy))) return true;
  const shingles = (parts: string[]) => new Set(parts.flatMap(part => {
    const glyphs = Array.from(part);
    return glyphs.slice(2).map((_, index) => glyphs.slice(index, index + 3).join(''));
  }));
  const keys = shingles(a);
  const comparison = shingles(b);
  if (!keys.size || !comparison.size) return false;
  const common = [...keys].filter(key => comparison.has(key)).length;
  return common / Math.min(keys.size, comparison.size) >= .8;
}

function applySemanticSplit(deck: PitchDeck, slide: PitchSlide, index: number, items: VisualItem[],
  groups: z.infer<typeof pitchVisualTopicsSchema>): SlidePair | undefined {
  if (slide.kind !== 'freeform' && slide.kind !== 'key-points') return;
  const [first, second] = groups;
  const titles = groups.map(group => topicTitle(group.title));
  const all = groups.flatMap(group => group.indices);
  const subjects = titles.map(topicSubstance);
  if (subjects[0].includes(subjects[1]) || subjects[1].includes(subjects[0])
    || all.length !== items.length || all.some((itemIndex, offset) => itemIndex !== offset)
    || groups.some((group, i) => !splitConclusions(items[group.indices[0]]).includes(titles[i]))
    || sharedTopicEvidence(first.indices.map(i => items[i]), second.indices.map(i => items[i]))) return;
  const lead = (group: typeof first, title: string, preserve: boolean) => {
    const next = group.indices.map(i => items[i]);
    if (topicTitle(next[0].heading) === title) next[0] = { ...next[0], heading: '—' };
    else {
      const [sentence, ...rest] = next[0].body.split(visualClauses);
      if (topicTitle(sentence) === title && rest.length) {
        next[0] = { ...next[0], body: rest.join(/\p{Script=Han}/u.test(next[0].body) ? '' : ' ').trim() };
      }
    }
    const subtitle = preserve ? [...new Set([slide.title, slide.subtitle].filter((copy): copy is string => !!copy && topicTitle(copy) !== title))].join(' · ') || undefined : undefined;
    const base = { ...slide, title, subtitle, ...(preserve ? {} : { speakerNotes: undefined }) };
    return slide.kind === 'freeform' ? { ...base, kind: 'freeform' as const, sections: next, variant: 'open-story' as const }
      : { ...base, kind: 'key-points' as const, points: next, variant: 'structured-grid' as const };
  };
  const pages: SlidePair = [roomierPage(deck, lead(first, titles[0], true), index), roomierPage(deck, lead(second, titles[1], false), index + 1)];
  if (pages.some((page, offset) => sparseBodyPage(page) || pageOverflow(deck, page, index + offset))) return;
  return pages;
}

function fallbackVisualCompression(deck: PitchDeck, slide: PitchSlide, index: number, fields: MeasuredField[]) {
  const edits = fields.flatMap(({ path, original, maxCharacters }) => {
    const text = removeVisualRepetition(original);
    return text !== original && text.length <= maxCharacters && preservesPitchFigures(original, text) ? [{ path, text }] : [];
  });
  return applyVisualCompression(deck, slide, index, fields, edits);
}

function scopedVisualSlide(slide: PitchSlide, scope: VisualScope) {
  return (!scope.eligible || scope.eligible.has(slide.id)) && !protectedVisualPage(slide, scope.protectedPageIds);
}

function reflowVisualSlide(deck: PitchDeck, original: PitchSlide, index: number) {
  const slide = roomierPage(deck, original, index);
  if (!sparseBodyPage(slide) || pageOverflow(deck, slide, index)) return slide;
  const compact = compactSparsePage(slide);
  return compact !== slide && !pageOverflow(deck, compact, index) ? compact : slide;
}

function acceptedVisualPage(deck: PitchDeck, original: PitchSlide, candidate: PitchSlide, index: number) {
  // Overflowing slot geometry is only comparable within one layout. Keep a
  // roomier variant while trying repairs, then discard it if it still overflows.
  return candidate.variant !== original.variant && pageOverflow(deck, candidate, index) ? original : candidate;
}

// A paragraph can technically fit at minimum size and still be unreadable in a meeting.
function wallItems(slide: PitchSlide) {
  const items = visualBodyItems(slide);
  return items?.some(item => plainPitchText(item.body).length >= 260) ? items : undefined;
}

function retainOriginal(original: PitchSlide, slide: PitchSlide, fields: MeasuredField[]) {
  if (slide === original || !fields.length) return slide;
  const copy = fields.map(field => field.original).join('\n');
  if (slide.speakerNotes?.includes(copy)) return slide;
  return { ...slide, speakerNotes: [original.speakerNotes, copy].filter(Boolean).join('\n\n') };
}

function deliveryParts(text: string) {
  const plain = plainPitchText(text);
  const protectedRanges = [...visibleFigures(plain), ...pitchProtectedRanges(plain)];
  const runs = pitchTextRuns(text);
  const parts: string[] = [];
  let start = 0;
  while (start < plain.length) {
    let end = plain.length;
    if (end - start > 168) {
      const window = plain.slice(start, start + 155);
      const boundary = [...window.matchAll(/[。；！？!?;]|[.](?=\s)/gu)].at(-1)
        ?? [...window.matchAll(/[，、,\s]/gu)].at(-1);
      end = start + (boundary && boundary.index > 55 ? boundary.index + 1 : window.length);
      const range = protectedRanges.find(r => r.start < end && end < r.end);
      if (range) end = range.start > start ? range.start : range.end;
      if (/[\uDC00-\uDFFF]/.test(plain[end] ?? '')) end--;
    }
    if (end <= start) return [];
    parts.push(encodePitchRuns(slicePitchRuns(runs, start, end)));
    start = end;
    if (parts.length > 120) return [];
  }
  return parts;
}

// Isolate pagination to explicit delivery repair. Generation has its own page-count contract.
function deliverySplit(deck: PitchDeck, slide: PitchSlide, original: PitchSlide, index: number, used: Set<string>) {
  const items = visualBodyItems(slide);
  if (!items || (!wallItems(slide) && !pageOverflow(deck, slide, index))) return;
  if (slide.kind === 'key-points' && slide.image) return;
  const pieces = items.flatMap(item => deliveryParts(item.body).map((body, i) => ({
    ...item, heading: i ? pitchCopy(deck.language, '细项', 'Details') : item.heading, body,
  })));
  if (pieces.length < 2 || pieces.length > 120) return;
  const before = items.map(item => plainPitchText(item.body)).join('');
  if (pieces.map(item => plainPitchText(item.body)).join('') !== before ||
    !preservesPitchFigures(before, pieces.map(item => plainPitchText(item.body)).join('\n'))) return;
  const backup = visualBodyItems(original)?.map(item => [item.heading, item.body].join('\n')).join('\n');
  const result: PitchSlide[] = [];
  for (let at = 0; at < pieces.length;) {
    const first = !at;
    const id = first ? original.id : uniqueContinuationId(original.id + '-detail', used);
    const title = first ? slide.title : slide.title + pitchCopy(deck.language, ' · 细项', ' · Details');
    let count = Math.min(first ? 1 : 3, pieces.length - at);
    let chosen: PitchSlide | undefined;
    for (; count; count--) {
      const group = pieces.slice(at, at + count);
      const parsed = pitchSlideSchema.safeParse({ ...slide, id, title, subtitle: first ? slide.subtitle : undefined,
        speakerNotes: first ? [original.speakerNotes, backup].filter(Boolean).join('\n\n') : undefined,
        ...(slide.kind === 'freeform' ? { sections: group, variant: 'open-story' } : { points: group, variant: 'numbered-brief' }) });
      if (parsed.success && !pageOverflow(deck, parsed.data, index + result.length)) { chosen = parsed.data; break; }
    }
    if (!chosen) return;
    result.push(chosen);
    used.add(id);
    at += count;
  }
  return result;
}

// Only promote headings explicitly supplied by the author. Never infer a KPI from an unrelated number.
function deliveryColumns(deck: PitchDeck, slide: PitchSlide, original: PitchSlide, index: number) {
  const source = wallItems(original);
  const items = visualBodyItems(slide);
  if (source?.length !== 1 || items?.length !== 1 || (slide.kind === 'key-points' && slide.image)) return;
  const [{ body, heading }] = items;
  if (slide.subtitle && heading !== slide.title && heading !== slide.subtitle) return;
  const parts = body.split(/(?<=[。；！？])\s*|\n+/u).filter(Boolean);
  if (parts.length !== 3) return;
  const points = parts.flatMap(part => {
    const match = /^([^：:\n]{1,18})[：:]\s*(.+)$/u.exec(part);
    return match ? [{ heading: match[1], body: match[2] }] : [];
  });
  if (points.length !== 3 || !preservesPitchFigures(source[0].body, points.map(p => p.heading + '：' + p.body).join('\n'))) return;
  const backup = [source[0].heading, source[0].body].join('\n');
  const parsed = pitchSlideSchema.safeParse({ ...slide, kind: 'key-points', variant: 'open-columns',
    subtitle: slide.subtitle ?? (heading === slide.title ? undefined : heading), points,
    speakerNotes: [original.speakerNotes, backup].filter(Boolean).join('\n\n') });
  if (parsed.success && !pageOverflow(deck, parsed.data, index) && !pitchGeometryRisks(deck, parsed.data, index).length) return parsed.data;
}

function finishDelivery(deck: PitchDeck, pages: PitchSlide[], fixes: string[], options: VisualScope) {
  if (!options.delivery || deck.privateBrief || deck.modelWithheld) return { deck: fixes.length ? { ...deck, slides: pages } : deck, fixes };
  const used = new Set(pages.map(page => page.id));
  const slides: PitchSlide[] = [];
  const deferred: PitchSlide[] = [];
  const fixed = deck.slides.findLastIndex(page => protectedVisualPage(page, options.protectedPageIds));
  const originals = new Map(deck.slides.map((page, index) => [page.id, { page, index }]));
  let total = pages.length;
  for (const slide of pages) {
    const source = originals.get(slide.id);
    const eligible = source && scopedVisualSlide(slide, options);
    const columns = eligible && deliveryColumns(deck, slide, source.page, source.index);
    const parts = eligible && !columns && deliverySplit(deck, slide, source.page, source.index, used);
    if (source && columns) {
      slides.push(columns);
      fixes.push(pitchCopy(deck.language, `第 ${source.index + 1} 页按原有标题整理为三列，原文已存入备注`,
        `Slide ${source.index + 1} organized into three columns. Original saved in notes.`));
    } else if (source && parts && total + parts.length - 1 <= 120) {
      total += parts.length - 1;
      slides.push(parts[0]);
      (source.index < fixed ? deferred : slides).push(...parts.slice(1));
      fixes.push(pitchCopy(deck.language, `第 ${source.index + 1} 页拆为总览和 ${parts.length - 1} 页细项，原文已存入备注`,
        `Slide ${source.index + 1} split into an overview and ${parts.length - 1} detail slides. Original saved in notes.`));
    } else slides.push(slide);
    if (source?.index === fixed) slides.push(...deferred);
  }
  return { deck: fixes.length ? { ...deck, slides } : deck, fixes };
}

export function healPitchDeckSync(deck: PitchDeck, options: VisualScope = {}): { deck: PitchDeck; fixes: string[] } {
  const fixes: string[] = [];
  const slides = deck.slides.map((original, index) => {
    if (!scopedVisualSlide(original, options)) return original;
    const reflowed = reflowVisualSlide(deck, original, index);
    const fields = measuredFields(deck, reflowed, index, options.delivery);
    const compressed = fallbackVisualCompression(deck, reflowed, index, fields);
    const slide = acceptedVisualPage(deck, original, compressed, index);
    if (slide !== original) fixes.push(pitchCopy(deck.language, `第 ${index + 1} 页已调整排版`, `Adjusted layout on page ${index + 1}`));
    return slide === compressed && compressed !== reflowed ? retainOriginal(reflowed, slide, fields) : slide;
  });
  return finishDelivery(deck, slides, fixes, options);
}

export async function healPitchDeck(deck: PitchDeck, options: VisualHealingOptions = {}): Promise<{ deck: PitchDeck; fixes: string[] }> {
  const fixes: string[] = [];
  const slides: PitchSlide[] = [];
  const usedIds = new Set([...deck.slides.map(slide => slide.id), ...options.reservedPageIds ?? []]);
  const { signal } = options;
  const modelAllowed = !deck.modelWithheld && !deck.privateBrief;
  const write = modelAllowed && options.write;
  const split = modelAllowed && options.split;
  for (const [index, original] of deck.slides.entries()) {
    signal?.throwIfAborted();
    if (!scopedVisualSlide(original, options)) {
      slides.push(original);
      continue;
    }
    const position = slides.length;
    const reflowed = reflowVisualSlide(deck, original, position);
    const layoutFix = pitchCopy(deck.language, `第 ${index + 1} 页已调整排版`, `Adjusted layout on page ${index + 1}`);
    if (!pageOverflow(deck, reflowed, position) && !(options.delivery && wallItems(reflowed))) {
      if (reflowed !== original) fixes.push(layoutFix);
      slides.push(reflowed);
      continue;
    }
    const fields = measuredFields(deck, reflowed, position, options.delivery);
    const ledger = write || split ? options.resolveLedger?.(reflowed) ?? options.ledger : undefined;
    const office = ledger?.office ?? !isNonOfficePitchScenario(deck.scenario);
    const publicFields = write ? fields.filter(field => !field.contact && visualCopyIsPublic(field.original, office)).slice(0, 24) : [];
    let slide = reflowed;
    if (write && publicFields.length) {
      try {
        const visibleFacts = new Map((ledger ? compactFactLedger(ledger) : []).filter(fact => publicFields.some(({ original }) =>
          original.includes(fact.value) || Boolean(fact.subject && original.includes(fact.subject)))).slice(0, 50).map(fact => [fact.id, fact]));
        const targets = publicFields.map(({ path, original, maxCharacters, maxLines }) => ({ path, original, maxCharacters, maxLines }));
        const response = pitchVisualCompressionResultSchema.safeParse(await write({ targets, factLedger: [...visibleFacts.values()], language: deck.language, signal }));
        if (response.success) slide = applyVisualCompression(deck, reflowed, position, publicFields, response.data.edits, ledger);
      } catch {
        signal?.throwIfAborted();
      }
    }
    if (slide === reflowed) slide = fallbackVisualCompression(deck, reflowed, position, fields);
    if (slide !== reflowed) slide = retainOriginal(reflowed, slide, fields);
    const items = split && !options.delivery && options.allowSplit !== false && deck.slides.length + slides.length - index < 120
      && pageOverflow(deck, slide, position) > 0 && splitItems(slide);
    if (split && items && visualCopyIsPublic(slide.title, office)
      && items.every(({ heading, body }) => !contactVisualHeading(heading) && visualCopyIsPublic(heading, office) && visualCopyIsPublic(body, office))) {
      const possible = items.map(splitConclusions);
      if (possible[0].length && possible.slice(1).some(titles => titles.length)) try {
        const response = pitchVisualSplitResultSchema.safeParse(await split({ title: slide.title,
          items: items.map((item, index) => ({ ...item, index })), language: deck.language, signal }));
        const pair = response.success && response.data.groups.length === 2
          && applySemanticSplit(deck, slide, position, items, response.data.groups);
        if (pair) {
          const id = uniqueContinuationId(`${slide.id}-topic`, usedIds);
          usedIds.add(id);
          slides.push(pair[0], { ...pair[1], id });
          fixes.push(pitchCopy(deck.language, `第 ${index + 1} 页已按两项独立结论拆页`, `Separated two conclusions on page ${index + 1}`));
          continue;
        }
      } catch {
        signal?.throwIfAborted();
      }
    }
    const accepted = acceptedVisualPage(deck, original, slide, position);
    if (accepted !== original) {
      if (reflowed !== original) fixes.push(layoutFix);
      if (accepted !== reflowed) fixes.push(pitchCopy(deck.language, `第 ${index + 1} 页已精简溢出的文字`, `Tightened overflowing copy on page ${index + 1}`));
    }
    slides.push(accepted);
  }
  signal?.throwIfAborted();
  return finishDelivery(deck, slides, fixes, options);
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
export function fitGeneratedPitchDeck(deck: PitchDeck, eligible?: ReadonlySet<string>,
  options?: { sourceFormattingOnly?: boolean; allowPagination?: boolean }): PitchDeck {
  const paged = options?.allowPagination === false ? deck : paginatePitchTimelines(deck, eligible);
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
        if (options?.sourceFormattingOnly && !unbrokenUrl.test(text)) return false;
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

/** Compare occupied lines rather than decorative layers or overlapping text-box padding. */
export function pitchGeometryRisks(deck: PitchDeck, slide: PitchSlide, index: number) {
  const page = layoutPitchPage(deck, slide, index);
  const marks = page.marks.flatMap(mark => mark.kind === 'chart' && isAdvancedChart(mark.chart)
    ? layoutChartGraphic(mark.chart, mark.box, page, mark.showLegend) : [mark]);
  const risks = new Set<string>();
  const lines: { x: number; y: number; w: number; h: number }[] = [];
  const outside = (x: number, y: number) => !Number.isFinite(x + y) || x < -0.5 || y < -0.5 ||
    x > pitchCanvas.width + .5 || y > pitchCanvas.height + .5;
  for (const mark of marks) {
    if (mark.kind === 'polygon' || mark.kind === 'line') {
      const points = mark.kind === 'polygon' ? mark.points : [{ x: mark.x1, y: mark.y1 }, { x: mark.x2, y: mark.y2 }];
      if (points.some(point => outside(point.x, point.y))) risks.add('图形超出页面');
      continue;
    }
    const { box } = mark;
    if (box.w <= 0 || box.h <= 0 || outside(box.x, box.y) || outside(box.x + box.w, box.y + box.h)) risks.add('元素超出页面或尺寸为空');
    if (mark.kind === 'table' && tableTextMarks(mark).some(cell => tableTextOverflow(cell.mark))) risks.add('表格单元格过窄');
    if (mark.kind !== 'text' || !mark.text.trim()) continue;
    const fit = fitCompletePitchText(mark.text, box.w - (mark.bold ? .5 : .1), box.h, mark.size,
      estimatePitchTextWidth, mark.balanced, mark.complete ? mark.minSize ?? 12 : mark.size);
    if (!fit.fits) risks.add('文字可能截断');
    if (fit.lines.length > 1 && /^\p{Script=Han}$/u.test(fit.lines.at(-1)!.trim()) && !mark.text.includes('\n')) risks.add('末行仅有一个汉字');
    fit.lines.forEach((value, row) => {
      const w = estimatePitchTextWidth(value, fit.size);
      const x = box.x + (mark.align === 'center' ? (box.w - w) / 2 : mark.align === 'right' ? box.w - w : 0);
      const y = box.y + row * fit.size * pitchTextLeading;
      const h = fit.size;
      if (lines.some(b => Math.min(x + w, b.x + b.w) - Math.max(x, b.x) > 2 &&
        Math.min(y + h, b.y + b.h) - Math.max(y, b.y) > 2)) risks.add('文字行重叠');
      lines.push({ x, y, w, h });
    });
  }
  return [...risks];
}
