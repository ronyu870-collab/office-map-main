import { industryDrivers } from '../reportContent';
import { surveyModel, type SurveyModel } from './surveyModel';

function pct(value: number) {
  return value.toFixed(1) + '%';
}

export function buildEditorialContent(model: SurveyModel = surveyModel) {
  const f = model.findings;
  const [year, month] = model.edition.split('-');
  return {
    title: '中国内地企业办公需求洞察',
    issue: year + ' 年 ' + Number(month) + ' 月刊',
    surveyPeriod: '调研实施日期未确认',
    sampleNote: '调查结果来自中国内地受访企业租户。多选题逐项列出受访者选择占比，比例保留一位小数。',
    findings: {
      sectors: f.financialServices === null || f.technology === null || f.professionalServices === null ? null
        : '受访企业中，金融服务与金融科技占 ' + pct(f.financialServices)
          + '，科技、互联网、通信与媒体占 ' + pct(f.technology) + '，专业服务占 ' + pct(f.professionalServices) + '。',
      stages: f.optimizationOrConsolidation === null || f.optimization === null || f.consolidation === null
        ? null : {
          headline: '受访企业中，' + pct(f.optimizationOrConsolidation) + ' 处于优化或整合阶段。',
          detail: '优化阶段 ' + pct(f.optimization) + '，整合阶段 ' + pct(f.consolidation) + '。',
        },
      priorities: f.efficiency === null || f.costControl === null ? null
        : pct(f.efficiency) + ' 的受访企业把提升生产力与效率列为首要目标，'
          + pct(f.costControl) + ' 选择控制成本和资本支出。',
      location: f.locationCost === null ? null
        : '在选址因素多选题中，' + pct(f.locationCost) + ' 的受访企业选择了成本与租金。',
      clusters: f.highClusterFit === null ? null
        : pct(f.highClusterFit) + ' 的受访企业认为所在产业集群的匹配程度高或较高。',
      portfolio: f.distributedOffices === null ? null
        : pct(f.distributedOffices) + ' 的受访企业采用多中心、多城市或混合式布局，或在总部之外设置多个卫星办公点。',
      lease: f.costConcern === null ? null
        : '受访企业中，' + pct(f.costConcern) + ' 担心支付高于市场水平的成本。',
      readiness: f.readiness === null ? null
        : '在战略准备度一题中，' + pct(f.readiness) + ' 的受访企业认为现有办公策略能支持企业发展并适应变化，或加速企业发展。',
      workplace: f.workplace === null ? null
        : '在工作场所对人才的影响一题中，' + pct(f.workplace) + ' 的受访企业选择了“满足基本需求和开发优势”或“强大的差异化因素”。',
      sustainability: f.sustainability === null ? null
        : pct(f.sustainability) + ' 的受访企业将降本增效列为推动可持续发展的主要因素。',
      advisors: f.advisorIntelligence === null || f.advisorCostControl === null || f.advisorNegotiation === null
        ? null : '在顾问价值多选题中，市场情报收集的选择比例为' + pct(f.advisorIntelligence)
          + '，风险与成本控制为' + pct(f.advisorCostControl) + '，执行与谈判为' + pct(f.advisorNegotiation) + '。',
    },
    application: {
      title: '北京看楼应用建议',
      note: '以下建议按三类行业的看楼场景整理。调查资料未提供分行业交叉统计。',
      industries: industryDrivers.map(({ name, validate }) => ({ name, suggestion: validate })),
    },
  };
}

export const editorialContent = buildEditorialContent();
