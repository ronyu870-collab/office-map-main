# 安全管理员后台导航重组（阶段 1A）

## 导航

| 分组 | 一级栏目 |
| --- | --- |
| 日常管理 | 用户管理、数据库管理、填报管理、资料库管理 |
| 安全与治理 | 审计中心、AI 管理 |
| 产品与运营 | 项目管理、运营与反馈 |

用户管理内设账号管理和用户模拟。数据库管理内设数据表管理、口径核查、显示覆盖和表结构说明。运营与反馈内设用户反馈和首页公告。点击一级栏目默认打开第一个页签。手机抽屉与桌面侧栏使用同一组栏目。

## 旧网址

| 旧入口 | 当前落点 |
| --- | --- |
| `section=impersonate` | `section=users&tab=impersonate` |
| `section=schema` | `section=database&tab=schema` |
| `section=debug` | `section=database&tab=debug` |
| `/admin/display-overrides`、`section=display-overrides` | `section=database&tab=display-overrides` |
| `section=issues` | `section=operations&tab=feedback` |
| `section=notice` | `section=operations&tab=notice` |
| `section=memo`、`section=changelog` | `section=database` |
| `section=logs` | 原地址保留，标题为审计中心 |

更新日志和备忘录退出后台导航，历史表、数据、迁移和备份配置予以保留。显示覆盖复用现有编辑、查询和审计入口。栏目和页签切换共用后台编辑离开保护，公告草稿继续按账号和会话恢复。

## 验证入口

`npm run test` 运行导航兼容、公告草稿及既有组件回归。搜索焦点门禁覆盖显示覆盖移动后的真实控件。定时浏览器回归在 1440px 与 390px 验证导航、旧网址和公告草稿，使用合成会话与隔离响应。
