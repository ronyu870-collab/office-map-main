import { createSlide, variantSlide } from '@/src/components/pitch-v2/slide-templates';
import { isMediaImageUrl } from '@/src/lib/media-library/urls';
import { z } from 'zod';
import { pitchBudgetText, privatePitchPattern } from './brief-material';
import { isBusinessSlideKind } from './business-slides';
import { pitchMediaCatalog, pitchPhotos } from './media-catalog';
import { isScenarioLayout, storedLayoutCatalog } from './layout-catalog';
import { pitchScenarioSchema, type PitchScenario } from './scenarios';
import { pitchSlideSchema, pitchThemeIdSchema, slideKindSchema, type PitchSlide, type SlideKind } from './types';

const publicPhotos = new Set(pitchMediaCatalog.map(photo => photo.src));
const propertyPhotos = new Set([
  ...pitchMediaCatalog.filter(photo => ['market', 'interior', 'industry'].includes(photo.category)),
  pitchPhotos.dawn, pitchPhotos.twilight, pitchPhotos.headquarters, pitchPhotos.colliersAtrium,
  pitchPhotos.colliersTowers, pitchPhotos.colliersSkyline, pitchPhotos.colliersLandmark, pitchPhotos.colliersHarbour,
].map(photo => photo.src));
const privateKeys = new Set([
  'speakernotes', 'clientlogo', 'stackingreference', 'handofffingerprint', 'restrictedsource', 'privatebrief', 'briefmaterial',
  'sourcenote', 'cataloggenerated', 'budget', 'monthlybudget', 'rentbudget', 'clientbudget', 'clientbottomline', 'privatenotes', 'privatefields', 'handoff', 'contacts',
]);
const contactDetails = /(?:[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?<!\d)1[3-9]\d{9}(?!\d))/i;
const sensitiveLabel = /客户(?:名称|全称|公司|联系人)|手机|电话|邮箱|微信|客户预算|client name|contact|phone|email/i;
const pinnedSourceNote = /私有|受限|销控快照|楼层销控来源快照|项目快照|受权原件|内部原件|高力(?:国际)?正式季度数据|高力季度楼宇资料|高力(?:国际北京写字楼)?正式季度统计|成交汇总|restricted source|private project|floor availability snapshot|(?:transaction|deal) (?:summary|evidence)|Colliers (?:Beijing office data|quarterly data|building data|market statistics)/i;
const officeContent = /写字楼|商办(?:市场|租赁|项目|选址)|办公(?:选址|租赁|楼宇)|净有效租金|目标迁入|业主(?:报价|直租)|物业费|空置率|免租期|楼层销控|可租(?:面积|楼层|单元)|租赁(?:成本|条款|代理)|招商(?:代理|去化)|续租(?:或|与|对比|方案)|\b(?:office (?:leasing|market|rent|relocation|buildings?)|commercial real estate|rent(?:[- ]free| per)|(?:net effective|asking) rent|lease (?:costs?|terms?|renewal)|(?:office )?vacancy rate|landlord quot(?:e|ing)|floor availability)\b/i;
const propertyCampaign = /(?:\bCBD\b|国贸|金融街|丽泽|望京|楼宇|楼盘|大厦|商务中心)[^。！？；;\n]{0,12}(?:招商|报价)|(?:招商|报价)[^。！？；;\n]{0,12}(?:\bCBD\b|国贸|金融街|丽泽|望京|楼宇|楼盘|大厦|商务中心)|\b(?:CBD|central business district)\s+(?:leasing|tenant(?:ing)?|rental)\b|\b(?:property|building)\s+(?:lease\s+)?(?:quot(?:e|es|ation|ations)|leasing plan)\b/i;

export const teamSourceError = '受限来源或私有销控页无法收藏到团队页';
export const teamCapacityError = '团队收藏已达 60 页上限，请先移除旧页再收藏';
const referenceStructures = {
  opening: '一句行动标题和一处视觉主体建立主题',
  navigation: '并列章节按读者的判断顺序排列',
  answer: '先说建议，再用并列依据说明为什么，末尾交代行动',
  evidence: '结论标题配一组证据，明确证据与判断的关系',
  comparison: '共用比较口径，对齐方案与维度，突出取舍',
  action: '按先后或职责组织动作，每项交代交付结果',
  closing: '用一个明确的下一步收束沟通',
} as const;
const referenceTopics = {
  decision: /决策|建议|取舍|选择|结论|decision|recommendation|trade.?off/i,
  market: /市场|趋势|商圈|空置率|供需|market|trend|vacancy|submarket/i,
  cost: /成本|租金|预算|支出|报价|费用|财务|cost|rent|budget|fee|financial/i,
  schedule: /时间|周期|进度|阶段|里程碑|schedule|timeline|milestone/i,
  risk: /风险|核验|约束|应对|risk|constraint|mitigation/i,
  comparison: /对比|比较|维度|方案|compare|comparison|option|alternative/i,
  delivery: /交付|成果|验证|成效|delivery|deliverable|outcome/i,
  governance: /协作|管理(?!层)|职责|分工|治理|responsibility|governance|coordination/i,
} as const;
const referencePatterns = {
  'photo-anchor': '用一处主图锚定阅读顺序',
  'evidence-band': '把指标或图表集中在同一区域，对齐结论',
  'shared-axis': '共用一组比较标签，按同一顺序逐项看',
  'action-tail': '将后续行动放在论证之后，与依据分开',
} as const;
const topicKeys = Object.keys(referenceTopics) as (keyof typeof referenceTopics)[];
const patternKeys = Object.keys(referencePatterns) as (keyof typeof referencePatterns)[];
const referenceTagSchema = z.enum([...topicKeys, ...patternKeys]);
const referenceSummarySchema = z.enum(Object.keys(referenceStructures) as (keyof typeof referenceStructures)[]);
const referenceTagMap: Partial<Record<SlideKind, readonly z.infer<typeof referenceTagSchema>[]>> = {
  'executive-summary': ['decision'], 'decision-matrix': ['decision', 'comparison'],
  comparison: ['comparison'], 'scenario-options': ['comparison'], 'matrix-2x2': ['comparison'],
  'market-overview': ['market'], 'cost-model': ['cost', 'comparison'], 'cost-waterfall': ['cost'],
  'fee-structure': ['cost'], 'workstream-roadmap': ['schedule', 'delivery'], timeline: ['schedule'],
  'team-roster': ['governance'], 'layered-architecture': ['governance'], 'case-study': ['delivery'],
};
const referenceMetadataSchema = z.strictObject({
  scenario: pitchScenarioSchema,
  slide_kind: slideKindSchema,
  layout_variant: z.string(),
  structure_summary: referenceSummarySchema,
  reference_tags: z.array(referenceTagSchema).max(8),
  reference_score: z.number().int().min(85).max(100),
}).superRefine((meta, ctx) => {
  if (!isScenarioLayout(meta.scenario, meta.slide_kind, meta.layout_variant)
    || storedLayoutCatalog[meta.slide_kind].narrativeRole !== meta.structure_summary
    || meta.slide_kind === 'stacking-plan') ctx.addIssue({ code: 'custom', message: 'Invalid reference structure' });
});
export type PitchReference = z.infer<typeof referenceMetadataSchema>;
export type PitchReferenceReader = (scenario: PitchScenario, signal?: AbortSignal) => Promise<readonly PitchReference[]>;
export const pitchReferenceColumns = 'scenario,slide_kind,layout_variant,structure_summary,reference_tags,reference_score';

function detectReferenceTags(topic: string) {
  return topicKeys.filter(tag => referenceTopics[tag].test(topic));
}

// The projection is closed over registered layout and topic codes. Even names or numbers
// missed by contact and brief filters cannot be copied out of a source page as reference text.
export function extractPitchReference(input: unknown, scenario: PitchScenario, score: number): PitchReference | undefined {
  if (isRestrictedTeamSlide(input)) return;
  const parsed = pitchSlideSchema.safeParse(input);
  if (!parsed.success) return;
  const slide = parsed.data;
  const role = storedLayoutCatalog[slide.kind].narrativeRole;
  const tags = new Set([...referenceTagMap[slide.kind] ?? [], ...detectReferenceTags(slide.title)]);
  if ('subtitle' in slide && slide.subtitle) detectReferenceTags(slide.subtitle).forEach(tag => tags.add(tag));
  const patterns: (keyof typeof referencePatterns)[] = [];
  if (('image' in slide && slide.image) || ('images' in slide && slide.images?.length)) patterns.push('photo-anchor');
  if (('metrics' in slide && slide.metrics?.length) || ('chart' in slide && slide.chart)) patterns.push('evidence-band');
  if (('columns' in slide && slide.columns.length) || ('matrix' in slide && slide.matrix)) patterns.push('shared-axis');
  if ('actions' in slide && slide.actions.length) patterns.push('action-tail');
  return readPitchReference({ scenario, slide_kind: slide.kind, layout_variant: slide.variant,
    structure_summary: role, reference_tags: [...tags].slice(0, 8 - patterns.length).concat(patterns), reference_score: score });
}

export function readPitchReference(input: unknown) {
  const parsed = referenceMetadataSchema.safeParse(input);
  return parsed.success ? parsed.data : undefined;
}

const referenceHintSchema = z.strictObject({
  kind: slideKindSchema,
  variant: z.string(),
  summary: z.string(),
  slots: z.string(),
  patterns: z.array(z.enum(Object.values(referencePatterns))).max(4),
});
export function pitchReferenceHints(references: readonly PitchReference[], scenario: PitchScenario | undefined,
  topic: string, kind?: SlideKind) {
  const topics = detectReferenceTags(topic);
  const seen = new Set<string>();
  return references.flatMap(input => {
    const reference = readPitchReference(input);
    if (!reference || reference.scenario !== scenario || (kind && reference.slide_kind !== kind)) return [];
    const relevance = topics.filter(tag => reference.reference_tags.includes(tag)).length;
    const tags = reference.reference_tags;
    const structure = Number(tags.includes('photo-anchor') && /照片|场景|空间|photo|gallery/i.test(topic))
      + Number(tags.includes('evidence-band') && /数据|指标|图表|财务|KPI|chart|metric/i.test(topic))
      + Number(tags.includes('shared-axis') && /对照|对比|比较|矩阵|matrix|compare/i.test(topic))
      + Number(tags.includes('action-tail') && /行动|执行|计划|实施|action|implement/i.test(topic));
    // An explicit page kind is itself a structural match. At planning time
    // avoid seeding an unrelated narrative merely because its rating is high.
    if (!kind && topics.length && !relevance && !structure && !referenceTagMap[reference.slide_kind]?.some(t => topics.some(topic => topic === t))) return [];
    return [{ reference, relevance: relevance * 2 + structure }];
  }).sort((a, b) => b.relevance - a.relevance || b.reference.reference_score - a.reference.reference_score)
    .flatMap(({ reference: { slide_kind: kind, layout_variant: variant, structure_summary: role, reference_tags: tags } }) => {
      const key = `${kind}:${variant}`;
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ kind, variant, summary: referenceStructures[role], slots: storedLayoutCatalog[kind].slots,
        patterns: patternKeys.filter(pattern => tags.includes(pattern)).map(pattern => referencePatterns[pattern]) }];
    }).slice(0, kind ? 2 : 3);
}

export function isPitchReferenceHints(input: unknown, scenario?: PitchScenario, max = 3) {
  const parsed = z.array(referenceHintSchema).max(max).safeParse(input);
  return Boolean(scenario && parsed.success && parsed.data.every(({ kind, variant, summary, slots }) => kind !== 'stacking-plan'
    && isScenarioLayout(scenario, kind, variant) && summary === referenceStructures[storedLayoutCatalog[kind].narrativeRole]
    && slots === storedLayoutCatalog[kind].slots));
}
const sourceSchema = z.strictObject({
  restrictedSource: z.literal(true).optional(),
  projectSource: z.literal(true).optional(),
  privateBrief: z.literal(true).optional(),
  modelWithheld: z.literal(true).optional(),
});
export type TeamSlideSource = z.infer<typeof sourceSchema>;

export function isRestrictedTeamSlide(input: unknown, source?: TeamSlideSource): boolean {
  if (source?.restrictedSource || source?.projectSource || source?.privateBrief || source?.modelWithheld) return true;
  function restricted(value: unknown): boolean {
    if (Array.isArray(value)) return value.some(restricted);
    if (!value || typeof value !== 'object') return false;
    const fields = value as Record<string, unknown>;
    if (fields.kind === 'stacking-plan' || (typeof fields.id === 'string' && /^(?:handoff|ai-reference|workspace-reference)(?:-|$)/i.test(fields.id))) return true;
    if (typeof fields.sourceNote === 'string' && pinnedSourceNote.test(fields.sourceNote)) return true;
    return Object.entries(fields).some(([key, item]) =>
      Boolean(item) && /^(?:stackingReference|restrictedSource|projectSource|handoffFingerprint|handoffEvidence|aiEvidence|sourceProject|sourceReference|sourceRecordId|sourceReceipt|privateBrief|modelWithheld|reference|handoff)$/i.test(key)
      || restricted(item));
  }
  return restricted(input);
}

export function canInsertTeamSlide(slide: PitchSlide, business: boolean) {
  if (isRestrictedTeamSlide(slide)) return false;
  if (!business) return true;
  if (!isBusinessSlideKind(slide.kind) && slide.kind !== 'chart-insight') return false;
  function containsOfficeContent(value: unknown): boolean {
    if (typeof value === 'string') {
      const text = value.normalize('NFKC');
      return propertyPhotos.has(value) || officeContent.test(text) || propertyCampaign.test(text);
    }
    if (Array.isArray(value)) return value.some(containsOfficeContent);
    if (!value || typeof value !== 'object') return false;
    const fields = value as Record<string, unknown>;
    if (typeof fields.heading === 'string' && typeof fields.body === 'string'
      && propertyCampaign.test(`${fields.heading} ${fields.body}`.normalize('NFKC'))) return true;
    return Object.entries(fields).some(([key, item]) => !['id', 'kind', 'variant', 'speakerNotes'].includes(key) && containsOfficeContent(item));
  }
  return !containsOfficeContent(slide);
}

export function reusablePitchSlide(input: unknown): PitchSlide | undefined {
  if (isRestrictedTeamSlide(input)) return;
  const parsed = pitchSlideSchema.safeParse(input);
  if (!parsed.success) return;
  const original = parsed.data;
  const note = original.speakerNotes?.trim();
  const sensitive = (value: string) => privatePitchPattern.test(value) || pitchBudgetText.test(value) || contactDetails.test(value)
    || Boolean(note && value.includes(note));

  function scrub(value: unknown): unknown {
    if (typeof value === 'string') return sensitive(value) ? '—' : value;
    if (Array.isArray(value)) return value.map(scrub).filter(item => item !== undefined);
    if (!value || typeof value !== 'object') return value;
    const fields = value as Record<string, unknown>;
    if ('src' in fields) {
      const { src, fallbackSrc, alt, ...framing } = fields;
      if (typeof src !== 'string') return;
      const cloud = isMediaImageUrl(src);
      if (!cloud && !publicPhotos.has(src)) return;
      return {
        ...framing, src, alt: typeof alt === 'string' && !sensitive(alt) ? alt : '商业配图',
        ...(cloud && { illustrative: true, ...(typeof fallbackSrc === 'string' && publicPhotos.has(fallbackSrc) && { fallbackSrc }) }),
      };
    }
    if (typeof fields.label === 'string' && sensitiveLabel.test(fields.label)) {
      return { ...Object.fromEntries(Object.entries(fields).filter(([key]) => !privateKeys.has(key.toLowerCase())).map(([key, item]) => [key, scrub(item)])),
        label: '—', ...('value' in fields && { value: '—' }) };
    }
    return Object.fromEntries(Object.entries(fields).filter(([key]) => !privateKeys.has(key.toLowerCase())).map(([key, item]) => [key, scrub(item)]));
  }

  const cleaned = scrub(original) as Record<string, unknown>;
  if (original.kind === 'location-schematic') {
    if (original.sourceNote && !sensitive(original.sourceNote)) cleaned.sourceNote = original.sourceNote;
    delete cleaned.followCandidates;
  }
  if (original.kind === 'closing-contact') cleaned.contacts = [];
  if (cleaned.title === '—') cleaned.title = '团队常用页';
  // The shared row carries a new page identifier, never a binding to its original proposal.
  cleaned.id = 'team-template';
  const result = pitchSlideSchema.safeParse(cleaned);
  if (result.success) return result.data;
}

// Build a fresh, editable template. No arbitrary string, coordinate, media URL,
// customer identifier or measure is projected from the source, including legacy rows.
export function teamSlideSkeleton(input: unknown): PitchSlide | undefined {
  if (isRestrictedTeamSlide(input)) return;
  const parsed = pitchSlideSchema.safeParse(input);
  if (!parsed.success) return;
  const source = parsed.data;
  const page = variantSlide(createSlide(source.kind, 'team-template', []), source.variant);
  const point = (_: unknown, i: number) => ({ heading: '论点' + (i + 1), body: '填写支撑依据' });
  if (page.kind === 'cover') {
    return { id: page.id, kind: page.kind, variant: page.variant, title: page.title, recommendation: '填写本次提案的核心建议。' };
  }
  if (page.kind === 'key-points' && source.kind === page.kind) page.points = source.points.map(point);
  if (page.kind === 'freeform' && source.kind === page.kind) {
    page.sections = source.sections.map(point);
    delete page.images;
  }
  if (page.kind === 'chart-insight' && source.kind === page.kind) {
    const { type, changes } = source.chart;
    const axis = { name: '指标', unit: '示例', values: [3, 2, 1] };
    const multiple = type === 'combo' || type === 'stacked-bar';
    page.chart = {
      type, categories: ['甲', '乙', '丙'], unit: '示例',
      series: [{ name: '示例指标', values: [1, 2, 3] }, ...(multiple ? [{ name: '对照指标', values: axis.values }] : [])],
      ...(type === 'combo' && { secondaryUnit: '%' }),
      ...((type === 'bubble' || type === 'scatter') && { xAxis: axis }),
      ...(type === 'bubble' && { size: axis }),
      ...(type === 'horizontal-bar' && changes && { changes: axis }),
    };
  }
  return reusablePitchSlide(page);
}

export const teamSlideSchema = z.object({
  id: z.uuid(),
  slide: pitchSlideSchema,
  canDelete: z.boolean(),
  referenceProfile: referenceMetadataSchema.optional(),
});
export type TeamSlide = z.infer<typeof teamSlideSchema>;
export function readTeamSlide(input: unknown): TeamSlide | undefined {
  if (isRestrictedTeamSlide(input)) return;
  const parsed = teamSlideSchema.safeParse(input);
  if (!parsed.success) return;
  const slide = teamSlideSkeleton(parsed.data.slide);
  if (slide) return { ...parsed.data, slide };
}
export const teamSlidesSchema = z.object({
  items: z.array(z.unknown()).max(60).transform(items => items.flatMap(item => readTeamSlide(item) ?? [])),
});
export const teamSlideWriteSchema = z.strictObject({
  id: z.uuid(), slide: z.unknown(), tags: z.array(referenceTagSchema).max(8).optional(), source: sourceSchema.optional(),
  scenario: pitchScenarioSchema.optional(), themeId: pitchThemeIdSchema.optional(),
});
