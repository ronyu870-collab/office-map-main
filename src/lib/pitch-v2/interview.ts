import { z } from 'zod';
import { cleanPitchIntake, cleanPitchText, MAX_PITCH_BRIEF_LENGTH, pitchIntakeText } from './intake';
import { hasBriefMaterial, mergeBriefMaterials, type BriefMaterial } from './brief-material';
import { withInterviewDeadline } from './interview-deadline';
import { MAX_PITCH_INTERVIEW_QUESTIONS } from './interview-contract';
import { filterInterviewMaterial, interviewConflictNotices, officeInterviewMaterial, readOfficeInterviewEvidence, type InterviewEvidence } from './interview-evidence';
import { findInterviewEvidence, interviewEvidenceClauses, interviewQuestion, isInterviewQuestionId, scenarioInterviewQuestions, supportsInterviewModelEvidence, usableInterviewAnswer, type InterviewQuestionId } from './interview-questions';
import { pitchCopy, type PitchLanguage } from './locale';
import { planRequestSchema, type PlanPitchRequest } from './outline-types';
import { pitchIntent, type PitchWritingPort } from './planner';
import { documentIntakeSummary, documentLanguage, markdownSource } from './markdown-deck';
import { isNonOfficePitchScenario } from './scenarios';
import { redactPitchForModel, withoutPitchPlaceholders, type PitchPlaceholderMap } from './model-input';
import type { PitchDataPort } from './server-data';
import type { ResolvedPitchHandoff } from './server-handoff';

const interviewId = z.string().trim().min(1).max(64);
export const pitchInterviewRequestSchema = planRequestSchema.extend({
  prompt: z.string().trim().max(MAX_PITCH_BRIEF_LENGTH).optional(),
  round: z.union([z.literal(1), z.literal(2)]).default(1),
  skip: z.boolean().default(false),
  askedQuestionIds: z.array(interviewId).max(8).default([]),
  answers: z.array(z.strictObject({
    questionId: interviewId,
    optionIds: z.array(interviewId).max(4).optional(),
    text: z.string().trim().max(1000).optional(),
  })).max(8).default([]),
});

const modelInterviewSchema = z.strictObject({
  covered: z.array(z.strictObject({ id: interviewId, quote: z.string().trim().min(3).max(220) })).max(16).default([]),
  order: z.array(interviewId).max(16).default([]),
}).refine(result => result.covered.length > 0 || result.order.length > 0);

export type PitchInterviewRequest = z.infer<typeof pitchInterviewRequestSchema>;
type InterviewQuestion = ReturnType<typeof interviewQuestion>;
type NoticeCode = 'private-material' | 'material-limited' | 'empty-material' | 'duplicate-material'
  | 'document-structure' | 'no-match' | 'candidate-unavailable' | 'data-unavailable' | 'source-conflict' | 'unit-review' | 'ai-fallback';
export type PitchInterviewNotice = { code: NoticeCode; message: string };
export type PitchInterviewResult = {
  status: 'questions' | 'ready';
  prepared?: true;
  round: 1 | 2;
  questions: InterviewQuestion[];
  missing: InterviewQuestionId[];
  notices: PitchInterviewNotice[];
  planInput: PlanPitchRequest;
  engineMode: 'ai' | 'structured';
};

const modelLimit = 38_000;
const dataLimit = 14_000;
const modelTextLimit = 14_000;
const placeholder = /(?:待补|待定|待确认|待填写|未填写|未知|待核实|\bTBD\b|\bTBC\b|\bpending\b|\bunknown\b)/i;
type Copy = readonly [zh: string, en: string];
const answerHeadings: Partial<Record<InterviewQuestionId, string>> = {
  'lease-term': '租期', budget: '预算', 'search-area': '商圈',
  property: '项目名称', 'move-date': '入驻日期',
};
const fatalRead = /^(?:QUERY_DENIED|QUERY_UNAUTHENTICATED|PITCH_SOURCE_CHANGED|PITCH_HANDOFF_CHANGED|PITCH_HANDOFF_TOO_LARGE|PITCH_BUILDING_UNAVAILABLE)$/;
const preferenceFields = new Set<InterviewQuestionId>([
  'kpi-results', 'project-results', 'project-scope', 'lessons', 'search-area', 'space-size', 'budget',
  'property', 'property-strengths', 'available-space', 'leasing-barrier',
]);

function selectedOptions(id: InterviewQuestionId, optionIds: string[] | undefined, language: PitchLanguage) {
  const allowed = interviewQuestion(id, language).options;
  const selected = [...new Set(optionIds)].flatMap(optionId => allowed.filter(option => option.id === optionId));
  return id === 'page-count' ? selected.slice(0, 1) : selected;
}

function guidedAnswers(answers: PitchInterviewRequest['answers'], language: PitchLanguage) {
  return answers.flatMap(({ questionId, optionIds, text }) => {
    if (!isInterviewQuestionId(questionId)) return [];
    const selected = selectedOptions(questionId, optionIds, language).map(option => option.label);
    if (questionId === 'general-focus') {
      const details = text && (text.length >= 24 || /[:：]\s*\S/.test(text)) ? text : undefined;
      return [
        ...(selected.length || text ? [{ id: questionId, value: [...selected, text].filter(Boolean).join(' · ') }] : []),
        ...(details ? [{ id: 'general-content', value: details }] : []),
      ];
    }
    if (preferenceFields.has(questionId) || questionId === 'blockers' && !optionIds?.includes('none')) {
      return [
        ...(selected.length ? [{ id: `focus:${questionId}`, value: selected.join(' · ') }] : []),
        ...(text ? [{ id: questionId, value: text }] : []),
      ];
    }
    const value = [...selected, text].filter(Boolean).join(' · ');
    return value ? [{ id: questionId, value }] : [];
  });
}

function answerOfficeText(answers: NonNullable<PlanPitchRequest['intake']>['answers'], language: PitchLanguage) {
  return answers.map(({ id, value }) => {
    if (!isInterviewQuestionId(id)) return '';
    const label = answerHeadings[id];
    if (!label) return value;
    if (id === 'search-area' || id === 'property') {
      const optionLabels = new Set(interviewQuestion(id, language).options.map(option => option.label.normalize('NFKC')));
      const freeText = value.split(' · ').filter(item => !optionLabels.has(item)).join(' · ');
      return freeText ? `${label}：${freeText}` : value;
    }
    return `${label}：${value}`;
  }).join('\n');
}

function sourceSnippet(safe: string, budget: number) {
  if (safe.length <= budget) return safe;
  const half = Math.floor(budget / 2);
  return safe.slice(0, half) + '\n' + safe.slice(-half);
}

function firstRound<T>(missing: T[]) {
  return missing.slice(0, MAX_PITCH_INTERVIEW_QUESTIONS);
}

function evidenceFor(id: InterviewQuestionId, text: string, intent: ReturnType<typeof pitchIntent>, input: PlanPitchRequest,
  material: BriefMaterial, evidence: InterviewEvidence) {
  switch (id) {
    case 'page-count': return Boolean(input.pageCount || intent.pageCount);
    case 'space-size': return Boolean(material.areaSqm || intent.minAreaSqm || findInterviewEvidence(id, text));
    case 'lease-term': return Boolean(material.termMonths || !intent.assumedTerm);
    case 'search-area': return Boolean(input.handoff?.source.kind === 'submarket' || material.markets.length || intent.submarkets.length
      || evidence.rows.length || /全市比较|不限(?:商圈|区域)|compare across the city/i.test(text));
    case 'market-scope': return Boolean(input.handoff?.source.kind === 'submarket' || material.markets.length || evidence.market
      || /全市|citywide|(?:商圈|子市场)\s*[:：]/i.test(text) || findInterviewEvidence(id, text));
    case 'budget': return Boolean(material.monthlyBudget || material.rentBudget
      || !material.budgetInput && findInterviewEvidence(id, text));
    case 'move-date': return Boolean(intent.move || findInterviewEvidence(id, text));
    case 'property': return Boolean(intent.named || material.quotes.length || evidence.rows.length || findInterviewEvidence(id, text));
    case 'reporting-period': return Boolean(input.handoff?.period || findInterviewEvidence(id, text));
    default: return findInterviewEvidence(id, text);
  }
}

export async function runPitchInterview(input: PitchInterviewRequest, options: {
  ports?: (signal: AbortSignal) => PitchDataPort; write?: PitchWritingPort; signal?: AbortSignal; notices?: PitchInterviewNotice[];
  materials?: { name: string; material: BriefMaterial; redactedContact?: boolean }[];
} = {}): Promise<PitchInterviewResult> {
  const { round, answers: answerChoices, askedQuestionIds, skip, ...base } = input;
  const notices = [...(options.notices ?? [])];
  const incoming = base.intake ?? { answers: [], materials: [] };
  const related = [base.prompt, base.handoffSummary, pitchIntakeText(incoming), ...incoming.materials.map(({ name }) => name),
    ...answerChoices.map(({ text }) => text)].join('\n');
  const prompt = cleanPitchText(base.prompt ?? '', related);
  const handoffSummary = cleanPitchText(base.handoffSummary ?? '', related);
  const sanitize = (language: PitchLanguage) => {
    const cleaned = cleanPitchIntake({
      answers: [...incoming.answers, ...guidedAnswers(answerChoices, language)], materials: incoming.materials,
    }, related);
    return { ...cleaned, intake: cleaned.intake && {
      answers: cleaned.intake.answers.slice(-16).map(answer => ({ ...answer, value: answer.value.slice(0, 1000) })),
      materials: cleaned.intake.materials.map(material => ({ name: material.name.slice(0, 160), text: material.text.slice(0, MAX_PITCH_BRIEF_LENGTH) })),
    } };
  };
  const safePrompt = prompt.text.slice(0, MAX_PITCH_BRIEF_LENGTH);
  const safeSummary = handoffSummary.text.slice(0, 1600);
  const keepIdentifier = (value: string) => {
    const label = cleanPitchText(value);
    return label.text && !label.privateMaterial && !label.redactedContact;
  };
  const pinnedBuildingIds = base.pinnedBuildingIds?.filter(keepIdentifier);
  const source = base.handoff?.source;
  const invalidSource = source?.kind === 'submarket' && !keepIdentifier(source.key)
    || source?.kind === 'lease-search' && source.submarkets.some(value => !keepIdentifier(value));
  const handoff = invalidSource ? undefined : base.handoff;
  const hasOfficeSource = Boolean(pinnedBuildingIds?.length || handoff || base.aiEvidence || base.projectId
    || base.briefMaterial?.quotes.length || options.materials?.some(item => item.material.quotes.length));
  const requestedLanguage = base.language ?? handoff?.language;
  const initialLanguage = requestedLanguage ?? 'zh';
  const initialIntake = sanitize(initialLanguage);
  const recognized = markdownSource(safePrompt, initialIntake.intake?.materials);
  const scenario = base.scenario ?? (recognized && base.commercialSources === false && !hasOfficeSource ? 'general-document'
    : pitchIntent([safePrompt, safeSummary, pitchIntakeText(initialIntake.intake)].filter(Boolean).join('\n'),
      undefined, undefined, !hasOfficeSource).scenario);
  const office = !isNonOfficePitchScenario(scenario);
  const document = scenario === 'general-document' ? recognized : undefined;
  const project = Boolean(base.projectId || handoff?.caseProject);
  const ports = base.commercialSources === false ? undefined : options.ports;
  const dataDeadline = Date.now() + dataLimit;
  let referral: ResolvedPitchHandoff | null | undefined;
  let referralUnavailable = false;
  if (office && project && !requestedLanguage && ports) {
    try {
      referral = await withInterviewDeadline(async signal =>
        await ports(signal).readHandoff?.({ handoff, projectId: base.projectId }) ?? null, dataLimit, options.signal);
    } catch (error) {
      if (options.signal?.aborted || error instanceof Error && fatalRead.test(error.message)) throw error;
      referralUnavailable = true;
    }
  }
  const resolvedLanguage = (scenario === 'general-document' ? base.language ?? documentLanguage(safePrompt, document) : requestedLanguage)
    ?? referral?.language;
  const language = resolvedLanguage ?? 'zh';
  const notice = (code: NoticeCode, copy: Copy) => notices.push({ code, message: pitchCopy(language, ...copy) });
  const { intake, privateMaterial, redactedContact, removedMaterial } = language === initialLanguage
    ? initialIntake : sanitize(language);
  if (removedMaterial && incoming.materials.some(material => !cleanPitchText(material.text).text)) {
    notice('empty-material', ['有资料没有可读取的正文。可以补充关键段落。', 'Some materials have no readable text. You can paste the key passages.']);
  }
  if (removedMaterial && new Set(incoming.materials.map(material => material.text.trim())).size < incoming.materials.length) {
    notice('duplicate-material', ['已合并重复资料。', 'Duplicate materials were combined.']);
  }
  const intakeText = pitchIntakeText(intake);
  const hasPrivate = Boolean(privateMaterial || prompt.privateMaterial || handoffSummary.privateMaterial
    || base.briefMaterial?.review?.includes('private-boundary')
    || options.materials?.some(item => item.material.review?.includes('private-boundary')));
  const cleanedMaterial = office ? filterInterviewMaterial(base.briefMaterial) : undefined;
  const privateBrief = Boolean(base.privateBrief || hasPrivate);
  const contactRemoved = redactedContact || prompt.redactedContact || handoffSummary.redactedContact
    || options.materials?.some(item => item.redactedContact);
  if (hasPrivate || contactRemoved) notice('private-material', ['已移除私密信息或个人联系方式。', 'Private details or personal contact information were removed.']);

  const rawAnswers = new Map([...incoming.answers, ...guidedAnswers(answerChoices, language)].map(({ id, value }) => [id, value]));
  const modelAnswers = intake?.answers.map(answer => {
    const raw = rawAnswers.get(answer.id);
    return raw && cleanPitchText(raw, related).text === answer.value ? { ...answer, value: raw } : answer;
  }) ?? [];
  const allowedMaterials = new Set(intake?.materials.map(({ text }) => text));
  const modelMaterials = incoming.materials.flatMap(({ name, text }) => {
    const clean = cleanPitchText(text, related).text;
    return !cleanPitchText(name, related).privateMaterial && allowedMaterials.delete(clean) ? [text] : [];
  });
  const placeholders: PitchPlaceholderMap = new Map();
  const redact = (value: string) => redactPitchForModel(value, office, related, placeholders).text;
  const modelInputText = [base.prompt ?? '', base.handoffSummary ?? '', ...modelMaterials, ...allowedMaterials,
    ...modelAnswers.map(answer => office ? answerOfficeText([answer], language) : answer.value)].map(redact).filter(Boolean);
  const modelWithheld = base.modelWithheld || !modelInputText.some(value => withoutPitchPlaceholders(value).trim());
  const officeText = office ? [safePrompt, safeSummary, answerOfficeText(intake?.answers ?? [], language),
    ...intake?.materials.map(material => material.text) ?? []].filter(Boolean).join('\n') : '';
  const officeSources = office ? [
    { name: pitchCopy(language, '本次需求', 'Current brief'), material: officeInterviewMaterial([safePrompt, answerOfficeText(intake?.answers ?? [], language)].join('\n')) },
    ...intake?.materials.map(({ name, text }) => ({ name, material: officeInterviewMaterial(text) })) ?? [],
    ...(cleanedMaterial ? [{ name: pitchCopy(language, '附件表格', 'Attachment data'), material: cleanedMaterial }] : []),
    ...options.materials?.flatMap(({ name, material }) => {
      const filtered = filterInterviewMaterial(material);
      return filtered && hasBriefMaterial(filtered) ? [{ name: cleanPitchText(name).text || pitchCopy(language, '附件资料', 'Attachment'), material: filtered }] : [];
    }) ?? [],
  ] : [];
  const officeMaterial = mergeBriefMaterials(officeSources.map(source => source.material));
  const intent = pitchIntent(office ? officeText : [safePrompt, intakeText].join('\n'), undefined, scenario);
  const pageAnswer = answerChoices.find(answer => answer.questionId === 'page-count');
  const manualPages = Number(pageAnswer?.text?.match(/^\d{1,2}$/)?.[0]);
  const selectedPageCount = selectedOptions('page-count', pageAnswer?.optionIds, language)[0]?.id;
  const customPageCount = manualPages >= 1 && manualPages <= 30 ? manualPages : pitchIntent(pageAnswer?.text ?? '').pageCount;
  const pageCount = base.pageCount ?? pitchIntent(document?.instructions ?? safePrompt).pageCount ?? customPageCount
    ?? (selectedPageCount ? Number(selectedPageCount) : scenario === 'general-document' ? undefined : intent.pageCount);
  const planInput: PlanPitchRequest = {
    ...base, scenario, language: resolvedLanguage ?? (office && project ? undefined : language), authoring: 'guided', pageCount, intake, handoff, pinnedBuildingIds,
    prompt: safePrompt || pitchCopy(language, '根据已提供资料制作演示稿。', 'Prepare a presentation from the supplied brief.'),
    handoffSummary: safeSummary || undefined, privateBrief: privateBrief ? true : undefined, modelWithheld: modelWithheld ? true : undefined,
    briefMaterial: office && hasBriefMaterial(officeMaterial) ? officeMaterial : undefined,
    ...(!office && { handoff: undefined, aiEvidence: undefined, pinnedBuildingIds: undefined, projectId: undefined, handoffSummary: undefined }),
  };

  if (document) {
    const summary = documentIntakeSummary(document)!;
    notice('document-structure', summary.chapterCount
      ? [`已确认 ${summary.sections.length} 份资料，共 ${summary.chapterCount} 章。将按这些资料整理。`,
        `The draft will use ${summary.chapterCount} sections from ${summary.sections.length} source documents.`]
      : [`已确认 ${summary.sections.length} 份资料，将按全文整理。`, `The full text of ${summary.sections.length} source documents will be used.`]);
    return { status: 'ready', prepared: true, round, questions: [], missing: [], notices, planInput, engineMode: 'structured' };
  }

  let evidence: InterviewEvidence = { rows: [], sourceText: '', unavailable: office && referralUnavailable };
  if (office && ports && !referralUnavailable) {
    try {
      evidence = await withInterviewDeadline(signal => readOfficeInterviewEvidence(planInput, ports(signal), officeText, officeMaterial, signal, referral),
        Math.max(1, dataDeadline - Date.now()), options.signal);
    } catch (error) {
      if (options.signal?.aborted || error instanceof Error && fatalRead.test(error.message)) throw error;
      evidence.unavailable = true;
    }
  }
  if (evidence.unavailable) notice('data-unavailable', ['暂时无法读取楼宇或市场资料，可用当前资料继续，也可重试。', 'Building or market data is temporarily unavailable. Continue with the supplied material or retry.']);
  if (evidence.noMatch) notice('no-match', scenario === 'quarterly-brief'
    ? ['当前范围暂无可用的正式市场数据。可调整范围或补充来源。', 'No formal market figures are available for this scope. Adjust it or supply a source.']
    : ['楼宇库暂无符合当前条件的结果。可调整条件或补充楼宇与报价。', 'No buildings match the current criteria. Adjust them or supply buildings and quotes.']);
  if (evidence.missingPins && !evidence.noMatch) notice('candidate-unavailable', ['部分已选楼宇暂不可读取。可更新候选清单。', 'Some selected buildings are unavailable. You can update the shortlist.']);

  const conflicts = interviewConflictNotices(officeSources, evidence.rows, language);
  for (const message of conflicts) notices.push({ code: 'source-conflict', message });
  const reviewUnits = officeMaterial.review?.some(item => item !== 'private-boundary');
  if (reviewUnits) notice('unit-review', ['部分费用缺少明确单位或预算期间。', 'Some figures need a unit or a budget period.']);

  const sourceBrief = cleanPitchText(evidence.sourceText);
  const modelFacts = [...modelInputText, redact(sourceBrief.text)].filter(Boolean);
  const facts = [safePrompt, safeSummary, ...intake?.materials.map(({ text }) => text) ?? [], sourceBrief.text].join('\n');
  const critical: InterviewQuestionId[] = [
    ...(conflicts.length ? ['source-conflict', 'conflict-basis'] as const : []),
    ...(evidence.noMatch ? scenario === 'quarterly-brief' ? ['market-no-match', 'market-no-match-scope'] as const
      : ['no-match', 'no-match-scope'] as const : []),
    ...(reviewUnits ? ['confirm-units'] as const : []),
  ];
  const selection = [...new Set([
    ...critical,
    ...scenarioInterviewQuestions(scenario),
  ])];
  const answered = new Set(intake?.answers.filter(({ id, value }) => usableInterviewAnswer(id, value)).map(answer => answer.id));
  const eligible = selection.filter(id => !evidenceFor(id, facts, intent, planInput, officeMaterial, evidence));
  let missing = eligible.filter(id => !answered.has(id));
  let engineMode: PitchInterviewResult['engineMode'] = 'structured';

  const reviewIds = missing.filter(id => !critical.includes(id));
  if (!skip && reviewIds.length && modelFacts.length && options.write && !modelWithheld) {
    const write = options.write;
    const perSource = Math.floor(modelTextLimit / Math.max(modelFacts.length, 1));
    const snippets = modelFacts.map(text => sourceSnippet(text, perSource));
    try {
      const output = modelInterviewSchema.parse(await withInterviewDeadline(signal => write({
        stage: 'interview', scenario, language, tone: base.tone, signal,
        brief: JSON.stringify({ scenario, passages: snippets, questions: reviewIds.map(id => ({ id, prompt: interviewQuestion(id, language).prompt })) }),
      }), modelLimit, options.signal));
      const provided = snippets.map(snippet => snippet.normalize('NFKC'));
      const originalClauses = modelFacts.flatMap(value => interviewEvidenceClauses(withoutPitchPlaceholders(value).normalize('NFKC')));
      const covered = new Set(output.covered.flatMap(({ id, quote }) => {
        const sanitized = cleanPitchText(quote);
        const normalized = quote.normalize('NFKC');
        return isInterviewQuestionId(id) && reviewIds.includes(id) && !sanitized.privateMaterial && !sanitized.redactedContact
          && !placeholder.test(normalized) && withoutPitchPlaceholders(normalized) === normalized
          && provided.some(snippet => snippet.includes(normalized))
          && supportsInterviewModelEvidence(id, normalized, originalClauses) ? [id] : [];
      }));
      const order = output.order.filter((id): id is InterviewQuestionId => isInterviewQuestionId(id) && reviewIds.includes(id));
      if (!covered.size && !order.length) throw new Error('PITCH_INTERVIEW_INVALID_EVIDENCE');
      const remaining = missing.filter(id => !covered.has(id));
      const ranked = new Set(order);
      missing = [...remaining.filter(id => !reviewIds.includes(id)), ...order.filter(id => remaining.includes(id)),
        ...remaining.filter(id => reviewIds.includes(id) && !ranked.has(id))];
      missing = [...new Set(missing)];
      engineMode = 'ai';
    } catch {
      planInput.generationFallback = true;
      notice('ai-fallback', ['AI 暂未返回，本轮已根据现有资料列出问题，可重试。', 'AI review was unavailable. Questions were prepared from the supplied material. You can retry.']);
    }
  }

  const previouslyAsked = new Set(askedQuestionIds.length || round === 1 ? askedQuestionIds : firstRound(eligible));
  const unresolvedAnswers = new Set([
    ...intake?.answers.filter(({ id, value }) => !usableInterviewAnswer(id, value)).map(answer => answer.id) ?? [],
    ...answerChoices.filter(({ questionId, text }) => text !== undefined && !usableInterviewAnswer(questionId, text)).map(answer => answer.questionId),
  ]);
  const queue = [...missing.filter(id => unresolvedAnswers.has(id)),
    ...missing.filter(id => !unresolvedAnswers.has(id) && !previouslyAsked.has(id) && !answered.has(`focus:${id}`))];
  const ids = skip || scenario === 'general-document' && round === 2 ? [] : firstRound(queue);
  return {
    status: ids.length ? 'questions' : 'ready', round,
    questions: ids.map(id => interviewQuestion(id, language)), missing, notices, planInput, engineMode,
  };
}
