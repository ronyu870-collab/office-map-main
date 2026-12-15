import { z } from 'zod';
import { extractBriefMaterial, withoutPerPersonArea } from './brief-material';
import { cleanPitchText } from './intake';

export const PITCH_SQM_PER_PERSON = 10;
const excerpt = z.string().trim().min(1).max(140);
export const briefSpecModelSchema = z.strictObject({
  industry: excerpt.optional(), audience: excerpt.optional(),
  hardConstraints: z.array(excerpt).max(6).optional(), coreIssues: z.array(excerpt).max(6).optional(),
  spaceQuote: excerpt.optional(),
});
export type PitchBriefWritingPort = (brief: string, signal?: AbortSignal) => Promise<unknown>;

const number = '[0-9]+(?:,[0-9]{3})*(?:\\.[0-9]+)?';
const numeric = (value?: string) => Number(value?.replaceAll(',', ''));
const people = new RegExp(`(?:办公人数|员工人数|团队人数|团队规模|办公席位|人数|headcount)\\s*[:：为=约]*\\s*(${number})|(${number})\\s*(?:人(?:规模|左右|办公|团队)?|名员工|席位|个工位|employees?|people|staff|workstations?)`, 'i');
const ratio = new RegExp(`(?:人均|per person)\\s*(${number})\\s*(?:平方米|平米|㎡|m2|sqm|平)|(${number})\\s*(?:平方米|平米|㎡|m2|sqm|平)\\s*[/每]\\s*(?:人|person)`, 'i');
const normalize = (value: string) => value.normalize('NFKC').replaceAll(/\s+/g, '').toLowerCase();
const areaMeasure = `(${number})\\s*(万)?\\s*(?:平方米|平米|㎡|m2|sqm|sq\\.?\\s*m|平)(?![/\\dA-Z])`;
const lowerArea = new RegExp(
  `(?:至少|最少|最低|下限|不低于|不少于|不小于|(?:不得|不能)(?:低于|少于|小于)|>=|≥|\\bat least\\b|\\bminimum\\b)\\s*(?:为|是|of|is|[:：=])?\\s*${areaMeasure}` +
  `|${areaMeasure}\\s*(?:及以上|以上|起\\s*(?=[，,。；;\\s]|$)|\\bor more\\b|\\band above\\b)`, 'gi',
);

function pitchHardAreaMinimum(text: string) {
  const floors = Array.from(withoutPerPersonArea(text).matchAll(lowerArea), match =>
    numeric(match[1] ?? match[3]) * (match[2] || match[4] ? 10_000 : 1)).filter(value => Number.isFinite(value) && value > 0);
  return floors.length ? Math.max(...floors) : undefined;
}

export function parsePitchBriefSpec(input: string, publicInput: string, model?: unknown) {
  input = cleanChatBrief(input);
  const text = input.normalize('NFKC');
  const modelResult = briefSpecModelSchema.safeParse(model);
  const allow = (value: string | undefined) => value && normalize(publicInput).includes(normalize(value))
    && cleanPitchText(value).text === value ? value : undefined;
  const proposal = modelResult.success ? modelResult.data : undefined;
  const spaceQuote = allow(proposal?.spaceQuote);
  // A supported source quote can extract a less common phrasing, but the area
  // and all budget arithmetic remain bound to the original units and quantities.
  const count = people.exec(text) ?? (spaceQuote ? people.exec(spaceQuote.normalize('NFKC')) : null);
  const countValue = numeric(count?.[1] ?? count?.[2]);
  const headcount = Number.isInteger(countValue) && countValue > 0 && countValue <= 10_000 ? countValue : undefined;
  const ratioMatch = ratio.exec(text);
  const ratioValue = numeric(ratioMatch?.[1] ?? ratioMatch?.[2]);
  const areaPerPerson = ratioValue >= 1 && ratioValue <= 100 ? ratioValue : PITCH_SQM_PER_PERSON;
  const constraints = text.split(/[。；;\r\n]/).filter(part => /必须|只看|仅限|不可|硬性|至少|最少|不低于|不少于|不小于|不得|严禁|must|only|at least|no more than/i.test(part));
  const hardConstraints = [...new Set([...(proposal?.hardConstraints ?? []).flatMap(value => allow(value) ?? []),
    ...constraints.map(part => cleanPitchText(part).text.trim().slice(0, 140)).filter(Boolean)])].slice(0, 6);
  const budget = extractBriefMaterial(input);
  const hardMinimumAreaSqm = pitchHardAreaMinimum(text);
  return {
    headcount, areaPerPerson, headcountAreaSqm: headcount && headcount * areaPerPerson,
    estimatedArea: ratioMatch === null,
    budget: { total: budget.budgetInput, unitMonthly: budget.rentBudget },
    industry: allow(proposal?.industry) ?? /(?:行业|industry)\s*[:：]\s*([^。；;，,\n]{2,40})/i.exec(text)?.[1]?.trim(),
    audience: allow(proposal?.audience) ?? /(?:受众|听众|汇报对象|面向|audience)\s*[:：为]?\s*([^。；;，,\n]{2,40})/i.exec(text)?.[1]?.trim(),
    hardConstraints,
    coreIssues: [...new Set((proposal?.coreIssues ?? []).flatMap(value => allow(value) ?? []))],
    hardMinimumAreaSqm,
    hardArea: hardMinimumAreaSqm !== undefined || hardConstraints.some(part => /面积|平米|平方米|㎡|m2|sqm|(?:至少|不低于|不少于).*平|\barea\b|\bsize\b/i.test(part)),
    hardBudget: /(?:预算|成本|租金).{0,14}(?:上限|封顶|不可超|不超过|不得超过)|(?:上限|封顶|不超过).{0,12}(?:元|万)|budget cap|price cap|rent ceiling/i.test(text)
      || hardConstraints.some(part => /预算|租金|成本|budget|rent/i.test(part))
      || Boolean((budget.budgetInput || budget.rentBudget) && !/(?:预算|租金).{0,12}(?:可调整|可浮动|可放宽|有弹性)/.test(text)),
    flexibleSubmarket: /(?:商圈|区位|区域|位置|submarkets?).{0,12}(?:灵活|不限|可放宽|可调整|flexible)|(?:接受|可考虑|可接受)(?:同类|附近|相邻|周边)(?:区域|商圈)?/i.test(text)
      && !hardConstraints.some(part => /商圈|区位|区域|submarkets?|district/i.test(part)),
  };
}

/** Only strip speaker names tied to chat timestamps. Preserve labelled business fields and dates. */
export function cleanChatBrief(raw: string) {
  const stamp = /^(?:\[|【)?(?:(?:\d{4}[-/.年])?\d{1,2}[-/.月]\d{1,2}日?|昨天|今天|星期[一二三四五六日])?\s*(?:上午|下午|晚上)?\s*\d{1,2}[:：]\d\d(?:[:：]\d\d)?(?:\]|】)?\s*/u;
  const lines = raw.split(/\r?\n/);
  const cleaned = lines.map(line => {
    const text = line.trim();
    const prefix = stamp.exec(text);
    if (prefix) return text.slice(prefix[0].length).replace(/^(?!预算|面积|时间|租期|需求|地点|客户要求|预算上限)[^:：]{1,20}[:：]\s*/u, '');
    const sender = /^([^:：]{1,28}?)\s+(.+)$/.exec(text);
    if (sender && stamp.test(sender[2])) return sender[2].replace(stamp, '').replace(/^[:：]\s*/, '');
    return line;
  });
  return cleaned.filter(line => !/^\s*(?:\[(?:图片|动画表情|语音|文件)\]|以下为聊天记录|.+撤回了一条消息)\s*$/u.test(line)).join('\n').trim();
}
