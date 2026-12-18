import { isToolUIPart, type UIMessage } from 'ai';
import type { BriefMaterial } from '@/src/lib/pitch-v2/brief-material';

export const MENTION_SUBMARKETS = [
  'CBD', '金融街', '中关村', '望京-酒仙桥', '丽泽', '燕莎', '东城商务区', '亦庄', '亚奥', '上地', '奥运村', '通州', '丰台',
] as const;

export type MentionCandidate = { label: string; kind: 'submarket' | 'building' };

export function collectMentionCandidates(messages: readonly UIMessage[], mapNames?: readonly string[]): MentionCandidate[] {
  const seen = new Set<string>();
  const list: MentionCandidate[] = [];
  const push = (label: string, kind: MentionCandidate['kind']) => {
    const clean = label.trim();
    if (!clean) return;
    const key = `${kind}:${clean.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    list.push({ label: clean, kind });
  };
  for (const name of mapNames ?? []) push(name, 'building');
  for (const message of messages) {
    if (message.role !== 'assistant') continue;
    for (const part of message.parts.filter(isToolUIPart)) {
      if (part.state !== 'output-available' || !part.output || typeof part.output !== 'object') continue;
      if ('buildings' in part.output && Array.isArray(part.output.buildings)) {
        for (const item of part.output.buildings) {
          if (item && typeof item === 'object' && 'name' in item && typeof item.name === 'string') {
            push(item.name, 'building');
          }
        }
      }
    }
  }
  for (const submarket of MENTION_SUBMARKETS) push(submarket, 'submarket');
  return list;
}

/** Detect an active `@query` token right before the caret while ignoring email addresses like `user@domain.com`. */
export function activeMentionQuery(text: string, caret: number): { start: number; query: string } | null {
  if (caret <= 0 || caret > text.length) return null;
  const before = text.slice(0, caret);
  const at = before.lastIndexOf('@');
  if (at < 0) return null;
  if (at > 0 && /[\p{L}\p{N}_.-]/u.test(before[at - 1])) return null;
  const query = before.slice(at + 1);
  if (/[\s\r\n@]/.test(query) || query.length > 30) return null;
  return { start: at, query };
}

export function filterMentionCandidates(candidates: readonly MentionCandidate[], query: string): MentionCandidate[] {
  const q = query.trim().toLowerCase();
  const matched = q ? candidates.filter(item => item.label.toLowerCase().includes(q)) : candidates;
  return matched.slice(0, 8);
}

export function applyMention(text: string, start: number, caret: number, value: string): { text: string; caret: number } {
  const prefix = text.slice(0, start);
  const suffix = text.slice(caret);
  const inserted = suffix.startsWith(' ') ? value : `${value} `;
  return { text: `${prefix}${inserted}${suffix}`, caret: prefix.length + inserted.length };
}

/** Keep the screenshot's review notice and the entire existing draft together. */
export function appendImageBriefPrompt(draft: string, prompt: string): string | null {
  const combined = draft.trim() ? `${draft}\n\n${prompt}` : prompt;
  return combined.length <= 8000 ? combined : null;
}

export function formatBriefMaterialPrompt(filename: string, material: BriefMaterial): string {
  const parts: string[] = [];
  if (material.markets.length) parts.push(`目标片区：${material.markets.join('、')}`);
  if (material.areaSqm) parts.push(`需求面积约 ${material.areaSqm.toLocaleString('zh-CN')} ㎡`);
  if (material.termMonths) parts.push(`租期 ${material.termMonths} 个月`);
  if (material.monthlyBudget) {
    parts.push(`月预算约 ${Math.round(material.monthlyBudget).toLocaleString('zh-CN')} 元`);
  } else if (material.rentBudget) {
    parts.push(`租金预算约 ${material.rentBudget} 元/㎡/月`);
  } else if (material.budgetInput) {
    const periodLabels: Record<NonNullable<BriefMaterial['budgetInput']>['period'], string> = {
      month: '月预算参考',
      year: '年预算参考',
      term: '全租期预算参考',
      unknown: '预算金额参考（期间待确认）',
    };
    parts.push(`${periodLabels[material.budgetInput.period]} ${material.budgetInput.amount.toLocaleString('zh-CN')} 元`);
  }
  if (material.quotes.length) {
    const shown = material.quotes.slice(0, 10);
    const quoteLines = shown.map(quote => {
      const details: string[] = [];
      if (quote.dailyRent !== undefined) details.push(`日租 ${quote.dailyRent} 元/㎡/天`);
      if (quote.managementFee !== undefined) details.push(`物业 ${quote.managementFee} 元/㎡/月`);
      if (quote.rentFreeMonths !== undefined) details.push(`免租 ${quote.rentFreeMonths} 个月`);
      return details.length ? `${quote.name}（${details.join('，')}）` : quote.name;
    });
    const omitted = material.quotes.length - shown.length;
    parts.push(`备选报价：${quoteLines.join('；')}${omitted > 0 ? `（另含 ${omitted} 项未列入本轮，可按需补充）` : ''}`);
  }
  const reviewLabels: Record<NonNullable<BriefMaterial['review']>[number], string> = {
    'budget-period': '预算所属期间（月/年/全租期）',
    'fee-unit': '物业费计价单位',
    'rent-free-unit': '免租期单位',
    'private-boundary': '',
  };
  const checks = (material.review ?? []).map(flag => reviewLabels[flag]).filter(Boolean);
  if (checks.length) parts.push(`待先核对：${checks.join('、')}`);
  const safeName = filename.replace(/[\r\n]/g, ' ').trim() || '需求附件';
  const instruction = checks.length
    ? '请先确认上述待核对条件，再结合最新行情给出候选推荐与成本测算建议。'
    : '请结合最新行情给出候选推荐与成本测算建议。';
  return `参考已导入需求（${safeName}）：${parts.join('；')}。${instruction}`;
}
