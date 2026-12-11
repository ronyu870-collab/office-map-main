import { visionSetupMessage } from '@/src/lib/intelligence/control/visionReadiness';
import { APICallError } from 'ai';
import { ZodError } from 'zod';

const errors = {
  UNAUTHENTICATED: [401, '请登录后重试。'],
  FORBIDDEN: [403, '当前账号无权执行此操作。'],
  FEATURE_DISABLED: [403, '当前账号尚未开通 Colliers AI V2。'],
  DOCUMENT_UNAVAILABLE: [404, '权限已变更或原件已下线。'],
  NOT_FOUND: [404, '会话不存在。'],
  INVALID_INPUT: [400, '请求参数无效。'],
  INVALID_EVIDENCE: [400, '证据完整性校验失败。'],
  CONFLICT: [409, '会话或数据已变化，请重新打开后重试。'],
  LIMIT_REACHED: [422, '本次请求超出查询或会话范围。'],
  NO_DATA: [422, '当前获权范围内没有符合条件的正式数据。'],
  PERIOD_REQUIRED: [422, '请明确查询期间。'],
  POLICY_DENIED: [403, '当前数据或账号不允许调用此模型。'],
  TOOL_DISABLED: [403, '该查询能力当前已暂停。'],
  BUDGET_EXCEEDED: [429, '本次查询超过模型预算。'],
  RATE_LIMITED: [429, '模型服务繁忙，请稍后重试。'],
  TIMEOUT: [504, '本次查询超时，请稍后重试。'],
  ABORTED: [499, '本次查询已取消。'],
  VISION_NOT_CONFIGURED: [503, visionSetupMessage],
  SERVICE_UNAVAILABLE: [503, '查询服务暂不可用，请稍后重试。'],
  TURN_CONFIRMATION_PENDING: [409, '回答已保存，正在等待提交确认。可重试核实。'],
} as const;

export type ErrorCode = keyof typeof errors;
export class ColliersError extends Error {
  constructor(readonly code: ErrorCode) {
    super(errors[code][1]);
  }
}

export function errorDetails(error: unknown) {
  const code = classify(error);
  const [status, message] = errors[code];
  return { status, error: { code, message } };
}

function classify(error: unknown): ErrorCode {
  if (error instanceof ColliersError) return error.code;
  if (APICallError.isInstance(error)) {
    if (error.statusCode === 429) return 'RATE_LIMITED';
    if (error.statusCode === 408 || error.statusCode === 504) return 'TIMEOUT';
    if (error.cause instanceof ColliersError || error.cause instanceof Error && error.cause.name === 'TimeoutError') return classify(error.cause);
    return 'SERVICE_UNAVAILABLE';
  }
  if (error instanceof ZodError || error instanceof SyntaxError) return 'INVALID_INPUT';
  if (!(error instanceof Error)) return 'SERVICE_UNAVAILABLE';
  if (error.name === 'TimeoutError') return 'TIMEOUT';
  if (error.name === 'AbortError') return 'ABORTED';
  switch (error.message) {
    case 'QUERY_UNAUTHENTICATED': return 'UNAUTHENTICATED';
    case 'QUERY_DENIED': return 'FORBIDDEN';
    case 'POLICY_DENIED': return 'POLICY_DENIED';
    case 'AGENT_TOOL_DISABLED': case 'TOOL_DISABLED': return 'TOOL_DISABLED';
    case 'BUDGET_EXCEEDED': return 'BUDGET_EXCEEDED';
    case 'BUSINESS_SCOPE_TOO_LARGE': case 'LEASE_SNAPSHOT_LIMIT': return 'LIMIT_REACHED';
    case 'EMPTY_SCOPE': case 'NO_FORMAL_PERIOD': return 'NO_DATA';
    case 'PERIOD_REQUIRED': return 'PERIOD_REQUIRED';
    default: return 'SERVICE_UNAVAILABLE';
  }
}
