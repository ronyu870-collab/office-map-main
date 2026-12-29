# 复杂编辑、长文与附件草稿验收记录

2026 年 12 月 28 日 · `codex/quarterly-area-master-priority` · 本地验证

8 类业务新增 [31 项表单定义](../../src/lib/drafts/registry.ts)，与前一阶段的 20 项共用草稿状态、恢复、版本和冲突处理。按开工时工作区文件核对本阶段改动，保留已有未提交内容。详见[接入范围](../workspace-drafts.md)和[审计边界](../audit-identity.md)。

## 业务检查

| 入口 | 验证重点 |
| --- | --- |
| Pitch V2、分享和带看 | 超出 20 份仍保留未同步、上传中和冲突稿。需求、追问、原件、改名、大纲、画布和图表可重开。团队范例恢复后不自动发布。另一标签已同步时，中断的编辑从本机归档恢复为独立副本，首次核实团队前的离线原件也可找回。选材按项目隔离，跟进、撤销及登录用户现场试算独立保存。匿名预约不创建草稿 |
| 首页、AI 和地图 | 首页问题、会话新问题与追问、地图选区、导入步骤和评价说明按本人及输入位置隔离。普通重访即使保留地图上下文，也要开始编辑才查草稿。同一会话再次打开时核对问题与原件，检查文件期间暂停发送。恢复不自动发问、识别文件或提交评价 |
| 楼宇资料和 OSS | Markdown 原件与编辑正文分别恢复。照片和待上传队列按原编号重试。重复照片、上传回包丢失、原件缺失和跨设备下载分别处理。上传进度不会被当作完成回执 |
| 季报和周期 | 发布内容、封面与可见范围，单栋目标版本和恢复原因，整季回滚原因，以及调整中的年、季均可恢复。有正式更新时拦截旧版本。恢复不触发执行，最终确认必须重做 |
| 到期线索 | 核实状态、备注、依据及分派选择可恢复。核对来源和正式修订号，正式记录更新后保留当前输入并停止覆盖。旧分派须重新核对 |
| 楼宇配置与分配 | 未提交排序、基准 Excel 原件和预览、勾选项目、目标负责人及展示名称可恢复。核对楼宇清单、可选范围与原值后才写入 |
| 反馈、事项与内部沟通 | 反馈正文、追问、处理说明、截图、沟通内容和回复对象均可恢复。后台回复和用户重新打开事项检查原业务回执。仅附截图或附带说明，丢回执后可返回同一事项按原版本重试。旧回复重放不重复改变事项 |
| 开发计划和路线图 | 10 万字正文、执行记录、截图次序与说明、工作重点和路线图进度可恢复。恢复不发布。截图确认、删图和删除计划均校验正式版本，回读或刷新列表遇到并发修改不会接纳新版本号覆盖他人正文 |

## 自动检查

| 检查 | 本地结果 |
| --- | --- |
| `npm run typecheck` | 0 个错误。关闭增量缓存后再次全量检查通过 |
| 草稿专项 Vitest | 37 个文件、591 项通过，计入全量结果 |
| 全量 Vitest | 664 个文件、6,930 项通过，失败和跳过均为 0 |
| `npm run audit:coverage` | 10 项契约检查通过，检查 40 条写入路由，保留 1 项明示豁免 |
| `npm run lint` | 0 个错误、1,092 条警告。本次涉及文件由 27 条降至 24 条，未新增警告 |
| `npm run build` | 编译和页面生成通过，76 / 76 页。类型由独立全量检查覆盖 |
| PostgreSQL 17 与 Chrome | [工作区和审计验证](../../supabase/tests/workspace-audit/run.mjs) P1 阶段 17 组通过，最终迁移验证见[合并回归](2026-12-29-merged-acceptance.md#数据库和浏览器) |

在与项目改动一致的隔离副本中使用锁文件依赖，未载入部署配置。Node.js 24.24.0、TypeScript 5.9.3、Next.js 16.2.12、Vitest 4.1.6、ESLint 9.39.4。`npm test` 在同一轮启用本机 Chrome 和一次性 PostgreSQL，包含客户阅读器、AI 路由及预约事务。逐项核对 `vitest list --filesOnly`，没有遗漏或重复计数。

最终一轮按原超时配置运行 `npm test -- --maxWorkers=3`，与构建分开。之前有一次咨询版提案导出达到 60 秒超时，最终同一测试约 2.66 秒完成。全量日志仍有 Vite 配置兼容提示、Node 定时器参数警告、jsdom 未实现跨页面导航的提示。退出状态为 0，没有未处理异常。专项检查和全量测试重叠的用例只计一次。

[第二阶段](p0-workspace-drafts.md)记录的 Chrome 中文 PDF 提取差异在本机可复现。部分字体将“金”等汉字与部首共用字形。新生成的提案 PDF 仅校正有明确原文依据的字符映射。保留原文刻意使用的部首。打印时，系统提供 STHeiti 时优先于苹方，避免标题拆成零散字符，并禁用会拆分英文单词的连字。打印字体可能与编辑器略有差别。复查了中文分栏标题、双语摘要、英文短语提取和实际渲染，另有 6 项字符映射检查。

## 实际操作与数据保护

- [长文和画布](../../supabase/tests/workspace-audit/p1-browser.mjs)在 Chrome 中一次插入 99,990 字符，再逐键输入 10 个字符。同步到临时数据库后，在另一独立浏览器配置恢复，逐字核对 10 万字符。在 2560、1920、1440 和 390 像素宽度检查编辑器，未出现页面水平溢出。
- 预存 24 份本机离线提案，含测试用 JPEG。在焦点仍留在页面标题时连续输入中文和数字，核对后台线程、本机暂存、IndexedDB 及重开后的值。长文输入与同步、另一设备恢复、画布编辑这三段各自监测，均未观察到耗时达到 50 毫秒的主线程任务。测试期间正式写入为 0。结果限于本次设备和输入样本。
- [原件与表单](../../src/hooks/__tests__/p1Files.test.tsx)逐项覆盖 31 项入口的停用、编辑和恢复。核对断点重试、重复加入同一文件、临时失败后清除提示、编辑器先关闭再完成最后一次保存、取回原件前的确认，以及归属、路径、大小与类型检查。密码、验证码、分享口令、密钥、最终执行勾选与富文本分段中的疑似敏感输入均有保护。
- PostgreSQL 关闭 TCP，只用一次性本地实例与合成账号。旧版删除和新版归档都保留 Pitch 草稿，归档及恢复各有操作前快照和 A 级审计。已撤销来源权限、旧版本、同编号异内容会被拒绝。核对反馈事务回滚、重复请求和身份隔离。加载原有开发计划写入函数，模拟两个编辑者先后保存，检查版本冲突和成功审计条数。普通保存不逐次进入主审计。前两阶段的离线重开、跨标签页冲突、商圈恢复、季度代改、成交回执等检查一并通过。
- 附加数据库检查通过了到期线索 23 例、租赁审计 13 例、成交转交 23 例、知识检索 8 例、楼宇更名 20 例及合并、楼宇手机编辑 4 项和核心模块审计。通过临时适配器将这几组测试的本机连接限制在同一临时实例的 Unix 套接字上，分别使用独立的合成数据库。另用 PGlite 0.3.14 在内存中执行季报兼容性检查，15 步通过。AI 离线评测 46 项及独立检查通过。以上不重复计入 Vitest 数量。

## 发布与恢复边界

最终按[完整顺序](../workspace-drafts.md#发布依赖和本地验证)在 266 份历史迁移上新增 9 份，共 275 份。第 6 份 [20261229015000_p1_workspace_editors.sql](../../supabase/migrations/20261229015000_p1_workspace_editors.sql)在首个短事务启用行级删除保护，再分批回填。第 7 份单独并发建索引，第 8 份为 `20261229020000_p2_workspace_editors.sql`。隔离库只连续执行新增的 8 份两遍，未重放完整历史库。已打开的旧网页应刷新，才能在截图操作中携带编辑时的版本。此次未连接生产数据库，未部署或推送。没有调用真实 AI、地图或远端对象存储服务，外部接口通过测试替身验证。

文字和原件分别确认同步。跨设备恢复需要相应内容已经上传完成。私有草稿单件上限为 25 MiB，超限或格式不支持的业务文件仅保留在原设备。中断后按原编号核对回执和重试，不承诺从断点字节续传。AI 需求文件在本机检查通过前只保留检查中的状态，此时关闭须重新选文件。未完成同步前清除站点存储、浏览器配额不足或原设备丢失都会影响恢复。

## 本阶段文件清单

相对开工时的工作区，共 119 个文件，新增 18 个，修改 101 个。包括本记录。

### 共用编辑保护与测试（17）

| 变动 | 文件 |
| --- | --- |
| 新增 | [`src/components/__tests__/P1DraftEditors.test.tsx`](../../src/components/__tests__/P1DraftEditors.test.tsx) |
| 修改 | [`src/components/drafts/FormDraftPanel.tsx`](../../src/components/drafts/FormDraftPanel.tsx) |
| 新增 | [`src/components/drafts/LongTextArea.tsx`](../../src/components/drafts/LongTextArea.tsx) |
| 修改 | [`src/components/drafts/ProtectedReasonDialog.tsx`](../../src/components/drafts/ProtectedReasonDialog.tsx) |
| 新增 | [`src/hooks/__tests__/p1Files.test.tsx`](../../src/hooks/__tests__/p1Files.test.tsx) |
| 修改 | [`src/hooks/__tests__/useFormDraft.test.tsx`](../../src/hooks/__tests__/useFormDraft.test.tsx) |
| 修改 | [`src/hooks/useCloudDraft.ts`](../../src/hooks/useCloudDraft.ts) |
| 修改 | [`src/hooks/useDraftAttachments.ts`](../../src/hooks/useDraftAttachments.ts) |
| 新增 | [`src/hooks/useFileFormDraft.ts`](../../src/hooks/useFileFormDraft.ts) |
| 修改 | [`src/hooks/useFormDraft.ts`](../../src/hooks/useFormDraft.ts) |
| 修改 | [`src/lib/drafts/__tests__/formHarness.ts`](../../src/lib/drafts/__tests__/formHarness.ts) |
| 修改 | [`src/lib/drafts/lifecycle.ts`](../../src/lib/drafts/lifecycle.ts) |
| 修改 | [`src/lib/drafts/registry.ts`](../../src/lib/drafts/registry.ts) |
| 修改 | [`src/lib/drafts/security.ts`](../../src/lib/drafts/security.ts) |
| 修改 | [`src/lib/drafts/syncEngine.ts`](../../src/lib/drafts/syncEngine.ts) |
| 修改 | [`src/lib/drafts/types.ts`](../../src/lib/drafts/types.ts) |
| 新增 | [`src/services/__tests__/p1Submission.test.ts`](../../src/services/__tests__/p1Submission.test.ts) |

### 提案、画布与客户跟进（37）

| 变动 | 文件 |
| --- | --- |
| 修改 | [`src/app/api/intelligence/pitch/v2/drafts/route.test.ts`](../../src/app/api/intelligence/pitch/v2/drafts/route.test.ts) |
| 修改 | [`src/app/api/intelligence/pitch/v2/drafts/route.ts`](../../src/app/api/intelligence/pitch/v2/drafts/route.ts) |
| 修改 | [`src/app/api/intelligence/pitch/v2/generate/route.test.ts`](../../src/app/api/intelligence/pitch/v2/generate/route.test.ts) |
| 修改 | [`src/app/api/intelligence/pitch/v2/team-slides/route.test.ts`](../../src/app/api/intelligence/pitch/v2/team-slides/route.test.ts) |
| 修改 | [`src/app/api/intelligence/pitch/v2/team-slides/route.ts`](../../src/app/api/intelligence/pitch/v2/team-slides/route.ts) |
| 修改 | [`src/components/pitch-v2/ApprovedPitchProjects.tsx`](../../src/components/pitch-v2/ApprovedPitchProjects.tsx) |
| 修改 | [`src/components/pitch-v2/BriefAttachments.tsx`](../../src/components/pitch-v2/BriefAttachments.tsx) |
| 新增 | [`src/components/pitch-v2/CanvasDraft.ts`](../../src/components/pitch-v2/CanvasDraft.ts) |
| 修改 | [`src/components/pitch-v2/ClientPitchTools.tsx`](../../src/components/pitch-v2/ClientPitchTools.tsx) |
| 修改 | [`src/components/pitch-v2/ClientProposal.tsx`](../../src/components/pitch-v2/ClientProposal.tsx) |
| 新增 | [`src/components/pitch-v2/PitchDraftArchive.tsx`](../../src/components/pitch-v2/PitchDraftArchive.tsx) |
| 修改 | [`src/components/pitch-v2/PitchPresentation.tsx`](../../src/components/pitch-v2/PitchPresentation.tsx) |
| 修改 | [`src/components/pitch-v2/PitchStudioV2Preview.tsx`](../../src/components/pitch-v2/PitchStudioV2Preview.tsx) |
| 修改 | [`src/components/pitch-v2/PitchWorkbench.tsx`](../../src/components/pitch-v2/PitchWorkbench.tsx) |
| 修改 | [`src/components/pitch-v2/ShareAndBookingManager.tsx`](../../src/components/pitch-v2/ShareAndBookingManager.tsx) |
| 修改 | [`src/components/pitch-v2/SlideCanvas.tsx`](../../src/components/pitch-v2/SlideCanvas.tsx) |
| 修改 | [`src/components/pitch-v2/StudioStart.tsx`](../../src/components/pitch-v2/StudioStart.tsx) |
| 修改 | [`src/components/pitch-v2/__tests__/PitchWorkbench.drafts.test.tsx`](../../src/components/pitch-v2/__tests__/PitchWorkbench.drafts.test.tsx) |
| 修改 | [`src/components/pitch-v2/__tests__/PitchWorkbench.guided.test.tsx`](../../src/components/pitch-v2/__tests__/PitchWorkbench.guided.test.tsx) |
| 修改 | [`src/components/pitch-v2/__tests__/ShareAndBookingManager.test.tsx`](../../src/components/pitch-v2/__tests__/ShareAndBookingManager.test.tsx) |
| 修改 | [`src/components/pitch-v2/__tests__/ai-chaos-workflow.test.tsx`](../../src/components/pitch-v2/__tests__/ai-chaos-workflow.test.tsx) |
| 修改 | [`src/components/pitch-v2/__tests__/approved-pitch-projects.test.tsx`](../../src/components/pitch-v2/__tests__/approved-pitch-projects.test.tsx) |
| 修改 | [`src/components/pitch-v2/__tests__/canvas-editing.test.tsx`](../../src/components/pitch-v2/__tests__/canvas-editing.test.tsx) |
| 修改 | [`src/components/pitch-v2/__tests__/client-pitch-tools.test.tsx`](../../src/components/pitch-v2/__tests__/client-pitch-tools.test.tsx) |
| 修改 | [`src/components/pitch-v2/__tests__/pitch-entry.test.tsx`](../../src/components/pitch-v2/__tests__/pitch-entry.test.tsx) |
| 新增 | [`src/components/pitch-v2/usePitchBriefDraft.tsx`](../../src/components/pitch-v2/usePitchBriefDraft.tsx) |
| 修改 | [`src/components/pitch-v2/useTeamSlides.ts`](../../src/components/pitch-v2/useTeamSlides.ts) |
| 修改 | [`src/lib/pitch-v2/__tests__/draft-cloud.test.ts`](../../src/lib/pitch-v2/__tests__/draft-cloud.test.ts) |
| 修改 | [`src/lib/pitch-v2/__tests__/draft-store.test.ts`](../../src/lib/pitch-v2/__tests__/draft-store.test.ts) |
| 新增 | [`src/lib/pitch-v2/__tests__/pdf-text.test.ts`](../../src/lib/pitch-v2/__tests__/pdf-text.test.ts) |
| 新增 | [`src/lib/pitch-v2/draft-background.ts`](../../src/lib/pitch-v2/draft-background.ts) |
| 修改 | [`src/lib/pitch-v2/draft-cloud.ts`](../../src/lib/pitch-v2/draft-cloud.ts) |
| 修改 | [`src/lib/pitch-v2/draft-store.ts`](../../src/lib/pitch-v2/draft-store.ts) |
| 新增 | [`src/lib/pitch-v2/draft-worker.ts`](../../src/lib/pitch-v2/draft-worker.ts) |
| 新增 | [`src/lib/pitch-v2/pdf-text.ts`](../../src/lib/pitch-v2/pdf-text.ts) |
| 修改 | [`src/lib/pitch-v2/print-slides.ts`](../../src/lib/pitch-v2/print-slides.ts) |
| 修改 | [`src/lib/pitch-v2/stacking-draft.ts`](../../src/lib/pitch-v2/stacking-draft.ts) |

### AI 问题与导入（8）

| 变动 | 文件 |
| --- | --- |
| 修改 | [`src/app/ai/page.test.tsx`](../../src/app/ai/page.test.tsx) |
| 修改 | [`src/components/home/HomeQuestionEntry.tsx`](../../src/components/home/HomeQuestionEntry.tsx) |
| 修改 | [`src/components/home/HomeWorkspace.tsx`](../../src/components/home/HomeWorkspace.tsx) |
| 修改 | [`src/components/home/questionDraft.ts`](../../src/components/home/questionDraft.ts) |
| 修改 | [`src/features/colliers-ai/client/ColliersAiWorkspace.tsx`](../../src/features/colliers-ai/client/ColliersAiWorkspace.tsx) |
| 修改 | [`src/features/colliers-ai/client/TurnFeedback.test.tsx`](../../src/features/colliers-ai/client/TurnFeedback.test.tsx) |
| 修改 | [`src/features/colliers-ai/client/TurnFeedback.tsx`](../../src/features/colliers-ai/client/TurnFeedback.tsx) |
| 修改 | [`src/features/colliers-ai/client/drafts.ts`](../../src/features/colliers-ai/client/drafts.ts) |

### 楼宇资料与上传（8）

| 变动 | 文件 |
| --- | --- |
| 修改 | [`src/app/api/admin/buildings/phase23.test.ts`](../../src/app/api/admin/buildings/phase23.test.ts) |
| 修改 | [`src/app/api/admin/buildings/photos/route.ts`](../../src/app/api/admin/buildings/photos/route.ts) |
| 修改 | [`src/app/api/admin/knowledge-ledger/route.ts`](../../src/app/api/admin/knowledge-ledger/route.ts) |
| 修改 | [`src/components/OSSManager.tsx`](../../src/components/OSSManager.tsx) |
| 修改 | [`src/components/__tests__/OSSManager.test.tsx`](../../src/components/__tests__/OSSManager.test.tsx) |
| 修改 | [`src/components/admin/BuildingsAndMaterialsWorkspace.test.tsx`](../../src/components/admin/BuildingsAndMaterialsWorkspace.test.tsx) |
| 修改 | [`src/components/admin/buildings/BuildingMedia.tsx`](../../src/components/admin/buildings/BuildingMedia.tsx) |
| 修改 | [`src/components/admin/buildings/KnowledgeLedger.tsx`](../../src/components/admin/buildings/KnowledgeLedger.tsx) |

### 季报和填报周期（8）

| 变动 | 文件 |
| --- | --- |
| 修改 | [`src/components/admin/SubmissionManager.reliability.test.tsx`](../../src/components/admin/SubmissionManager.reliability.test.tsx) |
| 修改 | [`src/components/admin/SubmissionManager.tsx`](../../src/components/admin/SubmissionManager.tsx) |
| 修改 | [`src/components/admin/quarterly-report/QuarterlyReportPublishPanel.test.tsx`](../../src/components/admin/quarterly-report/QuarterlyReportPublishPanel.test.tsx) |
| 修改 | [`src/components/admin/quarterly-report/QuarterlyReportPublishPanel.tsx`](../../src/components/admin/quarterly-report/QuarterlyReportPublishPanel.tsx) |
| 修改 | [`src/components/admin/quarterly-report/RestoreVersionDialog.test.tsx`](../../src/components/admin/quarterly-report/RestoreVersionDialog.test.tsx) |
| 修改 | [`src/components/admin/quarterly-report/RestoreVersionDialog.tsx`](../../src/components/admin/quarterly-report/RestoreVersionDialog.tsx) |
| 修改 | [`src/components/admin/quarterly-report/ReviewWorkspace.test.tsx`](../../src/components/admin/quarterly-report/ReviewWorkspace.test.tsx) |
| 修改 | [`src/components/admin/quarterly-report/ReviewWorkspace.tsx`](../../src/components/admin/quarterly-report/ReviewWorkspace.tsx) |

### 租赁到期线索（4）

| 变动 | 文件 |
| --- | --- |
| 修改 | [`src/components/intelligence/LeaseExpiryWorkspace.test.tsx`](../../src/components/intelligence/LeaseExpiryWorkspace.test.tsx) |
| 修改 | [`src/components/intelligence/LeaseExpiryWorkspace.tsx`](../../src/components/intelligence/LeaseExpiryWorkspace.tsx) |
| 修改 | [`src/components/lease/LeaseExpiryTimeline.test.tsx`](../../src/components/lease/LeaseExpiryTimeline.test.tsx) |
| 修改 | [`src/components/lease/LeaseExpiryTimeline.tsx`](../../src/components/lease/LeaseExpiryTimeline.tsx) |

### 楼宇排序、项目分配和展示字段（7）

| 变动 | 文件 |
| --- | --- |
| 修改 | [`src/components/admin/BuildingSortManager.test.tsx`](../../src/components/admin/BuildingSortManager.test.tsx) |
| 修改 | [`src/components/admin/BuildingSortManager.tsx`](../../src/components/admin/BuildingSortManager.tsx) |
| 修改 | [`src/components/admin/DisplayOverridesPanel.tsx`](../../src/components/admin/DisplayOverridesPanel.tsx) |
| 修改 | [`src/components/admin/ProjectAssignmentWorkbench.test.tsx`](../../src/components/admin/ProjectAssignmentWorkbench.test.tsx) |
| 修改 | [`src/components/admin/ProjectAssignmentWorkbench.tsx`](../../src/components/admin/ProjectAssignmentWorkbench.tsx) |
| 修改 | [`src/components/admin/__tests__/administrative-filters.focus.test.tsx`](../../src/components/admin/__tests__/administrative-filters.focus.test.tsx) |
| 修改 | [`src/services/adminApi.ts`](../../src/services/adminApi.ts) |

### 反馈和内部沟通（10）

| 变动 | 文件 |
| --- | --- |
| 修改 | [`src/components/CommunicationBoard.tsx`](../../src/components/CommunicationBoard.tsx) |
| 修改 | [`src/components/CommunicationComposer.tsx`](../../src/components/CommunicationComposer.tsx) |
| 新增 | [`src/components/FeedbackImagePicker.tsx`](../../src/components/FeedbackImagePicker.tsx) |
| 修改 | [`src/components/FeedbackPanel.tsx`](../../src/components/FeedbackPanel.tsx) |
| 修改 | [`src/components/__tests__/feedback-thread.test.tsx`](../../src/components/__tests__/feedback-thread.test.tsx) |
| 修改 | [`src/components/admin/IssueManager.tsx`](../../src/components/admin/IssueManager.tsx) |
| 修改 | [`src/lib/communication/segments.ts`](../../src/lib/communication/segments.ts) |
| 修改 | [`src/services/feedbackAdminApi.ts`](../../src/services/feedbackAdminApi.ts) |
| 修改 | [`src/services/feedbackApi.ts`](../../src/services/feedbackApi.ts) |
| 新增 | [`src/services/feedbackSubmission.ts`](../../src/services/feedbackSubmission.ts) |

### 开发计划和路线图（8）

| 变动 | 文件 |
| --- | --- |
| 修改 | [`src/components/admin/project-management/ProjectManagementModal.tsx`](../../src/components/admin/project-management/ProjectManagementModal.tsx) |
| 修改 | [`src/components/admin/project-management/ProjectManagementWorkspace.test.tsx`](../../src/components/admin/project-management/ProjectManagementWorkspace.test.tsx) |
| 修改 | [`src/components/admin/project-management/dev-plans/DevPlanEditor.tsx`](../../src/components/admin/project-management/dev-plans/DevPlanEditor.tsx) |
| 修改 | [`src/components/admin/project-management/dev-plans/DevPlansWorkspace.tsx`](../../src/components/admin/project-management/dev-plans/DevPlansWorkspace.tsx) |
| 修改 | [`src/components/admin/project-management/dev-plans/PlanImageCard.tsx`](../../src/components/admin/project-management/dev-plans/PlanImageCard.tsx) |
| 修改 | [`src/lib/admin/dev-plans/server.test.ts`](../../src/lib/admin/dev-plans/server.test.ts) |
| 修改 | [`src/lib/admin/dev-plans/server.ts`](../../src/lib/admin/dev-plans/server.ts) |
| 修改 | [`src/services/devPlanApi.ts`](../../src/services/devPlanApi.ts) |

### 数据库、审计和验证材料（12）

| 变动 | 文件 |
| --- | --- |
| 修改 | [`CHANGELOG.md`](../../CHANGELOG.md) |
| 修改 | [`docs/audit-identity.md`](../../docs/audit-identity.md) |
| 新增 | [`docs/verification/p1-workspace-drafts.md`](../../docs/verification/p1-workspace-drafts.md) |
| 修改 | [`docs/workspace-drafts.md`](../../docs/workspace-drafts.md) |
| 修改 | [`scripts/audit-coverage-policy.mjs`](../../scripts/audit-coverage-policy.mjs) |
| 修改 | [`scripts/audit-coverage-policy.node-test.mjs`](../../scripts/audit-coverage-policy.node-test.mjs) |
| 新增 | [`supabase/migrations/20261229015000_p1_workspace_editors.sql`](../../supabase/migrations/20261229015000_p1_workspace_editors.sql) |
| 修改 | [`supabase/tests/workspace-audit/fixture.sql`](../../supabase/tests/workspace-audit/fixture.sql) |
| 修改 | [`supabase/tests/workspace-audit/p0-browser.mjs`](../../supabase/tests/workspace-audit/p0-browser.mjs) |
| 新增 | [`supabase/tests/workspace-audit/p1-browser.mjs`](../../supabase/tests/workspace-audit/p1-browser.mjs) |
| 新增 | [`supabase/tests/workspace-audit/p1-fixture.sql`](../../supabase/tests/workspace-audit/p1-fixture.sql) |
| 修改 | [`supabase/tests/workspace-audit/run.mjs`](../../supabase/tests/workspace-audit/run.mjs) |
