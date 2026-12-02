# 旧模块迁移台账

| 旧入口 | V2 目标 | 迁移和退役条件 |
| --- | --- | --- |
| `agentHttp` | Colliers AI 服务端入口 | B 接入 SDK 响应，C 验身份、审计和流式失败行为，阶段 4 灰度退役旧入口 |
| `agentOrchestrator` | Colliers AI 工具与任务执行 | B 对接业务门面、预算和证据，C 验重试、取消与多轮行为 |
| `taskRouting` | Colliers AI 功能选择与 Model Role | 按明确角色和结构化输入迁移，保留旧路由供现有入口使用 |
| `semanticPlanner` | Colliers AI 意图转换与 Business Core 计划 | 继续复用可验证计划和旧消歧。权威查询覆盖稳定后评估退役旧编排 |
| `modelProvider`、`modelRuntime` | `shared-intelligence/models` 与 SDK 适配层 | A 提供路由与预算契约，B 接入实际调用，阶段 4 依据使用情况退役旧适配 |
| `query/*` | `business-core/authority`、`queries`、`semantics`、`evidence` | A 直接复用 RPC、范围保护和计算。旧路径保留，实体匹配与范围校验通过原路径继续导出 |
| `pitch/business/unified-context` | Pitch Studio 的 Evidence 消费端 | 阶段 3 渐进接收经服务端重验的证据，保留既有 Pitch 行为及导出 |
| `HomeQuery` | Colliers AI 工作区入口 | 阶段 1 B/C 接入及验收后保留回退，阶段 4 按灰度证据切换并退役 |

Evidence 的摘要用于核对记录完整性。接收方应信任服务端保存的引用或摘要，并重验每条的当前访问、导出权限、源版本及披露规则；包内权限记录是读取时的回执。租赁及堆叠结果的原始证据禁止给外部模型。已有模型观察投影的规则仍由现行调用链执行。堆叠单元按来源快照呈现，当前可租状态需要业务核验。

Batch B 的服务端入口从已验证会话取得 actor，按实际载荷全量分级后逐次调用 `resolveModelRoute`。环境角色覆盖使用 `V2_MODEL_ROLE_<ROLE>`，值为供应商或 `供应商:模型ID`。调用方从路由指明的服务端环境变量读取凭据，使用返回的输出上限、超时和零自动重试，并拒绝 HTTP 重定向。发送前预留并在调用后结算，每次备用调用重复授权和预留。
