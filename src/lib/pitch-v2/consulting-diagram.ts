import { pitchCopy, type PitchLanguage } from './locale';
import type { PitchBox, PitchMark, PitchPage } from './themes';
import { estimatePitchTextWidth, fitCompletePitchText } from './text-layout';
import { type ConsultingDiagramKind, type ConsultingDiagramSlide } from './types';

type NodeField = { index: number; field: 'heading' | 'body' | 'period' | 'output' };
type AxisField = { axis: 'x' | 'y' };
export type DiagramField = NodeField | AxisField;
export type DiagramMark = Extract<PitchMark, { kind: 'text' | 'line' | 'surface' | 'polygon' }> & { field?: DiagramField };
export const diagramBodySize = 17;
export const diagramBox: PitchBox = { x: 48, y: 136, w: 864, h: 300 };

export const consultingDiagramGuidance = {
  'process-flow': 'diagram.nodes 3–6 项；按先后排列，原文中的周期放 period，交付物放 output。method-cycle 仅用于末步反馈到首步的方法论。',
  'funnel-stages': 'diagram.nodes 2–5 项，由总体到子集；定量时 diagram.measure={label,unit,values}，以同一数据集原值逐项对应，数值须非负且逐层递减或持平。',
  'matrix-2x2': 'diagram.axes={x,y} 从内容提炼两项有证据的判断维度，无需原文提供轴标签。focusIndex 指向原文首选。从低到高，diagram.nodes 恰好 4 项，顺序左上、右上、左下、右下。',
  'layered-architecture': 'diagram.nodes 2–5 项，自顶向下组织治理、HR 或技术层级，body 写核心职责，output 写原文中的机制、SLA 或交付。',
  'pros-cons-split': 'diagram.nodes 恰好 2 项，分别写收益与代价，或用户明确要求比较的两面。',
} satisfies Record<ConsultingDiagramKind, string>;

export function diagramMeasureValue(value: number, unit: string) {
  return value.toLocaleString('en-US', { maximumFractionDigits: 8 }) + (unit === '%' ? unit : ` ${unit}`);
}

export function layoutConsultingDiagram(slide: ConsultingDiagramSlide, { palette, highlightSoft, language }: Pick<PitchPage, 'palette' | 'highlightSoft' | 'language'>) {
  const { nodes, focusIndex } = slide.diagram;
  const box = { ...diagramBox, h: 326 };
  const { x, y, w, h } = box;
  const { ink, secondary, accent, line } = palette;
  const marks: DiagramMark[] = [];
  const size = diagramBodySize;
  function write(text: string, box: PitchBox, opts: { bold?: boolean; align?: 'left' | 'center' | 'right'; field?: DiagramField; color?: string; preferred?: number; outline?: string } = {}) {
    const { bold = false, align = 'left', field, color = ink } = opts;
    const preferred = opts.preferred ?? size;
    const fitted = fitCompletePitchText(text, box.w - 1, box.h, preferred, estimatePitchTextWidth, false, Math.min(15, preferred));
    marks.push({ kind: 'text', text, box, size: fitted.size, minSize: fitted.size, complete: true, color, bold, align, field, outline: opts.outline });
  }
  function rule(x1: number, y1: number, x2: number, y2: number, color = line, thickness = 1) {
    marks.push({ kind: 'line', x1, y1, x2, y2, color, thickness });
  }
  function surface(box: PitchBox, color: string, shape: 'rectangle' | 'circle' = 'rectangle') {
    marks.push({ kind: 'surface', box, color, shape });
  }
  function content(index: number, box: PitchBox, headingHeight: number, bodyGap = 6) {
    const { heading, body } = nodes[index];
    write(heading, { ...box, h: headingHeight }, { bold: true, field: { index, field: 'heading' } });
    write(body, { ...box, y: box.y + headingHeight + bodyGap, h: box.h - headingHeight - bodyGap },
      { color: secondary, field: { index, field: 'body' } });
  }

  switch (slide.kind) {
    case 'process-flow': {
      const cycle = slide.variant === 'method-cycle';
      const columns = cycle ? Math.ceil(nodes.length / 2) : nodes.length;
      const gap = cycle ? 30 : 8;
      const column = (w - gap * (columns - 1) - (cycle ? 48 : 0)) / columns;
      const row = cycle ? 143 : h;
      nodes.forEach((node, index) => {
        const lower = cycle && index >= columns;
        const col = lower ? columns - 1 - (index - columns) : index;
        const left = col === columns - 1 ? x + w - (cycle ? 24 : 0) - column : x + (cycle ? 24 : 0) + col * (column + gap);
        const top = lower ? y + h - row : y;
        const fill = index === (focusIndex ?? 0) ? accent : ink;
        const cap = cycle ? 42 : node.period ? 88 : 64;
        const tip = 12;
        const arrow = [{ x: left, y: top }, { x: left + column - tip, y: top },
          { x: left + column, y: top + cap / 2 }, { x: left + column - tip, y: top + cap },
          { x: left, y: top + cap }, { x: left + tip, y: top + cap / 2 }];
        marks.push({ kind: 'polygon', preset: 'chevron', inset: tip, flipH: lower, color: fill, points: lower ? arrow.map(point => ({ ...point, x: 2 * left + column - point.x })) : arrow });
        const inner = { x: left + tip + 4, w: column - 2 * tip - 8 };
        if (node.period) write(node.period, { ...inner, y: top + 5, h: 23 }, { color: palette.canvas, field: { index, field: 'period' }, preferred: 15 });
        const titleY = node.period ? 29 : 5;
        write(node.heading, { ...inner, y: top + titleY, h: cap - titleY - 3 }, { color: palette.canvas, bold: true, field: { index, field: 'heading' } });
        const bodyX = left + 4;
        if (!cycle) write(String((slide.diagram.startAt ?? 1) + index).padStart(2, '0'), { x: bodyX, y: top + cap + 12, w: column - 8, h: 48 },
          { preferred: 34, color: line, outline: index === (focusIndex ?? 0) ? accent : secondary });
        const bodyY = top + cap + (cycle ? 8 : 66);
        const end = top + row - (node.output ? cycle ? 42 : 69 : 4);
        write(node.body, { x: bodyX, y: bodyY, w: column - 8, h: end - bodyY }, { field: { index, field: 'body' } });
        if (node.output) {
          rule(bodyX, end + 3, left + column - 4, end + 3);
          write(node.output, { x: bodyX, y: end + 9, w: column - 8, h: top + row - end - 9 },
            { field: { index, field: 'output' }, color: accent, bold: true });
        }
      });
      if (cycle) {
        const upper = y + 21, lower = y + h - row + 21;
        for (const [edge, from, to, direction] of [[x + w - 6, upper, lower, -1], [x + 6, lower, upper, 1]]) {
          const end = direction > 0 ? x + 24 : x + w - 24;
          const fromX = direction > 0 && nodes.length % 2 ? x + 24 + column + gap : end;
          rule(fromX, from, edge, from, accent); rule(edge, from, edge, to, accent); rule(edge, to, end, to, accent);
          rule(end - 5 * direction, to - 4, end, to, accent); rule(end - 5 * direction, to + 4, end, to, accent);
        }
      }
      break;
    }
    case 'funnel-stages': {
      const { measure } = slide.diagram;
      const row = (h - (measure ? 26 : 8)) / nodes.length;
      const center = x + 166;
      const maxWidth = 304;
      const widths = nodes.map((_, i) => maxWidth * (1 - i * .13));
      for (const [index, node] of nodes.entries()) {
        const top = y + index * row + 3;
        const upper = widths[index], lower = upper - maxWidth * .115;
        const focus = index === (focusIndex ?? nodes.length - 1);
        marks.push({ kind: 'polygon', preset: 'trapezoid', inset: (upper - lower) / 2, flipV: true, color: focus ? accent : ink, points: [
          { x: center - upper / 2, y: top }, { x: center + upper / 2, y: top },
          { x: center + lower / 2, y: top + row - 8 }, { x: center - lower / 2, y: top + row - 8 },
        ] });
        const mid = top + (row - 8 - 24) / 2;
        if (measure) write(diagramMeasureValue(measure.values[index], measure.unit),
          { x: center - lower / 2 + 5, y: mid, w: lower - 10, h: 25 }, { bold: true, align: 'center', color: palette.canvas });
        if (index) rule(x + 340, top - 4, x + w, top - 4);
        write(node.heading, { x: x + 340, y: top + 1, w: w - 460, h: 24 }, { bold: true, field: { index, field: 'heading' } });
        if (measure && index && measure.values[index - 1] > 0) {
          const rate = Number((100 * measure.values[index] / measure.values[index - 1]).toFixed(1));
          write(pitchCopy(language, '转化率 ', 'Conversion ') + rate + '%', { x: x + w - 110, y: top + 1, w: 110, h: 24 }, { align: 'right', color: accent, bold: true });
        }
        write(node.body, { x: x + 340, y: top + 26, w: w - 340, h: row - 30 }, { color: secondary, field: { index, field: 'body' } });
      }
      if (measure) write(measure.label, { x, y: y + h - 25, w: 332, h: 24 }, { align: 'center', color: secondary });
      break;
    }
    case 'matrix-2x2': {
      const vertical = /^[\p{Script=Han}]{1,13}$/u.test(slide.diagram.axes.y);
      const grid = { x: x + 57, y: y + (vertical ? 3 : 31), w: w - 59, h: h - (vertical ? 43 : 77) };
      const midX = grid.x + grid.w / 2;
      const midY = grid.y + grid.h / 2;
      for (let index = 0; index < 4; index++) {
        const left = grid.x + (index % 2) * (grid.w / 2);
        const top = grid.y + Math.floor(index / 2) * (grid.h / 2);
        if (index === focusIndex) surface({ x: left, y: top, w: grid.w / 2, h: grid.h / 2 }, highlightSoft);
        const innerWidth = grid.w / 2 - 44;
        const headingHeight = estimatePitchTextWidth(nodes[index].heading, size) > innerWidth ? 43 : 22;
        content(index, { x: left + 22, y: top + 12, w: innerWidth, h: grid.h / 2 - 14 }, headingHeight);
      }
      rule(midX, grid.y, midX, grid.y + grid.h, secondary, .8);
      rule(grid.x, midY, grid.x + grid.w, midY, secondary, .8);
      rule(grid.x - 3, grid.y + grid.h, grid.x - 3, grid.y, secondary);
      rule(grid.x - 7, grid.y + 5, grid.x - 3, grid.y, secondary);
      rule(grid.x + 1, grid.y + 5, grid.x - 3, grid.y, secondary);
      const baseY = grid.y + grid.h + 4;
      rule(grid.x, baseY, grid.x + grid.w, baseY, secondary);
      rule(grid.x + grid.w - 5, baseY - 4, grid.x + grid.w, baseY, secondary);
      rule(grid.x + grid.w - 5, baseY + 4, grid.x + grid.w, baseY, secondary);
      write(vertical ? Array.from(slide.diagram.axes.y).join('\n') : slide.diagram.axes.y,
        vertical ? { x, y: grid.y + (grid.h - 22 * slide.diagram.axes.y.length) / 2, w: 35, h: 22 * slide.diagram.axes.y.length + 2 }
          : { x, y, w: 360, h: 26 }, { bold: true, field: { axis: 'y' } });
      write(slide.diagram.axes.x, { x: x + w - 360, y: baseY + 8, w: 360, h: 26 }, { bold: true, align: 'right', field: { axis: 'x' } });
      break;
    }
    case 'layered-architecture': {
      const row = h / nodes.length;
      const labelW = 194;
      const withOutput = nodes.some(node => node.output);
      for (const [index, node] of nodes.entries()) {
        const top = y + index * row;
        const shade = index === (focusIndex ?? 0) ? accent : ink;
        surface({ x, y: top + 3, w: labelW, h: row - 6 }, shade);
        write(node.heading, { x: x + 12, y: top + 10, w: labelW - 24, h: row - 18 },
          { color: palette.canvas, bold: true, field: { index, field: 'heading' } });
        write(node.body, { x: x + labelW + 20, y: top + 10, w: w - labelW - (withOutput ? 244 : 28), h: row - 18 },
          { field: { index, field: 'body' } });
        if (node.output) {
          surface({ x: x + w - 211, y: top + 3, w: 211, h: row - 6 }, highlightSoft);
          write(node.output, { x: x + w - 198, y: top + 10, w: 185, h: row - 18 }, { color: ink, field: { index, field: 'output' } });
        }
        if (index) rule(x, top, x + w, top);
      }
      break;
    }
    case 'pros-cons-split': {
      const column = w / 2 - 38;
      const top = y + 15;
      rule(x + w / 2, top, x + w / 2, y + h - 33, secondary, .85);
      for (let index = 0; index < 2; index++) {
        const left = index ? x + w / 2 + 38 : x;
        rule(left, top, left + column, top, index === (focusIndex ?? 0) ? accent : ink, 4);
        const output = nodes[index].output;
        content(index, { x: left, y: top + 19, w: column, h: h - (output ? 99 : 38) }, 42, 8);
        if (output) {
          rule(left, y + h - 58, left + column, y + h - 58);
          write(output, { x: left, y: y + h - 51, w: column, h: 48 }, { bold: true, field: { index, field: 'output' } });
        }
      }
      break;
    }
  }
  return { box, marks };
}

export function consultingDiagramPreview<K extends ConsultingDiagramKind>(kind: K, language?: PitchLanguage): Extract<ConsultingDiagramSlide, { kind: K }>;
export function consultingDiagramPreview(kind: ConsultingDiagramKind, language?: PitchLanguage): ConsultingDiagramSlide {
  const tr = (zh: string, en: string) => pitchCopy(language, zh, en);
  const node = (heading: string, body: string, name: string, copy: string) => ({ heading: tr(heading, name), body: tr(body, copy) });
  switch (kind) {
    case 'process-flow': return { id: 'layout-preview', title: tr('试点通过后再分批上线', 'Pilot before rolling out in waves'), kind, variant: 'stage-sequence',
      diagram: { nodes: [node('明确范围', '先选代表团队与高频任务', 'Scope the pilot', 'Select representative teams and frequent tasks'),
        node('小范围试点', '在真实流程中记录使用阻力', 'Run a pilot', 'Record friction in day-to-day work'),
        node('评估成效', '对照验收标准决定是否扩大', 'Review outcomes', 'Compare results to acceptance criteria'),
        node('分批上线', '每批保留支持与回退安排', 'Roll out in waves', 'Keep support and rollback options for each wave')], focusIndex: 2 } };
    case 'funnel-stages': return { id: 'layout-preview', title: tr('通过需求确认缩小机会范围', 'Qualify prospects before preparing a proposal'), kind, variant: 'stage-taper',
      diagram: { nodes: [node('接触', '记录来源和初始意向', 'Contact', 'Capture the source and initial interest'),
        node('确认需求', '核实采购条件和决策人', 'Qualify', 'Confirm purchasing criteria and decision makers'),
        node('提交方案', '用报价验证采购承诺', 'Submit proposals', 'Use offers to validate buying intent')], focusIndex: 1 } };
    case 'matrix-2x2': return { id: 'layout-preview', title: tr('优先投入低成本、高价值的工作', 'Start with high-value, low-effort work'), kind, variant: 'strategy-quadrants',
      diagram: { axes: { x: tr('实施成本', 'Delivery effort'), y: tr('业务价值', 'Business impact') },
        nodes: [node('立即推进', '指定负责人并安排交付', 'Start now', 'Assign ownership and schedule delivery'),
          node('分阶段投入', '先验证价值，再扩大范围', 'Stage investment', 'Establish the benefits before scaling'),
          node('机会性安排', '利用已有资源顺手完成', 'Use spare capacity', 'Deliver opportunistically with existing capacity'),
          node('暂缓', '记录重新评估的触发条件', 'Defer', 'Define when to reassess')], focusIndex: 0 } };
    case 'layered-architecture': return { id: 'layout-preview', title: tr('决策、协调和交付分层负责', 'Distribute decisions, coordination and delivery'), kind, variant: 'layer-stack',
      diagram: { nodes: [node('决策层', '确定目标、资源与重大变更', 'Direction', 'Set objectives, funding and major changes'),
        node('协调层', '处理跨团队依赖与风险', 'Coordination', 'Manage cross-team dependencies and risks'),
        node('交付层', '执行任务并报告进展', 'Delivery', 'Carry out work and report progress')], focusIndex: 1 } };
    case 'pros-cons-split': return { id: 'layout-preview', title: tr('集中交付更一致，也更依赖协调', 'Centralized delivery improves consistency and increases coordination'), kind, variant: 'paired-columns',
      diagram: { nodes: [node('收益', '统一交付标准，减少重复采购与重复培训', 'Benefits', 'Common delivery standards reduce duplicate procurement and training'),
        node('代价', '团队需要同步时间窗口，变更管理集中到同一个节点', 'Trade-offs', 'Teams must align schedules and coordinate changes through one owner')], focusIndex: 0 } };
  }
}
