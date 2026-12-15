import { normalizePitchSlideSource, normalizePitchSourceCopy } from './provenance';
import { pitchCopy, type PitchLanguage } from './locale';
import type { PitchDeck } from './types';

const terms = new Map<string, string>([
  ['北京办公室升级选址', 'Beijing Office Selection'],
  ['国际律所 CBD 升级选址', 'Law Firm Office Selection'],
  ['国际律所北京\n办公室升级选址', 'Beijing Office\nSelection'],
  ['2026 年第二季度', 'Q2 2026'], ['2026 年二季度', 'Q2 2026'],
  ['先推进 CBD，用望京校准成本', 'CBD first. Benchmark Wangjing.'],
  ['提案类型', 'Brief'], ['租户选址咨询', 'Selection'], ['对标区位', 'Markets'], ['CBD / 望京', 'CBD / Wangjing'], ['计划迁入', 'Move-in'],
  ['首轮推进正大中心，用望京校准成本', 'Advance CP Center; benchmark Wangjing'],
  ['财富金融中心保留为交付备选', 'Keep FFC as the CBD fallback'],
  ['望京三年成本差', 'Savings'], ['较正大中心', 'vs. CP Center'], ['目标面积', 'Area'], ['月度预算', 'Monthly budget'],
  ['租金及物业费', 'Rent and fees'], ['目标迁入', 'Move-in'], ['倒排交付及装修工期', 'Validate handover and fit-out'],
  ['保留 CBD 客户到访效率', 'Keep client access in the CBD'], ['优先锁定 CBD 交付日，以望京成本差争取装修免租。', 'Secure CBD handover and negotiate fit-out rent relief.'],
  ['用望京报价校准议价目标', 'Use Wangjing as a benchmark'], ['统一折算租金、免租及装修，比较三年总支出。', 'Compare rent, free rent and fit-out over one term.'],
  ['三年总成本对比', '3-year cost'], ['租金物业', 'Rent + fees'], ['装修投入', 'Fit-out'],
  ['同日带看两栋 CBD 楼宇', 'Tour both CBD sites'], ['核对可租面积与访客动线', 'Check space and visitor access'],
  ['索取三栋楼宇书面报价', 'Request written offers'], ['统一起租日与免租口径', 'Align lease and rent-free dates'],
  ['复核装修与进场边界', 'Confirm fit-out scope'], ['核验机电与提前进场', 'Verify building services and early access'],
  ['成本按 1,500 ㎡、36 个月及装修投入测算。', 'Estimate for 1,500 m² and 36 months, including fit-out.'],
  ['正大中心', 'CP Center'], ['财富金融中心', 'FFC'], ['望京浦项中心', 'POSCO Center'], ['望京', 'Wangjing'], ['望京—酒仙桥', 'Wangjing–JXQ'], ['望京-酒仙桥', 'Wangjing–JXQ'],
  ['正大中心优先，望京保留为成本参照', 'Lead with CP Center; retain Wangjing'],
  ['优先验证客户到访与接待动线', 'Verify arrival and reception'], ['CBD 交付备选', 'CBD handover backup'],
  ['交付备选', 'Fallback'], ['为三年总成本提供对照', 'Three-year cost benchmark'], ['成本参照', 'Benchmark'],
  ['CBD · 国贸站', 'CBD · Guomao'], ['CBD · 金台夕照', 'CBD · Jintaixizhao'], ['望京 · 科技园区', 'Wangjing'],
  ['客户到访便利，便于布置独立接待区', 'Easy access and private reception'], ['用交付日倒排装修与进场', 'Plan fit-out from handover'],
  ['维持 CBD 到访效率', 'Retains CBD access'], ['比较现状交付与改造投入', 'Price reuse against refit'],
  ['租赁与装修支出较低', 'Lower rent and fit-out'], ['实测团队通勤及客户到访', 'Test staff and client trips'],
  ['面积', 'Area'], ['日租金', 'Daily rent'], ['物业费', 'Mgmt fee'], ['免租期', 'Rent-free'],
  ['正大中心优先谈交付与免租，望京浦项中心保留为成本参照。', 'Negotiate handover and rent-free at CP Center; use POSCO as the benchmark.'],
  ['租赁条款为测算假设，图片为办公环境参考。', 'Terms are assumptions; images illustrate office settings.'],
  ['以免租和补贴争取压降 105 万元', 'Target RMB 1.05m in savings'],
  ['原方案', 'Original'], ['条款变化', 'Terms change'], ['谈判后', 'After talks'], ['增加免租', 'Free rent'],
  ['装修补贴', 'Allowance'], ['机电改造', 'MEP'], ['谈判目标', 'Target'],
  ['换取额外免租', 'Extend rent-free'], ['在确定提前进场后将装修期计入免租', 'Include fit-out in rent-free'],
  ['锁定装修补贴', 'Secure allowance'], ['在条款中明确补贴金额和支付节点', 'Specify amount and payment dates'],
  ['复核机电差额', 'Check MEP costs'], ['在交付清单中明确业主承担范围', "Agree the landlord's scope in writing"],
  ['谈判情景测算 · 金额为三年总支出', 'Illustrative negotiation · three-year cost'],
  ['正大中心优先验证到访效率', 'Test client access at CP Center'], ['成本偏高', 'Higher cost'], ['成本更优', 'Lower cost'],
  ['适配度低', 'Lower fit'], ['适配度高', 'Better fit'], ['到访适配较低', 'Weaker access'], ['到访适配较高', 'Better access'],
  ['优先正大中心', 'Advance CP Center'], ['重点核实访客动线和总部形象', 'Check the visitor route and arrival'],
  ['保留财富金融中心', 'Retain FFC'], ['保持 CBD 区位并比较交付成本', 'Compare handover costs within the CBD'],
  ['望京作为成本参照', 'Benchmark Wangjing'], ['在客户到访与团队通勤都达标时推进', 'Check client and staff journeys'],
  ['相对定位为本轮候选方案的情景比较', 'Illustrative positions for this shortlist'],
  ['把地铁出站到访路径纳入同日核验', 'Walk the station-to-office routes'],
  ['地铁 10 号线', 'Line 10'], ['地铁 14 号线', 'Line 14'], ['国贸', 'Guomao'], ['金台夕照', 'Jintaixizhao'],
  ['两栋 CBD 楼同日实走', 'Walk both sites'], ['记录地铁出入口、大堂登记和候梯', 'Time access, registration and lifts'],
  ['望京增加高峰通勤测试', 'Peak-hour test'], ['同一时段比较团队到达与客户往返', 'Compare peak journeys'],
  ['近站步行目标', 'Metro walk'], ['高峰通勤目标', 'Commute'], ['路线示意 · 非地理比例 · 时长为核验目标', 'Schematic, not to scale · journey targets'],
  ['先验证相邻楼层能否成片交付', 'Verify contiguous handover'], ['相邻目标范围', 'Floors'], ['合计示意面积', 'Area'],
  ['优先核验', 'Verify'], ['电梯分区与跨层动线', 'Lifts and access'], ['交付窗口', 'Handover'],
  ['等待业主书面确认', 'Confirm in writing'], ['待业主书面确认', 'Confirm in writing'],
  ['楼层、面积及状态为租赁情景示意', 'Floors, areas and statuses are illustrative'],
  ['顾问团队从需求到交付分四步推进', 'Four steps from brief to handover'],
  ['明确需求', 'Agree the brief'], ['对齐面积、预算、交付与客户动线', 'Align space, cost and access'],
  ['筛选核验', 'Validate shortlist'], ['核对可租、通勤与技术条件', 'Check space and commute'],
  ['比价谈判', 'Compare offers'], ['统一测算租金、装修与免租', 'Compare rent, fit-out and incentives'],
  ['推进交付', 'Manage handover'], ['倒排审批、装修与迁入节点', 'Schedule approvals and move'],
  ['办公租赁顾问', 'Leasing'], ['统筹选址', 'Lead'], ['组织带看、方案比价与交付协调', 'Tours, offer comparison and handover'],
  ['项目研究支持', 'Research'], ['复核口径', 'Data review'], ['统一季度行情与租赁测算口径', 'Align market data and lease assumptions'],
  ['交付承诺', 'Commitment'], ['每周更新带看、报价与交付排期', 'Tours, offers, handover weekly'],
  ['预约首轮带看', 'Book a tour'], ['请把带看时段、面积需求与交付窗口发给项目顾问', 'Send dates, area and timing to your advisor'],
  ['团队', 'Team'], ['联系', 'Contact'], ['高力国际 · 北京办公租赁', 'Colliers · Beijing Office Services'], ['通过本项目对接顾问预约', 'Via your project advisor'],
  ['欢迎与顾问团队联系', 'Contact your advisory team'], ['排序依据', 'Ranking criteria'], ['按统一尺度核验成本与空间适配度', 'Compare cost and space fit on one scale'],
  ['交通核验', 'Transit checks'], ['记录地铁出入口、步行路线与高峰通勤', 'Verify exits, walks and peak travel'],
  ['租金与免租', 'Rent and incentives'], ['把租金与免租折算到同一租期', 'Compare rents and incentives on one term'],
  ['交付与装修', 'Handover and fit-out'], ['核对装修投入及业主交付范围', 'Verify fit-out cost and landlord scope'],
  ['进场与递增', 'Access and escalation'], ['确认起租日和各年递增安排', 'Confirm rent start and annual increases'],
  ['逐周同步事项与交付节点', 'Confirm next steps and dates weekly'],
  ['测算租期', 'Lease term'], ['候选楼宇', 'Shortlist'], ['待核实', 'To verify'], ['待确认', 'Pending'],
  ['商圈', 'Submarket'], ['楼宇', 'Building'], ['区位', 'Location'], ['交付条件', 'Handover'], ['租赁成本', 'Lease cost'],
  ['空置率', 'Vacancy'], ['净有效租金', 'Effective rent'], ['可租面积', 'Available area'], ['总面积', 'Total area'],
  ['全市', 'Citywide'], ['高力国际北京甲级写字楼季度研究', 'Colliers Beijing Grade A office research'],
  ['连续比较同一商圈的季度净有效租金，判断报价调整是否持续。', 'Check whether changes in asking rents persist in the same submarket.'],
  ['结合新增供应和净吸纳量，区分交付增加与租户退租的影响。', 'Compare completions with net absorption to separate new supply from tenant exits.'],
  ['对即将到期的租约，同时取得续租和搬迁报价。', 'Get renewal and relocation quotes before the lease expires.'],
  ['租金', 'Rent'], ['空置', 'Vacancy'], ['决策', 'Lease decision'],
  ['续租', 'Renewal'], ['搬迁', 'Relocation'], ['竞品', 'Competition'], ['去化', 'Take-up'],
  ['将原址续租条件与同商圈净有效租金放在同一期比较。', 'Compare renewal terms with effective rents in the same market and quarter.'],
  ['比较可选楼宇的交付条件，将搬迁与装修支出计入预算。', 'Compare handover terms and include moving and fit-out costs.'],
  ['比较同商圈租金变化与空置率，识别报价压力。', 'Compare rent and vacancy changes in the same market to assess pricing pressure.'],
  ['回访未签约客户，区分租金、交付和面积分割的影响。', 'Ask prospects why they declined an offer. Check rent, timing and floor configuration.'],
  ['北京', 'Beijing'], ['金融街', 'Financial Street'], ['中关村', 'Zhongguancun'], ['丽泽', 'Lize'], ['燕莎', 'Lufthansa Area'],
  ['建议', 'Advice'], ['成本构成（万元）', 'Occupancy cost (RMB 10k)'], ['租金与物业费', 'Rent + fees'], ['一次性装修', 'Fit-out'],
  ['来源：高力国际北京写字楼季报，2026 年第二季度', 'Source: Colliers Beijing Office Report, Q2 2026'],
  ['高力国际北京写字楼正式季度统计，按当期有效样本面积加权。', 'Colliers Beijing office data, weighted by valid sample area.'],
  ['先说为什么正大中心进首轮：接待动线和到访效率更贴近律所需求。\n540 万元是同面积、同租期的测算差额；现在先确认交付日与免租起点。', "Lead with CP Center's client arrival and reception. RMB 5.40m is the estimated gap on matched area and lease term. Confirm handover and rent-free start."],
  ['三项条款必须写进同一份报价。确认免租从起租还是进场算，再核实装修补贴何时支付。', 'Ask for all three terms in one offer. Confirm when rent-free starts and when the allowance is paid.'],
  ['20–21 层为测算情景。现场核对电梯分区、楼梯连通和业主能否同时交付。', 'Floors 20–21 are illustrative. Verify lift zoning, stair connections and simultaneous handover.'],
  ["请各业主按同一口径提交书面资料，把已确认事项和待跟进条件分开记录。", "Request matched written offers and record open points separately."],
  ["推进对象", "Shortlist"],
  ["补齐候选楼宇后再安排首轮带看。", "Confirm the shortlist before booking tours."],
  ["空间核验", "Space checks"],
  ["报价核验", "Offer checks"],
  ["让业主按相同租期书面确认租金、物业费、免租、递增及提前进场。", "Request written rent, fees, incentives, escalation and early access on one term."],
  ["正式季度行情待补充", "Market data pending"],
  ["当前缺少获权的市场指标，可先按楼宇条件安排带看。", "Market data is unavailable. Use building information to plan tours."],
  ["补充候选楼宇后可做横向比较。", "Add buildings to compare."],
  ["租赁成本待测算", "Cost estimate pending"],
  ["补充候选楼宇后，可按已确认面积和租期比较成本。", "Add properties to compare costs on the agreed area and term."],
  ["待补充候选楼宇。", "Shortlist pending."],
  ["请补充第二栋楼宇，再比较两处办公空间。", "Add another building to compare."],
  ["请确认精讲楼宇", "Confirm the property"],
  ["当前清单没有这页绑定的楼宇。", "The linked property is missing from the shortlist."],
  ["图示为商圈环境参考。", "Images illustrate the district."],
  ["图库图片为商圈环境参考。", "Images illustrate the district."],
  ["配图为商圈环境参考。", "Images illustrate the district."],
  ["季度总面积", "Quarterly stock"],
  ["楼宇等级", "Building grade"],
  ["甲级", "Grade A"],
  ["超甲级", "Premium Grade A"],
  ["乙级", "Grade B"],
  ["轨道通勤", "Metro access"],
  ["建成年份", "Year completed"],
  ["需求摘要", "Brief"],
  ["测算口径", "Comparison basis"],
  ["测算面积", "Model area"],
  ["所属商圈", "Submarket"],
  ["本轮候选", "Shortlist"],
  ["目标租户画像", "Target occupiers"],
  ["优先锁定同商圈扩租、整合及租约临期客群，聚焦专业服务、金融及科技总部需求。", "Target occupiers expanding, consolidating or approaching expiry, including legal, finance and tech HQs."],
  ["差异化定价与条件", "Pricing and terms"],
  ["对照同商圈竞品净有效租金，按楼层与面积分层设置免租期、递增和交付激励。", "Benchmark effective rent and tailor incentives by floor and area."],
  ["渠道协同与带看转化", "Tours and conversion"],
  ["统一项目核心卖点与楼层销控口径，联动经纪渠道开展定向邀约与带看复盘。", "Align brokers on selling points and availability, then track tours and conversion."],
  ["围绕项目正式季度租金与空置基线，校准招租定价区间与分阶段去化策略。", "Use quarterly rent and vacancy to set pricing and leasing phases."],
  ["租金走势解读", "Rent trends"],
  ["空置率走势解读", "Vacancy trends"],
  ["招租定价参照", "Leasing benchmarks"],
  ["用于报价谈判", "Offer benchmarks"],
  ["关注各商圈空置率高低分化与去化节奏，把握高空置板块的免租议价弹性与业主稳租重点。", "Track vacancy and leasing pace to identify markets with scope for incentives."],
  ["对照核心商圈净有效租金连续季度走势，校准租户预算区间与业主挂牌定价基准。", "Use effective rent trends to calibrate tenant budgets and asking rents."],
  ["以所在商圈正式季度走势为基准，动态校准项目挂牌报价与免租让利幅度。", "Use quarterly comparables to set asking rents and incentives."],
  ["把正式季度趋势作为询价参照，逐楼核对实际报价、免租与交付条件。", "Use market trends as a benchmark and verify offers, incentives and handover."],
  ["净有效租金（元/㎡/月）", "Effective rent (RMB/m²/mo)"],
  ["空置率（%）", "Vacancy (%)"],
  ["空置率走势", "Vacancy trends"],
  ["空置率较低", "Lower vacancy"],
  ["空置率较高", "Higher vacancy"],
  ["租金较高", "Higher rent"],
  ["租金较低", "Lower rent"],
  ["核对议价空间", "Check negotiating room"],
  ["空置率用于辅助判断议价空间，实际可租面积须逐楼核验", "Use vacancy as a guide. Confirm available area with each landlord."],
  ["测算总额", "Estimated total"],
  ["带看", "Tour"],
  ["询价", "Offer"],
  ["进场", "Access"],
  ["安排带看", "Arrange tours"],
  ["对齐可租面积与访客动线。", "Check area and visitor access."],
  ["统一询价", "Request offers"],
  ["书面确认租金、免租和交付条款。", "Confirm rent, incentives and handover in writing."],
  ["倒排进场", "Plan access"],
  ["核对审批、装修与迁入时间。", "Align approvals, fit-out and move-in."],
  ["用同一租期、进场时间与交付标准，核对两栋楼宇。", "Compare buildings on one term, access date and handover standard."],
  ["带看时核对访客动线及可租单元。", "Check visitor routes and availability on tour."],
  ["核对选址优先级", "Confirm selection priorities"],
  ["比较候选楼宇", "Compare candidates"],
  ["明确首轮谈判事项", "Identify negotiation priorities"],
  ["现场核验", "Site verification"],
  ["确认连续可租面积、团队与访客动线，并核对可进场日期。", "Verify contiguous area, staff and client circulation, and early access."],
  ["首轮带看对象", "First-round shortlist"],
  ["租户谈判窗口", "Tenant opportunities"],
  ["高空置商圈议价空间更充足，可优先争取免租期、定制交付与弹性扩租权。", "Test incentives, fit-out and expansion options where vacancy is higher."],
  ["业主稳租与去化", "Retention and take-up"],
  ["以灵活分割、带装修交付与提前续租谈判稳住存量租户，缩短空置周期。", "Offer subdivision, fitted space and early renewals to improve take-up."],
  ["下季核心关注", "Next quarter"],
  ["持续跟踪核心商圈净有效租金见底节奏及新增甲级供应对周边项目的分流。", "Track effective rents and how new Grade A supply affects nearby buildings."],
  ["相对租金得分", "Relative rent score"],
  ["得分=组内最低净有效租金÷本楼净有效租金×100", "Score = lowest effective rent ÷ building effective rent × 100"],
  ["首轮", "First round"],
  ["意向确认", "Offers"],
  ["签约前", "Before signing"],
  ["带看与复尺", "Tours and survey"],
  ["核对可租单元、进出动线和交付范围。", "Check available units, access and handover scope."],
  ["统一询价与比选", "Compare offers"],
  ["向入围业主索取报价、价保时点和交付承诺。", "Get pricing, validity and delivery commitments in writing."],
  ["锁定签约与迁入", "Confirm signing and move-in"],
  ["倒排内部审批、装修进场、验收和切换。", "Schedule approvals, fit-out, acceptance and cutover."],
  ["第 1–2 周", "Weeks 1–2"],
  ["第 3–6 周", "Weeks 3–6"],
  ["持续推进", "Ongoing"],
  ["项目定位与资料梳理", "Position asset"],
  ["锁定目标客群、核心卖点、楼层销控及统一对外报价口径。", "Confirm target occupiers, availability and pricing."],
  ["渠道启动与定向邀约", "Launch outreach"],
  ["联动重点经纪团队发布项目亮点，推进目标行业企业预约带看。", "Brief brokers and arrange targeted tours."],
  ["带看转化与签约去化", "Convert and sign"],
  ["按周复盘客户反馈与竞品动态，灵活调整条件促成意向签约。", "Review feedback and competing offers weekly."],
  ["当季落地", "This quarter"],
  ["未来 1–2 季", "Next 1–2 quarters"],
  ["中长期跟踪", "Ongoing"],
  ["校准租金与预算基准", "Calibrate rent and budget"],
  ["结合最新正式季度数据复核在谈项目的报价区间与议价空间。", "Review current offers against quarterly market data."],
  ["把握续租与搬迁窗口", "Plan renewals and relocations"],
  ["提前启动租约到期评估，对比原址续约与升级搬迁综合成本。", "Compare renewal and relocation ahead of lease expiry."],
  ["关注新增供应与商圈分化", "Monitor market supply"],
  ["持续监测核心与新兴商圈空置变化，动态优化布局策略。", "Track vacancy in established and emerging markets."],
  ["科技企业降本搬迁", "Technology Office Relocation"],
  ["业主大宗招商代理", "Landlord Leasing Mandate"],
  ["北京甲级写字楼季报", "Beijing Grade A Office Brief"],
  ["科技企业\n降本搬迁方案", "Office\nRelocation"],
  ["业主招商\n代理提案", "Leasing\nMandate"],
  ["北京甲级\n写字楼季报", "Office Market\nBeijing"],
  ["先验证望京交付，丽泽作为成本对照", "Verify Wangjing handover. Benchmark Lize."],
  ["先验证望京交付与三年成本", "Verify Wangjing handover and cost"],
  ["丽泽纳入并行询价，CBD 保留为通勤参照", "Seek Lize offers; benchmark CBD access"],
  ["较 CBD 三年节省", "3-year savings"],
  ["搬迁窗口", "Move"],
  ["第 12 周", "Week 12"],
  ["报价与装修为三年租赁测算假设", "Illustrative three-year rent and fit-out"],
  ["望京方案压低三年总支出", "Wangjing lowers three-year cost"],
  ["三年总支出 · 万元", "Three-year cost · RMB 10k"],
  ["三年总支出", "Three-year cost"],
  ["询价先统一交付口径", "Match delivery standards"],
  ["按同一面积、装修和起租时间重算", "Use the same area, fit-out and rent start"],
  ["十二周倒排搬迁与机房切换", "12-week move and IT cutover"],
  ["第 1–3 周", "Weeks 1–3"],
  ["第 4–6 周", "Weeks 4–6"],
  ["第 7–10 周", "Weeks 7–10"],
  ["第 11–12 周", "Weeks 11–12"],
  ["实测双向通勤", "Test commutes"],
  ["带看候选楼，核验网络与用电", "Tour sites; check connectivity and power"],
  ["签约及报审", "Sign and file"],
  ["锁定免租、进场日与工程范围", "Confirm rent-free, access and works"],
  ["联调办公区", "Test systems"],
  ["完成网络、门禁、装修验收", "Accept network, access and fit-out"],
  ["分批切换", "Phase the move"],
  ["先迁测试组，再迁其余团队", "Move the pilot team first"],
  ["确认搬迁窗口", "Move dates"],
  ["请与项目顾问确认网络切换日和搬迁清单", "Confirm the IT cutover and move list with your advisor"],
  ["先释放目标整层，再以在谈客户验证报价", "Launch full floors first; test pricing"],
  ["项目区位", "Location"],
  ["北京 CBD", "Beijing CBD"],
  ["代理范围", "Scope"],
  ["整层及组合", "Full floors"],
  ["用整层交付区别于零散单元", "Differentiate with full-floor space"],
  ["租金门槛高", "Higher rent"],
  ["租金门槛低", "Lower rent"],
  ["交付适配低", "Lower fit"],
  ["交付适配高", "Higher fit"],
  ["标的楼宇", "Subject property"],
  ["同区竞品 A", "Peer A"],
  ["同区竞品 B", "Peer B"],
  ["整层优先触达总部客户", "Target HQs"],
  ["聚焦需要相邻楼层的专业服务机构", "Focus on firms requiring contiguous space"],
  ["零散单元单独比价", "Price units apart"],
  ["区分现状交付与装修复用的成本", "Compare as-is delivery with fit-out reuse"],
  ["资产与竞品为招商策略示意", "Asset and competitors are illustrative"],
  ["结合 CBD 租金与空置确定报价", "Use CBD rent and vacancy to set asks"],
  ["净有效租金 · 元/㎡/月", "Effective rent · RMB/m²/mo"],
  ["空置率 · %", "Vacancy · %"],
  ["统一比较净有效租金", "Match rent basis"],
  ["将免租与租期成本放在同一口径", "Align incentives and total lease cost"],
  ["逐栋核对空置结构", "Verify vacancy"],
  ["区分零散单元与可连片交付的面积", "Separate part floors from contiguous space"],
  ["租金沿用高力国际北京写字楼季报，空置率为情景示意", "Colliers Beijing office rents; vacancy is illustrative"],
  ["四步代理服务从入市走到签约", "Four steps from launch to signing"],
  ["核验资产", "Verify the asset"],
  ["逐层复核可租面积与交付条件", "Check space and handover by floor"],
  ["建立租户名单", "Tenant list"],
  ["按行业、面积和交付日期筛选", "Screen sector, area and dates"],
  ["比价与复盘", "Track offers"],
  ["逐周汇总带看、报价和流失原因", "Review tours and offers weekly"],
  ["协调签约交付", "Plan handover"],
  ["确认交付边界与合同节点", "Agree handover scope and milestones"],
  ["服务承诺", "Service"],
  ["每周提交带看、报价与去化进展", "Tours, offers, take-up weekly"],
  ["确认首批入市单元", "Launch plan"],
  ["请项目业主确认销控清单与首轮报价", "Ask the landlord to confirm availability and opening asks"],
  ["以租金、空置和询盘结构比较核心商圈", "Compare key markets by rent, vacancy and inquiries"],
  ["报告期次", "Period"],
  ["口径", "Coverage"],
  ["甲级写字楼", "Grade A office"],
  ["CBD 租金走低，空置走势须同看", "Read CBD rent and vacancy together"],
  ["专业服务是重点询盘来源", "Professional services lead inquiries"],
  ["行业询盘占比", "Inquiry mix"],
  ["专业服务", "Professional"],
  ["科技与研发", "Tech & R&D"],
  ["金融服务", "Finance"],
  ["其他行业", "Other"],
  ["行业询盘", "Inquiries"],
  ["专业服务重视访客动线", "Prioritize access"],
  ["优先核验到访效率和接待空间", "Check visitor access and reception"],
  ["科技租户倾向整层", "Full-floor demand"],
  ["带看时核对连片面积和机电条件", "Verify contiguous area and building services"],
  ["询盘占比为简报示例，并非市场成交统计", "Illustrative inquiry mix"],
  ["CBD 与望京租金差约 92 元", "CBD rents are about RMB 92 higher"],
  ["两区适合并行询价", "Request offers in both markets"],
  ["用同一交付标准和租期比较最终条件", "Align delivery scope and lease term"],
  ["研判下季办公策略", "Next quarter"],
  ["欢迎与研究团队核对区域口径与关注项目", "Discuss markets with our research team"],
  ["丽泽平安金融中心", "Ping An Lize"],
  ["同口径比较三年租金、物业与装修。建议先问望京和丽泽的交付标准，再复核员工高峰通勤。", "Compare rent, fees and fit-out over three years. Check Wangjing and Lize handover, then test peak commutes."],
  ["搬迁倒排留出网络、门禁和机房联调。先迁测试组，通过验收后再切换其余团队。", "Allow time for network, access and server-room testing. Move a pilot group before the full cutover."],
  ["整层主推给有总部需求的租户。零散单元单独询价，避免把两种交付条件当作可直接比价的库存。", "Market full floors to headquarters occupiers. Price smaller units separately to reflect different delivery terms."],
  ["周报只看带看、书面报价和阻塞原因。关键调整要写清负责人和复核日期。", "Track tours, written offers and blockers weekly. Assign owners and review dates to material changes."],
  ["先分别读左右轴，租金为元/㎡/月，空置为比例。租金沿用季报；空置率为演示情景，正式汇报前换成确认值。", "Read rent in RMB per m² per month and vacancy as a percentage. Rents are reported; replace illustrative vacancy with confirmed figures."],
  ["圆环展示询盘结构。先说明样本，再讲专业服务和科技租户对楼层与接待动线的要求。", "Explain the inquiry sample before discussing floor and reception requirements from professional services and tech."],
]);

const units: readonly [RegExp, string][] = [
  [/元(?=\/㎡)/g, 'RMB '],
  [/\/㎡\/天/g, '/m²/day'], [/\/㎡\/月/g, '/m²/mo'], [/元(?=\/m²)/g, 'RMB'],
  [/㎡/g, 'm²'], [/万元/g, 'RMB 10k'], [/个月/g, ' months'], [/分钟/g, 'min'], [/ 层/g, 'F'], [/ 栋/g, ' buildings'],
];

function englishTerm(value: string): string {
  const translated = terms.get(value);
  if (translated) return translated;
  if (value === '万元') return 'RMB 10k';
  const rent = /^(¥?[\d,.]+)(?: 元)?\/㎡\/(天|月)$/.exec(value);
  if (rent) return `${rent[1].startsWith('¥') ? rent[1] : '¥' + rent[1]}/m²/${rent[2] === '天' ? 'day' : 'mo'}`;
  const months = /^(\d+) 个月总成本$/.exec(value);
  if (months) return `${months[1]}-month occupancy cost`;
  const count = /^(\d+) 栋$/.exec(value);
  if (count) return count[1];
  const matchBasis = /^按 (.+) ㎡及 (\d+) 个月比较。$/.exec(value);
  if (matchBasis) return `Comparison basis: ${matchBasis[1]} m² and ${matchBasis[2]} months.`;
  const partialMarket = /^(?:高力正式季度统计 · )?([^·]+)部分楼宇，按(?:获准)?样本面积加权。?$/.exec(value);
  if (partialMarket) {
    const areas = partialMarket[1].split('、').map(name => englishPitchCopy(name));
    const scope = areas.every(Boolean) ? areas.join(', ') : `${areas.length} selected submarket${areas.length === 1 ? '' : 's'}`;
    return `Partial sample in ${scope}, weighted by area.`;
  }
  if (value === '按当期有效样本面积加权') return 'Weighted by current sample area';
  if (value.startsWith('楼书 · ')) return value.replace('楼书', 'Building brochures');
  if (value.includes('、') && value.split('、').every(term => terms.has(term))) return value.split('、').map(term => englishTerm(term)).join(', ');
  const amount = /^([\d,.–−-]+) 万元$/.exec(value);
  if (amount) return `RMB ${amount[1]} × 10k`;
  if (/^带看范围 /.test(value)) return englishTerm(value.replace(/^带看范围 /, 'Tours: '));
  const annualGap = /^年均成本差 ¥([\d,.]+) 万$/.exec(value);
  if (annualGap) return `Annual gap: ¥${Number(annualGap[1].replaceAll(',', '')) / 100}m`;
  if (value.endsWith('净有效租金')) return `${englishTerm(value.slice(0, -5))} rent`;
  if (value.endsWith('空置率')) return `${englishTerm(value.slice(0, -3))} vacancy`;
  return units.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), value);
}

export function localizedTerm(value: string, language?: PitchLanguage, field?: string) {
  if (!language || language === 'zh') return value;
  if (field === 'value' && /^([\d,.]+) 万元$/.test(value)) {
    const amount = Number(value.replace(/[^\d.]/g, ''));
    return `¥${(amount / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}m`;
  }
  const english = englishTerm(value).replace(/(?<=[A-Za-z])[‘’](?=[A-Za-z])/g, "'").replace(/\s{2,}/g, ' ');
  if (language === 'en' || !terms.has(value) || ['name', 'buildingName', 'recommendedBuilding', 'submarket', 'station', 'unit', 'secondaryUnit'].includes(field ?? '')) return english;
  const concise = shortBilingual.get(value);
  if (concise) return concise;
  if (field === 'specs' && (value.startsWith('CBD') || value.startsWith('望京 ·'))) {
    const match = /^CBD · (.+)\s*\/\s*CBD · (.+)$/.exec(`${value} / ${english}`);
    if (match) return `${match[1].trim()} / ${match[2].trim()}`;
    return '望京 / Wangjing';
  }
  if (value === 'CBD / 望京') return 'CBD · 望京 / Wangjing';
  if (value === '高力国际 · 北京办公租赁') return '高力国际北京 / Colliers Beijing';
  if (field === 'title' && value.includes('\n')) {
    const compact: Record<string, string> = {
      '国际律所北京\n办公室升级选址': '律所北京选址',
      '科技企业\n降本搬迁方案': '科技办公搬迁',
      '业主招商\n代理提案': '业主招商提案',
      '北京甲级\n写字楼季报': '北京写字楼季报',
    };
    return `${compact[value] ?? value.replace(/\n/g, '')}\n${english.replace(/\n/g, ' ')}`;
  }
  if (field === 'speakerNotes') return `${value}\n\n${english}`;
  return pitchCopy(language, value.replace(/\n/g, ''), english.replace(/\n/g, ' '));
}

export function englishPitchCopy(value: string, fallback?: string) {
  const pair = value.split(' / ');
  const candidate = pair.length === 2 && /\p{Script=Han}/u.test(pair[0]) && !/\p{Script=Han}/u.test(pair[1]) ? pair[1] : value;
  const english = localizedTerm(candidate, 'en');
  return /\p{Script=Han}/u.test(english) ? fallback : english;
}

export function localizedNameForms(name: string) {
  return new Set([name, englishTerm(name), ...[...terms].flatMap(([zh, en]) => en === name ? [zh] : [])]);
}

const shortBilingual = new Map<string, string>([
  ["租户选址咨询", "选址 / Selection"],
  ["租金物业", "租金 / Rent"],
  ["装修投入", "装修 / Fit-out"],
  ["交付备选", "备选 / Backup"],
  ["成本参照", "对照 / Benchmark"],
  ["日租金", "日租 / Rent"],
  ["相邻目标范围", "楼层 / Floors"],
  ["合计示意面积", "面积 / Area"],
  ["优先核验", "核验 / Check"],
  ["交付窗口", "交付 / Handover"],
  ["电梯分区与跨层动线", "电梯与跨层 / Lifts + access"],
  ["等待业主书面确认", "待书面确认 / Confirm in writing"],
  ["近站步行目标", "步行 / Walk"],
  ["高峰通勤目标", "通勤 / Commute"],
  ["第 12 周", "第12周 / W12"],
  ["北京 CBD", "北京 / Beijing CBD"],
  ["整层及组合", "整层 / Full floors"],
  ["2026 年二季度", "二季度 / Q2 2026"],
  ["甲级写字楼", "甲级 / Grade A"],
  ["专业服务", "专业服务 / Services"],
  ["科技与研发", "科技 / Tech"],
  ["原方案", "原案 / Base"],
  ["增加免租", "免租 / Free"],
  ["装修补贴", "补贴 / Aid"],
  ["机电改造", "机电 / MEP"],
  ["谈判目标", "目标 / Goal"],
]);

const structural = new Set(['id', 'kind', 'variant', 'src', 'alt', 'type', 'key', 'fit', 'position', 'preferred', 'status', 'themeId', 'language', 'tone', 'provenance', 'sourcePeriods', 'sourceKind']);

export function localizePitchContent<T>(data: T, language?: PitchLanguage): T {
  if (!language || language === 'zh') return data;
  function visit(value: unknown, field?: string): unknown {
    if (typeof value === 'string') return field && structural.has(field) ? value : localizedTerm(value, language, field);
    if (Array.isArray(value)) return value.map(item => visit(item, field));
    if (field === 'stackingReference') return value;
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, visit(item, key)]));
    return value;
  }
  return visit(data) as T;
}

export function ensureEnglishPitchContent<T>(data: T, buildingNames?: ReadonlySet<string>): T {
  function visit(value: unknown, field?: string): unknown {
    if (typeof value === 'string') {
      if (field && structural.has(field) && field !== 'alt') return value;
      const fallback = field === 'title' ? 'Supporting information' : field === 'alt' ? 'Presentation image' : 'Pending confirmation';
      if (field && ['name', 'buildingName', 'recommendedBuilding', 'projectName'].includes(field) && buildingNames?.has(value)) {
        return englishPitchCopy(value, value);
      }
      if (field === 'sourceNote') return englishPitchCopy(value)
        ?? (value.split(' · ').flatMap(part => englishPitchCopy(part) ?? []).join(' · ') || fallback);
      return englishPitchCopy(value, fallback);
    }
    if (Array.isArray(value)) return value.map(item => visit(item, field));
    if (field === 'stackingReference') return value;
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, visit(item, key)]));
    return value;
  }
  return visit(data) as T;
}

export function localizePitchDeck(deck: PitchDeck, language?: PitchLanguage): PitchDeck {
  const localized = localizePitchContent(deck, language);
  return { ...localized, title: normalizePitchSourceCopy(localized.title, undefined, language),
    ...(language && { language }), slides: localized.slides.map(slide => normalizePitchSlideSource(slide, language)) };
}
