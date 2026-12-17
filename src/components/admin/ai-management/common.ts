import type { ManagementInput } from '@/src/lib/intelligence/control/managementView';

export type ControlAction = (input: ManagementInput) => Promise<unknown>;

export const time = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '未验证';

export const shortTime = (value: string | null | undefined) => {
  if (!value) return '—';
  const ts = Date.parse(value);
  if (!Number.isFinite(ts)) return '—';
  const now = new Date();
  const fmtDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' });
  const dateStr = fmtDay.format(new Date(ts));
  const todayStr = fmtDay.format(now);
  const hm = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(ts));
  if (dateStr === todayStr) return `今天 ${hm}`;
  return `${dateStr.slice(5)} ${hm}`;
};

export const number = (value: number | null | undefined) =>
  value == null ? '未知' : value.toLocaleString('zh-CN', { maximumFractionDigits: 6 });

export const usd = (value: number | null | undefined) =>
  value == null ? '未知' : `$${value.toFixed(6)}`;

export const formatUsd = (value: number | null | undefined) => {
  if (value == null || !Number.isFinite(value)) return '—';
  if (value === 0) return '$0.00';
  if (value < 0.0001) return '<$0.0001';
  if (value < 0.01) return `$${value.toFixed(4)}`;
  if (value < 1) return `$${value.toFixed(2)}`;
  return `$${value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

export const formatApproxCny = (usdValue: number | null | undefined, rate = 7.2) => {
  if (usdValue == null || !Number.isFinite(usdValue) || usdValue <= 0) return null;
  const cny = usdValue * rate;
  if (cny < 0.01) return '约 ¥0.01';
  if (cny < 1) return `约 ¥${cny.toFixed(2)}`;
  return `约 ¥${cny.toLocaleString('zh-CN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`;
};

export const formatCurrency = (value: number, currency: string) => {
  const code = currency.toUpperCase();
  const formatted = value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (code === 'CNY' || code === 'RMB') return `¥${formatted}`;
  if (code === 'USD') return `$${formatted}`;
  return `${formatted} ${code}`;
};

export const formatTokens = (value: number | null | undefined) => {
  if (value == null || !Number.isFinite(value)) return '—';
  if (value === 0) return '0';
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 10_000) return `${(value / 10_000).toFixed(1)}万`;
  return value.toLocaleString('zh-CN');
};

export const formatDurationMs = (value: number | null | undefined) => {
  if (value == null || !Number.isFinite(value)) return '—';
  if (value >= 1000) return `${(value / 1000).toFixed(1)} 秒`;
  return `${Math.round(value)} ms`;
};

export const formatModelLabel = (model: string) => {
  const cleaned = model.replace(/^environment-(?:deepseek|openai)-/i, '');
  if (cleaned === 'deepseek-v4-pro') return 'DeepSeek Pro';
  if (cleaned === 'deepseek-flash' || cleaned === 'deepseek-v4-flash') return 'DeepSeek Flash';
  if (cleaned === 'deepseek-chat') return 'DeepSeek Chat';
  if (cleaned === 'deepseek-reasoner') return 'DeepSeek Reasoner';
  return cleaned;
};

export const roleLabel = (role: string) => {
  if (role === 'admin') return '管理员';
  if (role === 'editor') return '编辑';
  return '查看者';
};

export const labels: Record<string, string> = {
  budget: '预算',
  configuration: '配置',
  security: '安全拒绝',
  provider: '供应商',
  tool: '工具',
  data: '数据或交付',
  agent: '执行编排',
  social: '问候与说明',
  query: '业务查询',
  artifact: '图表或文件',
  analysis: '综合分析',
  research: '深度研究',
  semantic_intent: '语义解析',
  synthesis: '结果总结',
  newest: '最新优先',
  oldest: '最早优先',
  quick: '快速模式',
  professional: '专业模式',
  deep: '深度推理',
  completed: '完成',
  partial: '部分完成',
  incomplete: '未完成',
  clarification: '待澄清',
  denied: '安全拒绝',
  cancelled: '已取消',
  failed: '失败',
  running: '执行中',
  received: '已接收',
  unknown: '未知',
  unverified: '未验证',
  verified: '协议已验证',
  environment_legacy: '沿用部署默认',
  direct_response: '直接响应',
  deterministic_query: '精准查询',
  single_interpretation: '语义解析',
  bounded_agent: '智能工具编排',
  deep_research: '深度研究',
  new: '新告警',
  acknowledged: '已确认',
  ongoing: '持续异常',
  recovered: '已恢复',
  closed: '已关闭',
  silenced: '维护静默',
};
