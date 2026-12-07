import type { PitchSlide } from './types';

export const commercialKinds = ['cost-waterfall', 'positioning-matrix', 'location-schematic', 'stacking-plan', 'credentials-team', 'closing-contact'] as const;
export type CommercialKind = typeof commercialKinds[number];
export type CommercialSlide = Extract<PitchSlide, { kind: CommercialKind }>;

export function createCommercialTemplate<K extends CommercialKind>(kind: K, id: string, title: string): Extract<CommercialSlide, { kind: K }>;
export function createCommercialTemplate(kind: CommercialKind, id: string, title: string): CommercialSlide {
  const base = { id, title };
  switch (kind) {
    case 'cost-waterfall':
      return { ...base, kind, variant: 'bridge', unit: '万元', start: { label: '原方案', value: 0 },
        adjustments: [{ label: '条款变化', value: 0 }], endLabel: '谈判后',
        actions: [
          { heading: '租金与免租', body: '把租金与免租折算到同一租期' },
          { heading: '交付与装修', body: '核对装修投入及业主交付范围' },
          { heading: '进场与递增', body: '确认起租日和各年递增安排' },
        ] };
    case 'positioning-matrix':
      return { ...base, kind, variant: 'quadrants', axes: { xLow: '成本偏高', xHigh: '成本更优', yLow: '适配度低', yHigh: '适配度高' },
        preferred: 'upper-right', points: [], insights: [{ heading: '排序依据', body: '按统一尺度核验成本与空间适配度' }] };
    case 'location-schematic':
      return { ...base, kind, variant: 'transit', routes: [], properties: [], commutes: [],
        insights: [{ heading: '交通核验', body: '记录地铁出入口、步行路线与高峰通勤' }] };
    case 'stacking-plan':
      return { ...base, kind, variant: 'vertical', floors: [], specs: [], delivery: { label: '交付窗口', value: '待业主书面确认' } };
    case 'credentials-team':
      return { ...base, kind, variant: 'method-team', team: [], commitment: { label: '交付承诺', value: '逐周同步事项与交付节点' }, method: [
        { heading: '明确需求', body: '对齐面积、预算、交付与客户动线' },
        { heading: '筛选核验', body: '核对可租、通勤与技术条件' },
        { heading: '比价谈判', body: '统一测算租金、装修与免租' },
        { heading: '推进交付', body: '倒排审批、装修与迁入节点' },
      ] };
    case 'closing-contact':
      return { ...base, kind, variant: 'contact', contacts: [], message: '欢迎与顾问团队联系' };
  }
}

export function isCommercialKind(kind: PitchSlide['kind']): kind is CommercialKind {
  return (commercialKinds as readonly string[]).includes(kind);
}
