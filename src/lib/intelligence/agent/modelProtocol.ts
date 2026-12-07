import { z } from 'zod';

export const modelFinishReasonSchema = z.enum(['stop', 'tool_calls', 'length', 'content_filter',
  'insufficient_system_resource', 'function_call', 'completed', 'incomplete', 'failed', 'cancelled']);
export const modelModeSchema = z.enum(['quick', 'professional', 'deep']);
export type ModelMode = z.infer<typeof modelModeSchema>;

/** Provider-neutral orchestration contract. Native wire payloads stay in adapters. */
export type AgentToolCall = { id: string; name: string; arguments: string };
export type AgentMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool'; content: string | null;
  calls?: AgentToolCall[]; callId?: string;
  /** Request-local opaque adapter handle; never persisted or interpreted by tools. */
  continuation?: string;
  continuationBudgetBytes?: number;
};
export type ProviderId = 'deepseek' | 'openai';
export type AgentCompletion = {
  provider: ProviderId; model: string; message: AgentMessage;
  inputTokens: number | null; outputTokens: number | null;
  cachedInputTokens?: number | null; reasoningTokens?: number | null;
  providerRequestId?: string;
  httpStatus?: number;
  finishReason?: string;
};
export type AgentToolDefinition = { name: string; description: string; parameters: Record<string, unknown> };
export type ReasoningEffort = 'low' | 'high' | 'max';
export type AdapterOptions = { model: string; maxOutputTokens: number; timeoutMs: number; tools?: AgentToolDefinition[]; responseFormat?: 'json_object'; maxResponseBytes?: number; reasoningEffort?: ReasoningEffort;
  /** For metered JSON evaluation, return the reported usage even when the answer is incomplete. */
  acceptIncompleteJson?: boolean };
export type ModelAdapter = (messages: AgentMessage[], signal: AbortSignal,
  onDelta?: (delta: string) => Promise<void>, options?: AdapterOptions) => Promise<AgentCompletion>;
