import { pitchCoverStyles } from '@/src/lib/pitch-v2/theme-covers';
import type { PitchScenario } from '@/src/lib/pitch-v2/outline-types';
import type { PitchThemeId, SlideKind } from '@/src/lib/pitch-v2/types';

export const scenarioNames: Record<PitchScenario, string> = {
  'general-document': '自由主题 / 文档转 PPT',
  'executive-report': '内部商务汇报',
  'project-review': '项目复盘与商业方案',
  'site-selection': '租户选址方案',
  'single-building': '单楼推介',
  'leasing-agency': '招商代理提案',
  'quarterly-brief': '季度市场简报',
};

export const themeNames = Object.fromEntries(Object.entries(pitchCoverStyles).map(([id, style]) => [id, style.name])) as Record<PitchThemeId, string>;

export const slideNames: Record<SlideKind, string> = {
  cover: '方案封面',
  agenda: '方案目录',
  'executive-summary': '执行摘要',
  'dual-showcase': '楼宇深度对标',
  'cost-waterfall': '租赁成本瀑布',
  'positioning-matrix': '双维定位矩阵',
  'location-schematic': '区位交通核验',
  'renewal-relocation': '续租与搬迁现金流',
  'mep-esg': '工程机电与 ESG 核验',
  'monograph-spread': '建筑画册双拼',
  'stacking-plan': '楼层可租分布',
  'credentials-team': '顾问团队与方法',
  'closing-contact': '封底与联系',
  'key-points': '关键要点',
  'chart-insight': '图表洞察',
  spotlight: '楼宇精讲',
  comparison: '候选对比',
  'cost-model': '成本测算',
  timeline: '执行时间轴',
  freeform: '自由图文',
  'chapter-divider': '章节扉页',
  'kpi-showcase': '指标大屏',
  'property-gallery': '多楼画廊',
  'decision-matrix': '决策矩阵',
  'scenario-options': '三情景策略',
  'case-study': '业绩案例卡',
  'fee-structure': '服务收费方案',
  'workstream-roadmap': '跨条线协同',
  'market-overview': '市场概览',
  'project-highlights': '项目亮点',
  'team-roster': '专属团队',
  'value-proposition': '项目理解与优势',
  'process-flow': '阶段流程',
  'funnel-stages': '分层漏斗',
  'matrix-2x2': '策略四象限',
  'layered-architecture': '分层架构',
  'pros-cons-split': '收益与代价',
};
