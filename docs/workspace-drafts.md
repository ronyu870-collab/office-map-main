# 云端草稿接入与恢复

进入编辑器后，输入先写进当前账号的本机队列，停笔后自动同步。看到“已保存到云端”才能确认其他设备可以取回这次修改。看到“已保存到本机”时，可以在原浏览器重开，联网后继续同步。商圈编辑只有点击“保存并展示”才会发布。

普通浏览时，首页、地图楼宇列表、租约到期列表和未开始编辑的公告页在个人草稿中心关闭时均为零草稿请求。首屏绘制不等待草稿或审计回执。登录身份确认后仍会异步上报 `/api/audit-events`。

同一标签页内，同一账号的首个编辑器只触发一次待传扫描。其他编辑器复用调度，同一组织、账号、模块和草稿编号共用同步实例。联网恢复、页面显示和切回前台同时触发时，同一实例复用该草稿正在进行的归档请求，请求结束后才允许重试。关闭某个编辑器时，只要同账号还有编辑器打开，未确认的修改和归档可在后台继续补传。队列清空即释放后台通道与监听，最后一个编辑器退出后停止该账号的后台恢复。离线未发出的内容保留在本机，下次进入编辑时继续。

## 故障时仍可填报

- 打开、输入和正式提交不等待云端草稿恢复。浏览器禁用存储、配额不足或草稿服务无响应时，当前页面保留输入。所有持久存储均不可用时，刷新或关闭页面前应导出或另存未提交内容，跨设备恢复仍需云端确认。
- 正式写入仍校验账号、权限、原业务版本、必填项、重复提交和已经发现的冲突。明确拒绝、冲突或身份变化须核对后继续。收到异常回包时先核验原请求，不自动重做正式写入。季度与代改回执须匹配提交数量和实际时间，退出账号后迟到的回执不会显示在新账号下。
- Excel 原件的草稿备份与正式导入分开。核对、权限和版本检查通过后，原件仍在同步也能提交已确认的行。未收到原件上传确认时请保留原文件，恢复时可能需重新选取。
- 同一草稿的归档、恢复联网和本机保存失败后的补归档共用一个在途请求。提案的本机草稿可从不同存储恢复，未同步内容需核对后取用。账号停用和删除均保留历史归属及草稿，不能直接删除草稿行或清空草稿表。

## 第二阶段接入清单

所有键都带组织、实际登录人和模块。下表省略组织和登录人。用户姓名、商圈中文名、筛选内容和表单正文不直接拼进键。统一入口见 [统一表单登记表，第二阶段 20 项、第三阶段 31 项、第四阶段及合并补充 29 项](../src/lib/drafts/registry.ts)。

| 业务入口 | 模块与业务键 | 重开后保留的内容 |
| --- | --- | --- |
| 管理员代改 | `admin / override:年:Q季:target:目标` 或 `all:scope` | 存量、未来供应、面积校正、原值与修改值、业主、物业、主档备注、季度备注、原因及分组进度。调出范围的项目仍留在草稿里，须勾选后才能单独提交范围内的项目 |
| 租赁成交 | `lease-submission / new:独立编号`、`edit:成交ID`，作废用 `admin / lease-void:成交ID` | 每笔新增可独立重开。编辑带正式记录的更新时间与原值，恢复时只移入改过的字段。包括企业匹配、粘贴原文、AI 解析预览及作废原因 |
| 季度总表 Excel | `admin / import:年:Q季:任务编号` | 私有原件、模板与列映射、解析结果、校对修改、勾选与排除、原因、分批回执和失败项。已成功的项目不重复提交 |
| 普通季度、未来供应、批量粘贴 | `update / quarter:年:Q季:类别`、`paste:年:Q季:类别` | 现有季度草稿之外再保护未同步修改。粘贴包括原文、起始行列、重复次数、项目顺序及预览状态，顺序有变时先重新核对 |
| 历史补录 | `backfill / self:年:Q季`、`admin / backfill:年:Q季` | 模式隔离，保存行版本、修改、原因、核对状态、粘贴原文、Excel 原件与未确认的请求。楼宇已变化时保留旧值供核对 |
| 楼宇 | `buildings / new:独立编号`、`edit:楼宇ID:basic` 或 `promote`、`detail:楼宇ID:location`、`coordinates:楼宇ID:point` | 新增随单保存点位，已有楼宇按基本资料、硬件、地址与点位分别恢复。打开抽屉只读取已进入的分区，过时的定位结果不能盖掉手改地址或坐标 |
| 商圈基础资料与深度研究 | `research / profile:商圈标识` | 基础介绍、长文、来源、定位及研究指南共用一份私人草稿。查看、自动保存、处理冲突及恢复历史均不触发客户展示 |
| 数据库通用表格 | `admin / grid-new:表:编号`、`grid-edit:表:记录`、`grid-void:表:记录`、`grid-import:表:任务` | 新增与导入按需追加固定筛选条件。桌面和手机共用同一条编辑记录。包含未结束的单元格、外键搜索词、上传预览和作废原因。重新导入前重查原件、外键与正式值，跳过已成功行 |
| Stacking Plan | `stacking-plan / setup:楼宇ID:模式`、`unit:楼宇ID:单元ID` | 楼座、起止层、跳层、原件与预览、租户、租赁阶段和备注。单元保存按原修订号校验，版本更新时先核对 |

旧的 `lease_transaction_drafts` 由“载入旧版草稿”显式读取，选择后转入当前新增编号。不会删除旧草稿，也不会用旧内容静默覆盖已打开的一笔。普通季度与历史补录保留现行业务草稿、提交和回执逻辑。

### 提交、恢复与边界

- 普通浏览、地图、列表、代看和被禁用的编辑器不启动草稿引擎。打开编辑器不等待读取结果。已有内容会提示恢复，未看过的版本不会被当作当前填报基准。不同字段可自动合并，同字段冲突保留两份。即使是自动合并，提交时也会比对屏幕所见与云端内容。
- 代改同时核对主档面积、指定字段原值、主档及楼书版本。恢复历史版本时仍走主线恢复校验，主档同步需另行确认。只改主档备注时记录对象和变更标识，不复制备注正文。
- 代改与总表导入使用同一套受保护的正式提交函数。每批提交使用固定请求编号和请求正文，由数据库核对实际登录人、模块、季度、版本及请求。未取得私人草稿版本时仍校验原业务权限及主档版本。绑定私人草稿版本时，非末批按原编号查询或重试，业务回执与成功项目保存在导入进度里。每批都核对正式回执里的操作人、请求、内容、时间和行数。末批确认后尝试登记快照，成功时草稿状态改为 `submitted`。回包丢失时应按原编号核实。
- 成交新增调用 `submit_lease_transaction_draft_v1`，用登录人的原有列权限和行权限写入，由数据库生成成交编号。新增任务使用按账号隔离的稳定编号。正式回执只记录标识和服务端摘要，可独立核实，避免断网重试重复成交。绑定私人草稿时先验证对应版本。正式成交记录和同一任务的回执须同时存在，回执缺失时保留输入，按原编号重试。代报恢复后必须从人员名单重新核实编号和姓名。
- 上述两种提交已绑定草稿时，仍须能核对权限、版本、冲突和操作编号。通过这些检查且正式回执有效后，若仅写入私人草稿归档或快照失败，会保留正式结果和未归档副本。遇到旧稿提示时请先核对正式记录，不要换一个编号重新提交。
- 其他业务收到正式成功结果后归档已确认的原版本。归档回包未确认时独立重试，不能重做业务写入或归档别处的新修改。归档、提交和开启下一轮编辑均不物理删除旧版本。导入、成交或新增楼宇可从草稿选择器切换任务，稳定的记录键可从同一编辑入口打开历史。
- Excel 原件先存本机，取得正式草稿编号后写入私有存储，草稿只保存文件标识与校验信息。上传中断仍用原编号，超过上传有效期时仅本人可为未完成项目续期。确认回包丢失时先核验已上传对象。还没有上传成功的原件只能在原设备续传。
- 总表校对结果较大时只保存候选行索引、基准和人工修改，重开后用原件重建预览。正式记录或联动主档已变化的行会取消勾选，需重新确认。每批按请求字节数控制大小。通用表格的大预览也可从原件重建。
- 草稿正文和单次请求各限 2 MiB，原件限 25 MiB，文件名限 180 个字符，各业务入口可有更低的原件上限。超限时保留本机队列并提示导出，缩短后用新的操作编号重试。尚未收到确认时保持原请求编号和内容。清除浏览器数据、设备丢失或存储写入失败会影响未上云内容。

## 第三阶段接入清单

8 类业务新增 31 项表单定义。下表省略组织和登录人，括号中是同一入口下继续区分的对象。业务键见 [registry.ts](../src/lib/drafts/registry.ts)。长标识和复合条件由 `businessKeyPart` 统一转换。

| 入口 | 模块与键前缀 | 恢复内容与限制 |
| --- | --- | --- |
| Pitch V2 | `pitch / editor、canvas、rename、example、projects`（提案、项目或待同步队列） | 需求、未答完的追问、原件和上传状态、名称、选中的项目及材料、改稿要求。大纲、画布、图表尚未确认的输入随对应提案保留。团队范例只保存可复用的排版，恢复不会替用户发布 |
| 分享与带看 | `pitch-management / followup、revoke`（预约或分享编号），`pitch-trial / calculator`（分享及页面） | 顾问备注、撤销原因、已登录用户的面积及免租月数。按当前方案校验范围。匿名客户的姓名、联系方式、预约内容与授权勾选均不接入私人草稿 |
| Colliers AI | `colliers-ai / question、import、rating`（会话或新问题、输入位置、回答） | 首页、会话、追问、地图选楼条件、会话名称、文件上传与解析进度、未提交评价说明。地图按意图与楼宇编号集合隔离。首页跳转只短暂传递当前身份的问题，恢复不会自动再次发送。再次打开普通会话时，即使上次保留了地图选区也要等编辑后才读取 |
| 楼宇资料与 OSS | `admin / knowledge、media、oss-upload`（条目、楼宇或资料库） | Markdown 正文、知识台账原件、待传照片、目标目录和待传队列。进度表示上次传输位置。中断后先核对上传回执，未确认时按原编号重试，不把中断显示成成功 |
| 季报与填报周期 | `admin / publish、restore、rollback、period`（报告、季度、对象） | 发布内容与可见范围分开保存，保留封面、更改前版本、恢复目标和原因、整季回滚原因、待调整的年季。执行确认需要重新操作 |
| 租赁到期 | `lease-expiry / review、assign`（来源与线索、分派范围） | 核实状态、备注、依据、勾选项目和分派对象。核实按来源指纹和修订号比对，分派重新核对版本。正式记录已变则保留输入并停止写入 |
| 楼宇配置 | `admin / building-sort、baseline、display` 和 `assignments / projects`（等级、导入、展示项、类别及季度） | 排序、基准表 Excel 原件和预览、勾选项目、筛选与负责人、展示名称覆盖。恢复时重新校验目录、可选对象或正式记录 |
| 用户反馈与内部沟通 | `feedback / new、reply、message` 与 `admin / issue、reply`（事项、追问类型或讨论区） | 标题、正文、追问、重新打开的原因、处理说明、截图、沟通内容及回复对象。恢复不代为回复或改变处理状态。回到同一事项时连同原件和文字核对，同版重试复用回执 |
| 开发计划与路线图 | `admin / dev-plan、roadmap`（计划或项目） | 最长 10 万字的开发正文、执行记录、截图与说明、次序、路线图进度和工作重点。正文、截图确认、排序、删除均核对正式版本。回读时若发现其他编辑，保留输入并要求重新核对 |

### 提案的归档和本机容量

- 20 份是本机缓存目标。仅在云端确认了同一版本、当前没有编辑、冲突、失败、待传原件或在途操作时，才允许移出缓存。超过数量的离线稿继续保留。浏览器配额不足时应根据状态提示保留当前页面和本机副本。
- 现有提案表继续保存受来源权限约束的正文、大纲和画布。通用草稿不另存受保护的业务来源。画布保存使用后台线程校验和整理待写内容，保留最新待处理版本。页面离开时仍尝试本机留存。
- 一个标签页中断、另一个标签页已经同步时，原稿保留后者的修改。点“查看中断的编辑”可在本机归档找回前者，恢复为独立副本。首次核实团队前的离线原件按原提案编号在原设备找回。
- 旧版删除请求也走软归档。归档与恢复都先保存独立快照，按所有人、组织、修订号、操作编号与来源权限校验。云端列表区分在用与已归档，本机副本可另行恢复。原有每个工作区 100 份云端在用稿的上限保留，归档稿不占该额度。

### 原件、长文与授权

- [useFileFormDraft](../src/hooks/useFileFormDraft.ts) 组合表单和 [useDraftAttachments](../src/hooks/useDraftAttachments.ts)。每个文件使用固定编号，先写本机，再登记私有对象、上传及确认。再打开时校验文件归属、路径、大小和类型。文件内容不写入正文补丁。缺件或传输失败有独立提示。
- 私有草稿单件上限为 25 MiB。业务允许但超出私有存储范围的文件仅留原设备。上传中断支持复用原件、核对回执和重试，不保证从中断的字节位置继续。已同步的表单文字不能证明每个附件均已同步。
- AI 需求文件先在本机检查。检查完成前只记录中断状态，文件名和原件都不上传。本机检查时暂停发送当前问题，此时关闭须重选文件。未能完整检查、含内部标记或需脱敏的文件只使用可接受的要点。截图由用户明确选择是否保留原件，恢复导入不会自动调用识别。
- 开发计划与知识台账使用 [LongTextArea](../src/components/drafts/LongTextArea.tsx) 合并大段粘贴。知识正文和生成的 Markdown 原件分开处理。文件同步与正式业务上传分开，恢复草稿后仍需用户明确提交。
- 开发计划以编辑时的正式版本确认截图、删图和整条删除。服务端在同一事务中锁定计划并校验版本，回读时另核对正文和图片。旧网页的无请求体操作由服务端先取一次当前版本，只能防止本次请求内的并发变化，发布后应刷新已打开的旧网页。
- 同时核对实际登录人、显示用户和代看状态。匿名、代看和只读浏览不发起私人草稿同步。分享密码、验证码、密钥、最终发布、删除、批准及授权勾选均不保存。疑似敏感输入会暂停当前修改的保存，保留上一份安全版本。
- 自动保存属于 C 级，不逐次写入主审计。冲突、附件登记确认及保存异常沿用 B 级规则。提案归档与恢复使用 A 级事务审计，主审计不含草稿正文、图片或文件名。详见[审计分级](audit-identity.md)。

## 第四阶段接入清单

第四阶段增加 27 项表单，合并主线后补齐已发布公告编辑和楼宇资料核验，合计 80 项。当前 76 项在用表单均有保护。另有更新日志、两种管理员备忘录和旧到期复核 4 项保留实现，目前没有页面调用。保留其恢复逻辑，不重新开放停用入口。明细见[全站核对清单](../scripts/draft-coverage-catalog.mjs)。

| 业务入口 | 模块与业务键 | 恢复边界 |
| --- | --- | --- |
| 公告、更新日志、备忘录 | `notice / board、edit`，`admin / changelog、memo、markdown` | 需修改的已发布公告按原记录编号单独存稿，恢复不发布。新公告按栏位保留未完成编辑，沿用旧草稿的本人校验。更新日志按新建编号或原记录区分。图文备忘录可恢复正文、标签和待传图片，发布仍须手动进行 |
| 账号与角色 | `admin / user-new、user-edit`，`settings / roles` | 新建以独立编号隔开，编辑绑定原用户。只接收允许的资料字段。角色修改保存目标权限和期望值，失败时可先核验，重试前读取现状，已生效不重复写入 |
| 楼宇资料核验 | `admin / building-review` | 绑定楼宇编号。保留对候选字段的人工编辑和核验意见。恢复后需核对当前资料及版本，不自动采纳建议 |
| 系统设置与行业字典 | `settings / flags、submarkets、exclusions、thresholds、industry` | 模块、商圈与顺序、排除名单、阈值和分类分别保存。恢复时核对最新目录与基准，保留尚未填完的内容 |
| AI 管理 | `admin / ai-control、ai-model、ai-alert、ai-simulation、ai-evaluation、ai-trace、ai-emergency、ai-rollback` | 全局开关、普通配置与预算、候选模型、规则、模拟问题、测试设置、复盘、紧急操作及回滚原因按用途分开。规则变更和静默原因互不覆盖。模型访问凭据不参与，恢复不启动模拟、付费评测或执行操作 |
| 锁定与治理 | `admin / quarter-lock、row-unlock、retention` | 按季度、操作或具体记录恢复原因。锁定记录只恢复编辑原因，原锁定状态不变。保留期限只恢复建议天数。不得恢复确认状态、启用自动清理或发起清理 |
| 客户分享 | `pitch-management / share` | 绑定项目和修订号。只恢复有效天数、PDF 和带看选项。关闭、恢复、生成后清空分享密码与批准状态，用户重新核对后才能生成链接 |
| 成交转交、文件管理 | `lease-submission / transfer`，`admin / oss-folder、oss-rename` | 转交选择绑定原成交，回执只结清当次版本。新文件夹和改名绑定目录或对象，恢复不改动任何文件 |

### 从个人草稿中心继续编辑

- 点击首页或共用页头右侧的“个人草稿中心”才加载弹窗和列表。按业务模块筛选未提交、有冲突、已归档、已弃用和已提交的记录。每页 30 份，服务端多取一行判断是否能继续翻页。普通浏览和全局布局没有草稿预取、轮询或角标请求。
- 列表只读取本人当前可访问的元信息。合并本机待同步记录，云端列表暂时不可用时仍可找回本机记录。选“继续编辑”才前往原入口。在当前标签页暂存本人、组织、模块、业务键和版本，最多 2 分钟。地址中的 `#my-draft` 只标识本次跳转，恢复后清除。业务记录、权限、版本变更或有更新的输入时，须先核对。
- “版本与管理”可处理冲突、确认弃用或查看历史。先核对当前版本，再允许恢复历史版本。恢复生成新版本，旧版本可继续找回。停用入口可从中心导出。分享页试算仅展示面积和免租期，继续试算须从原分享页进入，私人链接不进草稿。团队范例恢复后由本人另行决定是否发布。
- 超过 2 MiB 且明确被拒的修改保留在本机。另一标签页在拒绝回包前后改写同字段时，原稿和最新队列在同一笔本机事务中分开保存。使用“导出超限原稿”保存旧内容。后续同步只发送当前修改，浏览器清除站点数据后无法找回仅在本机的副本。

### 匿名预约与敏感信息

客户预约默认不暂存。经客户明示同意后，仅在当前分享页所属标签页的 `sessionStorage` 暂存姓名、联系方式、公司、时段、所选楼宇，首次手动提交后可保留用于结果核验的请求编号。有效期 30 分钟。撤销、到期或提交成功后清除，刷新后需主动载入并重新同意暂存。正式提交另行确认。资料不进账号草稿、审计、地址栏或草稿健康统计。

同一页内重试只在内存中保留包含分享范围的 SHA-256 摘要和随机请求编号，上限 8 组，最长 30 分钟。过期、清空、撤销同意、切换分享、组件卸载、提交成功或分享失效时清空。即使浏览器暂存空间不足，当前页在有效期内重试同一份输入仍能复用编号。主动同意的标签页副本按原授权期限保留，重新打开后需主动恢复。

密码、修改密码、验证码、分享密码、访问密钥和凭据禁止进入草稿或导出。删除、发布、清理、批准、解锁、紧急执行和回滚等最终确认均不保存，不因刷新、重连、恢复或重试草稿而执行。高风险操作的原因和普通选项可以保存。

### 新增页面的检查

运行 `npm run draft:coverage`。检查从页面和布局可到达的组件以及全仓表单控件、输入处理和草稿调用，对照[登记表](../src/lib/drafts/registry.ts)、[逐文件清单](../scripts/draft-coverage-catalog.mjs)和[健康页覆盖率](../src/lib/drafts/coverage.ts)。新增或移除控件、修改保护入口、重新启用旧组件都须复核。搜索、筛选、认证、最终确认和匿名本机授权等例外须写出原因。该检查已并入 `npm run check`。

## 在编辑器内接入

优先使用 [useFormDraft](../src/hooks/useFormDraft.ts) 包装现有 `useCloudDraft`。通过 `formDraft` 生成业务键，传入权限开关、编辑值、是否改动和恢复逻辑。用 [FormDraftPanel](../src/components/drafts/FormDraftPanel.tsx) 展示统一的保存状态、恢复、冲突和历史。主动关闭前等待 `waitLocal()`，正式提交前调用 `prepare()`，确认成功后调用 `complete(revision)`。同事务回执用 `complete(revision, true)`。有 Excel 原件时再等待 `useDraftWorkbook` 的本机写入。底层调用约定如下。

1. 通过业务权限判断能否编辑。使用 `useCloudDraft({ enabled: canEdit, module: 'update', draftId })`。同一份草稿使用稳定的业务键，例如 `quarter:2026:Q4:GradeA`，无需把用户姓名或自由文本放入键中。
2. 组织、真实用户、模块和业务键共同确定一份草稿。普通模块使用现行业务组织 `colliers-china`，Pitch 传入其服务端工作区范围。身份由共享登录会话提供，代看期间不启动。引擎首次就绪时先让用户选择是否恢复，不能用空表初始化覆盖已有内容。
3. 编辑事件中调用 `draft.update?.({ rooms: { [buildingId]: { asking_rent: value } } })`。只传实际改动，不能把整张表逐次回传。对象逐字段合并，数组整体替换，省略表示保留，显式 `null` 表示清空。等本机写入完成后才允许主动关闭编辑器。归档或恢复期间暂停编辑，处理返回的操作错误。
4. 将 `state={draft}`、`onRetry={draft.retry}`、`onExport={draft.exportLocal}` 交给 `DraftSaveStatus`。仅匹配当前草稿、操作和版本的云端回执能触发“已保存到云端”。网络不可用、尚有排队操作、存储不足或存在冲突时不能显示已保存。
5. 用户打开恢复面板时调用 `useDraftRecovery(draft.identity, open, status)`，将 `drafts` 和 `loadMoreDrafts` 交给 `DraftCenter`，将 `versions` 和 `loadMoreVersions` 交给 `DraftVersionHistory` 的列表及 `onLoadMore`。历史列表只读元信息。恢复前用 `DraftRecoveryDialog` 确认，恢复指定版本调用 `draft.restore(version)`。恢复会创建新版本并保留原记录。关闭弹窗不清空队列。
6. `DraftConflictDialog` 读取 `draft.cloud.conflicts`，将选择传给 `draft.resolve`。同一字段保留本机和云端副本。冲突确认还会检查当前云端版本。其他设备归档时，保留本机修改，显式恢复后用原基准版本重放。
7. 通过 `useDraftAttachments(draft.identity)` 上传附件。文件先登记，由服务端分配私有路径，上传成功后再次验证归属、路径、大小和媒体类型。附件上限 25 MiB，失败后用同一个文件对象重试。文件二进制不进入补丁队列。
8. 正式提交时优先绑定已核验的云端版本。草稿服务不可用且没有已知拒绝或冲突时，仍要按原业务权限、版本和固定操作编号提交。已绑定版本用 `submissionIntent` 生成提交意图。核实业务结果后，服务端用 `private.workspace_archive_confirmed` 尝试归档该版本。断线后可用 `draftSubmissionStatus` 查询，只有回执匹配本次请求才能确认。缺失时按原业务编号核对，不能据此重做业务。

## 保存时序和隔离

- 独立 IndexedDB 库 `colliers.workspace-drafts.v1` 保存已核对的云端副本和未同步操作。每次编辑立即异步写本机。未发出的相容字段可以合并，已尝试发送的请求体和操作编号保持不变。不会按条数、存储时长或重试次数清除待同步内容。
- 默认停笔 800 毫秒后保存，持续编辑最多等待 5 秒。网络故障按 1 至 60 秒退避。各标签通过 BroadcastChannel 通知变化，IndexedDB 事务为同一份草稿串行分配发送权。页面隐藏或关闭时，小请求尝试使用带认证头的 keepalive，传输未确认则仍从本机续传。
- 模拟期间不读取或同步私人草稿。断网时退出模拟仍保持只读，待服务端确认会话结束后才恢复写入。
- 退出后停止原账号的同步。原账号再次进入具备编辑权限的编辑页时，检查该账号其他未同步草稿并恢复。切换账号不会转移内容、回执或重试请求。浏览器清除站点数据、设备损坏、配额不足都会影响本机副本。存储失败时及时使用导出入口保留修改。
- 客户端、接口及数据库分别过滤敏感字段。密码、验证码、访问凭据、分享密码和最终授权勾选不能作为草稿字段。最终授权必须在正式操作时重新取得。主审计只收草稿编号和操作元信息，不收正文、冲突值或文件名。

## 接口和权限

同源 POST 请求使用 `/api/drafts/<action>`，动态路由只接受下表中的动作和对应的 RPC 名。请求体上限 2 MiB。服务端以当前用户身份调用数据库，禁止代看。数据库再次核对登录用户、组织与模块权限。读取和写入均经过受控函数，六张核心私有表拒绝客户端直接修改及物理删除。健康指标另有两张私有统计表，不开放客户端直读。

| 动作 | RPC | 业务约束 |
| --- | --- | --- |
| get、list | `draft_get`、`draft_list` | 只读本人。列表按更新时间和主键翻页 |
| save、save-batch | `draft_save`、`draft_save_batch` | 提供 `expected_version` 和 `operation_id`。批量最多 32 份，失败整体回滚 |
| versions、restore | `draft_versions`、`draft_restore` | 版本降序。指定版本才读取正文，恢复保留操作前快照 |
| center | `draft_center` | 仅本人，按模块、状态和冲突筛选。以更新时间和主键翻页，每行重新核对权限，不返回正文、附件或冲突值 |
| authorize-restore | `draft_authorize_restore` | 本人向指定管理员授权特定草稿、版本和当前基准，15 分钟内有效且限用一次 |
| resolve-conflict | `draft_resolve_conflict` | 指定冲突编号，保留本机、云端或提交人工合并值 |
| archive | `draft_archive` | 保留操作前版本。默认归档，显式弃用同样可追溯 |
| restart | `draft_restart` | 仅本人对已关闭的准确版本开启下一轮。保留前后快照，迟到的普通保存不能重开 |
| submission-status | `draft_submission_status` | 按原业务操作编号核验，不能由客户端创建回执 |
| file-prepare、file-complete | `draft_file_prepare`、`draft_file_complete` | 仅允许本人向已登记的私有对象路径上传及确认 |

管理员代恢复需要本人生成的授权编号和仍有效的管理权限。管理员调用 `restore` 时带上所有者范围、授权编号、授权版本和基准版本。成功后只返回回执，不能借此读取他人草稿。授权与代恢复均记 A 级审计。

首次保存自动快照。后续每 10 版，或距上次快照已达 5 分钟并发生写入时创建快照。清空已有正文或移除数组内容时，会在写入前保留原版本。同一轮未发送的编辑遇到清空时也会分开排队。发生冲突、处理冲突、归档、恢复和提交同样保留关键版本。

## 发布依赖和本地验证

[合并回归记录](verification/2026-12-29-merged-acceptance.md)列出浏览器故障组合、数据库停搬运和并发测试结果，以及本地验证的限制。

基线为 **266 份既有迁移**，截至 `20261228021000_add_lease_start_month.sql`，含季度主档与恢复保护、模拟登录、行级权限优化和起租年月。本次新增 **9 份**，应用后共 275 份。先核对基线，缺少前置版本时先按原顺序补齐。禁止跳序、单独重放旧迁移或只执行最后一份。

| 顺序 | 新增迁移 | 执行方式 |
| --- | --- | --- |
| 1 | [`20261229011000_audit_outbox_and_identity.sql`](../supabase/migrations/20261229011000_audit_outbox_and_identity.sql) | 事务 |
| 2 | [`20261229011500_audit_logs_indexes_concurrent.sql`](../supabase/migrations/20261229011500_audit_logs_indexes_concurrent.sql) | 非事务，5 条并发建索引语句 |
| 3 | [`20261229012000_workspace_drafts.sql`](../supabase/migrations/20261229012000_workspace_drafts.sql) | 事务 |
| 4 | [`20261229013000_audit_draft_health.sql`](../supabase/migrations/20261229013000_audit_draft_health.sql) | 事务 |
| 5 | [`20261229014000_p0_workspace_editors.sql`](../supabase/migrations/20261229014000_p0_workspace_editors.sql) | 事务 |
| 6 | [`20261229015000_p1_workspace_editors.sql`](../supabase/migrations/20261229015000_p1_workspace_editors.sql) | 分段事务，回填单独执行 |
| 7 | [`20261229015500_p1_pitch_drafts_indexes_concurrent.sql`](../supabase/migrations/20261229015500_p1_pitch_drafts_indexes_concurrent.sql) | 非事务，2 条并发建索引语句 |
| 8 | [`20261229020000_p2_workspace_editors.sql`](../supabase/migrations/20261229020000_p2_workspace_editors.sql) | 事务 |
| 9 | [`20261229021000_lease_start_compatibility.sql`](../supabase/migrations/20261229021000_lease_start_compatibility.sql) | 分段事务，先修订月份校验与重试，再只读复核 |

第 2、7 份的每条 `CREATE INDEX CONCURRENTLY IF NOT EXISTS` 都要独立发送并自动提交，唯一索引同样处理。第 6 份在首个短事务内添加可空列、设置默认值，同时启用行级删除保护和清表保护。提交后再单独执行顶层 `DO`，每 500 行提交。回填期间旧入口无法物理删稿，无草稿账号仍可回滚。两个约束各自先安装 `NOT VALID`、提交，再另开事务验证。每段锁等待上限 75 毫秒。禁止给整个文件或整组迁移加外层事务。

本机演练使用 `psql -X -v ON_ERROR_STOP=1 -f` 逐文件执行。该命令只运行 SQL。正式发布还要逐份核对并登记迁移版本，分段文件的全部步骤成功后才登记该版本。中断后核对 7 个索引的定义及 `pg_index.indisready`、`indisvalid`，同名无效索引不会因 `IF NOT EXISTS` 自动修复。

主线第 266 份 `20261228021000_add_lease_start_month.sql` 已添加起租列、约束和读视图。该历史迁移只执行一次，版本已登记的库禁止重放。尚缺这份迁移的库要先按历史发布顺序处理，原文件涉及成交表结构变更和校验，需单独评估锁等待。第 5 份新增迁移直接支持新旧两种成交提交和原有回执。

第 9 份为向前兼容修复。首段以 `ACCESS SHARE NOWAIT` 保护已安装的表结构，允许普通读写。它核对普通与模拟查询、修订共四处指纹，保留审计隔离，仅在现有修订函数中统一月份格式并拒绝非月初日期。第二段用独立只读事务复核修订、新增、回执触发器和权限。中断后核对状态，完整重试通过再登记版本。

完成 9 份迁移并核对索引及约束后，部署 [`trigger/audit-outbox.ts`](../trigger/audit-outbox.ts) 的投递与压缩任务，再更新接口和网页。仅回退网页时保留数据库结构、历史版本和消费者。

[原生回放](../scripts/verification/unified-replay-pg17.node-test.mjs)用 PG17 自带的 `psql` 执行 266 份历史迁移，再完整执行 9 份新增迁移两遍。每轮检查 7 个索引、两条成交约束、16 个审计触发器、14 张新增表的模拟只读保护，并重跑主线的账号、模拟会话、收件箱、业务和 AI/Pitch 测试。两个回归入口共用[迁移清单](../supabase/tests/workspace-audit/migrations.mjs)，核对基线末号、日期有效性、唯一性与依赖顺序。

`supabase/tests/workspace-audit/run.mjs` 只接受明确标记为一次性的本地 PostgreSQL，要求 Unix 套接字位于临时目录且关闭 TCP。它新建隔离数据库，用合成角色及最小历史结构按上述顺序执行前 8 份新增迁移两次，另检查第 5 份的新旧成交提交与重放。第 9 份依赖完整历史修订函数，由原生回放验证。并发索引逐条独立提交，核对 1,001 条历史提案的批次、标识及物理表文件，另开连接验证回填前旧删除入口执行归档，删除账号不连带删除提案，空账号可回滚。另测已有草稿保护、死信与压缩。这一组专项演练配合原生回放验证故障与锁等待。另从历史迁移加载开发计划、代改和业主物业联动函数，核对回滚、提交、身份与重放。配置 `WORKSPACE_TEST_CHROME` 为本机 Chrome 程序路径时，另测真实浏览器离线重开、账号隔离与双标签冲突、商圈私人草稿跨设备恢复，载入旧版成交后丢失提交回包的结果核验、开发计划 10 万字跨设备恢复，以及带多份本机离线稿的提案画布编辑。前几阶段的浏览器测试将引擎请求转到临时 PostgreSQL，第四阶段的页面请求对照使用受控响应模拟延迟和失败。API 认证边界由路由单元测试另外验证。

- `node supabase/tests/workspace-audit/business-browser-faults.mjs` 使用本机 Chrome 的隔离窗口和合成业务服务。每个测试实际输入并核对正式请求次数和内容。五种存储异常分别配合草稿接口报错或挂起，另测仅云端故障和本机写入中途耗尽配额。草稿引擎发现本机不可用时可主动跳过云端读取。
- `node supabase/tests/workspace-audit/pitch-faults.mjs` 验证提案首屏、后续各页生成与继续编辑。两个浏览器套件均拦截外部请求，使用本机 `WORKSPACE_TEST_CHROME` 指定的浏览器。
- `node supabase/tests/workspace-audit/run.mjs --burst` 用 6 个写入连接、3 个消费者验证 9,000 条业务写入。分别覆盖发件箱锁住、两个审计目标均锁住、恢复投递时遇到一条损坏记录。
- `node supabase/tests/workspace-audit/run.mjs --hour-outage` 保持消费者停止一小时，核对期间的业务提交、队列积压与恢复后按事件编号去重。主线起租视图、历史搜索、旧版请求、版本回执和第 9 份的修订补丁另由 `supabase/tests/phase0-foundations/leaseStart.mjs` 在独立 PostgreSQL 环境验证。

[下载审计](audit-identity.md)的 3 秒上限仅覆盖受保护下载链接或文件响应放行前的审计等待。文件准备、权限检查与实际下载耗时另计。

复测登录浏览时，脚本挂载实际页面访问组件，使用合成会话和受控响应。暂停审计回执直至首屏可见，分别核对审计和草稿请求。要做组件级前后对照，在已配置本机 Chrome 的隔离副本中执行 `node supabase/tests/workspace-audit/p2-browser.mjs --baseline <改动前的源码目录>`。两侧使用相同依赖和受控业务响应。再加 `--candidate-first` 交换顺序，分别核对请求、首次内容绘制和主线程长任务。不要将生产环境配置或个人浏览器资料放入测试副本。

在相同的一次性本机数据库及 Chrome 条件下执行 `npm run draft:incidents`，逐条核对 20 项事故场景。缺少必需用例、浏览器证据或数据库断言时不得判为通过。

文件清单、实测范围与限制见[第二阶段验收记录](verification/p0-workspace-drafts.md)、[第三阶段验收记录](verification/p1-workspace-drafts.md)和[第四阶段与最终验收](verification/p2-and-final-acceptance.md)。

## 第一阶段文件清单

### 新增 43 个文件

- `docs/workspace-drafts.md`
- `src/app/api/drafts/[action]/route.test.ts`
- `src/app/api/drafts/[action]/route.ts`
- `src/components/admin/AuditLogRecord.batch.test.tsx`
- `src/components/drafts/DraftCenter.tsx`
- `src/components/drafts/DraftConflictDialog.tsx`
- `src/components/drafts/DraftRecoveryDialog.tsx`
- `src/components/drafts/DraftSaveStatus.tsx`
- `src/components/drafts/DraftVersionHistory.tsx`
- `src/components/drafts/Drafts.module.css`
- `src/components/drafts/Drafts.test.tsx`
- `src/hooks/__tests__/useCloudDraft.test.tsx`
- `src/hooks/useCloudDraft.ts`
- `src/hooks/useDraftAttachments.ts`
- `src/hooks/useDraftRecovery.ts`
- `src/lib/audit/__tests__/batches.test.ts`
- `src/lib/audit/__tests__/nonblocking.test.ts`
- `src/lib/audit/batches.ts`
- `src/lib/drafts/__tests__/security.test.ts`
- `src/lib/drafts/__tests__/syncEngine.test.ts`
- `src/lib/drafts/api.ts`
- `src/lib/drafts/attachments.ts`
- `src/lib/drafts/conflictResolver.ts`
- `src/lib/drafts/crossTab.ts`
- `src/lib/drafts/health.ts`
- `src/lib/drafts/identity.ts`
- `src/lib/drafts/lifecycle.ts`
- `src/lib/drafts/localStore.ts`
- `src/lib/drafts/outbox.ts`
- `src/lib/drafts/registry.ts`
- `src/lib/drafts/security.ts`
- `src/lib/drafts/submission.ts`
- `src/lib/drafts/syncEngine.ts`
- `src/lib/drafts/types.ts`
- `src/lib/drafts/validation.ts`
- `src/utils/__tests__/auditInitialization.test.ts`
- `supabase/migrations/20261229011000_audit_outbox_and_identity.sql`
- `supabase/migrations/20261229012000_workspace_drafts.sql`
- `supabase/migrations/20261229013000_audit_draft_health.sql`
- `supabase/tests/workspace-audit/browser.mjs`
- `supabase/tests/workspace-audit/fixture.sql`
- `supabase/tests/workspace-audit/run.mjs`
- `trigger/audit-outbox.ts`

### 修改 32 个文件

- `CHANGELOG.md`
- `docs/audit-identity.md`
- `scripts/audit-coverage-policy.mjs`
- `scripts/audit-coverage-policy.node-test.mjs`
- `scripts/check-audit-coverage.mjs`
- `src/app/api/admin/audit/export/__tests__/route.test.ts`
- `src/app/api/admin/audit/export/route.ts`
- `src/app/api/audit-events/route.ts`
- `src/app/api/intelligence/pitch/v2/export/route.test.ts`
- `src/app/api/research/ai/[id]/route.ts`
- `src/app/api/v2/ai/routes.test.ts`
- `src/app/update/components/QuarterlyUpdateWorkspace.tsx`
- `src/components/PageViewTracker.tsx`
- `src/components/admin/AuditHealthPanel.tsx`
- `src/components/admin/AuditLogPage.module.css`
- `src/components/admin/AuditLogPage.tsx`
- `src/components/admin/AuditLogRecord.tsx`
- `src/components/admin/useAuditHealth.ts`
- `src/features/colliers-ai/server/http.ts`
- `src/lib/audit/__tests__/query.test.ts`
- `src/lib/audit/coreEvents.ts`
- `src/lib/audit/query.ts`
- `src/lib/pitch-v2/http.ts`
- `src/services/__tests__/supabaseAuditFetch.test.ts`
- `src/services/auditService.ts`
- `src/services/supabaseAuditFetch.ts`
- `src/utils/__tests__/auditSanitizer.test.ts`
- `src/utils/audit.ts`
- `src/utils/auditActor.ts`
- `src/utils/auditPolicy.ts`
- `src/utils/auditRegistry.ts`
- `src/utils/auditSanitizer.ts`
