# 只读用户模拟与后台集成

管理员回复一条反馈后，可以从员工资料进入模拟，看到员工本人的回复、附件、状态、阅读时间和未读红点。即使打开详情、切到通知和市场交流、刷新再退出，员工和管理员原有的已读记录也应保持不变。

## 合并与部署顺序

同步 #489 后，先在隔离环境按时间顺序回放以下 11 份迁移。部署时按实际迁移记录核对已执行项，确保最后一项生效，再同步更新服务端、请求拦截和客户端。模拟依赖的身份校验函数缺失时，受保护请求会拒绝访问。

| 顺序 | 迁移 | 生效内容 |
| --- | --- | --- |
| 1 | [用户与项目分配](../../supabase/migrations/20261227010100_p0_user_and_assignment_guards.sql) | 目录统计使用 `admin_user_assignment_impact_v1`。改派和离职释放都要复核原负责人及项目版本。 |
| 2 | [历史恢复与档案保护](../../supabase/migrations/20261227010200_p0_quarterly_restore_and_enrichment_guards.sql) | 还原季度记录、审核资料补全前核对旧版本。删除楼宇时核对八类关联，包括前端不可读的来源和调研记录。 |
| 3 | [AI 预算范围](../../supabase/migrations/20261227010300_p0_ai_budget_scope_guard.sql) | 约束 AI 预算写入的范围和权限。 |
| 4 | [会话与权限](../../supabase/migrations/20261227020100_true_impersonation_session_and_rls.sql) | 绑定管理员、真实登录、设备和独立模拟会话。切人时一次完成结束旧会话与开启新会话。拒绝模拟中的业务写入。 |
| 5 | [收件箱与反馈](../../supabase/migrations/20261227020200_impersonation_readonly_inbox_and_feedback.sql) | 恢复普通模式的 `feedback_open_thread`。模拟走独立纯读路径，按员工本人计算反馈、通知、提及与季度任务。 |
| 6 | [各业务只读视图](../../supabase/migrations/20261227020300_impersonation_business_readonly_views.sql) | 校验租约、叠楼图、企业库、AI 和 PPT 的数据权限。仅返回当前仍有权限查看的记录与引用。 |
| 7 | [季报草稿与发布状态](../../supabase/migrations/20261227030100_quarterly_report_draft_and_status.sql) | 草稿与已发布季报分开保存。给新建的草稿表安装模拟写保护，首次执行就要生效。 |
| 8 | [备份账户权限](../../supabase/migrations/20261227040100_backup_definer_permissions.sql) | 保留三个应用角色的显式授权，撤销两项共享函数的默认执行权。备份预检沿用原白名单。 |
| 9 | [楼宇改派与转存量](../../supabase/migrations/20261227040200_building_assignment_guards.sql) | 档案改派核验分配版本并可撤回。转存量后归档当季及后续供应分配，保留历史季度和所有提交。 |
| 10 | [季度主档面积](../../supabase/migrations/20261228001000_quarterly_master_area_guard.sql) | #489 的面积校验与普通提交规则。 |
| 11 | [季度代改与恢复兼容](../../supabase/migrations/20261228002000_quarterly_area_and_restore_guards.sql) | 统一代改入口，按锁定的主档面积复核恢复值，并保留主档与楼书版本校验。 |

### 兼容性与使用影响

- 升级前已登录的员工应重新登录。模拟、PPT 草稿同步、成交转交和市场消息写入需要由服务器核验的设备绑定。旧设备退出不影响新登录。草稿同步提示登录已更新时，请保留此浏览器的本地数据，在原浏览器用同一账号重登，未同步的修改会继续上传。
- 反馈归属不随邮箱改变。历史记录只有在存在唯一、已提交、与原始记录相符的数据库插入审计时才能自动归属。没有该证据的旧反馈保留在后台，员工端和模拟端看不到。不要只凭当前邮箱批量补归属。
- 已转存量的历史项目只对有明确关联且状态一致的记录补归档，按当前开放填报期划分。
- 云盘上传签名有效期为 10 分钟。路径最初预留 12 分钟，上传中每 4 分钟通过原回执续期至随后 12 分钟，签名本身不延期。每次续期的登录核验和请求共用 12 秒超时。若续期持续失败，浏览器按最后确认的截止时间提前 2 分钟中止传输，给云端留出收尾时间。确认完成或取消未发送的文件后释放路径。已发送的文件即使取消也保留占用，到期后先核对云端对象，发现新文件时停止操作并提示刷新。排队期间签名过期的文件会在开传前重新申请。移动等其他写操作满 14 分钟停止发起新写入，15 分钟后不再占用路径。
- OSS 建议开启版本控制，并为服务身份授予读写及删除指定版本的权限。已有版本号时精确复制和删除。未开启版本控制或没有版本号的旧对象按 ETag 和大小核对，复制完成后重新核对目标和来源。发现变化时保留原件，按提示刷新目录。未版本化的桶无法原子合并最后一次核对与删除，请避免从控制台或其他程序同时改写同一路径。
- 第 8 份迁移严格检查两项共享函数的有效权限。仅当 `colliers_backup` 实际拥有 `cron.job_run_details` 的删除权时才尝试收回，并重查结果。若撤权后仍有权限，迁移会告警并列出原授权方及对应的 `REVOKE DELETE` 命令，保留前两项函数的撤权结果。请由告警列明的授权方在 Supabase 控制台 SQL Editor 核查受影响角色和继承关系后执行，受托管限制时联系平台处理。必须重跑原备份权限预检，通过前暂停备份。
- 每次模拟最多 30 分钟。超时后立即失去读取资格。`pg_cron` 可用且有调度权限时，迁移登记每分钟收尾的任务。缺少扩展、函数或权限时会提示维护方手动安排每分钟执行 `private.close_expired_impersonations_v1()`，无需向前端账号授权。没有调度器时，主动退出或同一登录下次启动也会收尾。
- `020100` 为执行时已有的业务表和 `storage.objects` 安装写保护，并让 AI 额度准入与模拟开始使用同一登录锁。以后新增表或服务端写入口时，仍须检查写保护和调用方身份。不要把模拟请求转交给不校验身份的高权限写接口。
- `020300` 核查既有 AI 和 PPT 授权函数的源码。若出现 `Review changed history dependency`，先比对并复核上游改动和数据可见范围，再更新对应校验与测试。直接跳过检查可能暴露超出员工权限的数据。

## T15 集成行为与复核重点

1. [用户目录](../../src/components/admin/UserManager.tsx) 显示快捷模拟失败的原因，关闭提示或重新发起时清除错误。后台的反馈通知带有 `issueId`。旧通知仅在读取时从有效的反馈标识补全跳转地址。
2. 发起页的同源地址保留页签、用户、筛选、排序和锚点。姓名、邮箱、电话等搜索内容仅存于按管理员和登录会话隔离的标签页存储，网址只带 `search=local`。切换员工沿用最初入口，退出后恢复窗口、列表和资料面板的滚动位置。
3. 复核时用两名权限不同的员工核验切人，覆盖同一登录的两个标签页和断网重试。检查员工本人无权的模块仍显示无权，旧员工数据不会短暂出现。按 Esc 应优先关闭菜单或最上层对话框、退出表格全屏，最后仍停留在模拟状态。
4. 存量 `issue-images` 公开链接保留原行为。数据库限制了模拟时对附件表的直接访问，已知公开网址仍可被持有者访问。若要撤销公开访问，需要另行迁移存量链接和图片分发方式。
5. 企业核验仅搜内部已有记录。AI 历史不会调用模型、补建索引或改写未完成任务。PPT 独立阅读器仅读取已同步的云端草稿与项目，不会读取员工设备上的本地草稿。切换到员工后，编辑、分享、生成和导出均不可用。

## 本地复核

下列命令适用于安装依赖后的 Node.js 24 环境。数据库测试使用仓库合成数据和内存 PostgreSQL 17，无需线上连接。

```sh
npx tsc --noEmit
npx vitest run src/__tests__/impersonation-pg17.test.ts
npm run audit:coverage
```

[数据库回归](../../src/__tests__/impersonation-pg17.test.ts) 从历史迁移和样例数据重建环境，顺序回放 11 份迁移两次，每轮调用 [备份身份预检](../../scripts/backup/permissions.mjs) 并检查函数授权、楼宇关联和季报草稿写保护，再运行账号、会话、收件箱、业务模块、AI 与 PPT 五组断言。内存环境沿用项目回放脚本，省略基线未使用的 pgcrypto 扩展安装。生产环境的调度器、托管存储配置和真实员工数据尚未验证。

使用本地 PostgreSQL 17 时，指定 `PG17_BIN` 为含 `initdb`、`pg_ctl` 和 `psql` 的工具目录。安装 pgcrypto、pg_trgm、pgvector 及 pg_cron 后，可在仓库根目录运行以下测试。脚本使用临时实例与本地套接字，并检查跨连接竞争、发布与回滚、定时收尾和重复审计。两条命令各自从空数据库顺排整个仓库的迁移，再重复执行本分支迁移，分别验证没有调度器和启用定时任务的情形。

```sh
T15_PG_CRON=0 node --test --test-name-pattern="T15 admin" scripts/verification/unified-replay-pg17.node-test.mjs
T15_PG_CRON=1 node --test --test-name-pattern="T15 admin" scripts/verification/unified-replay-pg17.node-test.mjs
```

## T13 原分支验证记录

下列数量和限制记录的是 T13 合并前的状态。T15 已调整提案的打印字体与连字，保留 PDF 原文搜索断言。

本地浏览器联动用合成身份和本地请求适配器接入内存数据库。先执行管理员回复并结单，再在 320、390、1440、1920、2560 像素五种宽度下打开详情、查看附件、返回列表、看通知和提及，最后退出模拟。样例中有 102 条未读通知、101 条未读提及。35 次读取后，反馈、评论、阅读回执、通知、消息、提及六组数据逐项比对均未改变。会话和审计表按设计保留开始、切换与结束记录。

本轮类型检查通过，151 个代码和脚本文件的 ESLint 无错误。受影响的 268 个测试文件共 3,331 项通过，其中含搜索与焦点检查指定的 89 个用例。审计覆盖检查通过 9 项规则，涉及 39 个服务端写入口。另有 5 个 PDF 导出测试文件，在项目自带的无浏览器路径上 116 项通过。本机 Chrome 生成的部分中文 PDF 使用部首字形，抽取文字时会把“风口”识别成“⻛⼝”，在原基线也可复现。本次保留原导出实现和断言。

## T13 原分支文件清单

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
