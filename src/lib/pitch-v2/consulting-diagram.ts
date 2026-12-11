import { pitchCopy, type PitchLanguage } from './locale';
import type { PitchBox, PitchMark, PitchPage } from './themes';
import { estimatePitchTextWidth } from './text-layout';
import { type ConsultingDiagramKind, type ConsultingDiagramSlide } from './types';

type NodeField = { index: number; field: 'heading' | 'body' };
type AxisField = { axis: 'x' | 'y' };
export type DiagramField = NodeField | AxisField;
export type DiagramMark = Extract<PitchMark, { kind: 'text' | 'line' | 'surface' | 'polygon' }> & { field?: DiagramField };
export const diagramBodySize = 17;
export const diagramBox: PitchBox = { x: 48, y: 136, w: 864, h: 300 };

export const consultingDiagramGuidance = {
  'process-flow': 'diagram.nodes 2–5 项，按行动顺序排列。',
  'funnel-stages': 'diagram.nodes 2–5 项，由总体到子集；定量时 diagram.measure={label,unit,values}，以同一数据集原值逐项对应，数值须非负且逐层递减或持平。',
  'matrix-2x2': 'diagram.axes={x,y} 从低到高，diagram.nodes 恰好 4 项，顺序左上、右上、左下、右下。',
  'layered-architecture': 'diagram.nodes 2–4 项，从决策层排到执行层，每层说明其职责。',
  'pros-cons-split': 'diagram.nodes 恰好 2 项，分别写收益与代价，或用户明确要求比较的两面。',
} satisfies Record<ConsultingDiagramKind, string>;

export function diagramMeasureValue(value: number, unit: string) {
  return value.toLocaleString('en-US', { maximumFractionDigits: 8 }) + (unit === '%' ? unit : ` ${unit}`);
}

export function layoutConsultingDiagram(slide: ConsultingDiagramSlide, { palette, highlightSoft }: Pick<PitchPage, 'palette' | 'highlightSoft'>) {
  const { nodes, focusIndex } = slide.diagram;
  const denseFunnel = slide.kind === 'funnel-stages' && nodes.length === 5;
  const box = denseFunnel ? { ...diagramBox, h: diagramBox.h + 24 } : diagramBox;
  const { x, y, w, h } = box;
  const { ink, secondary, accent, line } = palette;
  const marks: DiagramMark[] = [];
  const size = denseFunnel ? 14 : diagramBodySize;
  function write(text: string, box: PitchBox, opts: { bold?: boolean; align?: 'left' | 'center' | 'right'; field?: DiagramField; color?: string } = {}) {
    const { bold = false, align = 'left', field, color = ink } = opts;
    marks.push({ kind: 'text', text, box, size, minSize: size, complete: true, color, bold, align, field });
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
      if (nodes.length === 5) {
        const row = h / nodes.length;
        rule(x + 8, y + 18, x + 8, y + (nodes.length - 1) * row + 18, secondary);
        nodes.forEach((node, index) => {
          const top = y + index * row;
          surface({ x: x + 3, y: top + 13, w: 10, h: 10 }, index === focusIndex ? accent : secondary, 'circle');
          if (index) rule(x + 31, top, x + w, top);
          write(node.heading, { x: x + 31, y: top + 6, w: 275, h: row - 9 },
            { bold: true, field: { index, field: 'heading' } });
          write(node.body, { x: x + 320, y: top + 6, w: w - 320, h: row - 9 },
            { color: secondary, field: { index, field: 'body' } });
        });
        break;
      }
      const gap = 28;
      const column = (w - gap * (nodes.length - 1)) / nodes.length;
      const headingHeight = nodes.some(node => estimatePitchTextWidth(node.heading, size) > column - 2) ? 46 : 25;
      const track = y + 80;
      const end = x + (column + gap) * (nodes.length - 1) + 12;
      rule(x + 12, track, end, track, secondary, 1.4);
      for (let index = 0; index < nodes.length; index++) {
        const left = x + index * (column + gap);
        const focus = index === focusIndex;
        if (index < nodes.length - 1) {
          const arrow = left + column + (gap + 12) / 2;
          rule(arrow - 6, track - 6, arrow, track, secondary, 1.4);
          rule(arrow - 6, track + 6, arrow, track, secondary, 1.4);
        }
        const r = focus ? 9 : 6;
        surface({ x: left + 12 - r, y: track - r, w: r * 2, h: r * 2 }, focus ? accent : secondary, 'circle');
        content(index, { x: left, y: track + 35, w: column, h: h - 117 }, headingHeight);
      }
      break;
    }
    case 'funnel-stages': {
      const { measure } = slide.diagram;
      const row = (h - (measure ? 26 : 8)) / nodes.length;
      const center = x + 166;
      const maxWidth = 304;
      const widths = measure ? measure.values.map(value => maxWidth * (value / measure.values[0]))
        : nodes.map((_, index) => maxWidth * (1 - index * .13));
      for (let index = 0; index < nodes.length; index++) {
        const top = y + index * row + 3;
        const focus = index === focusIndex;
        const upper = widths[index];
        const lower = measure ? upper : upper - maxWidth * .11;
        if (upper > 0) marks.push({ kind: 'polygon', color: focus ? accent : line, points: [
          { x: center - upper / 2, y: top }, { x: center + upper / 2, y: top },
          { x: center + lower / 2, y: top + row - 8 }, { x: center - lower / 2, y: top + row - 8 },
        ] });
        else rule(center - 4, top + row / 2, center + 4, top + row / 2, focus ? accent : secondary, 1.2);
        if (index) rule(x + 340, top - 5, x + w, top - 5);
        if (measure) write(diagramMeasureValue(measure.values[index], measure.unit),
          { x: x + 340, y: top + 6, w: 86, h: 30 }, { bold: true });
        const left = measure ? 440 : 340;
        const compact = nodes.length === 5;
        content(index, { x: x + left, y: top + (compact ? 1 : 6), w: w - left, h: row - (compact ? 2 : 11) },
          compact ? 17 : 22, 0);
      }
      if (measure) write(measure.label, { x, y: y + h - 25, w: 332, h: 24 }, { align: 'center', color: secondary });
      break;
    }
    case 'matrix-2x2': {
      const grid = { x: x + 25, y: y + 31, w: w - 27, h: h - 78 };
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
      rule(x + 8, grid.y + grid.h, x + 8, grid.y, secondary);
      rule(x + 4, grid.y + 5, x + 8, grid.y, secondary);
      rule(x + 12, grid.y + 5, x + 8, grid.y, secondary);
      const baseY = grid.y + grid.h + 4;
      rule(grid.x, baseY, grid.x + grid.w, baseY, secondary);
      rule(grid.x + grid.w - 5, baseY - 4, grid.x + grid.w, baseY, secondary);
      rule(grid.x + grid.w - 5, baseY + 4, grid.x + grid.w, baseY, secondary);
      write(slide.diagram.axes.y, { x, y, w: 360, h: 26 }, { bold: true, field: { axis: 'y' } });
      write(slide.diagram.axes.x, { x: x + w - 360, y: baseY + 8, w: 360, h: 26 }, { bold: true, align: 'right', field: { axis: 'x' } });
      break;
    }
    case 'layered-architecture': {
      const row = (h - 20) / nodes.length;
      const start = y + 10;
      const labelWidth = 232;
      const level = 23;
      rule(x + 11, start + level, x + 11, start + (nodes.length - 1) * row + level, secondary, 1);
      for (const [index, node] of nodes.entries()) {
        const top = start + index * row;
        const focus = index === focusIndex;
        const left = x + 37;
        const nodeWidth = w - 37;
        if (focus) surface({ x: left, y: top + 3, w: nodeWidth, h: row - 6 }, highlightSoft);
        if (index) rule(left, top, x + w, top);
        const center = top + level;
        surface({ x: x + 6, y: center - 5, w: 10, h: 10 }, focus ? accent : secondary, 'circle');
        write(node.heading, { x: left + 18, y: top + 13, w: labelWidth, h: row - 16 },
          { bold: true, field: { index, field: 'heading' } });
        write(node.body, { x: left + labelWidth + 36, y: top + 13, w: nodeWidth - labelWidth - 54, h: row - 16 },
          { color: secondary, field: { index, field: 'body' } });
      }
      break;
    }
    case 'pros-cons-split': {
      const column = w / 2 - 38;
      const top = y + 15;
      rule(x + w / 2, top, x + w / 2, y + h - 33, secondary, .85);
      for (let index = 0; index < 2; index++) {
        const left = index ? x + w / 2 + 38 : x;
        rule(left, top, left + column, top, index === focusIndex ? accent : line, index === focusIndex ? 2.3 : 1);
        content(index, { x: left, y: top + 19, w: column, h: h - 38 }, 48, 8);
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
