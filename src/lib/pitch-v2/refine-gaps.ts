import { plainPitchText } from './emphasis';
import { isPitchContactHeader } from './intake';
import { pitchCopy, type PitchLanguage } from './locale';
import { isPinnedPitchSourcePage } from './source-replay';
import type { PitchDeck, PitchSlide } from './types';

export function isRefineSourcePage(slide: PitchSlide) {
  return Boolean(slide.locked) || isPinnedPitchSourcePage(slide);
}

export type PitchGap = {
  id: string;
  slideId: string;
  slideNumber: number;
  path: string;
  label: string;
  instruction: string;
  value: string;
  completionHeading?: string;
  blocked?: 'source' | 'contact';
};

const markers = /待补充|待核实|待核对|\b(?:TBD|TBC|verify fee|pending confirmation|market data pending|shortlist pending)\b|[(（【[]\s*to (?:add|confirm|verify)\s*[)）】\]]/i;
const verbMarker = /(?:^|\s+\/\s+|[:：]\s*)to (?:add|confirm|verify)[.!]?$/i;
const markerOnly = /^(?:待补充|待核实|待核对|TBD|TBC|to add|to confirm|to verify|verify fee|pending confirmation|[—–-]+)$/i;
const contactTerms = /(?:手机|电话|电邮|邮箱)(?:号码?|地址)?\s*$|\b(?:phone|mobile|e-?mail)(?: number| address)?\s*$/i;
const nonContent = new Set(['id', 'kind', 'variant', 'sourceRecordId', 'sourceNote', 'speakerNotes', 'image', 'images',
  'detailLeft', 'detailRight', 'stackingReference', 'key']);
const genericFields = new Set(['body', 'value', 'values', 'heading', 'label', 'detail', 'summary']);
const fieldLabels: Record<string, [string, string]> = {
  title: ['标题', 'Title'], subtitle: ['副标题', 'Subtitle'], recommendation: ['主要结论', 'Main finding'],
  verdict: ['决策结论', 'Decision'], conclusion: ['结论', 'Conclusion'], takeaway: ['要点', 'Takeaway'],
  name: ['名称', 'Name'], role: ['分工', 'Responsibility'], roleTag: ['分工', 'Responsibility'],
  experience: ['经验', 'Experience'], credentials: ['资历', 'Credentials'], fee: ['费用', 'Fee'],
  delivery: ['交付', 'Delivery'], deliverable: ['交付成果', 'Deliverable'], trigger: ['触发条件', 'Trigger'],
  positioning: ['定位', 'Positioning'], commitment: ['服务承诺', 'Commitment'], period: ['时间', 'Timing'],
  rent: ['租金', 'Rent'], supply: ['供应', 'Supply'], vacancy: ['空置率', 'Vacancy'],
};

export function isPitchGapMarker(value: string) {
  return plainPitchText(value).trim().replace(/^[【(（\[]|[】)）\].。]$/g, '')
    .split(/\s+\/\s+/).every(part => markerOnly.test(part.trim()));
}

function contentLabel(value: unknown) {
  if (typeof value !== 'string') return;
  const text = plainPitchText(value).trim();
  return text && !markers.test(text) && !verbMarker.test(text) && !isPitchGapMarker(text) ? text : undefined;
}

function describeField(slide: PitchSlide, path: string[], context: string | undefined, language: PitchLanguage | undefined) {
  const tr = (zh: string, en: string) => pitchCopy(language, zh, en);
  const field = path.findLast(part => !/^\d+$/.test(part)) ?? '';
  const row = Number(path[1]);
  if (path[0] === 'members' && slide.kind === 'team-roster') {
    const member = slide.members[row];
    const person = member.lead ? tr('团队负责人', 'Team lead')
      : contentLabel(member.name) ?? contentLabel(member.roleTag) ?? tr(`成员 ${row + 1}`, `Member ${row + 1}`);
    const attributes: Record<string, [string, string]> = { name: ['姓名', 'Name'], title: ['职务', 'Title'] };
    return [person, tr(...(attributes[field] ?? fieldLabels[field] ?? ['资料', 'Details']))].join(' · ');
  }
  if (path[0] === 'options' && path[2] === 'values' && slide.kind === 'comparison') {
    const column = slide.columns.find(column => column.key === field);
    return [context, contentLabel(column?.label)].filter(Boolean).join(' · ') || tr('候选信息', 'Option details');
  }
  if (context && (genericFields.has(field) || !fieldLabels[field])) return context;
  const fieldLabel = tr(...(fieldLabels[field] ?? ['具体信息', 'Details']));
  return context ? `${context} · ${fieldLabel}` : fieldLabel;
}

export function collectPitchGaps(deck: PitchDeck): PitchGap[] {
  const gaps: PitchGap[] = [];
  const tr = (zh: string, en: string) => pitchCopy(deck.language, zh, en);

  for (const [index, slide] of deck.slides.entries()) {
    function add(path: string[], value: string, context?: string, completionHeading?: string) {
      const key = path.join('.');
      const label = describeField(slide, path, context, deck.language);
      const blocked = isRefineSourcePage(slide) ? 'source'
        : label.split(' / ').some(part => isPitchContactHeader(part) || contactTerms.test(part)) ? 'contact' : undefined;
      gaps.push({ id: `${slide.id}:${key}`, slideId: slide.id, slideNumber: index + 1, path: key, label, value, completionHeading, blocked,
        instruction: deck.language === 'en' ? `Complete “${label}”: ` : `补充「${label}」：` });
    }

    function scan(value: unknown, path: string[], context?: string) {
      if (typeof value === 'string') {
        const text = plainPitchText(value);
        const rosterField = path[0] === 'members' || path[0] === 'team';
        if ((deck.scenario === 'general-business' || deck.scenario === 'general-document') && slide.kind === 'team-roster' && path[0] === 'members'
          && /^(?:title|roleTag|credentials)$/.test(path[2] ?? '') && /^[—–-]+$/.test(text.trim())) return;
        if (markers.test(text) || verbMarker.test(text.trim()) || rosterField && isPitchGapMarker(text)) add(path, value, context);
        return;
      }
      if (Array.isArray(value)) {
        value.forEach((item, index) => scan(item, [...path, String(index)], context));
        return;
      }
      if (!value || typeof value !== 'object') return;
      const record = value as Record<string, unknown>;
      if (typeof record.heading === 'string' && isPitchGapMarker(record.heading) && typeof record.body === 'string'
        && (isPitchGapMarker(record.body) || /^(?:补充本页的事实、数据或确认事项|Add the facts, figures or decisions for this page)/i.test(record.body))) {
        const heading = tr('已确认事项', 'Confirmed details');
        add([...path, 'body'], record.body, contentLabel(slide.title) ?? heading, heading);
        return;
      }
      for (const [key, item] of Object.entries(record)) {
        if (nonContent.has(key) || key.includes('.') || ['__proto__', 'constructor', 'prototype'].includes(key)) continue;
        const label = [record.label, record.heading, record.stage, record.name].find(candidate => candidate !== item && contentLabel(candidate));
        scan(item, [...path, key], contentLabel(label) ?? context);
      }
    }

    scan(slide, []);
  }
  return gaps;
}
