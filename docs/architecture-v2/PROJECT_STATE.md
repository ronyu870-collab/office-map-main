# V2 工程状态

基线 `760383f8`，工作分支 `codex/v2-stage1-core-ai`。

`IMPLEMENTED` 表示实现已落盘。只有指定检查通过且实测结果可查，才标记对应范围 `VERIFIED`。

| 批次 | 实现 | 本地验证 | 交付范围 |
| --- | --- | --- | --- |
| A | IMPLEMENTED | VERIFIED（Batch A 指定本地检查） | 台账、Business Core、Evidence、模型角色与预算接口 |
| B | 待开始 | 待验证 | AI SDK、AI Elements、Colliers AI 与权威数据工具接入 |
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
