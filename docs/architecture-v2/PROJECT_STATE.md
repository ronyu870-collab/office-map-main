# V2 工程状态

## 2026-12-03 · 合并复核后的本地业务验收

业务分支 `codex/v2-ai-kb-rollout` 基于 `d79e6201`。生产构建与 AI 第一阶段 10/10 通过。两批修复后，知识库固定题库曾降到 18/20，漏掉汇泽大厦押金与澄园午餐配套。连续中文问句按相邻汉字对补充关键词匹配，要求多个不同字对命中，并保留既有向量门槛。隔离 PG17 的固定合成题库 20/20 排第一，无关问题返回空结果，原件回查 6/6，权限、撤权与换版等五组检查全部通过。本轮使用确定性本地向量器。

首页 2/2、AI 转交 Pitch 及原生 PPTX 导出 2/2、日报与灰度回退 3/3 通过。日报本轮跳过 Promptfoo。真实浏览器留存 10 个页面状态的 2560、1920、1440、390 像素截图。已同步修复 2560 宽屏新会话页示例与输入框间距过远问题，四档复验（2560/1920/1440/390）全部通过，手机端提案核对保留来源与确认操作。付费模型、获准真实业务资料、生产灰度及客户提案样稿质量仍待验收。

## 2026-12-03 · 对齐 main #357

`codex/v2-ai-kb-rollout` 的工作区已对齐 `origin/main`（`7f5679f5`）。保留 main 的选址候选同步、研报引用、成交恢复及跨页续签，并接上 V2 的首页灰度、地图选区、混合知识库、AI 证据转交和 Pitch 原生 PPTX 导出。

- `package-lock.json` 沿用包含 V2 增量的锁文件，核对了两边的依赖解析与合并后的清单。`HomeQuery.tsx` 同时保留旧会话恢复保护与 V2 分流。`PitchHandoffLink.tsx` 保留项目及子集参数、研报引用文案和 V2 自定义文案。`HandoffReview.tsx` 同时解析楼宇对比、研报视图和 AI 证据，并保留受限来源提示。两个 Pitch `protocol.ts` 保留候选同步约束、研报视图校验和来源自带期间保护。
- 核查了 `package.json`、`SessionProvider.tsx`、Pitch `business/adapter.ts` 与 `workspace/handoff.ts`、`verify.yml`、`ci-scope.mjs` 及查询 `capabilities.ts`。保留公开研报续读和 V2 草稿清理、对比与研报快照、AI 证据重验，以及旧版与 V2 的 CI 分流和账号灰度字段。
- `npm run typecheck` 0 错误。Vitest `run src/features/colliers-ai src/app/ai src/app/api/v2/ai src/lib/shared-intelligence src/lib/business-core src/components/home/__tests__ src/components/pitch src/lib/pitch` 通过 117 文件、943 项（经 `startVitest` 禁用环境文件加载）。`npx --no-install eslint <5 个手解 TS/TSX 文件>` 0 错误、0 警告。`git diff HEAD --check` 通过，311 个变更文本文件无冲突标记。`npm ci --dry-run --offline --ignore-scripts --no-audit --no-fund` 通过。CI 分流局部断言通过 4 个场景，另核对了 2 个工作流输出。
- 合并文件已落盘，待宿主机暂存与提交。本次未跑真库 E2E 或生产构建。

基线 `760383f8`，工作分支 `codex/v2-stage1-core-ai`。

`IMPLEMENTED` 表示实现已落盘。只有指定检查通过且实测结果可查，才标记对应范围 `VERIFIED`。

| 批次 | 实现 | 本地验证 | 交付范围 |
| --- | --- | --- | --- |
| A | VERIFIED | 已通过 Batch A 指定本地检查 | 台账、Business Core、Evidence、模型角色与预算接口 |
| B | VERIFIED | 已通过类型、定向单测 52 项、定向 Lint、构建与 1280/390 浏览器抽检 | 原生 AI SDK、12 个权威工具、三层记忆、`/api/v2/ai` 后端及独立 `/ai` 工作区 |
| C | VERIFIED（本地全栈） | 宿主机 PG17 + PostgREST + Next.js + Chrome 10/10 全栈通过（公网付费模型实测待接入模型密钥后复跑） | Colliers AI 全链路回归、12 工具覆盖、数据隔离、Excel 导出、实时撤权、取消幂等与手机端验收 |

阶段 3 本地采用 Pitch Studio 原生导出，已完成研究转交与独立提案验收。Presenton 接入暂缓。阶段 4 已完成本地日报、权限回归和灰度回滚演练；旧入口仍有在用调用方。生产、付费模型和生产内网 BGE-M3 向量端点由对应环境登记。

## Batch A 实测

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npx vitest run src/lib/business-core src/lib/shared-intelligence` | 5 文件，18 项通过 |
| `npx vitest run src/lib/intelligence src/lib/pitch` | 134 文件，1,404 项通过 |
| `npm run lint` | 0 错误，967 项既有警告，改动文件无警告 |
| `npm run verify` | 通过。审计、类型、Lint、全量测试（510 文件，4,031 项）及 Next.js 生产构建 |

季度与授权读场景使用合成快照，已覆盖允许和拒绝。数据库联调及付费路由调用未实测。

## Batch B 实测

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npx vitest run src/features/colliers-ai src/app/api/v2/ai src/lib/business-core src/lib/shared-intelligence` | 8 文件，48 项通过 |
| `npx vitest run src/lib/intelligence/lease/research.test.ts` | 11 项通过 |
| `npm run lint -- <本次 TypeScript 改动范围>` | 0 错误，0 警告 |
| `npm run build` | Next.js 16.2.12 生产构建通过，生成全部 V2 路由 |


- AI SDK 7 原生 UI Message Stream 使用 MockLanguageModelV3 验证多步工具、取消与供应商故障。另以合成 HTTP 响应验证官方兼容供应商适配的预算预留及结算。
- V2 会话在现有私有 Storage 桶内使用独立加密路径，按账号及当前权限重验。传给外部模型的工具输出遵循 Evidence 数据分级。成交明细与销控通过获权 UI 数据直接交付。
- 沙箱禁止 PostgreSQL 17 创建共享内存，Docker 套接字亦不可访问。真实 Auth、Storage、数据库与付费模型由宿主机联调及阶段整体验收覆盖。
- 使用 SDK 客户端时先创建或恢复会话，将服务端会话 UUID 用作会话 ID。聊天支持单条用户消息或 SDK 的 messages 数组，导出使用会话 ID 与工具返回的 Evidence 引用。

## Batch B 前端实测

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npx vitest run src/features/colliers-ai src/app/ai src/app/api/v2/ai` | 5 文件，41 项通过 |
| `npm run lint -- src/app/ai/*.tsx src/features/colliers-ai/client/*.ts src/features/colliers-ai/client/*.tsx` | 0 错误，0 警告 |
| `npm run build` | Next.js 16.2.12 生产构建通过，产出静态 `/ai` 和 5 个 V2 API 路由 |

- `/ai` 已实现准入、多轮流式问答、停止与重试、会话恢复和删除、结构化表格、趋势图、Evidence 展开及授权 Excel 下载。会话列表按服务端返回的创建时间标识。桌面使用可收起侧栏，手机使用会话抽屉，画布与正文沿用柔灰令牌和统一的两档字号。
- 采用合成 API 响应和官方 UI Message Stream 验证交互，图表缩放回调用替身验证，手机抽屉使用模拟窄屏。真实模型 + 真实 Supabase 数据库端到端联调待 `.env.local` 补齐后执行，覆盖真实 Auth、私有会话存储、权限撤回、正式季度覆盖、受限工具交付与 Excel 文件。

### Batch B 前端审查修复（2026-12-02）

- SSE `finish` 仅代表生成完成。聊天在会话写入及审计完成后发送 `data-turn-persisted`，客户端核对会话与消息 ID 后清除草稿。中断或写入状态不明时先查历史，重复请求沿用原 ID。只有服务端明确证明原轮未写入时，重试才使用新 ID。
- 草稿按登录身份、登录会话及对话槽位保存在 `sessionStorage`。失效会话的草稿仍可查阅，选择新示例重置重试关联，中文输入法确认候选词时保留输入。模型暂停时历史仍可查看和删除。
- 表格直接呈现受控不披露、未核验与冲突。统计限制紧邻结果，空置率折线复用 0–100% 纵轴。V2 页面、模块、API 和浏览器脚本均触发独立定向 AI 浏览器检查。

| 命令 | 最新结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npx vitest run src/features/colliers-ai src/app/ai src/app/api/v2/ai` | 5 文件，52 项通过，覆盖并发重试、落盘回执、草稿隔离、中文输入法与模型暂停 |
| `node --test --test-name-pattern='V2 AI browser scope' scripts/verification/ci-scope.node-test.mjs` | 1 项通过，纯路径分类用例 |
| `npm run lint -- <本次 TS、TSX、MJS 文件>` | 0 错误，0 警告 |
| `npm run build` | Next.js 16.2.12 生产构建通过，包含 `/ai` 及 V2 API 路由 |
| `node scripts/verification/colliers-ai-v2-browser.mjs http://127.0.0.1:3210` | 宿主机已通过（1280×800 与 390×844），已人工抽查 3 张截图（桌面、手机、手机抽屉） |

浏览器脚本复用 `PERF_PLAYWRIGHT_MODULE` 与 `PERF_BROWSER_CHANNEL`。在可启动生产构建本地端口的环境，将 `COLLIERS_AI_V2_PREVIEW_DIR` 设为 `/tmp/colliers-ai-v2-preview` 即可输出三张截图。

## Batch C 宿主机全栈实测（2026-12-02）

在宿主机通过 `node scripts/verification/colliers-ai-v2-e2e.mjs` 实跑完成，使用一次性本地 PostgreSQL 17.11、PostgREST、私有加密 Storage 兼容网关、Next.js 16.2.12 生产构建（`buildId: YG2BrKejVoROp1LPGF2ld`）及 Chrome 158 真实浏览器（模型层走真实 SDK HTTP SSE 协议的本地兼容协议端；公网付费 DeepSeek 实测可通过同一脚本传 `COLLIERS_AI_V2_LIVE_MODEL=1` 与 `DEEPSEEK_API_KEY` 复跑）：

| 实测项 | 结果 |
| --- | --- |
| 10 项全栈端到端场景（灰度关闭、真实数据库越权拦截、楼宇排名与基础问答、市场对比/空置率 0–100% 图表/Q3 覆盖、数据分级隔离与限制外显、Evidence 与真实 `.xlsx` 导出解析及防篡改拒绝、三层记忆与实时撤权、模型暂停与预算超限、取消与断线重试幂等、390×844 手机端完整能力） | **10/10 全部通过**（总耗时约 5.5s） |
| 商业地产业务工具真实执行覆盖 | **12/12 全部覆盖**（`resolve_entities`、`search_buildings`、`get_building_profile`、`rank_buildings`、`query_market_metrics`、`query_market_trend`、`check_period_coverage`、`query_transaction_summary`、`query_transaction_records`、`query_inventory`、`query_floor_info`、`get_building_assets`） |
| 敏感数据外发隔离扫描 | 扫描 25 次模型请求、11 次受控工具回复，6 个受控工具 100% 脱敏，**违例 0 次** |
| 浏览器与运行错误 | 控制台错误 0、页面异常 0、网关/模型异常 0、清理残留 0 |
| 真实浏览器回归新发现并修复 | 修复 `ColliersAiWorkspace.tsx` 停止/发送按钮同位复用导致点击「停止」误触发表单重发 `409 CONFLICT` 的浏览器缺陷，已重新通过 52 项定向单测、Lint、生产构建与 10/10 全栈复跑 |

说明：本次本地 `.env.local` 已通过项目 Vercel CLI 拉取开发环境变量，但其中不含外部付费模型密钥，故公网真实付费模型实测标注为“待接入模型密钥/灰度环境后补跑”，未计入已实测范围。

### 阶段 1 终审修复

- 按原消息 ID 重试时，服务端先核验本人审计终态，再回读最新会话。已取消或有未写入凭据的失败轮次得到固定的替代 ID，多端重试继续共用同一审计幂等边界。仍在运行、已保存或写入状态不明的轮次无替代 ID。全栈场景 9 新增停止后一次点击、原样重试并落盘的断言。
- 仅内部草稿写入浏览器会话存储。机密和受限草稿留在当前页面内存。登录变化、登出和访问失效清理持久化草稿，失效对话的追问在当前页面仍可读取。新建会话会取消自动恢复，重选同一示例保留待确认 ID。
- V2 定向浏览器和离线全栈检查复用 CI 的 PG17、PostgREST 与 Chromium。改动直接复用的图表、呈现及共享业务模块也会触发检查。显式启用付费 DeepSeek 时，缺失或格式无效的密钥在启动夹具前报错。

| 校验 | 本轮结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npx vitest run src/features/colliers-ai src/app/ai src/app/api/v2/ai` | 5 文件，64 项通过 |
| `node --test` 定向运行 `ci-scope.node-test.mjs` | 5 个只读用例通过。其余用例会在夹具仓库执行 Git 写操作，按本轮禁令未运行 |
| 两份 V2 脚本 `node --check` 与工作流 YAML 解析 | 通过 |
| `npm run lint -- <本次 TS、TSX、MJS 文件>` | 0 错误。`SessionProvider` 有 1 项既有效果内状态更新警告 |
| `npm run build` | 通过。显式使用合成公开 Supabase 配置构建，供宿主机离线脚本接管网络 |
| `node scripts/verification/colliers-ai-v2-e2e.mjs` | 宿主机已复跑通过（`buildId: nwCz2K2J55ffMsnv0gkXr`）：10/10 场景全过（含取消后原样一次点击重试成功）、12/12 工具全覆、26 次外发请求扫描 0 敏感违例、控制台/页面/网关/清理错误全为 0；另验证 `COLLIERS_AI_V2_LIVE_MODEL=1` 缺密钥直接报错不回退 |

## 阶段 2 · Supabase 混合知识库实测（2026-12-02）

工作分支 `codex/v2-stage1-core-ai`（纯本地工作区，未推送、未提审）。已完成批次 2A（pgvector 混合检索迁移与共享知识库内核）、批次 2B（Colliers AI 扩至 14 个工具、无缓存审计原件代理 `/api/v2/ai/knowledge/document`、`/ai` 简约引用呈现、授权索引同步入口 `npm run knowledge:sync`）与 GPT 6.2 Astra 终审全部 12 项问题修复（4 项 P1 + 8 项 P2）：

| 验证项 | 实测结果 |
| --- | --- |
| `npm run typecheck`、定向 `lint`、YAML 与脚本语法、合成配置 `npm run build` | 全部通过 |
| 定向 `vitest run`（知识库内核 + Colliers AI 后端/前端/API + 旧版知识库兼容） | **118/118 全部通过**（另有 CI 范围测试 2/2 通过） |
| 宿主机阶段 1 回归 `node scripts/verification/colliers-ai-v2-e2e.mjs` | **10/10 场景全过**，12/12 工具全覆，0 敏感违例，0 错误 |
| 宿主机阶段 2 全栈 `node scripts/verification/colliers-ai-v2-knowledge-e2e.mjs`（PG17.11 + `pgvector 0.8.7` + `pg_trgm 1.6` + PostgREST + Next.js + Chrome 158） | **5/5 门槛全过**：固定 20 题原件 Top-5 命中 **20/20（100%）**；引用版本/定位与原件代理回查 **100%**；跨账号/楼宇/子市场/文档与 4 类实时撤权及版本漂移召回全为 **0**；私有摘录外发违例 **0**；桌面 1280px 与手机 390px 抽看通过，控制台/页面/网关/模型/清理错误全为 **0** |

说明：本地真库实测使用真实 `pgvector 0.8.7` 扩展与确定性本地 1024 维向量器（未接入生产内网 BGE-M3 端点或公网付费模型密钥）；接入生产内网 BGE-M3 服务与付费模型密钥后可复用同一验收脚本与同步命令补跑实测。

<a id="local-bge-acceptance"></a>
### 阶段 2 补验 · 顾问检索原件（2026-12-03）

沿用原 20 题和权限设置，共 8 份合成原件，每题有 6 份获权候选。PDF、Word 和 Excel 原件通过已有解析器切片，索引和查询均使用相同模型。两次独立建库，运行相同混合排序、引用回查、撤权和浏览器用例。

| 检索向量 | 原件 Top-1 | Top-3 | Top-5（门槛 18/20） | 纯关键词 Top-5 漏掉后找回 | 原件回查 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 原确定性 1024 维基线 | 19/20 | 20/20 | 20/20 | 2 题 | 6/6 |
| 真实 BGE-M3，本机 ONNX INT8 | 20/20 | 20/20 | 20/20 | 2 题 | 6/6 |

两道纯英文题分别查净高和免租期。真实模型处理 131 条索引及检索输入（含复验），运行应用已有的 HTTPS 向量适配器、PG17/pgvector 和 Next.js 生产构建。两次各通过 5/5 组检查，包含跨账号与业务范围隔离、四类撤权及换版、原件版本与 PDF 页码／Word 段落／Excel 工作表行定位、私有摘录零披露给聊天模型，以及桌面和手机 Chrome。聊天端返回固定的工具调用与回答。生产内网端点、真实业务语料上的检索质量、付费聊天模型的问答仍待验证。

**本地复验**　准备本套原有 PG17、PostgREST、Chrome、Playwright 和 Next.js 构建。下载固定版本 `4de13258303883538bd53b696b452bf8099f0858` 下的 `onnx/model_int8.onnx` 与 `tokenizer.json`，以原文件名放在同一目录；验收入口校验两者 SHA-256。实测使用 Python 3.13、ONNX Runtime 1.32.0、tokenizers 0.23.3、NumPy 2.5.5 及 OpenSSL。推理只监听本机回环地址，临时证书随运行清理。[公开权重](https://huggingface.co/Xenova/bge-m3/tree/4de13258303883538bd53b696b452bf8099f0858)

```sh
node scripts/verification/colliers-ai-v2-knowledge-e2e.mjs
python3 scripts/verification/bge-m3-local.py /path/to/verified-model
```

<a id="presenton-3a"></a>
## 阶段 3A · Presenton 导出验证（2026-12-02）

**0/3 通过，沿用现有 Pitch 原生导出。** 三份内部预演稿使用同一内容往返。原稿中的楼宇实照和参数表、北京季报趋势图、CBD 五栋楼选址对比均有真实业务原件可对照。

| 样稿 | 页数 | 原生表（原稿 → 导出） | 原生图表（原稿 → 导出） | 受影响页 |
| --- | ---: | ---: | ---: | --- |
| 北京写字楼季度市场报告 | 15 | 6 → 0 | 3 → 0 | 表 6–11；图 4、5、14 |
| 五矿广场项目推介 | 6 | 2 → 0 | 0 → 0 | 表 2、4 |
| CBD 五栋写字楼选址对比 | 11 | 2 → 0 | 2 → 0 | 表 3、7；图 8、9 |

- 对同一批材料运行官方 `pptx-to-json`、Template V2 固定尺寸渲染组件和 `export` 任务。主线 `3794a5c7` 与发行标签 `electron-v0.9.12-beta`（`93b9dcf9`）配合开源 `export-core 1.0.51`，两次实导的逐页判定一致。处理样稿的进程只准回环联网，浏览器确认照片加载、图表已绘制。
- 导入仍识别出全部表和图，但 5 张图的分类已变成 `Value 1…`。例如季度序列 `2025 Q4 / 2026 Q1 / 2026 Q2` 消失，另外两张图丢失楼宇名。导出件仍有中文原生文本，5 个关联工作簿全部丢失。
- LibreOffice 26.8.3 配项目 Noto Sans SC 独立打开并渲染主线三套导出文件，共 32 页。三份导出稿改标题后重开均可读回。原稿的表格均可改单元格再读回，两份含图原稿均可修改系列数据并在内嵌工作簿中读回新值。
- 使用 Python 3 运行 `python3 scripts/verification/presenton-editability.py 原稿.pptx 导出.pptx --raw-layouts presentation.json`。布局文件来自官方 `pptx-to-json`，可省略。脚本逐页核对中文原生文本、表、图和数据工作簿及分类标签，结构缺失返回 1、输入损坏返回 2。三组原稿自比均通过，三组导出均被检出。另用两个有意损坏的本地副本验证工作簿断链、仅改分类两种情况。
- 已测范围为上述本地组件、真实浏览器与 PPTX。Docker Desktop 在完整镜像拉取前退出。完整容器 HTTP 服务、内网视觉模型认证正式母版，以及阶段 3B 的 Evidence 转交和授权刷新仍待实测。后续候选要用同三稿证明分类正确，并能编辑文本、表、图后重开，再恢复接入。

<a id="native-pitch-stage3"></a>
## 阶段 3 · 研究转交与原生 PPTX（2026-12-03）

通过本地 Next.js 生产构建、隔离 PG17/PostgREST 和 Chrome 验证。模型返回合成工具调用，工具读取临时数据库，权限判断、生成、编辑和 PPTX 写出均走应用原有入口。

- 在 `/ai` 的结果表题旁点击「加入提案」，在 Pitch 核对原表、来源和期间，点击「确认并创建」。地址仅含会话 ID、证据 ID 和摘要。服务端读取该账号保存的工具回执，逐次验权和核对来源版本，按原始结果生成，不扩展查询范围。
- 支持楼宇筛选、排名、季度行情、趋势、租赁成交汇总与明细。市场趋势在原生图和内嵌工作簿中保留季度横轴。私有知识库原文沿用阶段 2 的阅读权限。受限成交页可追加至已有提案、保存和重开；包含受限页的整稿按原有披露规则拒绝导出。
- 分别从转交入口和 Pitch 独立入口生成提案，改标题、保存、重开，实取原生 PPTX 并核对保存的标题及原生表格。异账号和篡改摘要的请求被拒绝；仅撤成交导出权后，含成交页的文稿收回，独立市场项目仍可下载。撤销市场权限后，原项目读取、旧预览新建、幂等重放、新导出和历史文件下载全部返回 403，过期预览未创建项目。
- 以 2560×1440、1920×1080、1440×900、390×844 真实截图核对研究结果、来源核对框及受限提示。首轮发现手机页入口与表格隔开、核对框看不到数值，已将入口放到表题旁并默认展开第一项数据。复验确认手机端可在确认前看见数据与披露限制。

| 原样稿副本 | 页 | 原生表 | 原生图／工作簿 | 保存重开时核对的横轴 |
| --- | ---: | ---: | ---: | --- |
| 北京写字楼季度市场报告 | 15 | 6 | 3／3 | 2025 Q4、2026 Q1、2026 Q2；2026F、2027F、2028F |
| 五矿广场 | 6 | 2 | 0／0 | 原稿无图 |
| CBD 五个甲级写字楼选址对比 | 11 | 2 | 2／2 | 五栋候选楼宇名称及顺序 |

每张表修改一个单元格，有数值时优先改数，纯文字矩阵改文字；每个图表系列修改一个数值。用本机 Microsoft PowerPoint 保存、关闭、重开三份修改后的副本，再逐格比较表格、图表缓存、实际引用的工作簿分类和数值范围。32 页全部重开，10 张表保留修改，5 个图表工作簿共 38 个分类／数值单元格与预期一致。原稿摘要未变化。

复验入口为 `node scripts/verification/colliers-ai-v2-e2e.mjs --pitch`，设置 `COLLIERS_PITCH_PREVIEW_DIR` 可保留浏览器截图。文件结构与改数重开自动检查使用 `python3 scripts/verification/pitch-native-roundtrip.py 原稿1.pptx 原稿2.pptx 原稿3.pptx`。类型检查、定向 ESLint、48 项定向测试和本地生产构建通过。改动留在本地 `codex/v2-stage1-core-ai`。

<a id="operations-stage4"></a>
## 阶段 4 · 本地运维与灰度演练（2026-12-03）

| 验收项 | 实测结果 |
| --- | --- |
| 日报 | 使用真实 Trigger.dev SDK 4.9.1 向本机协议端点提交。并发提交同一天使用同一幂等键，次日使用不同键。通过 PG17 和 PostgREST 验证北京时间日界、四类终态各 1 条、平均 1500 毫秒、空日及未来日期。普通用户无法调用日报函数，服务角色也无日报表直读权。 |
| 投递与重试 | OTLP 返回部分拒绝、错误格式、接收后断线，再成功确认。重试的 trace ID、span ID、采集时间和内容完全一致。投递过程中其他并发任务被租约挡住，过期租约可接管；成功后的两次重放均无 HTTP 写入。测试接收端按稳定 ID 记录 1 个对象，库中有 1 份已确认回执。 |
| 按账号灰度 | 9 组服务配置验证默认关闭、指定账号、20% 稳定分组、全量、逐级回退、紧急暂停和恢复。每步读取真实状态与会话接口，无业务权限的账号始终被拒绝，旧接口继续执行登录检查。 |
| 问答和权限 | 官方 Promptfoo 0.126.0 在临时目录执行，网络限制为本机回环。8/8 用例通过，包括未登录、无业务权、名单准入、跨账号会话、基础解释回读、CBD 真库排名及来源、受限汇总、明细拒绝且无业务行。模型传输使用本地合成响应。 |
| 工程检查 | 本地生产构建、TypeScript、定向 ESLint、灰度与路由 58 项单测、SDK 任务注册与端点 2 项单测通过。 |

### 复验与运行

- 准备 Node 24、PG17、PostgREST 和带合成公开 Supabase 地址的生产构建，与阶段 1 本地脚本一致。Promptfoo 独立安装到测试目录即可。令 `OPS_PROMPTFOO_BIN` 指向 0.126.0 的可执行文件，再运行 `npm run ops:verify`。可用 `COLLIERS_AI_V2_E2E_REPORT` 保存仓库内的本地测试结果。验收创建和清理临时数据库及应用实例。
- 灰度参数仅在服务端配置。名单使用 `COLLIERS_AI_V2_ACTOR_IDS`，扩大比例使用 `COLLIERS_AI_V2_ROLLOUT_PERCENT`（1–100 的整数），全量使用 `COLLIERS_AI_V2_ENABLED=true`。退回上一档时恢复上一组服务配置并重启实例；`COLLIERS_AI_V2_PAUSED=true` 优先关闭新请求。正在执行的请求按现有取消或排空流程处理。首页原有查询继续可用。
- 作业入口为 `npm run ops:enqueue -- YYYY-MM-DD`，按北京时间选择已结束的自然日。提交进程读取 `TRIGGER_API_URL` 和 `TRIGGER_SECRET_KEY`。任务工程读取 `TRIGGER_PROJECT_REF`，执行端另配数据库 URL、服务密钥和 `LANGFUSE_BASE_URL`、`LANGFUSE_PUBLIC_KEY`、`LANGFUSE_SECRET_KEY`。日报只读取审计流的终态计数和耗时，统计范围包含共用该审计流的新旧入口。首份投递冻结该日该目的地的快照，未进入审计流的请求不计入。
- 回执按自然日、接收地址和项目公钥区分。相同目标重试复用固定快照与观测 ID。Trigger 的提交幂等键有效期为 7 天；任务耗尽重试后可重放原运行。变更接收项目或轮换公钥前应先核对已交付日期。
- 真实 Trigger 工作节点及 Langfuse 部署的入库、查询与去重仍待对应环境实测，本次仅连接回环协议接收端。首页新会话、旧历史恢复、地图选区和灰度回退已完成本地实测。旧查询及 Pitch 的旧运行时继续保留。详见[首页迁移记录](MIGRATION_MAP.md#home-session-migration)。
