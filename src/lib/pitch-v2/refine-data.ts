import { z } from 'zod';
import { pitchChartFocusTypes, supportsPitchChartFocus } from './commercial-graphics';
import { computeLeaseCostModel } from './cost-model';
import { leaseCostScenarioSchema, MAX_PITCH_COMPARISON_COLUMNS, pitchSlideSchema, type PitchSlide } from './types';

export const pitchDataPresentationSchema = z.strictObject({
  recommendedIndex: z.number().int().nonnegative().nullable().optional(),
  chartType: z.enum(['bar', 'line', 'stacked-bar', 'horizontal-bar', 'donut']).optional(),
  remarkColumn: z.strictObject({ label: z.string().trim().min(1).max(14),
    values: z.array(z.string().trim().min(1).max(28)).min(1).max(4) }).optional(),
  scenarioAssumptions: leaseCostScenarioSchema.nullable().optional(),
}).refine(values => Object.keys(values).length > 0);

type Presentation = z.infer<typeof pitchDataPresentationSchema>;
const clearRecommendation = /(?:取消|清除|撤销|移除|去掉)[^，,。；;\n]{0,24}(?:首选|推荐|高亮)|(?:首选|推荐|高亮)\s*(?:取消|清除|撤销|移除|去掉)|\b(?:clear|remove|cancel|unset)\b[^,.;\n]{0,48}\b(?:recommendation|preference|highlight|focus)\b/i;
const resetScenario = /恢复(?:到|至|为)?\s*(?:默认|原始|原有|(?:测算)?基准)|清除(?:当前)?情景|\b(?:reset|clear|restore)\s+(?:(?:the|current|original|default)\s+)*(?:baseline|scenario(?: assumptions?)?|model assumptions?)\b/i;

export function refinePresentationOptions(slide: PitchSlide) {
  switch (slide.kind) {
    case 'comparison': return { choices: slide.options.map(option => option.name), remarkColumn: true };
    case 'property-gallery': return { choices: slide.properties.map(property => property.name) };
    case 'cost-model': return { choices: slide.candidates.map(candidate => candidate.buildingName), scenarioAssumptions: true };
    case 'chart-insight': return { choices: slide.chart.categories, chartType: slide.chart.type, focusChartTypes: pitchChartFocusTypes };
  }
}

export function requestsDataPresentation(text: string) {
  return {
    recommendation: clearRecommendation.test(text)
      || /高亮|突出(?:展示|显示)|(?:标记|设为|选为|取消|换|切换).{0,24}(?:首选|推荐|楼宇|选项|分类)|(?:首选|推荐).{0,16}(?:改|换|为|项)|\b(?:highlight|recommend|mark|prefer|focus on)\b|\b(?:change|switch|move)\s+(?:the\s+)?(?:recommendation|focus)\b/i.test(text),
    chart: /柱状图|折线图|条形图|圆环图|(?:改|换|切换).{0,12}图表(?:类型|样式)|\b(?:line|bar|donut) chart|(?:change|switch).{0,16}chart type/i.test(text),
    remarks: /备注列|自定义列|对比备注|\b(?:remarks?|notes?|commentary) column\b/i.test(text),
    assumptions: resetScenario.test(text)
      || /情景假设|测算假设|(?:测算|假设|模拟|按).{0,34}(?:面积|租期|押金|装修|个月|\d\s*年|平方米|㎡)|\b(?:scenario assumptions?|what.if|model assumptions?|deposit months?)\b/i.test(text),
  };
}

function approvedScenario(values: Presentation['scenarioAssumptions'], instruction: string) {
  if (values === undefined) return true;
  if (values === null) return resetScenario.test(instruction);
  const text = instruction.normalize('NFKC').replace(/(?<=\d)[,，](?=\d{3}(?:\D|$))/g, '');
  const quantities = (regex: RegExp, scale = 1) => [...text.matchAll(regex)].map(match => Number(match[1]) * scale);
  const allowed = {
    areaSqm: quantities(/(\d+(?:\.\d+)?)\s*(?:平方米|平方|平米|平\b|m2\b|sq\.?\s*m\b)/gi),
    termMonths: [...quantities(/(\d+(?:\.\d+)?)\s*(?:年|years?\b)/gi, 12),
      ...quantities(/(\d+(?:\.\d+)?)\s*(?:个?月|months?\b)/gi).filter(value => !quantities(/(?:押金|deposit)\s*(?:为|改为|按|of)?\s*(\d+(?:\.\d+)?)\s*(?:个?月|months?\b)/gi).includes(value))],
    fitOutPerSqm: quantities(/(?:装修|fit[ -]?out)\s*(?:单价|预算|为|改为|按|of|at|to|[:：])?\s*(?:RMB\s*)?(\d+(?:\.\d+)?)\s*(?:元\s*)?(?:[/每]\s*)?(?:平方米|平方|平米|平\b|m2\b|sq\.?\s*m\b)/gi),
    depositMonths: quantities(/(?:押金|deposit)\s*(?:为|改为|按|of|to|[:：])?\s*(\d+(?:\.\d+)?)\s*(?:个?月|months?\b)/gi),
  };
  return Object.entries(values).every(([field, value]) => allowed[field as keyof typeof values].includes(value));
}

function permitsRecommendation(index: number | null, instruction: string, slide?: PitchSlide) {
  const normalize = (text: string) => text.normalize('NFKC').toLowerCase();
  const text = normalize(instruction);
  const choices = (slide && refinePresentationOptions(slide)?.choices || []).map(normalize);
  const hits = (value: string) => choices.flatMap((choice, index) => {
    const at = value.indexOf(choice);
    return at < 0 ? [] : [{ index, at, length: choice.length }];
  }).sort((a, b) => a.at - b.at || b.length - a.length);
  const named = hits(text);
  if (clearRecommendation.test(text)) {
    if (index !== null) return false;
    if (!named.length) return true;
    const namedIds = new Set(named.filter(match => !named.some(other => other.length > match.length
      && other.at <= match.at && other.at + other.length >= match.at + match.length)).map(match => match.index));
    if (slide?.kind === 'comparison') return slide.options.every((option, i) => !option.recommended || namedIds.has(i));
    if (slide?.kind === 'property-gallery') return slide.properties.every((property, i) => !property.recommended || namedIds.has(i));
    if (slide?.kind === 'cost-model' && slide.recommendedBuilding) return namedIds.has(choices.indexOf(normalize(slide.recommendedBuilding)));
    if (slide?.kind === 'chart-insight' && slide.chart.focusIndex !== undefined) return namedIds.has(slide.chart.focusIndex);
    return true;
  }
  const change = /(?:从|由)([^,。;\n]+?)(?:改为|改成|换为|换成|切换至|调整为|转为|到)([^,。;\n]+)/u.exec(text)
    ?? /\bfrom\s+([^,.;\n]+?)\s+to\s+([^,.;\n]+)/u.exec(text);
  if (change && hits(change[1]).length) return index !== null && hits(change[2])[0]?.index === index;
  return index !== null && (!named.length || named.some(match => match.index === index));
}

export function permitsDataPresentation(presentation: Presentation, request: ReturnType<typeof requestsDataPresentation>, instruction: string, slide?: PitchSlide) {
  const chartTypes = {
    bar: /(?:普通|纵向)?柱状图|(?:column|vertical bar) chart/i,
    line: /折线图|line chart/i,
    'stacked-bar': /堆叠(?:条形|柱状)图|stacked bar chart/i,
    'horizontal-bar': /(?:横向柱状|条形)图|horizontal bar chart/i,
    donut: /圆环图|donut chart/i,
  } as const;
  const namedChart = (Object.keys(chartTypes) as (keyof typeof chartTypes)[]).filter(type => chartTypes[type].test(instruction));
  const chartType = namedChart.find(type => type !== 'bar') ?? namedChart[0];
  return (presentation.recommendedIndex === undefined
      || request.recommendation && permitsRecommendation(presentation.recommendedIndex, instruction, slide))
    && (presentation.chartType === undefined || request.chart && (!chartType || chartType === presentation.chartType))
    && (presentation.remarkColumn === undefined || request.remarks)
    && (presentation.scenarioAssumptions === undefined || request.assumptions && approvedScenario(presentation.scenarioAssumptions, instruction));
}

export function applyDataPresentation(slide: PitchSlide, settings: Presentation, validateAnalysis: (text: string) => boolean) {
  const capabilities = refinePresentationOptions(slide);
  if (!capabilities) return;
  const { recommendedIndex, chartType, remarkColumn, scenarioAssumptions } = settings;
  if (typeof recommendedIndex === 'number' && recommendedIndex >= capabilities.choices.length
    || chartType !== undefined && slide.kind !== 'chart-insight'
    || remarkColumn !== undefined && slide.kind !== 'comparison'
    || scenarioAssumptions !== undefined && slide.kind !== 'cost-model') return;

  const next: PitchSlide = structuredClone(slide);
  if (next.kind === 'comparison') {
    if (remarkColumn) {
      if (remarkColumn.values.length !== next.options.length || !validateAnalysis(remarkColumn.label)
        || !remarkColumn.values.every(validateAnalysis)) return;
      const existing = next.columns.find(column => column.commentary);
      if (!existing && next.columns.length >= MAX_PITCH_COMPARISON_COLUMNS) return;
      let key = existing?.key ?? 'advisor-comment';
      while (!existing && next.columns.some(column => column.key === key)) key += '-new';
      next.columns = [...next.columns.filter(column => column !== existing), { key, label: remarkColumn.label, commentary: true }];
      next.options.forEach((option, index) => { option.values[key] = remarkColumn.values[index]; });
      next.variant = 'matrix-table';
    }
    if (recommendedIndex !== undefined) next.options.forEach((option, index) => { option.recommended = recommendedIndex === index; });
  }
  if (next.kind === 'property-gallery' && recommendedIndex !== undefined) {
    next.properties.forEach((property, index) => { property.recommended = recommendedIndex === index; });
  }
  if (next.kind === 'chart-insight') {
    if (chartType && chartType !== next.chart.type) {
      if (['waterfall', 'combo'].includes(next.chart.type) || next.chart.budget !== undefined || next.chart.secondaryUnit) return;
      next.chart = { ...next.chart, type: chartType, stacked: chartType === 'stacked-bar' || undefined };
    }
    const supportsFocus = supportsPitchChartFocus(next.chart.type);
    if (typeof recommendedIndex === 'number' && !supportsFocus) return;
    if (recommendedIndex !== undefined || chartType && !supportsFocus) next.chart.focusIndex = recommendedIndex ?? undefined;
  }
  if (next.kind === 'cost-model') {
    if (recommendedIndex !== undefined) next.recommendedBuilding = typeof recommendedIndex === 'number'
      ? next.candidates[recommendedIndex].buildingName : undefined;
    if (scenarioAssumptions !== undefined) {
      next.scenarioAssumptions = scenarioAssumptions ? { ...next.scenarioAssumptions, ...scenarioAssumptions } : undefined;
      const model = computeLeaseCostModel({ ...next.assumptions, ...next.scenarioAssumptions }, next.candidates);
      if (model.rows.some(row => Object.values(row).some(value => typeof value === 'number' && !Number.isFinite(value)))) return;
    }
  }
  return pitchSlideSchema.safeParse(next).data;
}

function lockedData(slide: PitchSlide) {
  switch (slide.kind) {
    case 'comparison': {
      const columns = slide.columns.filter(column => !column.commentary);
      return [columns, slide.options.map(option => ({ name: option.name, score: option.score,
        values: columns.map(({ key }) => option.values[key]) }))];
    }
    case 'property-gallery': return slide.properties.map(property => ({ name: property.name, facts: property.facts }));
    case 'cost-model': return { assumptions: slide.assumptions, budget: slide.budget, candidates: slide.candidates };
    case 'chart-insight': {
      const { categories, series, unit, secondaryUnit, budget } = slide.chart;
      return { categories, series, unit, secondaryUnit, budget, metrics: slide.metrics };
    }
  }
}

export function preservesRefineData(before: PitchSlide, after: PitchSlide) {
  if (before.kind === 'chart-insight' && before.variant === 'kpi-band-chart' && before.metrics?.length
    && after.variant !== 'kpi-band-chart') return false;
  const protectedData = lockedData(before);
  return !protectedData || before.kind === after.kind && JSON.stringify(protectedData) === JSON.stringify(lockedData(after));
}
