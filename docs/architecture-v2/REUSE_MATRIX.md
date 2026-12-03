# V2 复用边界

| 编号 | 复用资产 | V2 边界 |
| --- | --- | --- |
| P1 | Supabase Auth、Postgres、RLS、现有文件存储 | 沿用身份、授权 RPC、存储访问规则。阶段 2 在此基础上加入 pgvector 与混合检索。 |
| P2 | 权威查询、季度快照、租赁与项目资料读模型 | Business Core 提供类型化入口。正式样本、行字段范围、明细阈值和版本沿用原契约。 |
| P3 | Zod | 继续用于服务端输入、配置、快照和工具参数验证。 |
| P4 | ECharts | 复用现有可视化和图表数据绑定，保持结果与样本可追溯。 |
| P5 | xlsx 和现有导出链路 | 复用授权和 Excel 精确值导出，接收 Evidence 时重验权限。 |
| P6 | 官方 Vercel AI SDK、AI Elements、已合规模型 API | Batch B 引入 SDK 与所需组件。模型角色层给出端点、模型、能力与预算配置，应用继续处理业务权限。 |
| P7 | Pitch 业务规则、模板与版本资产 | 按当前账号重验 Colliers AI 结构化市场与成交结果，沿用模板、交付审计和原生 PPTX。Presenton 暂缓。 |
