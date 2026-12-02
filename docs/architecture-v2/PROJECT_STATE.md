# V2 工程状态

基线 `760383f8`，工作分支 `codex/v2-stage1-core-ai`。

`IMPLEMENTED` 表示实现已落盘。只有指定检查通过且实测结果可查，才标记对应范围 `VERIFIED`。

| 批次 | 实现 | 本地验证 | 交付范围 |
| --- | --- | --- | --- |
| A | VERIFIED | 已通过 Batch A 指定本地检查 | 台账、Business Core、Evidence、模型角色与预算接口 |
| B | IMPLEMENTED | 待阶段 1 整体验收 | 原生 AI SDK、12 个权威工具、三层记忆及 /api/v2/ai 后端 |
| C | 待开始 | 待验证 | Colliers AI 回归、证据交接与切换验收 |

阶段 2–4 待开始。生产、付费模型和 Presenton 实测由对应阶段登记。

## Batch A 实测

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npx vitest run src/lib/business-core src/lib/shared-intelligence` | 5 文件，18 项通过 |
| `npx vitest run src/lib/intelligence src/lib/pitch` | 134 文件，1,404 项通过 |
| `npm run lint` | 0 错误，967 项既有警告，改动文件无警告 |
| `npm run verify` | 通过。审计、类型、Lint、全量测试（510 文件，4,031 项）及 Next.js 生产构建 |

季度与授权读场景使用合成快照，已覆盖允许和拒绝。数据库联调及付费路由调用未实测。

## Batch B 实测

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npx vitest run src/features/colliers-ai src/app/api/v2/ai src/lib/business-core src/lib/shared-intelligence` | 8 文件，48 项通过 |
| `npx vitest run src/lib/intelligence/lease/research.test.ts` | 11 项通过 |
| `npm run lint -- <本次 TypeScript 改动范围>` | 0 错误，0 警告 |
| `npm run build` | Next.js 16.2.12 生产构建通过，生成全部 V2 路由 |


- AI SDK 7 原生 UI Message Stream 使用 MockLanguageModelV3 验证多步工具、取消与供应商故障。另以合成 HTTP 响应验证官方兼容供应商适配的预算预留及结算。
- V2 会话在现有私有 Storage 桶内使用独立加密路径，按账号及当前权限重验。传给外部模型的工具输出遵循 Evidence 数据分级。成交明细与销控通过获权 UI 数据直接交付。
- 沙箱禁止 PostgreSQL 17 创建共享内存，Docker 套接字亦不可访问。真实 Auth、Storage、数据库与付费模型由宿主机联调及阶段整体验收覆盖。
- 使用 SDK 客户端时先创建或恢复会话，将服务端会话 UUID 用作会话 ID。聊天支持单条用户消息或 SDK 的 messages 数组，导出使用会话 ID 与工具返回的 Evidence 引用。
