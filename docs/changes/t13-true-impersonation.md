# T13 ｜只读用户模拟与 T15 集成

管理员回复一条反馈后，可以从员工资料进入模拟，看到员工本人的回复、附件、状态、阅读时间和未读红点。即使打开详情、切到通知和市场交流、刷新再退出，员工和管理员原有的已读记录也应保持不变。

## 合并与部署顺序

基于主干 `1a5a9638cbe2900b44033c8dd1f49a5d3a382a35`。本次仅在本地开发和验证。合并各任务后，先在隔离环境按序应用以下迁移，再同步上线服务端、请求拦截和客户端。缺少身份校验函数时，受保护请求会拒绝访问。

| 顺序 | 迁移 | 生效内容 |
| --- | --- | --- |
| 1 | [会话与权限](../../supabase/migrations/20261227020100_true_impersonation_session_and_rls.sql) | 绑定管理员、真实登录、设备和独立模拟会话。切人时一次完成结束旧会话与开启新会话。拒绝模拟中的业务写入。 |
| 2 | [收件箱与反馈](../../supabase/migrations/20261227020200_impersonation_readonly_inbox_and_feedback.sql) | 恢复普通模式的 `feedback_open_thread`。模拟走独立纯读路径，按员工本人计算反馈、通知、提及与季度任务。 |
| 3 | [各业务只读视图](../../supabase/migrations/20261227020300_impersonation_business_readonly_views.sql) | 校验租约、叠楼图、企业库、AI 和 PPT 的数据权限。仅返回当前仍有权限查看的记录与引用。 |

- 每次模拟最多 30 分钟。超时后立即失去读取资格。已有 `pg_cron` 时，迁移登记每分钟收尾的任务。没有调度器时，主动退出或同一登录下次启动也会收尾。为覆盖管理员关机、登出后不再回来的情况，数据库维护方可用已有任务执行 `private.close_expired_impersonations_v1()`，无需向前端账号授予执行权限。
- 第 1 份迁移为执行时已有的业务表和 `storage.objects` 安装写保护。T15 合入其他新表或增添会代用户写入的服务端接口时，也要检查写保护和调用方身份。不要把模拟请求转交给不校验身份的高权限写接口。
- 第 3 份迁移核查既有 AI 和 PPT 授权函数的源码。若出现 `Review changed history dependency`，先比对并复核上游改动和数据可见范围，再更新对应校验与测试。直接跳过检查可能暴露超出员工权限的数据。

## T15 对接点

1. 在用户列表沿用 [useStartUserSimulation](../../src/components/admin/useStartUserSimulation.ts) 的 `simulate`、`entering` 与 `isImpersonating`，同时取出 `error` 和 `clearError`。把错误就近显示在快捷模拟入口，关闭提示时调用 `clearError()`。T13 未修改 T12 的 `UserManager.tsx`。
2. 入口会保存发起页的同源后台网址、页签、查询参数、锚点，以及窗口、列表和资料面板的滚动位置。切人沿用最初入口。仅存于 T12 组件内存的状态、角色筛选和排序无法通过网址重建。若需返回时原样恢复，应由用户列表把它们同步到网址或按登录隔离的页内存储。
3. 合并后用两名权限不同的员工核验切人，覆盖同一登录的两个标签页和断网重试。检查员工本人无权的模块仍显示无权，旧员工数据不会短暂出现。按 Esc 应优先关闭菜单或最上层对话框、退出表格全屏，最后仍停留在模拟状态。
4. 存量 `issue-images` 公开链接保留原行为。数据库限制了模拟时对附件表的直接访问，已知公开网址仍可被持有者访问。若要撤销公开访问，需要另行迁移存量链接和图片分发方式。
5. 企业核验仅搜内部已有记录。AI 历史不会调用模型、补建索引或改写未完成任务。PPT 独立阅读器仅读取已同步的云端草稿与项目，不会读取员工设备上的本地草稿。切换到员工后，编辑、分享、生成和导出均不可用。

## 本地复核

下列命令适用于安装依赖后的 Node.js 24 环境。数据库测试使用仓库合成数据和内存 PostgreSQL 17，无需线上连接。

```sh
npx tsc --noEmit
npx vitest run src/__tests__/impersonation-pg17.test.ts
npm run audit:coverage
```

[数据库回归](../../src/__tests__/impersonation-pg17.test.ts) 从历史迁移和样例数据重建环境，顺序回放三份迁移两次，再运行会话、收件箱、业务模块、AI 与 PPT 四组断言。内存环境沿用项目回放脚本，省略基线未使用的 pgcrypto 扩展安装。生产环境的调度器、托管存储配置和真实员工数据尚未验证。

本地浏览器联动用合成身份和本地请求适配器接入内存数据库。先执行管理员回复并结单，再在 320、390、1440、1920、2560 像素五种宽度下打开详情、查看附件、返回列表、看通知和提及，最后退出模拟。样例中有 102 条未读通知、101 条未读提及。35 次读取后，反馈、评论、阅读回执、通知、消息、提及六组数据逐项比对均未改变。会话和审计表按设计保留开始、切换与结束记录。

本轮类型检查通过，151 个代码和脚本文件的 ESLint 无错误。受影响的 268 个测试文件共 3,331 项通过，其中含搜索与焦点检查指定的 89 个用例。审计覆盖检查通过 9 项规则，涉及 39 个服务端写入口。另有 5 个 PDF 导出测试文件，在项目自带的无浏览器路径上 116 项通过。本机 Chrome 生成的部分中文 PDF 使用部首字形，抽取文字时会把“风口”识别成“⻛⼝”，在原基线也可复现。本次保留原导出实现和断言。

## 文件清单

本次共 169 个文件，新增 27 个，修改 142 个。点击分组展开路径。

<details>
<summary>迁移与数据库回归（7）</summary>

- 新增 [`supabase/migrations/20261227020100_true_impersonation_session_and_rls.sql`](../../supabase/migrations/20261227020100_true_impersonation_session_and_rls.sql)
- 新增 [`supabase/migrations/20261227020200_impersonation_readonly_inbox_and_feedback.sql`](../../supabase/migrations/20261227020200_impersonation_readonly_inbox_and_feedback.sql)
- 新增 [`supabase/migrations/20261227020300_impersonation_business_readonly_views.sql`](../../supabase/migrations/20261227020300_impersonation_business_readonly_views.sql)
- 新增 [`supabase/tests/impersonation/ai_pitch.sql`](../../supabase/tests/impersonation/ai_pitch.sql)
- 新增 [`supabase/tests/impersonation/business.sql`](../../supabase/tests/impersonation/business.sql)
- 新增 [`supabase/tests/impersonation/inbox.sql`](../../supabase/tests/impersonation/inbox.sql)
- 新增 [`supabase/tests/impersonation/session.sql`](../../supabase/tests/impersonation/session.sql)

</details>

<details>
<summary>会话、权限、审计与后台入口（45）</summary>

- 新增 [`src/__tests__/impersonation-pg17.test.ts`](../../src/__tests__/impersonation-pg17.test.ts)
- 修改 [`src/__tests__/service-role-business-read.test.ts`](../../src/__tests__/service-role-business-read.test.ts)
- 修改 [`src/app/api/admin/impersonate/__tests__/route.test.ts`](../../src/app/api/admin/impersonate/__tests__/route.test.ts)
- 修改 [`src/app/api/admin/impersonate/route.ts`](../../src/app/api/admin/impersonate/route.ts)
- 修改 [`src/app/api/admin/managementAccess.ts`](../../src/app/api/admin/managementAccess.ts)
- 修改 [`src/app/api/audit-events/route.ts`](../../src/app/api/audit-events/route.ts)
- 修改 [`src/app/api/system-config/route.ts`](../../src/app/api/system-config/route.ts)
- 修改 [`src/app/settings/__tests__/password-change-session.test.tsx`](../../src/app/settings/__tests__/password-change-session.test.tsx)
- 修改 [`src/app/settings/page.tsx`](../../src/app/settings/page.tsx)
- 修改 [`src/components/ImpersonationBanner.tsx`](../../src/components/ImpersonationBanner.tsx)
- 修改 [`src/components/PageViewTracker.tsx`](../../src/components/PageViewTracker.tsx)
- 修改 [`src/components/SessionProvider.tsx`](../../src/components/SessionProvider.tsx)
- 修改 [`src/components/SessionWarningBanner.tsx`](../../src/components/SessionWarningBanner.tsx)
- 新增 [`src/components/__tests__/ImpersonationBanner.test.tsx`](../../src/components/__tests__/ImpersonationBanner.test.tsx)
- 修改 [`src/components/admin/useStartUserSimulation.ts`](../../src/components/admin/useStartUserSimulation.ts)
- 修改 [`src/components/home/HomeWorkspace.tsx`](../../src/components/home/HomeWorkspace.tsx)
- 修改 [`src/components/home/__tests__/collaboration-behavior.test.tsx`](../../src/components/home/__tests__/collaboration-behavior.test.tsx)
- 修改 [`src/components/home/__tests__/home-behavior.test.tsx`](../../src/components/home/__tests__/home-behavior.test.tsx)
- 修改 [`src/components/layout/WorkspaceShell.tsx`](../../src/components/layout/WorkspaceShell.tsx)
- 修改 [`src/components/ui/Dialog.tsx`](../../src/components/ui/Dialog.tsx)
- 修改 [`src/contexts/ImpersonationContext.test.tsx`](../../src/contexts/ImpersonationContext.test.tsx)
- 修改 [`src/contexts/ImpersonationContext.tsx`](../../src/contexts/ImpersonationContext.tsx)
- 修改 [`src/lib/permissions/__tests__/businessRead.test.ts`](../../src/lib/permissions/__tests__/businessRead.test.ts)
- 修改 [`src/lib/permissions/businessRead.ts`](../../src/lib/permissions/businessRead.ts)
- 修改 [`src/lib/permissions/testing.ts`](../../src/lib/permissions/testing.ts)
- 修改 [`src/lib/server/__tests__/impersonationAuth.test.ts`](../../src/lib/server/__tests__/impersonationAuth.test.ts)
- 新增 [`src/lib/server/__tests__/impersonationGuard.test.ts`](../../src/lib/server/__tests__/impersonationGuard.test.ts)
- 修改 [`src/lib/server/impersonationAuth.ts`](../../src/lib/server/impersonationAuth.ts)
- 新增 [`src/lib/server/impersonationBusinessRead.ts`](../../src/lib/server/impersonationBusinessRead.ts)
- 新增 [`src/lib/server/impersonationGuard.ts`](../../src/lib/server/impersonationGuard.ts)
- 修改 [`src/lib/serverAudit.ts`](../../src/lib/serverAudit.ts)
- 修改 [`src/lib/system-config/client.tsx`](../../src/lib/system-config/client.tsx)
- 修改 [`src/lib/system-config/service.ts`](../../src/lib/system-config/service.ts)
- 新增 [`src/proxy.ts`](../../src/proxy.ts)
- 修改 [`src/services/Auth.ts`](../../src/services/Auth.ts)
- 新增 [`src/services/__tests__/impersonationReturn.test.ts`](../../src/services/__tests__/impersonationReturn.test.ts)
- 修改 [`src/services/__tests__/readingDownloadSession.test.ts`](../../src/services/__tests__/readingDownloadSession.test.ts)
- 修改 [`src/services/__tests__/supabaseAuditFetch.test.ts`](../../src/services/__tests__/supabaseAuditFetch.test.ts)
- 修改 [`src/services/auditService.ts`](../../src/services/auditService.ts)
- 修改 [`src/services/impersonationHeaders.ts`](../../src/services/impersonationHeaders.ts)
- 新增 [`src/services/impersonationReturn.ts`](../../src/services/impersonationReturn.ts)
- 新增 [`src/services/impersonationSession.ts`](../../src/services/impersonationSession.ts)
- 修改 [`src/services/passwordChange.ts`](../../src/services/passwordChange.ts)
- 修改 [`src/services/supabaseAuditFetch.ts`](../../src/services/supabaseAuditFetch.ts)
- 修改 [`src/utils/audit.ts`](../../src/utils/audit.ts)

</details>

<details>
<summary>反馈、通知、市场交流及季度消息（14）</summary>

- 新增 [`src/app/api/communication/__tests__/impersonation-board.test.ts`](../../src/app/api/communication/__tests__/impersonation-board.test.ts)
- 修改 [`src/app/api/communication/route.ts`](../../src/app/api/communication/route.ts)
- 修改 [`src/app/api/notifications/route.test.ts`](../../src/app/api/notifications/route.test.ts)
- 修改 [`src/app/api/notifications/route.ts`](../../src/app/api/notifications/route.ts)
- 修改 [`src/app/update/components/QuarterlyUpdateWorkspace.reliability.test.tsx`](../../src/app/update/components/QuarterlyUpdateWorkspace.reliability.test.tsx)
- 修改 [`src/app/update/components/QuarterlyUpdateWorkspace.tsx`](../../src/app/update/components/QuarterlyUpdateWorkspace.tsx)
- 修改 [`src/components/CommunicationBoard.tsx`](../../src/components/CommunicationBoard.tsx)
- 修改 [`src/components/FeedbackPanel.tsx`](../../src/components/FeedbackPanel.tsx)
- 新增 [`src/components/__tests__/feedback-impersonation.test.tsx`](../../src/components/__tests__/feedback-impersonation.test.tsx)
- 修改 [`src/components/notifications/NotificationBell.test.tsx`](../../src/components/notifications/NotificationBell.test.tsx)
- 修改 [`src/components/notifications/NotificationBell.tsx`](../../src/components/notifications/NotificationBell.tsx)
- 修改 [`src/hooks/useFeedbackThread.ts`](../../src/hooks/useFeedbackThread.ts)
- 修改 [`src/services/feedbackApi.ts`](../../src/services/feedbackApi.ts)
- 修改 [`src/services/feedbackThread.ts`](../../src/services/feedbackThread.ts)

</details>

<details>
<summary>AI 历史与 PPT 项目（29）</summary>

- 修改 [`src/app/api/intelligence/pitch/v2/drafts/route.ts`](../../src/app/api/intelligence/pitch/v2/drafts/route.ts)
- 修改 [`src/app/api/intelligence/pitch/v2/projects/route.ts`](../../src/app/api/intelligence/pitch/v2/projects/route.ts)
- 修改 [`src/app/api/intelligence/pitch/v2/shares/route.ts`](../../src/app/api/intelligence/pitch/v2/shares/route.ts)
- 修改 [`src/components/pitch-v2/PitchEntry.tsx`](../../src/components/pitch-v2/PitchEntry.tsx)
- 新增 [`src/components/pitch-v2/PitchHistoryReader.tsx`](../../src/components/pitch-v2/PitchHistoryReader.tsx)
- 修改 [`src/components/pitch-v2/__tests__/pitch-entry.test.tsx`](../../src/components/pitch-v2/__tests__/pitch-entry.test.tsx)
- 修改 [`src/components/pitch-v2/client.ts`](../../src/components/pitch-v2/client.ts)
- 新增 [`src/components/pitch-v2/history.module.css`](../../src/components/pitch-v2/history.module.css)
- 修改 [`src/features/colliers-ai/client/ColliersAiWorkspace.tsx`](../../src/features/colliers-ai/client/ColliersAiWorkspace.tsx)
- 修改 [`src/features/colliers-ai/client/MessageContent.tsx`](../../src/features/colliers-ai/client/MessageContent.tsx)
- 修改 [`src/features/colliers-ai/client/api.ts`](../../src/features/colliers-ai/client/api.ts)
- 修改 [`src/features/colliers-ai/client/drafts.ts`](../../src/features/colliers-ai/client/drafts.ts)
- 修改 [`src/features/colliers-ai/client/http.ts`](../../src/features/colliers-ai/client/http.ts)
- 新增 [`src/features/colliers-ai/client/impersonationHistory.test.tsx`](../../src/features/colliers-ai/client/impersonationHistory.test.tsx)
- 修改 [`src/features/colliers-ai/client/workspace.module.css`](../../src/features/colliers-ai/client/workspace.module.css)
- 修改 [`src/features/colliers-ai/server/conversations.ts`](../../src/features/colliers-ai/server/conversations.ts)
- 修改 [`src/features/colliers-ai/server/history.ts`](../../src/features/colliers-ai/server/history.ts)
- 新增 [`src/features/colliers-ai/server/historyReader.test.ts`](../../src/features/colliers-ai/server/historyReader.test.ts)
- 新增 [`src/features/colliers-ai/server/historyReader.ts`](../../src/features/colliers-ai/server/historyReader.ts)
- 修改 [`src/features/colliers-ai/server/http.ts`](../../src/features/colliers-ai/server/http.ts)
- 修改 [`src/features/colliers-ai/server/testFixture.ts`](../../src/features/colliers-ai/server/testFixture.ts)
- 修改 [`src/features/colliers-ai/server/tools.test.ts`](../../src/features/colliers-ai/server/tools.test.ts)
- 修改 [`src/features/colliers-ai/server/tools/leaseExpiry.ts`](../../src/features/colliers-ai/server/tools/leaseExpiry.ts)
- 修改 [`src/features/colliers-ai/server/tools/read.ts`](../../src/features/colliers-ai/server/tools/read.ts)
- 修改 [`src/lib/pitch-v2/__tests__/draft-cloud.test.ts`](../../src/lib/pitch-v2/__tests__/draft-cloud.test.ts)
- 修改 [`src/lib/pitch-v2/draft-cloud.ts`](../../src/lib/pitch-v2/draft-cloud.ts)
- 修改 [`src/lib/pitch-v2/draft-store.ts`](../../src/lib/pitch-v2/draft-store.ts)
- 新增 [`src/lib/pitch-v2/history-reader.ts`](../../src/lib/pitch-v2/history-reader.ts)
- 修改 [`src/lib/pitch-v2/http.ts`](../../src/lib/pitch-v2/http.ts)

</details>

<details>
<summary>地图、叠楼图和销售资料（28）</summary>

- 修改 [`src/app/api/map/building-photos/__tests__/route.test.ts`](../../src/app/api/map/building-photos/__tests__/route.test.ts)
- 修改 [`src/app/api/map/building-photos/route.ts`](../../src/app/api/map/building-photos/route.ts)
- 修改 [`src/app/api/map/sales-materials/__tests__/route.test.ts`](../../src/app/api/map/sales-materials/__tests__/route.test.ts)
- 修改 [`src/app/api/map/sales-materials/route.ts`](../../src/app/api/map/sales-materials/route.ts)
- 修改 [`src/app/api/map/submarket-cover/__tests__/route.test.ts`](../../src/app/api/map/submarket-cover/__tests__/route.test.ts)
- 修改 [`src/app/api/stacking-plan/[buildingId]/__tests__/route.test.ts`](../../src/app/api/stacking-plan/%5BbuildingId%5D/__tests__/route.test.ts)
- 修改 [`src/app/api/stacking-plan/[buildingId]/route.ts`](../../src/app/api/stacking-plan/%5BbuildingId%5D/route.ts)
- 修改 [`src/app/map/MapClient.tsx`](../../src/app/map/MapClient.tsx)
- 修改 [`src/app/map/__tests__/FloatingBuildingList.comparison.test.tsx`](../../src/app/map/__tests__/FloatingBuildingList.comparison.test.tsx)
- 修改 [`src/app/map/__tests__/SalesMaterialsPanel.test.tsx`](../../src/app/map/__tests__/SalesMaterialsPanel.test.tsx)
- 修改 [`src/app/map/__tests__/WorkspaceBuildingDetail.test.tsx`](../../src/app/map/__tests__/WorkspaceBuildingDetail.test.tsx)
- 修改 [`src/app/map/components/FloatingBuildingList.tsx`](../../src/app/map/components/FloatingBuildingList.tsx)
- 修改 [`src/app/map/components/MapWorkbenchView.tsx`](../../src/app/map/components/MapWorkbenchView.tsx)
- 修改 [`src/app/map/components/WorkspaceBuildingDetail.tsx`](../../src/app/map/components/WorkspaceBuildingDetail.tsx)
- 修改 [`src/app/map/components/sales-materials/SalesMaterialDetails.tsx`](../../src/app/map/components/sales-materials/SalesMaterialDetails.tsx)
- 修改 [`src/app/map/components/sales-materials/SalesMaterialTiming.tsx`](../../src/app/map/components/sales-materials/SalesMaterialTiming.tsx)
- 修改 [`src/app/map/components/sales-materials/SalesMaterialViewer.tsx`](../../src/app/map/components/sales-materials/SalesMaterialViewer.tsx)
- 修改 [`src/app/map/components/sales-materials/SalesMaterialsPanel.tsx`](../../src/app/map/components/sales-materials/SalesMaterialsPanel.tsx)
- 修改 [`src/app/map/map-building-popup.css`](../../src/app/map/map-building-popup.css)
- 修改 [`src/app/map/map-workbench.css`](../../src/app/map/map-workbench.css)
- 修改 [`src/components/stacking-plan/StackingPlanWorkspace.module.css`](../../src/components/stacking-plan/StackingPlanWorkspace.module.css)
- 修改 [`src/components/stacking-plan/StackingPlanWorkspace.tsx`](../../src/components/stacking-plan/StackingPlanWorkspace.tsx)
- 修改 [`src/components/stacking-plan/__tests__/StackingPlanWorkspace.focus.test.tsx`](../../src/components/stacking-plan/__tests__/StackingPlanWorkspace.focus.test.tsx)
- 修改 [`src/lib/stacking-plan/readSnapshot.ts`](../../src/lib/stacking-plan/readSnapshot.ts)
- 修改 [`src/services/__tests__/buildingPhotoGalleryReading.test.ts`](../../src/services/__tests__/buildingPhotoGalleryReading.test.ts)
- 修改 [`src/services/buildingPhotosClient.ts`](../../src/services/buildingPhotosClient.ts)
- 修改 [`src/services/map/buildingPhotoGallery.ts`](../../src/services/map/buildingPhotoGallery.ts)
- 修改 [`src/services/salesMaterialsClient.ts`](../../src/services/salesMaterialsClient.ts)

</details>

<details>
<summary>租约、企业核验与填报（23）</summary>

- 修改 [`src/app/api/company-registry/route.test.ts`](../../src/app/api/company-registry/route.test.ts)
- 修改 [`src/app/api/company-registry/route.ts`](../../src/app/api/company-registry/route.ts)
- 修改 [`src/app/api/intelligence/lease-expiry/route.test.ts`](../../src/app/api/intelligence/lease-expiry/route.test.ts)
- 修改 [`src/app/api/intelligence/lease-expiry/route.ts`](../../src/app/api/intelligence/lease-expiry/route.ts)
- 修改 [`src/app/api/lease-submission/fuzzy-search/route.ts`](../../src/app/api/lease-submission/fuzzy-search/route.ts)
- 修改 [`src/app/api/lease-transactions/expiry/route.ts`](../../src/app/api/lease-transactions/expiry/route.ts)
- 修改 [`src/app/api/update/preview-provenance/route.test.ts`](../../src/app/api/update/preview-provenance/route.test.ts)
- 修改 [`src/app/lease-submission/__tests__/lease-table-interaction.test.tsx`](../../src/app/lease-submission/__tests__/lease-table-interaction.test.tsx)
- 修改 [`src/app/lease-submission/__tests__/lease-workspace-read.test.tsx`](../../src/app/lease-submission/__tests__/lease-workspace-read.test.tsx)
- 新增 [`src/app/lease-submission/__tests__/readonly-company-registry.test.tsx`](../../src/app/lease-submission/__tests__/readonly-company-registry.test.tsx)
- 新增 [`src/app/lease-submission/components/ReadonlyCompanyRegistry.tsx`](../../src/app/lease-submission/components/ReadonlyCompanyRegistry.tsx)
- 修改 [`src/app/lease-submission/components/SubmissionDetailTable.tsx`](../../src/app/lease-submission/components/SubmissionDetailTable.tsx)
- 修改 [`src/app/lease-submission/history/page.tsx`](../../src/app/lease-submission/history/page.tsx)
- 修改 [`src/app/lease-submission/page.tsx`](../../src/app/lease-submission/page.tsx)
- 修改 [`src/components/lease/LeaseExpiryTimeline.module.css`](../../src/components/lease/LeaseExpiryTimeline.module.css)
- 修改 [`src/components/lease/LeaseExpiryTimeline.test.tsx`](../../src/components/lease/LeaseExpiryTimeline.test.tsx)
- 修改 [`src/components/lease/LeaseExpiryTimeline.tsx`](../../src/components/lease/LeaseExpiryTimeline.tsx)
- 修改 [`src/components/lease/useLeaseExpiryAccess.ts`](../../src/components/lease/useLeaseExpiryAccess.ts)
- 修改 [`src/lib/company-registry/client.ts`](../../src/lib/company-registry/client.ts)
- 修改 [`src/lib/company-registry/names.ts`](../../src/lib/company-registry/names.ts)
- 修改 [`src/lib/leaseExpiry/server.ts`](../../src/lib/leaseExpiry/server.ts)
- 修改 [`src/services/leaseExpiryApi.ts`](../../src/services/leaseExpiryApi.ts)
- 修改 [`src/services/leaseExpiryTimelineApi.ts`](../../src/services/leaseExpiryTimelineApi.ts)

</details>

<details>
<summary>相关读取接口和权限回归（13）</summary>

- 修改 [`src/app/api/admin/quarterly-reports/route.test.ts`](../../src/app/api/admin/quarterly-reports/route.test.ts)
- 修改 [`src/app/api/admin/transfer-submission/__tests__/route.test.ts`](../../src/app/api/admin/transfer-submission/__tests__/route.test.ts)
- 修改 [`src/app/api/intelligence/management/readiness/route.test.ts`](../../src/app/api/intelligence/management/readiness/route.test.ts)
- 修改 [`src/app/api/quarterly-research/route.test.ts`](../../src/app/api/quarterly-research/route.test.ts)
- 修改 [`src/app/api/quarterly-research/v2/route.test.ts`](../../src/app/api/quarterly-research/v2/route.test.ts)
- 修改 [`src/app/api/quarterly-research/v2/route.ts`](../../src/app/api/quarterly-research/v2/route.ts)
- 修改 [`src/app/api/research/ai/route.test.ts`](../../src/app/api/research/ai/route.test.ts)
- 修改 [`src/app/api/research/ai/route.ts`](../../src/app/api/research/ai/route.ts)
- 修改 [`src/components/intelligence/LeaseExpiryWorkspace.test.tsx`](../../src/components/intelligence/LeaseExpiryWorkspace.test.tsx)
- 修改 [`src/components/intelligence/LeaseExpiryWorkspace.tsx`](../../src/components/intelligence/LeaseExpiryWorkspace.tsx)
- 修改 [`src/lib/admin/dev-plans/server.test.ts`](../../src/lib/admin/dev-plans/server.test.ts)
- 修改 [`src/lib/business-core/queries/queries.test.ts`](../../src/lib/business-core/queries/queries.test.ts)
- 修改 [`src/lib/quarterly-research/dynamicPublications.ts`](../../src/lib/quarterly-research/dynamicPublications.ts)

</details>

<details>
<summary>验证、依赖及说明（10）</summary>

- 修改 [`CHANGELOG.md`](../../CHANGELOG.md)
- 新增 [`docs/changes/t13-true-impersonation.md`](../../docs/changes/t13-true-impersonation.md)
- 修改 [`package-lock.json`](../../package-lock.json)
- 修改 [`package.json`](../../package.json)
- 修改 [`scripts/audit-coverage-policy.mjs`](../../scripts/audit-coverage-policy.mjs)
- 修改 [`scripts/audit-coverage-policy.node-test.mjs`](../../scripts/audit-coverage-policy.node-test.mjs)
- 修改 [`scripts/performance/verify-feedback-thread.mjs`](../../scripts/performance/verify-feedback-thread.mjs)
- 修改 [`scripts/search-focus-coverage.json`](../../scripts/search-focus-coverage.json)
- 修改 [`scripts/verification/phase6-ui.mjs`](../../scripts/verification/phase6-ui.mjs)
- 修改 [`scripts/verification/unified-replay-pg17.node-test.mjs`](../../scripts/verification/unified-replay-pg17.node-test.mjs)

</details>
