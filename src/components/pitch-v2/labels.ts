import type { PitchScenario } from '@/src/lib/pitch-v2/outline-types';
import type { PitchThemeId, SlideKind } from '@/src/lib/pitch-v2/types';

export const scenarioNames: Record<PitchScenario, string> = {
  'site-selection': '租户选址方案',
  'single-building': '单楼推介',
  'leasing-agency': '招商代理提案',
  'quarterly-brief': '季度市场简报',
};

export const themeNames: Record<PitchThemeId, string> = {
  'warm-editorial': '暖纸咨询风',
  'modern-slate': '现代清爽灰',
  'executive-navy': '沉稳商务蓝灰',
  'architectural-stone': '建筑暖石',
  'colliers-ink': '高力墨蓝',
};

export const slideNames: Record<SlideKind, string> = {
  cover: '方案封面',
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
};
