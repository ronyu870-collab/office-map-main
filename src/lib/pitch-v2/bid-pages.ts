import { pitchCopy, type PitchLanguage } from './locale';
import { pitchPhotos } from './media-catalog';
import type { PitchBox, PitchMark, PitchPage } from './themes';
import { renewalCostFields, type PitchSlide } from './types';

export type BidKind = 'renewal-relocation' | 'mep-esg' | 'monograph-spread';
type BidPage<K extends BidKind> = Extract<PitchSlide, { kind: K }>;
export const bidPageNames = {
  'renewal-relocation': ['续租与搬迁现金流', 'Renewal vs relocation'],
  'mep-esg': ['工程机电与 ESG 核验', 'MEP & ESG due diligence'],
  'monograph-spread': ['建筑画册双拼', 'Architecture spread'],
} as const;

export function commercialAccentText({ accent, ink }: PitchPage['palette']) {
  const channels = [1, 3, 5].map(offset => {
    const theme = Number.parseInt(accent.slice(offset, offset + 2), 16);
    const foreground = Number.parseInt(ink.slice(offset, offset + 2), 16);
    return Math.round(theme * .82 + foreground * .18).toString(16).padStart(2, '0');
  });
  return '#' + channels.join('');
}

export function isBidKind(kind: PitchSlide['kind']): kind is BidKind {
  return Object.hasOwn(bidPageNames, kind);
}

export function createBidPage(kind: BidKind, id: string, language?: PitchLanguage): BidPage<BidKind> {
  const tr = (zh: string, en: string) => pitchCopy(language, zh, en);
  const base = { id, title: tr(bidPageNames[kind][0], bidPageNames[kind][1]) };
  switch (kind) {
    case 'renewal-relocation':
      return { ...base, kind, variant: 'cash-columns', plans: [tr('续租', 'Renew'), tr('搬迁', 'Relocate')].map(name => ({
        name, occupancy: null, fitOut: null, disruption: null, incentives: null,
      })) as BidPage<'renewal-relocation'>['plans'] };
    case 'mep-esg':
      return { ...base, kind, variant: 'specification', buildings: [tr('候选楼宇 A', 'Building A'), tr('候选楼宇 B', 'Building B')],
        rows: [
          tr('净高', 'Clear height'), tr('空调及新风', 'HVAC & fresh air'), tr('早高峰候梯', 'Peak lift wait'),
          tr('承重及配电', 'Load & power'), 'LEED · WELL',
        ].map(label => ({ label, values: ['—', '—'] })) };
    case 'monograph-spread':
      return { ...base, kind, variant: 'detail-pair', title: tr('楼宇名称', 'Building name'), positioning: tr('商圈与楼宇定位', 'District and building profile'),
        facts: [
          { label: tr('典型层面积', 'Typical floor'), value: '—' },
          { label: tr('净高', 'Clear height'), value: '—' },
          { label: tr('竣工年份', 'Completed'), value: '—' },
          { label: tr('绿色认证', 'Certification'), value: '—' },
        ],
        image: { ...pitchPhotos.headquarters, focalX: 55 }, detailLeft: pitchPhotos.lobby, detailRight: pitchPhotos.elevators,
        sourceNote: tr('图片为版式示例', 'Illustrative photography') };
  }
}

export function renewalLabels(language?: PitchLanguage) {
  const tr = (zh: string, en: string) => pitchCopy(language, zh, en);
  return {
    heading: tr('36 个月净支出 · 万元', '36-month net cost · RMB 10k'),
    unit: tr('万元', 'RMB 10k'),
    fields: {
      occupancy: tr('租金及物业费', 'Rent & fees'),
      fitOut: tr('装修或翻新', 'Fit-out / refresh'),
      disruption: tr('搬迁及停工', 'Move & downtime'),
      incentives: tr('免租及补贴', 'Incentives'),
    },
    total: tr('净有效总支出', 'Net total'),
    pending: tr('录入两套方案后显示差额', 'Add both plans to compare'),
  };
}

export function renewalTotals(slide: BidPage<'renewal-relocation'>) {
  return slide.plans.map(({ occupancy, fitOut, disruption, incentives }) =>
    occupancy === null || fitOut === null || disruption === null || incentives === null ? null
      : Math.round((occupancy + fitOut + disruption - incentives) * 100) / 100);
}

export const bidAmount = (value: number | null) => value === null ? '—'
  : value.toLocaleString('en-US', { maximumFractionDigits: 2 });

export function renewalDifference(slide: BidPage<'renewal-relocation'>, language?: PitchLanguage) {
  const [renew, move] = renewalTotals(slide);
  if (renew === null || move === null) return undefined;
  if (renew === move) return pitchCopy(language, '两方案三年净支出相同', 'Both plans have the same three-year cost');
  const winner = slide.plans[renew < move ? 0 : 1].name;
  const gap = Math.round(Math.abs(renew - move) * 100) / 100;
  const amount = bidAmount(gap);
  if (language === 'bilingual') return `${winner} · 三年净省 / 3-year savings · ${amount} 万元 / RMB 10k`;
  const rmb = gap < 1 ? bidAmount(gap * 10_000) : `${bidAmount(gap / 100)}m`;
  return pitchCopy(language, `${winner}三年净省 ${amount} 万元`, `${winner} saves RMB ${rmb} over 3 years`);
}

type VectorMark = Extract<PitchMark, { kind: 'line' | 'text' | 'surface' }>;

export function layoutRenewalChart(slide: BidPage<'renewal-relocation'>, box: PitchBox, { palette, language }: Pick<PitchPage, 'palette' | 'language'>): VectorMark[] {
  const { x, y, w, h } = box;
  const marks: VectorMark[] = [];
  const labels = renewalLabels(language);
  const totals = renewalTotals(slide);
  const write = (text: string, box: PitchBox, align: 'left' | 'right' | 'center' = 'left', bold = false, color = palette.ink) =>
    marks.push({ kind: 'text', box, text, align, bold, color, size: 14 });
  const line = (x1: number, y1: number, x2: number, y2: number, color = palette.line) =>
    marks.push({ kind: 'line', x1, y1, x2, y2, color });
  write(labels.heading, { x, y, w, h: 42 }, 'left', true);
  const values = totals.filter(value => value !== null);
  if (!values.length) {
    write(labels.pending, { x, y: y + h / 2, w, h: 46 }, 'center', false, palette.secondary);
    return marks;
  }
  const raw = Math.max(1, ...values.map(Math.abs)) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find(factor => factor * magnitude >= raw) ?? 10) * magnitude;
  const low = Math.floor(Math.min(0, ...values) / step) * step;
  const high = Math.max(low + step, Math.ceil(Math.max(0, ...values) / step) * step);
  const ticks = Array.from({ length: Math.round((high - low) / step) + 1 }, (_, i) => low + i * step);
  const horizontal = slide.variant === 'cash-bars';
  const left = x + (horizontal ? Math.min(100, w * .29) : Math.min(74, w * .25));
  const right = x + w - (horizontal ? 26 : 4);
  const top = y + 62;
  const bottom = y + h - 47;
  const project = (value: number) => horizontal ? left + (value - low) / (high - low) * (right - left)
    : bottom - (value - low) / (high - low) * (bottom - top);
  const shownTicks = horizontal && w < 420 ? ticks.filter((tick, index) => tick === 0 || (index % 2 === 0 && Math.abs(project(tick) - project(0)) >= 64)) : ticks;
  shownTicks.forEach(tick => {
    const position = project(tick);
    const color = Math.abs(tick) < 1e-8 ? palette.secondary : palette.line;
    if (horizontal) {
      line(position, top, position, bottom, color);
      write(bidAmount(tick), { x: position - 34, y: bottom + 12, w: 68, h: 34 }, 'center', false, palette.secondary);
    } else {
      line(left, position, right, position, color);
      write(bidAmount(tick), { x, y: position - 8, w: left - x - 9, h: 22 }, 'right', false, palette.secondary);
    }
  });
  slide.plans.forEach(({ name }, i) => {
    const value = totals[i];
    const other = totals[1 - i];
    const selected = value !== null && other !== null && value < other;
    const color = selected ? palette.accent : palette.secondary;
    const labelColor = selected ? commercialAccentText(palette) : palette.ink;
    const mid = horizontal ? top + (i + .5) * (bottom - top) / 2 : left + (i + .5) * (right - left) / 2;
    if (horizontal) write(name, { x, y: mid - 10, w: left - x - 8, h: 46 }, 'left', true);
    else write(name, { x: mid - (right - left) / 4, y: bottom + 12, w: (right - left) / 2, h: 35 }, 'center', true);
    if (value === null) return;
    const a = Math.min(project(value), project(0));
    const b = Math.max(project(value), project(0));
    const thickness = horizontal ? 24 : (right - left) * .29;
    if (b > a) marks.push({ kind: 'surface', color, shape: 'rectangle', box: horizontal
      ? { x: a, y: mid - thickness / 2, w: b - a, h: thickness }
      : { x: mid - thickness / 2, y: a, w: thickness, h: b - a } });
    if (horizontal) write(bidAmount(value), { x: left, y: mid - 36, w: right - left, h: 20 }, value < 0 ? 'left' : 'right', true, labelColor);
    else write(bidAmount(value), { x: mid - (right - left) / 4, y: value < 0 ? Math.min(b + 3, bottom - 21) : a - 25, w: (right - left) / 2, h: 20 }, 'center', true, labelColor);
  });
  return marks;
}

export function mepBuildingOrder(slide: BidPage<'mep-esg'>) {
  const order = slide.buildings.map((_, i) => i);
  if (slide.variant !== 'specification-focus' || slide.preferred === undefined) return order;
  return [slide.preferred, ...order.filter(i => i !== slide.preferred)];
}

export const monographImageSlots = ['image', 'detailLeft', 'detailRight'] as const;
export const monographSplit = 537.6;
export function monographImageBoxes(variant: BidPage<'monograph-spread'>['variant']) {
  const y = variant === 'detail-pair-tall' ? 338 : 365;
  return {
    image: { x: 0, y: 0, w: monographSplit, h: 540 },
    detailLeft: { x: 568, y, w: 169, h: 492 - y },
    detailRight: { x: 743, y, w: 169, h: 492 - y },
  };
}

export function renewalTableRows(slide: BidPage<'renewal-relocation'>, language?: PitchLanguage) {
  const labels = renewalLabels(language);
  return renewalCostFields.map(field => [labels.fields[field], ...slide.plans.map(plan =>
    bidAmount(field === 'incentives' && plan[field] !== null && plan[field] !== 0 ? -plan[field] : plan[field]))]);
}
