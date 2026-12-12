import { pitchGroundingTables, pitchTableFacts } from './chart-grounding';
import type { PitchIntake } from './intake';
import { pitchCopy, type PitchLanguage } from './locale';

type Material = PitchIntake['materials'][number];
const sheetName = /\.(?:xlsx?|csv)$/i;
const metricKey = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
  .replace(/^(?:项目|总包|overall|project)(?=预算|budget)/i, '').replace(/^(?:预算(?:上限|限额|总额|约)?|budget(?:cap|ceiling|limit)?)$/i, 'budget');
const amount = '([+−-]?(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?)\\s*(亿元|万元|万(?:元)?|元|%|％|人|家|项|㎡|平米|平方米|m²|m2|RMB|USD|CNY)?';
const statement = new RegExp(`^\\s*(?:[-*•]\\s+)?(?:\\*\\*)?([\\p{L}][\\p{L}\\d /·_-]{0,32}?)(?:\\*\\*)?\\s*(?:[:：=]|为|约|达(?:到)?|上限)\\s*(?:约|大约|约为)?\\s*${amount}(?:上限)?[。.!；;]?\\s*$`, 'iu');
const amountOnly = new RegExp(`^${amount}$`, 'iu');

function quantity(value: string) {
  const match = amountOnly.exec(value.normalize('NFKC').trim());
  if (!match) return;
  const unit = match[2]?.toLowerCase() ?? '';
  const valueNumber = Number(match[1].replaceAll(',', '').replace('−', '-'));
  if (!Number.isFinite(valueNumber)) return;
  if (/^(?:亿|万|元)|^(?:rmb|cny)$/.test(unit))
    return { value: valueNumber * (unit.startsWith('亿') ? 1e8 : unit.startsWith('万') ? 1e4 : 1), unit: 'CNY' };
  return { value: valueNumber, unit: /^(?:m2|平方米|平米)$/.test(unit) ? 'area' : unit };
}

export function reconcilePitchAttachments(prompt: string, materials: readonly Material[], language?: PitchLanguage, office = false) {
  const tables = materials.flatMap(material => {
    const isSheet = sheetName.test(material.name);
    return pitchGroundingTables([material.text], office).map(table => ({ table, material, isSheet }));
  });
  tables.sort((a, b) => Number(b.isSheet) - Number(a.isSheet) || (b.material.updatedAt ?? 0) - (a.material.updatedAt ?? 0));
  const seenTables = new Set<string>();
  const tableFacts = tables.flatMap(({ table, material, isSheet }) => {
    const key = JSON.stringify([table.headers, table.rows]).normalize('NFKC').replace(/\s+/g, '');
    if (seenTables.has(key)) return [];
    seenTables.add(key);
    const metricRows = /^(?:指标(?:名称)?|科目|项目|metric|item|kpi)$/i.test(table.headers[0]);
    const simpleValues = table.headers.length === 2 && /^(?:值|数值|金额|预算|value|amount)(?:[（(].+[）)])?$/i.test(table.headers[1]);
    return pitchTableFacts([table]).map(({ id: _id, ...fact }) => {
      const scalar = metricRows && simpleValues && fact.subject;
      return { fact: { ...fact, ...(scalar ? { label: scalar, subject: undefined } : {}), citation: material.name },
        isSheet, updatedAt: material.updatedAt ?? 0, key: metricKey(scalar || fact.label) };
    });
  });
  const latest = new Map<string, typeof tableFacts[number]>();
  // A plain statement is matched only when the table identifies the same metric and supplies a compatible unit.
  for (const entry of tableFacts) {
    if (!entry.isSheet || entry.fact.subject || !quantity(entry.fact.value)) continue;
    const current = latest.get(entry.key);
    if (!current || entry.updatedAt > current.updatedAt) latest.set(entry.key, entry);
  }
  const notes = new Set<string>();
  const difference = (winner: typeof tableFacts[number], prior: string, source?: string) => {
    notes.add(pitchCopy(language, `${winner.fact.label}采用《${winner.fact.citation}》的 ${winner.fact.value}，${source ? `《${source}》` : '原文'}为 ${prior}。`,
      `${winner.fact.label}: ${winner.fact.value} in ${winner.fact.citation}; ${source ?? 'the written source'} says ${prior}.`).slice(0, 400));
  };
  const reconcileText = (text: string) => text.split('\n').map(line => {
    const match = statement.exec(line);
    const winner = match && latest.get(metricKey(match[1]));
    if (!match || !winner) return line;
    const original = quantity([match[2], match[3]].filter(Boolean).join(' '));
    const preferred = quantity(winner.fact.value);
    if (!original || !preferred || original.unit !== preferred.unit) return line;
    if (original.value !== preferred.value) {
      const prior = [match[2], match[3]].filter(Boolean).join(' ');
      difference(winner, prior);
    }
    return `${winner.fact.label}：${winner.fact.value}`;
  }).join('\n');
  const facts = tableFacts.filter(entry => {
    const selected = latest.get(entry.key);
    return !selected || entry.fact.subject || (entry === selected
      || quantity(selected.fact.value)?.unit !== quantity(entry.fact.value)?.unit);
  }).map(({ fact }) => fact);
  const promptWithMergedFacts = reconcileText(prompt);
  const materialsWithMergedFacts = materials.map(material => {
    if (!sheetName.test(material.name)) return { ...material, text: reconcileText(material.text) };
    const outdated = new Set(tableFacts.flatMap(entry => {
      const winner = latest.get(entry.key);
      if (!winner || entry === winner || entry.fact.subject || entry.fact.citation !== material.name) return [];
      const prior = quantity(entry.fact.value);
      const selected = quantity(winner.fact.value);
      if (!prior || !selected || prior.unit !== selected.unit) return [];
      if (prior.value !== selected.value) difference(winner, entry.fact.value, material.name);
      return [entry.key];
    }));
    if (!outdated.size) return material;
    const text = material.text.split('\n').filter(line => {
      const firstCell = line.replace(/^\|/, '').split(/[\t|]/, 1)[0].trim();
      return !outdated.has(metricKey(firstCell));
    }).join('\n');
    return { ...material, text };
  });
  return { prompt: promptWithMergedFacts, materials: materialsWithMergedFacts, facts, notes: [...notes].slice(0, 10) };
}
