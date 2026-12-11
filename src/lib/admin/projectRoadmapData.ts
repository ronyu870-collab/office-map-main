import 'server-only';

import type { ProjectRoadmapPayload, RoadmapProject, RoadmapStation, ProjectId } from '@/src/types/projectRoadmap';

const roadmapStations = [
  {
    title: '已稳固底座',
    period: '26 年已成型',
    projects: ['building-base', 'lease-base', 'ops-base'],
  },
  {
    title: '当下重心',
    period: '26 Q4 — 27 初',
    projects: ['q4-report', 'annual-report', 'research-center'],
  },
  {
    title: '同步攻坚',
    period: '并行重构 · 次于报告',
    projects: ['pitch-ppt', 'ai-hub'],
  },
  {
    title: '后续规划',
    period: '27 年主线推进',
    projects: ['lead-gen', 'client-archive', 'deal-execution', 'external-intel'],
  },
] as const satisfies readonly RoadmapStation[];

// 进度为阶段估计值。更新时同时核对卡点、推进状态和验收结果。
const projectRoadmap: Record<ProjectId, RoadmapProject> = {
  'building-base': {
    title: '楼宇与市场底盘',
    tone: 'stable',
    status: '已稳固',
    progress: 100,
    keywords: ['市场地图', '季度填报', '叠楼图', '多楼对比'],
    compactKeywords: ['地图', '季填报', '叠楼图', '对比'],
    summary: '统一北京写字楼的供给侧事实，支撑研究、选址和提案。',
    detail: '以存量楼宇主档为共同依据，覆盖地图筛选与完整列表联动、多楼横向对比、叠楼图查询，以及季度租金和空置率的填报与收口核验。',
    links: [
      { label: '市场地图', href: '/map' },
      { label: '季度数据填报', href: '/update' },
    ],
    outputs: ['q4-report', 'annual-report', 'pitch-ppt', 'ai-hub', 'client-archive'],
    steps: [
      {
        label: '楼宇主档', title: '建立存量楼宇主档', status: 'done',
        detail: '统一项目、楼座、地址与常用名称，记录变动和来源。',
        deliverable: '存量楼宇主档',
        acceptance: '从地图点位和完整列表抽查同一楼宇，名称、位置与楼座归属一致。',
      },
      {
        label: '筛选与对比', title: '联动地图筛选、列表与多楼对比', status: 'done',
        detail: '从地图和列表按区位、楼宇条件选楼，并排核对差异。',
        deliverable: '市场地图与对比清单',
        acceptance: '相同筛选下地图与列表对应，加入对比后仍能回查每栋楼的来源。',
      },
      {
        label: '季度收口', title: '按季度核验租金与空置率', status: 'done',
        detail: '核对租金、空置率的季度、单位、样本与缺失项，留存确认数据。',
        deliverable: '季度租金与空置率底表',
        acceptance: '抽查报告指标可回到同季度填报记录，租金单位、空置率口径及覆盖范围一致。',
      },
      {
        label: '叠楼图', title: '按楼宇归集叠楼图', status: 'done',
        detail: '将叠楼图对应到楼座、楼层及原始资料，供选楼和带看核对。',
        deliverable: '可追溯叠楼图',
        acceptance: '从指定楼座能找到对应叠楼图，楼层标识和来源可对照。',
      },
    ],
  },
  'lease-base': {
    title: '租赁成交底盘',
    tone: 'stable',
    status: '已稳固',
    progress: 100,
    keywords: ['实时成交填报', '历史台账', '到期监控'],
    compactKeywords: ['成交填报', '历史台账', '到期监控'],
    summary: '汇集一线成交与租约线索，为研究和到期获客提供需求侧依据。',
    detail: '团队实时填报新成交，按企业或楼宇回查历史台账，并按到期窗口跟进租约。研究可据此提取行业、区域和面积段的成交特征。',
    links: [
      { label: '租赁成交填报', href: '/lease-submission' },
      { label: '到期监控', href: '/lease-submission/expiry' },
    ],
    outputs: ['q4-report', 'annual-report', 'ai-hub', 'lead-gen', 'client-archive'],
    steps: [
      {
        label: '实时填报', title: '实时留存一线成交', status: 'done',
        detail: '录入企业、楼宇、时间、面积及租赁条件，回查提交并核重。',
        deliverable: '一线成交记录',
        acceptance: '新增成交可在台账按企业与楼宇分别查到，关键字段与填报一致。',
      },
      {
        label: '历史台账', title: '归集并回查历史成交', status: 'done',
        detail: '关联企业与楼宇，按期间和范围筛选成交及代表案例。',
        deliverable: '历史成交台账',
        acceptance: '按企业与楼宇检索能命中对应记录，跨期取数时可核对成交日期和样本边界。',
      },
      {
        label: '到期监控', title: '按到期窗口跟进租约', status: 'done',
        detail: '按预计到期窗口归集线索，回查成交日和租期，标记核实状态。',
        deliverable: '预计到期清单',
        acceptance: '每条线索可追溯成交记录，预计到期与已确认到期在使用时可以区分。',
      },
    ],
  },
  'ops-base': {
    title: '资料与运维底座',
    tone: 'stable',
    status: '已稳固',
    progress: 100,
    keywords: ['研究资料库', '数据库维护', '权限与备份'],
    compactKeywords: ['资料库', '数据维护', '权限备份'],
    summary: '让历史资料查得到、后台变更追得回、关键数据可恢复。',
    detail: '研究资料库沉淀百余份历史楼书及市场原件。后台配套数据维护、按角色授权、操作留痕与定期自动加密备份，支撑日常管理和故障恢复。',
    links: [
      { label: '研究资料库', href: '/oss' },
      { label: '数据库管理', href: '/admin?section=database' },
    ],
    outputs: ['building-base', 'lease-base', 'q4-report', 'annual-report', 'ai-hub'],
    steps: [
      {
        label: '资料归档', title: '归档楼书与市场原件', status: 'done',
        detail: '按楼宇、主题和期间归档，保留资料日期与楼座归属。',
        deliverable: '楼书与市场原件库',
        acceptance: '通过楼宇或报告主题可找到对应原件，能辨认资料日期和适用范围。',
      },
      {
        label: '维护与留痕', title: '按权限维护后台资料和数据', status: 'done',
        detail: '按角色分配读写权限，记录执行人、时间与受影响记录。',
        deliverable: '权限清单与操作记录',
        acceptance: '有权人员可完成维护，无权人员无法执行，关键变更能够按执行人回查。',
      },
      {
        label: '备份恢复', title: '保持定期加密备份与恢复能力', status: 'done',
        detail: '定期留存加密备份，在隔离环境抽查恢复后的关键记录。',
        deliverable: '加密备份与恢复记录',
        acceptance: '能找到最近的备份及恢复记录，抽查数据与备份对应。',
      },
    ],
  },
  'q4-report': {
    title: '2026 Q4 季度报告',
    tone: 'priority',
    status: '首要交付',
    progress: 15,
    keywords: ['现状盘点', '观点框架', '各行宏观', '成稿发布'],
    compactKeywords: ['现状盘点', '框架', '宏观', '发布'],
    summary: '回答 2026 年第四季度北京写字楼发生了什么、为什么变化。',
    detail: '以季度租金、空置率、代表成交和一线观察为证据，解释变化最明显的子市场及客群，为年度报告、获客判断和客户提案提供依据。',
    blocker: '尚未正式启动，大纲未定。先盘点现场材料并翻查原报告，标清已经有的证据、缺口和往期口径，再对齐核心观点及各章所需细节。',
    links: [{ label: '北京写字楼季度研究', href: '/quarterly-research/v2' }],
    outputs: ['annual-report', 'research-center', 'lead-gen', 'pitch-ppt'],
    steps: [
      {
        label: '现状盘点', title: '现状盘点', status: 'current',
        detail: '按原报告章节盘点现场材料、数据和图表，标记可复用项与缺口。',
        deliverable: '素材与缺口清单',
        acceptance: '形成素材与缺口清单。每个待补项都标明来源或待访对象、负责人和确认时间。',
      },
      {
        label: '观点框架', title: '核心观点与框架结构', status: 'planned',
        detail: '确定季度主判断和章节问题，逐章对应供需变化及证据。',
        deliverable: '季度观点大纲',
        acceptance: '每条主观点有对应证据或待补项，章节顺序和与全年报告的分工已确认。',
      },
      {
        label: '各行宏观', title: '各行观点与宏观输入', status: 'planned',
        detail: '对照同行季报、宏观数据和一线观察，记录解释分歧。',
        deliverable: '同行观点与宏观摘录',
        acceptance: '引用保留机构、日期、原文出处及适用范围，分歧有对应说明。',
      },
      {
        label: '数据图表', title: '数据收口与图表成稿', status: 'planned',
        detail: '收口租金、空置率和成交样本，完成全市及子市场图表。',
        deliverable: 'Q4 数据底表与定稿图表',
        acceptance: '图表数值可以从确认底表复算，季度、单位、增减方向与正文一致。',
      },
      {
        label: '审定发布', title: '审定上线研究报告中心', status: 'planned',
        detail: '套用季度模板，审定数据与文字，归档定稿和引用后上线。',
        deliverable: 'Q4 发布稿',
        acceptance: '报告中心可打开独立成稿，目录、图表与引用可读可查，定稿与确认件一致。',
      },
    ],
  },
  'annual-report': {
    title: '2026 全年报告',
    tone: 'priority',
    status: '并列重磅',
    progress: 12,
    keywords: ['年度框架', '全年数据', '趋势研判', '成稿发布'],
    compactKeywords: ['年度框架', '数据', '研判', '发布'],
    summary: '独立交付全年市场全景和 2027 年展望。',
    detail: '沿四个季度观察供给、租金、空置及行业成交的变化，识别结构性转折，形成对次年可跟踪的需求和供给判断。',
    blocker: '体量大，与 Q4 报告并列推进。尽早对齐两个项目的共用底表、指标口径与章节分工，把年度篇幅留给跨季变化和次年展望。',
    links: [{ label: '研究报告中心', href: '/research' }],
    outputs: ['q4-report', 'research-center', 'lead-gen', 'pitch-ppt'],
    steps: [
      {
        label: '年度框架', title: '年度框架与 Q4 协同', status: 'current',
        detail: '定年度问题与章节负责人，和季报对齐共用数据及各自重点。',
        deliverable: '年度大纲与分工',
        acceptance: '年度大纲、共用资料清单和章节负责人均确认，两份报告对同一 2026 Q4 指标使用一致来源。',
      },
      {
        label: '四季拉通', title: '四个季度数据拉通沉淀', status: 'planned',
        detail: '对齐四季范围、口径和代表成交，保留修订与口径变化。',
        deliverable: '四季数据底表',
        acceptance: '四季数据可追溯到各期底表，年度指标可复算，跨期可比性变化已记录。',
      },
      {
        label: '行业展望', title: '年度行业动向与 2027 展望', status: 'planned',
        detail: '对照行业扩缩迁、宏观变量、代表成交与未来供应研判次年。',
        deliverable: '2027 展望提纲',
        acceptance: '每条重点判断附有对应证据和下期跟踪指标，历史事实与展望分别呈现。',
      },
      {
        label: '审定发布', title: '套用年度模板审定发布', status: 'planned',
        detail: '套用年度模板，复核与季报共用图文，审定后归档上线。',
        deliverable: '全年发布稿',
        acceptance: '报告中心能分别打开年度稿与 Q4 稿，年度图表、对照期间及引用均可核对。',
      },
    ],
  },
  'research-center': {
    title: '研究报告中心',
    tone: 'priority',
    status: '目录已收口 · 准备后续两稿',
    progress: 75,
    keywords: ['研究目录', '季报对照', '承接两份报告'],
    compactKeywords: ['报告目录', '季报对照', '发布两稿'],
    summary: '统一报告的出版规范和归档路径。',
    detail: '承接季度、年度与企业选址洞察等专题研究，从目录、正文、图表到来源标记建立稳定的阅读秩序，并保留报告期间、发布日期与独立入口。',
    blocker: '研究报告中心已收录季度研究和企业选址洞察，并支持往期季报查阅。下一步用 Q4 与全年报告验证出版模板。',
    links: [{ label: '研究报告中心', href: '/research' }],
    outputs: ['q4-report', 'annual-report', 'ai-hub'],
    steps: [
      {
        label: '视觉规范', title: '统一研究目录与阅读入口', status: 'done',
        detail: '报告按类型归档，支持画廊、列表和往期季报对照。',
        deliverable: '出版视觉规范',
        acceptance: '样稿包含目录、长段落、图表和引用，全文使用同一阅读秩序，规范足以复排下一篇。',
      },
      {
        label: '固定模板', title: '固化季度与年度标准模板', status: 'current',
        detail: '固定两类报告结构、可选章节和图表位置，为跨季分析留空间。',
        deliverable: '季度与年度模板',
        acceptance: '季度稿和年度稿能分别套版，长标题、多图及资料引用都能清楚呈现。',
      },
      {
        label: '阅读体验', title: '打稳桌面投屏与手机阅读', status: 'planned',
        detail: '逐页核对投屏、桌面和手机的目录定位、图表标注与原文入口。',
        deliverable: '跨屏阅读样稿',
        acceptance: '两类读者都能从目录找到目标段落，读清图例与指标并打开所引来源。',
      },
      {
        label: '上架归档', title: '承接 Q4 与全年报告上架', status: 'planned',
        detail: '按类型和期间上架定稿，补齐摘要、发布日期与专题入口。',
        deliverable: '报告与专题索引',
        acceptance: '两份报告可独立访问，专题报告能按主题回查，已发布成稿与确认件对应。',
      },
    ],
  },
  'pitch-ppt': {
    title: '核心方案 PPT',
    tone: 'rework',
    status: '制作与交付已贯通 · 持续精修',
    progress: 80,
    keywords: ['客户提案', '演示制作', '团队范例', '可编辑交付'],
    compactKeywords: ['客户提案', '演示制作', '交付'],
    summary: '把客户需求、选址判断和成本测算串成一份决策提案。',
    detail: '与报告并行推进。承接来自一线和获客的客户线索，按需求、市场、筛选、对比、成本五步给出推荐方案和取舍依据，再交给带看及谈判。',
    blocker: 'Pitch Studio 已支持多场景大纲、逐页复核和客户交付。PPT Studio 已支持从需求和 Markdown 成稿、云端草稿、团队范例及原生图表导出。下一步用真实案例回查跨场景版式和数据一致性。',
    links: [{ label: '客户提案', href: '/intelligence/pitch' }],
    outputs: ['client-archive', 'deal-execution'],
    steps: [
      {
        label: '生成与交付', title: '贯通生成、复核与交付', status: 'done',
        detail: '用真实案例理顺输入、生成、复核与导出，统一标题和图表版式。',
        deliverable: '稳定方案母版',
        acceptance: '同一案例可稳定生成与导出，完整提案图文清楚，关键内容可编辑并回查来源。',
      },
      {
        label: '01 需求', title: '需求分析与场景校准', status: 'current',
        detail: '梳理现办公地、人数及增长，确认面积、预算、区位和搬迁要求。',
        deliverable: '客户需求确认单',
        acceptance: '客户可确认需求清单与优先级，每项硬条件都能用于后续筛选。',
      },
      {
        label: '02 市场', title: '02 市场判断联动', status: 'planned',
        detail: '用当季和子市场的租金、空置及成交指标解释客户的议价空间。',
        deliverable: '客户市场判断页',
        acceptance: '市场结论对应客户诉求，关键数字带期间和来源，能够从底表复核。',
      },
      {
        label: '03 筛选', title: '03 区 → 域 → 楼 → 层筛选', status: 'planned',
        detail: '逐级按区、子市场、楼栋与楼层筛选，记录交付、装修及取舍。',
        deliverable: '候选清单与筛选依据',
        acceptance: '在每个层级可以回看筛选条件、保留方案和被排除方案的原因。',
      },
      {
        label: '04 对比', title: '04 候选选项横向对比', status: 'planned',
        detail: '对比区位、面积、进驻时间与楼况，标出偏好及带看待核项。',
        deliverable: '候选方案对比页',
        acceptance: '所有候选使用同一比较口径，推荐及备选理由能逐项核对，待核项可交给带看。',
      },
      {
        label: '05 测算', title: '05 租金与装修成本测算决策', status: 'planned',
        detail: '比较租金、管理费、免租、递增与装修，区分一次性及经常性支出。',
        deliverable: '租期成本测算表',
        acceptance: '各方案能按相同面积与期间假设复算，可看到关键假设变化对总成本和推荐次序的影响。',
      },
    ],
  },
  'ai-hub': {
    title: 'AI 与知识库中枢',
    tone: 'rework',
    status: '知识检索灰度 · 核对业务质量',
    progress: 60,
    keywords: ['楼宇与研报查询', '企业知识库', '提案联动'],
    compactKeywords: ['查楼与研报', '企业知识库'],
    summary: '从查到可靠资料起步，逐步辅助研究与一线业务。',
    detail: '联通楼宇与成交数据、企业资料原件和已发布研报，先把常用查询答准，再支持报告、提案、获客、带看和谈判的材料整理。',
    blocker: '新版问答与企业混合知识库已支持按账号灰度和回退。继续用现场问题核对楼宇、资料原件及研报检索的准确性，再扩大使用范围。',
    links: [
      { label: 'Colliers AI', href: '/ai' },
      { label: 'AI 管理', href: '/admin?section=ai-management' },
    ],
    outputs: ['q4-report', 'annual-report', 'pitch-ppt', 'lead-gen', 'client-archive', 'deal-execution'],
    steps: [
      {
        label: '检索灰度', title: '企业知识库检索和权限灰度', status: 'done',
        detail: '按楼宇、资料库和研报整理样本，排查错楼、错期、漏原件与无据回答。',
        deliverable: '三类查询样本与错因清单',
        acceptance: '同一批问题重复提问都能找到对应来源，查不到时能指出缺哪项资料。',
      },
      {
        label: '精准问答', title: '楼宇与研报精准问答', status: 'current',
        detail: '在答案标明楼座、指标期间和报告出处，结合数据与原文供复核。',
        deliverable: '可溯源问答',
        acceptance: '抽样回答的楼宇、数字和期间与来源一致，能打开对应楼宇或研报原文。',
      },
      {
        label: '内容协同', title: '报告与方案内容协同辅助', status: 'planned',
        detail: '按章节和任务归集证据，对齐指标解释，形成可编辑提纲和引用。',
        deliverable: '报告与提案引用资料',
        acceptance: '同一指标在报告与提案中可回溯到同一来源，人工确认后可直接用于对应章节。',
      },
      {
        label: '业务智能体', title: '个人业务工作流智能体', status: 'planned',
        detail: '辅助整理获客、带看与谈判信息，列明依据、待核项及跟进行动。',
        deliverable: '个人业务工作流',
        acceptance: '真实业务案例可连续处理，关键产出有原始依据，正式归档前能人工复核和调整。',
      },
    ],
  },
  'lead-gen': {
    title: '智能获客引擎',
    tone: 'planned',
    status: '规划中',
    progress: 0,
    keywords: ['到期反推', '财报/官网/金融', '客群池与关键人'],
    compactKeywords: ['到期反推', '外源', '客群关键人'],
    summary: '把零散线索整理成可核实、可分派的目标客群。',
    detail: '先用成交和租约的到期窗口梳理续租、搬迁与扩租机会，再以财报、研报、企业官网和金融信号扩展线索。确认需求后交给核心方案 PPT 与客户档案。',
    blocker: '尚无系统化获客工具，线索依赖个人经验。先跑通内源反推与跟进复核，等 AI 查证稳定后再接入外源信息。',
    links: [
      { label: '到期监控', href: '/lease-submission/expiry' },
      { label: '客户提案', href: '/intelligence/pitch' },
    ],
    outputs: ['pitch-ppt', 'client-archive'],
    steps: [
      {
        label: '内源反推', title: '内源：租约到期与历史成交反推', status: 'planned',
        detail: '按到期窗口汇总租约，结合历史面积、地点及日期生成跟进建议。',
        deliverable: '预计到期线索表',
        acceptance: '线索逐条回到原成交记录，日期依据可核对，能分配负责人和跟进时间。',
      },
      {
        label: '外源反推', title: '外源：财报、研报、官网与金融信号', status: 'planned',
        detail: '归集扩张、整合及区位变化信号，核查证据与企业空间需求。',
        deliverable: '外源获客线索表',
        acceptance: '每条线索有来源与时间，企业主体准确归并，推测与已确认需求分别记录。',
      },
      {
        label: '客群分级', title: '目标客群池与行业分级', status: 'planned',
        detail: '合并企业线索，按行业、需求窗口和信号强度分级并分派。',
        deliverable: '行业分级客群池',
        acceptance: '同一企业能集中回查各条依据，分级理由、当前状态和下一步动作清楚可见。',
      },
      {
        label: '关键人图谱', title: '客户组织结构与关键人图谱', status: 'planned',
        detail: '核实发起人、选址执行人及审批关系，将确认需求交给提案。',
        deliverable: '关键人图谱与提案交接单',
        acceptance: '权限范围内可回查关键人、角色和核实来源，提案能接续客户需求及沟通结论。',
      },
    ],
  },
  'client-archive': {
    title: '客户与带看档案',
    tone: 'planned',
    status: '规划中',
    progress: 0,
    keywords: ['需求回访', '带看清单拍照', '反哺楼宇标签'],
    compactKeywords: ['需求回访', '带看拍照', '楼宇标签'],
    summary: '连续记录客户需求与现场带看，积累团队可复用的楼宇观察。',
    detail: '从需求、定期回访、路线、照片到跟进动作按客户串起来，把经过核验的楼况体感沉淀成可追溯的楼宇标签。',
    blocker: '需求变化、回访记录、照片和楼况体感散落在聊天记录。先让经纪人用手机完成一场带看的完整留档，再把复核后的公共观察同步回楼宇底盘。',
    links: [
      { label: '市场地图', href: '/map' },
      { label: '客户提案', href: '/intelligence/pitch' },
    ],
    outputs: ['building-base', 'pitch-ppt', 'deal-execution'],
    steps: [
      {
        label: '需求回访', title: '结构化客户需求卡与回访提醒', status: 'planned',
        detail: '记录面积、预算、区位、搬迁日期及优先级，留存变更与回访安排。',
        deliverable: '客户需求与回访卡',
        acceptance: '接手者能看到最新需求、主要变更、上次沟通结论及下次回访安排。',
      },
      {
        label: '带看清单', title: '标准化带看清单与路线留档', status: 'planned',
        detail: '从提案生成楼宇楼层路线，记录带看时间、到访结果和反馈。',
        deliverable: '标准带看清单',
        acceptance: '从客户档案能回看任一次带看实际经过的楼宇与楼层，未到访和已到访状态明确。',
      },
      {
        label: '手机留痕', title: '手机端内外拍照与观察留痕', status: 'planned',
        detail: '用手机按楼座和楼层拍照，记录日期及电梯、采光、通勤等观察。',
        deliverable: '现场照片与观察记录',
        acceptance: '照片和观察能按客户及楼宇回查，能识别现场日期和位置，私密照片受原权限保护。',
      },
      {
        label: '标签回流', title: '将楼宇信息标签沉淀回底盘', status: 'planned',
        detail: '从现场观察提炼标签，审核楼座、日期、适用范围和共享权限。',
        deliverable: '楼宇观察标签',
        acceptance: '标签可从楼宇卡回查经授权的观察出处，重复或失效标签可复核和更新。',
      },
    ],
  },
  'deal-execution': {
    title: '谈判与交易执行',
    tone: 'planned',
    status: '规划中',
    progress: 0,
    keywords: ['谈判 AI 笔记', '条件对比', '甲方呈报留痕'],
    compactKeywords: ['AI 笔记', '条件对比', '甲方呈报'],
    summary: '把多轮谈判、审批和最终成交串成连续的交易档案。',
    detail: '接续提案和带看记录，比较不同业主与轮次的条件，保存呈报材料和审批结论。成交后把核准条件回流成交底盘，并供行业复盘。',
    blocker: '商务条件、免租和装修谈判及甲方审批分散留存。先按项目与轮次归档，再结合 AI 整理纪要，由负责人核实正式条款后流转。',
    links: [
      { label: '客户提案', href: '/intelligence/pitch' },
      { label: '租赁成交填报', href: '/lease-submission' },
    ],
    outputs: ['lease-base'],
    steps: [
      {
        label: '谈判纪要', title: '多轮谈判记录与 AI 笔记专属归档', status: 'planned',
        detail: '分项目、业主和轮次归档，提取共识、分歧与待办，由经办人复核。',
        deliverable: '分轮谈判纪要',
        acceptance: '可按轮次查到原记录、核对后的纪要和待办归属，区分口头沟通与已确认条件。',
      },
      {
        label: '条款对比', title: '商务条款对比与底线追踪', status: 'planned',
        detail: '比较各轮租金、免租、补贴、管理费及交付，标出让步与授权底线。',
        deliverable: '商务条件对照表',
        acceptance: '能看出任一条款的变动、当前口径和确认依据，底线信息仅对有权人员可见。',
      },
      {
        label: '审批呈报', title: '甲方审批节点与呈报材料留痕', status: 'planned',
        detail: '归档呈报方案、附件、审批意见、退回修改与获批条款。',
        deliverable: '甲方审批档案',
        acceptance: '审批结论可回到对应呈报材料，能辨认待审、退回及已批准状态。',
      },
      {
        label: '成交回流', title: '成交自动回流底盘与行业复盘', status: 'planned',
        detail: '将确认成交及最终条款同步台账，关联档案并提取行业复盘指标。',
        deliverable: '确认成交记录',
        acceptance: '确认成交在台账中仅出现一次，条件可回查获批依据，行业汇总可以复算。',
      },
    ],
  },
  'external-intel': {
    title: '外部情报与数据采集',
    tone: 'planned',
    status: '规划中',
    progress: 0,
    keywords: ['各行观点追踪', '宏观金融情报', '楼宇数据补全'],
    compactKeywords: ['各行观点', '宏观金融', '楼宇补全'],
    summary: '持续收集外部证据，稳定供给研究、知识库与获客。',
    detail: '围绕同行观点、宏观金融、企业经营及楼宇缺失字段建立持续采集和候选审核流程。保留原始来源、时间与适用范围，将审核后的资料按主题分发。',
    blocker: '报告和行业分析每次都要手翻公众号、研报和楼宇资料。优先固定来源目录与审核责任，再按报告、查数和获客的具体需求扩充覆盖。',
    links: [
      { label: '研究资料库', href: '/oss' },
      { label: '市场地图', href: '/map' },
      { label: 'AI 管理', href: '/admin?section=ai-management' },
    ],
    outputs: ['building-base', 'q4-report', 'annual-report', 'ai-hub', 'lead-gen'],
    steps: [
      {
        label: '同行观点', title: '各行近期观点与公众号文章沉淀', status: 'planned',
        detail: '维护机构、公众号与报告目录，按市场、期间和主题归档观点。',
        deliverable: '外部来源目录',
        acceptance: '可按主题查到近期资料，机构、发表日期和原文入口齐全，同一原文只归集一次。',
      },
      {
        label: '宏观金融', title: '宏观趋势、财报与金融信号接入', status: 'planned',
        detail: '整理政策、行业指标及经营信号，记录发布时间、期间和影响范围。',
        deliverable: '市场与企业情报池',
        acceptance: '信息能够回到原始披露，主体及日期清楚，趋势判断与原始事实分别呈现。',
      },
      {
        label: '楼宇补全', title: '楼宇缺失主档外部采集与人工核验', status: 'planned',
        detail: '收集缺失面积、楼座和竣工日期的候选值与来源，人工复核。',
        deliverable: '楼宇待核字段清单',
        acceptance: '候选值可溯源，同名楼宇归属确认，正式主档只接收通过人工核验的内容。',
      },
      {
        label: '主题分发', title: '按主题分发至知识库与研报素材池', status: 'planned',
        detail: '将审核资料按主题分发至知识库、研报与线索池，保留更正路径。',
        deliverable: '研报与知识库素材池',
        acceptance: '各使用入口均能找到适用资料及原文，更正后可追踪使用过该资料的记录。',
      },
    ],
  },
};

export function getProjectRoadmapData(pitchAllowed: boolean): ProjectRoadmapPayload {
  if (pitchAllowed) return { stations: roadmapStations, projects: projectRoadmap };

  const projects = { ...projectRoadmap };
  for (const station of roadmapStations) {
    for (const id of station.projects) {
      const project = projectRoadmap[id];
      projects[id] = { ...project, links: project.links.filter(link => link.href !== '/intelligence/pitch') };
    }
  }

  return { stations: roadmapStations, projects };
}
