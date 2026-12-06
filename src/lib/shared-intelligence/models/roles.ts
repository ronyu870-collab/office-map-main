export type ModelCapabilities = Readonly<{
  supportsTools: boolean;
  supportsStructuredOutput: boolean;
  supportsVision: boolean;
}>;

type RoleProfile = ModelCapabilities & Readonly<{
  mode: 'quick' | 'professional' | 'deep';
  defaultMaxOutputTokens: number;
}>;

export const modelRoles = {
  'chat.basic': { mode: 'quick', supportsTools: false, supportsStructuredOutput: false, supportsVision: false, defaultMaxOutputTokens: 768 },
  'chat.agent': { mode: 'professional', supportsTools: true, supportsStructuredOutput: false, supportsVision: false, defaultMaxOutputTokens: 3072 },
  'chat.context': { mode: 'professional', supportsTools: false, supportsStructuredOutput: true, supportsVision: false, defaultMaxOutputTokens: 1800 },
  'knowledge.answer': { mode: 'professional', supportsTools: false, supportsStructuredOutput: true, supportsVision: false, defaultMaxOutputTokens: 1800 },
  'research.analysis': { mode: 'professional', supportsTools: true, supportsStructuredOutput: true, supportsVision: false, defaultMaxOutputTokens: 3072 },
  'research.deep': { mode: 'deep', supportsTools: true, supportsStructuredOutput: true, supportsVision: false, defaultMaxOutputTokens: 4096 },
  'pitch.director': { mode: 'deep', supportsTools: true, supportsStructuredOutput: true, supportsVision: false, defaultMaxOutputTokens: 4096 },
  'pitch.slide': { mode: 'professional', supportsTools: false, supportsStructuredOutput: true, supportsVision: false, defaultMaxOutputTokens: 3072 },
  'pitch.revision': { mode: 'professional', supportsTools: false, supportsStructuredOutput: true, supportsVision: false, defaultMaxOutputTokens: 3072 },
  'vision.document': { mode: 'professional', supportsTools: false, supportsStructuredOutput: true, supportsVision: true, defaultMaxOutputTokens: 3072 },
  'vision.review': { mode: 'professional', supportsTools: false, supportsStructuredOutput: true, supportsVision: true, defaultMaxOutputTokens: 1800 },
  'text.translation': { mode: 'quick', supportsTools: false, supportsStructuredOutput: false, supportsVision: false, defaultMaxOutputTokens: 1800 },
} as const satisfies Record<string, RoleProfile>;

export type ModelRole = keyof typeof modelRoles;
