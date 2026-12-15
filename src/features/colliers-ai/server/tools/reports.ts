import 'server-only';
import type { z } from 'zod';
import { industryDrivers, sourceNotes, strategyPaths, surveyCaption, surveyPlots } from '@/src/app/occupier-insights/reportContent';
import { researchEditions } from '@/src/config/quarterlyResearch';
import { accessPolicy, mayReadBusinessEvidence, type BusinessQueryContext, type Quarter } from '@/src/lib/business-core';
import { loadQuarterlyFlagshipPayload } from '@/src/lib/quarterly-research/flagshipAdapter';
import type { QuarterlyFlagshipPayload } from '@/src/lib/quarterly-research/flagshipTypes';
import type { SourceRef } from '@/src/lib/business-core/queries/contracts';
import { deliverEditorialResult, readDigest, requireCatalog } from './project';
import type { toolSchemas } from './schemas';

type ReportSection = { key: string; topic: string; finding: string; locations?: readonly string[] };
const occupierEdition = '2026-11';
const columns = [
  ['report', '报告名称'], ['edition', '期次'], ['type', '报告类型'], ['topic', '主题'], ['finding', '核心观点与数据'],
].map(([key, label]) => ({ key, label, unit: null }));
const sentence = (...parts: (string | undefined)[]) => parts.filter(Boolean).join('；');
const dataPoint = (label: string, value: number | null, unit: string) => value === null ? undefined : `${label} ${value}${unit}`;

function quarterlySections(report: QuarterlyFlagshipPayload, detail: boolean): ReportSection[] {
  const city = report.citySummary;
  const cityLocations = [city.source, ...report.metrics.filter(row => row.period === report.edition && row.isCitywide).map(row => row.source)];
  const cityFinding = sentence(
    report.scope,
    dataPoint('存量', city.stock10kSqm, ' 万㎡'),
    dataPoint('租金', city.rent, ' 元/㎡/月'),
    dataPoint('空置率', city.vacancy, '%'),
    dataPoint('本季新增供应', city.supply, ' 万㎡'),
    dataPoint('本季净吸纳量', city.absorption, ' 万㎡'),
  );
  const markets = report.metrics.filter(row => row.period === report.edition && !row.isCitywide && row.isCoreSubmarket);
  const highRent = markets.filter(row => row.rent !== null && row.valueStatus.rent === 'reported').sort((a, b) => b.rent! - a.rent!)[0];
  const highVacancy = markets.filter(row => row.vacancy !== null && row.valueStatus.vacancy === 'reported').sort((a, b) => b.vacancy! - a.vacancy!)[0];
  const industry = report.industry.items.filter(item => item.status === 'reported');
  const forecast = report.forecast.years.flatMap((year, index) => {
    const area = report.forecast.seriesA[index];
    return Number.isFinite(area) ? [`${year.slice(0, 4)}年 ${area} ${report.forecast.unit}`] : [];
  });
  const projectGroups = [['CBD', report.projects.cbd], ['丽泽', report.projects.lize], ['通州运河商务区', report.projects.canal]] as const;
  const sections: ReportSection[] = [
    { key: 'city', topic: '全市行情、租金与空置率', finding: cityFinding, locations: cityLocations },
    { key: 'outlook', topic: report.conclusions.headline || '主要结论与市场展望', locations: [report.editorialSource],
      finding: sentence(report.headline, report.conclusions.analysis || report.intro) },
    { key: 'markets', topic: '核心子市场分化', locations: [highRent?.source ?? '', highVacancy?.source ?? ''], finding: sentence(
      highRent && dataPoint(`${highRent.area}租金居披露子市场首位`, highRent.rent, ' 元/㎡/月'),
      highVacancy && dataPoint(`${highVacancy.area}空置率居披露子市场首位`, highVacancy.vacancy, '%')) },
    { key: 'demand', topic: '办公需求、净吸纳量与成交行业', locations: [city.source, industry.length ? report.industry.source : ''], finding: sentence(
      dataPoint('本季净吸纳量', city.absorption, ' 万㎡'), dataPoint('上季净吸纳量', city.absorptionPrevious, ' 万㎡'),
      dataPoint('本年累计净吸纳量', city.absorptionYtd, ' 万㎡'),
      industry.length ? sentence(report.industry.basis, industry.map(item => `${item.name} ${item.value}%`).join('、'), report.industry.scopeNote) : undefined) },
    { key: 'supply', topic: '新增供应与后续预测', locations: [city.source, forecast.length ? report.forecast.source : ''], finding: sentence(
      dataPoint('本季新增供应', city.supply, ' 万㎡'), forecast.length ? `甲级新增供应预测 ${forecast.join('、')}` : undefined) },
    ...projectGroups.map(([area, group], index) => ({
      key: `projects-${index}`, topic: `${area}代表项目`, locations: [group.source],
      finding: sentence(group.note, group.items.map(project => project.deliveryYear
        ? `${project.name}（报告所列交付时间 ${project.deliveryYear}）` : project.name).join('、')),
    })),
  ];
  if (detail) sections.push(
    ...report.conclusions.threePoints.map(({ label, text }, index) => ({ key: `conclusion-${index}`, topic: label, finding: text,
      locations: [[city.source], cityLocations, [report.forecast.source]][index] })),
    ...markets.map((row, index) => ({ key: `market-${index}`, topic: `${row.area}行情`, locations: [row.source], finding: sentence(
      row.valueStatus.rent === 'reported' ? dataPoint('租金', row.rent, ' 元/㎡/月') : undefined,
      row.valueStatus.vacancy === 'reported' ? dataPoint('空置率', row.vacancy, '%') : undefined,
      dataPoint('存量', row.stock10kSqm, ' 万㎡')) })),
  );
  return sections.filter(section => section.finding);
}

function quarterlyOriginal(report: QuarterlyFlagshipPayload, locations: ReportSection['locations']): NonNullable<SourceRef['original']> {
  const location = [...new Set(locations?.filter(Boolean))].join('、');
  const page = location.match(/^(?:\d{4}Q[1-4]:)?P(\d+)\/S\d+$/)?.[1];
  return { documentId: report.reportFile || report.sourceLabel, version: report.sourceSha256 || report.sourceVersion,
    ...(location && { location }), ...(page && { page: Number(page) }) };
}

const surveyTopics: Record<keyof typeof surveyPlots, string> = {
  sectors: '受访企业行业分布', stages: '受访企业发展阶段', priorities: '企业增长与办公优先事项',
  location: '选址优先级：成本、客户区位、人才与政策', clusters: '产业集群与选址匹配', portfolio: '办公布局策略',
  lease: '租赁痛点与风险', workplace: '工作场所与人才生产力', sustainability: '绿色办公与可持续运营',
  readiness: '企业办公策略准备度', advisors: '房地产顾问服务需求',
};

function occupierSections(detail: boolean): ReportSection[] {
  const surveys = (Object.keys(surveyPlots) as (keyof typeof surveyPlots)[]).map(key => ({
    key, topic: surveyTopics[key],
    finding: sentence((detail ? surveyPlots[key] : surveyPlots[key].slice(0, 4)).map(([label, pct]) => `${label} ${pct}%`).join('、'),
      surveyCaption(key)),
  }));
  return [
    ...surveys,
    { key: 'summary', topic: sourceNotes[10][0], finding: sourceNotes[10][1] },
    ...industryDrivers.map(({ name, intro, points }, index) => ({
      key: `industry-${index}`, topic: `${name}选址考虑`, finding: sentence(intro, points.join('、')),
    })),
    ...strategyPaths.map(({ name, lead, suitable }, index) => ({
      key: `strategy-${index}`, topic: name, finding: sentence(lead, suitable),
    })),
  ];
}

const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });
const normalize = (value: string) => value.normalize('NFKC').toLowerCase();
function matchResearch<T extends { values: Record<string, string> }>(entries: T[], query: string | undefined) {
  if (!query) return entries;
  const phrase = normalize(query);
  const words = [...new Set(Array.from(segmenter.segment(phrase))
    .filter(({ isWordLike, segment }) => isWordLike && segment.length > 1).map(({ segment }) => segment))];
  const terms = words.filter(word => !['北京', '报告', '研究', '哪些', '怎么', '情况', '分析'].includes(word));
  return entries.map(entry => {
    const { topic, finding, report } = entry.values;
    const heading = normalize(topic), body = normalize(finding), title = normalize(report);
    const score = (heading.includes(phrase) ? 12 : body.includes(phrase) ? 8 : title.includes(phrase) ? 4 : 0)
      + terms.reduce((total, term) => total + (heading.includes(term) ? 3 : body.includes(term) ? 1 : 0), 0);
    return { entry, score };
  }).filter(({ score }) => score > 0).sort((a, b) => b.score - a.score).slice(0, 20).map(({ entry }) => entry);
}

export async function readResearchReports(context: BusinessQueryContext, input: z.infer<typeof toolSchemas.search_research_reports>) {
  const { actor, authority } = await requireCatalog(context);
  const { query, reportType = 'all', edition } = input;
  const requested = edition?.normalize('NFKC').replace(/\s+/g, '').toUpperCase();
  const editions = reportType === 'occupier' ? [] : researchEditions.filter(available => !requested || available === requested);
  // Assemble from the report itself, without looking up live project files or illustrative history.
  const reports = await Promise.all(editions.map(available => loadQuarterlyFlagshipPayload(available, actor)));
  const quarterly = reports.flatMap(report => {
    const period: Quarter = { year: Number(report.edition.slice(0, 4)), quarter: Number(report.edition.at(-1)) as Quarter['quarter'] };
    return quarterlySections(report, !!query).map(({ key, topic, finding, locations }) => {
      const original = quarterlyOriginal(report, locations);
      return { id: `${report.edition}-${key}`, values: { report: report.title, edition: report.edition, type: '北京写字楼季度研究',
        topic, finding, citation: [original.documentId, original.location].filter(Boolean).join(' · ') },
      source: { table: 'quarterly_research', recordId: report.edition, recordVersion: original.version, original,
        period, businessAsOf: null, recordedAt: null, verification: 'verified_original' as const } };
    });
  });
  const includeOccupier = reportType !== 'quarterly' && (!requested || requested === occupierEdition);
  const occupier = includeOccupier ? occupierSections(!!query).map(({ key, topic, finding }) => ({
    id: `occupier-${key}`, values: { report: '企业租户洞察报告', edition: occupierEdition, type: '中国内地企业租户调研解读', topic, finding },
    source: { table: 'occupier_insights', recordId: occupierEdition, recordVersion: readDigest([key, topic, finding]),
      period: null, businessAsOf: null, recordedAt: null, verification: 'verified_original' as const },
  })) : [];
  const entries = matchResearch([...quarterly, ...occupier], query);
  const limitations = [
    ...(entries.some(entry => entry.source.table === 'quarterly_research') ? ['季度报告采用各期披露的研究样本和预测口径，适合引用该期市场判断。'] : []),
    ...(entries.some(entry => entry.source.table === 'occupier_insights') ? ['租户洞察引用中国内地独立调查，百分比为受访样本占比。'] : []),
  ];
  await mayReadBusinessEvidence(context, authority.permissionRevision);
  const shownColumns = entries.some(entry => entry.source.table === 'quarterly_research')
    ? [...columns, { key: 'citation', label: '原件出处', unit: null }] : columns;
  return deliverEditorialResult('search_research_reports', input, shownColumns, entries,
    accessPolicy(actor, { ...authority, classification: 'confidential', exportAllowedAtRead: authority.grants.includes('export:internal') }),
    limitations, requested ?? null);
}
