import { z } from 'zod';

export const agentFailureMessages = {
  parameter_rejected: '模型不支持本次请求的参数。请简化问法或调整所需输出后再试。',
  rate_limited: '模型请求过于频繁，请稍后检查状态或重试。',
  tool_limit: '本轮已达到执行步骤上限。可缩小问题范围，或切换到「专业」或「深度」模式。',
  provider_timeout: '模型响应超时。请先检查原请求状态，再决定是否重试。',
  run_timeout: '本轮执行已达到总时限。请检查是否有已保存的结果，或缩小范围后再试。',
  invalid_response: '模型返回内容无法解析。请检查是否有已保存的结果，或调整问法后重试。',
  stream_interrupted: '回答连接中断。请检查原请求状态并恢复已保存的结果。',
  budget_exceeded: '本轮已达到模型调用预算，请缩小问题范围或稍后再试。',
  budget_unavailable: '暂时无法核对模型预算，本轮未继续调用模型。',
  access_denied: '当前账号没有本次查询所需的权限，结果未交付。',
  sign_in: '登录状态已失效，请重新登录后查询。',
  disclosure_denied: '当前账号未获准使用该模型供应商。',
  provider_configuration: '模型供应商配置或额度不可用，请联系系统维护人员。',
  query_unavailable: '本轮暂未完成。请检查原请求状态，或稍后重试。',
  cancelled: '等待已中断，可检查原请求状态并恢复结果。',
  context_unavailable: '这段历史上下文暂不可用，请重新打开历史记录或开始新对话。',
  scope_exceeded: '本轮数据范围超过处理上限，请缩小查询范围。',
  authority_unavailable: '暂时无法核对查询权限，结果未交付。请稍后再试。',
} as const;
export const agentFailureCodeSchema = z.enum(Object.keys(agentFailureMessages) as (keyof typeof agentFailureMessages)[]);
export type AgentFailureCode = z.infer<typeof agentFailureCodeSchema>;
