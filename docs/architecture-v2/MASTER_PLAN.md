# V2 四阶段路线

| 阶段 | 交付 | 进入下一阶段的依据 |
| --- | --- | --- |
| 1 · 共享底座与 Colliers AI | A 建台账、Business Core、Evidence 与模型角色层。B 接入官方 Vercel AI SDK、AI Elements 与现有权威工具。C 验证 Colliers AI 主流程、旧入口回归及证据交接 | 阶段 1 验收完成，再扩充知识来源 |
| 2 · Supabase 混合知识库 | 在现有 Supabase 权限边界内加入 pgvector、关键词与混合排序，保留原件、版本、页码及可撤权引用 | 检索、引用、租户隔离和撤权实测 |
| 3 · Pitch Studio 原生导出 | `/ai` 转交获权研究结果与证据，Pitch 保留独立生成、编辑和原生 PPTX 导出。Presenton 接入暂缓 | 真库核对转交、撤权、独立生成与导出；原三稿改数、保存重开及分类复验 |
| 4 · 运维与灰度退役 | 接入 Trigger.dev 异步作业、Langfuse 观测、Promptfoo 回归。按流量切换、回滚演练与验收结果逐项退役旧入口 | 每项退役有证据、可回滚且无未迁移依赖 |

Reuse First。沿用现有权威查询、Supabase、Zod、ECharts、xlsx 和 Pitch 的业务资产，按 [复用矩阵](REUSE_MATRIX.md) 引入必要的新能力。

身份、权限、审计、来源追溯与手机完整操作能力遵循现有 [架构契约](../standards/07_系统架构契约.md)。草稿、季度提交、历史记录和目录预测各自保留口径。外发按数据等级、供应商和账号逐次授权。Batch A 零新增依赖、零生产写入，SDK 安装归 Batch B。

[验收矩阵](ACCEPTANCE_MATRIX.md)维护门槛，[工程状态](PROJECT_STATE.md)记录实际结果，[决策记录](DECISION_LOG.md)记录方案取舍。
