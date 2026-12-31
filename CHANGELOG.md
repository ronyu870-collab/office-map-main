# 管理员季度填报 · 子市场汇总行

- 在「全部楼宇」选择子市场后，固定显示上季和本季的面积加权净有效租金、总供应面积、总空置面积与空置率。按当前等级、整个子市场统计，未来供应另列，空置率仅使用有效空置样本。
- 本季随编辑预览，冲突草稿跳过，历史参考只读正式数据。保留原汇总窗口及填报、提交和导出流程。

# 未发布 — 市场交流与成交填报

- 首页交流预览改为最近 7 条，宽屏短消息同行显示，按可见消息匹配英文署名。公告和常用入口缩减留白。统一搜索在宽屏上并排显示标签与输入框，成交数据库压缩行距和详情留白。
- 新增成交默认展开识别区，指南与示例按需查看，草稿操作和代填入口合并到标题行。保留原文、核对、冲突提示和提交规则。

# 未发布 — 楼宇档案面积提示

- 档案筛选与健康检查只统计缺可租面积的楼宇。季度状态单独显示，已有正式记录但总面积待补时可按楼名和季度进入填报管理。

# 未发布 — 12 月 30 日 租赁成交识别

- 成交识别单独使用专业档，增加单笔判定、数值证据核验、口述纠错和楼宇候选确认。切换不同手录楼宇时清空旧档案属性，同名保留。

# 未发布 — 12 月 29 日 主线合并与回归

- 季度填报支持个人按子市场筛选。管理员可按等级预览含本人未提交修改的子市场汇总。
- 季度代改保留主档和楼书版本校验，区分主档备注与季度备注。只改主档备注时也记录变更事实和请求编号，不记备注原文。
- 个人草稿新增已发布公告编辑和楼宇资料核验，共 76 项在用、4 项保留。模拟期间禁止查看和同步私人草稿，退出待确认时仍保持只读。
- 审计回执保留模拟起止配对，另一位管理员强制退出时不改变原会话归属。云盘跨版本共享操作占用记录，上传及目录操作仍核对冲突。
- 主线保留 `20261228020000` 的行级权限优化及 `20261228021000` 的起租年月迁移原文。本次顺延 8 份审计与草稿迁移，另加 1 份起租修订兼容增量。详见[合并回归记录](docs/verification/2026-12-29-merged-acceptance.md)和[迁移顺序](docs/workspace-drafts.md#发布依赖和本地验证)。

# 未发布 — 12 月 28 日 租赁成交填报

- 普通用户和管理员修改成交时，核对新版本与本次提交的各项内容。返回旧记录或内容不符时，保留输入和草稿，提示核对后重试。
- 新增成交须选择起租年月或注明未知。旧页面仍可提交，修改旧成交保留已采集月份和行业。月份按月初统一处理，旧记录不批量改写。主线迁移 `20261228021000` 只应用一次，填报不再采集行业，修订保留已有分类。第 5 份支持新旧客户端，第 9 份仅补修订兼容性并只读复核。
- 普通业务在审计或草稿服务异常时可继续提交。账号、模拟登录、受保护下载和备份仍核验审计。修复损坏缓存、回执误认、重复归档、上传卡住及响应流取消无超时等问题。

# 未发布 — 12 月 28 日 个人草稿中心与审计健康

- 首页和共用页头可打开个人草稿中心，按模块查未提交、冲突和历史版本。点击后才加载，恢复不提交、不发布。跨标签改写被拒绝的超限长文时，旧稿仍可在原浏览器单独导出。
- 新增公告、用户与角色、系统设置、AI 管理、锁定原因、保留期限、分享设置、成交转交和文件改名等保护。该阶段覆盖 74 项启用表单，合并后增至 76 项。密码、验证码、访问密钥和最终确认不保存。匿名客户须明确同意才在当前标签页暂存预约资料 30 分钟。
- 认证和业务记录可按同一账号前后各 30 分钟联查，支持区分服务端权威与前端行为。审计健康显示草稿积压、成功率、耗时和模块覆盖率，仅提供聚合数据。自动保存不逐条进入主审计。
- 发件箱分开处理新事件与重试。整批等待 8 秒超时或数据库取消后逐级缩批，成功投递后逐级恢复。单条累计失败 10 次转人工处理。健康页显示最长等待、死信和两张表含索引占用。已投递超过 14 天的发件箱记录分批压缩。受保护下载链接及文件响应放行前，初始写入、嵌套来源审计和最终确认合计最多等待 3 秒。失败返回禁止缓存的 503 并取消已生成的流。文件准备和传输另计。
- 提案回填前就启用行级删除保护，无草稿账号仍可回滚。同一草稿并发恢复只发一次归档请求。多编辑器共享同步与恢复调度，匿名预约重试只在内存保留限时摘要和编号。
- 发布以 266 份既有迁移为基线，按[完整顺序](docs/workspace-drafts.md#发布依赖和本地验证)执行 9 份新增迁移（共 275 份），最后一份为 `20261229021000_lease_start_compatibility.sql`。合并后在原生 PostgreSQL 17 上逐份重放全部历史迁移，再按顺序执行新增迁移两遍。两份并发索引须逐条自动提交，提案回填分段提交。随后部署投递和压缩任务，再更新接口及网页。详见[接入说明](docs/workspace-drafts.md)、[审计口径](docs/audit-identity.md)和[四阶段验收记录](docs/verification/p2-and-final-acceptance.md)。

# 未发布 — 12 月 28 日 复杂编辑、长文与附件草稿

- Pitch V2、Colliers AI、楼宇资料上传、季报、到期线索、楼宇配置、反馈沟通和项目管理接入草稿恢复。匿名客户预约保持原有提交与授权流程。
- 提案归档可恢复，待同步、冲突和待传原件不受本机 20 份缓存目标限制。开发计划覆盖 10 万字正文与截图。未上传完成的原件仍需在原浏览器续传。
- 修复部分 Mac 字体导致的提案 PDF 复制、检索时中文字符异常和英文断词。打印字体可能与编辑器略有差别。
- `20261229015000_p1_workspace_editors.sql` 分批回填提案标识，索引另行并发创建。详见[接入说明](docs/workspace-drafts.md)及[验收记录](docs/verification/p1-workspace-drafts.md)。

# 未发布 — 12 月 28 日 高风险填报与编辑草稿

- 管理员季度代改、租赁成交、季度总表导入、普通季度与历史补录、楼宇、商圈研究、数据库通用表格和 Stacking Plan 接入私人草稿。支持离线重开、版本恢复与冲突保留。高频保存不进入主审计列表。
- 季度代改与顾问个人草稿分开。总表导入可从原件和校对进度恢复，按成功回执续传。租赁新增可同时保留多笔，旧稿可手动载入。商圈研究仍需明确点击“保存并展示”才会公开。
- 本阶段变更包含在 `20261229014000_p0_workspace_editors.sql` 中。详见[接入说明](docs/workspace-drafts.md)及[验收记录](docs/verification/p0-workspace-drafts.md)。

# 未发布 — 12 月 28 日 云端草稿底座与审计中心

- 编辑页可按需接入云端草稿，支持离线续传、跨标签冲突保留、附件核验、版本恢复和提交回执。退出登录后隔离本机副本。第一阶段保留原有业务表单的草稿路径，见[接入说明](docs/workspace-drafts.md)。
- 审计中心按批次展示季度提交，保留每条修改与改前改后值。管理员代改保留权威记录，历史补录自动保存不再逐次写审计。首屏访问等身份确认后补发，常规接口的审计在响应后执行。
- 审计主表索引已拆到独立迁移。审计健康增加积压、重试、草稿冲突、附件、权限拒绝和代恢复指标。

# 未发布 — 12 月 28 日 团队成交汇总

- 团队汇总和我的提交改为整页滚动，表头跟随导航，翻页回到表格顶部。团队汇总在中等宽度压缩短列，窄屏保留横向滑动，全屏独立滚动。极矮窗口可滚动到分页，隐藏面板刷新不影响当前阅读位置。
- 仅搬迁显示和校验原址与面积变化，非搬迁提交清除手录原址标记。收紧列筛选菜单，支持快跳、调整每页条数与指定页码。

# 未发布 — 12 月 28 日 季度填报登录恢复

- 角色读取失败时区分登录失效、角色缺失、模拟状态异常和网络错误。正常读取不增加请求，权限不变。
- 失效用户可重新登录进入本人填报页，原账号本机草稿按账号、季度和分类恢复。强制改密仍优先，管理员预览不随登录恢复。

# 12 月 28 日 季度填报与总表导出提速

- 顶栏导出复用当前看板一分钟内的存量数据。换季、刷新、导入、恢复、重新排序或离开核查页后重新读取。未来供应仍按导出时读取。并发读取共用人员目录，按首屏精确总数结束分页。
- 迁移 `20261228020000_optimize_rls_initplan_queries.sql` 仅将 44 条策略中的管理员和当前用户判断改为每条语句计算一次，保留授权和模拟只读约束。

# 未发布 — 12 月 28 日 网页研报第一阶段全量升级与版本并存上线

- 研究报告中心支持「系列 → 期次 → 阅读版本」三层目录，默认打开 2026 年第二、三季度季报与 11 月企业办公需求洞察的最新阅读版，完整保留历史阅读版、季报传统演示稿及新旧版本对照；统一跨期检索、系列去重计数、URL 状态与工作区返回恢复，清理「实时数据」「商圈」等文案红线。
- 季报正式阅读与 29 季历史走势示意在服务端彻底分离；2026Q3 七区空置率争议环比暂停排名并保留单点口径回填配置，明确区分 2026 年内剩余供应与后两年全年预测、43 万㎡待核期间仅留集中附录，恢复运河商务区与乙级原定义。企业专题严格按原选项核对 11 题 62 项比例、统一 0–100% 图表比例尺并收紧措辞。
- 新版季报与企业专题支持完整 A4 PDF 正式打印（不含示意数据、内部照片及来源编号）；有权限的管理员可将季报正式柱图、散点图（保留选中高亮）或自动回退的同源表格单独加入 Pitch 提案并复核来源；项目照片按需加载并在关闭或切换身份后释放。所有既有旧版 URL、传统演示稿与原始数据包保持冻结零改动。

# 未发布 — 12 月 28 日 当季填报按最新主档面积复核

- **上线前须先应用迁移** `supabase/migrations/20261228001000_quarterly_master_area_guard.sql`。普通填报和管理代改首次写入时锁定存量楼宇主档，拒绝过期面积。相同请求重试仍返回原回执。
- 普通填报仅同步本人实际修改的业主、物业。同步管理员新版、载入正式记录或仅改报价时保留回显，不覆盖主档。提交成功后立即清除编辑标记并同步云端草稿，断网时保留本机待同步副本。旧草稿未记录修改来源，需重新编辑对应字段才会同步。
- 管理员首次代填和 Excel 首次导入只发送有改动的业主、物业。Excel 逐字段核对导出原值，避免覆盖导出后更新的主档。通过模板校验但缺少对应原值列的表格，仍按当前最新填报值或主档默认值比对。
- 恢复历史版本按当前有效主档面积预览并重算空置率，历史空置面积超限时阻止恢复。主档面积无效时沿用历史面积。
- 「我的楼宇」和「全部楼宇」每成功导入一个分类就刷新，失败时列明已完成和待重试的分类。刷新分析或在同一浏览器标签页重新选择原文件时只跳过已成功的项目，保留同分类未勾选项。
- 主档面积调大时先复核空置上限。提交期间面积变化会保留草稿并提示重算确认。管理端独立保留面积勾选，手机按钮至少 44 像素高。
- Excel 导入优先使用有效主档面积。导入后按最新正式记录重算，保留本地修改，同一字段有冲突时由管理员选择。
- 存量楼宇标明与上季的面积差异。主档面积无效时保留历史兜底，未来供应和历史补报口径不变。
- 同步管理后台分支后，最后执行 `20261228002000_quarterly_area_and_restore_guards.sql`，让普通代改和历史恢复同时核对主档面积、修改意图及楼书版本。

# 未发布 — 12 月 27 日 管理后台整合与交接保护

- 从用户目录或资料页发起模拟，失败时可查看原因并重试。退出后恢复原用户、搜索、筛选和排序。搜索文字只保存在当前登录的标签页内，手机可直接排序和模拟。
- 新反馈提醒直达对应工单。切换工单保留各自的回复草稿。负责人、项目类型或季度变化时重新核对交接范围，清除旧选择和未提交的改派确认。
- 楼宇体检筛选支持前进、返回和重置。删除楼宇时在同一事务内复查八类关联。附件下架需确认，操作结果同步至知识库台账。待入库只统计可以立即入库的资料。
- 租赁成交导入按成交日期优先匹配，日期缺失时用年份与季度。修正 macOS Chrome 导出提案 PDF 时部分中文字和英文连字不能按原文搜索的问题。
- 强退后旧登录不能重开模拟或补写草稿、转交、消息。模拟不记录客户浏览或预约，不提供下载。反馈按账号归属，证据不足的历史工单留给管理员核对。
- 管理员同时改权限时保留至少一名可用管理员。用户资料、楼宇改派、季度发布与回滚、AI 预算都核验确认时的版本。转存量后归档并释放当季和后续供应分配。
- 恢复历史或导入旧表时，只同步明确改动并确认的主档字段。PPT 草稿同步遇到旧登录会提示重新登录，保留本机草稿，重登后续传。
- 云盘上传、移动和重命名时预留目标路径。慢上传自动续期，登录验证或续期持续失败时提前停止传输。未发送的文件取消后立即释放路径，已发送的文件保留占用，到期后先核对云端文件。有版本号的文件按版本处理，旧文件和未开启版本控制的桶按文件标识及大小核对，无法确认时保留原件并提示刷新目录。
- 九份数据库迁移按时间顺序执行。模拟写保护覆盖季报草稿和 AI 管理额度，过期会话只生成一次结束记录。托管定时任务权限不足时会提示手动设置，30 分钟超时校验仍生效。定时任务日志仍有删除权限时提示原授权方收回，不影响关键函数撤权，备份仍需通过权限预检。详见[模拟权限与迁移顺序](docs/changes/t13-true-impersonation.md)。

# 未发布 — 12 月 27 日 用户模拟只读查看员工实况

- 管理员可在顶部查看模拟员工、角色和持续时间，直接切人或退出并返回原后台位置。登录失效或校验失败时暂停浏览，同一登录的其他标签页同步切换。
- 反馈、最新回复、附件、通知和市场交流提及按员工本人的记录显示。打开详情、返回或刷新都保留员工和管理员的未读状态。
- 租约到期、叠楼图、企业库、AI 会话和 PPT 云端项目按员工权限只读展示。模拟期间禁止写入业务数据、外部核验、模型调用和自动保存。开始、切换和结束均按独立模拟会话配对审计。

# 未发布 — 12 月 25 日 上季补录提交后即时回显与历史参考自动刷新

- 「上季补录」和「历史补录」空状态对所有角色开放一键查看已齐全楼宇；补录提交后若当前分类待补录已清零，自动切至「已齐全」展示刚提交的数值。
- 填报人在「上季补录」提交成功后，返回「季度数据填报」主表时自动静默刷新「历史参考」及管理员「前三季度对比」，无需手动刷新页面且不丢失当季草稿。

# 未发布 — 12 月 25 日 管理员当季填报一键前三季度对比

- 所有管理员账号在「季度数据填报」的「我的楼宇」和「全部楼宇」视图中新增「前三季度对比」一键开关（默认收起，普通填报人与预览/模拟模式不可见）。
- 展开后按时间顺序展示当前季度之前三个季度的正式数据（总面积、报价、物业费、表面租金、免租期、净有效租金、空置面积、空置率），自动忽略草稿记录、缺项显示「—」，并支持「定位本季填报列」和移动端同步对照；不改动数据库与提交逻辑。

# 未发布 — 12 月 25 日 季度补录云端草稿、进度追踪与自动同步

- 「上季补录」和「历史补录」草稿自动保存到云端，换设备可继续填报；离线与多端并发冲突时保留本页修改、不静默覆盖云端。
- 管理员在「历史补录」新增「填报进度」视图，可按填报人与楼宇查看未开始、草稿未提交、已提交及仍缺项状态与最后更新时间；他人未提交草稿数值仅本人可见。
- 补录提交成功后在同一事务内同步并锁定至「季度更新数据」，支持部分字段补录、保留已有正式表数值与环比口径，重试幂等且不重放历史回执。
- 上线前需应用 `20261225100000_backfill_cloud_sync.sql`，仅新增私有草稿表与更新补录读写提交函数，不批量回写历史数据。

# 未发布 — 12 月 25 日 成交识别与楼宇更名

- 新增成交支持粘贴消息、语音转写和表格，先核对差异再填入。模型不可用时保留原文并切换本地解析。需求类型帮助浮层移至页面顶层。
- 楼宇更名兼容北京城市写法，自动保留原名与已有别名。冲突指出具体名称，保存回执与目录刷新分别反馈。
- 发布前依次应用 20261225090000、20261225091000 两个迁移，更新楼宇保存回执和成交手录标记。新增与修订保留租金预估、手录状态和成交日期。

# 未发布 — 12 月 25 日 租赁成交补录、楼宇详情与列筛选

- 成交填报开放 2000–2050 年的全部季度。新增记录默认当前季度，编辑和恢复草稿保留原选择。统一保存提示、必填标记和新租定义浮层。
- 地图项目详情采用三列经营指标，概览、行情和资料页统一操作行，图片保留单一看图入口。
- 成交汇总列筛选同屏显示关键词、选项搜索和已选数量，长名单独立滚动。同步调整管理表格筛选输入框。

# 未发布 — 12 月 24 日 季度补录对比与面积更正

- 「上季补录」和「历史补录」默认收起前三季度对比。展开后按时间顺序显示补录季度之前三个季度的正式数据，缺项显示为「—」。
- 管理员可在「历史补录」更正单栋楼宇的当季总面积。空置率随面积重算，提交时须注明原因。保留原提交记录，楼宇档案和其他季度不变，正式数据仍需核查发布。
- 上线前先应用 `20261224095500_backfill_comparison_area.sql`，更新补录读写函数，不回写既有数据。

# 未发布 — 12 月 23 日 季度历史补录

- 本季填报在历史记录旁新增「上季补录」。本季负责人只可补前一季度的缺项，换人后按当前分配核验。两个季度的草稿和提交相互独立。
- 填报管理新增「历史补录」，可按季度、子市场、本季负责人筛选，分子市场导出并导入 Excel。管理员更正已有值须记录原因。保留原记录，提交后沿用核查发布流程。
- 上线前需先应用 `20261223043000_quarterly_backfill.sql`。仅新增补录读写、权限和回执，不批量回写任何历史数据。

# 未发布 — 12 月 18 日 PPT Studio 穷尽式高密度商业模板引擎、结构化可编辑占位框与招商代理全链路重构

- [高密度商业页生成器](src/lib/pitch-v2/high-density-slides.ts)、[大纲编排](src/lib/pitch-v2/classic-generation.ts)与[成稿生成器](src/lib/pitch-v2/generator.ts)全面打通 13 种高阶商办与咨询版式（项目亮点诊断 `project-highlights`、三情景客群/分层定价表 `scenario-options`、分层渠道架构 `layered-architecture`、五级去化漏斗 `funnel-stages`、6 个月四条线甘特路线图 `workstream-roadmap`、流程/矩阵/优劣对比/团队/价值主张/市场概览/案例/费用），终结招商代理提案连续 4 页退化为稀疏要点页、目录截断后半程页面及 6 个月周期被忽略的问题；同期升级市场走势页自动识别季度企稳拐点（如环比回升）并直接核算项目与商圈均值差距，竞品对比表自动剔除全列相同的冗余商圈/季度列并补齐「较主推楼宇租金差」与顶部洞察结论。
- [对客脱敏引擎](src/lib/shared-intelligence/delivery/desensitization.ts)与[服务端研报检索](src/lib/pitch-v2/server-data.ts)修复两项线上成稿硬伤：精准收窄独立机密标签正则，彻底消除正常商务短语（如「前期保密 / 交易保密 / 看房保密」）被误遮蔽为 `〔已遮蔽〕` 的问题；清理季度研报中的区位图示意注脚（`按报告区位图重绘，地块位置为示意`），并提升未来供应与供需研判类实质内容的排序权重。
- [画布文本组件](src/components/pitch-v2/CanvasText.tsx)、[画布渲染器](src/components/pitch-v2/SlideCanvas.tsx)、[图表引擎](src/lib/pitch-v2/print-slides.ts)、[PDF/PPTX 排版引擎](src/lib/pitch-v2/themes.ts)与[32 套模板库](src/components/pitch-v2/slide-templates.ts)落地「真实底表数据 + 可编辑占位框」双轨呈现与五大行商业级排印规范：为 `【待填：...】 / 【待业主核定：...】` 槽位采用同主题单色极细虚线下划线提示（克制不杂乱）并支持点击原地改写；折线图全面启用紧缩纵轴（告别 0 起步压扁曲线）与直接数据点标值；对比表自动按行数拉满行高并消除表头折行；修复高力品牌封底（`colliers-signature`）在网页、PDF 与 PPTX 三端均未渲染行动与团队联系卡的问题；全面重做全部 32 套模板库预设，杜绝单行空白敷衍占位。

# 未发布 — 12 月 18 日 Colliers AI 横向柱图漏标修复、图文 PDF 分节排版精修与流式细节打磨

- **图表完整性与防断号修复**：[图表配置](src/features/colliers-ai/chartOptions.ts)与[回答展示组件](src/features/colliers-ai/client/MessageContent.tsx)修复横向柱状图因固定标签高度叠加防重叠检测导致偶数列楼宇名称整行消失、小数在换行时被拆断（如 `142.\n35`）的问题；同步优先展示完整无缺值主图并将正文图集页签收束至 4 个以内，消除页签拥挤与缺项空柱霸屏。
- **图文 PDF 标题、执行摘要与分节精修**：[PDF 简报引擎](src/features/colliers-ai/server/briefPdfHtml.ts)、[指标洞察](src/features/colliers-ai/server/briefInsights.ts)与[导出接口](src/features/colliers-ai/server/http.ts)放宽顾问标题提取上限并自动去除「（顾问备忘录）」尾缀，将开篇核心结论直接置入顶部执行摘要卡（消除重复标题与自动摘要口径冲突），修复带序号的速览表空标题残留与加粗正文句误升格为小标题的问题，并保持表头单位与中文万元金额整洁不折断。
- **正文表格防裁切与轻盈进度条**：[工作区样式](src/features/colliers-ai/client/workspace.module.css)允许正文 Markdown 表格表头自然换行并优化列距，避免 6 列选址速览表右侧地铁列被裁切，同步将底部流式状态条收敛为轻盈紧凑的行内提示条。

# 未发布 — 12 月 18 日 Colliers AI 查数进度卡重做、全宽可读性排版、东二环映射修复与首页推荐题升级

- **东二环商圈映射与终轮强制成稿**：[目录别名解析](src/lib/business-core/queries/catalog.ts)、[快捷引用候选项](src/features/colliers-ai/client/composerHelpers.ts)与[对话引擎](src/features/colliers-ai/server/http.ts)将「东二环 / 东直门」统一映射至数据库正式商圈「东城商务区」，并在单轮最大步数的最后一步强制关闭工具调用（`toolChoice: 'none'`），彻底根治因商圈别名空查耗尽步数、未写出正文就退出的问题。
- **优雅的查数研究进度与零杂讯输出**：[回答展示组件](src/features/colliers-ai/client/MessageContent.tsx)与[工作区样式](src/features/colliers-ai/client/workspace.module.css)彻底取消思考查数阶段在屏幕中间乱蹦原始数据大表的行为，改为精致的逐项研究步骤进度卡；本轮已有有效结果与正文时自动隐藏中间试探失败的空查提示，并对重复的直接交付表按证据去重；同步调整主图优先级使走势对比题在页面主图与导出 PDF 中优先呈现走势双图。
- **全宽阅读排版、去数据库腔表达与首页 4 题焕新**：[工作区样式](src/features/colliers-ai/client/workspace.module.css)移除正文段落窄宽限制消除白卡右侧诡异留白，为开篇核心结论段落新增高力浅蓝左竖条摘要卡样式并优化表格列宽；[顾问提示词](src/features/colliers-ai/server/prompt.ts)禁止在正文照搬系统/工程黑话与冗长小数、强约束 5–6 列清晰速览表；[首页示例配置](src/features/colliers-ai/client/types.ts)将 4 个快捷示例全面升级为高频、命中真实数据、直接出图出表的商办顾问场景题。

# 未发布 — 12 月 18 日 Colliers AI 流式稳定性架构重构、零内容丢失保护与最新可用季度自动补位

- **流式超时与推理速度架构升级**：[模型路由](src/lib/shared-intelligence/models/service.ts)、[DeepSeek 适配层](src/lib/shared-intelligence/models/sdk.ts)、[对话流式引擎](src/features/colliers-ai/server/http.ts)与[会话持久化](src/features/colliers-ai/server/conversations.ts)协同重构——将深度对话按真正活跃流式心跳治理（以 `firstChunkMs` + `chunkMs` 55s + `toolMs` 45s + `totalMs` 245s 替代原先 90s 单步硬杀 `stepMs`，彻底解决长篇顾问备忘录在最后一段正在流畅输出时被掐断的问题）；修复 `reasoningEffort` 降档未真正关闭 DeepSeek 思考的问题，首轮工具分派与后程收口自动关闭冗余思考以提速 30–40 秒；后置落盘并行结算与鉴权并将非权威索引缓存更新限时 2.5 秒，避免确认回执被慢索引拖死。
- **前端零闪烁、防内容丢失保护**：[流式客户端](src/features/colliers-ai/client/api.ts)与[AI 工作区](src/features/colliers-ai/client/ColliersAiWorkspace.tsx)放宽流式总窗口至 285s（首包 75s、静默 55s），并在异常触发核实与重试期间立即保留已生成内容于页面可见区域（不再闪白清空），直到新回复真正开始输出或服务端确认恢复后再替换。
- **最新可用季度自动回退与口径说明**：[业务取数工具](src/features/colliers-ai/server/tools/read.ts)、[多楼对比](src/features/colliers-ai/server/tools/compare.ts)与[顾问提示词](src/features/colliers-ai/server/prompt.ts)在显式指定季度（如最新季度）库内暂无正式样本时自动回退至库内最新可用正式季度（如上季度或上上季度）完成完整分析，并在口径说明中自动标注实际采用的季度。

# 未发布 — 12 月 18 日地图子市场真实楼宇实景图恢复、全站极简作者超链接署名与楼宇详情页视觉重构

- 新增[楼宇照片极简署名解析](src/lib/building-photos/attribution.ts)与[署名组件](src/components/ui/PhotoCreditLine.tsx)，全站统一将开源许可及来源照片署名精简为单行柔和超链接（作者名直绑原图来源、CC 协议名直绑许可页，去除冗余平台名、前缀与重复字样），覆盖[地图楼宇图集](src/services/map/buildingPhotoGallery.ts)、[子市场代表性楼宇](src/app/map/components/SubmarketRepresentativeProjects.tsx)、[楼宇对比页](src/app/compare/BuildingCompareWorkspace.tsx)与[楼宇资产档案页](src/app/research/buildings/[id]/BuildingAssetDossier.tsx)。
- [子市场代表性楼宇](src/app/map/components/SubmarketRepresentativeProjects.tsx)放开带署名/许可真实楼宇实景图展示（恢复五矿广场等 27 栋已有实景照楼宇）；同步在[媒体图库目录](src/lib/media-library/catalog.ts)补齐「东城商务区 ↔ 东二环-东直门」别名并在[市场参考图选择](src/lib/media-library/market-reference.ts)增加轮换去重，解决无实景图楼宇全撞同一张默认大堂图的问题。
- [地图楼宇详情抽屉](src/app/map/components/WorkspaceBuildingDetail.tsx)与[专属样式](src/app/map/components/workspace-building-detail.css)全面升级为高对比建筑画册细线布局（三栏指标带、底线页签、16:10 满幅实景图、清晰描边操作按钮与左右对齐属性行），同步将「销控与佣金」调整为「销控」并在[销控面板](src/app/map/components/sales-materials/SalesMaterialsPanel.tsx)默认隐藏佣金政策（保留底层能力供后续独立建页）。

# 未发布 — 12 月 17 日 PPT Studio 后半程成稿内容深化、画布图片拖拽/上传修复与右侧编辑面板全面重构

- [成稿生成器](src/lib/pitch-v2/generator.ts)与[服务端检索](src/lib/pitch-v2/server-data.ts)全面解决商办提案中后段页面单薄与研报跑题问题：按目标商圈过滤研报检索并清理无效地块占位；市场走势、四象限定位、单楼精讲与区位交通页自动生成 3 条数据驱动洞察；谈判策略扩展为 4 宫格实务条款并防止单条 AI 覆盖；识别 6 个月倒排窗口自动输出 5 阶段路线图；执行摘要结合主备选商圈价差输出建议；封底自动配置行动与顾问服务卡。
- [画布媒体组件](src/components/pitch-v2/CanvasMedia.tsx)、[画布渲染器](src/components/pitch-v2/SlideCanvas.tsx)与[画布样式](src/components/pitch-v2/pitch-v2.module.css)修复线上画布图片难以编辑与拖拽的问题：正式接入块级智能操作浮条与素材库唤起路径，支持本地图片直接拖放进画布替换、拖拽构图时实时显示焦距百分比徽章以及悬停可见的「点击换图 · 拖动调构图」提示胶囊。
- [页型转换器](src/components/pitch-v2/slide-templates.ts)、[画布预览工作台](src/components/pitch-v2/PitchStudioV2Preview.tsx)与[工作台样式](src/components/pitch-v2/studio.module.css)彻底重构右侧「版式与数据」面板与顶部编辑条：扩展单楼、多楼、摘要、时间轴、要点及咨询图示的同族无损跨版式转换（不再出现全灰不可选下拉项）；将视觉排法升级为可点击按钮网格并在无图切图文时自动补图；新增右侧「配图与构图」控制卡（缩略图、素材库换图、本地上传、裁切铺满/完整显示、左右/上下构图滑块与复位）；接入 32 种模板库「+ 加一页」弹窗、顶部重做与全览鸟瞰排序，并统一页面复制/锁定/删除描边按钮视觉规范。

# 未发布 — 12 月 17 日 PPT Studio 大纲生成防超时提速、10 套高颜值商业模板画廊与 32 种高级版式全面恢复

- [模型调用层](src/lib/pitch-v2/http.ts)与[大纲规划接口](src/app/api/intelligence/pitch/v2/plan/route.ts)根治长需求生成大纲 120 秒超时卡死：将前置结构化拆解与只读检索切换为快速通道并设置严格步进预算，大纲编排单次生成限流 45 秒并在服务端配置 75 秒柔性超时兜底，确保复杂选址需求也能稳定秒级出大纲。
- [设计规范](src/lib/shared-intelligence/design/spec.ts)、[主题配色](src/lib/pitch-v2/themes.ts)、[封面样式](src/lib/pitch-v2/theme-covers.ts)与[文档主题识别](src/lib/pitch-v2/markdown-deck.ts)全面恢复 10 套商业画册与咨询视觉主题（含高力官方深蓝、暖砂古铜画册、雅致墨翠咨询、投行黑曜陶土、城市暮色深蓝等）及真实深浅明暗层级，并在[工作台样式](src/components/pitch-v2/studio.module.css)移除压扁画布深色层的覆盖，恢复深色封面、深色章节扉页与衬线标题质感。
- [版式目录](src/lib/pitch-v2/layout-catalog.ts)、[大纲整理](src/lib/pitch-v2/classic-generation.ts)与[生成器](src/lib/pitch-v2/generator.ts)解除 12 页型降级限制，解锁 32 种商办与咨询高级版式（含双维定位矩阵、楼宇深度对标、区位交通核验、建筑画册双拼、多楼画廊、指标大屏、决策矩阵、三情景策略、跨条线协同及 5 类咨询图示）与深色版式变体。
- [启动页](src/components/pitch-v2/StudioStart.tsx)、[大纲编辑器](src/components/pitch-v2/StudioOutline.tsx)与[画布预览工作台](src/components/pitch-v2/PitchStudioV2Preview.tsx)上线 10 套模板可视化封面缩略图画廊（支持展开预览封面与正文双样张）、分组式高级版式选择器与画布右侧快捷主题配色面板，同步将工作台整体视觉升级为高对比浅灰藏青咨询工作台风格。

# 未发布 — 12 月 17 日修复后台填报流水空白屏并增强代改记录检索

- [提交流水表格](src/components/admin/SubmissionGrid.tsx)、[后台通用表格](src/components/admin/AdminGrid.tsx)、[填报管理](src/components/admin/SubmissionManager.tsx)、[核查面板](src/components/admin/quarterly-report/QuarterlyReportPanel.tsx)与[管理后台容器](src/app/admin/AdminPageClient.tsx)显式关闭 AG Grid 35.3 默认的 `content-visibility: auto` 跳过绘制行为，打通整条 Flex 高度链并补全 `loading` 透传与安全数值格式化，彻底解决「核查与发布 → 提交流水与修改痕迹」显示记录总数但下方表格整片空白的问题。
- [存量与未来供应提交流水](src/components/admin/SubmissionManager.tsx)将用户筛选扩展为同时匹配归属负责人（`user_id` / `owner_user_id`）与实际修改人（`actual_operator_id`），使管理员按本人姓名筛选时也能直接查到代改他人楼宇的记录；同步新增按项目名称、负责人或备注即时搜索输入框，快速定位目标楼宇的历次提交与修改记录。

# 未发布 — 12 月 17 日 Colliers AI 稳定性与并发加固、出版级图文并茂 PDF 简报、回答排版与商业图表全面升级

- **稳定性与并发超时加固**：[对话路由](src/app/api/v2/ai/chat/route.ts)、[服务端对话与超时治理](src/features/colliers-ai/server/http.ts)、[模型预算通道](src/features/colliers-ai/server/modelControl.ts)、[前端流式客户端](src/features/colliers-ai/client/api.ts)与[顾问提示词](src/features/colliers-ai/server/prompt.ts)协同升级——将服务端函数时长与总生成窗口放宽至 300s / 195s（复用既有 300s 函数分组以保持 Vercel 12 函数上限内，客户端流式总超时 230s、数据库与预算 RPC 并发超时同步放宽），新增按步骤与耗时自适应推理治理（首轮选工具与长耗时阶段自动切至轻量推理，避免多步对比+精算卡在思考阶段超时），并禁止工具调用前输出过渡思考与多余楼书查库轮次。
- **图文并茂的高力顾问 PDF 简报**：[PDF 简报引擎](src/features/colliers-ai/server/briefPdfHtml.ts)、[指标洞察](src/features/colliers-ai/server/briefInsights.ts)、[图表导出](src/features/colliers-ai/server/chartExport.ts)与[导出接口](src/features/colliers-ai/server/http.ts)打通前端导出完整脱敏顾问观点（结构化解析核心结论、逐片区/逐楼研判、编号建议与下一步动作），修复折线图因 12 点上限被截断导致走势 PDF 无图的问题，支持同轮双图并排高清晰渲染（如租金走势 + 空置率走势）、为市场趋势与行情新增 4 张 KPI 指标卡，同时过滤底表中的工程样本列与全空零样本行并修复中文/数字混排断号问题。
- **问答阅读排版与商业图表升级**：[工作区样式](src/features/colliers-ai/client/workspace.module.css)、[回答展示组件](src/features/colliers-ai/client/MessageContent.tsx)、[高力图表主题](src/lib/charts/colliersTheme.ts)与[图表配置](src/features/colliers-ai/chartOptions.ts)将 AI 回答升级为白底精装顾问备忘录卡片，确立清晰标题层级（大标题下划线、二级标题高力深蓝左竖条、疏朗行距与列表间距、精排数据表）；同步焕新现代高力商务色板、自动裁去首尾全空季度、智能缩放租金与空置率纵轴、加粗线条与白边实心点及首末数值标注，并在正文主图区汇总同轮多指标图一键切换。

# 未发布 — 12 月 17 日 Colliers AI 高力品牌 PDF 简报重做、轻量复制点赞操作条与资深顾问写作升级

- [高力品牌 PDF 简报](src/features/colliers-ai/server/briefPdfHtml.ts)、[简报指标洞察](src/features/colliers-ai/server/briefInsights.ts)与[导出接口](src/features/colliers-ai/server/http.ts)全面重构商业视觉与版式：顶部嵌入高力四色品牌条与正式 `Colliers` Logo（同步写入 `next.config.ts` Serverless 打包白名单），自动生成商业化片区标题、4 张核心 KPI 指标卡、按甲级旗舰与成本基准分层提炼的摘要、超过 10 栋楼自动生成前 10 栋横向对照条形图（含等级标识），并按 8 栋阈值自动切换「单页紧凑版」与「双页管理简报版（第 1 页高管总览+图表+建议、第 2 页完整明细表）」，彻底消除孤页与中文标点避头换行瑕疵。
- [回答展示组件](src/features/colliers-ai/client/MessageContent.tsx)、[回答反馈](src/features/colliers-ai/client/TurnFeedback.tsx)、[工作区样式](src/features/colliers-ai/client/workspace.module.css)与[对客文本清洗](src/features/colliers-ai/answerText.ts)重构底部交互：将「复制」与「点赞 / 点踩」图标按钮外移至回答底部右侧同一轻量快捷条，仅在确实存在对客/内部口径差异时展示「导出版本」下拉切换，纯文本回答不再显示置灰文档导出按钮；同时修复带引用回答未命中富文本复制的问题，复制纯文本时自动把 Markdown 表格转为微信友好的清晰要点行并剔除末尾 AI 客服套话。
- [顾问系统提示](src/features/colliers-ai/server/prompt.ts)泛化升级 5 项高阶商办顾问标准：首段校准预算与市场定位、严格区分纯写字楼与产业园载体边界并完整核对楼龄/标准层等硬件短板、给出承租面积时顺手量化月/年总成本及方案价差、严禁把净有效租金写成业主报价，以及禁止末尾输出 AI 推销套话。

# 未发布 — 12 月 17 日季度填报业主/物业同步回主档案与单栋一键恢复历史版本

- 新增数据库迁移[业主与物业同步回主档案](supabase/migrations/20261217202000_sync_quarterly_owner_pm_to_master.sql)：当季度填报（本人填报、管理员代改、Excel 回传或版本恢复）写入非空的业主或物业公司且与主档案不一致时，事务内自动同步回 `buildings` / `future_supplies` 主档案、`building_brochure_data.property_management` 及 `building_field_provenance` 来源状态（空值不清空主档案），并在审计日志中记录 `master_synced_fields`。
- 新增[历史版本比对与恢复服务](src/components/admin/quarterly-report/restoreVersion.ts)及[版本历史与恢复弹窗](src/components/admin/quarterly-report/RestoreVersionDialog.tsx)，在后台[填报管理 · 提交流水与修改痕迹](src/components/admin/SubmissionManager.tsx)（存量与未来供应原始记录）及前台[管理员全部楼宇工作台](src/app/update/components/AdminQuarterlyEditor.tsx)提供单栋历史版本浏览与一键恢复：对比当前最新值与目标历史版本的逐字段差异、校验并发锁后经管理员代改通道追加生成最新生效记录，完整保留全部历史版本与审计痕迹。

# 未发布 — 12 月 17 日 PPT Studio 商办场景识别、预算面积解析、Supabase 选楼排序与逐页 AI 洞察修复

- [提案工作台](src/components/pitch-v2/PitchWorkbench.tsx)与[场景识别](src/lib/pitch-v2/scenarios.ts)修复超过 160/280 字的多点商办选址需求被误判为「通用商业 PPT · 保留原文排版」而绕过 AI 与数据库的问题，以及选址需求中提及“季度市场行情”时被误归为市场季报的问题。
- [需求材料解析](src/lib/pitch-v2/brief-material.ts)与[大纲规划](src/lib/pitch-v2/planner.ts)优先提取明确的目标面积区间（避免误抓客户现状办公面积）、支持 `280–340 元/㎡/月` 单价预算区间与含修饰词的候选栋数解析，并同步修正引导模式下的成本测算面积。
- [服务端楼宇检索](src/lib/pitch-v2/server-data.ts)与[候选筛选](src/lib/pitch-v2/planner.ts)将多商圈筛选从名称拼音截断升级为按超甲/甲级、报价与物业费完整度、体量代表性及主辅商圈配额均衡筛选；[经典大纲校验](src/lib/pitch-v2/classic-generation.ts)保留核心证据齐备的 AI 定制大纲。
- [场景洞察](src/lib/pitch-v2/scenario-copy.ts)、[模型安全校验](src/lib/pitch-v2/http.ts)与[逐页生成器](src/lib/pitch-v2/generator.ts)打通逐页生成模式下的单页 AI 洞察，按页型动态绑定洞察槽位，使市场走势、候选对比、单楼精讲与成本页均可获得基于真实底表的 AI 顾问分析。

# 未发布 — 12 月 17 日 Colliers AI 胶囊数据抽屉、线上免依赖精美 PDF 简报、商业 Excel 视觉升级与回答排版精修

- [回答展示组件](src/features/colliers-ai/client/MessageContent.tsx)与[工作区样式](src/features/colliers-ai/client/workspace.module.css)以「轻质胶囊条 + 一体式数据抽屉」替换原生灰色小三角折叠，合并「支撑数据」与「口径与数据来源」于同一排并支持互斥切换与分段标签页；同步美化正文 Markdown 分隔线与标题层级，并在展示层去除冗余 `〔来源名称〕` 括号噪音。
- [PDF 简报生成](src/features/colliers-ai/server/briefPdfHtml.ts)修复正式环境未配置外部云打印服务导致「导出精美 PDF 简报」报错的问题，并重构内置高力商业简报排版引擎（顶部深藏青品牌页眉线、柔底核心结论卡、比例列宽与跨页表头重复的精排表格、自动嵌入高清商业图表 PNG、底部顾问建议卡与页码页脚）。
- [商业 Excel 导出](src/features/colliers-ai/server/commercialExcel.ts)全面对齐新版季度总表审美：白底深藏青顶线标题横幅（附期间/片区/记录数）、舒展 26pt 行高与清晰水平细线，Sheet 2「口径说明」新增 WPS 兼容的最小值/最大值实时公式列，并将期间、片区、交付版本整理为双列中文参数说明；同步在[顾问系统提示](src/features/colliers-ai/server/prompt.ts)引导多楼推荐附精简横向速览表并突出核心硬件优势。

# 未发布 — 12 月 17 日合并停用与离职状态、优化「全部楼宇」入口及紧缩表格行高

- [用户管理工作区](src/components/admin/UserManager.tsx)、[目录工具](src/components/admin/userDirectoryHelpers.ts)与[单人页眉](src/components/admin/UserProfileHeader.tsx)将原先并存的「已停用」与「已离职」合并为单一「已离职」状态，移除单独的停用/启用入口与筛选标签，单人操作、行内菜单与批量操作统一为「标记已离职 / 批量标记离职」（停用登录并释放楼宇分配），避免两种口径混淆。
- [管理员全部楼宇工作台](src/app/update/components/AdminQuarterlyEditor.tsx)重做顶部「我的楼宇 / 全部楼宇」分段切换器并修复选中态丢失问题，将「甲级 / 乙级 / 产业园」分类切换移至同一行消除顶部大片空白浪费；同时将列表行收紧为紧凑双行，移除每行占空间的原始 HTML 三角「业主与物业」折叠块，改为行内紧凑「业主/物业」按钮按需展开整行编辑条。

# 未发布 — 12 月 17 日 Colliers AI 楼宇硬件模型可读放开、防超时并行优化与折叠抽屉修复

- [业务查询核心](src/lib/business-core/queries/index.ts)与[商圈及供应工具](src/features/colliers-ai/server/tools/project.ts)将楼宇基础硬件档案（`query_building_dossier`）、已发布商圈画像与未来供应由 `confidential` 调整为 `internal`（叠楼图、空置单元、单笔成交、租约到期等租户/单元级敏感数据继续严格保持 `restricted` 与禁止发给模型），使 AI 在选址推荐与多楼对比中可直接读取地铁、标准层面积、建成年份、交付标准、物业与绿建等事实参数，同时消除“盲查打转”引发的多轮超时。
- [楼宇交付查询](src/features/colliers-ai/server/tools/read.ts)、[目录实体解析](src/lib/business-core/queries/catalog.ts)、[工具编排](src/features/colliers-ai/server/tools/groups.ts)与[顾问系统提示](src/features/colliers-ai/server/prompt.ts)在首轮找楼的 `building_delivery` 中补齐建成年份、标准层面积与物业服务字段，将多栋楼名消歧改为共享缓存的并发查询，并引导模型首轮取数后直接收口或复用 `buildingIds` 精选对比。
- [回答展示组件](src/features/colliers-ai/client/MessageContent.tsx)修复非内部受控附表触发连坐展开导致整页表格全部铺开的缺陷，并在存在正式业务结果时自动隐藏 `resolve_entities`（「实体识别」）中间匹配卡片。

# 未发布 — 12 月 17 日季度总表「仅导出甲级」模式、大类空 3 行留白与导出/回传工作组视觉升级

- [统一季度总表导出](src/components/admin/quarterly-report/workbook.ts)与[导出服务](src/components/admin/quarterly-report/exportQuarterlyWorkbook.ts)新增 `scope: 'grade_a'` 仅甲级模式：Sheet 1「甲级楼宇最新汇总」仅含甲级（含超甲）楼宇、Sheet 2「市场汇总」仅含甲级板块、省略「未来供应」表、「原始提交记录」仅保留甲级提交；同时将 Sheet 1 与 Sheet 2 各大类（甲级 / 乙级 / 产业园 / 北京整体）之间的留白统一加大至空 3 行。
- [Excel 回传解析](src/components/admin/quarterly-report/importQuarterlyWorkbook.ts)与[导入核对弹窗](src/components/admin/quarterly-report/QuarterlyImportDialog.tsx)自动识别上传文件是「完整季度总表」还是「仅甲级总表」，仅按实际改动的项目入库，绝不影响未导出大类与未来供应数据。
- 新增统一视觉组件[Excel 导出与回传工作组](src/components/admin/quarterly-report/QuarterlyExcelActions.tsx)，在前台「季度数据填报」顶部与后台「填报管理」将零散双按钮整合为「导出总表（下拉选全部/仅甲级）｜回传修改表」一体化胶囊控件，显著提升辨识度与操作清晰度。

# 未发布 — 12 月 17 日用户模拟方案 A 升级、用户管理精细化改版与全站字体升级

- **用户模拟（方案 A）**：[权限策略](src/lib/permissions/policy.ts)保持服务端写与消费鉴权 fail-closed，新增目标角色视角评估与原因说明；[主页](src/components/home/HomeWorkspace.tsx)、[Colliers AI](src/features/colliers-ai/client/ColliersAiWorkspace.tsx)、[PPT Studio](src/components/pitch-v2/PitchEntry.tsx)与[租约到期](src/components/intelligence/LeaseExpiryWorkspace.tsx)在模拟态按目标角色真实权限展示入口与只读预览，不消耗额度或读取私人草稿；[租赁成交填报](src/app/lease-submission/page.tsx)与[市场交流](src/components/CommunicationBoard.tsx)同步切为模拟只读并隔离管理员未读提醒；[顶部模拟横幅](src/components/ImpersonationBanner.tsx)角色名统一汉化。
- **用户管理精细化改版**：[管理用户接口](src/app/api/admin/users/route.ts)补充返回待首次改密与会话在线状态，新增单用户负责楼宇/未来供应明细视图（`view=user_assignments`）及强制下线操作（`action=force_logout`）；[用户管理工作区](src/components/admin/UserManager.tsx)重构为「人员目录 / 角色权限矩阵」双标签结构，目录升级为单行高密表格，默认按「在职（管理→编辑→查看、负责楼宇降序）→ 已停用（仍挂楼宇优先并标预警）→ 已离职沉底折叠」智能排序，支持列头排序、停用仍挂楼筛选、多选批量改角色/停用/启用/下线、行内快捷菜单、一键复制邮箱手机与花名册 CSV 导出；单人详情取消双侧栏，改用顶部单行快切条与双栏工作台，整合[单人页眉](src/components/admin/UserProfileHeader.tsx)、[子市场分组负责项目](src/components/admin/UserAssignmentsSection.tsx)、[八项权限与近期操作](src/components/admin/UserActivityOverview.tsx)及账号安全生命周期，性别改为分段选择，新增用户弹窗补齐职位、性别与分机号。
- **全站字体与管理后台质感升级**：[全局样式](src/app/globals.css)与各业务工作区样式将网页默认字体栈从 `Arial` 优先升级为现代系统无衬线字体栈（`-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif`）并启用字体抗锯齿，同时清理用户管理表格与详情页过度框线堆叠，明确可恢复停用与不可恢复离职的危险按钮层级；同步更新[系统设计语言](docs/standards/01_系统设计语言.md)。

# 未发布 — 12 月 17 日季度总表视觉降噪、子市场小计、改动自动标红、Excel 双向回传与离职人员口径

- [统一季度总表导出](src/components/admin/quarterly-report/workbook.ts)与[样式系统](src/components/admin/quarterly-report/workbookStyles.ts)全面升级：采用 11pt 舒适字号、舒展行高、顶部统一单位说明（去除表头重复单位）与窄空白分隔列/子市场前空行留白，统一深炭黑字色、柔绿上季与柔黄手填区、去除色区斑马纹与多余彩色贴纸、入市年份转数值消除报错角标、基础信息列保持紧凑；Sheet 1 每个子市场开头新增实时公式联动的「子市场小计行」，Sheet 2 按「甲级（含超甲）→ 乙级 → 产业园 → 北京整体」编排且总计置于板块底部，Sheet 3 采用连续编号；为存量与未来供应各 8 个可编辑列挂接原生条件格式（改格自动浅红底红字）并在最右侧新增「本表修改」标记列。
- 新增[Excel 回传解析与差异核对](src/components/admin/quarterly-report/importQuarterlyWorkbook.ts)及[导入核对弹窗](src/components/admin/quarterly-report/QuarterlyImportDialog.tsx)，在管理员「全部楼宇」和后台「填报管理」顶部紧邻「导出季度总表」（已移除 `(.xlsx)` 后缀）提供「导入 Excel 更新」：按隐藏项目编号精准匹配存量与未来供应改动（支持业主/物业公司同步回写），自动校验当前开放季度、重算净有效租金/空置率、识别导出后线上并发新提交（默认跳过可勾选覆盖），确认后经管理员代改通道留痕入库。
- 统一[季报数据模型](src/components/admin/quarterly-report/model.ts)、[全部楼宇工作台](src/app/update/components/AdminQuarterlyEditor.tsx)与[后台填报管理](src/components/admin/SubmissionManager.tsx)的离职人员口径：仅挂接已离职账号的楼宇归属栏直接展示「已离职人员（英文名）」，且在当季收数进度与催收统计中不计入已分配。

# 未发布 — 12 月 17 日 Colliers AI 问答可读性、查数工作流与交付体验全面重构

- [工具编排](src/features/colliers-ai/server/tools/groups.ts)与[模型输出投影](src/features/colliers-ai/server/tools/index.ts)收窄默认取数范围：`market_trends_and_supply` 无区间默认仅查单季指标、有区间默认仅查走势（不再无故打包 7～10 张无关附表与未来供应），`find_buildings_and_vacancies` 按需查询空置单元，`building_profile_and_compare` 多楼对比默认不拉取空图册；同时过滤模型输入中的工程覆盖列与 0 样本空壳子市场行，显著降低上下文体积并消除复杂走势问答超时崩溃。
- [顾问系统提示](src/features/colliers-ai/server/prompt.ts)与[对客正文切分](src/features/colliers-ai/answerText.ts)重构写作规范：直给确切结论与完整分析、移除正文中的防御性统计口径免责与虚构称呼、统一租赁成本测算口径；当正文已含完整对比表与测算时，「复制发客户」保留完整客户版正文而不被末尾微信段截断。
- [回答展示组件](src/features/colliers-ai/client/MessageContent.tsx)与[折线图配置](src/features/colliers-ai/chartOptions.ts)重排阅读主轴：正文完整连贯置顶、主图表紧凑预览、其余支撑底表统一收进「查看支撑数据与明细表」折叠区并隐藏内部编号/工程列/0 样本空行及多余「暂无匹配记录」提示；底部「导出精美 PDF 简报」「导出商业 Excel」「带入 PPT Studio」按业务优先级自动绑定主结果，不再被末尾副表灰掉。

# 未发布 — 12 月 17 日「楼宇与资料」数据建设看板、18 项核心参数矩阵与字段级来源标注

- 新增[字段级来源与待核验队列迁移](supabase/migrations/20261217143000_building_field_provenance_and_enrichment.sql)：建立 `building_field_provenance` 表与 `admin_building_enrichment_stage_v1` / `admin_building_enrichment_review_v1` 两个管理员事务审计 RPC，自动将 2026-11-24 历史 `AI_FIELD_FILL` 批次记录幂等回标为 `ai_legacy`（历史 AI · 待复核），并扩展 `admin_buildings_read_v1` 与 `admin_save_building_v1` 覆盖 18 项核心参数与媒体计数。
- 新增[AI 补齐与核验接口](src/app/api/admin/buildings/enrichment/route.ts)与[参数清洗模块](src/lib/buildings/enrichmentAi.ts)：严格遵守“先入待核验队列，采纳再生效”原则，优先提取本楼已关联 Markdown 楼书正文，再补充公开权威信息，强制携带出处与依据摘要；核验支持单条微调采纳、整栋一键采纳、驳回、标记“无此项”及历史 AI 复核确认。
- 在「楼宇与资料」新增[数据建设看板](src/components/admin/buildings/DataEnrichmentDashboard.tsx)（浏览器标签页名「数据建设 · 管理平台」）：顶部展示综合与 4 大分组覆盖率，主体提供 18 项核心参数缺口矩阵、AI 待核验队列与历史 AI 待复核三个视图，并与右侧楼宇档案抽屉实时联动展示字段来源徽章与内联核验卡片。

# 未发布 — 12 月 17 日管理员后台 AI 管理重构与 DeepSeek 实时消耗/成员额度接口

- 新增管理员实时查询接口 [deepseek-usage](src/app/api/intelligence/management/deepseek-usage/route.ts) 与服务端余额客户端 [deepseekBalance.ts](src/lib/intelligence/control/deepseekBalance.ts)，直连 DeepSeek 官方 `/user/balance` 实时拉取账户可用状态、总余额、充值余额、赠送额度与连接延迟，并按近期日均消耗估算可用续航天数。
- 新增数据库迁移 [20261217140000_ai_user_usage_and_tokens.sql](supabase/migrations/20261217140000_ai_user_usage_and_tokens.sql) 与修复迁移 [20261217151500_fix_ai_usage_summary_trace_schema.sql](supabase/migrations/20261217151500_fix_ai_usage_summary_trace_schema.sql)，在模型预算账本落库每次调用的输入/输出 Token，修复 `admin_ai_usage_summary_v1` 对 `private.ai_trace_runs` 的 schema 引用，并通过 [deepseekUsage.ts](src/lib/intelligence/control/deepseekUsage.ts) 在明细统计 RPC 异常时优雅降级以始终保留 DeepSeek 实时余额展示。
- 全面重构 [AI 管理控制台](src/components/admin/ai-management/AiManagementWorkspace.tsx)、[DeepSeek 实时看板](src/components/admin/ai-management/DeepSeekLiveSection.tsx)、[趋势图表](src/components/admin/ai-management/AiUsageTrendChart.tsx)与样式系统 [control-center.css](src/components/admin/ai-management/control-center.css)，以清爽白底细线账本风格、预算水位进度条、ECharts 交互式消耗/请求趋势图和可搜索排序的成员额度排行榜替代旧版纯文本堆砌看板，并修复同页切换标签误报多标签锁冲突的问题。

# 未发布 — 12 月 17 日首页入口行序锁定（第二行固定双填报、第三行起每行最多四个）

- [主页工作台](src/components/home/HomeWorkspace.tsx)与[主页样式](src/components/home/HomeWorkspace.module.css)长期锁定首页一级模块行序：第一行保留「北京办公楼市场地图」通栏；第二行紧贴地图下方默认锁死且仅保留「租赁成交填报」（第 1 位）与「季度数据填报」（第 2 位）两项；其余获准模块（PPT Studio、研究报告中心、研究资料库及后续新增入口）统一排入第三行，每行默认最多 4 个，超出 4 个时自动顺延至第四行及后续行。
- 同步更新[模块规范](docs/standards/03_模块规范.md#2-首页)、[决策记录](docs/standards/06_规范维护与决策记录.md#2026-12-17--首页入口行序锁定规则)、[首页行为单测](src/components/home/__tests__/home-behavior.test.tsx)与[首页浏览器回归](scripts/verification/home-entry-browser.mjs)，固化行序约束防止后续回归误改。

# 未发布 — 12 月 17 日季度填报、统一总表导出与后台填报管理重构

- [前台季度数据填报](src/app/update/components/QuarterlyUpdateWorkspace.tsx)与[管理员全部楼宇工作台](src/app/update/components/AdminQuarterlyEditor.tsx)调整管理员默认落点为「我的楼宇」（名下无楼时不再自动跳转），重做管理员「全部楼宇」大表以同屏呈现楼宇基础信息、上季度 7 项对照、本季度编辑与净有效租金/空置率/环比实时算值；未来供应按大类归入甲/乙/产业园底部并以标签区分，支持多维筛选、跨分类直接代改弹窗核对提交，并在页内顶部直接提供统一 Excel 导出入口。
- [统一季度总表导出](src/components/admin/quarterly-report/workbook.ts)与[统一导出入口](src/components/admin/quarterly-report/exportQuarterlyWorkbook.ts)将原「存量季度总表」与「未来供应表」合并为单一工作簿导出：Sheet 1「全部楼宇最新汇总」按纯明细行与双层分组表头展示全部在跟存量楼宇（含未提交留空标注），Sheet 2「市场汇总」通过实时公式联动计算全城与各等级子市场租金/空置率/净吸纳量及环比、同比，Sheet 3「未来供应」汇总与明细一体，Sheet 4「原始提交记录」保留存量与未来供应全量审计流水。
- [后台填报管理](src/components/admin/SubmissionManager.tsx)与[核查与发布面板](src/components/admin/quarterly-report/QuarterlyReportPanel.tsx)按「收数与催收 / 核查与发布 / 项目分配」三主标签重构，将「切换开放季度」收进独立确认弹窗防误触，将「楼宇排序」移至右上角设置弹窗，顶部常驻统一导出与直达代改入口，并在「收数与催收」新增一键复制待交催收名单，在「核查与发布」把存量/未来供应原始记录与操作日志整合为「提交流水与修改痕迹」二级视图。

# 未发布 — 12 月 17 日「楼宇与资料」板块架构与视觉全面重构

- 重构[楼宇与资料工作台](src/components/admin/BuildingsAndMaterialsWorkspace.tsx)的「楼宇档案」布局：以全宽可扫描资产目录替代原“极窄 22% 滚动侧栏 + 默认全展巨型表单”，顶部新增一键状态筛选带（全部在跟 / 缺坐标 / 缺面积 / 未分配负责人 / 免填报及实时计数），支持大类/商圈/负责人多维筛选、排序、分页（25/50/100 栋每页）及「表格列表 / 按商圈分组」双视图切换，解决 600+ 栋海量楼宇难以浏览与排查的问题。
- 新增[右侧滑出楼宇档案抽屉](src/components/admin/buildings/BuildingDetailDrawer.tsx)，点击任意楼宇按需展开，内部拆分为「基础信息」「地址与硬件」「照片与附件」三段并保留跨分段编辑状态与底部固定保存条；高德地图改为切换至位置分段时按需初始化，避免隐藏容器初始化问题。
- 同步重构[准入市清单](src/components/admin/buildings/PipelineDirectory.tsx)与[资料与知识库台账](src/components/admin/buildings/KnowledgeLedger.tsx)为统一状态筛选带 + 清晰表格式布局（含分页与独立发布操作列），并将[季报发布管理样式](src/components/admin/quarterly-report/publicationPanel.module.css)全面统一至全站 `--cd-*` 设计令牌；通过 2560 / 1920 / 1440 / 390 四档真实渲染验证。

# 未发布 — 12 月 17 日 DeepSeek Pro 深度档与 Flash 视觉识图默认就绪及后台开关

- [环境模型配置](src/lib/shared-intelligence/models/environment.ts)调整深度档解析规则：当全局仅配置 `deepseek-flash`／`deepseek-v4-flash` 且未显式覆盖 `DEEPSEEK_CHAT_MODEL_DEEP` 时，深度模式自动启用 `deepseek-v4-pro`（不再被全局常规档覆盖）；`deepseek-flash`／`deepseek-v4-flash` 默认启用视觉识图能力，仅在显式配置 `DEEPSEEK_VISION_ATTESTED=false` 时关闭。
- [管理端环境模型投影](src/lib/intelligence/control/environment.ts)统一复用上述环境模型逻辑，在「AI 管理 → 模型管理」中同步暴露 `deepseek-v4-pro` 与带视觉能力的 `deepseek-flash`。
- [模型目录管理](src/components/admin/ai-management/ModelCatalog.tsx)新增「视觉识图」能力展示与勾选开关，并配套[模型目录视觉字段迁移](supabase/migrations/20261217133000_ai_model_catalog_vision.sql)允许 `private.ai_control_admin` 保存布尔类型 `vision` 字段。

# 未发布 — 12 月 17 日地图背景地铁路网、筛选退淡联动与点击地铁站查周边

- [地图控制器](src/services/MapController.ts)与[地铁叠加模型](src/app/map/model/subwayOverlay.ts)基于本地 17 条北京地铁数据默认叠加极淡背景地铁路网（全城浅灰蓝细线、放大至子市场层级切换低饱和线路色，放大至街区精细层级 `zoom >= 15.6` 才按可视区显示干净地铁站标，避免中焦距与楼宇名称重叠）；当侧边栏「地铁通勤辐射圈」选中线路或站点时，背景线路自动淡退让位、焦点线路与辐射圈高亮呈现，清空筛选自动恢复。
- [地图工作台](src/app/map/components/MapWorkbenchView.tsx)与[地图入口](src/app/map/MapClient.tsx)在现有「图例」下拉菜单新增「地铁路网与站点」开关（默认开启，与「底图地点标注」并排）；点击地图任意地铁站标签可弹出快捷查周边卡片（500m / 1000m / 1500m），一键联动侧边栏筛选、楼宇统计与辐射圈绘制。

# 未发布 — 12 月 17 日季度数据填报范围解耦（四季青与玉渊潭免填）

- [季度填报范围迁移](supabase/migrations/20261217120000_quarterly_reporting_scope.sql)在 `buildings` 与 `future_supplies` 新增 `quarterly_reporting_enabled` 开关，将地图展示与季度填报彻底解耦；默认将四季青、玉渊潭未分配且未填报过的 27 栋存量楼与 3 栋未来供应设为免填，同时保留已分配填报中的「益园文化创意产业基地」与「裕阜商务中心」继续参与季度填报。
- 同步收口项目分配快照与指派/撤销、健康体检未分配与季度面积核对、季度催交提醒、[我的楼宇读取](src/app/update/readAssignedBuildings.ts)、[管理员全部楼宇](src/app/update/components/AdminQuarterlyEditor.tsx)、[填报进度总览](src/components/admin/SubmissionManager.tsx)与[未来供应季报](src/components/admin/quarterly-report/model.ts)，确保免填项目不干扰进度统计与催交。
- [楼宇与资料表单](src/components/admin/buildings/BuildingForm.tsx)与[楼宇接口](src/app/api/admin/buildings/route.ts)新增「季度数据填报」开关，新建或转正四季青/玉渊潭楼宇时默认免填且无需强制分配负责人。

# 未发布 — 12 月 17 日主页精简、全站左上角返回、团队汇总瘦身、模拟放行与高德底图容错

- [主页工作台](src/components/home/HomeWorkspace.tsx)移除二级入口「楼宇对比」与「租约到期」，一级网格收敛为「PPT Studio / 研究报告中心 / 研究资料库」与「租赁成交填报 / 季度数据填报」两排。
- [用户模拟接口](src/app/api/admin/impersonate/route.ts)与[业务读取鉴权](src/lib/permissions/businessRead.ts)允许管理员对未完成首次改密的在职账号执行只读模拟，继续严格拦截已停用及离职账号。
- [通用顶栏](src/components/ui/AppHeader.tsx)默认将返回入口统一置于左上角；[PPT Studio](src/components/pitch-v2/PitchWorkbench.tsx)新增左上角「返回首页」链接、将草稿页按钮更名为「PPT 草稿列表」，并替换原始纯文本加载提示为轻量 CSS 过渡页[PitchLoadingScreen](src/components/pitch-v2/PitchLoadingScreen.tsx)；同步拉齐租约到期、团队监控、历史成交、完整楼宇列表及 AI 审计页左上角返回层级。
- [租赁成交团队汇总](src/app/lease-submission/components/SubmissionDetailTable.tsx)移除公司名下方重复常驻操作行以恢复紧凑行高，「已作废」补齐图标与描边样式，「管理记录」更名为「编辑模式」并将编辑/版本/作废统一收纳于编辑模式右侧操作列。
- [地图运行时](src/app/map/runtime/useMapRuntime.ts)与[地图工作台](src/app/map/components/MapWorkbenchView.tsx)恢复素雅灰白底图（`amap://styles/whitesmoke`），不再在低对比灰白底图尚未完全绘制时误切为彩色标准底图；当底图因网络或代理拦截（如 `jsapi.amap.com`）持续空白超过 3.5 秒时，在地图左上角展示可关闭的温和直连提示与刷新入口。

# 未发布 — 12 月 16 日线上迁移非超管权限兼容修复

- 修复[季度发布与租约活跃视图迁移](supabase/migrations/20261215063000_quarterly_publish_and_lease_family_active_view.sql)中 4 处函数头自定义参数设置（`app.quarterly_publish_rollback`、`app.lease_rpc_audit_handled`）在 Supabase 托管 PG17 非超级管理员角色下报 `42501` 的问题，改为函数体内设置并在正常返回及异常路径统一重置为 `off`，保留原有事务内回滚与审计隔离语义；同步简化[租约真实登录夹具](scripts/verification/verify-lease-expiry-auth.mjs)安装逻辑。
- 为[租约模糊检索](supabase/migrations/20261215143000_phase3_lease_fuzzy_search_and_notifications.sql)、[标准企业库](supabase/migrations/20261215210000_phase6_standard_company_registry.sql)与[企业联想快查](supabase/migrations/20261216050000_company_registry_fast_search.sql)迁移补齐 `pg_trgm` 会话预加载，确保托管 PG17 非超管两轮幂等重放全部通过。

# 未发布 — 12 月 16 日主页 C-2b、核查与发布卡片化与权限报错修复

- [主页工作台](src/components/home/HomeWorkspace.tsx)切换为 C-2b 蓝白商务极简架构：深蓝机构顶栏、单行问候与 Colliers AI 提问栏、深蓝北京办公楼市场地图通栏、3 核心 + 4 日常横向无箭头无灰字模块，底部按 1∶2 栅格共线对齐极细时间轴[系统公告](src/components/NoticeBanner.tsx)与[市场交流](src/components/CommunicationBoard.tsx)（问题与建议收纳至右卡头）。
- [核查与发布](src/components/admin/quarterly-report/ReviewWorkspace.tsx)与[市场看板](src/components/admin/quarterly-report/QuarterlyReportPanel.tsx)升级为卡片分层方案 1：顶部独立发布状态与主操作卡、中部硬性错误与异常波动双白卡（带色标芯片）、底部全城汇总带与清晰浅蓝灰表头对比表。
- [系统配置上下文](src/lib/system-config/client.tsx)暴露配置加载与错误状态；[楼宇与资料](src/components/admin/BuildingsAndMaterialsWorkspace.tsx)、[系统设置](src/components/admin/SystemSettingsWorkspace.tsx)与[项目分配](src/components/admin/ProjectAssignmentWorkbench.tsx)在权限校验失败时直接呈现可重试错误提示，不再卡死在“正在读取”或“正在核对”。

# 未发布 — 12 月 16 日 PR #430 回归修复

- [Chrome 预检](scripts/verification/prepare-test-chrome.sh)仅在测试进程使用去除部首重复映射的 TrueType 副本。用 pdfjs 验证默认与提案字体均能提取原文。生产 Trigger 仍安装 Noto CJK，尚未验证同版浏览器的文字提取。
- [提案夹具](supabase/tests/pitch-studio/business-data-fixture.mjs)、[业务生成](supabase/tests/pitch-studio/business.mjs)及[工作区](supabase/tests/pitch-studio/workspace.mjs)补齐实际数据和权限依赖。[查询](supabase/tests/ai-query-authority/gateway.mjs)、[追问](supabase/tests/ai-query-authority/p1-gateway.mjs)及[历史网关](supabase/tests/ai-query-history/gateway.mjs)采用[统一权限夹具](supabase/tests/ai-query-authority/unified-fixture.mjs)。历史索引直接验证数据库接口和现行审计恢复逻辑，不再引用已删除的历史模块。
- [租约真实登录夹具](scripts/verification/verify-lease-expiry-auth.mjs)在空库安装整份 20261215063000 时，PG17 在第 203 行创建函数即校验自定义参数权限，第 464、470、476 行同理。仅在本地一次性库的安装事务内授予并收回两项 SET 权限，核验函数所有者和局部保护设置。
- 宿主原生 PG17 [完整复跑清单和环境变量](.github/workflows/verify.yml#L301-L496)从 `business.mjs`、`workspace.mjs`、`admin-default.mjs` 到推荐目录网关，含 `phase0-foundations/run.mjs`、`lease-expiry/run.mjs`、`phase27-pg17.node-test.mjs`、`phase6-pg17.node-test.mjs`、备份还原及各 PostgREST 脚本。另见[真实登录与浏览器联调](.github/workflows/verify.yml#L875-L914)。
- 离线评估单独解析服务端模块标记。提案专项巡检仅将提案撰写和改稿分配给 Pro，保留单值速查快档。
- CI 在启动测试前核验 Chrome、中文字体与真实 PDF 输出。提案图表按来源说明的行数预留空间，避免解读文字与脚注重叠。
- 数据库回归逐表核验 29 张提案表的 RLS 和写权限。真实登录测试沿用 Auth 管理的会话表，补齐离职状态、有效会话与跨账号草稿隔离检查。

# 未发布 — 12 月 16 日二轮精修 01～06 收口

- 2 项 P0、13 项代码侧 P1、10 项 P2 已清零。01～02 修复客户版底价泄露和模拟数据误标，统一业务权限、双语简报、楼书计费与测算口径。
- 03～05 修复提案排版和导出，支持长稿续跑与异步 PDF。改善手机编辑、客户分享和季度填报，补齐后台撤回、资料追溯与企业检索。
- 06 复核修正 5 处边界。客户版拦截紧凑英文底价标签、缩写后续金额及同段同价挂牌，保留公开横向比较和可区分的挂牌价。英文简报与图表沿用行业译名，多指标表头保留指标和比较季度。
- 5 份幂等迁移（`20261216010000`～`20261216050000`）覆盖读权限与知识库默认值、活动季离职释楼、AI 任务追踪、后台撤回与通知、企业检索。前序已在隔离 PostgreSQL 17.11 完成两轮重放，本次未改动或重跑迁移。
- 本次定向 Vitest、`a-local.cjs`、类型检查、审计覆盖、文案扫描、改动文件 ESLint 和 `git diff --check` 通过。Chrome 启动异常，PDF 用例采用内置回退渲染。

# 未发布 — 12 月 16 日客户交付与业务权限

- 对客材料过滤英文缩写后的底价、紧凑标签和代词指向的前句报价。英文成交表保留分组差异。PDF 排队时复核销控权限，交付附件时记录导出。季度填报在提交记录恢复后核对并补存其他大类的待同步草稿。
- 批量指派先逐栋核对原负责人，指派和停用楼清理均归档，撤回前复核版本和权限并记审计。后台 ZIP 明确为常规业务表快照。
- 季度提醒可直达前三栋待交楼宇，管理员代改后的旧草稿可跨大类逐条确认。成交查重中断时提示人工核对并允许提交。档案可按楼宇打开资料台账，在线入库要求已关联 Markdown。
- 企业联想改查增量维护的标准企业库，历史别名与频次继续单独授权。地图和 Colliers AI 查询逻辑迁入业务与共享模块，移除旧提案编排和云草稿旧表回退。

- 对客报价剔除与底价无法区分的金额，提案精简保留计费和适用条件。楼书对比识别英文空调排除项及最低时长。工作台显示 PDF 排队、页数和下载进度，审计仅在交付文件时计为导出成功。
- 客户分享的对比表可直接选字，预约表单与翻页栏按顺序排列。提案支持手机按楼宇编辑和放大阅读，桌面画布保持 16∶9。AI 横向看指标时保留勾选框和楼名，交付操作分端排列。
- 后台手机体检默认收起，资料下架与查看分区，用户英文名加深。填报管理统一浅色底，原始记录收窄并固定项目首列。
- 修正打印图表底部溢出。紧凑提案下载和带图锁页重排重新核验证据及照片权限，兼容旧版签名。客户版整句屏蔽保密标记和英文复数底价，内部英文附件保留已授权楼书原文，物业费对比识别英文主动排除条款。
- 问答转提案按目标页数合并同题证据，封面与摘要保留完整句子。通用稿使用抽象插图，按原稿区分里程碑和决策条件。单页改标题单独核验实体、数字及口径。
- 导出前按实际文字框复排并拦截无法容纳的页面，PPTX 按图片文件头修正媒体类型。生产或长稿 PDF 改为后台生成，进度与下载复核身份、组织和权限。
- 逐页生成遇网络或服务端故障自动再试一次，个别页面失败可继续。带锁页重排在临时稿逐页保存，成功后整稿替换。

- 楼书的标题、章节和原文统一检查保密标记。物业费是否含空调按原文对比，多时段提问保留各档费用。内部英文导出保留无法完整翻译的已授权条款。历史租期测算和楼书提案重新核验后可继续使用，刷新旧证据页保留讲稿。
- AI 客户简报从已核验的对客数据生成结论和建议。英文提问沿用英文表头、图轴与来源。楼书保留可核实的收费范围和最低时长，租期测算补充面积、免租与总成本口径，差额为负表示节省。
- 单一季度供应或成交数字可直接速查，组合筛选与比较继续深度分析。提案按整稿追踪耗时、成功和失败页数及重试率。追踪写入异步重试，失败保留不含业务内容的告警。
- 客户版保留可独立识别的挂牌价和楼名，排除跨句指代的议价下限、金额归属不清的报价、保密楼书章节及内部测算选项与差额。旧版分享图片无法重新清洗，需从审核通过的项目重新生成链接。
- 商办提案只有服务端锁定季度指标可标注为正式数据。手填数值未经确认时整页改用参考口径，新生成的锁定页单独签发。旧证据回执和问答草稿可以继续使用，下载时仍复核业务内容和权限。
- 提案重新生成时核对来源与锁页，接收新页面的签名。旧楼书和研报草稿兼容原有来源截取长度和列分组。行情图只标示实际绘制的季度。
- 基础表读取复核业务权限和会话。知识库新增资料默认仅管理员可见，存量可见范围保持不变。离职释放和重派按活动填报季执行，保留更早历史。填报配置缺失或无效时显示错误，只有项目分配回退到上海自然季。
- 地图编辑转至季度代改入口。云盘、审计和资料导入只识别现行三档角色。

# 2026-12-15 — 全站系统与 AI 板块统筹重构（阶段 0 ～ 阶段 6 总收口）

- **阶段 0 彻底清场与四大全站公共底座**：真删老 AI 选址、旧提案、首页老问答与旧 Pitch 废弃入口；落成全站唯一系统配置层、三档角色统一权限入口（`Viewer / Editor / Admin`，AI 默认仅管理员可用并支持一键对全体编辑放开）、季度百分比↔小数唯一换算事务与租赁成交家族编号/唯一生效视图、以及全站统一 `ExcelJS` 与四条防炸公式底座；锁定主力中文模型档位、无头浏览器所见即所得 PDF 打印通道、PPT 按页独立防超时架构与 Markdown 优先中文语义向量检索。
- **阶段 1 核心业务 P0 闭环**：后台「填报管理」收拢为单顶部季度切换 + 4 直白标签（`收数总览 / 项目分配 / 核查与发布 / 楼宇排序`），极简入离职标记已离职自动释楼；前台管理员直改季度数据（0 栋直进全部楼宇、仅提交改动项、双身份与旧草稿防冲撞）；租赁成交支持全量编辑生成 V2（自动继承到期跟进）、软作废可恢复与三处追溯；基准排序、异常核查、务实 Excel 导出、整季发布快照回滚与发布后单栋增量勘误全线跑通。
- **阶段 2 ～ 3 零代码后台、透明知识库与高频体验**：重整后台为 5 大主板块 + 默认收起「高级维护」，上线仅管理员可见的 5 类隐患健康体检卡、系统设置与业务字典、无暗码备份与预检导入；单栋楼宇档案补齐地址坐标、实景图设封面与全透明「PDF ↔ Markdown 知识库台账」；全站文案大扫除归零；基于 3 版主页视觉 Demo 选定「Demo C 柔和灰白轻画册卡片风」落地新版主页与顶栏静音灰「小铃铛」提醒；租赁成交上线 0.3 秒内数据库索引级模糊搜索、偏宽松查重与标签切换。
- **阶段 4 ～ 5 Colliers AI、PPT Studio 与高颜值导出**：Colliers AI 收拢 6 组高内聚查数能力、自动难易分流、接入 Markdown 优先知识库与统一 `ECharts` 商业图；PPT Studio 重塑为现代 3 步工作台 + 4 主场景 + 4 套无深蓝主题 + 12 种经典版式，拔除静默官话空壳、落地真实楼图铁律与按页防超时流式成稿，贯通问答一键直转 PPT 与后台统一 AI 追踪/差评复盘；全线打通 AI PDF 商业简报、AI 商业 Excel、PPTX/PDF 精度校准与电脑/手机微信端客户分享页预约看房，通过四角色盲测并清零五条一票否决线。
- **阶段 6 长尾自助与外部集成**：上线成交主体标准企业库（历史无损清洗 + 免费查库 + 手动查官方发票抬头入库复用 + 品牌提示母公司）、季报去代码化发布（兼容老期 2026Q3/2026Q2）、PPT 外链一键撤销与看房预约联动顶栏小铃铛、以及叠楼图新建楼座/批量预检导入与季度空置互校、楼宇对比与租约到期线索 Excel 导出及顾问分派。
- **总验收与红队清零**：经三轮独立红队复核清零全部权限、知识库外发、客户版脱敏、成交去重与数据库幂等风险，隔离 PostgreSQL 17.11 跑通 217 份基线 + 20 份迁移连续两轮重放，`typecheck`、`eslint`（0 错误）、`audit:coverage`、全站禁词扫描（0 命中）、全量 Vitest 与 `next build` 全线通过后合并入 `main`。

# 未发布 — 12 月 15 日通知与改密回归修复

- 通知铃铛在客户端缺少实时订阅能力时保留轮询和本地事件刷新。本人可完成强制改密，改密请求携带模拟身份头时一律拒绝，并提示退出模拟。待改密账号仍不能读取业务数据。
- 更新季度填报来源、地图、提案素材和研报回放的回归用例，覆盖调用者与模拟目标权限、撤权和会话复核。

# 未发布 — 12 月 15 日客户交付复核

- 修复客户版 Excel、PDF、PPTX 和 ZIP 中正常报价随同段底价一起消失的问题。按句移除受限内容，保留同格的挂牌报价、市场均价及同行公开指标。受限租户和底价专属行仍整行剔除。

# 未发布 — 12 月 15 日第二轮复核修复

- 机密、受限及禁止外发的资料在本地建索引，不向远端向量服务发送原文。AI 初始权限仍限管理员。业务接口经当前账号权限校验，失去管理权限后恢复演示草稿会清除叠楼来源和明细。
- 客户版 Excel、PDF、PPTX、ZIP 和在线分享统一过滤自然语言底价，保留挂牌报价与市场均价。客户演示移除内部标签，分享读取时复检。缺少新版脱敏标记的旧图片快照需从审核通过的项目重新生成。
- 成交快照默认仅查询生效成交，显式指定历史或合并来源才读取历史库。修订仅继承指纹仍有效的去重关联。隔离 PostgreSQL 17.11 通过 217 份基线和连续两轮各 20 份迁移，历史库 20,001 条时默认查询未扫描历史表。

# 未发布 — 12 月 15 日权限、成交统计与客户交付修复

- 知识库资料按当前角色、资料库开关与密级筛选，发送前再次核验。禁止外发、受限和机密内容不送外部模型。环境急停覆盖聊天、演示、向量检索和后台模型测试。AI 初始权限保持仅管理员可用。
- 客户 Excel、PDF、ZIP 按允许字段和来源生成，去掉底价、受限租户和内部章节。对客演示剔除未审核上传图，历史项目分享也会重新检查图片发布状态。外链撤销后停止播放和下载并清除页面。
- 统一 7 处接口的实时权限校验，叠楼图明细限管理员。成交统计和到期线索默认使用生效成交，历史来源需明确选择。修订保留重复关联，历史租户不进入普通角色的企业检索、排序或提醒。离职、停用、撤权即时限制读取。
- 历史 AI 清理先归档再删除，增加仅限数据库维护方调用的恢复函数。验证入口为 `node --test scripts/verification/unified-replay-pg17.node-test.mjs`，使用本地 PostgreSQL 17、合成导入数据和独立临时库。217 份基线和两轮各 20 份当日迁移通过，核对权限变化、成交修订、图片复验及归档恢复。未更新生产数据库或发布。

# 未发布 — 阶段 6.3 分享撤销与看房预约、6.4 叠楼图与线索导出

- 在演示工作台和后台「运营与反馈」接入分享与预约管理。管理员可查看全团队，顾问可查看本人创建的分享及本人负责的预约。撤销立即阻止后续访问，改派和跟进与审计同事务完成。新预约提醒分享人及管理员，改派提醒新顾问，铃铛可直接定位记录并标为已读。
- 管理员可新建楼座、跳层和下载中文模板。导入预检逐行标注问题，确认后仅原子新增合格单元，不覆盖已有单元。互校排除已撤回的季度，区分零空置、缺数和已知面积小计。
- 楼层汇总、楼宇对比和到期线索均通过共享 ExcelJS 模块生成，写入公式与结果缓存。对比以首列楼宇为基准。租约工作台支持单条和批量分派、按顾问筛选和导出筛选范围内的全部记录，超过一万条时提示缩小范围。
- 三份迁移 20261215212000、20261215212500、20261215213000 在隔离 PostgreSQL 17 重复执行，核对权限、已读、版本继承及事务回滚。Chrome 使用示例会话和数据验证四档宽度。新增阶段验证脚本及回归测试。未更新生产库，未发布。

# 未发布 — 阶段 6.1 成交主体名称与 6.2 季报发布

- 成交表单先查标准企业库，未命中时按权限提供手动发票抬头查询和品牌提示。确认官方候选后保存全称、别名和品牌关键词并记录审计。历史成交与有效成交只作读取来源。独立清洗脚本默认预查，显式传入 `--apply` 才写标准库。
- 在「楼宇与资料」增加「季报发布管理」，季度数据发布后可直达本期。管理员可生成或刷新草稿、编辑正文和封面、预览、调整可见范围及下架。研究报告中心按身份合并期刊，2026Q3、2026Q2 沿用原阅读页和原权限。
- 新增两份数据库迁移，覆盖标准库检索与确认、季报可见范围和私有封面。已签发的封面链接有效期为 5 分钟。隔离 PostgreSQL 17 回归覆盖迁移重跑、原文比对、权限、审计和清洗脚本。仅本地验证，未操作生产库或发布。
- 本机 Chrome 在 390、1440、1920 和 2560 像素下核对企业候选、季报管理、目录与阅读页。会话、市场数字及外部查询使用示例数据。补充搜索输入焦点、中文输入法及发布后跳转回归。
- 全量测试中复现了既有会话、权限清单、成交日期清空与导出格式的过期测试预期。同步更新测试，核对真实授权字段、导出图片、表格批注和缺失状态，保留业务权限与原有导出逻辑。

# 未发布 — 阶段 5.4 四类角色交付验收

- 新增可按随机种子重放的商办顾问、人力资源、英文市场分析及外部客户验收，保留真实 PDF、PPTX、Excel 和分享页截图。新增五项交付回归测试，覆盖客户信息隔离、数字与单位、演示文稿版面、文案和非商办内容。
- 修正英文季报季度和来源表述、简报脚注重复、表头换行与手机单位断行。调整演示文稿安全边距、背景图和打印图表标签。
- 本机 Chrome 打印 6 份 PDF 共 56 页，逐页以 150 dpi 检查。核对 53 页 PPTX、14 个公式缓存，以及 390 和 1440 像素下的阅读、预约、回执、过期与撤销状态。关联测试 133 项通过。登录、模型和预约数据库均使用隔离环境，未部署。

# 未发布 — 阶段 5.1–5.3 商业简报、提案导出与客户预约

- Colliers AI 回答底部可选客户版或内部版，默认客户版。简报和商业 Excel 复用同一份可见数据，客户版移除内部底价、受限租户和内部口径。Excel 保留数值零、空白格和公式缓存。普通导出与研究报告导出沿用服务端凭据和权限复核。
- 简报及提案 PDF 优先调用浏览器打印，仅在本机没有 Chrome 时使用原绘页方式。公开资料使用云打印需配置 WYSIWYG_PDF_CLOUD_VENDOR 并通过公开性检查。带自由文本的回答、非公开资料及客户私密提案不发至第三方云打印。
- 提案打印复用画布布局，支持四个浅色主题、楼图和矢量图表。PPTX 对十二种经典版式校准页边距和字体，文字按 12% 余量排版。来源绑定项目保留原有审核和下载限制。
- 新生成的分享链接在手机上按楼宇重排表格，已过期和已撤销的链接分别提示。仅保存图片的历史快照保留原显示方式。客户可从任一页进入预约，公司选填。重复提交沿用同一预约。
- 新增迁移 20261215201500_pitch_delivery_share_bridge.sql，在隔离 PostgreSQL 中验证预约、负责人分配、幂等、过期及撤销。已在本机 Chrome 核对 390、1440、1920 和 2560 像素阅读页及实际导出样例。未执行生产迁移，未部署。

# 未发布 — 阶段 4 独立复核整改

- 成交统计与明细沿用面积上下限。到期线索遇到不支持的行政区条件会请用户调整，少于 3 条时隐藏精确面积与明细，并抑制可反推小样本的分组和余数。
- 在线问答仅使用已提取内容与可复用的索引，跨楼检索复用同一问题向量。已关闭差评再次点踩或修改时回到待复盘，保留原审核记录。
- 精修新增双楼对标或执行摘要缺少模型或依据时明确失败，原稿不变。批量精修分别记录失败页、尚未执行的页和重试原因。
- 商办实景图按楼宇标识及当前授权复核。通用附件不补楼宇照片，失权页改用数据展示，锁定页若无法安全保留则终止重生成。单页重试同时清理其他页和撤销记录中的失权楼图，重试失败或内容未变时也执行清理。
- 对比每页最多 4 栋，成本每页最多 6 栋。必要续页单独计数，覆盖所有获权候选。最后一页存盘后中断可直接恢复到画布。
- 已在本地使用隔离示例数据验证请求、工作台交互和 PostgreSQL 17.11 迁移。未执行生产迁移，未发布。

# 未发布 — 阶段 4C.1 AI 全链路追踪与回答差评复盘

- AI 管理与审计中心共用追踪看板，可核对近 7 天或 30 天问答、PPT 生成及精修的耗时、模型、失败页和重试原因。单页重试率按每次请求中实际重试过的不同页数计算。Langfuse 仅显示密钥配置状态。
- 点踩后从本人已保存的对话提取脱敏问题和回答摘要。历史反馈缺少原文时保留空值。管理员可按状态和错因筛选，保存复盘时同步记录审计，拒绝模拟身份。
- 本地 PostgreSQL 17.11 复验迁移、权限、状态流转和审计回滚。Chrome 使用隔离示例数据检查双端交互及宽屏排版。未应用生产迁移，未发布。

# 未发布 — 阶段 4B.5～4B.6 PPT Studio 二次编辑与问答导入

- 改稿逐句核对原文、数值和条件。重新生成成功后，按大纲页标识和来源保留未改页的图表、照片、文案和版式。涉及数据结构变化的版式只允许无损转换。
- 选址、业主招商和季度简报按获权数据组织内容。通用商业稿可按原文保留章节、指标和单位，上传原稿默认保留原文排版。
- 问答底部可带入本轮问题、结论、候选楼宇、测算与图表。链接只携带来源标识，工作台在服务端复核本轮各项证据后再取数。
- 本地预览使用北京 2026Q3 快照、HR Word 样稿及隔离问答回执。模型、权限、存储采用测试环境，未连接生产服务。

# 未发布 — 阶段 4B.1 PPT Studio 三步工作台

- 需求页合并场景、资料、楼宇、语言、篇幅与主题设置。近期草稿可以继续编辑、改名、复制或删除。保留隐私遮蔽提示及原稿排版选择。
- 生成大纲后直接编辑结论、版式与顺序。补充提示可跳过，手机可逐页上移、下移。画布提供缩略图、单页重试、撤销、AI 改稿、版式与数据，以及演示预览和导出入口。客户稿仍沿用原有权限与审批要求。
- 商办选址按可用的楼宇、市场和成本数据排页。图表使用同源 ECharts 主题，楼宇图片仅允许选用本楼实景或手动上传。无照片时使用数据版式。
- 本机使用 2026 年第三季度北京楼宇与市场快照，经逐页 POST 路由检查 12 页选址稿及四类边界输入。模型、鉴权和云存储采用本机隔离环境。Chrome 已核对手机、常规桌面和宽屏。未写入生产环境，未发布。

# 未发布 — 阶段 4B.2～4B.4 PPT Studio

- 新建提案统一为商办选址、业主招商与单楼推介、市场季度简报和通用商业 PPT。旧场景仍可打开，补充信息可选。新建普通页面遵循四套主题和十二种经典版式。
- 逐页请求携带全稿大纲和已用图片，每页完成后保存本地草稿并等待云同步。断线可从已保存的页面继续。模型单页纠偏一次，仍失败时展示原因和重试入口。
- 图表、报价和指标取自底表或原稿。冲突句单独修复。楼宇实景按授权楼宇编号取图，缺图时切换为数据版式。补充聊天记录、长附件与中英文输入的回归用例。
- 联调状态为本地验证，模型、存储和云检查点使用隔离测试数据，未发布。历史锁页整稿重排沿用已有锁页保护流程。

# 未发布 — 阶段 4A Colliers AI 问答

- 问答按结论、关键表图和客户话术排列。六组查询即时显示进度，口径和附加操作收入页尾。按结果授权复制客户文案、导出 PDF 简报和 Excel，或带入 PPT Studio。
- 问答图表和 PNG 采用同一套 ECharts 配置，新增全租期租金与物业费分组对比。六题回归使用本地季度研报、隔离数据和离线回答，不代表外部模型或生产数据验收。未发布。

- 模型只接收找楼与空置、档案与对比、租期试算、市场与供应、成交与到期、楼书与研报六组工具。保留分项凭证，供会话回看、撤权校验和表格导出使用。
- 单值查询与分析写作自动分流，旧请求的档位参数不再干预选模。顾问回答按提问语言提供结论、数据与可执行建议。
- 全量档案区分净高与建筑高度，季度只取已锁定非草稿。已有 Markdown 时优先切片，空白或无效来源不回退解析 PDF。向量索引同步完成后更新台账，检索和引用均按当前权限复核。
- 成交明细保留在授权界面，模型接收汇总与结构分布。试算按 365 天折月，另计的免租装修期包含在租期内，与普通免租期不重叠，物业费全期计取。
- 配套迁移 20261215160000 在隔离 PostgreSQL 17 与 pgvector 环境验证，尚未部署。

# 未发布 — 阶段 3.2 主页与站内提醒

- 主页采用本地建筑摄影入口，保留角色授权、提问交接、团队动态和反馈。未开放的提问区自动隐藏。
- 公共顶栏与主页提供个人提醒、单条及全部已读。首页提及复用阶段 3.1 的事务触发器，点开后定位原消息。模拟账号不展示本人提醒。
- 本地预览使用隔离数据。依赖迁移 20261215143000，未部署或写入生产数据库。

# 未发布 — 阶段 3.1 成交检索与 3.2 站内提醒接口

- 成交数据库支持多词、错字及楼宇曾用名双向检索。个人提交与团队汇总改为标签切换。查重覆盖前后相邻季度，显示相似依据，可核对后继续提交。
- 新增季度待交、管理员代改或作废、成交转交和首页提及、用户反馈、看房预约五类本人提醒，支持单条与全部已读。依赖迁移 20261215143000，未部署或迁移生产数据库。

# 未发布 — 阶段 2.4 至 2.7 业务文案、商业导出与分享

- Colliers AI 入口改为找房、测算、客户沟通和市场成交四类问题。对话、提案和成交保存失败可重试。前台用词扫描与隔离 PostgreSQL 17 回归加入 Verify。
- PPT 新建菜单和模型版式目录采用四套浅色主题、十二种商业版式。旧稿保留读取与编辑能力。统一字体、排版余量和图表样式，楼宇精讲、双楼对比、楼宇画册等生成页缺实景时改用文字与数据。
- 客户文件清除内部信息，外链读取检查到期与撤销。迁移 20261215133000 只清理北京时间 2026-12-15 13:30 前的旧查询索引和未分享云草稿，保留审计、配置及已分享项目。新会话与旧私有存储目录隔离，未删除原件。
- 三份本机样稿读取阶段 0 的 2026 年三季度研究材料。未部署，未迁移生产数据库。

# 未发布 — 阶段 2.3 楼宇与资料

- 在跟楼宇可维护别名、地址坐标、楼书参数和实景封面。新增和准入市转正沿用商圈基准排序，负责人同步到填报分配。
- 台账保留原件，关联或独立上传 Markdown，支持预览、替换、编辑、招商上下架、AI 读取范围和按版本入库。独立 Markdown 默认仅管理员、关闭 AI 读取，不出现在招商附件中。
- 依赖 20261215123000_phase2_buildings_media_and_kb_ledger.sql。未部署或迁移生产数据库。

# 未发布 — 阶段 2.1 与 2.2 后台治理和数据维护

- 填报管理作为后台首页。五个主板块保留旧链接和未保存提醒，技术排查默认收起。楼宇与资料提供档案过渡入口，原用户反馈面板保持不变。
- 统一查看、编辑、管理员三档规则。管理员可调整编辑角色页面及 AI 权限，在用户详情模拟有效账号，筛选超 180 天未登录的在用账号。登录页增加邮件找回与管理员协助指引。
- 系统设置集中维护模块开关、商圈顺序、成交字典、团队监控排除名单和季度提醒阈值。AI 管理和权限面板共用急停与预算状态。
- 管理员体检覆盖缺坐标、缺面积、未分配、沉睡账号和停用楼宇残留。清理核对预览版本并记录审计。业务数据备份核对管理员及表清单，分页下载 ZIP，不包含身份凭据与附件原件。中文 Excel 模板支持预检和逐行导入。
- 依赖迁移 20261215140000_admin_health_and_dictionary.sql。仅在隔离环境验证，未迁移生产库、未部署。

# 未发布 — 阶段 1 独立复核整改

- 季度提交仅开放受控 RPC。离职、停用和启用在锁定同一账号后修改登录状态，离职同步释放分配。统一权限和管理策略核对在职、有效会话和封禁状态。
- 逐栋确认并保存管理员修改版本，所有身份通过预览链接访问时只读。管理员直改补齐缺失的总面积及计算值，来源季度不一致时停止直改，返回保留原统计季度。
- 成交修订保留历史季度，表单、接口与数据库核对日期和季度。整组保存和批量导入均核对预览时各组的完整顺序。任一组发生变化，整批回滚并提示刷新合并。项目分配与收数总览共用有效负责人名单，历史归属按原记录显示。
- 本地验证使用隔离 PostgreSQL 17.11。更新尚未发布的阶段迁移，未提交、未部署、未写入生产库。

# 未发布 — 阶段 1.3B 季度核查、正式发布与勘误

- 核查与发布区分硬性错误和配置化环比提醒，支持按商圈逐栋核查、返回填报直改，以及按管理员修改筛选负责人和实际操作人。
- 存量季度总表保留完整上季基数。未来供应表覆盖本季和仍在跟进的项目。两份表复用基准排序，写入带缓存的 ExcelJS 公式，缺失数字保持空白。
- 应用 20261215113000 迁移后，管理员通过统一接口提交整季发布、快照回滚和选定楼宇勘误。旧发布 RPC 改由数据库事务内部调用。批量勘误失败时整批撤销，成功后保留逐栋变更历史和审计。
- 本地隔离验证。未提交、未部署，未写入生产数据。

# 未发布 — 阶段 1.3A 收数总览与楼宇基准排序

- 收数总览按存量楼宇和未入市未来供应切换，展示项目提交、草稿和未动三态，支持按大类、商圈和负责人筛选并直达填报。按所选季度和提交归属计算负责人进度，保留草稿明细与存量批次下载。
- 甲级含超甲、乙级和产业园分别按系统商圈顺序展示，每组从 1 连续编号。拖拽、上移或下移后整组保存。上传 XLSX、CSV 或粘贴清单可预览后按行序导入，未列入的同组楼宇顺延。季度填报和季度导出使用同一排序规则。
- 依赖 20261215110000 迁移，在阶段 1.2 后应用。转正、新增和调组自动排末尾，排序和审计同事务提交。当前仅本地验证，未发布或写入生产数据。

# 未发布 — 阶段 1.2 管理员代改与成交追溯

- 管理员可从填报管理直达指定项目，零分配时默认查看全部楼宇。仅提交实际修改项，按原负责人计算进度，分别记录负责人和操作人。本机或云端旧稿遇到管理员新版时，必须对比后选择同步或保留。
- 团队成交汇总和成交查询支持管理员核对变更后修订实时成交、填写原因作废和恢复。保留版本链与到期跟进，统计仅计生效版本。审计中心新增管理员代改记录，包含季度代改、成交代改、作废、恢复和离职释放。
- 发布前需按顺序应用阶段 1.1 及 20261215103000 迁移。当前仅本地验证，未部署或改动生产数据。

# 未发布 — 阶段 1.1 填报管理与人员入离职

- 统一开放季度与统计季度控制条。收数总览按负责人显示已交、有草稿未交及未动，保留本季草稿明细和批次导出。核查后单独确认，沿用阶段 0 季度指标发布事务。
- 项目分配支持存量与未来供应切换、分类缺口、负责人负荷、筛选、批量指派、行内改派及未分配清单导出。改派由管理员事务完成，未来供应按所选季度写入，历史季度只读。
- 新建账号、重置密码由服务端生成一次性展示的临时密码。离职先停用登录，再清空会话并释放存量和北京时间当季起的未来供应分配，保留历史记录。若停用后未确认释放，保持禁用并可重试。
- 需先应用 20261215100000 迁移。仅本地验证，未部署或操作生产数据。

# 未发布 — 阶段 0.8 AI 运行底座

- 深度写作与复杂分析默认选用 DeepSeek V4 Pro，速查保留 Flash。统一原生 JSON 输出、严格校验与单次纠偏，默认每次上限 1.50 美元、128,000 tokens、输出 16,384 tokens，常规和深度超时分别为 90 秒和 110 秒。
- 新增单页生成接口和前端运行器，按页限时 45 秒，默认并发两页，串行确认云草稿检查点。接口复用工作台权限、急停、预算和加密审计。现有整稿界面尚未切换。
- 新增 Chromium 打印适配器与 Trigger 独立任务，云端备用通道仅接受明确标为已脱敏的公开内容。楼书优先索引 Markdown，检索按中文同义词和表格字段合并排序。
- 上线前需应用两条本阶段迁移，部署 Trigger 任务，并完成本地向量 v4 的索引更新。本地验证，未提交、未发布。

# 未发布 — 阶段 0 复核修正

- 成交新增、转交和季度提交统一校验真实账号与写权限。开放到期核实时，编辑只能查看和维护实时成交。成交修订、作废、恢复各记录一次业务审计，团队列表与导出按成交家族分页去重。
- 企业匹配接入模型禁用、审计及预算预占和结算，按供应商、实际模型和配置版本隔离提示缓存。PPT 迁移只同步仍符合原授权的管理员来源草稿，保留草稿内容和版本。
- 季度填报保留小数面积。后台季度 Excel 模板明确使用百分数，升级后请重新下载模板。导入分页核对已有数据，按发布阈值校验合并后的空置率与面积。仅整批成功才自动锁季。回滚恢复的历史异常行可正常锁定和解锁，修改空置率或面积时仍须通过校验。成交行业按启用顺序和别名匹配，自定义子行业受系统配置约束。

# 未发布 — 统一 Excel 导出

- 季报、AI 查数与研究报告、Pitch、楼宇堆叠图、租赁成交、审计、后台数据和上传模板共用 ExcelJS，保留原有授权、筛选范围与数据精度。历史 Excel 上传解析仍使用 SheetJS。
- 数字缺失留空，AI 的缺值原因保存在批注中。季度环比和差值保留公式与预计算结果，分母为零或缺失时显示空白。堆叠图继续支持可编辑单元格和 A3 横向打印。

# 未发布 — 季度正式发布与租赁成交版本

- 季度填报按百分比记录空置率，正式发布和单栋勘误共用一次换算。管理员可按发布前快照整季回滚，变动前后数值、操作人和来源提交可追溯。
- 成交修订保留原始填报人、当前归属和首次填报时间，自动继承到期跟进与事件。数据库限制每个家族最多一条生效记录，作废和恢复仅限管理员。查重、导出、地图与 AI 使用同一生效范围。
- 先应用系统配置迁移和本次数据库迁移，再更新应用。旧客户端直接修改或删除成交将被拒绝。新增 PostgreSQL 17 回归已接入 Verify，当前仅本地验证，未提交或部署。

# 未发布 — 统一系统配置与角色权限

- 将商圈排序、季度异常阈值、模块开放范围、行业字典、团队统计排除名单及角色策略集中到系统配置。管理员修改与审计日志在同一事务内完成，季度切换仍走原有事务。
- 查看、编辑、管理三档角色共用权限校验。试跑期编辑员默认关闭 AI 和 PPT，按角色开放后可使用楼宇库、模型和自己的云草稿。模拟身份、急停和预算限制在服务端复核。
- 知识库改按文档启用状态与可见范围检索。首次迁移保留有效授权资料和原索引，旧授权记录留存供回滚。

# 未发布 — 统一 AI 入口与 PPT Studio 项目接口

- 首页和地图统一核验 Colliers AI 状态，问题与楼宇选区直接进入 AI 工作台。移除独立选址、旧提案篮、旧问答及相关路由，租约到期统一从租赁成交进入。
- 审计回放独立展示已存结果、来源与研究分节，和网页研究报告共用 Markdown 渲染。历史日志名称、模型配置、会话清理和现行下载权限保持不变。
- PPT Studio 项目列表、对客审核、生成与分享迁至 `/api/intelligence/pitch/v2/projects`，移除旧工作台接口。保留项目权限、版本校验、幂等和事务审计。

- CI 继续核验真实登录、历史审计读取与导出、模型管理、PPT 草稿和项目权限。移除仅面向旧问答接口的手动性能工作流。

# 管理员 PPT Studio 权限与选址入口调整

- 具备 PPT 生成资格且已通过查询授权的管理员可在 PPT Studio 内部生成、下载演示稿。保留原有数据范围、会话校验、到期和撤权限制。独立 AI 查询、内部导出和普通账号权限不变。部署时应用 `20261214073000_studio_admin_internal_export.sql`。

- 所有角色的首页、研究报告和跨页导航移除独立选址入口。旧选址地址转到 Colliers AI，不携带旧客户参数。PPT Studio、历史方案、分享链接与 AI 查询权限保持不变。

# 未发布 — AI 工作台

- 移除输入区和截图预览中的视觉模型配置提示。未配置时仍禁用识图，提交后模型失效时仅提示截图识别暂不可用。

# 未发布 — PPT Studio 个人工作台

- 修复来源编号中的连续数字偶尔被误识别为手机号、导致已核验的提案下载报错。PPTX 和 PDF 只在导出副本中移除内部签名与来源编号，原稿和来源复核不变，正文继续脱敏。

- 普通编辑通过独立、限时、单组织授权进入个人工作台。仅允许使用自备资料和内置版式创建、编辑、同步本人草稿及下载内部 PPTX、PDF。个人模式不接入企业查询、外部模型、云图库、团队收藏及对客分享。
- 新增 `20261213140243_pitch_personal_workspace.sql`，默认不授权任何账号。新增的本人读取策略保留企业来源限制，保存时复核权限、原稿归属与版本。导出从当前会话可见的云端版本取稿，返回文件前复核授权及版本。
- 新增个人入口、编辑、断权、跨账号与同名稿保护、双格式下载测试。旧版与管理员继续使用原有权限和企业来源核验。

# 未发布 — PPT Studio 私有草稿与对客交付

- 普通顾问按本人会话和组织权限读写个人稿，不再要求企业数据查询与内部导出权。引用资料的草稿在解压后核验来源权限，保存权限版本，恢复时再次核验。在原云草稿迁移后应用 `20261213055000_pitch_private_draft_sources.sql`，为读取增加本人身份下的 RPC 与限制性 RLS。新 RPC 尚未注册时，应用仅在 PGRST202 下使用登录用户的原有本人及组织 RLS 读取，并在返回来源稿前复核权限。数据库直接读取的来源版本保护仍需新迁移。旧压缩稿缺少标记时保守处理，需保留原有资料权限。
- 区分离线、会话失效、权限、容量、冲突和临时故障，合并重复拉取并限制自动重试。发前修补预览列出保护页、改动与余项。团队范例支持检索，结构匹配不足时不自动套用。
- 个人未绑定稿可从分享面板导出无讲稿副本。服务端在渲染前后校验对客权限，拦截受限文案和来源绑定。工具栏继续下载内部稿，项目链接仍须通过原有审核。
- 原生瀑布图工作簿增加可编辑金额、累计公式和数据标签引用，调整柱间距、摘要断行与跨端字号。补充私有草稿、撤权、工作簿及八套基准稿回归。

# 未发布 — PPT Studio 与 #425 整合

- 沿用统一的工作台入口、旧地址重定向和主页按需查询。对客项目选择和只读分享沿用共享模块，保留密码解锁、有效期、授权下载、阅读统计和带看预约。仅当保存版本有效、全部页面审核通过且允许对客时，才能创建链接。
- 修复工作台标题操作区越界和对客分享弹窗中勾选框与标签错行。补充分享页及项目核验回归，复核八套合成稿 59 页和四档工作台。
- 浏览器回归按账号、角色和会话校验提案暂存，在同一帧测量结论与依据按钮位置。移动端先展开资料类型筛选，上传汇总精确核对成功、失败和未上传数量。手机地图从筛选抽屉核对搜索条件，成交填报回访先检查企业与行业恢复，再关闭合成草稿验证新增入口和底栏。

## 本地全量回归修复

- 季度填写工具菜单置于吸顶表头之上，避免表头挡住批量填写操作。季度浏览器用例按楼宇核对上季报价，缺少上季数据时明确拒绝沿用更早季度的数值。提案交接测试将合成地图标记放在地图内，继续通过真实点击核对候选和账号隔离。
- 租约到期模块关闭时，服务初始化前即拒绝访问并禁止缓存。开启后仍要求服务配置、真实管理员身份和数据库权限。

# 未发布 — PPT Studio 三端字体与原生图表

- PowerPoint 瀑布图将带符号的原稿金额放到柱顶，保留原生图表、工作簿与独立预算线。起算说明、单位和末柱颜色对齐网页与 PDF。标签为导出时写入的可编辑文本，直接改工作簿后需复核标签，或从工作台重新导出。
- 中英文译句需要换行且各自能放下一行时按句分行。网页优先使用与演示稿相应的本机字体，PDF 使用按字号调整的粗体与按需嵌入的开源宋体子集。超出宋体覆盖范围的标题整体回退。
- 增加跨零调整、预算线、原生标签、双语断行、两种字体轮廓及生僻字回退检查。八套本地样稿共 59 页，已在 PowerPoint、网页及 PDF 复核。尚未推送、部署或运行远端 CI。

# 未发布 — PPT Studio 收官复验

- 长段落优先采用原稿中的简短结论，开放列从不同原句中选择有依据的数量、时间和复核频次。原文保留在备注里，未提供的指标不补造。
- 网页、PowerPoint 和 PDF 共用开放列正文的断行规则，PDF 额外核对嵌入字体的实际宽度。多行衬线标题留出字体余量，里程碑和忠实原稿保留连续正文。
- 增加 10、15、20、25 页的并发调度与单页重试回归，核对网页和 PowerPoint 开放列逐行内容与行距。团队范例测试使用固定记录编号，避免随机编号碰巧包含原稿数字。

# 未发布 — PPT Studio 云端草稿与团队范例

- 我的演示和工作台只对已确认版本显示云端同步成功。断网期间本机暂存，重连后自动同步，服务暂不可用时按间隔重试。重复照片去重后压缩传输，读取时校验身份、大小和草稿结构。生产数据库已于 2026-12-12 完成草稿与团队范例迁移，应用改动仍未部署。
- 团队收藏按版式和图型重建模板，保留论证结构及受控主题标签，移除原稿名称、数值、坐标、图片和备注。历史收藏读取时同样脱敏，离线收藏可主动同步到团队。
- 新增八类跨职能基准稿，覆盖附件解析、脱敏、换主题、排版优化、Web 画布、只读演示和两种文件导出。修正内部保密底价组合标签、封面孤字、首期决策短章、图表单位及多系列末值位置。换主题时按素材编号识别本地封面和云图，避免校招封面与尾页重复用图，保留锁页和手选照片。

# 未发布 — PPT Studio 发前检查与客户交付

- 发前检查按排版、数字、保密、跨页节奏和导出兼容性计分。可按维度筛选并定位到页，缺少可核验原稿时单独提示。需要业务判断的数字与保密信息留待核实。
- 优化排版先尝试同类宽松版式，再校验精简建议，仍拥挤时按原文整理为三列或总览与细项。原文保留在备注中，锁页及忠实原稿受保护，支持预览、应用和撤销。
- PPTX 采用独立备注主题和可编辑图形，修正 PowerPoint 打开时的修复提示。PDF 改善长链接、宽表和双语说明排版。网络暂时不可用时云图最多重试两次，优先使用备用图。
- 对客链接只接收核验通过的已保存版本。可设置有效期、密码和客户 PDF 下载权限，默认关闭下载。阅读统计、预约及 PDF 下载均重新核对访问权限，客户 PDF 仅含公开画面。

# 未发布 — PPT Studio 工作台

- 首页支持从原稿和附件直接开始，六个业务场景带入对应主题与叙事重点。最近演示展示实际封面与保存状态。
- 需求页同时呈现两种制作模式、局部脱敏回执和附件数据去向。蓝图可定位各页，核对叙事框架，并撤销或重做编辑。
- 生成清单显示真实的排队、撰写和局部重试状态，预览随新页面更新。编辑器提供精修侧栏、按主题推荐的图库抽屉与鸟瞰锁页标识。

# 未发布 — PPT Studio 商业主题与双语排印

- 模板选择器提供五套旗舰与五套行业主题。封面使用图库摄影，封面和正文预览由实际导出引擎生成，沿用已保存草稿的主题编号。
- 换肤同步更新封面版式、自动封面图、图表序列和指标涨跌色，保留手选照片、锁页及业务数据。投行与城市暮色保留明亮数据内页。
- 董事会双语标题分层呈现。画布和导出共同保护中英文金额、面积、签约周期与商业术语，长标题自动平衡末行。

# 未发布 — 北京办公楼地图

- 子市场气泡按楼宇等级与产业园显示项目数，隐藏缺失行情和样本提示，筛选时突出所选板块。概览直接全屏打开，收起地图工具栏和重复说明。关闭后保留筛选并进入具体项目视角，缩放时更早显示项目标牌和名称。地图工具栏标明筛选入口，并更新专注视图图标。
- 展开搜索结果时保留搜索入口，清空关键词后可立即继续输入。从 AI 分析返回地图时，保留楼宇标题焦点和原阅读位置。
- 紧凑工具栏为供应和项目列表保留足够宽度，防止与显示模式、图例重叠。

# 未发布 — 季度研报

- 季报新旧版、研究报告中心和图表读取统一发布期次。跨年时自动对照上一季，图表标题随报告数据提供。AI 的样本核查示例随正式发布的季度提问。

# 未发布 — 首页与会话恢复

- 首页入口统一使用线性图标，季度研究和企业选址洞察仍从研究报告中心进入。
- 首页常规提问直接带入 Colliers AI，恢复旧会话或使用旧查询时再载入旧面板。历史季报和企业选址洞察书签继续保留期次和章节定位。
- 登录后台续签时，统一搜索保留输入、焦点及已展开结果，租约到期时间图保留页码与当前列表，子市场图谱和楼宇资产档案保留阅读状态。
- 设备信任按已验证的账号保存。退出、换号和改密清理旧会话与临时跳转状态，账号草稿和偏好按所属身份保留，管理员退出模拟后可回到原 AI 草稿。
- 下线 9 月 28 日会议演示地图及其专属代理。

# 未发布 — 安全管理员后台审计

- 用户管理将账号资料、账号安全、任务交接、只读权限摘要和近期关键操作汇到个人档案。管理员可从档案确认进入只读模拟，或直达该用户的审计与 AI 资格页面。模拟入口在服务端重新核对账号状态。

- 审计中心归为重要业务、用户与权限、文件与导出、AI 使用审计、访问轨迹与系统健康五个视角。异常提醒可直接查看对应记录，列表保留人员与对象时间线，技术筛选和导出收进同一折叠区。

- 在统一审计中记录 Pitch Studio 和 PPT Studio 文件导出、客户分享、团队范例和素材变更，以及研究报告和 Colliers AI 的服务器文件交付、AI 运行配置、用户权限与知识库索引同步。
- 审计列表显示中文事件名称及处理结果，可按文件、高风险、人员权限和所属模块筛选。私有业务快照、客户分享地址、模型设置正文及文档内容继续留在各自的受保护记录中。

# 未发布 — 后台项目总览与 AI 管理

- 项目总览显示关联计划的待跑、进行中和完成数，点击即可查看对应项目的计划。真实管理员可在详情中维护状态、估计进度和阶段重点，变更会记入审计。
- AI 管理归为五个常用视角，模型管理与路由策略在同一区域切换，故障诊断、评估测试、配置记录归入更多设置。保留个人档案直达权限管理的定位。
- AI 管理显示常规对话、深度推理、视觉识图和知识库配置状态，并列出各模块当前开放范围。截图无法识别或提案视觉体检不可用时显示明确原因。PPT Studio 和租约到期保留可辨认的权限提示。

# 未发布 — 后台开发计划

- 项目管理新增开发计划页签，支持按状态、模块、优先级和工作量筛选，正文可预览 Markdown，并可从用户反馈直接转入草稿。
- 支持粘贴、拖放和选择参考截图，保留原图、图注和顺序。Markdown 压缩包包含相对路径引用和原图。开发计划和截图仅通过真实管理员会话访问，新增、删除和导出留有服务器审计。

# 未发布 — 季度填报

- 已提交和待提交集中在操作栏，季度待切换提示收进页头。编辑区为空时，可从表格上方直接载入本季已提交的数据。提交回执浮在操作栏上方，重复提交会注明原记录的季度和时间。
- 管理员模拟进入季度填报时，按被模拟用户读取项目、草稿和提交来源。令牌刷新、切换用户和退出模拟后维持正确的登录范围。
- 提交回执丢失时，可以单独核验原提交。原请求编号和内容保持一致，草稿冲突或历史参考读取期间也能核验。
- 历史指标按分配楼宇分批读取，避免任务较多时超出请求长度。

- 填报页的历史参考只引用紧邻的上一季度。上一季度缺少指标时留空，项目概况和当季填报继续使用楼宇资料或已有历史记录中的总面积。

# 未发布 — PPT Studio 演示工作台

- 统一到新版工作台，保留旧项目的书签与跨模块来源交接。已核验的对客项目可在新版直接生成副本、创建分享并查看反馈，客户分享地址统一由只读播放器处理。清退旧编辑界面及其专用改稿流程。
- 空间与产品章节可生成三至四图画册，楼宇与供应商对标支持逐列照片和首选金额强调。普通策略页保留独立要点，旧稿中重复的楼宇规格占位会自动收起。
- 320 张云图按行业、图注、色调和整稿占用情况分配。上传实拍优先进入匹配图位。单句决策可生成深色大字页，长段诊断可提炼为三列并保存完整讲稿。PPTX 和 PDF 共用图片转码与有时限的失败重试。

- 评分与四象限、流程与治理可在同章分别成图并保留原稿讲稿。咨询图示支持转化率、交付物、架构机制、甘特审批节点、反馈闭环与 STAR 战果；PPTX 使用可编辑的原生形状和文字。目录合并为带章节摘要的单页，过渡页标出当前章节。

- 业务数据表可直接生成带参考线的成本及盈利桥、加权评分矩阵、双轴趋势、排名与堆积图，并支持面积、雷达、气泡和散点。逐列校验单位与数据源，核算失败保留对照表，宽表按容量均衡分页。
- 同章连续多表可通过各自的普通题注生成独立图表，并保留章节归属。

- 正文按小批次并行生成，通过校验的页面立即进入预览。仅重试写作失败的页面，成稿标出保留原稿的页码，可单独重试。
- 成稿接口容忍 JSON 围栏、说明、尾逗号与无害辅助字段。允许依据原稿提炼商业结论和直接计算预算结余，继续校验数字口径、实体、保密占位和限制条件。

- 公开租金、物业费、预算和经营数字可随原稿送入 AI 策划及撰写。显式保密片段、个人联系信息和凭据局部遮蔽，需求页显示遮蔽条数及位置。
- AI 可提炼含常用业务动词的页面。预算上限、免租下限等约束若被改反，受影响的改写会退回原文。忠实原稿及锁定页保留原有编辑行为。

- 默认将短需求、纪要及结构化文档交给 AI 策划，蓝图记录业务领域、叙事框架、页型与原稿依据；短稿省略导航页，长稿使用单页目录及章节过渡。忠实原稿继续依原章节排版。
- Word、Excel/CSV 和文本 PDF 混传时，表格进入同一份事实账本。可明确对应的指标优先使用最新表格值，差异集中显示于蓝图的「资料与口径」和讲稿。客户上传的 JPG、PNG、WebP 优先用于实景页。
- 一句话调整支持拆合、增删、总页数及更换页型。手改标题保留，锁页保留原位置、标题和内容。

- 修复商务行动标题误判与目录重复。封面、目录、章节页和封底随整套主题换色，数字和常用单位保持同一行。
- Markdown 充实模式会把有完整依据的趋势表、加权评分、降本桥和咨询结构直接转为图表与图示，保留原稿讲稿、全部对比行及待决事项。优化可重排旧版空情景和超长正文，保留数值与原稿。

- 需求与资料从统一入口生成可编辑蓝图。普通业务问题可按资料定制，预算口径和来源冲突保留固定核验。识别到结构化 Markdown 时可选择忠实原稿。
- 发前可按需检查代表页的构图、密度及遮挡。可直接应用经校验的排版修复并撤销。
- 个人草稿及多轮精修记录支持跨设备恢复。同步遇到版本冲突时保留本机稿件。团队收藏的结构范例可供本组织的提案规划和撰写参考。
- 视觉体检在计算版面前替换评分与比例数据，一键修复后仍显示其余发现。定制追问的补写正文可直接生成蓝图。
- 打开草稿时可在本机尚未编辑的情况下回读新版。读取暂时失败时保留草稿链接，云端写入未确认时显示本机保存状态及重试入口。数据库在写入和删除前复核当前权限。

- 修复发前审稿脱敏、通勤估读标注和排版修复的数据保护。从大纲重生成沿用锁页及其来源，切换版式保留已有指标。
- 成稿和发前排版检查可切换版式、精炼溢出文案并核对数值口径，按独立论点拆分过载页面，收紧空旷正文页。
- 七种场景均可检查标题、摘要与正文的一致性、跨页重复和版式节奏。修复可预览、应用和撤销。
- 画布支持针对单块精修或从素材库换图。锁页随草稿保存，重做一页或整套重生成时保留锁页及来源。

- 规划从需求中提取人数、预算和硬约束，按账号获权范围检索楼宇、成交、销控与正式研究。候选不足时记录放宽的条件，引用资料随成稿复核。
- 新增阶段流程、转化漏斗、战略四象限、分层架构和双面对照。画布和两种导出沿用同一布局，PPTX 图示可逐项编辑。
- 大纲显示各页版式和论点，可用一句话重排、增删或切换版式。整套精修先统一叙事，再逐页调整并更新进度。可核对改动后应用，也可取消。保留官方底表与来源，支持编辑分析、讲稿及补充获权证据。
- 补证页按各自来源复核下载，受限季度行情注明样本范围。筛选只在确无匹配时放宽次要条件。成本控件可编辑当前情景或恢复基准，首选楼宇随候选调整更新。PPTX 保留支持的图表分类高亮，讲稿可引用获权数据，咨询图示的说明可精修。

- 公共素材库与本地快照同步至 320 张 WebP。PPT Studio 成稿、示例、手动加页及大纲与模板缩略图按场景选图并去重，视觉体检保留已核验的公开素材色调。研报与季度对照和租户洞察使用同一素材库，地图及楼宇对比在实景缺失或加载失败时显示商圈环境参考。清单成功缓存 5 分钟、失败 30 秒后可重试。PPTX 与 PDF 共用 10 分钟图片缓存、裁切及本地备图。
- 大纲停笔后更新配图，示例工作台先显示内置素材。手动加页在本地备图用尽时可复用备图，确保离线导出保留配图。

- 生成时先显示目录，正文逐页呈现。取消后可回到原稿，回退页支持单页重试并可撤销，重试再次回退时保留当前编辑。流式 Markdown 成稿保留相邻原页的合并及依据。
- 精修可一次预览多项调整，包括增删、重排、拆合和切换页型。应用前可逐页核对改动。图表核对原始数据，对比表保留跨期口径，超长字段可单独缩写。

- 成稿按小组并行撰写，逐页标记 AI 或规则来源。全场景图表逐格核对同一原表或事实账本，失败页只回退到相关表格或待核验要点。原生瀑布图保留预算线与金额，密集加权矩阵逐项显示精确得分。
- Markdown AI 充实可合并、拆分和升级正文版式，在讲稿保留原文及原页对应关系。忠实直排和合规原页沿用既有规则。

- AI 可在场景允许的范围内规划提案页序和版式，保留已确认的引用页。成稿逐页记录 AI 与规则生成来源。
- 量化标题和建议核对正式季度底表、候选楼宇及用户原稿，可引用已核实的差额与变动幅度。送模前以占位符替换敏感内容，仅在本地恢复明确可对客展示的业务预算。
- 量化结论按指标、对象和期间复核，市场回执只保留实际引用。单楼页按已确认楼宇取数，趋势图沿用页标题的主指标，租赁成本以大纲确认的面积和租期测算。生成时保留顾问手改标题。

- 原稿直排与 AI 充实的正文讲稿区分口播、原稿依据和转场。原生表格按行组织口播，保留原稿金额单位和完整值。
- 优化中文词语与金额断行，职责说明与会后决策分开呈现。发前检查标出缺正文、缺讲稿及待翻译页面，可定位到对应页或讲稿栏。
- 文档扩写中的新增行动需明确标成建议。受控模型日志记录文档扩写档位、有效返回和失败回退。

- 首页首屏提供新建和继续草稿，草稿突出标题、所处步骤及编辑时间，复制和删除移入草稿菜单。
- 制作页先显示需求、资料和当前生成设置。场景、示例成稿和更多模板可按需展开。10 套模板提供从现有导出流程生成的封面和典型正文预览，长原稿及附件正文可展开查阅。

- 文档直出可以确认 18 页详案与听众。草稿保存目标页数、原稿、语言和模板，有足够原稿内容时按原章节分配正文页。
- 「改整套」能从原稿恢复章节并按目标页数扩写。增删、移动或重排先展示涉及的页码和标题，可应用或撤销。原稿不足和超时会保留当前稿件并提供恢复入口。

- 新建演示先确认文本和附件，并可展开查看识别到的章节。去除 Markdown 标记的正文仍保留供排版。只有标题或重点选项时，提示补充正文。
- 办公资料可以直接按原稿生成。新建引导稿由用户选用楼宇与季度数据。读取超限、缺页和模型回退时显示可操作提示，保留已读资料及上一版成稿。

- PPT Studio 新增独立首页，用于新建演示和继续草稿。制作页可以一键回主页，在需求、大纲和成稿之间直接切换。草稿恢复上次制作步骤和画布页。

- PPT Studio 保留会务场租预算及场地要求，继续过滤商办租户预算。纯列表和下划线标题 Markdown 可直接生成，粘贴前的语言及主题要求会生效。
- AI 润色仅完成部分时标明原稿回退。双语文档保留原稿并加上验过的译文页，未完成翻译时显示原稿状态。
- PDF 宽表金额整项显示。刷新时可恢复最近编辑，手机可切换到导出比例的横版预览。密集条目按目标页数整理，讲稿保留完整正文，目录仅列原章节。

- Markdown 多附件按来源分开解析，保留各自的标题、正文、手动分页与讲稿。AI 润色保留含许可、禁止、义务和例外条件的原稿页，其他页面继续润色。

- PPT Studio 全流程默认启用 DeepSeek 深度写作。先按片段隔离机密、联系方式和商办租户预算，再处理可用公开内容。延长成稿和精修等待时间，AI 暂不可用时提示已用现有资料整理。
- PPT Studio 送模前过滤加粗的内部段落、跨行租户租金预算及负责人姓名，并保留团队名称和一般采购预算。自由主题按子章节过滤商办租赁内容，深度模型不可用时可回退到已批准的专业模型。

- 自由主题和 Markdown 演示新增 AI 充实润色与忠实原稿选项。先清理隐私再扩写，逐项核对数字与归属，表格沿用原值，讲稿随 PowerPoint 导出。修复排期重复、章节错序和双重编号，统一排期节点的写法。
- 私密稿件跳过模型，商办章节和人员姓名在送模前清理，讲稿也核对机构背书、地点及人数。两种模式均支持中文原稿的英文翻译，目录与章号跟随最终大纲顺序，短排期节点保留正文。

- 专用章节独立分页并保留目录条目，AI 写页保留显式小节。连续数据表沿用原行列方向，视觉审计按导出宽度和行高检查表头。

- PPT Studio 按实际内容密度合并短章节、分配长章节和续表，保留手动分页并打散连续重复版式。画布、PDF 和可编辑 PowerPoint 统一更新指标、排期、分工、四格要点、阐述与对照表构图。
- PPT Studio 清除全角表格的姓名列、跨行姓名和 CSV 后置保密列，并在模型输入中完整过滤含全角千分位的预算。目录按最终大纲顺序重编号，分栏过渡页完整显示长标题。排期保留未标日期的节点并自动续页，PDF 正文至少 10 pt。分工保留数字开头的职责，指标合并连续附注，要点标题清理尾标点，客户标志与封面品牌行顶端对齐。
- PPT Studio 保留资料中的中文标点和货币写法，过滤脱敏后的空条目。目录和章节共用顺位，品牌角标锁定原比例，最多四项指标完整展示，长时间轴、分工及要点在画布和导出中保留正文。

- 在职管理员默认可用 PPT Studio、团队收藏及对客分享，显式限制优先。正式季度数据可用于成稿、精修及导出，Colliers AI 与专项资料沿用原授权。工作台区分权限不足、模拟身份、登录失效及服务异常。
- 默认准入同步检查 PPT Studio 开关和生成权限，AI 写稿独立复核外发许可。旧版可用默认业务范围新建项目和提案，指定收件人分享及正式季度更新沿用当前授权。

- 脱敏人事姓名字段，按文档主诉求判定是否进入商办流程。保留深层 Markdown 标题和机密段落之后的公开章节。英文版逐页使用通过校验的译文，待翻译的章节保留英文页框架。

- 通用演示按原章节生成目录，续表保留同一目录条目。极长网址在页面显示缩略、讲稿保留原址，纯表情标题回退到文档中的可读标题。自由主题按访谈中填写的主题与说明生成正文，并清理联系方式脱敏后残留的字段前缀。单系列柱图在两种导出格式中保持同色。新增八组部门场景的 PDF、PPTX 压测。

- 修复通用 Markdown 的元数据、代码围栏和空节分页。宽表按行续页并保留列序，通用表格使用通用编辑文案。补齐微信账号脱敏、招聘场景识别、语言重判及精修背书校验。

- 新增自由主题。粘贴或上传结构化 Markdown 后直接生成高力模板画布，按原章节拆页，支持通用表格及 PDF、PPTX 导出。无文档的自由主题最多提问三项。

- 完善访谈成果引文核验、商办附件区块隔离与联系方式脱敏，保留带币种的金额和空格分隔日期。拦截未经核实的英文数量、楼宇名称及伪装成面积的手机号，识别常见转码乱码。

- 访谈区分计划与已完成成果，写页隔离旧附件中的商办章节。草稿恢复清除内部稿的旧项目引用并提示损坏记录，附件拒绝转存乱码，导出自动补上空标题。补充跨行联系方式脱敏以及大纲和精修的事实校验。

- 资料读取拒绝乱码和空文件，可重试失败项并保留已读资料。切换场景会清除失效来源和追问，损坏的草稿记录会提示恢复结果。切页、取消或编辑后，旧改稿结果不会覆盖当前画布，小屏目录关闭后焦点回到目录按钮。

- 扩大访谈、写页及精修的个人信息脱敏范围，每轮访谈最多三问。拦截无依据的模型文案和内部稿串入的商办指标，整批精修失败时保留原稿。PDF 与 PPTX 导出兼容异常图表数值和不可读取的图片，视觉体检补查长串及表格溢出。

- 补齐短篇选址的楼宇对照、单楼正式数据页，以及市场简报的租金和空置率趋势。修复 PDF 图表数字与对照表单位截断、英文替代文字、访谈场景漂移和团队负责人回填。新增十组端到端压测及真实 PDF、可编辑 PPTX 的出图验收脚本。

- 画布内可连续对话精修整套或单页，包括调整页数、切换受众口吻和补齐发前检查发现的缺口。改稿可取消、重试、撤销及重做，产生新排版溢出的改动会保留原稿。
- 缩页优先保留结论、推荐及季报证据，普通引用页仍可精修。单页改稿只沿用本页事实，回填锁定所选缺口，整套改稿有任一批失败便保留原稿。补齐对话记录的联系方式脱敏和逐文本框检查。

- PPT Studio 默认用两轮以内的可跳过提问补充需求，支持选风格、拖入资料和直接生成整套演示，也可先编辑大纲。引导进度随草稿恢复，第二轮可返回修改首轮答案。新增附件保留已答内容，换风格保留手改大纲，地图、楼宇与 Colliers AI 沿用原有资料交接。

- 完善内部汇报与复盘成稿的标题、指标、待决事项及高力官方配图。访谈附件会脱敏，下载时重新核验楼宇与引用资料权限。大纲保留交接原件，增加页数时明确提示。
- 下载正式市场稿时逐项复核所用指标。访谈粘贴表格会清除联系人列，单楼推介只采用确认的目标，销控页保留手填事项，内部稿的团队收藏排除商办页及带来源凭证的旧页。

- PPT Studio 支持六类开场场景与官方主题。引导接口先读取需求、附件和获权资料，允许跳过提问直接成稿。内部汇报与项目复盘隔离楼宇和租赁测算，业务页以已提供资料为依据。

- Colliers AI 支持粘贴或选择截图。确认遮挡后，优先用已验证视觉能力的 DeepSeek Flash 整理选址与报价要点。原图不留存，同一次识别重试不重复计费。

- Colliers AI 可将本轮获权表格、图表和口径说明打包为内部版或客户版 ZIP，也可勾选楼宇后直接加入提案。客户版省略原始提问，打包后再复核楼书来源权限及版本。

- Colliers AI 支持跨楼检索销控空置单元，可按单套面积、同层空置合计及楼宇季度参考租金筛选，结果可联动地图和楼宇对比。

- 收口首页重复研报入口并重塑研究报告中心：将首页的北京写字楼季度研究与企业选址洞察统一并入研究报告中心；新版研究报告中心采用通栏色阶分层与数据驱动的可扩展目录，联动 Pitch Studio 实景图库自动按主题匹配且同屏防重，支持画廊与列表一键切换、实时检索与历史季报期数切换，非管理员自动隐藏受限季报并提升企业选址洞察为首页焦点。

- 网页研报按当前权限复核历史图表、楼书矩阵和明细，打印按来源导出权限输出完整明细。租期成本试算可带口径加入提案，管理台支持按业务分组启停工具，租约到期聚合标明截断样本，脱敏追问沿用原查询条件并保留未发送草稿。

- Colliers AI 上线商办顾问实战升级：新增服务端精确分数租期成本与 TCO 试算工具（含日租折月、免租期、年递增、物业与装补对比图及客户版导出），扩充楼宇筛选的空置面积、空置率、建筑高度、楼层与车位硬条件，地图选区模式开放商圈画像、未来供应、研究报告、选区内楼书检索与成本试算；对话输入框新增自动/极速/深度思考切换、多步并行查询进度、`@商圈/@楼宇` 快捷引用与本地选址需求文件解析导入。

- Colliers AI 升级出图与表格交互体验：补齐多楼宇跨季折线、租金空置四象限散点、分布直方图、未来供应项目体量及按季成交柱图，支持多指标图表切换与服务端鉴权 PNG 导出；多工具调用收进同栏标签且切签保留筛选勾选状态，数据表新增列排序、表内筛选与勾选联动地图/对比，新增不含内部审计字段且保留可读期间范围的客户版 Excel 导出与带样式表格富文本复制。

- Colliers AI 上线楼书条款对比矩阵渲染与实时复核导出、AI 管理台禁用工具在 V2 全链路生效、长请求 120 秒超时与断流/停止保留未保存内容可复制，并打通顶栏网页研报直达与多楼宇/楼书/供应/商圈/研报的提案交接及对话摘要透传。

- 修复 Colliers AI 回复因连接中断或超时停在处理中。已保存的回答和标题会自动恢复。旧版查询增加流式保活和恢复，Pitch Studio 与 AI 研报的超时请求会退出等待并提示重试。

- 需求框可导入报价资料并带入选址及成本条件。调稿栏与分享菜单可在本机检查关键缺项。页面可收藏到团队画廊，保存时移除演讲备注、隐私内容及非公开图片。
- 团队收藏经服务端校验与审计，受限来源无法收藏，每队最多 60 页。附件保留预算期间及物业、免租单位。发前检查覆盖全期成本，换楼时更新自动区位图，手机画册的主图按图框裁切。

- 新增续租与搬迁现金流、工程机电与 ESG 核验、建筑画册双拼三种模板。区位交通页可读取楼宇和地铁站的经纬度并绘制通勤圈，旧草稿仍支持示意坐标。

- 客户试算先核对原图的逐楼成本，免租条款不同则显示相对增减。带看名单限已审核候选，预约可跨版本查阅，匿名写入有频率和停留上限。双屏提词跟随工作台页数。

- 对客链接支持按已审核条款试算三年租赁支出、查看可租连片，并可在联系封底收集带看预约。顾问在分享弹窗查看匿名阅读统计和预约，放映底栏可另开同步提词屏。

- 画布支持拖动照片构图、鸟瞰批量整理、选中文字强调或精简、内容偏满时拆页及封面客户联名。焦点、强调和联名同步到 PDF 与 PPTX。拆页核对排版并保留租金单位和可租连片，照片构图支持方向键。

- 修复极端瀑布数值卡死、过期 AI 预览覆盖编辑、换楼后画册和摘要残留旧楼宇、撤销后数字显示滞后，以及存储满时无法新建或切换。调整双语摘要、区位图站名和季报图表导出版式。

- 对客只读链接从已保存、逐页获权的对客稿生成并支持幂等重试。讲稿留在本地。交接及销控导出复核原来源版本，PPTX 原生图表可编辑数据。

- 新版提案支持中、英和双语及四类行业语气。调稿可插入商办版式并保留结构数据；地图比选、季报与项目链接可把原查询条件带入新版。

- 新增无编辑控件的 16:9 放映和顾问讲稿开关。对客分享保存有期限的只读画面，讲稿留在工作台，旧版收件人链接沿用原权限。

- 画布可编辑图表与商办图形数据、增删条目。目录支持复制、拖拽和快捷键，演讲备注随草稿保存并写入 PPTX。

- 版式切换和插页显示实际构图缩略图。律所选址、科技搬迁、业主招商和季度简报可一键创建并保存为独立草稿。

- 封面、执行摘要与楼宇对标采用开放画册版式；新增成本瀑布、双维定位、交通示意、楼层分布、团队方法与联系封底，图形随提案导出。
- 新增暖石金、国际咨询墨翠和投行黑曜陶土三套主题。封面、执行摘要、双楼对标支持原生 PPTX 和 PDF 导出，19 张建筑图库可按分类浏览并调整裁切焦点。
- 需求、大纲和成稿按账号在当前浏览器自动保存，最近提案支持恢复、复制和删除。地图与 AI 外部引用打开独立草稿。

- Colliers AI 将获批的旗舰模型集中用于商业提案撰写与策略改稿，日常选址、查数和楼书对照保留 Flash。已完成的回答可提交纠错反馈，并新增错题提炼、每周零费用巡检和退步拦截。

- Colliers AI 和黄金评测按当轮意图加载顾问指引。评测按实际返回范围核对筛选，识别等价单位、获权原文数字和可复核的差值。候选格式纠正失败时，用已查资料补齐短答并保留失败记录。

- Pitch Studio 按租户选址、单楼推介、业主招商和季度简报写入谈判与核验建议，支持整稿改写标题和策略正文。数字与认证原句受保护，模型不可用时仍可生成提案。Colliers AI 与黄金评测采用同一顾问框架。

- Colliers AI 在回复结束后同步待索引资料，支持商业地产常用条款口语检索和多楼书对照，保留原件定位并标出缺项和版本冲突。评测器识别面积等单位、提问中的约束及可复核的计算。

- Colliers AI 接入租约到期线索、楼宇分位与离群、同季租金与空置率相关性及跨季多楼对标。慢脑单步默认 8,192 token、35 秒，仍受部署与费用上限约束。黄金评测直接核对自然中文中的业务数值，保留结构化来源校验。

- Colliers AI 按查数与分析意图切换推理深度，多轮追问复用已生效的筛选范围，交付前核对引用与待核事项。黄金评测候选同步按复杂度路由，并在通用证据规则触发时纠正一次。
- 修复导出权限恢复后楼宇排名追问丢失商圈条件的问题。追问按实时查询权限校验沿用的筛选条件。
- 校准商业地产黄金评测的数字绑定和裁判格式，增加候选答复收口机会。楼宇消歧支持获权范围内唯一的简称，商圈查询识别“望酒”。
- 补齐新版提案文件导出的登录、权限复核与图片来源限制。AI 研报回放实时重查原件版本和现行权限，遇到失效引用时隐藏依赖它的旧回答。
- 新增商业地产黄金评测、事实核验与顾问质量评分、人民币预算预设及版本对比报告。常规评测保持离线零付费。
- 第四阶段全场景复用与入口收口：同一套 12 类通用版式积木与 5 套主题全面覆盖租户选址、单楼推介、招商代理（业主提案，自动补齐同商圈竞品对标与楼层销控／策略页）及北京写字楼季度市场简报（自动拉取四大核心商圈净有效租金与空置双走势）；入口页补充四场景快捷示例，旧版工作台保留历史项目链接并提供「返回新版 Pitch Studio」快捷切换。
- 第三阶段高自由度编辑与视觉体检：工作台新增撤销／重做、顶部候选楼宇增删替换全文联动（保留自定义对比列、手写备注、实景图与租赁条款）、底部一句话 AI 改稿与改动预览、对比表删列、同楼已获权实景照与本地实拍图上传，以及成稿自动视觉体检与一键优化；入口页补充快捷需求示例，大纲页集中呈现本轮选址硬条件。
- 管理员可从客户提案入口填写需求、确认楼宇和页面顺序，再生成并下载提案；开关 `PITCH_STUDIO_V2_ENABLED` 默认关闭。地图选楼和 Colliers AI 已授权引用支持带入；既有项目链接继续进入原工作台。
- 北京在册楼宇检索兼容「北京／北京市」口径并按两位小数格式化展示指标；在线模型策划与专题建议按页绑定职责，补齐楼宇搜索焦点回归。
- 成本测算按同季已提交月报价与锁定值核对后折算日租金。无法确认单位时使用注明依据的参考值。
- 成交参照与楼层销控专题按候选清单重查授权资料，在页内保留日期口径和单元核验状态。
- 选址样板扩展至 13 页，工作台可添加 12 类页面、切换排法与五套配色，现场修改加权评分和租赁成本，并导出原生 PPTX 与矢量 PDF。
- Pitch Studio 新增鉴权后的活大纲策划、楼宇增补和提案生成接口。支持快报、单楼推介和专题页，正式季度数据在成稿前重新核验。

# 2026-12-03 · 新版 Colliers AI、企业混合知识库与小范围灰度

- 新增独立 `/ai` 工作区与统一业务工具底座，支持多轮流式问答、楼宇筛选与排名、季度指标与趋势图表、授权 Excel 导出及地图选区追问。
- 新增企业混合知识库检索（语义向量与关键词融合），支持原件版本与页/段/工作表行定位、权限隔离、实时撤权失效及防外泄核验。
- 打通 `/ai` 获权研究结果转交 Pitch Studio 核对并保留原生可编辑 PPTX 导出；新增按账号名单与比例控制的灰度开关、一键暂停回退旧查询，以及运维日报汇总能力。

# 2026-12-03 · 选址、研报与成交填报

- AI 选址勾选的楼宇可在同一张地图核验。对比送入客户提案时保留目标楼、关注指标与各楼数据期。返回项目即可查看上次导出进度或下载已完成的文件。修复已授权用户从选址候选生成方案时无法读取本次推荐记录的问题。
- 季度研报链接保留阅读章节和筛选，短暂断线后可继续读。当前视图可连同期间、来源和口径引用到提案或打印。资料库和报告从原入口返回，洞察能保留已选策略与看楼核验项。
- 成交填报支持粘贴文本或表格、核对后填入。已有成交的未保存编辑可在原标签页同账号重登后恢复，年份与季度报错能定位。后台搜索、取消新增用户及资料库单文件取消和重试均有针对性处理。
- 首页按找楼、选址和做提案排列常用入口。研报、楼层图、资料库和季度填报收紧布局，手机仍可操作完整流程。

# 未发布 — 地图、选址和填报体验

- 地图周边对比可恢复半径与筛选。窄屏收起次级制图工具，保留搜楼和查看项目详情的入口。搜索结果区分楼宇和企业，可从楼名直接打开详情。
- 楼宇对比保留候选和筛选；楼层图支持在房源区上下滑动；Pitch 切换筛选时会丢弃旧分页结果。AI 选址按楼宇并排呈现租赁条件和推荐理由，手机按阅读顺序展开。小屏横向柱图可同屏比较完整柱长，桌面及下载图形沿用原尺寸；手机 Pitch 项目名与行操作分开展示。
- 成交草稿按账号恢复，保护另一窗口保存的新版。季度填报支持定位错误和撤销批量粘贴；手机用户管理和资料库的常用操作直接可见。

# 未发布 — AI 板块质量与体验升级

- 选址推荐补充同季片区租金对标、获权楼书与销控、看楼核验和谈判动作。黄金评测支持并列查证，遇到输出格式错误时纠正一次并记录原因。
- 修复多步查证中出现可自纠的无效工具入参时误标整轮失败导致回答不落盘的问题，并将对话单轮默认输出上限提至 3,072 token 以减少超长选址建议截断。
- 服务端流式过滤查证前的过渡播报，放宽多步综合选址任务的累计用量上限并优化精简查数与权限受限降级指引。
- 识别望京等常用商圈简称，压缩全城专刊摘要和会话存储，兼容旧会话并纠正中文模型用量估算。工具查证后直接给结论，期初无样本导致跨期配对全空时按各期有效样本出图并说明口径。
- 修复未确认接收时的原键重试、并列导出澄清及执行上限下的部分交付。近地铁选址按候选楼宇确定最新季度并遵守步行上限，多市场滚动趋势保留较新单边数据，楼座合查明确标记缺失指标。
- 顾问式回答统一指标名、季度和百分比格式，按已核验样本计算两区差值并给出选址核验建议。桌面结论依据与正文对齐，缺失产物单独提示。原句 Q1～Q11 与 Q13 接入 Vitest 和隔离 Auth 回归。Colliers AI 继续仅向获权的真实本人管理员开放。
- 旧选址与需求解析接入统一查询控制、预算和审计。推荐及方案候选按字段授权读取，推荐交付前复核原季度正式记录，方案沿用同一季度引用。
- 回答与解读绑定已核验结果，多轮提问沿用获权上下文。首页按正式有数期间提供示例，输入区支持自动、快速、专业、深度。
- 成交与楼宇资料可基于已核验结果解读，榜单比较沿用原排位。重发和弱网中断可凭原编号恢复原回答及澄清选项。
- 导出按钮标明结果范围，附件按交付单元格裁剪来源并保留相关口径和限制。多表 Excel 保留缺值状态和数值零，恢复与下载按失败原因给出下一步。

# 2026-12-02 — Pitch Studio 交付闭环、工作台减负与按需选楼选页

- 打通中文正式提案对客合规交付：新建、已有内部稿与楼宇入口支持按通配授权选择对客用途并生成关联副本；核对页列出内部排除项，仅采用已发布、获批且按需脱敏的固定素材版本，保留导出及下载硬拦截。
- 修复单页素材撤回锁死整稿与失败任务重试空转：新增作者隔离恢复入口（失效页遮蔽内容，合法页可预览，删除或替换失效页后重算导出资格）；失败整套提案支持按原任务编号原子重领与确认复核。
- 工作台界面减负与幻灯片文案清理：收薄项目顶栏与画布控制条，精简右侧属性栏与首页助手入口；幻灯片正文改为简洁商务口径与短脚注，详细核对计数与表名收敛至获权「数据与来源」；统一属性与画布自动保存队列，纯切页零写入。
- 按面积和预算分级选楼及生成前逐页勾选：解析面积口径、预算周期与费用要求，优先精确匹配获权可租单元并按 5%／10% 两档补充软条件，缺资料标为待核验／季度参考；生成前核对按实际成稿页展示版式、摘要、行范围、来源及缩略图并支持逐页勾选，选页确认同步进入生成租约与失败重试。

# 2026-11-27 — Pitch Studio 3.0 集成核验

- 整合提案证据校验与文档刷新，保留新版子市场工作区中的提案交接。修复数据预览与提案编排的类型兼容，按既有指标精度显示正式数据，并将多页 PDF 下载接入真实 HTTP 回归。
- 招商提案保留已发布区域研究及原始引用，独立显示资料日期。提案确认写入在同一事务内复核父项目版本，已保存的同一请求仍可重放。集成媒体凭据、工作台交接与归档复用，并补齐受影响的焦点和权限回归。
- 普通提案入口使用统一业务来源和实景素材编排。确认后保存已审阅的页面、原始素材凭据与工作台楼宇和季度，复制前置项目的版本检查。归档导出按所选页保存并重新核对原始视觉凭据，保留单独的研究资料导出授权。
- 招商代理可在获权管理会话中带入历史 Stacking Plan 附页。附页保留独立披露级别和来源日期，保存后继续绑定独立业务资料许可，内部交付复核原始凭据与审计。
- 市场季报可以核对另一正式季度并生成关联项目，原报告保留保存的修改。全量工程验证覆盖四套提案的图件、保存、原生双格式导出、候选替换与跨季度生成。

# 2026-11-27 — 地图工作台精修（Phase 06）

- 集中首页、子市场和楼宇行情的统计方法，缩减 KPI、研究标签和项目列表的常驻说明；保留范围和单样本提示。修复隐藏弹层截获 Escape、研究刷新时图表中断和移动端区域资料到达后重复定位。逐项状态与数据边界见[地图验收清点](docs/changes/map-phase-06.md)。

# 2026-11-27 — 地图子市场研究与正式行情接入（Phase 05）

- 16 区加入可引用的区域事实、研究观点和入选项目。地图按正式季度实时计算等级差或同样本变化；园区市场优先展示园区存量。管理员沿用保存并展示入口，支持来源维护、并发保护和历史回退。
- 提供兼容迁移与幂等导入。完成 PostgreSQL 17、PostgREST 及生产构建的权限、读写、审计和回退回归。研究清单、统计缺口与导入边界见[Phase 05](docs/map/submarket-research-phase-05.md)。生产仍采用既有资料。

# 2026-11-27 — 地图季度市场可视化（Phase 04）

- 子市场行情按观测数量和连续性呈现折线、散点、两期对照或单期数值，并保留读取窗口内的完整正式季度。研究视图支持同季度甲乙级比较、有效面积覆盖和同样本变化，概览补充轻量季度条与楼宇构成。复用 Phase 01 口径和 Phase 03 工作区，无迁移或生产数据修改。

# 2026-11-27 — 移除全量浏览器回归的 PR 合并门槛

- 原全量浏览器及性能矩阵仅每日定时和手动完整 Verify 执行；保留全部测试命令。普通及敏感 PR 仅执行适用定向浏览器功能回归，严格局部 UI 使用相关测试，数据库、Auth、类型、Lint、单元测试、生产构建及搜索焦点保护保留。新增真实 Git 范围分流回归，实际 CI 耗时以远端结果为准。

# 2026-11-27 — 开发效率与 Vercel 部署治理

- 禁止普通分支自动部署；统一 Node 24、缓存 Next 编译、Draft 常规验证及 ready-for-review 风险重检，失败诊断产物保留三天；集中推送与共享文件协作规则。补齐 Chromium 缓存、数据库与应用浏览器并行、非差异任务浅检出、严格 UI 相关测试与差异 Lint、覆盖不明回退及已合并 PR 的重复构建消除。Draft 不形成绿色合并门槛。实际部署和 CI 提速待验证。

# 2026-11-27 — CI 常规／完整工程验证分流

- 保留 main 的两项必需状态，普通 PR 使用核心工程检查、生产构建及适用地图／AI 功能回归；敏感及未知变更保留完整套件。完整验证增加每日定时及手动入口，main 不再重复完整验证；新增分类与汇总失败回归。保留所有现有专项测试，不更改生产数据或权限。远端验证与合并状态见 PR。

# 2026-11-26 — 地图紧凑工作台与实心子市场气泡（Phase 02）

- 在 Phase 01 事实契约上精修顶部数据条、统计范围与精确面积入口、搜索清空及模式工具分组；统一实心子市场气泡的信息与数据状态，修复工作区避让、重复稳定事件漂移及横屏看图按钮被吸顶分区栏遮挡及 320px 搜索宽度不足，保留单地图实例及手机完整操作。基于已合并的 #319；设计选择、视口对照和验证边界见 [阶段说明](docs/map-market/phase-02-workbench.md)，本阶段不涉及生产数据写入。
- 连续性、经纪人及客户方案回归按实际可见的按钮或选择框操作，保留窄屏模式切换、返回状态及控件遮挡断言，不依赖旧布局断点。

# 2026-11-26 — AI 回答引擎首轮纠错与研究阅读

- 续接正式季度 AI／地图统计口径、真实生产只读复算、管理员任务交付质量指标、零付费合成评估、已获权样本清单与完整性校验；全部在独立 PR #324，未合并 main 或写入生产库。当前状态地图估算仍独立，不与正式季度混算。

- 两期季度结果默认直接展示同源表格，显式表格／图表偏好参与回答编排；修正两期变化的连续趋势措辞、图表浮点刻度和轴标签，短表格及图表采用紧凑阅读布局。保留正式季度来源、权限、审计和完整数据工作区；验证以本 PR 工程 CI 为准。

# 2026-11-26 — 地图子市场研究工作区（Phase 03，未部署）

- 提供快速摘要、标准分栏与全屏研究；沿用 [Phase 01](docs/map-market/phase-01-contract.md)，分开呈现当前筛选存量与完整授权子市场的正式季度行情，租金和空置率分别取最近有效季度。按规则从当前筛选内选取可定位的甲乙级代表项目（非推荐排名），仅按需读取已审核照片；从地图下钻项目后可返回原子市场阅读位置。保留既有区域画像、维护权限及发布流程，无生产变更；结构化内容留待 Phase 05。
- 上一修订版的 TypeScript、Lint、定向及全量 Vitest 重跑和生产构建均通过；已扩展现有地图浏览器自动回归，最新差异的最终复跑及 CI 结果由 PR 另行记录。
# 2026-11-27 — Pitch Studio 3.0 视觉资产引擎

- 为正式楼宇照片、区位示意和历史 Stacking Plan 提供共同视觉引用与按页批量复核接口。已归档图库原件可用于获权的内部提案，保留署名并支持竖幅外景。区位图按获权目录点位生成，支持已确认城市的全域。霄云路旧期资料沿用原始日期与管理员边界。接入、许可和验证范围见[房地产视觉资产](docs/pitch-studio/visual-assets.md)。

# Pitch Studio 3.0 演示设计引擎（专项分支）

- 增加六套版本化设计候选、按内容选择的构图、原生图片焦点裁剪、散点、基准线、堆叠柱与热力表。旧主题和场景可继续读取。候选、接口、演示及复跑步骤见[演示设计引擎](docs/pitch-studio/design-engine.md)。

# 2026-11-26 — Pitch Studio 1.1 商业模板生态（独立 PR，未部署）

- 增加 80 个有序内容业务模板、48 种受控布局与 8 套提案，连同原有能力共 104 个可用模板、60 种结构；真实缩略图、私人示例、正式套装及 AI 目录接入既有工作台和原生导出。新增迁移不改变生产授权。完整目录、开源来源及执行验证见[模板生态](docs/pitch-studio/template-ecosystem.md)。

# 2026-11-27 — Pitch Studio 3.0 统一房地产业务数据

- 四类提案共用现有楼宇、楼书、正式季度、获权成交和研究。加入规则竞品、实际楼座关系、字段级来源与权限状态，以及成交面积区间。补充楼书字段保持独立授权，生产数据及现有授权不变。见[数据契约与验证](docs/pitch-studio/unified-data-context.md)。

# 2026-11-27 — Pitch Studio 3.0 文档工作流（专项分支）

- 工作台按已固定的业务记录版本展示对象来源、比较并提交数据刷新，保留原稿和项目历史。新增受控 AI 局部事务、经复核的 Add to Pitch，以及生成任务重放。成交库按日期、数据集、楼宇与子市场筛选转入，确认请求重放时保留原回执。数据刷新可保留同页人工说明及已选原生图表类型。
- 正式导出按所选页判断披露，复核固定素材和图片权限，支持 PDF 并沿用原生 PPTX。相同版本和选页可复用已归档的同规格文件。 同一 PPTX 内字节相同的照片共用一个图片部件，保留各页独立的原生图片对象。新增指定账号的只读演示，固定项目版本，支持到期与撤回，并逐页核查素材及图片授权。采用向后兼容的迁移。权限、刷新、任务和文件通过同一套隔离 PostgreSQL 17 回归验证。接口及集成边界见 [文档工作流](docs/pitch-studio/document-workflow.md)。
- 隔离 PostgreSQL 与认证 HTTP 回归共用 Pitch 迁移清单。HTTP 用例覆盖完整 PDF、PPTX 文件复用、指定账号分享及撤回。
- 生成与导出入库后中断时，状态查询可恢复原任务；并发查询沿用数据库原子领取。业务提案按图片版本复用同一次下载，跨模块交接继续由专用确认命令排队。
- 同一项目版本、受众和页序的并发导出共用一份归档文件，且保留各自收据。首个任务失败后，后续任务可以接管。
- 同一生成任务中，参数相同的正式查询只执行、归档一次。多个章节可复用该快照，同时保留独立标题和获准研究说明。
- 地图与季度分析选择的子市场可转入所选正式季度的汇总表，保留指标、有效样本与分母。 季度研究可按报告版本转入北京甲级写字楼的获权跟踪样本。获权的 Colliers AI 汇总结果转入时沿用原指标和筛选。
- 新版正式提案复用工作台的持久任务和独立工作租约；子项目、成功收据和审计在同一事务保存。数据库隔离回归覆盖取消、断线重查、审计写入失败及父项目并发改版。
- 正式提案完成后可从「我的 Pitch」重开。历史 Stacking Plan 转入沿用历史资料日期与管理员权限，页面及原来源固定在同一次事务。
- 新版正式提案的对象绑定可查看已归档的实体、字段、查询和权限版本。正式数据段落受保护，人工说明与历史版本可继续编辑和恢复。
- 正式提案的季度新版支持在同一事务中保存正式快照与可匹配的人工编辑，保留原稿历史。审阅列出两季实际数据差异和需复核的结论。
- 工作台导出按已核对的项目版本固定页面范围。并行重新排序时拒绝过期请求，已归档文件和原导出回执仍可按各自授权读取。
- 历史楼层页添加人工标题或说明后，获权管理员仍可按原有权限内部导出。楼座、正式资料日期和披露限制继续沿用固定来源。
- 素材库复用历史页面时固定所选已发布版本及业务日期。连接中断后可用同一请求重试，导出继续核查原件及媒体授权。
- Colliers AI 正式查询可按原结果收据转入 Pitch，保留分组、筛选和跨季比较窗口。较宽的结果会拆成可编辑的原生表格。
- 已审阅的数据刷新可与结构化 AI 页面修改一起提交。受同一快照影响的页面须全部进入复核范围，校验或审计失败时回滚整次保存。
- 市场报告支持审阅同季度的正式数据更正。仅在已核准来源或数值有变化时生成独立新版，保存时重新核对原查询范围和项目版本。
- 工作台按对象关联固定的历史素材和媒体版本，并追溯楼宇照片、地图与历史楼层图的原生引用。来源撤回后隐藏对应的素材库媒体元数据。
- PDF 正式导出按选页逐页读取素材库图片。同一版本的原图在最后一次使用后释放，降低大图提案的内存峰值。
- 支持向有独立业务查询权限的实名账号分享固定季度页。每次打开重新核对楼宇、子市场、字段及来源授权。
- 工作台可按已验证邮箱创建、复制和撤回固定版本的只读演示链接。接收者登录后浏览获准页面。

# 2026-11-27 — Pitch Studio 3.0 并行开发基础

- 在 PR #323 之上定义跨模块的提案、证据和工作台交接类型，明确专项分工及待验证的实际链路。见[并行开发接口](docs/pitch-studio/parallel-development.md)。

# 2026-11-27 — Pitch Studio 3.0 房地产提案（独立 PR）

- 新增招商代理、写字楼选址、季度市场报告和单楼推介四类证据驱动配方。按获权楼宇、期间、素材与主题生成可编辑页面，保留缺项、原始来源和客户披露约束。见[房地产提案编排](docs/pitch-studio/flagship-proposals.md)。
# 2026-11-27 — Pitch Studio 3.0 AI 提案策划（开发分支）

- 增加自然语言提案策划、逐页来源绑定、确认生成及版本化修订审阅。保留既有确定性模板。符合运营许可的复杂需求使用一次结构化模型解释。统一策划接口可读取授权季度、固定版本的实景和地图，以及明确选定的已发布团队或案例。获权分析归档可在原查询、表格与来源一致时生成，提交前再次核验来源和权限。 原生条形、柱状和折线图可预览后通过受控事务切换，保留原数据与来源。 核对提案时比较业务证据版本与权限，保留实际用于成稿的查询凭据。 精简提案按用户关注点保留获权分析页，选址需求单列面积、预算与待确认条件。 新增竞品支持同名核验、同季度重查及版本化对比附页。 季度修订可按原查询范围选择最新可用正式季度，并核对所需基期。常规 AI API 接入工作台的季度与竞品审阅。整套精简预览移除页及前后页数，并保护独有来源和人工编辑。商务、高端与研究风格切换绑定已登记的主题版本。AI 生成入口可接入工作台持久租约，领取后重审并固定事务目标。整套语言切换及选址重策划可在确认后生成关联子项目。楼宇照片审阅固定原生对象和素材版本，确认后按原位替换并保存历史。中英文切换可复用获批译文，并在保留人工编辑、事实数字和来源的同一项目中保存。自然语言明确指定的风格会固定主题版本，供生成事务复核。接口、数据范围及专项回归见[AI Proposal Director](docs/pitch-studio/proposal-director.md)。

# 2026-11-27 — Pitch Studio 2.0 提纲交付（开发分支）

- 从需求进入可审阅的提纲，提示缺项。提交超时后按原任务编号恢复；生成后在同一项目编辑、保存并导出可编辑 PPTX。正式季度页标注仅限内部，环比、同比期间在预览与 PPTX 表头独立成行。浏览器下载、权限拒绝、原生对象及隔离回归见[实施检查点](docs/pitch-studio/native-platform.md#pr-323-提纲到可编辑-pptx)。

# 2026-11-27 — Pitch Studio 3.0 工作台与业务交接（专项集成）

- 首页增加正式提案规划、四种业务场景与收藏入口。编辑器提供可调宽三栏、专注画布、章节跳转、页面菜单、批量复制、真实布局缩略图及对象对齐辅助。
- 画布拖动可吸附到页面与对象的边缘或中心，组合保持成员间距。图层多选支持六种精确对齐，沿用画布撤销和现有保存流程。
- 设计面板可为多选页面预览同一版式，核对后以同一项目版本保存。无法完整渲染的页面会指出页码并停止应用。
- 单一业务范围可在首页直接核对提案，确认后按计划主题建项，并沿用原编号恢复中断响应。多业务范围先选项目归属。生成进度以服务端回执为准。
- AI 规划和修改分别核对原请求、项目版本和影响范围。正式数据绑定先预览前后值。楼宇、子市场与 Colliers AI 的获权结果可携原选区进入统一加入 Pitch 审阅流程。前端依赖 Agent 05、06 的服务端接口。实际验证范围和接入限制见专项 PR。
- 数据栏可搜索和选择楼宇，沿用当前项目的默认季度核对正式值和来源，再以同一审阅指纹追加页面。追加页的临时勾选保留项目原有关联；项目设置可明确修改整套提案的关联楼宇。子市场详情带入最近有正式行情的季度。
- 接入季度研究交接接口后，获权管理员可将当前报告版次的北京甲级写字楼跟踪样本核对并加入北京 Pitch。
- 地图多选和数据面板可沿用同一组楼宇及季度规划办公选址方案，核对后生成新项目。原有加入数据页入口保留。
- 地图同季度楼宇多选可带入正式季度，Colliers AI 的正式分析结果沿用原季度。楼宇、子市场和成交交接会核对返回的来源范围。
- Colliers AI 归档重放接口可用时按结果 ID 交接，核对原期间范围后生成保留查询口径的可编辑页面。
- 楼宇搜索切换关键词后取消旧分页并保留已选楼宇。分页失败时可沿原查询重试。
- 导出接口支持版本核对时，工作台按已审阅的项目版本提交，发现并行修改会要求重新打开项目。
- 季度更新在数据面板和 AI 审阅中核对原页、正式季度及保存结果。助手需要正式核对时带入指定季度，来源版本变更但数值一致时给出明确提示。
- 支持正式数据联合更新的版本可在季度核对时补充本页人工说明，随已审阅数据提交同一版本。
- 数据面板可使用已选楼宇直接追加区位图或单栋楼宇的获权历史堆叠图，沿用已注册模板和真实生成任务。
- 数据面板沿用已选楼宇核对成交明细或行业分布，可按日期与来源筛选，确认后追加到当前提案。
- 数据面板和楼宇详情的 Pitch 交接可沿用已选楼宇规划单楼推介，自动预览拟用照片，确认后生成独立项目。
- 数据栏显示已审阅提案的正式查询来源、日期和字段。提案同时含历史堆叠图时，其他页面的季度绑定仍能读取。
- 数据栏可核对已绑定图片、地图、堆叠图和历史原件的固定版本，从画布图片可直达该素材的来源。
- 属性与画布按当前项目版本核对正式数据绑定。正式段落只读，可直接查看来源，同页的人工正文保留编辑入口。
- AI 审阅显示原生图表换型及影响页。支持完整季度事务回执时，可在原窗口核对正式值并应用；最新季度建议会带入数据检查器。
- 确认生成后自动查询原任务，进度查询中断时可沿用同一编号恢复。市场季报可按服务端审阅生成新版。精简整套提案时先核对前后页数及将移除的页面。
- 从画布选中的素材库图片可直接打开已发布图片搜索。换图保留素材版本与来源，并使用现有保存和导出流程。AI 的语言、客户更新可核对正式范围后生成衍生项目。
- 正式提案确认前可查看本次实际选用的楼宇实景照片和授权来源。预览逐张核对原件摘要，照片版本变化后需重新规划。
- AI 同楼宇实景换图可核对原照片、备选照片、来源与影响页。确认时沿用审阅指纹，保存后核对照片版本并接入工作台撤销。
- 画布选中已绑定的楼宇照片后，可按类别查看同楼宇备选照片。缩略图从授权原件生成，验核原件摘要后显示；更换复用已审阅的照片事务。
- 提案助手可按当前页或指定页码范围预览新布局。确认后按原项目版本一次保存，并核对相同渲染场景和来源。
- 按授权的历史堆叠图交接契约，Stacking Plan 导出菜单传递原楼宇与楼座。审阅使用来源日期或观察日期，并按来源城市确认目标提案。
- AI 可核对获权竞品及同季度对比数据，将确认的页面追加到当前提案。工作台显示追加进度，并可撤销已保存的追加。
- 接入逐页导出资格、PDF 和实际任务阶段。快捷下载对应当前文件格式、使用范围和页码。遇到响应中断时沿用原导出编号。成交库按已应用的来源与年份把代表成交交给 Pitch 审阅，无法完整传递的筛选保留在原查询。

# Pitch Studio 2.0 从当前页发起文字修订（开发分支）

- 直接从「当前页面」发起修订，不需重新搜索素材。服务端绑定项目、页面版本与原素材，检查完整文字授权后才排队。超时查同一收据，不重复请求模型；核对前不改画布，结构化数据不进改写。

# Pitch Studio 2.0 确认修订后应用到当前画布（开发分支）

- 对已发布素材原样插入的单页，可同屏核对真实原页和仅含所选文字的修改稿，再应用到当前页。保留来源与历史，权限撤回、并发改稿、正式数据页、脱敏片段、已手工布置或分页的不适配情况不会强行覆盖。

# Pitch Studio 2.0 逐项采用与版式对照（开发分支）

- 可单选或多选 AI 建议的标题和段落，改动选择后须重新预览。保存绑定同一批勾选内容；非所选段落、表格和其它素材保持原样。支持默认模板下的完整前后版式对照，不覆盖现有画布或以不完整预览冒充全稿。

# Pitch Studio 2.0 文字修订对照（开发分支）

- 工作台和 AI 管理在采用文字修订前展示原文、建议、素材版本和未修改内容。确认后只生成同范围的私有素材草稿，不覆盖当前页。脱敏任务不回显完整原文；授权撤回、版本变化或未查看对照时无法保存。

# Pitch Studio 2.0 提纲中的正式季度环比与同比（开发分支）

- 可选在提纲里同时审阅并生成净有效租金、空置率的跨季度原生表格；固定比较上季度及去年同季度，区分相对变化率和百分点。基期缺失或无效不补零；复核时基期数据变化，整批暂停。复用正式数据和内部授权，不调用模型。

# 2026-11-26 — Pitch Studio 2.0 楼宇季度数据入提纲（开发分支）

- 提案助手可以把项目设置里明确选择的 1–5 栋楼宇和一个正式季度加入同一次批量生成，提交前展示名称、真实数据、单位和缺失标记。后台重查证据和权限，防止楼宇、季度、资料版本或查询结果被静默替换；混合提案保留来源、内部披露及对客导出限制。未部署，不调用额外模型。

# 2026-11-26 — Pitch Studio 2.0 审阅提纲的原子生成（开发分支）

- 章节显示实际素材与版本，可审阅排序后一次提交完整提纲；一个后台任务处理全部章节，保留原稿并拒绝换版素材。未部署，不调用额外模型。

# 2026-11-26 — Pitch Studio 2.0 画布对象组合（开发分支）

- 从图层列表多选组合、成组移动及解组，保持所有成员的相对位置并支持撤销。原生 PPTX 保留成员位置，不写出原生组。未部署。

# 2026-11-26 — Pitch Studio 2.0 图层排序与图形叠放（开发分支）

- 新增图层选择和上下移动，允许明确开启的图片／形状叠放，保持 SVG 和原生 PPTX 对象顺序。保护来源、页脚、品牌和数据文字，未部署。

# 2026-11-26 — Pitch Studio 2.0 原生对象旋转（开发分支）

- 图片和非背景形状支持按 15° 旋转、归零，预览与原生 PPTX 共用角度和中心，保留对象和授权来源；服务器拒绝出界和现有质量规则不允许的遮挡。未部署。

# 2026-11-26 — Pitch Studio 2.0 对象等比缩放（开发分支）

- 图片和非背景形状可在画布内通过控制点、键盘及按钮等比缩放；校验边界、保留素材来源，尺寸同步到原生 PPTX。另增加会话中对已保存画布操作的按页撤销、重做，不回滚其他页。未部署。

# 2026-11-26 — Pitch Studio 2.0 画布文字与编辑撤销（开发分支）

- 新增画布内标题及可定位非数据正文编辑，移动和文字应用前可撤销、重做；保存同步正文、场景、来源与披露，已保存内容继续使用原生可编辑 PPTX。未部署。

# 2026-11-26 — Pitch Studio 2.0 画布对象定位（开发分支）

- 共用渲染协议的对象分层编辑支持拖动、方向键和显式应用；服务器验证坐标并保护原数据和来源，现有项目版本、历史和原生 PPTX 继续生效。不是完整自由编辑器，无数据库迁移，未部署。

# 2026-11-26 — Pitch Studio 2.0 工作台及页面工作区（开发分支）

- 新增任务导向工作台、近期项目列表和经确认的提案助手入口；桌面左侧页面导航与手机独立页面面板支持搜索、范围选择及既有保存操作。新增已授权项目链接与全屏多页演示。未修改生产数据、权限、模板目录或模型配置。见 [2.0 实施检查点](docs/pitch-studio/native-platform.md)。

# 2026-11-26 — 外部 AI 维护审计归因与操作语义

- 识别受保护维护入口的 ChatGPT 等三个明确工具标识，按核对过的历史批次和范围补充身份分类；保留原始证据、未知身份告警、角色权限和逐事件记录。登记楼宇字段补齐及图片迁移动作，列表显示业务语义，详见[审计身份契约](docs/audit-identity.md)。生产迁移须另行执行并回读核验。

# 2026-11-26 — AI 多轮筛选与文件范围一致性

- 修复连续上下界筛选互相覆盖、移除一端误删全部条件，以及续问导出丢失筛选和排序；保留完整获权快照及来源，Excel/CSV导出全部匹配行。表格与模型分页改用已有精确十进制比较，与正式导出边界一致。复现、验证入口、未验证范围及下一轮方向见[研发检查点](docs/intelligence/evolution/STATE.md)；无生产数据、权限、预算或迁移变更，提交与发布另行说明。
- 续接修复图表、SVG/PNG、楼宇卡片/地图与模型分页忽略已归档视图的问题；同轮应用的视图随只读工作集传递，空筛选不回退成完整地图范围。分布、交叉矩阵和趋势等依赖原统计结构的图表暂拒绝套用行视图，避免混用原统计与筛选结果。
- 处理工程回归暴露的紧凑菜单误关闭：嵌套滚动补偿改变偏移但未移动按钮时保持菜单，重新定位时同步滚动判断的位置基准，实际移动按钮时仍关闭；补入组件和真实浏览器回归，保留菜单几何、点击及生命周期断言。紧凑模式中隐藏的历史/研究侧栏立即退出布局，避免视口事件提前结束工作区动画后，侧栏延迟移除造成滚动回弹和菜单误关；内容或滚动区域尺寸更新时重定位菜单，布局稳定后的真实滚动仍关闭菜单。

# 2026-11-26 — Pitch Studio 本人长期权限与外部能力启用

- 按后续明确授权，将本人原作用域 grant 改为长期有效并开放外部 AI／对客导出；启用有预算的 DeepSeek 配置，保留素材版本、发布及披露边界。18 项生产允许／拒绝检查通过；修复首次 AI 执行的 token 预留配置，实际供应商响应及对客文件下载仍受浏览器验证阻断，详见[生产记录](docs/pitch-studio/production-rollout.md)。

# 2026-11-26 — Pitch Studio 生产数据库与内部启用

- 按明确上线授权应用七份生产迁移，核对私有存储、RLS、实际账号作用域及允许／拒绝权限路径；记录 API 生成的迁移版本映射、应用重建步骤和停用方式。初次仅开放本人内部检索及生成，对客与外部 AI 保持关闭，未填充虚构正式资产。详见 [生产记录](docs/pitch-studio/production-rollout.md)。

# 2026-11-26 — Pitch Studio 六阶段与 main 集成

- 汇集阶段 01—06 并保留 main AI 管理中心；模型运行时兼容动态配置与素材绑定授权，Pitch 响应全局停用且保持独立预算，部署硬上限共同生效。合并审计／焦点回归登记，新增真实 PG17 与运行时兼容回归；迁移与资料权限仍需独立启用，不由代码合并执行。

# 2026-11-26 — Pitch Studio AI 智能化与持续学习（独立 PR，未部署）

- 2026-11-26：Pitch Studio 阶段 06：新增默认关闭的独立资料处理授权、共用 AI 运行时的持久任务与预算账本、证据理解及文字修订、确定性推荐与自然语言模板配置、提纲确认、主动候选共享及现有 AI 管理入口联动；详见 [实现与限制](docs/pitch-studio/ai-intelligence.md)。未经生产迁移、外传授权或真实付费模型验证。

# 2026-11-26 — Pitch Studio 完整工作台（独立 PR，未部署）


- 将正式素材、业务模板、实际场景预览与导出组织成工作台；支持项目上下文、页面组合、复制排序、多选、私人图文编辑、主题切换及手机分步操作。
- 新增服务端自动保存、版本冲突保护、历史恢复、软删除与私人偏好；后台生成有真实执行器、租约、取消与重试，成功才替换旧页面。
- 选页与全套文件经真实私有存储导出；冻结页面版本并保留历史文件的原素材授权快照，素材、业务或媒体撤权后拒绝访问。
- 工程验证、PG17、真实 Auth／HTTP、焦点与编辑回归及 PPTX 文件检查见 [工作台说明](docs/pitch-studio/workspace.md)。依赖阶段 04 提交；未合并 main、未执行生产数据库迁移。

# 2026-11-26 — Pitch Studio 企业资产与业务模板（独立 PR，未部署）

- 新增版本化公司、团队、匿名案例、研究和自定义业务档案及 15 个可维护业务配置；正式资产、多人／案例组合与可信数据通过同一场景引擎生成原生可编辑 PPTX。
- 接入正式季度及独立成交查询权限，固定参数、来源、口径和数据快照；刷新另存、精确恢复、对比与旧文件撤权拒绝，匿名信息不进入场景和嵌入数据。
- 增加本地 PG17、真实 Auth／Storage／HTTP、业务输入／焦点测试和两主题文件复现。9 项动态能力可用，面积区间分布、地图及 Stacking Plan 明确未开放；数据模板仅内部导出。具体边界见 [业务模板目录与扩展说明](docs/pitch-studio/business-templates.md)。未合并 main、未执行生产迁移。

# 2026-11-26 — Pitch Studio 企业素材库（独立 PR，未部署）

- 新增受控批量分块上传、不可变原件与版本、真实有界解析任务、页面结构／媒体提取、规则候选草稿、人工编辑与批量确认、权限内关键词检索，以及两主题标准化再生成可编辑 PPTX 的闭环。
- 覆盖 PPTX／PDF／DOCX／XLSX／安全图片与文本；备注正文、隐藏对象、宏及外链均不执行或默认发布。原件、页码、历史日期、公式缓存及部分解析状态保持追溯；撤权重新拒绝读取及导出。
- 增加隔离合成素材、解析安全／PostgreSQL／真实 HTTP 回归和工程文档，具体执行机制、扫描 OCR 未配置、结构缩略图与离线续处理边界见 [素材库说明](docs/pitch-studio/material-library.md)。未写生产数据库、未合并 main。

# 2026-11-26 — Pitch Studio 渲染引擎（独立 PR，未部署）

- 基于阶段 01 注册表和权限建设 12 类独立布局、统一字体度量与质量检查、两套可替换临时主题，以及共用 SlideScene 的实际预览／缩略图。
- 新增原生可编辑文字、表格、五类统计图表、流程与地图示意对象，支持单多页 PPTX、单页 PNG／SVG、可见数据 Excel；私有后台任务记录进度、超时与重试，撤权重新拒绝下载。
- 提供独立中英 fixtures、离线生成命令和原生 OOXML／PostgreSQL／真实 Auth-Storage HTTP 回归，见[渲染引擎说明](docs/pitch-studio/render-engine.md)。保留研究报告与历史 v1 输出契约；未合并 main、未运行生产迁移。

# 2026-11-26 — Pitch Studio 基础架构（独立 PR，未部署）

- 新增独立 Pitch 领域、17 张受 RLS 保护的关系表、私有对象存储与原子审计 RPC；检索、内部生成、对客导出和外部 AI 权限分开，试点默认关闭，不授予生产账号权限。
- 新增版本化内容／场景／主题协议、配置模板注册、临时主题、私人项目、来源快照、主题另存升级，以及合成测试素材到可编辑单页 PPTX、归档下载和项目重开的实际闭环；复用现有认证、品牌资源及研究 PPTX 底层引擎，既有方案／研究模型兼容。
- 新增真实 PostgreSQL 17、实际 Auth／PostgREST／Storage／生产构建 HTTP 和 PPTX 回归，并接入 Verify；架构、阶段接入及存储失败边界见 [公共契约](docs/pitch-studio/architecture.md)。本地最终验证结果随 PR 记录；本改动不包含合并或生产迁移／开放试点。
# 2026-11-26 — AI 管理中心与统一模型控制面

- 在管理员后台增加九标签 AI 管理工作区，接入实际模型选择、版本化配置、跨实例预算、轻量运营元数据、任务诊断、持续告警、独立资格与有界合成测试；修复 DeepSeek 忽略所选 Model ID，并复用 #308 的最小共享菜单滚动补偿修复。迁移、模型费用与发布边界见[验收记录](docs/intelligence/ai-control-center-progress.md)。

# 2026-11-25 — AI 执行效率与正式结果恢复

- 明确查询及 Excel/CSV/图表绕过不必要的模型循环，修复全部获权被收窄为跟踪楼宇；统一语义提取与 Agent 模型预算、精简上下文，并在模型失败或中断后保留受控正式结果。行为回归、离线输入对照与交付状态见[专项记录](docs/intelligence/ai6-efficient-runtime.md)。

# 2026-11-25 — 控件、图标与工作区微交互统一

- 公共按钮加入稳定加载、禁用保护和触控尺寸，统一高频图标、Tooltip、选择器浮层与焦点反馈；AI 保留发送／停止节点，地图去除跳动和强制回流，后台、方案、到期线索与 Stacking Plan 复用语义样式。技能版本、业务覆盖及本轮验证见[任务记录](docs/verification/ui-craft-motion-overhaul.md)。

# 2026-11-24 — 开放 PR 整合

- 整合41个开放 PR，保留已发布的后续修复并解决历史冲突；补齐原子成交转交、草稿／离开保护、AI 菜单和资料自动展示。具体替代关系、原始提交与验证范围见[整合记录](docs/verification/open-pr-integration-20261124.md)。转交新增迁移已获授权应用，既有业务行未改写；代码合并及发布状态单独确认。

# 2026-11-24 — 多联系人拨号与真实成交阅读

- 保留联系方式原文，分别为可明确识别的号码生成拨号链接，避免把姓名、标点及多个号码一起传给拨号程序；明确分机随号码保留，脱敏/无法识别内容不生成链接。旧错误5项失败→17项组件/审计用例通过，四档真实成交与联系阅读检查见136项记录。

# 2026-11-24 — 真实项目资料阅读

- 项目参数标签与正文沿同一阅读轴排列，改善长原文在窄屏被标签列挤压的问题；相同历史提醒集中一次，仍保留各份资料日期、原文和来源，混合当前/历史资料逐份区分。真实内容四档与既有PDF/下载/撤权回归通过，见136项记录。

# 2026-11-24 — 浏览器放大与低高度阅读

- 短窗口保留实时指标直接可见，通过可滚动顶部工具、紧凑模式选择与工具间距保留地图/阅读高度；极短面板页签随内容滚动，避免遮挡资料操作。stage<320时项目/区域摘要固定为身份操作栏，主动展开读取完整指标与样本；修复长名称展开裁切及摘要显隐测量反馈。原生Chrome200%发现缺陷，旧构建626×328仅剩36px；四档工具滚动、区域相机、实际资料点击及恢复窗口回归接入工作区CI；极短摘要保留身份操作栏，真实SDK六个区域终态保留24px以上边缘，见136项记录。

# 2026-11-24 — 未来供应读取状态

- 未完成读取时明确显示加载，避免提前显示零项目/空日历；局部更新保留已读项目，沿用原失败提示。旧失败、五档状态和完整工作区回归见136项记录。

# 2026-11-24 — 地图路由返回阅读焦点

- AI、Stacking Plan及浏览器历史恢复项目详情后，一次性聚焦可见项目标题并保留原阅读滚动；已有输入焦点和新的用户操作优先。旧失败与五档/三条件实际往返见136项记录。

# 2026-11-24 — 地图控件名称与按钮状态

- 地图手机图例保留可访问名称，修复业务按钮按下反馈被悬停覆盖；扩展地图代表面板、图片/资料及双角色的浏览器名称与状态回归。

# 2026-11-24 — 项目侧栏按阅读内容收高

- 桌面少内容项目详情背景按内容结束，保留原定位列，下方地图仍可交互；长图片/趋势仍在工作区内滚动并保留标题，手机及全屏沿用原高度策略。补当前工作区类型样式钩子，避免影响列表和搜索。旧失败及六档实际效果见[136项记录](docs/verification/map-experience-136.md)。

# 2026-11-24 — 项目趋势空态与读取恢复

- 无历史记录和读取失败按内容收紧；失败支持键盘直接重试并恢复指标焦点。请求按次隔离，关闭、重开或销毁后拒绝旧回调。旧失败与四档实际恢复见[136项记录](docs/verification/map-experience-136.md)。

# 2026-11-24 — 项目趋势慢响应布局

- 项目趋势提前预留期间数据入口高度，修复首次读取后来源说明与滚动范围增加44px；保留季度、图表和展开内容。旧失败、四档高度对比与最终两档48条工作区回归见[136项记录](docs/verification/map-experience-136.md)。

# 2026-11-24 — 拖宽与长标题实际阅读回归

- 为长业主物业、项目趋势、研究简介/趋势和展开长名称接入实际拖宽回归，验证尺寸处理后无溢出、松手后无补跳，覆盖减少动态效果和原生键盘读到标题末尾；本批未新增拖宽产品修复，见[136项记录](docs/verification/map-experience-136.md)。

# 2026-11-24 — 指标表单控件名称

- 指标编辑七个控件关联文字标签，关闭图标补名称，只读计算文字使用普通文本；保留原计算、单位与保存。旧语义失败、4项及四档原生标签聚焦/关闭/草稿回归见[136项记录](docs/verification/map-experience-136.md)。

# 2026-11-24 — 地图编辑草稿与离开确认

- 子市场资料及指标编辑复用共享草稿守卫，取消刷新或导航保留修改，撤销或退出后清理；指标确认框使用已有地图层级，恢复“继续编辑/放弃”实际点击。不改变保存与授权，旧失败、相关32项及四档浏览器执行见[136项记录](docs/verification/map-experience-136.md)。

# 2026-11-24 — 地图全屏阅读位置保持

- 修复资料全屏容纳内容后，返回分屏丢失滚动位置；保留真正的新用户滚动，覆盖同帧异步内容到达。补研究/项目/全屏反向与手机范围变化实际执行回归，结果和边界见[136项记录](docs/verification/map-experience-136.md)。

# 2026-11-24 — 地图独立入口清理与身份回归

- 比较入口离开地图时清理防重复导航计时器；补方案实际详情/草稿的当前项目、身份、会话和卸载执行核查，保留既有资格与授权。旧失败与相关50项结果见[136项记录](docs/verification/map-experience-136.md)。

# 2026-11-24 — 地图组合筛选与比较组返回

- 修复全不选分类仍显示项目，以及Stacking返回丢失比较组；保留未完成组和现有业务公式。长地铁站、区域/等级/关键词组合、三类空选择及历史返回回归接入CI，实际执行范围见[136项记录](docs/verification/map-experience-136.md)。

# 2026-11-24 — 地图画布与可见区相机连续性

- 面板开合保留稳定地图画布，摘要和筛选测量完成后仅发一个区域目标，项目按未遮挡区域定位；保留用户接管、返回视野与地图署名。四档完整74记录、真实高德三档、减少动态效果/人工慢帧及12轮资源复核通过，失败候选、实际帧和诊断边界见[136项记录](docs/verification/map-experience-136.md)。

# 2026-11-24 — 连续阅读性能监听清理

- 修复旧Web Vitals在反复输入后累积document监听，改用公开维护版本并按文档只订阅一次，保留原性能事件与旧FID兼容。旧10→30失败、修后3→3通过，36轮串行诊断监听稳定且Blob全部释放；功能回归进入CI，诊断范围见[136项记录](docs/verification/map-experience-136.md)。

# 2026-11-24 — 当前地图标记重新定位

- 修复拖开地图后再次点击当前标记无响应，鼠标/键盘通过既有相机拥有者定位，保留项目与页签并解除过期动作。旧失败、相关30项、四档工作区及真实高德三档通过，见[136项记录](docs/verification/map-experience-136.md)。

# 2026-11-24 — 地图底图地点标注与区域阅读

- 默认保留道路和建筑，图例可恢复底图地点标注，开关随地图阅读快照跨Stacking返回；项目图层、筛选和相机保留。补64区域项目的滚动、详情和研究往返核查，四档完整71记录及真实高德三档通过，详见[136项记录](docs/verification/map-experience-136.md)。

# 2026-11-24 — 地图顶部与工具分组

- 手机指标两行按内容成组，增加约32–34px地图高度；模式与图例同组，供应/列表有文字，保留44px触控与完整搜索/操作。相关30项、五档71记录和最终布局/真实SDK验证范围见[136项记录](docs/verification/map-experience-136.md)。
# 2026-11-24 — Colliers AI 菜单与交互可靠性

- 修复回答菜单双向定位导致的10px白条；回答、图表、表格及历史菜单统一真实边界测量与原生顶层浮层，保留活动工作区焦点与裁剪规则，删除冲突样式和重复监听。
- 统一菜单关闭、连续筛选和焦点返回，修复详情面板中文输入法Escape误关闭；六档实际浏览器几何、命中、真实文件下载和125%／200%原生缩放回归接入CI。未改变权限、数据及导出协议；[复现与验证](docs/verification/colliers-ai-interaction-reliability.md)。

# 2026-11-24 — 地图整合回归护栏

- 补齐资料列表用例的登录状态，移除关联成交对旧小字号的要求；Stacking模型明细护栏改用严格结构，避免随机ID误报并拒绝不同单元的预览泄漏。旧护栏3失败、修后相关38项通过；原CI的通用503未确认唯一根因，新精确head真实Auth及必要CI已通过并随PR282合入main，见[136项记录](docs/verification/map-experience-136.md)。

# 2026-11-24 — 子市场相机重复目标

- 同一有效坐标集合刷新不重复启动区域相机；保留迟到新坐标、resize、明确重选与用户接管。旧执行及真实高德重复目标失败，修后68项、真实SDK三档与四档完整68记录通过，见[136项记录](docs/verification/map-experience-136.md)。画布全程连续性仍待进一步收敛。

# 2026-11-24 — 地图退出层定位

- 修复关闭时退出层继承已收缩网格列而跳出视口，恢复原位淡出及快速反向续接。旧实际页面失败、21项和四档逐帧回归通过；地图尺寸与相机联合连续性仍单独待验，见[136项记录](docs/verification/map-experience-136.md)。

# 2026-11-24 — 资料阅读身份清理

- 资料上下文绑定账号、角色、会话和代看范围，变化立即卸载并清理，原范围恢复不自动重开；未登录委托入口不挂载阅读器。旧6失败、17项回归与四档PDF阅读通过，真实资料组件覆盖卸载及目录中止，见[136项记录](docs/verification/map-experience-136.md)。
# 2026-11-24 — AI 结果与地图阅读精修

- 核心指标就近展示范围与期间，单楼宇补齐未知、历史与未核验限制；直方图支持键盘区间读数与原始依据。
- 完整楼宇列表按身份与三项指标成组，去除逐字段小卡片并恢复楼名层级；地图顶部指标去冗余边界，保留短屏空间。
- 长研究回答的目录跳转只滚动阅读区，避免带动固定输入框与背景页面；旧实现失败回归及六档行为保护随改动接入 CI。
- AI 历史、研究、来源和导出复用正文／标题两档，修正紧凑标题优先级与通用按钮字重漂移；补充多区域、散点、长 Markdown、实际 PDF 下载及 602 项目夹具。
- 合并 AI 重复样式，新增旧失败行为回归并接入既有六档浏览器入口；无新依赖、数据口径或生产写入，详见[设计与验证记录](docs/intelligence/design-excellence-2026.md)。

# 2026-11-24 — 首页键盘阅读后续布局

- 处理地图批次CI中再次出现的离屏焦点，补充较早回答延迟排版的旧失败回归；Tab控件随内容/尺寸变化保持可见，滚轮、指针及其他按键接管后释放，卸载清理观察器。67项与五档113条浏览器记录通过，未放宽原焦点断言，精确CI当次触发仍未确认，详见[证据](docs/verification/map-experience-136/home-focus-layout.md)。

# 2026-11-24 — 关联成交阅读与身份连续性

- 关联成交只关闭当前层并恢复入口与原全屏状态，身份变化清理旧内容，中止过期请求并按身份/项目/页码显示资源；长名称、条件与历史来源沿用两档字号组织，保留零值、关联范围、授权及分页计数。旧6失败、修后29项与四档页面通过，详见[136项记录](docs/verification/map-experience-136.md)。

# 2026-11-24 — 联系方式与资料阅读

- 联系方式改用共享Dialog，修复窄屏长标题遮挡关闭、电话碎行及Escape无法关闭；保留原信息、Demo脱敏与审计，显示前同步移入焦点以支持立即Escape，支持当前层键盘/焦点返回，替换和销毁释放根及滚动锁。
- 资料标题统一现有字号，补入房源/佣金/来源及实际PDF字节、失败重试、下载和刷新撤权浏览器回归；既有正常路径按核查记录，详见[136项记录](docs/verification/map-experience-136.md)。

# 2026-11-24 — 趋势阅读返回

- 保存项目趋势当前指标与期间表展开状态，跨Stacking返回恢复；页签保持可达，异步图表预留阅读高度并在新布局提交后恢复位置，消除已复现的先到顶部再跳回。45项与四档逐帧回归通过，保留身份、动态加载和审计，详见[136项记录](docs/verification/map-experience-136.md)。

# 2026-11-24 — 列表租金显示精度

- 紧凑、卡片和完整列表统一一位小数，整数100显示100.0，真实0保留0.0；缺失仍为—、面积仍为整数。旧3条渲染失败，修后55项与四档实际列表链通过，详见[136项记录](docs/verification/map-experience-136.md)。

# 2026-11-24 — 区域气泡筛选范围

- 区域气泡默认按当前传入结果汇总，避免筛后顶部/列表2而气泡仍6；保留显式概览范围、原等级和季度公式。旧3条失败，修后46项、四档实际页面和真实高德检查通过，关键词空结果/清除及LEED偏好路径纳入持续回归，详见[136项记录](docs/verification/map-experience-136.md)。

# 2026-11-24 — 首页长结果键盘阅读

- 焦点交接仅揭示工作区内的滚动容器；用户进入旧内容即解除结果尾部跟随，避免延后布局更新抢回阅读。旧实现3条失败回归，修后62项及原CI浏览器五档113记录通过；详见[执行记录](docs/verification/map-experience-136/home-focus-ci.md)。

# 2026-11-23 — LEED筛选与区域认证率

- 默认筛选加入明确未认证N，N与未提供分别筛选；主索引和旧筛选路径统一清洗，三个地图渲染版本及基础聚合不再将明确否定或缺失哨兵计为已认证。
- 旧版全选四项目录的偏好和返回快照恢复时补N，新版主动排除及旧版部分选择保留。旧失败回归、68项测试、实际页面及真实高德四档1/6=17%认证率证据见[136项记录](docs/verification/map-experience-136.md)。无生产业务写入。

# 2026-11-23 — 列表身份、规划数据与比较阅读

- 列表卡片按身份、经营/规划指标、属性、业主物业及费用分组；紧凑与完整列表统一未来规划面积和预计时间，不借存量行情。
- 修复同ID存量/供应当前状态与地图悬停混用，列表隐藏释放悬停。比较数量、范围和结果外移除成组，保留导出权限和审计。
- 失败回归、相关132项及后续受影响测试、四档最终页面和三档真实高德验证见[136项记录](docs/verification/map-experience-136.md)。无生产业务写入。

# 2026-11-23 — 项目趋势阅读

- 项目历史趋势改用直线、可见单位纵轴与全部有效数据点，保留最新季度及此前五年年末口径；期间表支持键盘、真实0与缺失，全缺失指标明确反馈。指标选中、减少动态效果与资源清理同步，动态加载及审计保留。4文件28项、类型、Lint（0错误）及构建通过，四档实际图形/期间表与画布像素已检查，详见地图136项记录。

# 2026-11-23 — 子市场摘要与趋势阅读

- 将全部项目操作并入标题行，核心指标前移；窄栏按长租金单位组织，短屏摘要保留三项数值，展开后显示样本与研究页签。仅有简介时回退到楼宇构成，空趋势按内容收紧。
- 趋势图统一文字、保留缺失断线和孤立有效点，增加可用键盘展开的季度数值与样本表；响应减少动态效果并清理监听。无数据等级切回概览时恢复全等级趋势，加载阶段预留最终图表空间。
- 修复可见地图不足100px高时被误报初始化失败；仍拒绝零尺寸和缺少渲染层。全屏主动隐藏时等待显示再诊断，卸载可取消；已有角色的初始化与撤权独立于SDK就绪。旧失败、55项相关回归和实际页面证据见[136项记录](docs/verification/map-experience-136.md)。

# 2026-11-23 — 未来供应统一多重筛选

- 按用户确认，业主、物业与数值条件同步筛选存量、未来及待核实供应；地图、列表、计数与供应日历同步更新。
- 缺失字段不按0匹配，真实0保留；未来面积按本记录规划总体量匹配，不借存量季度指标。财务聚合公式保留。
- 旧失败回归、50项相关测试及实际构建页面结果见[136项记录](docs/verification/map-experience-136.md)。无生产业务写入。

# 2026-11-23 — 存量、未来与待核实地图标记

- 存量圆形、未来六边形、待核实菱形在四模式、选中和图例一致，不仅靠颜色区分；未知财务值保留。
- 修复同ID未来记录状态变化后旧标记残留，待核实悬停不再显示确定预计日期。
- 旧失败回归、69项相关测试、三档实际页面及真实高德中心/入屏验证见[136项记录](docs/verification/map-experience-136.md)。无生产业务写入或权限变更。

# 2026-11-23 — 地图筛选阅读与键盘焦点

- 筛选分组改为可键盘操作的原生按钮，输入与删除具备名称；多重条件按两行组织，长选项允许换行。
- 包含匹配摘要使用“含”，完整条件有独立关闭；单项移除、清空与条件入口消失后恢复合理焦点。空结果列表可直接调整地图筛选。
- 旧失败回归、29项相关测试、三档实际构建页面与截图见[136项记录](docs/verification/map-experience-136.md)。未改变筛选算法；未来供应多重条件作用范围已列待明确。

# 2026-11-23 — 地图有效项目计数与入市口径

- 按用户确认，项目数使用当前显示的有效坐标集合，含可见供应或周边对比；缺失、越界与零原点不计入，合法远点保留，记录仍可查资料。财务指标保留原存量季度公式。
- 存量年份按入市理解，完整列表与比较PNG同步文案，不改历史原值或计算楼龄。口径在04维护，决定见N37。
- 旧失败回归、74项相关测试、三档供应显隐页面、真实高德同坐标楼座选择与实际PNG见[136项记录](docs/verification/map-experience-136.md)。

# 2026-11-23 — 地图资料任务与未来供应身份

- 修复管理员未来供应错误开放存量季度指标编辑；详情与动作入口同时校验类型，存量编辑保留。
- 未来详情按规划面积、预计/待核实、关联主楼资料组织，旧无效页签降级；资料入口分为成交联系、项目资料与楼层租赁。
- 旧失败回归、39项相关测试、三档实际页面及纯键盘完整链见[136项记录](docs/verification/map-experience-136.md)。无服务端权限、生产数据或迁移变更。

# 2026-11-23 — 手机标题、加载反馈与完整任务链

- 手机阅读/全屏/定位合并为有文字选项的操作菜单，保留项目名称宽度、返回和关闭；短屏仍完整显示核心指标。加载文字归入指标卡，避免覆盖搜索。
- 实查长中英文名称、长业主/物业、128项目/十亿面积/零值/缺失/加载场景；新增三档纯键盘完整链、真实高德照片/资料/Stacking往返和身份/图库资源销毁核查，详见[136项记录](docs/verification/map-experience-136.md)。业务/身份/图片为隔离夹具，生产PICC与原生设备仍保留限制。

# 2026-11-23 — 地图缺失值、LEED与字段名称

- 两条地图转换路径保留缺失财务值与真实零值的区别，详情与导出不再把未知租金/面积显示为0；原统计公式和汇总结果保持一致。
- LEED缺失与明确未认证分别展示，统一三个渲染版本、选中、图例及筛选摘要；季度面积按已有字段审计称统计面积，历史年份混义保留待确认。
- 原失败执行回归、50文件322项相关测试、四档页面及实际三项目PNG见[136项记录](docs/verification/map-experience-136.md)。无生产数据、权限或迁移变更。

# 2026-11-23 — 地图坐标有效性统一

- 范围适配、三个渲染版本、选中、未来供应、周边及列表共享坐标规则；越界、零原点不渲染错误标记，资料仍可读且说明原因。保留合法远点和原始生产记录，未改变统计计算。
- 旧7例失败的行为回归、修后测试、三档浏览器与真实高德终态复核见[136项记录](docs/verification/map-experience-136.md)。

# 2026-11-23 — 地图区域定位、图片故障与详情首批收敛

- 子市场关闭默认保留当前区域；定位使用当前显示的存量与可见未来供应，按真实画布计算包络，统一相机接管并阻止迟到数据拉回。
- 修复详情重渲染后的看图失效与桌面单击大图缺口；补充错误/超时重试、图片返回前会话与代看身份复核。
- 看板数字单位成组，详情按指标、项目属性、业主物业与操作分组；AI使用正式按钮并保存返回上下文，改善低高度横屏与短屏摘要。
- 136项持续任务首批交付、实际回归与尚未验证的生产/原生手机条件见[逐项记录](docs/verification/map-experience-136.md)。无迁移、生产业务写入或服务端授权变更。

# 2026-11-23 — 地图阅读连续性与100项细节打磨

- 修复重复项目定位、旧项目URL导致的恢复丢失、地铁站条件及各类阅读状态缺失；面板历史有界，保留原项目、页签、滚动、图片、趋势及阅读高度。
- 内容驱动初始侧栏宽度、窄面板内边距和横屏紧凑布局，统一空间动画节奏与用户手势接管，精简数值反馈、筛选摘要和来源占位。
- 补齐底图失败仍可查资料、合法空存量及保存成功而回读失败的重试；统一列表/详情/导出字段，保留权限、计算与原件入口。
- [100项逐项对照、执行回归与未验证条件](docs/verification/map-detail-100.md)。无数据库迁移或生产业务写入。

# 2026-11-23 — AI 合并审查补齐当前图表优先级

- 本轮重新查数建图后，未指定结果ID的改图／导出优先使用本轮图表，再回退获权历史，避免误用旧图。
- 原head两个执行失败回归及修后4套81项相邻回归见[评测报告](docs/intelligence/evaluation/report.md#合并前复查2026-11-23)；权限、容量与模型预算不变。

# 2026-11-22 — Colliers AI 可靠性与离线评测

- 对齐能力工具协议，修复单季度报告、多成果归档、分析导出及流中断恢复，保留现有权限、容量与趋势口径。
- 增加有界查数义务与明确期间纠正回归；一般讨论继续自然回应，文件与历史逐份重新鉴权。
- 新增默认离线的轻量评测、严格轨迹回放、原子持久预算台账及独立验收；首批失败不覆盖，真实模型预算为零。详见[报告](docs/intelligence/evaluation/report.md)。

# 2026-11-22 — Colliers AI 回答决策与阅读体验

- 主结果与少量比较／辅助结果显式绑定，归档完整原快照并逐份重新鉴权；后续期间检查不再覆盖答案，单笔成交与替代汇总分开表达。
- 按任务选择事实、实体、排名／趋势、正式清单、轻量状态或真实附件；统一图表／地图资格和领域来源，数据明细、方法及完整工具按需展开。
- 对齐回答与输入阅读轴，收拢操作尾部并保留手机、输入法、历史和成果面板状态；缺陷执行回归及五档宽度浏览器检查见[实现与验证](docs/intelligence/ai-answer-experience.md)。无数据库迁移、模型更换或预算放宽。

# 2026-11-22 — Colliers AI 6.1 对话与研究成果体验

- 以可信任务和成果描述统一回答块排序，合并数据依据入口及分层证据面板，保留重要限制、旧历史和结果身份。
- 表格增加组合筛选、筛选内外选择提示、原序恢复及范围／格式导出；表格、图表和研究工作集共用保持状态的成果工作区。
- 统一图表框架、菜单、正文与紧凑附件，补充键盘点位、坐标边界和手机新对话；无模型、权限、数据库或依赖变更，见[实施与验证](docs/intelligence/ai6-premium-workspace.md)。

# 2026-11-22 — Colliers AI 6.0 结构化研究工作空间

- 分离自然语言、正式结果与文件状态，统一当前／历史回答适配及可复用渲染器；保留紧凑首页、专注和全屏的单实例与草稿。
- 多楼宇改用搜索、排序、筛选、列控制、多选及分页表格；新增经原快照和实时权限核对的筛选／选中导出、完整 TSV 复制、Excel 冻结首行及统一表头。
- 文件交付复用真实成果附件，来源细节默认折叠且重要限制可见；统一少量字号与成组排版，隔离逐键草稿更新、有界复用文件字节。无依赖或数据库变更，详见[实施与验证](docs/intelligence/ai6-workspace.md)。

# 2026-11-22 — AI 5.0 受控生产启用与预算修复

- 按用户授权安装已合并的成交／业务／知识 RPC，仅为原有 AI 管理员配置原范围、原到期的独立资格；成交聚合与两份明确在线原件，不改业务记录、不扩大默认权限。
- 新增只输出待审阅 SQL 的单账号启用工具及 PostgreSQL 17 原子性／权限回归，纳入必需 CI；隔离 Auth 就绪探测只处理签发时钟瞬时偏差，其他鉴权错误仍立即失败。
- 真实 DeepSeek 验收发现无关工具规格耗尽预算；按任务选择目录、导出复用图表规格，保留预算与授权。失败审计补工具轨迹，界面保留受控预算原因；[生产记录](docs/intelligence/ai5-production-enablement.md) 区分安装、真实失败、待部署与待验收。

# 2026-11-22 — 地图剩余长任务完整复查与采样清理

## 2026-11-26 — 地图 Phase 01 数据基础统一（PR，未发布）

- 修复 CBD 默认 LEED 别名遗漏导致的 69／74 项目差异；气泡、详情、KPI 和列表共用当前筛选范围，无坐标库存保留。
- 共用正式事实选择和统计引擎，限定已锁定非草稿观测，稳定选择同季度版本；当前最新状态与同季度研究趋势明确区分，输出覆盖率、观测季度及同样本变化。
- 精确等级／区域归一；撤下来源日期不明的两项参考租金；补齐指标写入后的缓存清理及契约版本。保留季度填报、权限和审计，没有生产写入。
- 真实 CBD 对照、Q3 未发布原因、统计契约及生产限制见 [Phase 01 契约](docs/map-market/phase-01-contract.md)。新增回归接入现有 Vitest／Verify；最终工程结果随 PR 报告。


- 真实高德同流程捕获 57ms 返回长任务，完整 CPU 栈指向 SDK 样式解析与内部 GC，未出现应用函数帧；保留逐次归因边界、完整文件校验及 SDK 所缺公开接口。
- 新增可选整段原生时间线 CPU 采样，覆盖动作间隙并在失败时保留完整脱敏证据；有界重复、CPU chunks／时钟完整性与错误帧脱敏检查进入持续验证。
- 修复测量 RAF 回调跨样本继续运行的问题；复现回归及真实 Chrome 的动作内外 CPU 栈／帧循环清理校准接入既有 CI。未变更地图运行、业务、身份与权限；详见[复查记录](docs/verification/workspace-continuity-motion.md#5198ms-剩余事件复查与连续采样2026-11-22)。

# 2026-11-22 — Colliers AI 5.0 最终工程收口

- 修复“生成 PNG”仅完成网页图表却标为完成，以及模型口头声明文件成功的漏检；按最终归档逐格式确认成果，缺项明确部分完成，回答与审计一致。
- 工作集分页按 UTF-8 字节控制，二分缩页且连续游标；普通翻页避免整表投影，保留完整数据、来源及授权。
- 修复已有图表的多轮对话转 PDF 时无关改图规格耗尽预算；文件打包复用原图表，不提高 token／费用上限。
- 增加真实 Auth／HTTP 多轮查询、文件回读、历史恢复、重复提交与撤权回归，记录 25 项业务和七种文件的实现／测试／合并／部署／生产边界。见[最终能力矩阵](docs/intelligence/ai5-final-hardening.md)。

# 2026-11-22 — Colliers AI 5.0 多模型与 Agent 运营治理

- 新增供应商无关消息／工具协议与官方 OpenAI Responses SDK 适配，保留 DeepSeek；按账号显式启用、多模式路由、单次安全回退和逐调用重新鉴权。
- 加入有界 token／估算费用预留、未知用量记账、结构化意图摘要与合法研究检查点；沿用幂等、撤权、同源结果和文件交付。
- 管理台复用独立审计资格读取模型成本／故障样本，估算与未核对实际账单分开；模拟供应商矩阵、真实 Auth／HTTP 及原文件回归接入必需 CI。人工审查按本轮豁免，未修改生产密钥、数据或资格。见[运行配置与边界](docs/intelligence/ai5-model-operations.md)。

# 2026-11-22 — 地图工作区细节与动画衔接

- 面板拖拽直接跟手，连续变宽／开合从实际可见位置、透明度及裁切继续；紧凑高度变化进入同一动画协调，懒加载列表保留原有高度，全屏退出保留真实几何并隐藏无效拖拽条。
- 收拢手机阅读控制，将简短项目身份合并对齐；长名称默认紧凑展示并可展开，短屏优先保证指标值可见，列表长名称不再撑高整行。关闭面板恢复键盘触发点，筛选退场保留内容，浮层快速反向切换不重置透明度。
- 提高标记数值与气泡文字的可读性，统一常规字重；图例随项目／子市场层级切换，修正 LEED 认证率含义、指标区间边界和缺失值说明，统一悬停／按下及减少动态效果状态。
- 增加可复现旧动画、焦点与图例错误的回归；现有六尺寸生产构建浏览器链路增加拖拽、长名称展开、短屏指标和键盘返回断言，保留 Stacking Plan 返回、阅读状态、前进／后退和快速切换回归。

# 2026-11-22 — Colliers AI 5.0 专题研究与综合成果

- 新增受控研究规划、分步执行、来源与披露审查、内部成果生成工具；复用季度、成交、业务、知识与图表引擎，多结果工作集保留完整正式快照及合法中断恢复。
- PDF、Excel、Word、PowerPoint 共用正式成果对象；新增真实可编辑 DOCX/PPTX、同源图像及惰性来源 manifest，沿用认证下载、撤权复核和审计，不声明本机保存。
- 计划／恢复、真实文件回读、数据与授权／HTTP 回归纳入必需 CI。人工审查按本轮豁免，未操作生产数据或用户权限。范围、预算及文档再导出限制见[专题研究契约](docs/intelligence/ai5-deep-research.md)。

# 2026-11-22 — 地图选中态与标记可读性

- 用不遮挡数据徽标的单层中性边框替代橙色内圈、黄色光晕和重复脉冲；选中项目独立保留当前模式徽标，避免图层关闭／碰撞时只剩空圈，切换模式原位更新。
- 标记与子市场气泡依据实际底色选择可读文字，保留指标／分类含义；未来供应 LEED 与存量项目使用相同配色。
- 限制地图项目名为紧凑单行，完整名称保留在详情／悬停记录，防止长名称自动折成竖排文字墙；对齐未来供应图例，避免详情与列表的租金单位从中间断行，补齐空字符串资料的缺失提示；增加实际渲染对比度与空资料回归。

# 2026-11-22 — 页面查看与下载审计口径统一

- 补齐 Stacking Plan 原件、项目资料与新旧照片下载；可靠凭据确认后交付，取消提前暴露下载签名链接，保留明确阶段与版本依据。
- 补齐缓存看图、成交查询／明细、研究版本／章节、楼宇对比、子市场及原件页／工作表；统一受控入口和关联编号，保留去重、批量队列、身份及性能边界。
- 统一后台动作／文件分类与关联检索，新 Stacking 导出进入统一审计，旧专表保留受控历史查询；执行回归、故障注入和性能证据见[实现说明](docs/audit-2/implementation.md#页面查看与下载口径补齐2026-11-22)。

# 2026-11-21 — Colliers AI 5.0 文档证据检索与公开研究

- 新增受控资料目录、内部文档片段检索与独立公开楼宇研究工具，复用私有资料和正式结果／审计／原件交付；中文PDF、Word、Excel、PowerPoint本地解析和位置引用。
- 文档授权默认关闭，来源版本更新／删除清除索引，续问／历史／下载复核当前会话、范围及版本；私有正文不送外部模型，公开搜索仅使用批准公开词和固定主题，未配置明确未联网。
- 隔离PG17、真实Auth／Storage／HTTP、文件回读及安全回归接入必需CI；本轮人工审查豁免，生产文件／授权未操作。见[知识检索契约](docs/intelligence/ai5-knowledge-retrieval.md)。

# 2026-11-21 — 页面业务审计补齐

- 统一地图标记、列表、搜索、返回和未来供应的楼宇查看记录；补齐联系人查看、租金／空置率趋势、详情分区、房源／佣金／项目资料及原件打开。
- 复用非阻塞批量队列与会话归属，按对象和状态去重，资料刷新不重复记为阅读；不保存电话号码、资料正文或签名链接，不增加同步审计网络往返。
- 增加旧实现失败／修复后通过的执行回归、生产构建浏览器闭环与共享入口性能测量；具体覆盖和证据边界见[页面阅读审计](docs/audit-2/implementation.md#页面业务阅读补齐2026-11-21)。

# 2026-11-21 — Colliers AI 5.0 楼宇与业务模块联动

- 新增独立受控的楼宇完整资料、已发布子市场简介、未来供应与管理员 Stacking Plan 读取工具，固定字段来源，保留面积／日期差异、缺失及候选冲突。
- 复用楼宇卡片、真实主键与现有地图，支持单栋定位和多栋筛选；不接收模型坐标或生产写入，不把 Stacking 敏感明细发送模型。
- 新资格默认关闭，与原 AI 权限交集；历史、混合任务、下载和源变更持续复核，PG17、真实 Auth／HTTP、地图及文件回读接入必需 CI。人工审查按本轮豁免，生产未操作。见[业务联动契约](docs/intelligence/ai5-business-integration.md)。

# 2026-11-21 — Colliers AI 5.0 租赁成交研究

- 新增独立成交研究工具及默认关闭的私有授权，受控读取当前／历史治理视图，支持期间、楼宇、行业、季度汇总、排名、脱敏明细与完整 Excel／CSV／图表交付。
- 两表仅按有依据且版本有效的身份关联去重，保留项目与期间不确定性，分开租金口径；模型不接收明细，客户／经纪人／提交人等字段不开放。
- 历史、源变更、跨用户和撤权复核接入原恢复／下载／审计；真实 PG17、Auth／HTTP、文件回读及原能力回归纳入必需 CI。生产记录与用户权限未更改。范围与限制见[成交研究契约](docs/intelligence/ai5-lease-research.md)。

# 2026-11-21 — Audit 2.0

- 审计分级、批量队列与真实身份归属；普通访问改为托管请求后投递，关键变更复用事务或持久化凭据。
- 增加明确关键字段差异、审计摘要游标检索、受控导出、关联时间线、存储与异常健康信息；保留独立 AI、季度和成交安全契约。
- 增加 PostgreSQL 17 原子性/权限与性能回归及实际 Next 生命周期验证。测量、覆盖和回滚边界见 [实施记录](docs/audit-2/implementation.md)；未执行生产迁移或部署。

- 发布验证修复：审计完成函数使用明确的操作者角色变量，避免 PostgreSQL CURRENT_ROLE 误判合法管理员；保留实时锁定、撤权拒绝、原子性和幂等。
- 补充真实 service_role 四种受控导出成功与撤权拒绝回归，兼容函数迁移保留首次失败验证的凭据与审计证据。

# 2026-11-21 — Colliers AI 5.0 PDF 研究报告

- 注册受控内部报告工具与服务器相对季度查询，复用正式获权结果、研究分析、图表和多计划恢复，生成含中文嵌入字体、KPI、图表、完整跨页表格、来源附件及页码的真实 PDF。
- 回答旁交付可信下载，生成与下载均复核独立导出资格、身份和来源；对客发布明确拒绝，不扩大权限，不将服务器生成描述为本机保存。
- PDF 文件回读、数据／分页／字体／恶意文本、跨用户／撤权／来源撤回及审计回归接入必需工程 CI；人工浏览器、截图及独立视觉审查按本轮要求豁免。方案、限制与证据边界见 [PDF 研究报告](docs/intelligence/ai5-pdf-reports.md)。

# 2026-11-22 — 高德长任务完整抓栈与时间归因修正

- 真实 SDK 返回场景捕获 54/50ms 样式解析长任务；新增完整脱敏 CPU profile/主线程耗时事件导出，移除调用链 40 层截断，修复乱序时间戳重复归因和 SDK complete 早于瓦片响应造成的断言竞态，失败保留脱敏网络计数。
- 深调用链和负时间差回归在旧工具失败、修复后通过，节点/采样保留及敏感参数剔除进入 CI。公开底图图层复用对照无收益，维持既有产品运行行为，边界见[定位记录](docs/verification/workspace-continuity-motion.md#55ms-同场景完整抓栈复查2026-11-22)。

# 2026-11-21 — 真实高德动画与性能补测

- 后续定位：返回地图直接采用通过身份／时效校验的原相机初始化，避免先渲染默认全市视图再切换；新增初始化视角单测与生产构建往返／历史断言。真实 SDK 采样可选保存脱敏 CPU 栈及主线程时间线，以区分业务、SDK 与 GC 长任务；定位结论和未确认边界见地图连续性记录。

- 增加真实 AMap SDK/瓦片的只读专项，覆盖 601 项目样本下的返回聚焦、阅读恢复、历史遍历、面板开合和快速反向；采集帧间隔、长任务、相机完成、resize/实例数及 CPU 重绘/布局。
- 共享隔离业务夹具，探针透明性回归进入 Vitest；保留脱敏样本与环境边界，不将手机视口称为真机，不将 CPU Paint 称为 GPU 耗时。配置与结果见[地图连续性记录](docs/verification/workspace-continuity-motion.md#真实高德专项2026-11-21-补测)。

# 2026-11-21 — 地图往返细节复查

- 修复恢复阅读后切换分区、修改列表条件或翻页时，迟到的尺寸观察把滚动拉回旧值；点击当前分区保留阅读位置。
- 切换到列表或无坐标项目时撤销旧定位，重开同一项目重新聚焦；面板中途反向开合从当前可见位置与透明度继续。
- 手机短屏的搜索、比较操作与项目行共同滚动，标题和返回保持固定，避免操作区挤没项目行；补充原错误执行回归及短屏往返、实际滚动和再次聚焦检查。

# 2026-11-21 — Colliers AI 5.0 专业图表工作区

- 独立注册建图、改图、PNG／SVG 导出工具；在回答旁展示可调整坐标、排序和点选来源的同源图表，跨轮恢复原获权快照。
- 支持横向条形及自由 X／Y 绑定、多系列和季度投影，保留既有热力图、分布和趋势统计；明确校验单位、比例、百分点、缺失和零基线。
- 新增 2 倍清晰度真实 PNG 与来源包，随服务端打包中文字体；沿用独立导出授权、归档恢复、来源复核和审计，不扩大权限。
- 文件像素／尺寸回读、几何、组件及隔离真实 Auth／HTTP 回归接入原 CI；本轮人工浏览器和独立视觉审查按用户要求豁免。契约与范围见 [专业图表工作区](docs/intelligence/ai5-chart-workspace.md)。

# 2026-11-21 — 地图往返连续性与动效

- Stacking Plan 返回聚焦原项目，恢复地图视角、指标模式、详情分区、来源列表与手机阅读档位；地图现场按身份和登录会话隔离，比较/成交返回共享来源，不缓存业务记录。
- 合并面板尺寸与相机更新，取消固定等待及逐帧网格 resize，补全可中断进退、抽屉焦点/滚动、实际未保存保护和保留内容的刷新；修复清空搜索的迟到回调关闭新列表。
- 新增完整往返/中断 CI 回归及状态/相机/刷新/身份测试；24 项对应与真实 SDK 测量限制见[交付记录](docs/verification/workspace-continuity-motion.md)。


# 2026-11-21 — Colliers AI 5.0 自然语言 Excel／CSV 导出

- 注册完整楼宇组合查询与 `export_table`，基于本轮正式获权结果生成真实 XLSX／CSV 来源包；支持选列、筛选、排序、Top N、同列多结果／多季度及单工作表，超限明确失败。
- 回答旁交付可信下载，复用独立导出资格、加密恢复、来源 ACL、审计与校验；多结果恢复逐项重新授权，不新增公开地址或数据资格，保留原导出菜单。
- 文件回读、六条请求、折叠回答下载、跨用户与撤权回归进入原测试／真实 Auth CI。人工浏览器与视觉审查按本轮授权未执行，生产未操作。实际验证与限制见 PR；契约见 [智能表格导出](docs/intelligence/ai5-intelligent-export.md)。

# 2026-11-21 — 地图空间与面板精修

- 落实确认的 30 项方案：市场概览移到标题旁按需展开，模式紧邻限宽搜索，图例独立展开；取消底部大统计，工具带不再被侧栏挤压。统计明确筛选范围、有效坐标、期间及来源。
- 按搜索／列表／供应／楼宇／研究分别定宽并保存调整，真实地图同时保留像素和比例预算；筛选临时让位可恢复，复杂阅读可展开，手机抽屉按内容及可视高度调整并记忆阅读状态。
- 重排列表、详情、供应及研究标题组与正文，保留原业务入口、身份、权限与退出保护；修复手机隐藏面板高度误测、窄栏字段拥挤及业务弹窗 Escape 穿透。回归与证据边界见 [实现对应](docs/verification/map-layout-refinement/README.md)，实际检查结果见 PR。

# 2026-11-20 — Map Workspace 2.0

- 地图改为左筛选／真实地图画布／右业务工作区，默认收起；支持独立开合、右栏调宽、专注模式及手机底部／全屏阅读。桌面保留至少 560px 画布，尺寸变化复用原 SDK 实例。
- 所有地图主详情入口接入 React 楼宇详情，保留资料、成交、对比、图片、趋势、管理员编辑与专属 Stacking Plan；支持无坐标阅读、返回路径及有限暖色选中动效。保留既有数据访问与权限契约。
- 子市场研究真实限定当前区域的存量、供应、搜索和列表，顶部进入全部项目；退出可恢复进入前条件与视野，也可明确保留筛选。缺少可信子市场边界几何数据，暂未绘制区域轮廓，不以行政区或推测边界替代。
- 细节检查修复未来供应工具栏关闭时遗漏区域恢复、外部导航绕过研究编辑确认、趋势图栏宽变化未同步缩放、跨标签残留及缺失指标误绘为零；搜索详情可返回搜索结果，列表 Escape 只触发一次退出确认；保留一个区域后，后续临时研究退出恢复该区域，不隐式保留其他区域；补充退出拒绝、草稿保留、图表尺寸与资源释放回归。
- 新增状态／详情适配／焦点与浏览器业务回归并接入现有 CI；修复降级 SDK 在同一层级筛选后未重新挂载替换标记的问题。具体执行结果见 PR。未合并 main、未写入生产数据库。

# 2026-11-20 — 快速更新模式

- 新增 FAST-01：显式快速分支的小型客户端展示／局部交互改动运行类型、改动 Lint、相关回归及搜索焦点检查；不要求完整数据库／Auth／构建、人工审查或额外报告。服务端、权限、数据、共享基础设施和未知范围自动回到完整验证。
- CI 汇总严格区分文档、快速、完整三种范围；分流与汇总使用实际 Git 差异回归。快速模式不承诺 GitHub 排队或网站部署在一分钟内完成。

# 2026-11-20 — 精简提交与合并检查

- 按用户要求撤销强制独立视觉、手工浏览器／截图、iOS／Android 双平台真机及逐 PR 豁免；删除视觉工作流、解析器和豁免测试，简化 AGENTS、责任规范和 PR 模板。保留设计要求、手机完整功能、授权、身份、权限、审计和数据保护。规则决定见 [N35](docs/standards/06_规范维护与决策记录.md#n35)。
- 保留日常类型、Lint、全量单元／集成、生产构建、真实 PostgreSQL 与自动浏览器功能回归；真实 AI Auth／HTTP 矩阵运行一次。原三个高样本性能套件完整迁至手动 Performance benchmarks，不减少专项样本或放宽断言。
- 纯普通 Markdown 使用保守白名单快速路径；代码、配置、迁移、混合变更和无法确定范围一律执行工程检查。必需工程状态汇总适用任务，失败、取消或意外跳过均阻断，包含实际 Git 差异及汇总失败回归。
- 本地 `npm run verify` 通过（307 文件／2318 项测试及生产构建），CI 分流／搜索门禁单测 17 项、实际焦点回归 293 项、汇总 CLI 正反向 5 项通过；工作流解析、61 段 shell 语法及 111 个本地文档链接检查通过。工程原有 43 个步骤、到期线索 Auth 步骤和三个性能套件步骤逐项对比保持。远端 CI 尚未触发；GitHub 规则集与发布待确认，移除工作流须配套移除 Visual acceptance evidence，保留两个工程必需状态。未执行人工检查不冒称通过。

# 2026-11-20 — PR #232／#233／#234 合并整合

- 将阶段 02 的实时权限能力、楼宇全集与排名修正整合进阶段 03 的结构化 Agent 与结果工作集；同时纳入 PR #234 双楼 Stacking Plan、可编辑 Excel 和 PNG/SVG 导出，保留三个 PR 的提交关系、功能与人工验收豁免边界。
- 强制可信查询沿用结构化编排的参数校验、即时撤权复核、执行阶段、有限错误恢复及失败记账，补充强制能力查询撤权与目录数据源失败回归。未扩展生产权限或执行数据库迁移。
- 隔离 AI 整合验证：新增两项回归在原 PR #233 实现上均失败，整合后受影响回归 86/86、全量 307 文件/2316 项测试、npm run verify（审计覆盖/类型/Lint/测试/生产构建）及视觉门禁 41 项通过；最终 PR head CI 另行核对。未执行人工验收不视为通过。

- 三个 PR 的最终组合已通过 npm run verify（审计覆盖、类型、Lint、全量测试及生产构建），视觉门禁 42 项通过；最终远端精确 head CI 仍须通过后才合并。

# 2026-11-20 — Colliers AI 5.0 阶段 03：真正有界的 Agent 工具执行（独立 PR）

- DeepSeek 专业工具由统一 `{question}` 改为楼宇搜索/资料、季度指标、排行榜、子市场比较、季度趋势的分立 Zod 结构化参数和可信 `QueryPlan`，每项仍走原鉴权、快照和确定性计算；旧自然语言适配保留有界迁移兼容，未启用 SQL 或任意代码执行。
- 引入仅存在于当前已认证请求内的 `AuthorizedResultWorkset`：多份正式结果分别绑定请求、用户、会话、权限版本、结果 ID、来源与快照；支持全量摘要、有效/缺失覆盖、分页/过滤/排序及多结果比较，不再把模型预览行数当作全集；目前不支持跨请求读取旧工作集。
- Agent 记录理解、选择、执行、核验、合成及完成阶段，通过 SSE 和最终响应保留执行进度。异常区分非法参数、字段缺失、结果不存在、范围过大、源不可用和超时；限定 9 次轮次、12 次工具调用、受控修正次数，并将未完成状态和轨迹写入原有加密审计而非伪称成功。
- 保留 DeepSeek、旧正式快照、权限撤销复核、加密本人历史、SSE 签名交付；增补结构化协议、工作集、Agent 编排与 Auth/HTTP 回归。客户端响应协议保留阶段/结果清单。
- 用户明确豁免人工浏览器、截图和独立视觉审查，**没有执行这些验收，不能记录为通过**。必要的本地 verify、GitHub 精确提交 CI、审计、权限及实际 HTTP 验证以实际执行结果为准；未获实际证据前不宣称通过或生产发布。
- 无数据库迁移、权限扩大、敏感成交客户接入或 PDF/Excel 导出。本轮基于最新 `main`，此前阶段 02 的 PR #232 若尚未合并，必须另行集成；详情见 [Agent 5.0 协议与回归范围](docs/intelligence/ai5-agent-orchestration.md)。

# 2026-11-20 — 霄云路33号 Stacking Plan 双楼展示与高精度导出升级（独立 PR）

- 2026-11-20 用户明确要求合并 PR #232／#233／#234，并单独授予 #234 一次性独立视觉与真机人工验收豁免；未执行、不记录为通过。豁免限定本 PR、分支和范围，工程 CI、权限、审计与导出回归仍为合并门槛；门禁回归覆盖越界拒绝。
- 根据使用方最终确认的三项设计决定：楼层色块仅展示租户名称与面积；Excel 包含可编辑的双楼堆叠工作表以及楼层、单元、租金阶段详情；保留提供的原图信息组织而重新精修视觉。
- 工作台移除 BUILDING OVERVIEW、悬空介绍、冗余核验横幅、教学式提示与面向客户的内部状态说明；保留 A/B 双楼和按需的租赁详情，手机端仍可访问管理员编辑和私有原始资料。
- Excel 新增置顶原生「楼宇租赁堆叠图」：各座楼层按真实原始编号、建筑面积、租户与单元面积结构化呈现，按来源面积比例分配可编辑合并单元格，借 OOXML 写入统一配色、字型、细线与打印设置；后续四个详细工作表继续保存完整字段与表面租金阶段，不改数据口径，空白未知面积不充当空置。
- PNG/SVG 改为随原始楼层数量自适应的高分辨率中文矢量母图；浏览器 PNG 以受画布限制保护的高密度分辨率输出，统一双楼/单楼表现，不再将数十层挤入固定 1080 像素画布。
- 仅改前端、浏览器导出、导出样式及相关回归，不写生产 Supabase、不改登录权限和来源记录，保存/下载与审计操作沿用原路径。类型、测试、CI、视觉和发布状态以本 PR 实际验证证据为准，提交本身不代表生产已部署。

# 2026-11-20 — 地图子市场 P0/P1 客户展示简报

- 将九段纵向长页改为独立的市场概览、行情趋势、区域画像、代表项目四个轻量章节；只在资料已核验发布时展示区域画像，首屏压缩为市场定位、三项指标、208px 趋势、楼宇构成/经审批区域特点及四个可点击项目。手机保留完整章节与编辑能力。
- 删除客户展示页面硬编码的 AI、研究草案、待业务团队复核、内部提示及重复解释；不删除任何已有内部草稿事实，管理员在独立编辑视图继续维护。
- 增加 is_published/published_at/published_by 发布状态迁移。2026-11-20 已经由 Supabase 工具在指定生产库执行并读回确认：16 条存量资料、0 条已发布，原始研究资料保留；前端新版尚未部署。管理员核查来源并显式确认后才能发布；服务端禁止含草稿/内部标签资料发布，未发布字段及管理员专用 draftProfile 不向 viewer/editor/模拟身份返回；任何保存默认撤回旧发布状态。
- 资料与行情请求独立容错；保留原有按楼宇最新有效季度加权汇总、同季度历史趋势、甲乙级/产业园划分、地图跳楼/返回、遮罩/键盘关闭和管理员审计。提供 [16 个子市场精简文案候选稿](docs/map/submarket-client-copy-review-20261120.md)，等待逐条核查后由管理员发布。增加发布隔离、草稿保护、历史走势失败容错及客户侧导航回归；自动化 CI、独立人工视觉和手机验收以及生产发布状态按对应 PR 记录。

# 2026-11-20 — PR #228 基础英文化人工验收一次性豁免

- 用户明确仅对 PR #228 豁免独立视觉、截图对照与真机人工验收。人工检查标记为 `waived`／未执行，不宣称真实浏览器视觉或手机操作已通过。
- 新增 PR 编号、仓库、分支、目标 `main`、当前 head、功能范围和精确原因的自动校验与拒绝回归；其余 GitHub CI、类型、Lint、业务／权限、数据库回归和构建检查均不豁免。
- 适用范围及失效边界见 [一次性豁免决策](docs/standards/06_规范维护与决策记录.md#pr-228-基础英文界面与专业术语库的一次性人工验收豁免2026-11-20)；合并与生产部署另按实际结果确认。

# 2026-11-20 — PR #228 基础英文化回归兼容修正

- 修复 CI 发现的既有中文源码契约断言：对应的新多语言界面使用 `t()` 保留中文默认语言，在既有测试中核对翻译入口而非硬编码 JSX 属性。
- 用户菜单新增中文/英文选项后，键盘 ArrowDown 遍历顺序包含两项语言菜单；按 Escape 仍返回触发按钮，切换语言后同样恢复触发按钮焦点。增加实际 Home 菜单中英文往返回归。
- 无业务数据、角色授权、导出、租赁和季度记录变更；生产术语表数据与权限保持不变。

# 2026-11-20 — 基础英语界面与房地产专业术语库（独立 PR）

- 主页右上角账户菜单可切换简体中文 / English，本地保存语言偏好并更新 `html lang`；不改变用户会话、权限或业务路由。
- 翻译主页业务导航、用户菜单、登录页与密码设置页的基础文案；复杂业务界面及 Excel／PNG／PDF 导出仍使用原文，不自动翻译正式数据、楼宇名称或租户信息。
- 新增按 10 类组织的 244 项专业中文—英文术语库，并提供独立数据库迁移 `public.i18n_professional_terms`，启用 RLS、不授予浏览器角色读写，避免首屏额外查询。
- 新增词库校验与语言切换持久化回归；PR 验证、独立视觉验收、数据库应用、合并与生产发布状态分别记录，不把源码提交视为发布成功。

# 2026-11-20 — 霄云路33号 Stacking Plan 领导演示精修（独立 PR）

- PR #230 独立视觉验收：用户于 2026-11-20 明确豁免此 PR 的独立视觉验收并要求合并 main；人工视觉评审未进行，不记为通过。新增精确 PR 编号、分支、完整 SHA、范围与理由校验，保留 Verify、管理员授权、数据来源、文件导出及审计保护。Vercel Hobby 构建频率限制属于部署阻断，不能用代码合并宣称网站已更新。


- 汇报演示补充修复：双楼总览导出菜单增加单楼长图楼座选择，避免总览状态只能导出默认 A 座，明确区分“双楼汇报图”与“单楼完整长图”。
- 本轮修复：点击被筛选淡化的单元时自动清除不兼容条件并定位其详情；XLSX 先完成二进制编码再记录导出意图，避免序列化失败留下成功意图；来源租期日期字段增加 Excel 公式注入保护。PR 精确提交的独立 Node 22 环境中定向 23 项测试及 TypeScript 检查通过；部署频率限制、独立视觉结论和真实管理员完整导出验收仍单独核对。
- 2026-11-20 演示前第二轮精修：总览筛选增加匹配计数，密集单元可在单层横向滚动；编辑草稿时刷新需确认；导出菜单支持 Esc/外部点击关闭。16:9 PNG 区分被筛选隐藏面积与来源未覆盖面积，Excel 增设“口径与来源”标签记录范围、来源日期、表面租金非净有效租金等限制；附实际 SVG→PNG 栅格化及 XLSX 二进制重新读取回归。
- 默认双楼租赁总览：A/B 座全部来源楼层并排显示，筛选时保留完整楼层结构而非移除未命中楼层；点击单元进入原有详细视图。单元详情按需展示，不占用默认主视觉。
- 将原大型资料警示、原件管理和分散的导出按钮整理为简短来源说明、折叠来源详情与集中导出菜单；保留原始凭据私有上传/下载、管理员草稿保存及版本冲突保护。
- 新增高分辨率 16:9 双楼演示 PNG，保留单楼完整长 PNG 与 SVG。新增 Excel“楼层汇总／空间租赁明细／租金阶段明细”三表，将租金阶段拆成独立数值与日期列，维持表面租金与月总租金区分，提供自动筛选并防 CSV/Excel 公式注入。
- UI、PNG 与 Excel 仍采用共同的 selectFloorRows、unitLayout、summarizePlan 来源口径。原图标注不能被提升为正式房源，未录入面积不充当空置。未修改生产库、楼宇指标、权限、RLS、审计表或原始截图核验状态。
- 已添加数据口径和汇报 SVG 转义回归；线上文件可用性、独立人工视觉与手机验收均以真实测试及 PR 精确 head 证据为准。开发分支与合并、生产发布分别记录。

## 2026-11-20 — Colliers AI 5.0 P0 季度来源可信性

- 新增只读服务端来源覆盖契约 quarterly-source-coverage/1：在现有管理员独立资格、获权楼宇及地区范围下，分别汇总正式指标与季度提交；提交按楼宇与季度选最近记录，旧提交计入重复警告但不重复计楼宇；异常、时间、来源差异均为诊断而非正式发布。
- 将 AI 快照及可用季度 RPC 的指标筛选同时限制为 is_locked = true AND is_draft IS NOT TRUE。不修改地图原口径，不修复、发布或改写任何生产业务记录。locked 表示内部季度锁定，不代表原件核验；提交确认不代表锁定。
- AI 对缺少正式有效期间的请求追加同作用域的获权来源覆盖说明及最近正式有效季度；不向数值计算或模型传入提交记录，保留结果快照与审计门槛。
- 新增 SQL/TS 权限与去重回归、PG17 CI 入口及 [来源契约](docs/intelligence/ai5-quarterly-source-contract.md)。人工浏览器、截图、独立视觉审查按用户本次授权豁免；没有将其标记为通过。生产迁移和发布未执行，合并需以精确 PR head CI 及部署门槛为准。

# 2026-11-20 — PR #228 基础英文化人工验收一次性豁免

- 用户明确仅对 PR #228 豁免独立视觉、截图对照与真机人工验收。人工检查标记为 `waived`／未执行，不宣称真实浏览器视觉或手机操作已通过。
- 新增 PR 编号、仓库、分支、目标 `main`、当前 head、功能范围和精确原因的自动校验与拒绝回归；其余 GitHub CI、类型、Lint、业务／权限、数据库回归和构建检查均不豁免。
- 适用范围及失效边界见 [一次性豁免决策](docs/standards/06_规范维护与决策记录.md#pr-228-基础英文界面与专业术语库的一次性人工验收豁免2026-11-20)；合并与生产部署另按实际结果确认。

# 2026-11-20 — PR #228 基础英文化回归兼容修正

- 修复 CI 发现的既有中文源码契约断言：对应的新多语言界面使用 `t()` 保留中文默认语言，在既有测试中核对翻译入口而非硬编码 JSX 属性。
- 用户菜单新增中文/英文选项后，键盘 ArrowDown 遍历顺序包含两项语言菜单；按 Escape 仍返回触发按钮，切换语言后同样恢复触发按钮焦点。增加实际 Home 菜单中英文往返回归。
- 无业务数据、角色授权、导出、租赁和季度记录变更；生产术语表数据与权限保持不变。

# 2026-11-20 — 基础英语界面与房地产专业术语库（独立 PR）

- 主页右上角账户菜单可切换简体中文 / English，本地保存语言偏好并更新 `html lang`；不改变用户会话、权限或业务路由。
- 翻译主页业务导航、用户菜单、登录页与密码设置页的基础文案；复杂业务界面及 Excel／PNG／PDF 导出仍使用原文，不自动翻译正式数据、楼宇名称或租户信息。
- 新增按 10 类组织的 244 项专业中文—英文术语库，并提供独立数据库迁移 `public.i18n_professional_terms`，启用 RLS、不授予浏览器角色读写，避免首屏额外查询。
- 新增词库校验与语言切换持久化回归；PR 验证、独立视觉验收、数据库应用、合并与生产发布状态分别记录，不把源码提交视为发布成功。

## 2026-11-20 — Colliers AI 5.0 P0 季度来源可信性

- 新增只读服务端来源覆盖契约 quarterly-source-coverage/1：在现有管理员独立资格、获权楼宇及地区范围下，分别汇总正式指标与季度提交；提交按楼宇与季度选最近记录，旧提交计入重复警告但不重复计楼宇；异常、时间、来源差异均为诊断而非正式发布。
- 将 AI 快照及可用季度 RPC 的指标筛选同时限制为 is_locked = true AND is_draft IS NOT TRUE。不修改地图原口径，不修复、发布或改写任何生产业务记录。locked 表示内部季度锁定，不代表原件核验；提交确认不代表锁定。
- AI 对缺少正式有效期间的请求追加同作用域的获权来源覆盖说明及最近正式有效季度；不向数值计算或模型传入提交记录，保留结果快照与审计门槛。
- 新增 SQL/TS 权限与去重回归、PG17 CI 入口及 [来源契约](docs/intelligence/ai5-quarterly-source-contract.md)。人工浏览器、截图、独立视觉审查按用户本次授权豁免；没有将其标记为通过。生产迁移和发布未执行，合并需以精确 PR head CI 及部署门槛为准。

# 2026-11-20 — Colliers AI 38 项体验修复

- 统一当前、流式和历史回答的 Markdown 渲染，修复加粗、列表和表格显示；删除指定输入区提示，整理历史侧栏、工具栏、帮助、输入框、研究结果与窄屏抽屉。
- 历史支持分批恢复连续问答及旧轮定位，保持逐轮来源授权、恢复令牌和展示回执；保留未发送草稿，取消离开后的迟到请求。普通回答新增经服务端重核独立导出资格的复制路径。
- 用户明确豁免本次浏览器和视觉审查，未执行的人工验收不标为通过。修复前后回归、完整38项映射与工程验证见 [实施记录](docs/intelligence/ai-experience-38-fixes.md)。无数据库迁移、RLS 或生产业务数据修改；合并与发布状态独立记录。
- 本次人工审查豁免仅登记于 PR #227，自动检查完整head与准确身份、分支、范围和理由；其他工程检查及其他PR不沿用豁免。
- 首轮远端采样后补齐手机“历史记录→新对话”的真实自动化路径，并隔离Markdown／普通复制组件的按需加载，修复继续追问时整个工作空间等待模块而拖慢发送反馈的问题；保留原100ms门槛与全部样本，增加真实App Router悬挂的先失败后通过回归。

# 2026-11-20 — 子市场浮窗 Bug 修复 PR #226 验收豁免和合并授权

- 用户本次明确要求 PR #226 直接合并 `main` 并继续上次验收豁免：独立人工视觉、截图对照和实体设备人工验收仅本次 `waived`，未执行不报告通过。增加定向身份、源分支、head、范围和原因的校验/拒绝回归，其他 PR 不继承。
- 初版精确 PR head 的类型、Lint、Vitest、数据库回归和 Next.js 生产构建等核心工程作业成功；独立 AI 工作区体验性能预算仍出现 `EXPERIENCE_BASELINE_BUDGET_FAILURE`，经用户上次授权仅本次合并忽略该项，不降低 CI 阈值、不删除失败日志、不将其解释为性能达标。详情见 [决策记录](docs/standards/06_规范维护与决策记录.md)。
- 修改仅限认证过的子市场地图交互、趋势摘要和触控遮罩行为，原生产数据和权限不变；合并、部署状态分别以 GitHub 和 Vercel 实际读回为准。

# 2026-11-19 — 子市场研究浮窗回退竞态与季度摘要修复（独立 PR）

- 修复点击代表楼宇后 600ms 的地图导航竞态：返回子市场介绍时先取消待执行的楼宇打开任务，防止窗口在返回后再次弹出；地图或坐标不可用时不再将研究浮窗隐藏成无详情状态。
- 修复趋势摘要误读：历史序列尾部只有空季度时，展示最近真正含有有效租金／空置率样本的季度；季度变化仅对相邻季度双方都有该指标时计算，保留真实 0% 空置率，不跨越缺失季度补算。
- 遮罩关闭从鼠标按下事件统一为指针事件，覆盖手机触控和手写笔，严格限制只有点中遮罩本身才触发关闭；编辑中关闭保护仍保留。
- 补充两项地图导航行为回归、季度摘要空值／真实零／非连续季度回归与实际浮窗数字呈现测试。沿用原有地图、资料 API、`map_submarket_profiles`、权限和指标计算，无生产数据库写入或 schema 变更。
- 本批以独立 PR 提交，类型、Lint、测试、构建、浏览器与人工视觉验收结果按精确 PR head 检查记录，不把代码提交视为已经合并或生产发布。

# 2026-11-19 — PR #225 楼宇对比 PNG 人工验收一次性豁免

- 用户仅针对 PR #225 明确豁免浏览器和独立视觉人工验收，请求代码检查无错误后合入 main。实际人工审查未执行；为本 PR 增加准确身份、分支、范围、理由和当前 SHA 的自动豁免校验及回归测试，保留完整工程 Verify 条件和原有权限保护。

# 2026-11-19 — 地图项目列表 PNG 楼宇对比（独立待合并分支）

- 地图右侧项目列表保留原「列表／详情」，新增勾选模式；选择集合跨筛选及面板重新打开保留，按当前结果全选不受 50 条懒加载限制，账户／权限范围改变后不沿用旧选择。
- 仅对已选楼宇导出高清 PNG，可选每楼一行或每楼一列；B 布局超过 5 栋分组展示。导出复用现有季度指标与展示覆盖，缺值不补零、未来供应独立标注，演示账号禁用原始数据导出；导出逻辑按需加载。
- 无数据库、地图筛选、角色或楼宇详情行为调整。当前位于 Draft PR #225，用户明确豁免本次独立人工浏览器与视觉验收；自动代码测试及发布状态仍以实际结果为准。

# 2026-11-19 — Colliers AI 4.0 CI 旧版基线测量与候选版本门槛解耦

- 实测锁定 P0 旧版移动端收起工作空间 P90 在两次同条件运行分别为 495.0ms、508.5ms，超过 500ms 的旧版波动不能由当前候选代码修复；同期候选为 345.6ms、361.2ms，均满足自身预算，原始样本和预算差异均保留。
- 依据 [N34](docs/standards/06_规范维护与决策记录.md#n34) 及更新后的 VERIFY-06，保留旧版本每种条件 20 次样本及完整性校验，并将旧版独立预算违例作为显式警示而非候选版自动失败。候选全部 P90 预算、完整性、真实 Auth/HTTP/权限/停止/恢复和精确 PR head Verify 仍为硬性门槛；不减样、不改 100ms／500ms 阈值。
- CI 失败前后证据独立保留：旧版本身超预算不代表本次候选未达标，未取得最新 head 完整 Verify 前不得合并，不把修复判定标准等同于已经通过。
- 真实 Auth 停止／恢复用例修正并发定位：按本人及提交幂等键派生原服务端 requestId，避免从无序审计流中取错其他同用户请求；保留不能重复执行、取消恢复及同一请求重试断言。

# 2026-11-19 — Colliers AI 4.0 P1 可信来源、图表、地图及研究摘要工具

- 在现有六项 Tool Calling 基础上注册 get_source_evidence、prepare_chart、prepare_map_selection、prepare_research_output 四项只读业务工具；DeepSeek 可以在获取可信数据后自主调用，不再把这些功能只保留为前端按钮。
- 工具只使用本轮服务端已经执行的最近一个获权正式 QueryResult，不接受模型生成的 SQL、楼宇 ID、来源内容、图表点或业务数字。没有前置结果时明确返回 requires_verified_result；统计或图表类型不支持时保留 unsupported。
- 来源证据仅返回来源 ID、字段、期间与核验状态，不发送任意原件/合同；图表由原 buildResultChart 确定性生成、带来源 ID；地图仅对真实返回的楼宇 UUID 生成原已获权结果引用，并在地图打开时独立重审；研究摘要复用原 renderResultCopy('summary')，不凭模型重新计算。
- 增加每工具 20 秒独立执行上限，实际工具耗时写入现有加密审计。保持每轮模型预算、身份撤权检查、来源约束和正式结果归档；不新增数据库权限或业务写入。
- P1 租赁历史成交与外部公共网页搜索仍受限：成交数据与现有 AI 独立查询授权不相同；没有新的单独授权与外部搜索服务时不把租户、合同或内部记录泄露给模型，也不声称提供网页引证。
- 补加单元测试与同一次 DeepSeek 工具链测试，模拟模型工具协议仅证明本地逻辑；官方真实 API 的完成情况以独立生产核验为准。本次不做人工视觉/浏览器/手机验收，强制 GitHub CI、真实 Auth 与安全回归仍必须通过。

# 2026-11-19 — Colliers AI 4.0 P2 原生 DeepSeek 流式 Agent（独立待验 PR）

- 通过 DeepSeek 官方 Chat Completions SSE 增量数据与 stream_options.include_usage 读取真实模型文本、索引化 Tool Calling 参数及模型 usage；没有最终 [DONE] 视为失败，不合成完成回复。
- 新增单次经授权 POST /api/intelligence/query/agent/stream，沿用旧 Agent 的 admin-only、模型预算、来源和权限重核、加密审计、请求幂等与正式结果；只展示实际发生的工具开始/结束，不暴露模型私有推理。
- 浏览器流式客户端采用统一 Zod 事件协议；增量文本仅作为“正在生成的部分回答”临时展示，只有服务器完成全部授权并生成原有签名交付凭据，才按正式完成进入原回复、历史与交付回执路径。停止/网络中断不能误标成功，不自动重试已执行工具。
- 不改首页综合业务结构或真实数据库表。使用 admin 才可见的 agentStreamEnabled 能力与服务端 AI_AGENT_STREAM_ENABLED=false 回退控制，关闭流式时继续使用旧非流式 DeepSeek Agent。
- 新增官方 usage-only 尾帧、分片 UTF-8、工具参数拼接、缺失 DONE、客户端断线/伪造完成、实际 HomeQuery 状态和服务端签名终态测试；模拟数据测试不算真实供应商验收。人工视觉/浏览器/真机检查依用户授权豁免，不豁免工程 CI 和安全回归。
- 本批仅在独立分支开发，未合并/未宣称已上线。真实 DeepSeek API 成功、最新 PR 精确 head Verify 与生产部署以实际平台记录为准。未实现跨网络断线后继续原 SSE；中断需要通过安全恢复接口核实原请求，而不能重复运行工具。

# 2026-11-19 — Colliers AI 4.0 P3：保守成本区间与模型累计 token 预算

- 增加按 DeepSeek 官方人民币/美元费用公示推导的美元保守计划成本区间（峰/谷价格、缓存输入命中与未命中边界），明确不是实际账单，不记录敏感输入；新增不可识别模型/缺失 usage 时不报虚假估价的测试。
- Agent 对供应商报告的累计输入/输出 tokens 设置 60,000 上限，超过即终止后续模型或工具执行，并返回可区分错误；保留原 6 轮、6 工具、54 秒请求超时限制。
- 现有加密审计 accounting 记录该范围、模型调用耗时、实际返回 token，保留 `cost:null` 代表未知实际账单；不改现有业务权限、数据、生产表或 RLS。
- 人工浏览器/视觉/真机验收本批根据用户授权豁免，不以豁免代替 CI、安全回归或真实模型在线验证。

# 2026-11-19 — PR #224 AI 工作区性能预算一次性合并例外

- 用户明确批准仅针对 PR #224 忽略既有 AI 工作区性能预算失败 `EXPERIENCE_BASELINE_BUDGET_FAILURE` 并合并 main；失败不伪装为通过，性能检查阈值、工作流以及其他工程门槛均不改。详情见 [规范决策](docs/standards/06_规范维护与决策记录.md)。

# 2026-11-19 — PR #224 子市场研究浮窗人工视觉验收一次性豁免

- 用户明确授权本次忽略人工视觉验收并请求合并 `main`，仅限定 PR #224 当前完整 head 的独立视觉审查（未执行，不冒充通过）；按 [专属决策](docs/standards/06_规范维护与决策记录.md#地图子市场研究工作区-pr-224-一次性人工视觉验收豁免2026-11-19) 增加精确仓库/分支/范围/理由校验和拒绝回归，工程门禁仍保留。
- 当前 PR #224 的首次 Verify 中常规代码验证成功，但独立 AI 体验性能预算集成检查失败；该工程问题不属于视觉豁免，仍需核实以恢复 Verify 通过，不因未改地图统计计算而跳过 CI。

# 2026-11-19 — 地图子市场研究详情：居中大型悬浮工作区（独立 PR）

- 将原默认 420px 左侧说明面板调整为桌面最大 1400px 的居中遮罩式研究浮窗；手机使用可完整操作的视口内工作区。关闭支持按钮、Esc 与遮罩，编辑中保留未保存确认；打开代表楼宇时暂时隐藏详情而不销毁阅读状态，返回时仍可阅读原章节。
- 重新组织研究首屏：子市场定位、概况摘要、原有三项楼宇指标及范围说明，与统一大幅租金／空置率双轴图、行情速读组成主阅读线；拆分产业、交通、人口、政策、AI 待复核观点及项目目录，采用蓝灰柔和色块、清晰章节和锚点导航。
- 完全复用既有子市场 API／生产表读取、管理员编辑与审计、楼宇跳转、租金空置率和甲乙级存量统计口径；产业园及未来供应仍另计。缺失季度使用空状态，不增加假曲线；人口地域、政策适用条件、外链来源和 AI 待业务复核标识保持可见。
- 趋势图改进留白、字号、图例及宽屏高度，保留同季度双纵轴、缺失断线和样本数。添加浮窗关闭、遮罩、暂停恢复、原有统计及未保存编辑保护的组件回归。
- 本次仅提交独立 PR，未修改生产数据库／线上部署，未授权合并 main。完整验证及视觉／手机人工验收以 PR head 的检查结果与独立证据为准；缺失证据不得视为已通过或准许合并。

# 2026-11-19 — PR #219 Verify 工程任务超时预算修正

- 精确 PR head 完整 Verify 在执行全部单元测试、真实 PostgreSQL 17、生产构建后，进入连续浏览器校准时触发旧 20 分钟作业上限，结论为 `cancelled`，不是断言失败。仅将 Typecheck/Lint/Test/Build 组合任务上限改为 35 分钟，不取消或跳过任何自动测试，不调整权限、业务逻辑和性能预算。
- 在最新 PR head 重新验证完成前，不把旧版 Verify success 视作新版本通过。该改动仅解决 CI 作业资源时间预算，用户已授权本 PR 原始水牌照片和独立人工视觉验收一次性豁免；门禁要求仍在。

# 2026-11-19 — Stacking Plan P0/P1 PR #219 单次验收豁免与 main 合并授权

- 用户明确取消本次 PR 合并前的原始水牌照片归档及独立人工视觉验收要求，授权直接合并 `main`；仅限 PR #219、`codex/stacking-plan-p0-p1-quality-facade-20261119` → `main`。原件仍未归档、人工视觉/手机未验收须如实保留，不能称为通过。
- 实际代码保持 Admin 访问控制、既有 64 个单元来源未核验、面积真实性、独立证据表/RPC 审计与原图不伪造的限制。新增仅限此 PR 的自动校验授权规则及拒绝其它编号/分支/范围/过期 SHA 的回归，正式合并仍需精确 PR head Verify 和 Visual acceptance evidence 通过。
- 生产 Supabase 增量原件元数据迁移 `stacking_plan_source_evidence_20261119_p0`（`20261119075255`）已独立执行并回读；截至本批提交，无原件实际归档，原始租赁/季度/成交数据未因该迁移变更。具体例外见 [06 决策记录](docs/standards/06_规范维护与决策记录.md)。

# 2026-11-19 — Stacking Plan P0 数据可靠性 + P1 楼宇立面工作台（开发分支）

- 基于已经合并的 PR #213，新增来源可信投影层：楼层/单元筛选、搜索和 Excel/PNG/SVG 同范围导出；筛选隐藏面积不再被重新拉满冒充完整楼层。
- 新增逐项核验覆盖、面积缺口/超额提示、未知面积处理与楼层编号缺口声明（缺失编号不是物理楼层事实）；不把原图标注空置转成业主正式销控。
- 建设仅真实 Admin 使用的原件上传/受控下载链路：私有 Storage 桶、文件类型/魔数/大小校验、SHA-256、4MB 上传限制（遵循 Vercel 4.5MB 请求体上限）、服务端会话复核、独立事务审计；新增单独来源原件迁移，既有 64 条单元依旧 source_unverified。**原图未在本次会话文件中取得，上传实际执行尚未完成**。
- 重构宽幅楼宇立面为克制 2.5D 办公楼视觉、同名租户联动、租户/楼层搜索、分离查看与编辑、移动详情底部抽屉、来源核验面板，沿用后台权限及地图懒加载。
- 验证：新增领域计算回归、真实工作区搜索/中文输入法焦点回归，以及 PostgreSQL 17 证据 RPC/审计/角色/幂等回归；实际 CI、管理员页面/手机真机视觉与性能证据以该 PR head 结果为准。未获得证据前不视为合并就绪，且未将迁移写入生产库。

# 2026-11-19 — Colliers AI 4.0 P0/P1 模型版本治理与可信业务工具分流

- 依据 DeepSeek 2026-10-17 官方更新将 Agent 默认模型改为 `deepseek-flash`，允许仍受支持的 V4 Pro 与兼容别名，拒绝已宣布退役的 `deepseek-chat`／`deepseek-reasoner`，不把密钥存在等同于供应商成功。
- 增加五个业务用途明确的只读模型工具（楼宇搜索、基础资料、季度指标、子市场比较、跨季度趋势），与原泛化工具一同进入 DeepSeek 原生工具声明；服务端白名单再次校验，仍全部通过既有身份、资格、单次授权快照、确定性计算与审计，无直接租赁成交或外部搜索开放。
- 审计记录真实模型请求标识（当供应商返回）、已实际发起的工具开始/完成、重复工具结果复用、token 用量与工具名称；新增模型版本、工具注册与事件顺序回归。
- 无数据库结构、RLS 或生产业务数据变更；未实现跨会话完整历史及增量流式。本次不做人工浏览器、视觉和真机验收；仅对应独立 PR 的用户授权豁免，不声称完成。真实 DeepSeek 成功与 CI/部署以平台证据为准。

# 2026-11-18 — 地图子市场介绍、甲乙级气泡指标与双轴趋势（独立 PR）

- 低缩放子市场气泡在原有平均净有效租金、平均空置率基础上新增“甲乙级项目个数”，从完整已授权存量目录统一计算；甲级含超甲级，乙级单独计数，产业园与未来供应不并入合计。地图临时筛选只决定当前可见的区域，不篡改区域全量业务指标。
- 点击气泡不再自动跳入逐楼视图，改为打开可展开、支持独立滚动的地图非模态业务介绍浮层。保留查看全部本区域项目、点击区域项目进入既有楼宇窗口，区域面板本身不因查看项目而卸载。
- 子市场详情首屏提供区域定位、三项汇总及甲乙级拆分，趋势使用同季度的面积加权净有效租金／空置率、两个独立纵轴、最近八季度和有效样本说明；季度草稿与缺失值不冒充正式市场数据。图表在打开资料时动态加载，不进入地图首屏依赖。
- 人口／就业、产业交通、政策原文与适用条件、团队观点由独立、可追溯的子市场资料结构承载；无核实材料时明确空状态，不虚构人口、政策与代表案例。管理员可在面板维护资料，服务端真实身份校验、禁止模拟身份写入，记录原始／更新审计。
- 本 PR 只新增 migration 文件 `20261119122000_map_submarket_profiles.sql`，**未在生产数据库执行**，因此上线前必须按授权迁移。新表仅服务端角色可读写，RLS 开启；生产资料尚未录入前，非统计区按“待维护”展示。
- 新增分级计数、加权租金／空置、缺失、真实零、历史同季、草稿剔除和资料来源校验回归；CI／真实数据库测试、浏览器视觉和移动端验收状态以 PR 检查记录为准，未完成不宣称通过。仅独立分支与 PR，未更改 `main`、未部署生产。
- 2026-11-19 用户明确授权 PR #212 一次性豁免独立视觉审查及真机人工验收（仅 `waived`／未执行），不豁免精确 head 的 Verify、Visual acceptance 记录检查、权限/审计及生产数据库迁移验证；采用仓库/编号/分支/目标/完整 head/范围/理由联合校验及对应拒绝回归，记录见 [规范决策](docs/standards/06_规范维护与决策记录.md)。

# 2026-11-19 — Colliers AI 本人工作历史数据库生产发布

- 正式将仓库既有 `20261115173338_ai_query_own_history.sql` 迁移应用至 Supabase 生产 `qhgxougfzzmgqjzzwudf`，生产迁移登记号 `20261119070020`，名称 `ai_query_own_history`。
- 应用前先在生产同一 PostgreSQL 引擎执行完整事务演练并明确 ROLLBACK，核查三表与 RPC 不会遗留。正式迁移后读回核验：private 三表与 public/private 双 RPC 存在、三张表 RLS 全部开启、service_role 具 RPC 执行权、anon/authenticated 无 RPC 执行权、authenticated 无直接私表 SELECT，起始记录为零。
- 这是数据层发布，**不等于** AI 4.0 P2 应用代码已合并、Vercel 已部署或管理员登录端到端验证成功；未修改现有楼宇或租赁成交业务数据。精确 GitHub PR head CI 与历史列表真实登录恢复仍分别核验。

# 2026-11-19 — Colliers AI 4.0 P2 历史 Agent 研究重开与跨会话续接

- 真实 320px 自适应浏览器回归修正测试竞态：打开历史条目后，移动端按产品契约自动隐藏历史面板；此前测试在隐藏期间重复点击“关闭历史”触发 20 秒超时。现在桌面点击关闭、手机等待已关闭，保留可见与最终状态验证，不删除性能阈值或权限验证。

- 在原有加密审计与历史列表基础上实现原生 Agent 回答的所有权校验、安全读取及原文恢复；正式业务结果会重新执行来源 ACL 核验，无法访问时拒绝历史恢复。
- 打开 Agent 历史时下发短期加密签名会话恢复令牌，下一轮 Agent 可以通过本人当前有效身份与权限恢复上一轮经审计的摘要；验证来源后才重新发送到 DeepSeek，拒绝篡改或越权的恢复令牌。
- 纯自然语言回答原文来自已审计的 `agent-message/1`，与最后一轮已脱敏摘要相互校对；历史业务结果仍由原确定性结果恢复模块负责。
- 修复真实前端续接路由：历史打开时返回服务端验证的 `isNativeAgent` 来源标记；仅 native Agent 历史的签名恢复令牌走 Agent 路径，原结构化历史仍使用其受控查询路径。新增实际 HomeQuery 输入→历史打开→追问路由回归。
- 保持原来的短期 resumeToken 生命周期和权限失效限制，连续文本/token 仍有有界上限。无服务端原生流式/断线续传，无新数据库权限。

# 2026-11-19 — Colliers AI 4.0 P2：加密上下文延长与历史收录接通（增量）

- 有界 Agent 连续上下文从最近4轮扩展到8轮，保持每轮字符上限、密钥脱敏及加密审计读取；不存储到 LocalStorage。
- Agent 成功后复用现有历史收录 RPC，成功才反馈 `historySaved: true`；历史迁移不存在时保留回答成功并明确反馈未保存。历史索引识别 Agent 的独立对话协议，拒绝将 `server_agent/1` 伪计划当成可执行查询。
- 原生 Agent 历史回答全文重开、跨会话可信数据重新核验、服务端模型流式回复与断线恢复仍未实现。本批不修改权限、数据库或生产数据；人工视觉和实体手机等豁免不等于执行通过。

# 2026-11-19 — Colliers AI 4.0 P0/P1 模型版本治理与可信业务工具分流

- 依据 DeepSeek 2026-10-17 官方更新将 Agent 默认模型改为 `deepseek-flash`，允许仍受支持的 V4 Pro 与兼容别名，拒绝已宣布退役的 `deepseek-chat`／`deepseek-reasoner`，不把密钥存在等同于供应商成功。
- 增加五个业务用途明确的只读模型工具（楼宇搜索、基础资料、季度指标、子市场比较、跨季度趋势），与原泛化工具一同进入 DeepSeek 原生工具声明；服务端白名单再次校验，仍全部通过既有身份、资格、单次授权快照、确定性计算与审计，无直接租赁成交或外部搜索开放。
- 审计记录真实模型请求标识（当供应商返回）、已实际发起的工具开始/完成、重复工具结果复用、token 用量与工具名称；新增模型版本、工具注册与事件顺序回归。
- 无数据库结构、RLS 或生产业务数据变更；未实现跨会话完整历史及增量流式。本次不做人工浏览器、视觉和真机验收；仅对应独立 PR 的用户授权豁免，不声称完成。真实 DeepSeek 成功与 CI/部署以平台证据为准。

# 2026-11-18 — 地图子市场介绍、甲乙级气泡指标与双轴趋势（独立 PR）

- 低缩放子市场气泡在原有平均净有效租金、平均空置率基础上新增“甲乙级项目个数”，从完整已授权存量目录统一计算；甲级含超甲级，乙级单独计数，产业园与未来供应不并入合计。地图临时筛选只决定当前可见的区域，不篡改区域全量业务指标。
- 点击气泡不再自动跳入逐楼视图，改为打开可展开、支持独立滚动的地图非模态业务介绍浮层。保留查看全部本区域项目、点击区域项目进入既有楼宇窗口，区域面板本身不因查看项目而卸载。
- 子市场详情首屏提供区域定位、三项汇总及甲乙级拆分，趋势使用同季度的面积加权净有效租金／空置率、两个独立纵轴、最近八季度和有效样本说明；季度草稿与缺失值不冒充正式市场数据。图表在打开资料时动态加载，不进入地图首屏依赖。
- 人口／就业、产业交通、政策原文与适用条件、团队观点由独立、可追溯的子市场资料结构承载；无核实材料时明确空状态，不虚构人口、政策与代表案例。管理员可在面板维护资料，服务端真实身份校验、禁止模拟身份写入，记录原始／更新审计。
- 本 PR 只新增 migration 文件 `20261119122000_map_submarket_profiles.sql`，**未在生产数据库执行**，因此上线前必须按授权迁移。新表仅服务端角色可读写，RLS 开启；生产资料尚未录入前，非统计区按“待维护”展示。
- 新增分级计数、加权租金／空置、缺失、真实零、历史同季、草稿剔除和资料来源校验回归；CI／真实数据库测试、浏览器视觉和移动端验收状态以 PR 检查记录为准，未完成不宣称通过。仅独立分支与 PR，未更改 `main`、未部署生产。
- 2026-11-19 用户明确授权 PR #212 一次性豁免独立视觉审查及真机人工验收（仅 `waived`／未执行），不豁免精确 head 的 Verify、Visual acceptance 记录检查、权限/审计及生产数据库迁移验证；采用仓库/编号/分支/目标/完整 head/范围/理由联合校验及对应拒绝回归，记录见 [规范决策](docs/standards/06_规范维护与决策记录.md)。

# 2026-11-19 — PR #224 AI 工作区性能预算一次性合并例外

- 用户明确批准仅针对 PR #224 忽略既有 AI 工作区性能预算失败 `EXPERIENCE_BASELINE_BUDGET_FAILURE` 并合并 main；失败不伪装为通过，性能检查阈值、工作流以及其他工程门槛均不改。详情见 [规范决策](docs/standards/06_规范维护与决策记录.md)。

# 2026-11-19 — PR #224 子市场研究浮窗人工视觉验收一次性豁免

- 用户明确授权本次忽略人工视觉验收并请求合并 `main`，仅限定 PR #224 当前完整 head 的独立视觉审查（未执行，不冒充通过）；按 [专属决策](docs/standards/06_规范维护与决策记录.md#地图子市场研究工作区-pr-224-一次性人工视觉验收豁免2026-11-19) 增加精确仓库/分支/范围/理由校验和拒绝回归，工程门禁仍保留。
- 当前 PR #224 的首次 Verify 中常规代码验证成功，但独立 AI 体验性能预算集成检查失败；该工程问题不属于视觉豁免，仍需核实以恢复 Verify 通过，不因未改地图统计计算而跳过 CI。

# 2026-11-19 — 地图子市场研究详情：居中大型悬浮工作区（独立 PR）

- 将原默认 420px 左侧说明面板调整为桌面最大 1400px 的居中遮罩式研究浮窗；手机使用可完整操作的视口内工作区。关闭支持按钮、Esc 与遮罩，编辑中保留未保存确认；打开代表楼宇时暂时隐藏详情而不销毁阅读状态，返回时仍可阅读原章节。
- 重新组织研究首屏：子市场定位、概况摘要、原有三项楼宇指标及范围说明，与统一大幅租金／空置率双轴图、行情速读组成主阅读线；拆分产业、交通、人口、政策、AI 待复核观点及项目目录，采用蓝灰柔和色块、清晰章节和锚点导航。
- 完全复用既有子市场 API／生产表读取、管理员编辑与审计、楼宇跳转、租金空置率和甲乙级存量统计口径；产业园及未来供应仍另计。缺失季度使用空状态，不增加假曲线；人口地域、政策适用条件、外链来源和 AI 待业务复核标识保持可见。
- 趋势图改进留白、字号、图例及宽屏高度，保留同季度双纵轴、缺失断线和样本数。添加浮窗关闭、遮罩、暂停恢复、原有统计及未保存编辑保护的组件回归。
- 本次仅提交独立 PR，未修改生产数据库／线上部署，未授权合并 main。完整验证及视觉／手机人工验收以 PR head 的检查结果与独立证据为准；缺失证据不得视为已通过或准许合并。

# 2026-11-19 — Colliers AI 本人工作历史数据库生产发布

- 正式将仓库既有 `20261115173338_ai_query_own_history.sql` 迁移应用至 Supabase 生产 `qhgxougfzzmgqjzzwudf`，生产迁移登记号 `20261119070020`，名称 `ai_query_own_history`。
- 应用前先在生产同一 PostgreSQL 引擎执行完整事务演练并明确 ROLLBACK，核查三表与 RPC 不会遗留。正式迁移后读回核验：private 三表与 public/private 双 RPC 存在、三张表 RLS 全部开启、service_role 具 RPC 执行权、anon/authenticated 无 RPC 执行权、authenticated 无直接私表 SELECT，起始记录为零。
- 这是数据层发布，**不等于** AI 4.0 P2 应用代码已合并、Vercel 已部署或管理员登录端到端验证成功；未修改现有楼宇或租赁成交业务数据。精确 GitHub PR head CI 与历史列表真实登录恢复仍分别核验。

# 2026-11-19 — Colliers AI 4.0 P2 历史 Agent 研究重开与跨会话续接

- 真实 320px 自适应浏览器回归修正测试竞态：打开历史条目后，移动端按产品契约自动隐藏历史面板；此前测试在隐藏期间重复点击“关闭历史”触发 20 秒超时。现在桌面点击关闭、手机等待已关闭，保留可见与最终状态验证，不删除性能阈值或权限验证。

- 在原有加密审计与历史列表基础上实现原生 Agent 回答的所有权校验、安全读取及原文恢复；正式业务结果会重新执行来源 ACL 核验，无法访问时拒绝历史恢复。
- 打开 Agent 历史时下发短期加密签名会话恢复令牌，下一轮 Agent 可以通过本人当前有效身份与权限恢复上一轮经审计的摘要；验证来源后才重新发送到 DeepSeek，拒绝篡改或越权的恢复令牌。
- 纯自然语言回答原文来自已审计的 `agent-message/1`，与最后一轮已脱敏摘要相互校对；历史业务结果仍由原确定性结果恢复模块负责。
- 修复真实前端续接路由：历史打开时返回服务端验证的 `isNativeAgent` 来源标记；仅 native Agent 历史的签名恢复令牌走 Agent 路径，原结构化历史仍使用其受控查询路径。新增实际 HomeQuery 输入→历史打开→追问路由回归。
- 保持原来的短期 resumeToken 生命周期和权限失效限制，连续文本/token 仍有有界上限。无服务端原生流式/断线续传，无新数据库权限。

# 2026-11-19 — Colliers AI 4.0 P2：加密上下文延长与历史收录接通（增量）

- 有界 Agent 连续上下文从最近4轮扩展到8轮，保持每轮字符上限、密钥脱敏及加密审计读取；不存储到 LocalStorage。
- Agent 成功后复用现有历史收录 RPC，成功才反馈 `historySaved: true`；历史迁移不存在时保留回答成功并明确反馈未保存。历史索引识别 Agent 的独立对话协议，拒绝将 `server_agent/1` 伪计划当成可执行查询。
- 原生 Agent 历史回答全文重开、跨会话可信数据重新核验、服务端模型流式回复与断线恢复仍未实现。本批不修改权限、数据库或生产数据；人工视觉和实体手机等豁免不等于执行通过。

# 2026-11-19 — Colliers AI 4.0 P0/P1 模型版本治理与可信业务工具分流

- 依据 DeepSeek 2026-10-17 官方更新将 Agent 默认模型改为 `deepseek-flash`，允许仍受支持的 V4 Pro 与兼容别名，拒绝已宣布退役的 `deepseek-chat`／`deepseek-reasoner`，不把密钥存在等同于供应商成功。
- 增加五个业务用途明确的只读模型工具（楼宇搜索、基础资料、季度指标、子市场比较、跨季度趋势），与原泛化工具一同进入 DeepSeek 原生工具声明；服务端白名单再次校验，仍全部通过既有身份、资格、单次授权快照、确定性计算与审计，无直接租赁成交或外部搜索开放。
- 审计记录真实模型请求标识（当供应商返回）、已实际发起的工具开始/完成、重复工具结果复用、token 用量与工具名称；新增模型版本、工具注册与事件顺序回归。
- 无数据库结构、RLS 或生产业务数据变更；未实现跨会话完整历史及增量流式。本次不做人工浏览器、视觉和真机验收；仅对应独立 PR 的用户授权豁免，不声称完成。真实 DeepSeek 成功与 CI/部署以平台证据为准。

# 2026-11-18 — 地图子市场介绍、甲乙级气泡指标与双轴趋势（独立 PR）

- 低缩放子市场气泡在原有平均净有效租金、平均空置率基础上新增“甲乙级项目个数”，从完整已授权存量目录统一计算；甲级含超甲级，乙级单独计数，产业园与未来供应不并入合计。地图临时筛选只决定当前可见的区域，不篡改区域全量业务指标。
- 点击气泡不再自动跳入逐楼视图，改为打开可展开、支持独立滚动的地图非模态业务介绍浮层。保留查看全部本区域项目、点击区域项目进入既有楼宇窗口，区域面板本身不因查看项目而卸载。
- 子市场详情首屏提供区域定位、三项汇总及甲乙级拆分，趋势使用同季度的面积加权净有效租金／空置率、两个独立纵轴、最近八季度和有效样本说明；季度草稿与缺失值不冒充正式市场数据。图表在打开资料时动态加载，不进入地图首屏依赖。
- 人口／就业、产业交通、政策原文与适用条件、团队观点由独立、可追溯的子市场资料结构承载；无核实材料时明确空状态，不虚构人口、政策与代表案例。管理员可在面板维护资料，服务端真实身份校验、禁止模拟身份写入，记录原始／更新审计。
- 本 PR 只新增 migration 文件 `20261119122000_map_submarket_profiles.sql`，**未在生产数据库执行**，因此上线前必须按授权迁移。新表仅服务端角色可读写，RLS 开启；生产资料尚未录入前，非统计区按“待维护”展示。
- 新增分级计数、加权租金／空置、缺失、真实零、历史同季、草稿剔除和资料来源校验回归；CI／真实数据库测试、浏览器视觉和移动端验收状态以 PR 检查记录为准，未完成不宣称通过。仅独立分支与 PR，未更改 `main`、未部署生产。
- 2026-11-19 用户明确授权 PR #212 一次性豁免独立视觉审查及真机人工验收（仅 `waived`／未执行），不豁免精确 head 的 Verify、Visual acceptance 记录检查、权限/审计及生产数据库迁移验证；采用仓库/编号/分支/目标/完整 head/范围/理由联合校验及对应拒绝回归，记录见 [规范决策](docs/standards/06_规范维护与决策记录.md)。

# 2026-11-19 — Stacking Plan PR #213 一次性视觉人工验收豁免

- 用户明确指示霄云路33号 A/B 两座 Stacking Plan PR #213 不再要求独立视觉验收记录并授权直接合并 main。仅豁免本次独立人工视觉评审，未执行不写作已通过；其余精确 head 的 Verify、数据库权限、审计及 CI 要求保留。
- 按已存在的专属校验模式登记仓库／PR 编号／分支／目标 main／准确 head／范围／原始授权理由联合验证，保留拒绝其它 PR、分支、范围及过期 head 的回归。例外只随 PR #213 本次合并生效，不能扩展为一般默认规则。详见 [决策记录](docs/standards/06_规范维护与决策记录.md)。

# 2026-11-18 — 霄云路33号 Stacking Plan 管理员试点（独立 PR）

- 新增地图楼宇窗口真实 Admin 条件入口，独立 Stacking Plan 楼座／楼层／空间可视化工作台，提供分层状态、租金阶梯详情、资料说明、Admin 草稿修正和 PNG／SVG／Excel 导出，不增加地图默认加载开销。
- 在生产 Supabase 正式创建六张只允许服务端 service_role 访问的新表，启用 RLS；独立归档 A、B 两座 49 层、64 空间草稿，来源日期已获用户确认截至 2026-11-18，空间事实仍标记待核验，未回写成交库、季度指标或销控。
- 新 API 校验当前真实管理员和会话，拒绝 viewer/editor／用户模拟／无效 token；修改 RPC 事务化记录前后快照及期望版本，并审计导出。生产 Postgres 17 迁移事务演练、正式回读、直接授权检查与回滚式版本／审计测试完成。
- 原图显示的租金为表面租金，1F 月总租金独立保留；B 座 18F 与现有 2026Q3 成交数据不强行合并；未知房源状态、图像难辨名称和缺失租期不造假。业务数据截至日期 2026-11-18 已获用户明确确认；个别模糊租户信息及与成交库不一致的记录仍待核验。
- 业务代码保存在 PR #213，数据日期迁移已执行；合并、CI、独立视觉验收与正式站点发布须分别记录。来源日期迁移已正式执行并回读，64 条空间仍保留 source_unverified。完整范围见 [试点说明](docs/stacking-plan/xiaoyun33-pilot.md)。

# 2026-11-18 — Colliers AI 4.0 DeepSeek 原生 Agent 首批

- 添加服务端 DeepSeek Chat Completions 原生工具调用、模型自然语言回答、有界多步调度及旧受信任数据库查询工具复用，主页普通提问不再由固定问候和语义规则充当唯一对话中枢。
- 重用现有 admin-only、独立查询资格、加密审计、预算 RPC、楼宇及季度数据快照、精确公式与来源。工具只读、明确白名单、每次重新检查权限，提供有限结构化摘要，不暴露任意 SQL、租赁客户或生产数据写权限。
- 新增最多六次工具调用、重复请求去重、供应商诊断、使用量审计与有权限的会话摘要；在原 AI 3.0 首页对话结构内展示模型最终回答，保留地图与既有查询、历史和导出路径。
- 按 DeepSeek 官方模型列表文档将无独立模型配置时的默认 ID 修正为 deepseek-v4-flash，仍以真实 API /models 验收实际生产配置；不把合成模型协议测试冒充联网成功。
- 真实 Auth 的公司 AI 隔离夹具会注入本地合成 DeepSeek Key 与 HTTP 基址；修正 Agent capabilities 的可用性条件，要求官方 HTTPS 主机与合法模型配置，避免误把合成 provider 当生产 Agent。新增判定回归。
- 增加服务端模型可用性标志：生产有 DeepSeek 配置时前台默认进入 Agent；预览或隔离环境未配置模型时保留原可信查询入口，防止纯数据库研究和现有浏览器性能回归误调用 503 的 Agent。模型不可用不假称已使用 DeepSeek，正式权限边界未变。新增 Agent 选择回归。
- 本次独立人工视觉审查按用户要求快速交付而未执行；仅在 PR #211 的特定分支/范围/准确 head 记录一次性豁免，不声明人工视觉、实体手机通过，也不绕过 Verify 或安全检查。
- 增加原生调用、越权拒绝、错误分类、加密上下文和正式结果恢复回归。未完成流式、全量 Agent 历史、外部搜索、租赁成交专属工具；供应商真实性、全量工程与生产状态以实际检查为准。参见 [首批交付记录](docs/intelligence/colliers-ai-4-agent-core.md)。


# 2026-11-18 — Colliers AI 3.0 P2 对话与研究结果视觉整合

- 对话正文统一 800px 阅读宽度、16px／1.8 行高，移除助手 44px 缩进和多余大面积底板，采用浅色用户消息与更克制的输入面；保留 P0 紧凑业务首页及 P1 单实例专注／全屏切换。
- 工具栏统一 16px 图标与所有视口至少 44px 点击区；历史以标题、日期分组及搜索为主，重命名和归档收入支持键盘／触控的更多菜单。
- 研究结果形成结论、24px 核心指标、图表分析、来源、口径与末尾操作的阅读顺序；结论／数值附近可打开依据，保留缺失／无效值、有效样本和统计限制。原件继续展示引用与关联状态，既有 `source.original` 无直接 URL，不声称新增全部原件下载。
- 同一结果内以局部 portal 将原复制／下载组件放到末尾，保留实例和状态，下载进度／成功／错误与操作区同行、图表状态留在图旁；结果更多及下载菜单的 Escape 只关闭当前展开项，不退出工作空间。图表品牌色与网格统一令牌，楼宇图文桌面并排、手机堆叠；清理 11 段无调用旧 CSS，不大范围改全站组件。
- 修复历史重命名／归档迟到刷新抢走用户已主动转移焦点的问题，两条真实组件回归修复前均失败、修复后历史／工作空间／Focus 55 项通过；下载延迟失败反馈归位回归随结果体验 17 项通过，进入既有 CI。
- 正式计算、授权字段、历史、地图、来源快照、导出契约及审计保持，不修改数据库或生产业务数据。
- 用户本次明确豁免独立人工视觉、重复手工浏览器观感和实体手机人工验收，均记未执行；只登记 [PR #210](https://github.com/ronyu870-collab/office-map-main/pull/210) 的编号／分支／仓库／目标／完整当前 head／范围／理由组合。专属授权与既有保护的 Node 回归 23 项通过，不放宽工程 CI 或分支保护。
- 中间完整 `verify` 的审计、类型、Lint（0 错误、854 条警告）与 272 文件／2,084 项测试通过，webpack 编译 30.9s 成功，但 `/api/oss` 页面收集因宿主 `uv_interface_addresses` 失败；独立 Node 与 ali-oss 探针复现，OSS 路由及依赖未改。完整本地 verify 未通过，不以编译成功替代完整构建；历史焦点与下载反馈修正后（CI 反馈前）的全量 `check` 退出码 0，审计、类型、Lint 与 272 文件／2,087 项测试全部通过，完整构建由精确 head 强制远端 CI 补齐。
- 首次远端 head `029762c` 的原生生产构建通过，但实际浏览器在 1280px 首次 Focus 检查报 `focus layout: touchClose`：初版工具栏 36px 点击区小于 P1 保留的 44px 要求。据实恢复全部视口 44px 点击区，保持 16px 图标，不改验收断言或预算；失败证据保留，修正后的完整工程状态以新 head 的原 CI 为准。
- 同轮 P2 Auth 在首次历史测量中超时：图标入口只有 aria-label，旧 probe 以 textContent 匹配而未开始计时。只将该场景改为采集器已有的 `triggerAria`，首个校准同步无文本 SVG 入口并断言实际点击启动计时，保留全部采样、请求、就绪条件和预算。语法与摘要校准通过；本地 Chromium 启动受宿主 socket 限制，未冒称本地完整浏览器校准通过，新 head 原 CI 必须验证。
- 第二轮 head `395f2ad` 的主工程与五视口／88 条实际浏览器记录通过，图标入口校准通过；360 个 P2 性能样本完整且功能通过，但楼宇快照反馈 P90 桌面 182.6ms／手机条件 356.2ms 超过 100ms，该轮 Verify 仍未通过。定位为旧采集器未识别历史面板实际「正在读取历史记录…」提示，仅为该快照场景添加面板内准确匹配，并校准面板外拒绝、旧结果／未知元数据／授权等待／缺卡片／缺地图链接不能提前就绪；不改应用或预算，保留失败证据，修正后完整原 CI 结果以 PR 为准。
- 规则集实时核实 active、三个 required checks、无 bypass；六项完整 Verify 与 Visual acceptance evidence 仍必须通过。精确 head CI、main commit、合并及生产部署的最终状态和完整证据见 [PR #210](https://github.com/ronyu870-collab/office-map-main/pull/210)，不沿用 P1 结果。范围、本地验证、剩余边界和回退见 [P2 实施记录](docs/intelligence/colliers-ai-3-p2-visual-polish.md)。

# 2026-11-18 — Colliers AI 3.0 P1 专注工作空间

- 在既有单实例 Compact／Expanded 工作空间上增加 Focus：点击或聚焦紧凑输入及选择建议后进入专注，建议保留完整可编辑原问题并等待发送；P0 综合业务首页布局保留。
- 桌面专注采用居中大工作面，窄屏贴合可视区域；按需打开历史和研究资料，保留进一步全屏与明确返回主页操作。同一会话与输入节点贯穿模式切换，草稿、IME、选区、结果、来源、导出、分页及在途请求继续保留。
- 空间过渡与反向收起采用 300ms 原生动画及 reduced motion 等效操作，处理快速反转、视口和键盘变化、焦点环与背景位置；不增加动画依赖，不修改查询、权限、数据或审计语义。
- 最终本地完整 `verify` 的审计、类型、Lint（0 错误、854 条既有警告）与 272 文件／2,077 项测试通过，其中首页相关 20 文件／189 项；Focus／Workspace 定向 41 项通过，新增两条在旧 `main` 失败、修复通过。webpack 生产编译 11.3s 成功，但页面收集被宿主 `uv_interface_addresses` 限制阻断，完整本地 verify 退出 1；Chromium 同样受本机 `socket()` 限制，未声称本地浏览器通过。已接入基线 120＋本版 240 样本的同环境 A/B，尚待精确 PR head 完整 CI 及实测；原 100／500ms 预算及分支保护不变。
- 按用户本次授权为 [PR #209](https://github.com/ronyu870-collab/office-map-main/pull/209) 登记独立人工视觉、重复人工浏览器观感及真实手机人工验收豁免，均未执行、不称通过；门禁只允许该编号／分支／目标／仓库／完整当前 head／范围／理由的准确组合，通用校验和分支保护不变。范围、证据、发布与回退见 [P1 实施记录](docs/intelligence/colliers-ai-3-p1-focus-transition.md)。

# 2026-11-18 — Colliers AI 3.0 P0 紧凑业务首页

- 将首页 Compact AI 区域收紧为浅蓝灰独立工作面，简洁问候与引导共用对齐线；默认输入面最大 600px、最小高 56px，单行视觉、右侧发送、无投影。长问题继续增高，身份加载骨架同步缩小。
- 最多三个轻文字建议、完整原问题填入草稿、能力展开、审计告知、权限反馈及同一输入节点保留；展开工作空间、地图与全部业务入口顺序、团队动态及既有 AI 查询链路不变。
- 首轮 CI 的实际构建测得桌面 AI 区域 214px、输入面 600×56px；发现 320px 空态提示换行后缩短输入提示，保留长问题自然增高。最终结果以修正后精确 head CI 为准。
- 本地审计覆盖、类型检查、Lint（0 错误）和 271 文件／2,065 项测试通过，首页专项 19 文件／177 项通过；生产编译成功，但页面收集受执行环境 `uv_interface_addresses` 限制，完整本地 verify 未通过。生产构建与实际页面回归须取得精确 PR head 的 CI 结果后才合并，不以本地部分成功替代。
- 按本次用户明确授权登记独立人工视觉、重复人工浏览器观感及真实手机人工验收豁免；不将豁免记为通过，不改变工作流或硬性分支保护。范围、授权、必要检查、发布与回退见 [P0 实施记录](docs/intelligence/colliers-ai-3-p0-compact-home.md)。

# 2026-11-17 — Colliers AI Conversational Experience 2.0 P2 视觉重构

- 将首页重组为浅灰工作区、浅蓝灰独立 AI 区域、白色输入面和连续业务导航；AI 顶部操作合并，既有 Intelligence 入口移入业务区，原入口顺序与角色保护保留。
- 欢迎区仅保留真实显示名和一句引导；四张大示例卡改为最多三个服务端获权的轻量建议，其余示例、身份和能力说明按需展开。选择仍填入完整原问题供审阅，审计提示保留。
- 统一全屏历史／研究侧栏、用户消息、结果结论、核心数据及来源的视觉层级；保留原图表、来源、导出、地图、历史和单实例草稿状态，不增依赖或修改查询／数据／审计。
- 独立代码审查修复短视口隐藏辅助信息后的焦点环边界，补旧过滤器失败／修复通过回归；建议标签补完整可访问名称，原生空间过渡读取统一圆角令牌。
- 首次 PR 实页复核继续迭代窄屏历史头部，使记录不被重复说明挤到面板之外；保留实际空白图表截图并补图表几何／绘制就绪与完整图表取证。首次手机展开反馈 P90 124.3ms 未达原 100ms 预算，按实际失败减少切换前交错布局读写；原 340ms 动画、采样及预算不变，结果须由新 head 重验。
- 后续 CI 暴露审计详情关闭时旧 passive effect 抢回焦点的竞态，实际组件回归先旧错后通过，再将详情聚焦放到 layout 提交阶段；不改审计读取或权限。原 P2 浏览器验证的历史重开准备改为核对真实展开／hidden／inert 状态，避免把退出过渡误当可操作面板；采样、计时与预算原样保留。
- 最终保留一次性读取 VisualViewport 快照再写样式的优化，实际 CPU×4 时间线确认旧版五次交错读取触发额外布局。两轮同机交替生产构建 A/B 共240样本完整保留；有效方案首次展开中位数约122→89ms，但诊断环境P90仍超100ms。第三轮隔离顺序候选没有额外收益，已回退；按三轮上限停止该瓶颈，不降低预算或称已通过，精确新head的原CI继续独立复验。
- 本地审计、类型、Lint（0 错误）及修正后 271 文件／2,065 项测试通过；完整 verify 的页面收集受宿主限制，保持未通过记录。五视口前后真实页面与交互脚本接入原生产构建 CI，保留全部既有业务／性能门槛及原始证据。
- 本轮要求真实前后截图与独立视觉，不沿用 #205／#206 豁免。工程、截图、真机、精确 head CI、合并和部署分别登记；当前没有真机证据，不冒称全部验收或已发布。见 [P2 实施记录](docs/intelligence/home-query-experience-p2.md) 与 [验证记录](docs/verification/colliers-ai-experience-p2/README.md)。

# 2026-11-17 — Colliers AI Conversational Experience 2.0 P1 工作空间

- 在 P0 单一会话组件上新增 Compact／Expanded 模式；保持 conversation、父轮、全部当前问答、地图范围、草稿、在途请求和已显示结果，切换不重建聊天实例或重复提交。移除最近 10 轮的内存裁切，此前复杂回答继续按需展示。
- 使用原生 Web Animations API 实现 340ms 全屏展开／反向收起，保持主页占位与阅读锚点；快速反转、账号变化与视口变化清理旧动画，减少动画设置和不支持该 API 的环境保持功能可用，无新增动画依赖。
- 增加顶部工具区、独立滚动正文、稳定底部输入、历史侧栏与可选研究资料；窄屏采用单栏与可收起面板，处理 visualViewport／safe-area、44px 触控、模态焦点／背景 inert、输入法安全 Esc 和焦点恢复。
- 长结果在首页先给结论与完整分析入口，展开后保留图表、表页及来源状态；原口径、可信计算、导出、地图与权限链路不变。隐藏结果不伪报展示，已确认同一 view 回执在模式往返时去重，实际页码／来源／身份变化继续报告。
- 历史复用原本人列表、原始快照、签名继续分析、搜索、重命名与归档；增加日期分组和选中态，修复迟到的历史恢复覆盖用户新问题。该竞争已由旧实现失败、修复后通过的实际组件回归确认。
- 新增 React 状态、真实客户端、图表／回执与原生动画回归，并接入实际生产构建的四视口操作和 120 个计划过渡性能样本；样本与预算必须实际运行后才能标通过。阶段结果／历史专项 16 项通过，与其他专项存在重叠，不作为最终全量数。
- 本地 P0 基线构建已复现 `uv_interface_addresses` 阻断 `/api/oss` 页面收集；该限制不豁免精确 PR head 的原生 CI 构建或工程检查。[PR #206](https://github.com/ronyu870-collab/office-map-main/pull/206) 已创建并按现有机制登记单次人工验收豁免，三项人工验收均未执行；最终 head 以 PR 当前完整 SHA 为准，CI、合并和生产部署仍待平台核实。
- 发布前补充在途 DOM 回执跨模式保持，避免未确认时收起再展开重复交付审计；同步处理桌面双面板缩窄，保留当前输入焦点／IME并保证底部输入区空间，相关回归在旧实现失败后验证修复。
- 本批无数据库迁移、生产数据写入、RLS／grant／模型预算变更。范围、状态与审计契约、验证证据、人工豁免、回退和后续 P2 边界见 [P1 工作空间记录](docs/intelligence/home-query-experience-p1.md)。

# 2026-11-17 — Colliers AI Conversational Experience 2.0 P0

- 重组首页欢迎、身份、获权示例与主输入区；复用登录显示名问候，不将邮箱、UUID 或不可见控制字符当作姓名。保持账号/会话/权限隔离。
- 提问气泡与助手回答统一排列，短历史回复直接可读，复杂历史结果先展示摘要后按需展开；强化来源摘要层次，不改变正式计算、图表、导出和地图入口。
- 输入区保持稳定 DOM、中文输入法与在途草稿；发送时清空本次草稿，支持编辑原问题及重复 Enter 防重；恢复入口在空会话仍可使用。
- 增加 180ms 轻量消息动效、聚焦/按压反馈及真实等待提示，遵循 reduced motion；不增加动画依赖、不伪造流式输出或查询进度。
- 有界纯寒暄、身份/能力介绍及致谢通过原鉴权、加密审计、幂等及本人历史；HTTP 200 的 assistant_help 与业务 HTTP 422 澄清分开显示，不读业务快照、不额外调用模型。
- 新增旧版失败/新版通过的 UI 与真实 HTTP 路由回归，补充实际 GoTrue→生产构建→PostgreSQL 的问候历史/越权/撤权场景；人工浏览器与视觉审查由用户本次豁免，不声称已执行。
- 本批仅 P0，不包含 P1 全屏工作空间或全屏过渡。实施、验证与回退见 [P0 体验记录](docs/intelligence/home-query-experience-p0.md)。

# 2026-11-17 — Colliers AI 澄清协议与异常提示修复

- 修复服务端 HTTP 422 的 scope_required／period_required／metric_required／unsupported 等澄清 reason 在浏览器 Zod schema 被拒绝、误显示“未能取得查询响应”的缺陷；服务端语义规划与前端解码改为共享同一原因枚举，保留 scope_limit／history_reopen 的失败语义。
- 对不可识别的新协议原因显示明确“响应格式不兼容”，不将协议错误误报为网络中断或没有数据；DeepSeek 传输／提供商异常、模型结构校验不通过、限流与授权澄清使用不同安全文案，不泄露上游内容或扩大模型调用、权限与查询范围。
- 增加原始 HTTP 422 到前端 Zod 协议验证、真实客户端请求、首页可见澄清、正常查询及 DeepSeek 不可用隔离回归；原键重试、审计、身份与可信数据计算逻辑不变。
- 用户对本次修复明确豁免独立视觉审查与手机浏览器测试；两项未执行、不冒充通过。代码合并及部署以精确 PR head 的自动检查和平台状态为准。

# 2026-11-16 — Colliers AI P2 产品体验与系统整合

- 基于已合并 P1 #200–#202，增加来源绑定的楼宇卡片、治理别名候选确认、真实存储照片、实际季度指标与原地图／详情入口；卡片不扩展建成年份、GFA 或其他未获权字段。
- AI 结果按真实 ID 进入既有地图标记与视野控制，地图项目携带结构化身份返回 AI；缺坐标不绘制，原结果恢复不重新查数，保持搜索、筛选和详情逻辑。
- 轻量成果工具栏支持主要结论、关键数字、确定性摘要和原 CSV／XLSX／SVG；复制与文件共用原快照和服务端独立导出资格，中文文件名保留对象、指标及期间。
- 本人历史复用加密审计与原始快照，只新增私有元数据、加密标题及访问记录，支持分页、检索、重命名、归档、原回答恢复及签名继续分析。生产迁移未执行，历史线上可用性与代码／应用发布分别登记。
- 修复网络／超时／停止等待／迟到响应、空记录与无效数字的混淆；原键重试不重复执行，重新查询按归档绝对计划执行，避免相对期间再次平移或丢失楼宇 ID。
- 新组件沿用系统令牌、语义控件及触控尺寸，按需载入照片、历史和展开内容；新增状态／导航、真实 PostgreSQL／Auth／HTTP 与桌面／手机配置性能回归，原 P1 回归和预算保留。
- 首轮真实 CI 发现楼宇翻页会在目录响应前短暂显示未知字段；新增逐次 DOM 提交回归先复现失败，再将目录绑定到当前请求、快照及页码。修正性能探针漏记已有历史加载反馈和过早认定卡片完成的问题，保留全部样本、预算和首轮失败证据；原数据字典浏览器夹具在注销拦截前排空异步回调，避免收尾重复处理请求，原验收断言不变。
- 用户仅豁免本 PR 的独立视觉、人工浏览器视觉与真实手机人工验收，精确 head 工程门槛不变。实现、授权、测试、资源上限、数据库部署边界和回退见 [P2 记录](docs/intelligence/home-query-p2.md)。

# 2026-11-15 — Colliers AI P1 子市场与等级跨季度分析

- 在已有字段与权限内新增固定“子市场 × 等级 × 连续季度”分析，支持净有效租金、空置率及季度总面积 1–3 项；沿用一次获权事实快照、原确定性公式、各期样本和各组合／各指标独立的全期共同样本，不新增数据库结构或生产业务写入。
- 多轮追问能保留双维、指标、明确季度与样本模式；明确单维覆盖原分组。非连续两期比较不暗自补中间季度；多季度后改为逐楼排名、分布等必须先确认单季度，避免静默取首季。修复“再加上季度总面积”误识为“上季度”，非法模型降维／丢期间仍拒绝。
- 复用分面折线图、指标切换和同源 CSV／XLSX／SVG；所有可信查询结果保存不可变完整执行计划，补齐结构化请求的筛选追溯，来源面板同时展示计划和固定双维，兼容旧归档。每个组合独立提供趋势、异常、样本及分类来源，空组合和缺期不补零。
- 双维趋势上限为 50 个组合、组合 × 季度 × 指标 ≤1000，保留 15 MiB 归档前和既有研究补充预算；单季度交叉原 400 格上限不变。新增真实 SQL 对照、Auth／HTTP 与独立 80 样本性能 CI，原 640＋80 回归保留，性能预算不放宽。
- 完整实测发现大型未压缩结果使首次展示超预算，按证据增加成功 JSON 的协商 gzip；原解压字节、来源、审计归档和交付摘要保持一致，压缩后仍执行最终权限复核。失败样本保留，最终性能状态以新 head 的同条件复测为准。
- 补充持续回归，初始新用例已复现旧实现不支持及来源条件缺项；本地整体、精确 head CI、原始性能和实际发布状态按 [本批记录](docs/intelligence/home-query-p1-cross-trends.md) 登记，不把未执行写为通过。
- 楼龄／竣工日期、建筑面积、报价／成交的 AI 授权、历史市场全集及新的生产模型闭环仍有真实前置限制，未通过扩 grant 或猜测统计口径规避。沿用原任务授权的一次人工验收豁免，严格限于本 PR，见 [PR #202 决策](docs/standards/06_规范维护与决策记录.md#pr-202-colliers-ai-p1-双维跨季度继续实施2026-11-15)。

# 2026-11-15 — Colliers AI P1 后续多指标与遗留修复

- 六类既有聚合操作支持净有效租金、空置率、季度总面积中 2–3 项组合；全部字段一起核权，只读一次事实快照，复用正式公式。统一表格和每指标样本／分母、趋势／异常、可切换指标的同源图表、CSV／XLSX与恢复一并交付。
- 多指标最新期按各指标独立有效样本的期间交集解析；不要求同一栋楼同时具备所有指标。显式指标替换与添加、地区／期间继承、租金口径澄清和非法模型候选拒绝保持完整条件。
- 修复明确“按子市场”仍沿用旧等级／交叉分组，以及“共同有效样本／各期样本”仍沿用旧模式的问题。后续趋势／比较建议保留原等级维度，不能静默合并地区或丢指标。
- 真实 CI 发现父轮测试误用双维多季度组合，保留其拒绝断言后改用合法五轮链；补测并修复显式改分组比较时错误丢失原趋势的问题，明确新期间的比较仍保留原限制。失败与修正证据留在交付记录。
- 查实生产竣工日期、GFA、报价字段存在，但当前独立 AI 字段授权尚未包含；改为准确说明限制，不改 grant、RLS、统计口径、业务数据或生产结构。
- 为上轮后台请求失败增加无敏感 URL 的 endpoint 分类和隔离依赖修复；新增先失败／后成功的 PostgreSQL 与真实 HTTP 持续回归。保留 640 个已发布 P1／本批 A/B 样本，新增 80 个多指标实际构建浏览器样本，性能预算未放宽。
- 真实执行中发现多指标性能对照脚本的季度标识未使用正式 `YYYY-QN` 规范，修复并增加校准及有限错误分类；独立 SQL 数值／有效数／分母检查和完整采样要求保留，未把未完成采样记为通过。
- 修正全量检查暴露的比较页测试选择器歧义：同时存在刷新和详情加载两个合法 status 时精确验证目标提示，账号隔离与迟到响应断言全部保留，比较页产品行为不变。
- 新语义测试曾在旧实现 12 失败／3 通过，前六条多指标 UI 测试旧组件全失败，独立审查新增六个上下文缺陷均已复现并修复。本地 verify 的审计／类型／Lint 及 252 文件 1816 测试通过，生产编译成功但页面收集被容器 `uv_interface_addresses` 限制阻断；精确 head CI 原生构建／Auth／性能仍为合并门槛，最终状态以发布记录为准。
- 继续原 P1 任务的直接合并和单次人工视觉／手机豁免授权，严格绑定本 PR。架构、证据、资源上限、未完成项与回退边界见 [P1 后续交付记录](docs/intelligence/home-query-p1-followup.md)。

# 2026-11-15 — Colliers AI P1 多轮上下文与可信研究分析

- 在原获权查询和加密审计链中接入结构化多轮上下文；客户端仅提交 conversation／父轮引用，服务端核对原账号、认证会话、当前资格和权限版本。支持省略条件追问、比较对象继承、可点击澄清、原键重试与旧答案建议绑定，保持在途草稿和 P0 恢复保护。
- 最新季度及默认滚动窗口依据当前获权范围的真实有效非草稿期间；当前跟踪目录的历史记录与当时市场全集明确区分。正式数字继续通过原执行器和精确计算产生，新增趋势、环比／同比、各期／共同样本、分母和加权／简单平均对照，以及带来源证据的异常提醒。
- 复用既有 DeepSeek 配置增加一次有界语义意图调用：常用表达不调用模型；模型无 SQL、写库、业务记录读取或正式数值生成权。非法／误判候选、预算超限或供应商故障安全澄清，不静默丢弃条件。存在模型配置不等于新 P1 生产调用已验证。
- 统一路由现有楼宇、季度和楼书白名单字段，增加精确数值筛选及按权限生成的后续建议。楼龄／建成年份、GFA、报价／成交域和任意多指标交叉仍有限制，不将本批称作完整开放式房地产研究 AI。
- 新增兼容迁移：真实获权期别、审计上下文回读、跨实例保守模型预算三个服务端 RPC；没有修改生产业务数据、RLS、正式指标公式或获权角色。数据库迁移和应用部署分别核验，不以合并代替生产迁移完成。
- 阶段联合相关回归 343 项通过，新 RPC 的 16 组真实 PostgreSQL 17.6 隔离场景通过；43 项规划器、47 项前端及 10 项模型适配器测试为相关子集，不累计相加。最终全量 verify、真实 Auth／HTTP、性能、精确 PR head CI、main commit 与生产发布仍按最终证据登记。
- 用户明确授权完成后按保护流程直接合并 main，并对本 PR 豁免独立视觉评审、浏览器视觉及手机人工验收；未冒称人工通过，不改变长期保护规则。范围、回归矩阵、资源预算、待完成项及发布登记见 [P1 交付记录](docs/intelligence/home-query-p1.md)。

# 2026-11-15 — 首页 Colliers AI P0 对话与结果展示

- 首页改为问题、回答和持续输入区；默认显示 4 个示例，其余展开查看。本页保留最近 10 次问答，可编辑原问题、重新查询和停止等待。
- 单指标以可追溯 KPI 呈现，不再铺一格表；先展示结论，再展示指标、图表及明细。适合的趋势、分组、分布、关系和排名结果自动生成同源图表，修复自动与手动入口重复请求。
- 正常成功态隐藏恢复按钮及技术提示；保留数据范围、未知状态、原件关联、权限和审计。新查询失败不再误恢复上一条请求。
- `npm run verify` 通过：241 个测试文件、1,614 项测试；审计覆盖、类型检查及生产构建通过。Lint 0 错误、850 条警告；改动组件专项 lint 无警告。未进行视觉、浏览器或手机真机审查。
- 用户明确要求本次完成后直接推送 main，并豁免视觉与浏览器审查；不修改仓库长期保护规则。发布与部署状态以实际提交和平台记录为准。
- 不包含语义上下文继承、长期对话存储或新增模型调用。实现边界、验证和回退见 [P0 交付记录](docs/intelligence/home-query-p0.md)。

## 历史记录

[此前完整变更日志（原文归档，包含 PR #198 首发记录）](CHANGELOG-archive-20261115.md)。归档位于同层目录，原有相对链接保持不变；历史内容未删改。

### 2026-11-20 — Colliers AI 5.0 阶段 02：逐楼查询语义和实时能力识别（分支候选）
- 修正 CBD 全量楼宇、最高五栋和净有效租金前十栋的确定性解析；目录不强制租金/季度，高度使用已审字段，净有效租金在获权有效期间明确时选最近一期，笼统租金继续确认口径。
- 新增服务端数据授权能力清单和 Agent get_data_capabilities 工具，依据实时权限过滤字段、操作和范围，导出资格独立呈现；授权不等于全部数据有值。
- 楼宇目录结构化结果补充子市场与等级，保留每行 ID、完整结果和来源；Agent 向模型展示有限行时声明仅预览。复用既有 QueryPlan、快照读取、权限复核，不修改生产数据库权限及租赁成交。
- 视觉、浏览器与人工真机审查依本次授权豁免；类型、Lint、自动测试、构建、真实 HTTP、授权回归、精确 PR HEAD CI 及必要 PG17 检查不豁免。实际状态以 PR 为准。
