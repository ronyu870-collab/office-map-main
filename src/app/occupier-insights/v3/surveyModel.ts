import type { ResearchUnit } from '@/src/lib/research-studio/researchUnit';
import { surveyPlots, surveySource, type SurveyPlot } from '../reportContent';

const issue = '2026-11';
export type SurveyTopic = keyof typeof surveyPlots;
type Option<K extends SurveyTopic> = typeof surveyPlots[K][number][0];
type SurveyInput = Partial<Record<SurveyTopic, SurveyPlot>>;
type SurveyValue = Readonly<{ label: string; percentage: number; display: string; barWidth: string }>;
type SurveyQuestion = ResearchUnit<readonly SurveyValue[]> & {
  id: SurveyTopic;
  multiple: boolean;
  complete: boolean;
};

const topics = {
  sectors: ['受访企业行业分布', 11, false],
  stages: ['企业发展阶段', 5, false],
  priorities: ['首要经营目标', 5, false],
  location: ['影响选址的因素', 6, true],
  clusters: ['产业集群匹配程度', 5, false],
  portfolio: ['办公网络布局', 5, false],
  lease: ['租赁风险担忧', 5, true],
  workplace: ['工作场所对人才的影响', 5, false],
  sustainability: ['可持续发展的主要驱动因素', 5, false],
  readiness: ['现有办公策略的战略准备度', 5, false],
  advisors: ['商业地产顾问的价值', 5, true],
} as const satisfies Record<SurveyTopic, readonly [string, number, boolean]>;

function buildQuestion(id: SurveyTopic, rows: SurveyPlot): SurveyQuestion {
  const [title, count, multiple] = topics[id];
  const expected = new Set<string>(surveyPlots[id].map(([label]) => label));
  const seen = new Set<string>();
  const data: SurveyValue[] = [];
  for (const [label, percentage] of rows) {
    if (!expected.has(label) || seen.has(label) || !Number.isFinite(percentage)
      || percentage < 0 || percentage > 100 || Number(percentage.toFixed(1)) !== percentage) continue;
    seen.add(label);
    const display = percentage.toFixed(1) + '%';
    data.push({ label, percentage, display, barWidth: display });
  }
  // 原值精确到 0.1 个百分点，单选题每项最多有 0.05 个百分点的舍入误差。
  const totalTenths = data.reduce((sum, row) => sum + Math.round(row.percentage * 10), 0);
  const complete = expected.size === count && rows.length === count && data.length === count
    && (multiple || Math.abs(totalTenths - 1000) <= count / 2);
  const question = { id, title, multiple, complete, data };
  const provenance = {
    edition: issue, observationPeriod: null, comparisonPeriod: null,
    periodKind: 'unconfirmed', status: 'survey_sample',
    unit: '%', scopeStatement: multiple ? '多选，每项为选择该项的受访者占比。' : '受访者选择占比',
    sampleBoundary: '中国内地企业租户调查样本', sourceLabel: surveySource, sourceRefs: [id],
    limitations: ['调研实施日期未确认。'],
  } as const;
  return complete
    ? { ...question, provenance: { ...provenance, review: 'accepted' }, outputs: ['reading', 'print', 'pitch'] }
    : { ...question, provenance: { ...provenance, review: 'pending' }, outputs: [] };
}

export function buildSurveyModel(input: SurveyInput = surveyPlots) {
  const ids = Object.keys(topics) as SurveyTopic[];
  const questions = ids.map(id => buildQuestion(id, input[id] ?? []));
  const valueCount = questions.reduce((count, question) => count + question.data.length, 0);
  const complete = Object.keys(input).length === 11 && questions.length === 11
    && valueCount === 62 && questions.every(question => question.complete);

  // 合计限于同一完整单选题，按十分之一个百分点相加。多选题仅可取单项。
  function value<K extends SurveyTopic>(id: K, ...labels: Option<K>[]): number | null {
    const question = questions.find(item => item.id === id);
    if (!question?.complete || (question.multiple && labels.length > 1)) return null;
    let tenths = 0;
    for (const label of labels) {
      const match = question.data.find(row => row.label === label);
      if (!match) return null;
      tenths += Math.round(match.percentage * 10);
    }
    return tenths <= 1000 ? tenths / 10 : null;
  }

  return {
    edition: issue,
    surveyPeriod: null,
    scale: [0, 100] as const,
    questions, valueCount, complete,
    findings: {
      financialServices: value('sectors', '金融服务／金融科技'),
      technology: value('sectors', '科技、互联网、通信与媒体'),
      professionalServices: value('sectors', '专业服务（法律、会计、咨询）'),
      optimization: value('stages', '优化阶段'),
      consolidation: value('stages', '整合阶段'),
      optimizationOrConsolidation: value('stages', '优化阶段', '整合阶段'),
      costConcern: value('lease', '支付高于市场水平的成本'),
      highClusterFit: value('clusters', '匹配程度高，产生明显优势', '匹配程度较高，仍有少量差距'),
      distributedOffices: value('portfolio', '多中心／多城市或混合式布局', '总部加多个卫星办公点'),
      workplace: value('workplace', '满足基本需求和开发优势', '强大的差异化因素'),
      readiness: value('readiness', '支持企业发展并适应变化', '加速企业发展'),
      advisorIntelligence: value('advisors', '市场情报收集'),
      advisorCostControl: value('advisors', '风险与成本控制'),
      advisorNegotiation: value('advisors', '执行与谈判'),
      efficiency: value('priorities', '提升生产力与效率'),
      costControl: value('priorities', '控制成本和资本支出'),
      locationCost: value('location', '成本与租金'),
      sustainability: value('sustainability', '降低成本与提升效率'),
    },
  } as const;
}

export type SurveyModel = ReturnType<typeof buildSurveyModel>;
export const surveyModel = buildSurveyModel();
