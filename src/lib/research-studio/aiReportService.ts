import { officialVacancyPercent } from '@/src/lib/quarterly';
import 'server-only';
import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { normalizeMapSubmarket, officeGrade } from '@/src/app/map/model/marketIdentity';
import { quarterLabel } from '@/src/app/map/model/quarterlyFacts';
import { resultViewSchema } from '@/src/lib/intelligence/query/presentation';
import { formalAssetMetric } from '@/src/app/map/model/marketAssetAnalytics';
import { ColliersError } from '@/src/features/colliers-ai/server/errors';
import { refreshReceipt, restoreConversation } from '@/src/features/colliers-ai/server/history';
import { isKnowledgeTool } from '@/src/features/colliers-ai/server/tools/schemas';
import type { ToolReceipt } from '@/src/features/colliers-ai/server/tools';
import { loadDataAuthority, mayReadBusinessEvidence, verifyQueryIdentity } from '@/src/lib/business-core';
import { getToolName, isTextUIPart, isToolUIPart, type UIMessage } from 'ai';
import { canExportToolForClient, toolExportReference, TOOL_LABELS, type ToolOutputPayload } from '@/src/features/colliers-ai/client/types';
import { formatResearchGrade } from './researchGrade';
import { coreOfficeMarkets, marketRepresentative, latestReportQuarter, readReportBuildings, readReportSupply, reportMetric, reportQuarterStats, reportSupplyByMarket, roundMetric } from './researchMarketData';
import {
  createEvidence,
  createEvidencePackage,
  verifyEvidencePackage,
  type EvidenceAccessPolicy,
  type EvidenceInput,
  type EvidenceValue,
} from '@/src/lib/business-core/evidence';
import { privateConversationStore } from '@/src/features/colliers-ai/server/conversations';
import type {
  AiReportComposition,
  AiReportListItem,
  AiReportRichVisual,
  AiReportSourceRecord,
  AiWebReportPayload,
} from './aiReportTypes';

export type AiReportActor = Readonly<{
  actorId: string;
  effectiveUserId: string;
  sessionId: string;
  role: string;
}>;

const COMPOSITION_LABELS: Record<AiReportComposition, string> = {
  submarket_comparison: '区域分化对比研报',
  supply_outlook: '未来供应结构研报',
  site_selection: '企业选址研究报告',
  asset_comparison: '多项目资产比较研报',
};

export const BENCHMARK_SCENARIOS: ReadonlyArray<{
  id: string;
  composition: AiReportComposition;
  title: string;
  question: string;
  tag: string;
}> = [
  {
    id: 'benchmark-cbd-vs-wangjing',
    composition: 'submarket_comparison',
    title: 'CBD 与望京-酒仙桥租金及空置分化对比',
    question: '对比北京 CBD 与望京-酒仙桥的租金和空置率，解释市场分化，并关联代表楼宇。',
    tag: '区域对比',
  },
  {
    id: 'benchmark-future-supply',
    composition: 'supply_outlook',
    title: '北京未来办公供应区域分布与体量结构',
    question: '分析北京未来办公供应的区域分布及时间结构，指出值得关注的供给变化。',
    tag: '供应预测',
  },
  {
    id: 'benchmark-site-selection',
    composition: 'site_selection',
    title: '核心片区企业办公选址候选研究报告',
    question: '北京核心片区哪些写字楼同时披露租金和可租空间？',
    tag: '选址研究',
  },
  {
    id: 'benchmark-park-comparison',
    composition: 'submarket_comparison',
    title: '北京重点产业园市场租赁成本与空置对比',
    question: '对比北京不同产业园市场（亦庄、上地、北清路等）的租赁成本、空置情况与代表项目。',
    tag: '产业园对比',
  },
  {
    id: 'benchmark-asset-comparison',
    composition: 'asset_comparison',
    title: '北京重点办公资产多项目综合对比研究',
    question: '根据系统在管代表办公项目，生成租金、空置率与体量的完整资产比较研究。',
    tag: '资产比较',
  },
];

const uuidSchema = z.uuid();

export function selectAiReportComposition(question: string, buildingCount = 0): AiReportComposition {
  const q = question.toLowerCase();
  if (/未来.*供应|新增供应|入市|交付|supply/.test(q)) return 'supply_outlook';
  if (/选址|候选|预算|搬迁|租赁需求|site/.test(q)) return 'site_selection';
  if (/项目|楼宇|资产比较|大厦/.test(q) && (buildingCount >= 2 || /多项目|资产/.test(q))) {
    return 'asset_comparison';
  }
  return 'submarket_comparison';
}

function safeEvidenceValue(value: unknown): EvidenceValue {
  return JSON.parse(
    JSON.stringify(value, (_k, child: unknown) => (typeof child === 'number' && !Number.isFinite(child) ? null : child)),
  ) as EvidenceValue;
}

function sealAiReportEvidence(
  reportId: string,
  actor: AiReportActor,
  sources: AiReportSourceRecord[],
  payloadSummary: unknown,
  entityIds: string[],
) {
  const permissionRevision = createHash('sha256')
    .update(JSON.stringify({ reportId, actorId: actor.actorId, effectiveUserId: actor.effectiveUserId }))
    .digest('hex')
    .slice(0, 16);

  const accessPolicy: EvidenceAccessPolicy = {
    actorId: actor.actorId,
    effectiveUserId: actor.effectiveUserId,
    sessionId: actor.sessionId,
    policyVersion: 'research-studio-ai/1',
    permissionRevision,
    classification: 'internal',
    exportAllowedAtRead: true,
    externalModel: 'requires_disclosure_check',
  };

  const inputs: EvidenceInput[] = [
    {
      entityIds: entityIds.length ? entityIds : ['market:beijing'],
      sourceType: 'ai-web-publication',
      sourceVersion: 'research-studio-ai/1',
      observedAt: new Date().toISOString().slice(0, 10),
      period: safeEvidenceValue(sources.map(source => source.period)),
      metric: 'ai_web_report_snapshot',
      value: safeEvidenceValue({ sources, payloadSummary }),
      unit: 'mixed',
      scope: safeEvidenceValue({ reportId, role: actor.role }),
      quality: safeEvidenceValue({ sourceCount: sources.length }),
      accessPolicy,
    },
  ];

  const bundle = createEvidencePackage(inputs.map(i => createEvidence(i)));
  return {
    version: bundle.version,
    packageId: bundle.packageId,
    digest: bundle.digest,
    verified: verifyEvidencePackage(bundle, bundle.digest),
    itemCount: bundle.evidence.length,
    sources,
  };
}

function readAuditEncryptionKey(): Uint8Array | undefined {
  const hex = process.env.AI_QUERY_AUDIT_ENCRYPTION_KEY;
  if (hex && /^[a-f0-9]{64}$/i.test(hex)) return Buffer.from(hex, 'hex');
  return undefined;
}

export async function listAiWebReports(
  client: SupabaseClient,
  actor: AiReportActor,
): Promise<AiReportListItem[]> {
  const items: AiReportListItem[] = [];

  // Attempt to load persisted V2 AI conversations when encryption key is configured
  const encKey = readAuditEncryptionKey();
  if (encKey) {
    try {
      const store = privateConversationStore(
        client,
        {
          actorId: actor.actorId,
          effectiveUserId: actor.effectiveUserId,
          sessionId: actor.sessionId,
          expiresAt: Date.now() + 60_000,
        },
        encKey,
      );
      const conversations = await store.list();
      for (const conv of conversations.slice(0, 12)) {
        const cleanTitle = conv.title?.trim();
        const composition = cleanTitle ? selectAiReportComposition(cleanTitle) : 'submarket_comparison';
        items.push({
          id: conv.id,
          sourceKind: 'v2_conversation',
          composition,
          compositionLabel: cleanTitle ? COMPOSITION_LABELS[composition] : '已保存 AI 研报',
          title: cleanTitle || `AI 研究会话（${conv.createdAt.slice(0, 10)}）`,
          question: cleanTitle
            ? '已保存的 AI 专题研究，包含完整分析结论、图表与数据引用。'
            : '查看这次对话的提问、回答和引用来源。',
          updatedAt: conv.createdAt,
          tag: '我的研报',
        });
      }
    } catch {
      // Non-fatal if private conversation storage is empty or unavailable in local env
    }
  }

  const now = new Date().toISOString();
  for (const bench of BENCHMARK_SCENARIOS) {
    items.push({
      id: bench.id,
      sourceKind: 'live_benchmark',
      composition: bench.composition,
      compositionLabel: COMPOSITION_LABELS[bench.composition],
      title: bench.title,
      question: bench.question,
      updatedAt: now,
      tag: bench.tag,
    });
  }

  return items;
}

async function buildBenchmarkReport(
  client: SupabaseClient,
  benchmarkId: string,
  actor: AiReportActor,
): Promise<AiWebReportPayload | null> {
  const scenario = BENCHMARK_SCENARIOS.find(s => s.id === benchmarkId);
  if (!scenario) return null;
  const generatedAt = new Date().toISOString();
  const base = { id: benchmarkId, sourceKind: 'live_benchmark' as const, composition: scenario.composition,
    compositionLabel: COMPOSITION_LABELS[scenario.composition], question: scenario.question,
    generatedAt, dataVersion: generatedAt.slice(0, 10) };
  function publish(content: Omit<AiWebReportPayload, keyof typeof base | 'evidence'>,
    sources: AiReportSourceRecord[], entityIds: string[]): AiWebReportPayload {
    return { ...base, ...content, evidence: sealAiReportEvidence(benchmarkId, actor, sources, content, entityIds) };
  }
  if (benchmarkId === 'benchmark-future-supply') {
    const records = await readReportSupply(client);
    const gradeById = new Map(records.map(row => [row.id, typeof row.grade === 'string' ? formatResearchGrade(row.grade) : null]));
    const marketNames = [...new Set(records.map(row => normalizeMapSubmarket(row.submarket)))];
    const markets = marketNames.map(name => ({ name: name || '片区未披露', ...reportSupplyByMarket(records, name) }))
      .filter(market => market.count > 0).sort((a, b) => (b.area ?? -1) - (a.area ?? -1) || a.name.localeCompare(b.name, 'zh-CN'));
    const projects = markets.flatMap(m => m.projects.map(project => ({ ...project, submarket: m.name })))
      .sort((a, b) => (a.year ?? Infinity) - (b.year ?? Infinity) || a.period.localeCompare(b.period) || a.name.localeCompare(b.name, 'zh-CN'));
    const known = projects.filter(p => p.area !== null);
    const total = known.length ? known.reduce((sum, p) => sum + p.area!, 0) : null;
    const years = [...new Set(projects.flatMap(p => p.year === null ? [] : [p.year]))];
    const top = markets.filter(m => m.area !== null && m.area === markets[0]?.area);
    const areaLabel = (sqm: number | null) => sqm === null ? '未披露' : roundMetric(sqm / 10000) + ' 万㎡';
    return publish({
      headline: projects.length ? '北京有 ' + projects.length + ' 个待入市办公及园区项目' : '名录中尚无已确认的待入市办公及园区项目',
      executiveSummary: '已披露面积的项目有 ' + known.length + ' 个' + (total === null ? '。' : '，合计 ' + areaLabel(total) + '。')
        + (top.length ? top.map(m => m.name).join('、') + '的已披露面积最高，为 ' + areaLabel(top[0].area) + '。' : ''),
      keyMetrics: [
        { label: '待入市项目', value: projects.length + ' 个', subtext: '写字楼及产业园', tone: 'brand' },
        { label: '已披露项目面积', value: areaLabel(total), subtext: known.length + ' 个项目披露面积', tone: 'warm' },
        { label: '涉及片区', value: markets.filter(m => m.name !== '片区未披露').length + ' 个', subtext: '按项目所在位置', tone: 'neutral' },
        { label: '预计入市年份', value: years.length ? (years.length === 1 ? String(years[0]) : years[0] + '–' + years.at(-1)) : '待定',
          subtext: projects.filter(p => p.year === null).length + ' 个项目年份待定', tone: 'sage' },
      ],
      chart: { kind: 'supply_bars', title: '各片区已披露的待入市面积', primaryLabel: '已披露项目面积', primaryUnit: '万㎡',
        items: markets.map(m => ({ label: m.name, primaryValue: m.area === null ? null : roundMetric(m.area / 10000), badge: m.count + ' 个项目' })) },
      sections: [{ id: 'supply-time', title: '项目预计何时入市', body: years.length
        ? years.map(year => year + ' 年预计 ' + projects.filter(p => p.year === year).length + ' 个').join('，') + '。'
        : '现有记录尚未披露可辨认的预计入市年份。', evidenceRefs: ['src-future'] }],
      table: { title: '待入市项目明细', columns: [{ key: 'name', label: '项目' }, { key: 'submarket', label: '片区' },
        { key: 'grade', label: '产品' }, { key: 'year', label: '预计入市' }, { key: 'area', label: '项目面积（㎡）' }],
        rows: projects.map(p => ({ id: p.id, cells: { name: p.name, submarket: p.submarket, grade: gradeById.get(p.id) ?? p.product, year: p.period, area: p.area } })) },
      citedBuildings: [], pitchTarget: top.length === 1 && top[0].name !== '片区未披露' ? { kind: 'submarket', key: top[0].name } : null,
      limitations: ['按台账中已确认、尚未入市的写字楼及产业园统计。面积为项目登记面积，预计入市时间可随施工和交付进度调整。'],
    }, [{ id: 'src-future', table: 'future_supplies', label: '北京未来供应项目台账', period: null }], projects.map(p => p.id));
  }

  const all = await readReportBuildings(client);
  const compare = benchmarkId === 'benchmark-cbd-vs-wangjing';
  const park = benchmarkId === 'benchmark-park-comparison';
  const site = benchmarkId === 'benchmark-site-selection';
  const markets = ['CBD', '望京-酒仙桥'];
  const cohort = all.filter(b => {
    const grade = officeGrade(b.grade);
    const name = normalizeMapSubmarket(b.submarket);
    if (park) return grade === 'park';
    if (grade !== 'a' && grade !== 'b') return false;
    return compare ? markets.includes(name) : !site || coreOfficeMarkets.has(name);
  });
  const period = latestReportQuarter(cohort);
  const label = period === null ? null : quarterLabel(period);
  const observed = cohort.flatMap(b => {
    const metric = period === null ? null : formalAssetMetric(b.building_metrics, period);
    if (!metric) return [];
    const { rent, vacancyRate, totalAreaSqm, vacantAreaSqm } = reportMetric(metric);
    if (site && (rent === null || vacantAreaSqm === null || vacantAreaSqm <= 0)) return [];
    return [{ id: b.id, name: b.name, submarket: normalizeMapSubmarket(b.submarket) || '其他',
      grade: b.grade, rent, vacancyRate, totalAreaSqm, latestPeriod: label }];
  }).sort((a, b) => (site ? a.rent! - b.rent! : (b.totalAreaSqm ?? -1) - (a.totalAreaSqm ?? -1)) || a.id.localeCompare(b.id));
  const cited = compare ? markets.flatMap(name => observed.filter(b => b.submarket === name).slice(0, 5)) : observed.slice(0, 8);
  const sampleIds = new Set((compare || park ? observed : cited).map(b => b.id));
  const sample = cohort.filter(b => sampleIds.has(b.id));
  const marketGroups = compare ? markets : [...new Set(sample.map(b => normalizeMapSubmarket(b.submarket) || '其他'))].sort();
  const stats = reportQuarterStats(sample, period);
  const groups = marketGroups.map(name => {
    const group = sample.filter(b => (normalizeMapSubmarket(b.submarket) || '其他') === name);
    const summary = reportQuarterStats(group, period);
    return { name, count: group.length, ...summary, ...marketRepresentative(summary) };
  });
  const display = (n: number | null, unit: string) => n === null ? '未披露' : roundMetric(n) + unit;
  const delta = (left: number | null, right: number | null) => left === null || right === null ? null : roundMetric(left - right);
  const describeGap = (metric: string, gap: number | null, unit: string) => gap === null ? '两区的同期' + metric + '数据不足以比较'
    : gap === 0 ? 'CBD 与望京-酒仙桥的' + metric + '持平' : 'CBD ' + metric + '比望京-酒仙桥' + (gap > 0 ? '高 ' : '低 ') + Math.abs(gap) + ' ' + unit;
  const rentGap = compare ? delta(groups[0].rent, groups[1].rent) : null;
  const vacancyGap = compare ? delta(groups[0].vacancyPct, groups[1].vacancyPct) : null;
  const sampleNote = label ? label + ' 已锁定记录' : '尚无已锁定季度';
  const rentUnit = ' 元/㎡/月';
  const sources = [
    { id: 'src-buildings', table: 'buildings', label: park ? '在管产业园名录' : '在管甲乙级写字楼名录', period: null },
    { id: 'src-metrics', table: 'building_metrics', label: '正式季度经营记录', period: label },
  ];
  return publish({
    headline: compare ? describeGap('加权租金', rentGap, '元/㎡/月')
      : park ? (observed.length ? observed.length + ' 个产业园有同期记录' : '暂无可比较的产业园季度记录')
      : site ? (observed.length ? '核心片区有 ' + observed.length + ' 栋写字楼同时披露租金和可租空间' : '暂无同时披露租金和可租空间的核心片区写字楼')
      : (cited.length ? cited.length + ' 栋办公资产的租金与空置表现' : '暂无可供比较的办公资产季度记录'),
    executiveSummary: compare ? describeGap('空置率', vacancyGap, '个百分点') + '。两区均只纳入甲乙级写字楼。'
      : park ? '同期样本覆盖 ' + groups.length + ' 个片区。' + (stats.rent === null ? '尚无可计算的加权租金。' : '按已披露面积加权，租金为 ' + display(stats.rent, rentUnit) + '。')
      : site ? '按净有效租金由低到高列出最多八栋楼宇。空置面积为季度末记录，当前可租楼层、最小可分割面积和交付日期需要单独核实。'
      : '按同期披露面积从大到小列出最多八栋写字楼，可逐项比较净有效租金、空置率与建筑面积。',
    keyMetrics: compare ? [
      ...groups.map(g => ({ label: g.name + ' 加权租金', value: display(g.rent, rentUnit), subtext: g.rentSampleCount + ' 栋披露租金' })),
      { label: '租金差额', value: display(rentGap, rentUnit), subtext: 'CBD 减望京-酒仙桥' },
      { label: '空置率差额', value: display(vacancyGap, ' 个百分点'), subtext: 'CBD 减望京-酒仙桥' },
    ] : [
      { label: '纳入比较', value: sample.length + ' 栋', subtext: sampleNote, tone: 'brand' },
      { label: '样本加权租金', value: display(stats.rent, rentUnit), subtext: stats.rentSampleCount + ' 栋披露租金' },
      { label: '样本空置率', value: display(stats.vacancyPct, '%'), subtext: stats.vacancySampleCount + ' 栋披露空置面积' },
    ],
    chart: { kind: compare || park ? 'comparison_bars' : 'asset_rank',
      title: compare || park ? '片区租金与空置率' : '项目租金与空置率', primaryLabel: '净有效租金', primaryUnit: '元/㎡/月',
      secondaryLabel: '空置率', secondaryUnit: '%',
      items: compare || park ? groups.map(g => ({ label: g.name, primaryValue: g.rent === null ? null : roundMetric(g.rent),
        secondaryValue: g.vacancyPct === null ? null : roundMetric(g.vacancyPct, compare ? 3 : 1), badge: g.count + ' 栋' }))
        : cited.map(b => ({ label: b.name, primaryValue: b.rent, secondaryValue: b.vacancyRate, badge: b.submarket, buildingId: b.id })) },
    sections: [{ id: 'coverage', title: '哪些项目进入了比较', body: (label ? label + '，' : '')
      + (compare ? groups.map(g => g.name + '有 ' + g.rentSampleCount + ' 栋披露租金、' + g.vacancySampleCount + ' 栋披露空置面积').join('；') + '。'
        : park ? '各片区的指标涵盖全部同期在管园区。项目明细按已披露面积选取最多八个园区。'
        : site ? '同时具有有效租金、正建筑面积和大于零的实报空置面积的核心片区写字楼进入候选。筛选尚未加入企业的面积、预算和通勤要求。'
        : '资产明细仅包含本季度有记录的甲乙级写字楼。单项数值缺失时保留空白。'), evidenceRefs: ['src-buildings', 'src-metrics'] }],
    table: { title: site ? '选址候选楼宇' : '代表项目明细', columns: [{ key: 'name', label: '项目' }, { key: 'submarket', label: '片区' },
      { key: 'grade', label: '等级' }, { key: 'rent', label: '净有效租金（元/㎡/月）' }, { key: 'vacancy', label: '空置率（%）' }, { key: 'area', label: '建筑面积（㎡）' }],
      rows: cited.map(b => ({ id: b.id, buildingId: b.id, cells: { name: b.name, submarket: b.submarket, grade: formatResearchGrade(b.grade), rent: b.rent, vacancy: b.vacancyRate, area: b.totalAreaSqm } })) },
    citedBuildings: cited,
    pitchTarget: cited.length ? { kind: 'buildings', buildingIds: cited.map(b => b.id) } : null,
    limitations: [sampleNote + '。租金按建筑面积加权，空置率按实报空置面积占相应建筑面积计算。片区均值至少需要两栋披露对应指标。'],
  }, sources, sample.map(b => b.id));
}

export async function loadAiWebReport(
  client: SupabaseClient,
  id: string,
  actor: AiReportActor,
  request?: Request,
): Promise<AiWebReportPayload | null> {
  if (BENCHMARK_SCENARIOS.some(s => s.id === id)) {
    return buildBenchmarkReport(client, id, actor);
  }

  // Persisted V2 AI conversation UUID
  if (!uuidSchema.safeParse(id).success || !request) return null;
  const encKey = readAuditEncryptionKey();
  if (!encKey) return null;

  try {
    const identity = await verifyQueryIdentity(request, client);
    if (identity.actorId !== actor.actorId || identity.effectiveUserId !== actor.effectiveUserId) return null;
    const authority = await loadDataAuthority(client, identity, request.signal);
    if (!authority.grants.includes('query:catalog')) throw new ColliersError('FORBIDDEN');
    const history = await privateConversationStore(client, identity, encKey).read(id);
    const context = { client, request, actor: identity };
    const restored = await restoreConversation(context, authority, history);
    const available = new Set(restored.evidence.map(item => item.digest));
    const isCurrentlyAvailable = (receipt: ToolReceipt) => receipt.evidence.length > 0 && receipt.evidence.every(item =>
      available.has(item.digest) && item.accessPolicy.permissionRevision === authority.permissionRevision);
    const canExport = authority.grants.includes('export:internal');
    const verifiedReceipts = new Set<ToolReceipt>();
    const candidates = restored.messages.flatMap((message, index) => {
      if (message.role !== 'assistant') return [];
      const turnIndex = Math.floor(index / 2);
      return message.parts.flatMap(part => {
        if (!isToolUIPart(part) || part.state !== 'output-available' || part.preliminary) return [];
        const output = part.output as ToolOutputPayload | undefined;
        if (output?.status !== 'ok' || !Array.isArray(output.evidence)) return [];
        if (!output.chart && !output.charts?.length && !output.matrix && !output.table?.rows.length) return [];
        const toolName = getToolName(part);
        const receipt = history.turns[turnIndex]?.evidence.find(item => item.toolCallId === part.toolCallId && item.name === toolName);
        return receipt ? [{ id: `${turnIndex}-${part.toolCallId}`, turnIndex, toolName, output, receipt }] : [];
      });
    });
    const richVisuals: AiReportRichVisual[] = [];
    for (let offset = 0; offset < candidates.length; offset += 4) {
      const batch = await Promise.all(candidates.slice(offset, offset + 4).map(async ({ id, turnIndex, toolName, output, receipt }) => {
        const knowledge = isKnowledgeTool(toolName);
        if (knowledge ? !!output.unavailableCitationCount : !isCurrentlyAvailable(receipt)) return;
        let { chart, charts, matrix, table, limitations } = output;
        if (!knowledge && toolName !== 'query_lease_expiry_leads') {
          try {
            const current = await refreshReceipt(context, receipt, false);
            if (!receipt.result || !current.result) return;
            ({ chart, charts } = current);
            table = resultViewSchema.shape.table.optional().parse(current.table);
            limitations = [...current.result.limitations];
            matrix = undefined;
          } catch {
            request.signal.throwIfAborted();
            return;
          }
        }
        verifiedReceipts.add(receipt);
        if (!chart && !charts?.length && !matrix && !table?.rows.length) return;
        const primary = receipt.evidence[0];
        const reference = canExport && primary && receipt.evidence.every(item => item.accessPolicy.exportAllowedAtRead)
          ? toolExportReference(output) : undefined;
        const exportReference = reference?.digest === primary?.digest && reference?.evidenceId === primary?.evidenceId ? reference : undefined;
        return {
          id, turnIndex, toolName, label: TOOL_LABELS[toolName] ?? '业务查询',
          chart, charts, matrix, table, limitations,
          ...(exportReference && { exportReference, clientExportable: canExportToolForClient(toolName, output) }),
        };
      }));
      for (const item of batch) if (item) richVisuals.push(item);
    }
    const extractText = (msg?: UIMessage) => msg?.parts.filter(isTextUIPart).map(p => p.text).join('\n').trim();
    const question = extractText(restored.messages.at(-2)) || '已保存的 AI 研究会话';
    const answerText = extractText(restored.messages.at(-1)) || '本轮没有可展示的文字回答。';
    const headlineSource = history.conversation.title?.trim() || question;
    const composition = selectAiReportComposition(question);
    const turnSources = history.turns.map((turn, tIdx) => turn.evidence.flatMap((ev, eIdx): AiReportSourceRecord[] => {
      const count = ev.evidence.filter(item => available.has(item.digest)).length;
      return count ? [{
        id: `turn-${tIdx + 1}-ev-${eIdx + 1}`,
        table: ev.name,
        label: `第 ${tIdx + 1} 轮引用（${count} 条）`,
        period: history.conversation.createdAt.slice(0, 10),
      }] : [];
    }));
    const citedById = new Map<string, AiWebReportPayload['citedBuildings'][number]>();
    for (const turn of history.turns) {
      for (const ev of turn.evidence) {
        if (!ev.result || !verifiedReceipts.has(ev)) continue;
        if (ev.name === 'resolve_entities' && !['exact', 'short_name'].includes(String(ev.result.parameters.resolution))) continue;
        const periodRaw = ev.evidence[0]?.period;
        const latestPeriod = periodRaw && typeof periodRaw === 'object' && !Array.isArray(periodRaw) && 'year' in periodRaw && 'quarter' in periodRaw
          ? `${periodRaw.year}Q${periodRaw.quarter}` : null;
        for (const row of ev.result.table.rows) {
          if (!uuidSchema.safeParse(row.entityId).success) continue;
          const idKey = row.entityId.toLowerCase();
          const nameCell = row.cells.name;
          if (nameCell?.kind !== 'text' || !nameCell.value.trim()) continue;
          const prev = citedById.get(idKey);
          const textVal = (key: string) => row.cells[key]?.kind === 'text' ? row.cells[key].value : null;
          const numVal = (key: string) => row.cells[key]?.kind === 'number' ? row.cells[key].value.numeric : null;
          const rawVacancy = officialVacancyPercent(numVal('vacancy') ?? NaN);
          const rent = numVal('netEffectiveRent') ?? numVal('rent');
          const vacancyRate = rawVacancy !== null ? roundMetric(rawVacancy, 1) : null;
          const totalAreaSqm = numVal('totalArea');
          const hasMetrics = rent !== null || vacancyRate !== null || totalAreaSqm !== null;
          const samePeriod = !!prev && prev.latestPeriod === latestPeriod;
          const useIncomingMetrics = !prev || (hasMetrics && (!prev.latestPeriod || (latestPeriod !== null && latestPeriod > prev.latestPeriod)));
          citedById.set(idKey, {
            id: idKey,
            name: nameCell.value.trim(),
            submarket: textVal('submarket') ?? prev?.submarket ?? '',
            grade: textVal('grade') ?? prev?.grade ?? null,
            rent: samePeriod ? (rent ?? prev.rent) : useIncomingMetrics ? rent : prev.rent,
            vacancyRate: samePeriod ? (vacancyRate ?? prev.vacancyRate) : useIncomingMetrics ? vacancyRate : prev.vacancyRate,
            totalAreaSqm: samePeriod ? (totalAreaSqm ?? prev.totalAreaSqm) : useIncomingMetrics ? totalAreaSqm : prev.totalAreaSqm,
            latestPeriod: samePeriod ? prev.latestPeriod : useIncomingMetrics ? latestPeriod : prev.latestPeriod,
          });
          if (citedById.size >= 12) break;
        }
        if (citedById.size >= 12) break;
      }
      if (citedById.size >= 12) break;
    }
    const citedBuildings = [...citedById.values()];
    const sources = turnSources.flat();
    const evidenceCount = sources.length;
    await mayReadBusinessEvidence(context, authority.permissionRevision);

    return {
      id: history.conversation.id,
      sourceKind: 'v2_conversation',
      composition,
      compositionLabel: COMPOSITION_LABELS[composition],
      question,
      headline: headlineSource.length > 42 ? `${headlineSource.slice(0, 42)}…` : headlineSource,
      executiveSummary: answerText,
      generatedAt: history.conversation.createdAt,
      dataVersion: history.conversation.permissionRevision.slice(0, 12),
      keyMetrics: [
        { label: '对话轮次', value: `${history.turns.length} 轮`, subtext: '已保存的问答', tone: 'brand' },
        { label: '引用来源', value: `${evidenceCount} 组`, subtext: '问答引用的查询结果', tone: 'sage' },
        ...(citedBuildings.length ? [{ label: '涉及楼宇', value: `${citedBuildings.length} 栋`, subtext: '已核验引用项目', tone: 'neutral' as const }] : []),
      ],
      chart: {
        kind: 'asset_rank',
        title: '各轮问答的引用来源',
        primaryLabel: '引用来源',
        primaryUnit: '组',
        items: turnSources.map((items, idx) => ({
          label: `第 ${idx + 1} 轮`,
          primaryValue: items.length,
        })),
      },
      ...(richVisuals.length > 0 && { richVisuals }),
      sections: turnSources.map((items, idx) => ({
        id: `turn-${idx + 1}`,
        title: `第 ${idx + 1} 轮回答`,
        question: extractText(restored.messages[idx * 2]),
        body: extractText(restored.messages[idx * 2 + 1]) || '本轮没有可展示的文字回答。',
        evidenceRefs: items.map(source => source.id),
      })),
      table: {
        title: '问答引用来源',
        columns: [
          { key: 'id', label: '证据编号' },
          { key: 'table', label: '来源' },
          { key: 'label', label: '说明' },
        ],
        rows: sources.map(s => ({ id: s.id, cells: { id: s.id, table: s.table, label: s.label } })),
      },
      citedBuildings,
      pitchTarget: citedBuildings.length
        ? { kind: 'buildings', buildingIds: citedBuildings.map(building => building.id) }
        : { kind: 'analysis-result', id: history.conversation.id },
      limitations: ['引用资料按当前权限和原件版本重新核验。'],
      evidence: sealAiReportEvidence(history.conversation.id, { ...actor, sessionId: identity.sessionId }, sources, { turns: history.turns.length, evidenceCount }, citedBuildings.map(building => building.id)),
    };
  } catch (error) {
    if (error instanceof ColliersError && error.code === 'NOT_FOUND') return null;
    throw error;
  }
}
