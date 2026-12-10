import { computeLeaseCostModel, currentLeaseCostAssumptions } from './cost-model';
import { pitchSlideSchema } from './types';
import { plainPitchText } from './emphasis';
import { pitchCopy } from './locale';
import { visiblePitchCopy } from './document-copy';
import { isDocumentBodyPage } from './document-speaker-notes';
import { isBusinessPitchDeck } from './business-slides';
import type { PitchDeck, PitchSlide } from './types';

export type CriticIssue = {
  id: 'budget' | 'commute' | 'cost' | 'recommendation' | 'next-step' | `notes:${string}` | `body:${string}` | `translation:${string}`;
  message: string;
  apply: (deck: PitchDeck) => PitchDeck;
  slideId?: string;
  field?: 'notes' | 'body';
};

const timeEvidence = /(?:实测|实走|实地|实乘|计时|高峰实测|measured|timed|observed)/i;
const appliesToTrip = /\d+\s*(?:分钟|分(?![项类表])|min(?:ute)?s?\b)/i;
const offerColumn = /报价|免租|表面租金|合同租金|合同租期|asking rent|quoted rent|rent.free|face rent|lease offer/i;
const quarterColumn = /季度|quarter/i;
const officialNetRent = /净有效租金|net effective rent/i;
const termEvidence = /(?:(?:租期|租赁期|lease term)[^。\n]{0,15}\d|\d+\s*(?:个?月|年|months?|years?))/i;
const netEvidence = /净有效|有效总|扣除免租|扣除补贴|net (?:effective|total|cost)|net of incentives/i;
const mitigation = /(?:差额|超支|超预算|预算缺口|over budget|above budget|budget gap).{0,58}(?:调减|减项|换取|换面积|缩减|压降|签约前|确认前|不签|追加|调整预算|抵扣|补贴|refit|rescope|reduce|before signing|hold approval)/i;
const nextDate = /(?:\d{1,4}[年月周日/-]|第\s*\d+\s*周|[本下]周|工作日|月底|周[一二三四五六日]|\bweek\s*\d|\b(?:next|this) week|business days?)/i;
const clean = (text: string) => plainPitchText(text).normalize('NFKC').toLowerCase().replace(/[\s·‐‑–—-]/g, '');
const sameName = (a: string, b: string) => clean(a) === clean(b);

function documentReview(deck: PitchDeck): CriticIssue[] {
  const tr = (zh: string, en: string) => pitchCopy(deck.language, zh, en);
  const visible = (value: string | undefined) => Boolean(value && visiblePitchCopy(plainPitchText(value)));
  const untranslated = /^(?:To translate from Chinese source|待翻译)[。.]?$/i;
  return deck.slides.flatMap((slide): CriticIssue[] => {
    if (!isDocumentBodyPage(slide)) return [];
    const notes = slide.speakerNotes;
    if (untranslated.test(notes?.trim() ?? '')) return [{
      id: `translation:${slide.id}`, slideId: slide.id, field: 'notes', apply: deck => deck,
      message: tr('本页译稿尚未完成，请补入正文及对应讲稿。', 'Complete this slide’s translation and corresponding speaker notes.'),
    }];
    const hasBody = slide.kind === 'freeform' ? slide.sections.some(({ body }) => visible(body))
      : slide.kind === 'key-points' ? slide.points.some(({ body }) => visible(body))
        : slide.kind === 'timeline' ? slide.milestones.some(({ heading, body }) => visible(body) || visible(heading))
          : slide.kind === 'comparison' ? slide.options.some(({ values }) => Object.values(values)
            .some(value => typeof value === 'number' || visible(value)))
            : slide.kind === 'team-roster' ? slide.members.some(({ experience }) => visible(experience)) : true;
    if (!hasBody && !visible(slide.subtitle)) return [{
      id: `body:${slide.id}`, slideId: slide.id, field: 'body', apply: deck => deck,
      message: tr('本页缺少正文。请补一条有依据的事实、结论或行动，或移除本页。', 'Add a supported fact, conclusion or action, or remove this slide.'),
    }];
    return visible(notes) ? [] : [{
      id: `notes:${slide.id}`, slideId: slide.id, field: 'notes', apply: deck => deck,
      message: tr('本页缺少讲稿。请补写口播、依据和到下一页的转场。', 'Add a talk track, the basis for it and a transition to the next slide.'),
    }];
  });
}

export function checkPitchBeforeSend(deck: PitchDeck): CriticIssue[] {
  if (deck.scenario === 'general-document') return documentReview(deck);
  if (isBusinessPitchDeck(deck)) return [];
  const issues: CriticIssue[] = [];
  const tr = (zh: string, en: string) => pitchCopy(deck.language, zh, en);
  const update = (slide: PitchSlide, message: string, id: CriticIssue['id'], fix: (current: PitchSlide) => PitchSlide) => {
    issues.push({ id, message, slideId: slide.id, apply: current => ({
      ...current, slides: current.slides.map(page => page.id === slide.id && page.kind === slide.kind ? fix(page) : page),
    }) });
  };
  const text = (slide: PitchSlide) => [slide.title, slide.subtitle, slide.sourceNote].filter(Boolean).join(' · ');
  const pages = deck.slides;

  const action = { heading: tr('预算差额', 'Budget gap'),
    body: tr('签约前确认减项或调整预算，差额未落实前不承诺签约', 'Rescope or revise the budget before signing. Hold approval until the gap closes') };
  const exceedsBudget = (slide: PitchSlide) => {
    if (slide.kind !== 'cost-waterfall' && slide.kind !== 'cost-model') return false;
    if (slide.budget === undefined || mitigation.test(text(slide))) return false;
    if (slide.kind === 'cost-waterfall') {
      return slide.start.value + slide.adjustments.reduce((sum, item) => sum + item.value, 0) > slide.budget + 1e-8
        && !slide.actions.some(item => mitigation.test(item.heading + item.body));
    }
    if (!pitchSlideSchema.safeParse(slide).success) return false;
    const { highestTotalCost } = computeLeaseCostModel(currentLeaseCostAssumptions(slide), slide.candidates).summary;
    return highestTotalCost !== null && Number.isFinite(highestTotalCost) && highestTotalCost > slide.budget + 1e-8;
  };
  const budgetPage = pages.find(exceedsBudget);
  if (budgetPage) {
    const message = budgetPage.kind === 'cost-model'
      ? tr('候选方案全期支出超预算，缺少差额处理方案', 'A candidate exceeds the full-term budget without a plan to close the gap')
      : tr('谈判目标仍高于预算，缺少差额处理方案', 'The target exceeds budget without a plan to close the gap');
    update(budgetPage, message, 'budget', page =>
      page.kind === 'cost-waterfall' && page.actions.length < 4 ? { ...page, actions: [...page.actions, action] }
        : { ...page, sourceNote: [page.sourceNote, action.heading + ' · ' + action.body].filter(Boolean).join(' · ') });
  }

  const cost = pages.find(slide => {
    if (slide.kind === 'renewal-relocation') return !/确认前不作成本排序|until the cost basis is confirmed/i.test(text(slide))
      && !(termEvidence.test(text(slide)) && netEvidence.test(text(slide)));
    if (slide.kind !== 'comparison') return false;
    const offers = slide.columns.some(column => offerColumn.test(column.label));
    const quarterly = slide.columns.some(column => quarterColumn.test(column.label))
      && slide.columns.some(column => officialNetRent.test(column.label));
    if (!offers || quarterly && slide.columns.every(column => !offerColumn.test(column.label) || officialNetRent.test(column.label))) return false;
    return !/当前报价仅作单项核对|compare line items only/i.test(text(slide))
      && !(termEvidence.test(text(slide)) && netEvidence.test(text(slide)));
  });
  if (cost) update(cost, tr('成本对照缺少一致租期或净有效口径', 'The cost comparison lacks a common lease term or effective-cost basis'), 'cost',
    page => page.kind === 'renewal-relocation' ? { ...page,
      sourceNote: tr('36 个月净有效总支出，含租金物业、装修和停工，扣除免租与补贴', '36-month net cost includes rent, fees, fit-out and downtime, net of incentives') }
      : { ...page, sourceNote: [page.sourceNote,
        tr('租期与净有效口径待确认，当前报价仅作单项核对', 'Until term and effective cost are confirmed, compare line items only'),
      ].filter(Boolean).join(' · ') });

  const comparisons = pages.flatMap(slide => {
    if (slide.kind === 'comparison') return [{ names: slide.options.map(item => item.name), favored: slide.options.find(item => item.recommended)?.name }];
    if (slide.kind === 'positioning-matrix') {
      const preferred = slide.points.filter(point => (point.y >= 50 ? 'upper' : 'lower') + '-' + (point.x >= 50 ? 'right' : 'left') === slide.preferred);
      return [{ names: slide.points.map(item => item.name), favored: preferred.length === 1 ? preferred[0].name : undefined }];
    }
    return [];
  }).filter(item => item.favored);
  const inconsistent = pages.flatMap(page => {
    if (page.kind !== 'cover' && page.kind !== 'executive-summary') return [];
    const claim = [page.title, page.kind === 'cover' ? page.recommendation : page.verdict].join(' · ');
    if (!/建议|推荐|优先|首选|推进|recommend|prefer|prioriti[sz]e|shortlist/i.test(claim)
      || /不建议|不推荐|不优先|不列入|do not recommend|exclude/i.test(claim)) return [];
    const comparable = comparisons.find(item => {
      const named = item.names.filter(name => clean(claim).includes(clean(name)));
      return named.length === 1 && !sameName(named[0], item.favored!);
    });
    return comparable ? [{ page, favored: comparable.favored! }] : [];
  });
  if (inconsistent.length) {
    const { page } = inconsistent[0];
    issues.push({
      id: 'recommendation', slideId: page.id,
      message: tr('首页或摘要推荐楼宇与对比高亮不一致', 'The opening recommendation conflicts with the highlighted building'),
      apply: current => ({ ...current, slides: current.slides.map(slide => {
        const match = inconsistent.find(item => item.page.id === slide.id);
        if (!match) return slide;
        const recommendation = tr(`优先核验${match.favored}`, `Prioritize checks on ${match.favored}`);
        return slide.kind === 'cover' ? { ...slide, title: recommendation, recommendation, subtitle: undefined }
          : slide.kind === 'executive-summary' ? { ...slide, title: recommendation, verdict: recommendation, subtitle: undefined } : slide;
      }) }),
    });
  }

  const access = pages.find(slide => {
    if (slide.kind !== 'location-schematic') return false;
    const facts = slide.commutes.map(fact => fact.label + ' ' + fact.value);
    const notes = slide.insights.map(note => note.heading + ' ' + note.body);
    const evidence = [text(slide), ...facts, ...notes];
    // Radius labels and proposed checks are never measured travel times.
    return !evidence.some(value => timeEvidence.test(value + ' ' + (slide.sourceNote ?? '')) && appliesToTrip.test(value) && !/待|估算|预计|待测|pending|estimate|approximate/i.test(value))
      && !evidence.some(value => /暂不纳入排序|exclude from ranking/i.test(value));
  });
  if (access) update(access, tr('交通结论缺少实测步行或通勤时长', 'The access conclusion lacks measured travel time'), 'commute',
    page => page.kind === 'location-schematic' ? { ...page,
      title: tr('通勤时间待实测', 'Travel times await verification'), subtitle: undefined,
      commutes: page.commutes.filter(fact => !appliesToTrip.test(fact.value)),
      insights: [{ heading: tr('通勤核验', 'Access verification'),
        body: tr('带看时实测到站和进楼时间，通勤暂不纳入排序', 'Time the station-to-lobby walk on site and exclude access from ranking until measured') }],
    } : page);

  const hasContact = pages.some(page => page.kind === 'closing-contact' && page.contacts.some(fact =>
    /@|\d{7,}|\d{3}[- ]\d{4}/.test(fact.value)));
  const hasMilestone = pages.some(page => page.kind === 'timeline' && page.milestones.some(item => nextDate.test(item.period))
    || page.kind === 'executive-summary' && page.actions.some(item => nextDate.test([item.tag, item.heading, item.body].join(' '))));
  if (!hasContact && !hasMilestone) {
    const timing = pages.find(page => page.kind === 'timeline');
    const milestones = [{ period: tr('本周', 'This week'), heading: tr('确认带看名单', 'Confirm the shortlist'),
      body: tr('顾问与客户对齐首轮带看范围', 'Agree which buildings to tour') },
    { period: tr('报价后 2 个工作日', '2 business days after quotes'), heading: tr('复核报价', 'Review offers'),
      body: tr('按同一租期核对条款并更新成本', 'Reconcile terms and costs on a common lease') }];
    const title = tr('建议推进节点', 'Proposed next steps');
    if (timing?.kind === 'timeline') update(timing, tr('提案缺少联系人和明确推进节点', 'The deck lacks an actionable contact or next milestone'), 'next-step',
      page => page.kind === 'timeline' ? { ...page, title,
        milestones: page.milestones.map((item, index) => index === 0 ? { ...item, period: tr('建议本周', 'Proposed this week') } : item),
      } : page);
    else issues.push({ id: 'next-step', message: tr('提案缺少联系人和明确推进节点', 'The deck lacks an actionable contact or next milestone'),
      apply: current => {
        let id = 'proposed-next-steps';
        while (current.slides.some(page => page.id === id)) id += '-2';
        return { ...current, slides: [...current.slides, { id, kind: 'timeline', variant: 'milestone-track', title, milestones }] };
      } });
  }
  return issues.slice(0, 3);
}
