import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { submarketGuideV2Schema, structuredResearchReviewError } from '../../src/app/map/model/submarketIntelligence.ts';
import { readEdition } from './edition.mjs';

const directory = new URL('../../data/submarket-research/2026-12-03/', import.meta.url);
const { values } = parseArgs({ options: { check: { type: 'boolean' }, 'dry-run': { type: 'boolean' },
  apply: { type: 'boolean' }, market: { type: 'string' }, 'baseline-dir': { type: 'string' } } });
assert.equal([values.check, values['dry-run'], values.apply].filter(Boolean).length, 1,
  '用法：import-guide-v2.mjs --check | --dry-run | --apply [--market CBD] [--baseline-dir <dir>]');

const guides = readdirSync(directory).filter(file => file.endsWith('.json')).sort().map(file => {
  const result = submarketGuideV2Schema.safeParse(JSON.parse(readFileSync(new URL(file, directory), 'utf8')));
  assert.ok(result.success, `${file}: ${JSON.stringify(result.error?.issues)}`);
  assert.equal(structuredResearchReviewError(result.data), null, file);
  return result.data;
}).filter(guide => !values.market || guide.market === values.market);
assert.ok(guides.length && new Set(guides.map(guide => guide.market)).size === guides.length, '找不到指定商圈或商圈重复');

if (values.check) {
  console.log('通过结构及发布文案校验：' + guides.map(guide => guide.market).join('、'));
} else {
  // Match the existing edition-import workflow. Run the generated SQL with
  // psql -v ON_ERROR_STOP=1 against the explicitly selected database.
  const isV2Baseline = Boolean(values['baseline-dir']);
  const baseline = isV2Baseline
    ? new Map(readdirSync(resolve(values['baseline-dir'])).filter(file => file.endsWith('.json')).sort().map(file => {
        const result = submarketGuideV2Schema.safeParse(JSON.parse(readFileSync(new URL(file, pathToFileURL(resolve(values['baseline-dir']) + '/')), 'utf8')));
        assert.ok(result.success, `baseline ${file}: ${JSON.stringify(result.error?.issues)}`);
        return [result.data.market, result.data];
      }))
    : new Map(readEdition().map(guide => [guide.market, guide]));
  const eligibilityPredicate = isV2Baseline
    ? `p.research = g.baseline`
    : `(p.research = g.baseline or (p.research is null and not exists (
      select 1 from public.map_submarket_research_versions v where v.submarket = p.submarket
    )))
    and not exists (
      select 1 from public.map_submarket_research_versions v
      where v.submarket = p.submarket and v.research->'version' = '2'::jsonb
    )`;
  const literal = value => "'" + value.replaceAll("'", "''") + "'";
  const json = value => value == null ? 'null' : literal(JSON.stringify(value)) + '::jsonb';
  const records = guides.map(guide => `(${literal(guide.market)}, ${json(guide)}, ${json(baseline.get(guide.market))})`).join(',\n');
  process.stdout.write(`begin;
set local lock_timeout = '10s';
set local statement_timeout = '60s';
set local standard_conforming_strings = on;
create temporary table guide_edition (market text primary key, research jsonb not null, baseline jsonb) on commit drop;
insert into guide_edition values
${records};

do $guide$
begin
  perform p.submarket
  from public.map_submarket_profiles p join guide_edition g on g.market = p.submarket
  order by p.submarket for update of p;

  if exists (select 1 from guide_edition g left join public.map_submarket_profiles p on p.submarket = g.market
    where p.submarket is null) then
    raise exception 'Import stopped: missing market profile';
  end if;

  if exists (
    select 1 from guide_edition g
    cross join lateral jsonb_array_elements(g.research->'projects') as item(project)
    left join public.buildings b on b.id = (item.project->>'buildingId')::uuid and b.submarket = g.market
      and b.is_active and b.tracking_scope = 'tracked' and b.project_type is distinct from 'future'
    where b.id is null
  ) then
    raise exception 'Import stopped: a representative project is missing or outside its active market';
  end if;
end
$guide$;

with target as (
  select p.submarket, p.updated_at, p.research as previous, g.research
  from public.map_submarket_profiles p join guide_edition g on g.market = p.submarket
  where p.is_published and p.research is distinct from g.research
    and ${eligibilityPredicate}
), changed as (
  update public.map_submarket_profiles p
  set research = t.research, updated_at = statement_timestamp(), updated_by = null
  from target t where p.submarket = t.submarket and p.updated_at = t.updated_at
  returning p.submarket, p.research, p.updated_at, t.previous
), audit as (
  insert into public.audit_logs
    (user_id, request_source, action_type, module, target_table, target_id, target_name, details, old_values, new_values)
  select 'tool:chatgpt_submarket_research', 'server', 'ADMIN_DATA_OPERATION', 'map', 'map_submarket_profiles',
    submarket, submarket, jsonb_build_object('operation','auto_publish_submarket_guide','edition',research->>'updatedOn'),
    jsonb_build_object('research',previous), jsonb_build_object('research',research,'updated_at',updated_at)
  from changed returning target_id
)
select count(*) as updated, (select count(*) from audit) as audited from changed;

select g.market as submarket, case
  when p.is_published and p.research = g.research then 'guide_active'
  when not p.is_published then 'preserved_draft'
  else 'preserved_existing_or_rolled_back'
end as result
from guide_edition g join public.map_submarket_profiles p on p.submarket = g.market
order by g.market;
${values.apply ? 'commit;' : 'rollback;'}
`);
}
