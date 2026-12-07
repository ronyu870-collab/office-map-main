export const feedbackReasons = {
  inaccurate_data: '数据不准',
  wrong_scope: '范围有误',
  weak_analysis: '分析不够',
  missing_source: '缺少来源',
  tone_or_format: '表达或格式',
  other: '其他',
} as const;

export type FeedbackReason = keyof typeof feedbackReasons;
export type FeedbackRating = { rating: 'helpful' } | { rating: 'needs_fix'; reasonTag: FeedbackReason; note?: string };
