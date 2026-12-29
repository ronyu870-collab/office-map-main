# 高风险填报和编辑草稿验收记录

2026 年 12 月 28 日 · `codex/quarterly-area-master-priority` · 本地验证

8 类业务入口已接入 [20 项表单定义](../../src/lib/drafts/registry.ts)。[各入口的草稿键、恢复规则与兼容范围](../workspace-drafts.md)和[审计分级](../audit-identity.md)分别记录。改动以开工时工作区的实际文件为基准，保留已有未提交内容。未访问生产数据库，未向远端推送或发布。

## 用户能恢复什么

| 业务 | 保护范围和关键检查 |
| --- | --- |
| 管理员季度代改 | 按实际操作者、目标或范围、季度和模式隔离。存量与未来供应均校验原版本。业主、物业、主档备注和季度备注可分别恢复。主档面积或版本冲突时整笔回滚 |
| 租赁成交 | 新增可同时保留多笔，旧版单份可主动载入。按记录编号保存编辑内容、原值、工商匹配和 AI 粘贴过程。代报身份必须匹配。重开作废弹窗不会自动执行作废 |
| 季度总表 | 独立任务保存原件、年季、列映射、校对、勾选、排除、导入原因、请求编号、已确认回执和失败项。大表按原件与校对索引还原，重试跳过已成功的行 |
| 普通季度与历史补录 | 保留原业务草稿与提交机制，额外保护未同步修改、未来供应和批量粘贴预览。补录按个人或管理员身份隔离，覆盖 Excel 与粘贴导入 |
| 楼宇与坐标 | 新建按独立编号恢复，已有楼宇按基本信息、详情和地址坐标分别恢复。过期的定位结果不会覆盖新的点位 |
| 商圈研究 | 介绍、长文、来源、定位和指南存入私人草稿。自动保存、恢复历史和冲突处理均不发布。须明确点击“保存并展示” |
| 通用表格 | 新增、桌面行、移动表单、未结束的单元格、外键搜索、上传预览及作废原因。沿用旧本机恢复入口，上传中断可排除成功项 |
| Stacking Plan | 楼座、楼层范围、初始化工作簿及单元、租赁阶段和备注。单元写入仍检查原修订号 |

## 自动检查

| 检查 | 本地结果 |
| --- | --- |
| `npm run typecheck` | 通过，0 个错误 |
| 相关 Vitest 回归 | 234 个文件、1,995 项通过，含在全量结果内 |
| 全量 Vitest | 共 660 个文件、6,822 项通过，失败和跳过均为 0 |
| `npm run audit:coverage` | 10 项契约测试通过，检查 40 条写入路由，保留 1 项明示豁免 |
| `npm run lint` | 0 个错误，1,095 条警告 |
| `npm run build` | 编译、类型检查、页面生成和构建收尾均通过，76 / 76 页 |

使用与项目源码一致的隔离副本和锁文件依赖，未载入部署环境配置。运行版本为 Node.js 24.24.0、TypeScript 5.9.3、Next.js 16.2.12、Vitest 4.1.6 和 ESLint 9.39.4。全量 Vitest 按运行环境分组。第一组 657 个文件、6,685 项，第二组 3 个文件、137 项。基础组使用项目支持的无浏览器渲染方式。需要本机 Chrome 或 PostgreSQL 的客户阅读器、AI 接口和预约事务三份测试单独运行。用 `vitest list --filesOnly` 逐项核对两组通过清单，未遗漏文件或重复计数。

预约事务夹具补齐旧版交付函数及前置表，旧版写入一旦被调用会直接报错，原断言保留。

本机 Chrome 对另一组 Pitch PDF 的部分中文字符会提取成部首兼容字符。该组用项目现有的内嵌中文字体路径验证。未改动提案生成代码，原生 Chrome 的该项中文文本提取仍有环境差异。

## 实际操作与数据库检查

- [工作区数据库检查](../../supabase/tests/workspace-audit/run.mjs)使用关闭 TCP 的临时 PostgreSQL 17、合成数据和真实历史代改函数。P0 阶段共 13 组通过，覆盖事务回滚、顾问和操作者归属、重放、未完成附件续期、权限拒绝及审计边界。
- 同时从两条连接提交同一笔新增成交，数据库只生成一条正式记录和一份提交回执。直接指定正式记录编号、使用他人草稿或过期版本均被拒绝。草稿只产生创建和提交证据，高频保存不进主审计。
- [真实 Chrome 检查](../../supabase/tests/workspace-audit/p0-browser.mjs)通过本地适配器连接临时 PostgreSQL。商圈编辑器检查 2560、1920、1440 和 390 像素宽度，两个独立浏览器配置间恢复、冲突解决、版本回退，发布调用为 0。租赁检查 1440 和 390 像素下旧稿载入、手机刷新、提交后丢失回包、查询原回执和继续新增。
- 附加数据库验证覆盖租赁审计 13 例、转交 23 例、楼宇更名 20 例及合并、楼宇手机界面 4 项、身份快照 10 例、核心审计和 7 组 Stacking Plan 检查。原有本地测试连接只指向本次专用 Unix 套接字。季度 PGlite 0.3.14 兼容性检查 15 步均通过。以上独立于主 Vitest 统计。
- 浏览器检查覆盖上述代表流程，其他表单由组件和回归测试覆盖。使用合成账号、合成内容和本地接口替身。未调用真实工商、AI、地图或远端对象存储服务，也未验证生产部署与远端 CI。临时 PostgreSQL 实例已关闭。

## 发布与恢复边界

此页记录 P0 阶段的隔离检查。最终发布基线为 266 份历史迁移，按[完整顺序](../workspace-drafts.md#发布依赖和本地验证)新增 9 份，共 275 份。[P0 编辑器迁移](../../supabase/migrations/20261229014000_p0_workspace_editors.sql)列第 5，第 8 份为 `20261229020000_p2_workspace_editors.sql`，最后一份为 `20261229021000_lease_start_compatibility.sql`。隔离回归仅连续执行新增的 8 份两遍，未重放全部历史迁移。

管理员季度代改、总表末批和新增成交在同一数据库事务关联正式操作和草稿回执。其他编辑器确认正式写入后归档对应版本，归档失败单独重试。草稿和原件只有在完成云端同步后才能跨设备恢复。尚未上传的内容依赖原设备和浏览器存储，清除站点数据、存储失败或设备丢失可能影响恢复。

## 本阶段文件清单

共 99 个文件，新增 19 个，修改 80 个。下表包含本记录。

### 文档、审计检查、迁移与数据库验证（10）

| 变动 | 文件 |
| --- | --- |
| 修改 | [`CHANGELOG.md`](../../CHANGELOG.md) |
| 修改 | [`docs/audit-identity.md`](../../docs/audit-identity.md) |
| 新增 | [`docs/verification/p0-workspace-drafts.md`](../../docs/verification/p0-workspace-drafts.md) |
| 修改 | [`docs/workspace-drafts.md`](../../docs/workspace-drafts.md) |
| 修改 | [`scripts/audit-coverage-policy.mjs`](../../scripts/audit-coverage-policy.mjs) |
| 修改 | [`scripts/audit-coverage-policy.node-test.mjs`](../../scripts/audit-coverage-policy.node-test.mjs) |
| 新增 | [`supabase/migrations/20261229014000_p0_workspace_editors.sql`](../../supabase/migrations/20261229014000_p0_workspace_editors.sql) |
| 新增 | [`supabase/tests/workspace-audit/p0-browser.mjs`](../../supabase/tests/workspace-audit/p0-browser.mjs) |
| 新增 | [`supabase/tests/workspace-audit/p0-fixture.sql`](../../supabase/tests/workspace-audit/p0-fixture.sql) |
| 修改 | [`supabase/tests/workspace-audit/run.mjs`](../../supabase/tests/workspace-audit/run.mjs) |

### 共享草稿引擎、登录态与界面（33）

| 变动 | 文件 |
| --- | --- |
| 修改 | [`src/app/api/drafts/[action]/route.test.ts`](../../src/app/api/drafts/%5Baction%5D/route.test.ts) |
| 修改 | [`src/components/SessionProvider.tsx`](../../src/components/SessionProvider.tsx) |
| 修改 | [`src/components/__tests__/SessionProvider.auth-races.test.tsx`](../../src/components/__tests__/SessionProvider.auth-races.test.tsx) |
| 修改 | [`src/components/drafts/DraftSaveStatus.tsx`](../../src/components/drafts/DraftSaveStatus.tsx) |
| 修改 | [`src/components/drafts/DraftVersionHistory.tsx`](../../src/components/drafts/DraftVersionHistory.tsx) |
| 新增 | [`src/components/drafts/FormDraftPanel.tsx`](../../src/components/drafts/FormDraftPanel.tsx) |
| 新增 | [`src/components/drafts/ProtectedReasonDialog.test.tsx`](../../src/components/drafts/ProtectedReasonDialog.test.tsx) |
| 新增 | [`src/components/drafts/ProtectedReasonDialog.tsx`](../../src/components/drafts/ProtectedReasonDialog.tsx) |
| 修改 | [`src/components/ui/Dialog.tsx`](../../src/components/ui/Dialog.tsx) |
| 修改 | [`src/components/ui/SearchableSelect.tsx`](../../src/components/ui/SearchableSelect.tsx) |
| 新增 | [`src/hooks/__tests__/useDraftWorkbook.test.tsx`](../../src/hooks/__tests__/useDraftWorkbook.test.tsx) |
| 新增 | [`src/hooks/__tests__/useFormDraft.test.tsx`](../../src/hooks/__tests__/useFormDraft.test.tsx) |
| 修改 | [`src/hooks/useCloudDraft.ts`](../../src/hooks/useCloudDraft.ts) |
| 修改 | [`src/hooks/useDraftAttachments.ts`](../../src/hooks/useDraftAttachments.ts) |
| 修改 | [`src/hooks/useDraftRecovery.ts`](../../src/hooks/useDraftRecovery.ts) |
| 新增 | [`src/hooks/useDraftWorkbook.ts`](../../src/hooks/useDraftWorkbook.ts) |
| 新增 | [`src/hooks/useFormDraft.ts`](../../src/hooks/useFormDraft.ts) |
| 新增 | [`src/lib/drafts/__tests__/formHarness.ts`](../../src/lib/drafts/__tests__/formHarness.ts) |
| 修改 | [`src/lib/drafts/__tests__/security.test.ts`](../../src/lib/drafts/__tests__/security.test.ts) |
| 修改 | [`src/lib/drafts/__tests__/syncEngine.test.ts`](../../src/lib/drafts/__tests__/syncEngine.test.ts) |
| 修改 | [`src/lib/drafts/api.ts`](../../src/lib/drafts/api.ts) |
| 修改 | [`src/lib/drafts/attachments.ts`](../../src/lib/drafts/attachments.ts) |
| 修改 | [`src/lib/drafts/conflictResolver.ts`](../../src/lib/drafts/conflictResolver.ts) |
| 新增 | [`src/lib/drafts/form.ts`](../../src/lib/drafts/form.ts) |
| 修改 | [`src/lib/drafts/localStore.ts`](../../src/lib/drafts/localStore.ts) |
| 修改 | [`src/lib/drafts/outbox.ts`](../../src/lib/drafts/outbox.ts) |
| 新增 | [`src/lib/drafts/quarterly.ts`](../../src/lib/drafts/quarterly.ts) |
| 修改 | [`src/lib/drafts/registry.ts`](../../src/lib/drafts/registry.ts) |
| 修改 | [`src/lib/drafts/security.ts`](../../src/lib/drafts/security.ts) |
| 修改 | [`src/lib/drafts/submission.ts`](../../src/lib/drafts/submission.ts) |
| 修改 | [`src/lib/drafts/syncEngine.ts`](../../src/lib/drafts/syncEngine.ts) |
| 修改 | [`src/lib/drafts/types.ts`](../../src/lib/drafts/types.ts) |
| 修改 | [`src/lib/drafts/validation.ts`](../../src/lib/drafts/validation.ts) |

### 租赁成交（11）

| 变动 | 文件 |
| --- | --- |
| 修改 | [`src/app/api/lease-submission/adminActions.test.ts`](../../src/app/api/lease-submission/adminActions.test.ts) |
| 修改 | [`src/app/lease-submission/__tests__/lease-close-protection.test.tsx`](../../src/app/lease-submission/__tests__/lease-close-protection.test.tsx) |
| 修改 | [`src/app/lease-submission/components/CompanyRegistryField.tsx`](../../src/app/lease-submission/components/CompanyRegistryField.tsx) |
| 修改 | [`src/app/lease-submission/components/LeaseAdminActions.tsx`](../../src/app/lease-submission/components/LeaseAdminActions.tsx) |
| 修改 | [`src/app/lease-submission/components/LeaseCompanyField.tsx`](../../src/app/lease-submission/components/LeaseCompanyField.tsx) |
| 修改 | [`src/app/lease-submission/components/LeasePasteEntry.tsx`](../../src/app/lease-submission/components/LeasePasteEntry.tsx) |
| 修改 | [`src/app/lease-submission/components/LeaseTransactionWorkspaceForm.tsx`](../../src/app/lease-submission/components/LeaseTransactionWorkspaceForm.tsx) |
| 修改 | [`src/app/lease-submission/components/SubmissionDetailTable.tsx`](../../src/app/lease-submission/components/SubmissionDetailTable.tsx) |
| 修改 | [`src/app/lease-submission/page.tsx`](../../src/app/lease-submission/page.tsx) |
| 修改 | [`src/services/__tests__/leaseTransactionSubmitService.test.ts`](../../src/services/__tests__/leaseTransactionSubmitService.test.ts) |
| 修改 | [`src/services/leaseTransactionSubmitService.ts`](../../src/services/leaseTransactionSubmitService.ts) |

### Stacking Plan（6）

| 变动 | 文件 |
| --- | --- |
| 修改 | [`src/app/api/stacking-plan/[buildingId]/route.ts`](../../src/app/api/stacking-plan/%5BbuildingId%5D/route.ts) |
| 修改 | [`src/components/stacking-plan/StackingPlanInitialization.tsx`](../../src/components/stacking-plan/StackingPlanInitialization.tsx) |
| 修改 | [`src/components/stacking-plan/StackingPlanWorkspace.module.css`](../../src/components/stacking-plan/StackingPlanWorkspace.module.css) |
| 修改 | [`src/components/stacking-plan/StackingPlanWorkspace.tsx`](../../src/components/stacking-plan/StackingPlanWorkspace.tsx) |
| 修改 | [`src/components/stacking-plan/__tests__/StackingPlanWorkspace.focus.test.tsx`](../../src/components/stacking-plan/__tests__/StackingPlanWorkspace.focus.test.tsx) |
| 新增 | [`src/lib/stacking-plan/leaseSteps.ts`](../../src/lib/stacking-plan/leaseSteps.ts) |

### 季度代改、普通季度与补录（12）

| 变动 | 文件 |
| --- | --- |
| 修改 | [`src/app/api/update/admin-override/route.ts`](../../src/app/api/update/admin-override/route.ts) |
| 修改 | [`src/app/update/backfill/Backfill.tsx`](../../src/app/update/backfill/Backfill.tsx) |
| 修改 | [`src/app/update/backfill/backfill.test.tsx`](../../src/app/update/backfill/backfill.test.tsx) |
| 修改 | [`src/app/update/components/AdminQuarterlyEditor.test.tsx`](../../src/app/update/components/AdminQuarterlyEditor.test.tsx) |
| 修改 | [`src/app/update/components/AdminQuarterlyEditor.tsx`](../../src/app/update/components/AdminQuarterlyEditor.tsx) |
| 新增 | [`src/app/update/components/QuarterlyBatchEditor.draft.test.tsx`](../../src/app/update/components/QuarterlyBatchEditor.draft.test.tsx) |
| 修改 | [`src/app/update/components/QuarterlyBatchEditor.tsx`](../../src/app/update/components/QuarterlyBatchEditor.tsx) |
| 修改 | [`src/app/update/components/QuarterlyUpdateWorkspace.reliability.test.tsx`](../../src/app/update/components/QuarterlyUpdateWorkspace.reliability.test.tsx) |
| 修改 | [`src/app/update/components/QuarterlyUpdateWorkspace.tsx`](../../src/app/update/components/QuarterlyUpdateWorkspace.tsx) |
| 修改 | [`src/app/update/quarterlyDraftStore.ts`](../../src/app/update/quarterlyDraftStore.ts) |
| 修改 | [`src/app/update/quarterlySubmissionAttempt.test.ts`](../../src/app/update/quarterlySubmissionAttempt.test.ts) |
| 修改 | [`src/app/update/quarterlySubmissionAttempt.ts`](../../src/app/update/quarterlySubmissionAttempt.ts) |

### 商圈资料与研究（5）

| 变动 | 文件 |
| --- | --- |
| 修改 | [`src/app/map/components/SubmarketDetailPanel.tsx`](../../src/app/map/components/SubmarketDetailPanel.tsx) |
| 修改 | [`src/app/map/components/SubmarketIntelligenceEditor.tsx`](../../src/app/map/components/SubmarketIntelligenceEditor.tsx) |
| 新增 | [`src/app/map/components/SubmarketProfileEditor.draft.test.tsx`](../../src/app/map/components/SubmarketProfileEditor.draft.test.tsx) |
| 修改 | [`src/app/map/components/SubmarketProfileEditor.tsx`](../../src/app/map/components/SubmarketProfileEditor.tsx) |
| 修改 | [`src/app/map/components/useSubmarketWorkspaceDetail.ts`](../../src/app/map/components/useSubmarketWorkspaceDetail.ts) |

### 楼宇与坐标（4）

| 变动 | 文件 |
| --- | --- |
| 修改 | [`src/components/admin/buildings/BuildingDetailDrawer.tsx`](../../src/components/admin/buildings/BuildingDetailDrawer.tsx) |
| 新增 | [`src/components/admin/buildings/BuildingForm.draft.test.tsx`](../../src/components/admin/buildings/BuildingForm.draft.test.tsx) |
| 修改 | [`src/components/admin/buildings/BuildingForm.tsx`](../../src/components/admin/buildings/BuildingForm.tsx) |
| 修改 | [`src/components/admin/buildings/Coordinates.tsx`](../../src/components/admin/buildings/Coordinates.tsx) |

### 数据库通用表格（12）

| 变动 | 文件 |
| --- | --- |
| 修改 | [`src/components/admin/grid/GridPanel.tsx`](../../src/components/admin/grid/GridPanel.tsx) |
| 修改 | [`src/components/admin/grid/MobileRecordList.tsx`](../../src/components/admin/grid/MobileRecordList.tsx) |
| 修改 | [`src/components/admin/grid/RecordFields.tsx`](../../src/components/admin/grid/RecordFields.tsx) |
| 新增 | [`src/components/admin/grid/__tests__/gridCloudDraft.test.tsx`](../../src/components/admin/grid/__tests__/gridCloudDraft.test.tsx) |
| 修改 | [`src/components/admin/grid/__tests__/useGridCrud.test.tsx`](../../src/components/admin/grid/__tests__/useGridCrud.test.tsx) |
| 修改 | [`src/components/admin/grid/__tests__/useXlsxImport.test.tsx`](../../src/components/admin/grid/__tests__/useXlsxImport.test.tsx) |
| 修改 | [`src/components/admin/grid/modals/AddRowForm.tsx`](../../src/components/admin/grid/modals/AddRowForm.tsx) |
| 修改 | [`src/components/admin/grid/modals/ImportPreviewModal.tsx`](../../src/components/admin/grid/modals/ImportPreviewModal.tsx) |
| 修改 | [`src/components/admin/grid/renderers/ForeignKeyEditor.tsx`](../../src/components/admin/grid/renderers/ForeignKeyEditor.tsx) |
| 修改 | [`src/components/admin/grid/useGridCrud.ts`](../../src/components/admin/grid/useGridCrud.ts) |
| 修改 | [`src/components/admin/grid/useGridRecovery.ts`](../../src/components/admin/grid/useGridRecovery.ts) |
| 修改 | [`src/components/admin/grid/useXlsxImport.ts`](../../src/components/admin/grid/useXlsxImport.ts) |

### 季度总表 Excel（5）

| 变动 | 文件 |
| --- | --- |
| 修改 | [`src/components/admin/quarterly-report/QuarterlyExcelActions.tsx`](../../src/components/admin/quarterly-report/QuarterlyExcelActions.tsx) |
| 修改 | [`src/components/admin/quarterly-report/QuarterlyImportDialog.test.tsx`](../../src/components/admin/quarterly-report/QuarterlyImportDialog.test.tsx) |
| 修改 | [`src/components/admin/quarterly-report/QuarterlyImportDialog.tsx`](../../src/components/admin/quarterly-report/QuarterlyImportDialog.tsx) |
| 修改 | [`src/components/admin/quarterly-report/importQuarterlyWorkbook.test.ts`](../../src/components/admin/quarterly-report/importQuarterlyWorkbook.test.ts) |
| 修改 | [`src/components/admin/quarterly-report/importQuarterlyWorkbook.ts`](../../src/components/admin/quarterly-report/importQuarterlyWorkbook.ts) |

### 本地回归测试的前置结构（1）

| 变动 | 文件 |
| --- | --- |
| 修改 | [`src/lib/pitch-v2/__tests__/tour-postgres.test.ts`](../../src/lib/pitch-v2/__tests__/tour-postgres.test.ts) |
