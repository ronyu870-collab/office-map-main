# Pitch Studio 生产启用记录

日期：2026-11-26。目标数据库：`qhgxougfzzmgqjzzwudf`；应用：Vercel `colliersdata`，域名 [www.colliersdata.com](https://www.colliersdata.com)。本记录补充前六阶段的历史交付状态，不改变内容、身份、数据及披露协议。

## 已完成的数据库变更

用户已明确授权将六阶段合并 main，并继续执行必要生产迁移及功能启用。代码基线为 PR [#315](https://github.com/ronyu870-collab/office-map-main/pull/315)，main `52f1fe5a2858ddeef1a1baeb648a22b502f2ac41`。其应用代码树与已通过完整工程、PG17、真实 Auth／HTTP、浏览器功能及构建验证的集成提交相同。

通过 Supabase 官方 Management API 的 migration endpoint，按顺序原子应用以下七份仓库迁移。API 生成的生产版本号与源码时间戳不同；不能据此删除或重写已成功的历史。

| 源码迁移（`supabase/migrations/`） | 生产版本 | 名称 |
| --- | --- | --- |
| `20261125152942_ai_control_center.sql` | `20261126055657` | ai_control_center |
| `20261125165826_pitch_studio_foundation.sql` | `20261126055658` | pitch_studio_foundation |
| `20261125174626_pitch_studio_render_engine.sql` | `20261126055659` | pitch_studio_render_engine |
| `20261125182357_pitch_studio_material_library.sql` | `20261126055701` | pitch_studio_material_library |
| `20261125192547_pitch_studio_business_templates.sql` | `20261126055702` | pitch_studio_business_templates |
| `20261125201503_pitch_studio_workspace.sql` | `20261126055703` | pitch_studio_workspace |
| `20261126090000_pitch_studio_ai.sql` | `20261126055704` | pitch_studio_ai |

回读确认：25 张 public Pitch 表及 16 张 private Pitch 表均启用 RLS；`pitch-studio-private` 存储桶为私有，文件上限 24 MiB。未向正式素材库填入虚构公司、人员或客户案例。AI 控制中心迁移是共用运行时依赖，执行该迁移不代表启用外部模型。

## 启用范围与应用部署

首次启用时，数据库 `private.pitch_control.enabled` 已开启。仅为提出上线请求的现有管理员账号授予 `colliers-china / 华北 / 北京 / 研究` 的内部检索及生成权限，有效期至 2027-02-24；不新增账号，不改变原员工身份或普通业务数据权限。管理员维护能力来自其现有角色。首次启用未授予对客导出及外部 AI。后续明确授权后的当前状态见下节。

Vercel Production 已添加 `PITCH_STUDIO_ENABLED=true`。开关变更须在新的 Production 构建后生效，不能把环境变量保存等同于上线成功。此记录的 main 合并沿用项目现有 Git 自动部署链路；必须回读实际生产入口及功能结果再对外报告完成。

入口：[/intelligence/pitch](https://www.colliersdata.com/intelligence/pitch)。须使用获权账号正常登录，匿名访问不能读取素材或私人项目。内部导出与对客披露是独立许可，不能以内部上线替代客户材料披露审批。

## 实际检查与限制

生产数据库已验证：本人生成授权允许；伪造 session、跨范围、无授权账号拒绝；对客及外部 AI 未授予；匿名表读取拒绝；service role 不能直接写入业务表，领域 RPC 仅供服务端执行。完整应用执行回归复用上述相同代码版本的隔离环境证据；它不代替生产部署后的在线冒烟检查。

Supabase advisors 比对无新增 ERROR、无新增安全 WARN。新增安全 INFO 为预期的 deny-all／RPC 专用 RLS 表提示；不能添加宽松策略消除提示。性能新增 24 项 `auth_rls_initplan` WARN，以及外键索引和新空表未使用索引的 INFO；目前未据此额外变更生产策略或索引，后续按实际查询性能优化。

- [RLS initplan 建议](https://supabase.com/docs/guides/database/database-linter?lint=0003_auth_rls_initplan)
- [RLS 无策略提示](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy)
- [迁移历史与部署说明](https://supabase.com/docs/guides/deployment/database-migrations)

企业素材库初始为空，需导入、确认并发布真实获权素材。动态模板继续服从已有正式数据和导出权限；地图、Stacking Plan 等未开放能力仍按业务模板目录显示，不因上线而伪造数据。未进行真实付费模型调用，也未向外部模型发送私有材料。

## 后续明确授权：长期权限、对客导出与外部 AI

同日，用户明确授权本人外部 AI、对客导出及长期使用权限。已更新原有账号的原有作用域 grant：`can_client_export=true`、`can_external_ai=true`、`valid_until='infinity'`，并回读确认及记录授权审计。长期有效表示不按固定日期自动到期；账号、会话、作用域和素材仍可撤销。没有扩大其他用户或其他区域的授权。

Pitch AI 已启用现有 DeepSeek 服务端提供方，绑定 `deepseek-flash`，并保持 `fallback=none`、并发 1、自动重试 0、图片理解及 embedding 关闭。当前配置 revision 3：输入上限 12,000 字节；保守 token 预留上限 24,000，输出上限 1,800；单次估算上限 $0.02、批次 $0.25、每日 $1、每月 $10 USD。输入／输出规划上界费率沿用仓库 0.3／1.2 USD 每百万 token，费用估算不是供应商实际账单。

每份外发资料继续要求绑定版本、提供方、模型及有效期的独立处理授权；账号长期有效不会延长资料策略（最多 90 天），也不会将历史私有文件默认授权外传。对客文件仍要求正式发布、允许披露且非测试资产。动态业务数据模板原有内部导出边界保持不变。

已完成的生产验证：

- Vercel Production `dpl_GoTmM6WFXy7GHQocSc62agaxjCa4` 为 READY，源码 main `18fc154d689f9715f6fa12dd6f1adcdd077c0441`；已登录生产工作台实际可进入，服务器保存的两个验证项目可读取。
- 先前内部导出已通过真实生产 HTTP／后台执行器生成和下载两页 PPTX（59,107 字节，SHA-256 `25d1fb126cc177661b4502e475af2bb3737820f468315787f6e282da6898a836`）。文件 ZIP 完整，每页 7 个原生文本节点、4 个形状、0 张图片，中文排版经实际打开渲染检查。
- 本次 18 项生产允许／拒绝检查全部通过，覆盖长期 grant、本人 AI／对客权限、伪造会话、跨区域、内部项目对客拒绝、素材及账号撤权、未发布／已撤回资产、AI 缺失／过期策略及错误模型。撤权测试均在事务内回滚，没有持久改变原素材。
- 新建仅本人可见的真实产品操作说明，内容只描述已验证的自定义图文、保存和 PowerPoint 导出，未编造企业或客户事实。该说明已通过实际布局质量检查、生产领域保存和独立外发策略校验；原内部验证页未被改为对客披露。
- 生产 AI 执行器已实际运行摘要任务，但初次在发送前被 token 预留上限拦截：原 6,000 上限小于系统说明、UTF-8 保守输入上界和输出额度之和。已修正为 24,000，美元限额不变。该次供应商尝试数、预留和费用均为 0。
- 权限变更后重新运行 Supabase security／performance advisors，与首次迁移后基线相比均无新增发现；既有 WARN 仍保留，不表述为零告警。

**仍待完成的线上正向验证**：修正配置后实际供应商响应，以及对客 PPTX 经生产应用生成并下载。浏览器自动连接被审批系统阻止，原因是原生 Chrome 连接可能读取无关私人窗口；专用 Chrome 自动化连接不可用。替代服务端执行方案也被拒绝，因为它需要读取 service role 密钥并使用现有会话 ID 构造上下文。未执行该方案，未提取密钥或模拟会话；不能将权限校验允许、任务启动或本地生成当作上述线上正向验证通过。当前没有新的代码迁移需要重放。

## Pitch Studio 1.1 模板生态正式部署

2026-11-26，用户明确授权合并 PR [#320](https://github.com/ronyu870-collab/office-map-main/pull/320)、执行新增生产迁移及部署，并继续完成外部 AI 与对客导出正向验证。精确 PR head `4d02165691248cc2ef2db5d713013d726b65d96e` 的必需 CI 全部通过：429 个测试文件／3,282 项测试、PG17、真实 Auth／HTTP、桌面／手机及完整全站回归。合并提交为 `fa9d6bb9b12f8fef86f0da240c740f5af517e5de`。

Vercel Production `dpl_HRXPDYhoTcc2oEUDHHaK4jJtVx1S` 已 READY，源码为上述合并提交，已绑定 `www.colliersdata.com` 和 `colliersdata.com`。随后通过 Supabase migration endpoint 仅应用 `20261126083359_pitch_studio_template_ecosystem.sql`，生产版本 `20261126112749`、名称 `pitch_studio_template_ecosystem`。没有重放前六阶段迁移。

生产回读结果：

- 新增 48 种声明式布局，连同原有 12 种渲染布局共 60 种；数据库另保留旧 `text-image/1` 记录，实际注册行数为 61。
- 新增 80 个业务模板配置，现有企业业务配置共 95 个；结合原有 9 项可用动态能力，系统共 104 项可用业务模板。8 套完整提案随兼容代码部署。
- 原有 13 行布局版本及 15 行业务模板的整体摘要与迁移前完全一致。没有写入新的正式企业事实、案例或人员资料。
- 本人原有 grant 仍为 `valid_until='infinity'`，生成、对客导出、外部 AI 均允许；Pitch control 已启用。新迁移未修改这些授权。
- 生产入口 HTTP 200；匿名实际工作台 API 为 HTTP 401。独立验证浏览器未登录时正确转到系统登录页。
- 本次部署近 30 分钟 Vercel error／fatal 日志按请求路径分组未返回记录。该结果仅覆盖检查时的部署和时间窗，不能替代登录后的业务验证。

授权用户可刷新 [/intelligence/pitch](https://www.colliersdata.com/intelligence/pitch)，从“模板中心”或“示例与套装”使用扩展目录。合成示例仍仅供本人内部验证；正式页面依然需要已发布、有效且获权的企业素材，不将示例升级为对客资料。

本轮重新检查了 Supabase security／performance advisors，无 ERROR；仍有既有安全及性能告警，不表述为零告警。安全检查包括 [匿名 security definer](https://supabase.com/docs/guides/database/database-linter?lint=0028_anon_security_definer_function_executable)、[authenticated security definer](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable) 和 [泄漏密码保护](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection) 提示；本次迁移不修改函数、RLS、认证或索引。

**登录后正向验证尚待完成**：新模板在本人会话内生成、保存及实际下载，修正预算后的真实供应商响应，以及对客 PPTX 生成与下载。Chrome 专用连接仍不可用；已打开可用的独立验证浏览器，但它没有本人的登录状态。需要经正常登录取得身份后继续，不提取服务端密钥、不构造或复制现有会话。生产注册成功、授权允许和部署 READY 不冒充这些操作已完成。

## 2026-12-12 云端草稿与团队范例

北京时间 22:53:07，仅应用已获授权的 `20261210234651_pitch_v2_cloud_drafts_and_references.sql`。托管迁移历史中对应唯一版本 `20261212145307`，名称 `pitch_v2_cloud_drafts_and_references`。管理接口负责外层事务，回读的语句与所提交 SQL 逐字一致。后续部署核对名称和内容，不按源码时间戳重放。源文件 SHA-256 为 `6418b8208802023bcbb06b082c491a8f64205a42093637acc8c518e4b7ddeb62`。

- 只读核对了 7 列的 `public.pitch_v2_drafts`、7 列的 `private.pitch_v2_draft_operations` 和扩展至 11 列的 `public.pitch_v2_team_slides`。草稿的所有者、组织和草稿编号共同构成主键，快照限制为 4 MiB。三表均启用 RLS。
- 草稿限本人和当前组织读取，团队范例受组织与访问授权约束。登录角色只能直接查询这两张公开表，不能直接写表。私有回执表不向应用角色开放。匿名和服务角色均无三表直接读写权。
- 本迁移定义的 7 个函数签名和函数体与源码一致。草稿及团队写入由服务端调用，匿名及登录角色不能直接执行。保留旧版四参数团队收藏入口。生产两条业务接口的匿名 GET 均返回 HTTP 401。
- 使用合成身份和本机 PostgreSQL 17 联调客户端、路由、数据库函数和 RLS。验证了重复照片压缩和跨端恢复、版本冲突、幂等回执、范例去标识及跨组织拦截。在隔离库有数据时重放迁移，草稿和范例仍可读取。

本轮仅变更生产数据库。没有推送代码、部署应用或创建付费分支，未执行生产业务写入。生产登录态下的跨设备保存、恢复及团队收藏复用尚待验证。

## 停用与后续维护

紧急停用优先关闭数据库 Pitch control，服务端后续操作会重新验证；应用开关关闭并重建可同时移除导航入口。撤销具体 grant 可停止对应用户后续读取、生成和下载，不删除其历史审计及原件。保留迁移及存储，不通过 DROP TABLE 或删除迁移记录回滚上线。

未来部署应先读取远端迁移历史并按上表识别已应用名称；不可仅按源码时间戳判断七份迁移未运行。扩大账号／区域、对客披露或外部 AI 范围时分别核对相应授权，不默认继承本次内部启用。
