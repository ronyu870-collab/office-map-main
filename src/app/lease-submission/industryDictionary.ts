import type { SystemConfig } from '@/src/lib/system-config/schema';

export type IndustryRow = {
  industry_level1: string; sub_industry: string | null; aliases: string[]; sort_order: number; is_active: boolean;
};

export function leaseIndustryDictionary(rows: IndustryRow[], config: SystemConfig['industry_dictionary']) {
  const industries = new Map<string, Map<string, string[]>>();
  for (const row of rows.filter(row => row.is_active).sort((a, b) => a.sort_order - b.sort_order)) {
    const name = row.industry_level1.trim();
    const sub = row.sub_industry?.trim();
    if (!name || !sub) continue;
    const group = industries.get(name) ?? new Map<string, string[]>();
    group.set(sub, row.aliases);
    industries.set(name, group);
  }
  const canonical = (value: string) => Object.hasOwn(config.aliases, value) ? config.aliases[value] : value;
  const industryName = (value: string) => {
    const name = canonical(value.trim());
    return industries.has(name) ? name : '';
  };
  const options = (name: string) => Array.from(industries.get(industryName(name))?.keys() ?? []);
  const matchesIndustry = (name: string, query: string) => [name,
    ...Object.keys(config.aliases).filter(alias => config.aliases[alias] === name)]
    .some(term => term.toLowerCase().includes(query.trim().toLowerCase()));
  const matches = (name: string, sub: string, query: string) => matchesIndustry(sub, query)
    || (industries.get(industryName(name))?.get(sub) ?? [])
      .some(term => term.toLowerCase().includes(query.trim().toLowerCase()));
  function resolve(name: string, value: string, custom = false) {
    const industry = industryName(name);
    const group = industries.get(industry);
    const sub = canonical(value.trim());
    if (!group || !sub) return null;
    if (group.has(sub)) return { industry, sub_industry: sub };
    const matched = [...group].filter(([, aliases]) => aliases.includes(sub));
    if (matched.length === 1) return { industry, sub_industry: matched[0][0] };
    if (matched.length || !custom || !config.custom_sub_industry_allowed) return null;
    return { industry, sub_industry: sub };
  }
  return { names: [...industries.keys()], industryName, options, matchesIndustry, matches, resolve };
}
