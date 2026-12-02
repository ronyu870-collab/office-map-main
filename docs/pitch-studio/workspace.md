# Pitch Studio 工作台（阶段 05）

1.1 扩建：参见[模板生态与验证](template-ecosystem.md)、[完整目录](template-catalog.md)及[许可迁移](template-sources.md)。以下阶段记录保留其历史范围。

## 基线与入口

依赖阶段 04 提交 `d9912a4f467ea8b3c1ec993765f99465273b87c8`，保留 `colliers-pitch/1`、模板注册、原研究报告与既有 API。独立分支 `codex/pitch-studio-05-workspace`；依赖 PR #312，未合并 main，未执行生产迁移。

`/intelligence/pitch` 继续复用网站导航、会话、公共按钮、Dialog、Tooltip 和主题变量。首页入口由已有 `PITCH_STUDIO_ENABLED` 与数据库试点开关及有效授权控制。模拟身份一律拒绝。客户端按真实账号、有效身份、角色和登录会话隔离；刷新同一会话的令牌不销毁草稿。没有浏览器持久化业务内容，退出或切换账号即卸载私人编辑状态。

普通界面提供快速生成、企业素材库、模板中心、我的 Pitch。维护者另有管理中心；管理员才显示分类、主题目录、权限范围、导出及生成失败汇总。动态模板根据既有独立数据授权过滤，地图、Stacking Plan 与面积区间分布沿用前阶段未开放状态。

## 使用路径

1. 按项目、模板或素材开始；只需项目名称、语言与已授权区域，可不绑定楼宇。客户、业务、默认季度、说明和关联楼宇可稍后补充。
2. 模板配置选择已发布的公司、成员、案例或研究资产；多个成员和案例可以组合。数据模板仍经过同一个可信适配器查询，保留参数与快照。
3. 企业素材选择器支持搜索、标签、分页、多选和通用布局；未发布或过期素材不会默认列出。工作台亦可添加私人自定义图文。
4. 中央预览直接读取保存的 SlideScene。桌面两侧面板可收起，内容区宽度可调整，全屏预览可缩放；手机采用添加、预览、编辑三个面板，保持同一业务能力。
5. 页面篮子支持单页切换、多选、复制、删除、拖拽、前后移动按钮和 `Alt + 方向键` 排序。图片与文字预览来自实际页面；示例缩略图由共享渲染器生成并明确标为模板示例。
6. 页面标题、正文、图片和布局变化只在私人 Pitch 保存。正式数据的表格与图表不开放任意数值改写。重新配置数据或资产参数通过后台重新生成整组页面；旧内容保留至成功提交。
7. 自动保存以 900ms 空闲为默认，也可手动保存。保存当前页、项目上下文与顺序，再次进入从服务端恢复。我的 Pitch 提供搜索、最近编辑、复制、重命名、归档、软删除和恢复。
8. 导出当前、选中或全部 PPTX，以及单页 PNG/SVG、对应数据 Excel。收到启动回执只显示生成中；只有实际文件进入私有存储并完成哈希校验才显示下载。

## 持久化与冲突

新增 `pitch_workspace_states` 保存上下文、当前页、页面来源和生成参数。原 `pitch_projects.version` 充当乐观并发版本。所有修改经服务端严格输入校验；浏览器不能提交 Scene、XML、查询或 SQL。

`workspace_save` 在同一个数据库事务中锁项目、比较 `expectedVersion`、记录原版本、校验所有原资产与媒体、重排及保存页面，并增加版本号。一个窗口的旧版本不会覆盖另一个窗口的新内容。冲突时保留本地编辑，提供重新读取和另存编辑副本；副本以原修订记录的页面标识映射，不能按最新页面数组下标错配内容。

最近 30 个保存前版本保存在私有修订表，恢复也经过当前授权复核并建立新版本。原素材版本和原文件不因项目编辑而改写或删除。项目软删除可以恢复；不是永久清除数据的接口。

用户修改标题、正文或图片会记录用户输入与来源，标为手工编辑，限制对客导出。自定义图文同样默认内部使用；引用的企业图片保留原始文件与页码，测试来源会传播测试标记。项目上下文中的客户名和私人说明不自动进入正式幻灯片或备注。

## 真实执行器

`POST /api/intelligence/pitch/workspace` 的 `start` 首先创建持久任务，Next `after` 在响应后执行 `runWorkspaceTask`，而非假队列或浏览器计时器。

- 状态为 queued / processing / completed / failed / cancelled；持久化参数、原始项目版本、尝试次数、租约与错误。
- 每项目最多一个有效生成任务，每账号最多两个；领取使用行锁与工作令牌，不能重复提交。
- 排队租约 90 秒，领取后租约 55 秒，执行器受 45 秒信号约束。状态读取将过期任务明确置为失败；失败任务最多尝试 3 次，原项目已变化时须重新生成。
- 业务生成产物使用独立私人来源项目；新页面与 completed 状态在一个事务提交。取消与最终提交串行，取消后不会替换旧页面。
- 浏览器关闭不等于取消；明确取消会写持久状态。单页生成失败不删除旧页面，也不阻断其余页面。进度请求或完成后的页面读取中断时可重查，保留旧预览；新页面实际读入后才恢复导出。

整套提案的失败任务在重新打开原项目后仍可重试。工作台使用原任务 ID，按保存的策划确认记录重核项目版本、签名与来源，成功后提供打开子稿的入口。缺少确认记录或复核未通过时，返回规划重新核对。

重型布局、字体、PPTX、解析器和渲染能力只在服务端及所需路由加载。素材管理和模板维护界面按需加载。预览以两个并发请求加载，缓存当前账号内最近 100 个场景；模板示例的进程缓存只含合成内容。列表与素材搜索使用服务端分页，不调用 AI。

## 导出与安全

迁移 `20261125201503_pitch_studio_workspace.sql` 不新增生产授权或资产。新增公开编辑状态表启用 RLS，客户端只读，原件和导出仍位于私有 bucket。修订、偏好和任务表在 private schema，不允许浏览器直接访问。

源资产和生成资产仍绑定原版本，动态来源仍由原权限与快照复核。新工作台项目不能通过复制或编辑绕开原资产的发布、有效期、业务授权或对客披露。

选页范围属于不可变导出参数；同一导出 ID 不能重放不同的页面集合。生成开始时冻结页面版本，项目随后变化会令未完成的导出失败，避免文件混合两个版本。已经生成的文件记录独立 `authorization_snapshot`，前序文件首次进入工作台时，仅在页面版本完全匹配时冻结实际来源；无法复核的旧文件拒绝下载或重放，不能用新页面来源替代。历史下载仍检查当时的资产版本与媒体权限；当前项目编辑不改变旧文件。

素材撤权后，作者可从列表或直链打开修复视图。失效页仅显示页 ID 和页序，合法页经独立核验后可预览。删除或替换失效页会校验项目版本，重排并记录审计。返回正常工作台后按最新页重新核验导出资格，历史文件仍按原授权清单检查。整稿依赖撤权或无法安全定位影响时，视图引导重新生成，正文和导出保持受限。

导出沿用持久任务、进度、有限期限、私有存储和受控下载；无函数临时目录长期文件，也无正文、备注或截图向外部模型发送。

## 验证与复现

```sh
npm run verify
SEARCH_FOCUS_BASE_SHA=d9912a4f467ea8b3c1ec993765f99465273b87c8 node scripts/search-focus-gate.mjs
PITCH_TEST_ALLOW_LOCAL=disposable PITCH_TEST_PG_PORT=<专用PG17端口> node supabase/tests/pitch-studio/workspace.mjs
```

数据库脚本只接受显式隔离标记，并创建与销毁自己的测试数据库。生成文件：`tmp/pitch-workspace-fixtures/隔离工作台_全套.pptx` 和 `隔离工作台_选中页面.pptx`。这些是合成测试资料，不是高力国际真实客户案例。

真实 Auth、PostgREST、Storage 与生产构建 HTTP 回归使用专用本地 Supabase：

```sh
PITCH_TEST_ALLOW_LOCAL=disposable PITCH_TEST_REUSE_BUILD=true \
PITCH_AUTH_STATUS=<专用本地Supabase状态JSON路径> \
node scripts/verification/verify-pitch-studio-http.mjs
```

此脚本会执行迁移并生成隔离账号，不能指向生产环境。可加 `PITCH_WORKSPACE_BROWSER=true`、`PERF_PLAYWRIGHT_MODULE` 和相应浏览器通道执行自动化桌面／手机闭环；这是实现者布局与功能检查，无人工审批步骤。CI 必须运行 PG17、输入焦点测试、真实 HTTP 与上述三个尺寸的浏览器功能回归；隔离截图和结果保留 7 天。

## 当前边界

- 每 Pitch 最多 50 页，工作台按一组模板内容逐次生成；每次编辑请求最多 24 KiB，过大需分批保存，服务端明确反馈而非截断。
- 自动分页的长内容按整组重新生成；对于已分页页面，普通编辑不直接改写局部正文。主题或布局改变分页数量时明确提示重新生成整组，保留旧页面。
- PPT 仍使用 PowerPoint 原生文本、表格、图表等对象。预览采用捆绑字体的字形，Office 端字体替换可能产生细微差异，建议安装 Noto Sans SC。
- 设计主题在工作台可切换、在管理中心可查看版本；新增设计主题仍须代码注册与渲染验证，未开放任意 CSS／JSON 主题直接发布。
- 管理中心展示当前管理范围与运行汇总，权限授予仍由原有管理员权限流程维护；不会通过模板参数扩大数据权限。生成失败由原项目所有者在工作台重试。
- 不提供多人实时协同、任意画布拖动、AI 深度分析或未开放地图导出。所有素材事实需正式维护、核对与发布。

## 本地验收记录

- 全工程：类型与审计检查通过；Lint 无错误（仓库既有 975 条警告）；414 个测试文件、3,162 项测试通过；生产构建通过。
- 搜索与输入焦点门槛：39 个测试文件、355 项测试通过，保留旧分类输入回归并覆盖新工作台的输入、中文输入法、延迟搜索及保存。
- 真实 PG17：工作台 15 组行为与权限场景，以及前序基础、素材库、业务模板回归通过。测试 PPTX 的原生文本、图表及选页结构通过 OOXML 验证；9 页完整样例经 Office 转换检查中文与实际排版。
- 真实 Auth / PostgREST / Storage / Next 生产构建：工作台增量闭环及前序文件导出通过；1440、390、320 宽度验证收起面板、无横向溢出、编辑保存、重新进入和实际导出可下载。
- 修正数据库字典浏览器回归的旧固定总数断言，改为从维护的源字段核对；桌面、手机及非管理员拒绝检查通过。

上述均为明确标识的隔离资料与合成正式季度测试源；未向生产素材库写入企业事实或客户案例。实际业务员工上线前仍需按既有管理入口配置真实授权与发布正式资产，不以测试资料代替。

### 桌面工作台渲染验收

复用 Verify 工作流的隔离 GoTrue／PostgREST／Storage 和 PG17 环境，沿用工作流中的本地凭据及 Playwright 模块配置，以 `PITCH_WORKSPACE_BROWSER=true` 运行 `node scripts/verification/verify-pitch-studio-http.mjs`。脚本从真实登录后的生产构建生成 `tmp/pitch-workspace-browser/workspace-1440x900.png` 和 `workspace-1280x800.png`，同时覆盖 390 和 320 宽度。桌面图按视口裁切，可检查项目栏和画布控件各占一行、中央画布上沿、右栏分组和对齐。

无 Docker 时，可使用真实页面和场景渲染器配合合成数据做视觉验收。以下命令输出到 `/tmp/pitch-step2-visuals/`。浏览器脚本拦截认证和 Pitch API，适用于版面检查。

```sh
node scripts/verification/preview-pitch-step2.mjs

NEXT_PUBLIC_SUPABASE_URL=https://example.supabase.co NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_fixture npm run build
npm run start -- --hostname 127.0.0.1 --port 3291
```

在另一个终端运行以下命令。已有 `playwright-core` 时，可将 `PERF_PLAYWRIGHT_MODULE` 指向现有安装。脚本优先使用系统 Chrome。

```sh
npm install --prefix /tmp/pitch-step2-visuals/node --no-save playwright-core
PERF_PLAYWRIGHT_MODULE=/tmp/pitch-step2-visuals/node/node_modules/playwright-core \
  node scripts/verification/preview-pitch-step2.mjs http://127.0.0.1:3291
```

如果还要查看 PPTX 经 Office 兼容软件排版后的结果，在装有 LibreOffice 和 Poppler 的机器上运行以下命令。

```sh
soffice --headless --convert-to pdf --outdir /tmp/pitch-step2-visuals /tmp/pitch-step2-visuals/step2-fixtures.pptx
pdftoppm -r 144 -png /tmp/pitch-step2-visuals/step2-fixtures.pdf /tmp/pitch-step2-visuals/office
```

## 阶段 06 联动

左侧“辅助”提供自然语言单页配置、素材推荐、可编辑提纲与获批的可选理解。当前页面可主动“推荐为企业素材”，不会自动共享私人草稿。模型与资料授权、恢复及成本边界见第六阶段说明。 详见 [AI 与持续学习](ai-intelligence.md)。
