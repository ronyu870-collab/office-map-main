import { describe, expect, it } from 'vitest';
import { surveyPlots, type SurveyDatum, type SurveyPlot } from '../reportContent';
import { buildEditorialContent, editorialContent } from './editorialContent';
import { buildSurveyModel, surveyModel, type SurveyTopic } from './surveyModel';

describe('受访企业数据模型', () => {
  it('完整保留十一题六十二项，一位小数与图形宽度均来自同一个 0–100% 原比例', () => {
    expect(surveyModel.complete).toBe(true);
    expect(surveyModel.scale).toEqual([0, 100]);
    expect(surveyModel.questions).toHaveLength(11);
    expect(surveyModel.valueCount).toBe(62);
    for (const question of surveyModel.questions) {
      expect(question.provenance).toMatchObject({
        edition: '2026-11', observationPeriod: null, periodKind: 'unconfirmed',
        unit: '%', status: 'survey_sample', review: 'accepted',
      });
      expect(question.data).toEqual(surveyPlots[question.id].map(([label, percentage]) => ({
        label, percentage, display: percentage.toFixed(1) + '%', barWidth: percentage.toFixed(1) + '%',
      })));
    }
  });

  it('三道多选题不会被归一化，各自保留原来的选项比例', () => {
    const multiple = surveyModel.questions.filter(question => question.multiple);
    expect(multiple.map(question => question.id)).toEqual(['location', 'lease', 'advisors']);
    for (const { data, provenance } of multiple) {
      expect(data.reduce((sum, row) => sum + row.percentage, 0)).toBeCloseTo(300);
      expect(provenance.scopeStatement).toContain('多选');
    }
  });

  it('题目与选项全部乱序不改变任何合计或文案', () => {
    const reordered = Object.fromEntries(
      Object.entries(surveyPlots).reverse().map(([id, rows]) => [id, [...rows].reverse()]),
    );
    const result = buildSurveyModel(reordered);
    expect(result.complete).toBe(true);
    expect(result.findings).toEqual(surveyModel.findings);
    expect(buildEditorialContent(result)).toEqual(editorialContent);
    expect(result.findings).toMatchObject({
      optimization: 45.7, consolidation: 25.9, optimizationOrConsolidation: 71.6, costConcern: 90.1,
      highClusterFit: 67.9, distributedOffices: 59.2, workplace: 77.8, readiness: 77.8,
      advisorIntelligence: 92.6, advisorCostControl: 88.9, advisorNegotiation: 72.8,
    });
  });

  it('缺题时隐藏该项及合计，不影响其他独立问题', () => {
    const input: Partial<Record<SurveyTopic, SurveyPlot>> = { ...surveyPlots };
    delete input.stages;
    const result = buildSurveyModel(input);
    expect(result.complete).toBe(false);
    expect(result.findings.optimizationOrConsolidation).toBeNull();
    expect(buildEditorialContent(result).findings.stages).toBeNull();
    expect(result.findings.costConcern).toBe(90.1);
    expect(JSON.stringify(buildEditorialContent(result))).not.toMatch(/71\.6|45\.7|25\.9|NaN|undefined/);
  });

  it.each(['readiness', 'workplace'] as const)('%s 缺项只撤回本题的 77.8%%，保留另一题和顾问价值', id => {
    const model = buildSurveyModel({ ...surveyPlots, [id]: surveyPlots[id].slice(1) });
    const copy = buildEditorialContent(model).findings;
    expect(model.complete).toBe(false);
    expect(copy[id]).toBeNull();
    expect(copy[id === 'readiness' ? 'workplace' : 'readiness']).toContain('77.8%');
    expect(copy.advisors).toContain('92.6%');
  });

  it('真实零值有效，任何题目或选项缺失均可识别', () => {
    const lease = surveyPlots.lease.map(([label, pct]): SurveyDatum =>
      [label, label === '支付高于市场水平的成本' ? 0 : pct]);
    const model = buildSurveyModel({ ...surveyPlots, lease });
    expect(model.findings.costConcern).toBe(0);
    expect(buildEditorialContent(model).findings.lease).toContain('0.0%');
    for (const [id, rows] of Object.entries(surveyPlots)) {
      for (const [label] of rows) {
        const modified = buildSurveyModel({ ...surveyPlots, [id]: rows.filter(row => row[0] !== label) });
        expect(modified.complete).toBe(false);
        expect(modified.questions.find(row => row.id === id)).toMatchObject({
          complete: false, outputs: [], provenance: { review: 'pending' },
        });
      }
    }
  });

  it('单选合计仅允许逐项保留一位小数的舍入误差，严重偏离时撤回本题结论', () => {
    const withOptimization = (percentage: number) => buildSurveyModel({
      ...surveyPlots,
      stages: surveyPlots.stages.map(([label, raw]) => [label, label === '优化阶段' ? percentage : raw]),
    });
    for (const pct of [45.5, 45.9]) {
      const model = withOptimization(pct);
      expect(model.complete).toBe(true);
      expect(model.findings.optimization).toBe(pct);
    }
    for (const pct of [45.4, 46, 10, 85]) {
      const model = withOptimization(pct);
      expect(model.complete).toBe(false);
      expect(model.questions.find(row => row.id === 'stages')).toMatchObject({
        complete: false, outputs: [], provenance: { review: 'pending' },
      });
      expect(model.findings.optimizationOrConsolidation).toBeNull();
      expect(buildEditorialContent(model).findings.stages).toBeNull();
      expect(model.findings.costConcern).toBe(90.1);
    }
  });

  it('同数目的重名、错名、越界、非数字或异常精度都阻止错误合计', () => {
    const replacement: SurveyDatum[] = [
      ['整合阶段', 45.7], ['错名', 45.7], ['优化阶段', -1], ['优化阶段', 100.1],
      ['优化阶段', NaN], ['优化阶段', Infinity], ['优化阶段', 45.71],
    ];
    for (const option of replacement) {
      const stages = surveyPlots.stages.map(row => row[0] === '优化阶段' ? option : row);
      const result = buildSurveyModel({ ...surveyPlots, stages });
      expect(result.complete).toBe(false);
      expect(result.findings.optimizationOrConsolidation).toBeNull();
      expect(buildEditorialContent(result).findings.stages).toBeNull();
    }
  });
});

describe('企业刊期、调查措辞与北京看楼应用边界', () => {
  it('刊期与调研实施时间分开，优化及整合只描述企业阶段，成本担忧不缩写为租金', () => {
    expect(editorialContent.issue).toBe('2026 年 11 月刊');
    expect(surveyModel.surveyPeriod).toBeNull();
    expect(editorialContent.surveyPeriod).toContain('未确认');
    const { stages, lease } = editorialContent.findings;
    expect(stages?.headline).toContain('71.6% 处于优化或整合阶段');
    expect(stages?.detail).toContain('优化阶段 45.7%，整合阶段 25.9%');
    expect(lease).toContain('90.1% 担心支付高于市场水平的成本');
    expect(lease).not.toContain('租金');
  });

  it('两项 77.8% 和顾问价值分别解释，三类行业只表述为北京看楼建议', () => {
    const { findings, application } = editorialContent;
    expect(Object.keys(findings)).toHaveLength(11);
    expect(findings.sectors).toMatch(/金融服务.*21\.0%.*科技.*18\.5%.*专业服务.*17\.3%/);
    expect(findings.readiness).toMatch(/战略准备度.*77\.8%.*办公策略/);
    expect(findings.workplace).toMatch(/工作场所.*77\.8%.*满足基本需求/);
    expect(findings.advisors).toMatch(/顾问价值多选题.*92\.6%.*88\.9%.*72\.8%/);
    expect(findings.advisors).not.toContain('77.8%');
    expect(application.title).toBe('北京看楼应用建议');
    expect(application.industries.map(row => row.name)).toEqual(['科技与互联网', '金融与专业服务', '生命科学与先进制造']);
    expect(application.note).toContain('未提供分行业交叉统计');
    expect(JSON.stringify(application)).not.toContain('%');
  });
});
