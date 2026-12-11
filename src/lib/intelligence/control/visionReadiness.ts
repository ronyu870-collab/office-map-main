export const visionReadinessValues = ['ready', 'not-configured', 'restricted', 'budget', 'unknown'] as const;
export type VisionReadiness = typeof visionReadinessValues[number];

export const visionSetupMessage = '当前未配置可用的视觉识图模型，请联系管理员在 AI 管理台启用。';

export const visionReadinessMessage: Record<Exclude<VisionReadiness, 'ready'>, string> = {
  'not-configured': visionSetupMessage,
  restricted: '当前权限或管理设置不允许使用视觉识图。',
  budget: '当前模型预算不足，暂无法使用视觉识图。',
  unknown: '暂时无法确认视觉识图状态，请稍后重试。',
};
