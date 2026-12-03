import type { SubmarketGuideV2, SubmarketIntelligence } from './submarketIntelligence';

export type ResearchMarketType = 'office' | 'park' | 'mixed';
export type ResearchTheme = 'competition' | 'demand' | 'location' | 'outlook';

const quantifiedMarketCopy = /(?:空置率|租金)[^。；，]{0,28}?\d+(?:\.\d+)?\s*(?:[%％]|个百分点|元)/;
const labeledCitation = /[（(【\[]\s*(?:(?:数据|资料|信息)?来源|信源|参考链接)\s*[：:][^）)】\]]*[）)】\]]/g;
const citationIndex = /(?:\[\d+(?:\s*[,，、-]\s*\d+)*\]|〔\d+〕|【\d+】)/g;
const sourceSuffix = /(?:^|[，,；;。]\s*)(?:(?:数据|资料|信息)?来源|信源|参考链接)\s*[：:][^。！？；;]*/;
const publisherReporting = /^(?:的)?\s*(?:(?:独立样本|公开市场研究|报告|研究|监测|统计|数据|公告)\s*(?:显示|指出|表明|称|列举|披露|收录|提及|报道)|(?:显示|指出|表明|称))\s*[：:，,]?\s*/;
const genericReporting = /^(?:公开市场研究|独立监测|独立公开观察|公开市场监测|独立公开样本)(?:显示|指出|表明|称)\s*[：:，,]?\s*/;

export function customerResearchText(value: string, research: SubmarketIntelligence): string {
  const publishers = (research.sources ?? []).map(source => source.publisher.split(/[（(]/)[0].trim()).filter(Boolean);
  return value
    .replace(labeledCitation, '')
    .replace(citationIndex, '')
    .replace(/https?:\/\/[^\s）)】\]。，；！？]+/g, '')
    .split(/(?<=[。！？；;])/)
    .map(sentence => {
      const text = sentence.trim().replace(sourceSuffix, '');
      const lead = text.replace(/^(?:据|根据)\s*/, '');
      const publisher = publishers.find(name => lead.startsWith(name) && publisherReporting.test(lead.slice(name.length)));
      return publisher ? lead.slice(publisher.length).replace(publisherReporting, '') : text.replace(genericReporting, '');
    })
    .filter(sentence => /[\p{L}\p{N}]/u.test(sentence) && !quantifiedMarketCopy.test(sentence))
    .join('').trim();
}

export function buildResearchPresentation(research: SubmarketIntelligence) {
  const copy = (text: string) => customerResearchText(text, research);
  const projects = research.projects.map(({ buildingId, role, reason }) => ({
    buildingId, role: copy(role), reason: copy(reason),
  }));
  if (research.version === 2) return {
    positioning: research.positioning, summary: research.summary, tags: research.tags,
    guide: research.guide, highlights: research.highlights, regionalNotes: [], projects,
  };
  const facts = research.facts.flatMap(item => {
    if (item.measure && /空置率|租金/.test(item.title)) return [];
    const body = copy(item.body), title = copy(item.title);
    const measure = item.measure && copy(item.measure.value + ' ' + item.measure.unit);
    const detail = measure && !body.replace(/\s/g, '').includes(measure.replace(/\s/g, '')) ? measure + '。' + body : body;
    return detail && title ? [{ title, body: detail, lines: item.lines, planned: item.status === 'planned' }] : [];
  });
  const observations = research.observations.flatMap(item => {
    const title = copy(item.title), body = copy(item.body);
    return title && body ? [{ title, body, lines: undefined, planned: false }] : [];
  });
  return {
    positioning: copy(research.positioning).replace(/[；;]\s*(?:\d{4}Q[1-4]|\d{4}年).*$/, ''),
    summary: '', tags: [], guide: null as SubmarketGuideV2['guide'] | null,
    highlights: [], regionalNotes: [...observations, ...facts], projects,
  };
}

export type SubmarketResearchPresentation = ReturnType<typeof buildResearchPresentation>;
