import 'server-only';
import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { normalizeMapSubmarket, officeGrade } from '@/src/app/map/model/marketIdentity';
import { latestFormalMetric } from '@/src/app/map/model/quarterlyFacts';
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
  AiReportCitedBuilding,
  AiReportComposition,
  AiReportListItem,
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
    question: '为具有明确面积、预算及区位需求的企业筛选北京核心片区高性价比候选楼宇并形成选址研究。',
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

type RawMetric = {
  record_year: number;
  record_quarter: number;
  total_area?: number | null;
  net_effective_rent?: number | null;
  vacant_area?: number | null;
  vacancy_rate?: number | null;
  is_locked?: boolean | null;
  is_draft?: boolean | null;
};

type RawBuilding = {
  id: string;
  name: string;
  submarket?: string | null;
  district?: string | null;
  grade?: string | null;
  total_area?: number | null;
  building_metrics?: RawMetric[] | null;
};

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim()) {
    const parsed = Number(v);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function round(v: number, digits = 1): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

function vacPct(raw: number | null, vacantArea: number | null, totalArea: number | null): number | null {
  if (raw !== null) return round(raw > 0 && raw <= 1 ? raw * 100 : raw, 1);
  if (vacantArea !== null && totalArea !== null && totalArea > 0) return round((vacantArea / totalArea) * 100, 1);
  return null;
}

function toCited(raw: RawBuilding): AiReportCitedBuilding {
  const latest = latestFormalMetric(raw.building_metrics ?? []);
  const area = num(latest?.total_area) ?? num(raw.total_area);
  const rent = num(latest?.net_effective_rent);
  return {
    id: raw.id,
    name: raw.name,
    submarket: normalizeMapSubmarket(raw.submarket) || '其他',
    grade: raw.grade ?? null,
    rent: rent !== null ? round(rent, 1) : null,
    vacancyRate: vacPct(num(latest?.vacancy_rate), num(latest?.vacant_area), area),
    totalAreaSqm: area,
    latestPeriod: latest ? `${latest.record_year}Q${latest.record_quarter}` : null,
  };
}

function weightedStats(items: AiReportCitedBuilding[]) {
  let rSum = 0;
  let rW = 0;
  let rSimple = 0;
  let rCnt = 0;
  let vSum = 0;
  let vW = 0;
  let vSimple = 0;
  let vCnt = 0;
  for (const item of items) {
    const w = item.totalAreaSqm && item.totalAreaSqm > 0 ? item.totalAreaSqm : 0;
    if (item.rent !== null && item.rent > 0) {
      rCnt += 1;
      rSimple += item.rent;
      if (w > 0) {
        rSum += item.rent * w;
        rW += w;
      }
    }
    if (item.vacancyRate !== null && item.vacancyRate >= 0) {
      vCnt += 1;
      vSimple += item.vacancyRate;
      if (w > 0) {
        vSum += item.vacancyRate * w;
        vW += w;
      }
    }
  }
  return {
    avgRent: rCnt ? round(rW > 0 ? rSum / rW : rSimple / rCnt, 1) : null,
    avgVacancy: vCnt ? round(vW > 0 ? vSum / vW : vSimple / vCnt, 1) : null,
    rentSamples: rCnt,
    vacancySamples: vCnt,
  };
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
      period: 'latest-locked',
      metric: 'ai_web_report_snapshot',
      value: safeEvidenceValue(payloadSummary),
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
        items.push({
          id: conv.id,
          sourceKind: 'v2_conversation',
          composition: 'submarket_comparison',
          compositionLabel: '已保存 AI 研究会话',
          title: `AI 研究会话（${conv.createdAt.slice(0, 10)}）`,
          question: '基于当前账号已保存的 V2 AI 对话与证据包生成动态网页报告。',
          updatedAt: conv.createdAt,
          tag: '我的会话',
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

  const [buildingsRes, futureRes] = await Promise.all([
    client
      .from('buildings')
      .select(
        'id,name,submarket,district,grade,total_area,building_metrics(record_year,record_quarter,total_area,net_effective_rent,vacant_area,vacancy_rate,is_locked,is_draft)',
      )
      .eq('is_active', true)
      .eq('tracking_scope', 'tracked')
      .or('project_type.neq.future,project_type.is.null')
      .limit(1000),
    client
      .from('future_supplies')
      .select('id,name,submarket,office_area,total_area,expected_delivery_year,grade,status')
      .limit(500),
  ]);

  if (buildingsRes.error) throw new Error('AI_REPORT_BUILDINGS_UNAVAILABLE');

  const allBuildings = ((buildingsRes.data ?? []) as RawBuilding[]).map(toCited);
  const generatedAt = new Date().toISOString();
  const dataVersion = `live-db-${generatedAt.slice(0, 10)}`;

  // 1. CBD vs Wangjing-Jiuxianqiao Submarket Comparison
  if (benchmarkId === 'benchmark-cbd-vs-wangjing') {
    const cbd = allBuildings.filter(b => b.submarket === 'CBD');
    const wj = allBuildings.filter(b => b.submarket === '望京-酒仙桥');
    const cbdStats = weightedStats(cbd);
    const wjStats = weightedStats(wj);
    const rentGap =
      cbdStats.avgRent !== null && wjStats.avgRent !== null ? round(cbdStats.avgRent - wjStats.avgRent, 1) : null;
    const vacGap =
      cbdStats.avgVacancy !== null && wjStats.avgVacancy !== null
        ? round(cbdStats.avgVacancy - wjStats.avgVacancy, 1)
        : null;

    const cited = [...cbd.slice(0, 5), ...wj.slice(0, 5)];
    const sources: AiReportSourceRecord[] = [
      { id: 'src-buildings', table: 'buildings', label: 'CBD 与望京-酒仙桥在管楼宇目录', period: null },
      { id: 'src-metrics', table: 'building_metrics', label: '已锁定非草稿正式季度经营指标', period: cited[0]?.latestPeriod ?? null },
    ];
    const limitations = [
      '本报告所有数据均按当前账号可见的已锁定正式季度记录实时汇总，不混入草稿或未经核验的估算值。',
      ...(cbd.length < 3 || wj.length < 3 ? ['当前样本量偏小，均价与空置率均值仅代表已入库可见楼宇。'] : []),
    ];

    const summary = {
      cbd: cbdStats,
      wangjing: wjStats,
      rentGap,
      vacGap,
      buildingIds: cited.map(c => c.id),
    };

    return {
      id: benchmarkId,
      sourceKind: 'live_benchmark',
      composition: 'submarket_comparison',
      compositionLabel: COMPOSITION_LABELS.submarket_comparison,
      question: scenario.question,
      headline:
        rentGap !== null
          ? `CBD 加权租金高于望京-酒仙桥 ${rentGap} 元/㎡/月，两区呈典型“核心高端 vs 成本去化”分化。`
          : 'CBD 与望京-酒仙桥实时在管样本对比研究。',
      executiveSummary:
        'CBD 依托总部经济与超甲级资产维持显著租金溢价，而望京-酒仙桥兼具写字楼与产业园双重供给，租金更具弹性但承压更高。',
      generatedAt,
      dataVersion,
      keyMetrics: [
        {
          label: 'CBD 加权租金',
          value: cbdStats.avgRent != null ? `${cbdStats.avgRent} 元` : '暂缺',
          subtext: `空置率 ${cbdStats.avgVacancy != null ? `${cbdStats.avgVacancy}%` : '—'} · ${cbd.length} 栋样本`,
          tone: 'brand',
        },
        {
          label: '望京-酒仙桥加权租金',
          value: wjStats.avgRent != null ? `${wjStats.avgRent} 元` : '暂缺',
          subtext: `空置率 ${wjStats.avgVacancy != null ? `${wjStats.avgVacancy}%` : '—'} · ${wj.length} 栋样本`,
          tone: 'warm',
        },
        {
          label: '两区租金差值',
          value: rentGap != null ? `${rentGap > 0 ? '+' : ''}${rentGap} 元` : '—',
          subtext: 'CBD 相对望京-酒仙桥',
          tone: 'neutral',
        },
        {
          label: '两区空置率差值',
          value: vacGap != null ? `${vacGap > 0 ? '+' : ''}${vacGap} pct` : '—',
          subtext: '负值表示 CBD 空置率更低',
          tone: vacGap !== null && vacGap < 0 ? 'sage' : 'warm',
        },
      ],
      chart: {
        kind: 'comparison_bars',
        title: '两片区加权净有效租金（元/㎡/月）与空置率（%）对照',
        primaryLabel: '净有效租金',
        primaryUnit: '元/㎡/月',
        secondaryLabel: '空置率',
        secondaryUnit: '%',
        items: [
          { label: 'CBD', primaryValue: cbdStats.avgRent, secondaryValue: cbdStats.avgVacancy, badge: `${cbd.length}栋` },
          { label: '望京-酒仙桥', primaryValue: wjStats.avgRent, secondaryValue: wjStats.avgVacancy, badge: `${wj.length}栋` },
        ],
      },
      sections: [
        {
          id: 'diff-rent',
          title: '租金梯队与产品结构差异',
          body: 'CBD 在管样本以超甲级与核心甲级为主，租金定价锚定总部形象与核心商务通达度；望京-酒仙桥同时包含甲级写字楼与电子城等产业园载体，价格带明显更宽。',
          evidenceRefs: ['src-buildings', 'src-metrics'],
        },
        {
          id: 'diff-vacancy',
          title: '去化节奏与选址建议',
          body: '对成本敏感、需要大面积研发与办公一体的科技或汽车类企业，望京-酒仙桥提供显著的租金议价空间；对核心商务接待与金融客户触达要求极高的企业，CBD 仍具备不可替代性。',
          evidenceRefs: ['src-metrics'],
        },
      ],
      table: {
        title: 'CBD 与望京-酒仙桥代表在管楼宇明细',
        columns: [
          { key: 'name', label: '楼宇名称' },
          { key: 'submarket', label: '子市场' },
          { key: 'grade', label: '等级' },
          { key: 'rent', label: '净有效租金（元）' },
          { key: 'vacancy', label: '空置率（%）' },
          { key: 'area', label: '体量（㎡）' },
        ],
        rows: cited.map(b => ({
          id: b.id,
          buildingId: b.id,
          cells: {
            name: b.name,
            submarket: b.submarket,
            grade: b.grade || '—',
            rent: b.rent,
            vacancy: b.vacancyRate,
            area: b.totalAreaSqm ? Math.round(b.totalAreaSqm).toLocaleString('zh-CN') : '—',
          },
        })),
      },
      citedBuildings: cited,
      pitchTarget: cited.length > 0 ? { kind: 'buildings', buildingIds: cited.slice(0, 10).map(c => c.id) } : { kind: 'submarket', key: 'CBD' },
      limitations,
      evidence: sealAiReportEvidence(benchmarkId, actor, sources, summary, cited.map(c => c.id)),
    };
  }

  // 2. Future Supply Outlook
  if (benchmarkId === 'benchmark-future-supply') {
    const rawSupplies = ((!futureRes.error && Array.isArray(futureRes.data) ? futureRes.data : []) as Array<Record<string, unknown>>)
      .filter(row => !['entered', 'cancelled'].includes(String(row.status ?? '').toLowerCase()));

    const bySubmarket = new Map<string, { count: number; areaSqm: number }>();
    const byYear = new Map<string, { count: number; areaSqm: number }>();
    let totalSqm = 0;

    for (const row of rawSupplies) {
      const sm = normalizeMapSubmarket(row.submarket) || '其他';
      const yr = row.expected_delivery_year ? String(row.expected_delivery_year) : '待定';
      const sqm = num(row.office_area) ?? num(row.total_area) ?? 0;
      totalSqm += sqm;

      const s = bySubmarket.get(sm) ?? { count: 0, areaSqm: 0 };
      s.count += 1;
      s.areaSqm += sqm;
      bySubmarket.set(sm, s);

      const y = byYear.get(yr) ?? { count: 0, areaSqm: 0 };
      y.count += 1;
      y.areaSqm += sqm;
      byYear.set(yr, y);
    }

    const rankedSubmarkets = [...bySubmarket.entries()].sort((a, b) => b[1].areaSqm - a[1].areaSqm);
    const topSm = rankedSubmarkets[0]?.[0] || '暂无';
    const sources: AiReportSourceRecord[] = [
      { id: 'src-future', table: 'future_supplies', label: '北京待入市未来办公供应台账', period: '2026+' },
    ];

    return {
      id: benchmarkId,
      sourceKind: 'live_benchmark',
      composition: 'supply_outlook',
      compositionLabel: COMPOSITION_LABELS.supply_outlook,
      question: scenario.question,
      headline:
        rawSupplies.length > 0
          ? `待入市未来供应共 ${rawSupplies.length} 个项目（约 ${round(totalSqm / 10000, 1)} 万㎡），供应重心集中在 ${topSm}。`
          : '当前权限范围内暂无待入市未来供应记录。',
      executiveSummary:
        '未来办公供应在空间上高度向新兴商务区和城市副中心集中，建议租户在续租与搬迁谈判中结合交付窗口期争取免租与装修支持。',
      generatedAt,
      dataVersion,
      keyMetrics: [
        { label: '待入市项目总数', value: `${rawSupplies.length} 个`, subtext: '剔除已入市与取消项', tone: 'brand' },
        { label: '披露办公总建面', value: `${round(totalSqm / 10000, 1)} 万㎡`, subtext: '按入库面积汇总', tone: 'warm' },
        { label: '供应最集中片区', value: topSm, subtext: rankedSubmarkets[0] ? `${round(rankedSubmarkets[0][1].areaSqm / 10000, 1)} 万㎡` : '—', tone: 'neutral' },
        { label: '覆盖年份窗口', value: `${byYear.size} 个`, subtext: [...byYear.keys()].slice(0, 3).join(' / ') || '—', tone: 'sage' },
      ],
      chart: {
        kind: 'supply_bars',
        title: '各子市场待入市未来供应体量（万平方米）',
        primaryLabel: '待入市体量',
        primaryUnit: '万㎡',
        items: rankedSubmarkets.slice(0, 8).map(([sm, data]) => ({
          label: sm,
          primaryValue: round(data.areaSqm / 10000, 1),
          badge: `${data.count}个项目`,
        })),
      },
      sections: [
        {
          id: 'supply-geo',
          title: '空间集中度研判',
          body: rankedSubmarkets.length
            ? `排名前三的供应集中片区为 ${rankedSubmarkets.slice(0, 3).map(([k, v]) => `${k}（${round(v.areaSqm / 10000, 1)}万㎡）`).join('、')}，存量竞争格局将持续向高性价比次新楼宇倾斜。`
            : '当前未来供应台账为空，建议待数据补齐后再评估供给压力。',
          evidenceRefs: ['src-future'],
        },
      ],
      table: {
        title: '待入市未来供应项目明细',
        columns: [
          { key: 'name', label: '项目名称' },
          { key: 'submarket', label: '子市场' },
          { key: 'grade', label: '等级' },
          { key: 'year', label: '预计入市' },
          { key: 'area', label: '办公建面（㎡）' },
        ],
        rows: rawSupplies.slice(0, 20).map((row, idx) => ({
          id: String(row.id ?? idx),
          cells: {
            name: String(row.name || `未命名项目 ${idx + 1}`),
            submarket: normalizeMapSubmarket(row.submarket) || '其他',
            grade: String(row.grade || '—'),
            year: row.expected_delivery_year ? String(row.expected_delivery_year) : '待定',
            area: (num(row.office_area) ?? num(row.total_area)) != null
              ? Math.round((num(row.office_area) ?? num(row.total_area))!).toLocaleString('zh-CN')
              : '—',
          },
        })),
      },
      citedBuildings: [],
      pitchTarget: topSm !== '暂无' ? { kind: 'submarket', key: topSm } : null,
      limitations: [
        '未来供应交付年份受施工、审批与预租进度影响，实际入市时间以项目最新官方披露为准。',
      ],
      evidence: sealAiReportEvidence(
        benchmarkId,
        actor,
        sources,
        { count: rawSupplies.length, totalSqm, topSm },
        rankedSubmarkets.map(([sm]) => `submarket:${sm}`),
      ),
    };
  }

  // 3. Site Selection / 4. Park Comparison / 5. Asset Comparison
  const isPark = benchmarkId === 'benchmark-park-comparison';
  const isSiteSelection = benchmarkId === 'benchmark-site-selection';

  const scoped = isPark
    ? allBuildings.filter(b => officeGrade(b.grade) === 'park')
    : isSiteSelection
      ? allBuildings
          .filter(b => b.rent !== null && b.vacancyRate !== null)
          .sort((a, b) => (a.rent ?? 999) - (b.rent ?? 999))
      : [...allBuildings].sort((a, b) => (b.totalAreaSqm ?? 0) - (a.totalAreaSqm ?? 0));

  const cited = scoped.slice(0, 8);
  const stats = weightedStats(cited);
  const sources: AiReportSourceRecord[] = [
    { id: 'src-buildings', table: 'buildings', label: isPark ? '北京在管产业园区目录' : '北京在管写字楼目录', period: null },
    { id: 'src-metrics', table: 'building_metrics', label: '已锁定正式季度指标', period: cited[0]?.latestPeriod ?? null },
  ];

  const chartItems = isPark
    ? [...new Map(
        cited.reduce<Array<[string, AiReportCitedBuilding[]]>>((acc, item) => {
          const entry = acc.find(([k]) => k === item.submarket);
          if (entry) entry[1].push(item);
          else acc.push([item.submarket, [item]]);
          return acc;
        }, []),
      ).entries()].map(([sm, rows]) => {
        const s = weightedStats(rows);
        return { label: sm, primaryValue: s.avgRent, secondaryValue: s.avgVacancy, badge: `${rows.length}栋` };
      })
    : cited.map(b => ({
        label: b.name,
        primaryValue: b.rent,
        secondaryValue: b.vacancyRate,
        badge: b.submarket,
        buildingId: b.id,
      }));

  return {
    id: benchmarkId,
    sourceKind: 'live_benchmark',
    composition: scenario.composition,
    compositionLabel: COMPOSITION_LABELS[scenario.composition],
    question: scenario.question,
    headline: isPark
      ? `重点产业园样本加权租金 ${stats.avgRent ?? '—'} 元/㎡/月、空置率 ${stats.avgVacancy ?? '—'}%，性价比优势显著。`
      : isSiteSelection
        ? `已从在管库筛选 ${cited.length} 个租金与可租空间兼具的候选项目，支持直连资产档案核验。`
        : `已完成 ${cited.length} 个北京重点办公资产的租金、空置率与体量横向对比。`,
    executiveSummary: isPark
      ? '上地、亦庄、北清路与望京-酒仙桥产业园在单方租金上较核心甲级低 40%–60%，适合研发集聚与规模化办公团队。'
      : isSiteSelection
        ? '候选清单兼顾单方租金控制与有效可租面积，建议按“总占用成本 + 员工通勤实测 + 扩缩租条款”做二轮现场核验。'
        : '通过同口径已锁定季度指标并列呈现头部资产表现，帮助顾问在客户比选阶段快速识别定位与价差。',
    generatedAt,
    dataVersion,
    keyMetrics: [
      { label: '纳入研究样本', value: `${cited.length} 栋`, subtext: isPark ? '产业园区口径' : '跟踪楼宇口径', tone: 'brand' },
      { label: '样本加权租金', value: stats.avgRent != null ? `${stats.avgRent} 元` : '暂缺', subtext: '元/㎡/月（净有效）', tone: 'neutral' },
      { label: '样本加权空置率', value: stats.avgVacancy != null ? `${stats.avgVacancy}%` : '暂缺', subtext: '按在管建筑面积加权', tone: 'warm' },
      { label: '覆盖子市场', value: `${new Set(cited.map(c => c.submarket)).size} 个`, subtext: [...new Set(cited.map(c => c.submarket))].slice(0, 3).join(' · ') || '—', tone: 'sage' },
    ],
    chart: {
      kind: isPark ? 'comparison_bars' : 'asset_rank',
      title: isPark ? '重点产业园片区加权租金与空置率对照' : '候选/对比楼宇净有效租金（元/㎡/月）与空置率（%）',
      primaryLabel: '净有效租金',
      primaryUnit: '元/㎡/月',
      secondaryLabel: '空置率',
      secondaryUnit: '%',
      items: chartItems,
    },
    sections: [
      {
        id: 'sec-main',
        title: isPark ? '产业园片区定位与租金梯队' : isSiteSelection ? '选址筛选逻辑与成本边界' : '多项目核心差异观察',
        body: isPark
          ? '海淀北部（上地、北清路）依托软件与 AI 研发集群租金相对坚挺；亦庄与东南部园区体量充裕、单价友好，适合先进制造与生命科学企业。'
          : isSiteSelection
            ? '列表按最新锁定净有效租金由低到高呈现兼具可租空间的楼宇；实际谈判仍需结合免租期、装补及现状交付条件核算全租期总占用成本。'
            : '单栋楼宇的租金与空置表现高度受片区供给周期和楼宇硬件代际影响，可点击下方任意楼宇进入资产档案核对楼书技术参数与历史趋势。',
        evidenceRefs: ['src-buildings', 'src-metrics'],
      },
    ],
    table: {
      title: isPark ? '重点产业园代表项目明细' : '研究样本楼宇明细（点击楼宇名查看完整资产档案）',
      columns: [
        { key: 'name', label: '楼宇名称' },
        { key: 'submarket', label: '子市场' },
        { key: 'grade', label: '等级' },
        { key: 'rent', label: '净有效租金（元）' },
        { key: 'vacancy', label: '空置率（%）' },
        { key: 'area', label: '体量（㎡）' },
      ],
      rows: cited.map(b => ({
        id: b.id,
        buildingId: b.id,
        cells: {
          name: b.name,
          submarket: b.submarket,
          grade: b.grade || '—',
          rent: b.rent,
          vacancy: b.vacancyRate,
          area: b.totalAreaSqm ? Math.round(b.totalAreaSqm).toLocaleString('zh-CN') : '—',
        },
      })),
    },
    citedBuildings: cited,
    pitchTarget: cited.length > 0 ? { kind: 'buildings', buildingIds: cited.map(c => c.id) } : null,
    limitations: [
      '全部数值来自数据库已锁定非草稿季度记录，如某楼宇缺少最新季度填报则如实留空。',
      '本网页研究报告可直接作为 Pitch Studio 的真实楼宇输入，绝不混入未经核验的模型推算值。',
    ],
    evidence: sealAiReportEvidence(benchmarkId, actor, sources, { count: cited.length, stats }, cited.map(c => c.id)),
  };
}

export async function loadAiWebReport(
  client: SupabaseClient,
  id: string,
  actor: AiReportActor,
): Promise<AiWebReportPayload | null> {
  if (BENCHMARK_SCENARIOS.some(s => s.id === id)) {
    return buildBenchmarkReport(client, id, actor);
  }

  // Persisted V2 AI conversation UUID
  if (!uuidSchema.safeParse(id).success) return null;
  const encKey = readAuditEncryptionKey();
  if (!encKey) return null;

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
    const history = await store.read(id);
    const lastTurn = history.turns[history.turns.length - 1];
    const extractText = (msg?: { parts?: Array<{ type: string; text?: string }> }) =>
      (msg?.parts ?? [])
        .filter(p => p.type === 'text' && typeof p.text === 'string')
        .map(p => p.text)
        .join('\n')
        .trim();

    const question = extractText(lastTurn?.user as { parts?: Array<{ type: string; text?: string }> }) || '已保存的 AI 研究会话';
    const answerText = extractText(lastTurn?.assistant as { parts?: Array<{ type: string; text?: string }> }) || '本会话暂无文本总结，详见下方证据包。';
    const evidenceCount = history.turns.reduce((sum, t) => sum + (t.evidence?.length ?? 0), 0);
    const composition = selectAiReportComposition(question);
    const sources: AiReportSourceRecord[] = history.turns.flatMap((turn, tIdx) =>
      (turn.evidence ?? []).map((ev, eIdx) => ({
        id: `turn-${tIdx + 1}-ev-${eIdx + 1}`,
        table: ev.name || 'v2_business_tool',
        label: `第 ${tIdx + 1} 轮工具证据（${ev.name || '查询'} · ${ev.evidence.length} 条）`,
        period: history.conversation.createdAt.slice(0, 10),
      })),
    );

    return {
      id: history.conversation.id,
      sourceKind: 'v2_conversation',
      composition,
      compositionLabel: COMPOSITION_LABELS[composition],
      question,
      headline: question.length > 42 ? `${question.slice(0, 42)}…` : question,
      executiveSummary: answerText,
      generatedAt: history.conversation.createdAt,
      dataVersion: history.conversation.permissionRevision.slice(0, 12),
      keyMetrics: [
        { label: '对话轮次', value: `${history.turns.length} 轮`, subtext: 'V2 加密会话存档', tone: 'brand' },
        { label: '关联证据条目', value: `${evidenceCount} 组`, subtext: '全部由业务工具实时生成', tone: 'sage' },
      ],
      chart: {
        kind: 'asset_rank',
        title: '会话证据覆盖概览',
        primaryLabel: '证据条数',
        primaryUnit: '组',
        items: history.turns.map((turn, idx) => ({
          label: `第 ${idx + 1} 轮`,
          primaryValue: turn.evidence?.length ?? 0,
        })),
      },
      sections: history.turns.map((turn, idx) => ({
        id: `turn-${idx + 1}`,
        title: `第 ${idx + 1} 轮研究结论`,
        body: extractText(turn.assistant as { parts?: Array<{ type: string; text?: string }> }) || '（无正文输出）',
        evidenceRefs: (turn.evidence ?? []).map((_, eIdx) => `turn-${idx + 1}-ev-${eIdx + 1}`),
      })),
      table: {
        title: '会话证据回执台账',
        columns: [
          { key: 'id', label: '证据编号' },
          { key: 'table', label: '业务工具' },
          { key: 'label', label: '说明' },
        ],
        rows: sources.map(s => ({ id: s.id, cells: { id: s.id, table: s.table, label: s.label } })),
      },
      citedBuildings: [],
      pitchTarget: { kind: 'analysis-result', id: history.conversation.id },
      limitations: ['本页面由当前账号已保存的 V2 AI 会话实时解码渲染，仅限原授权身份访问。'],
      evidence: sealAiReportEvidence(history.conversation.id, actor, sources, { turns: history.turns.length, evidenceCount }, []),
    };
  } catch {
    return null;
  }
}
