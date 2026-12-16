// Synthetic rows for the September import that preceded the checked-in repairs.
// Building names and identifiers are the foreign keys in the migrations. No
// customer, user or original deal details are needed by these fixtures.
export const referenceGaps = `
  insert into public.lease_building_alias_review
    (historical_name,historical_row_count,resolution_status,confidence,external_canonical_name)
  select 'fixture-gap-'||n,case when n<=27 then 7 else 6 end,'INVENTORY_GAP','ABSOLUTE','fixture-ref-'||((n-1)%38)
  from generate_series(1,46) n;
  insert into public.lease_transactions_history(id,source_uid,new_building)
  select gen_random_uuid(),historical_name||'-'||i,historical_name
  from public.lease_building_alias_review, lateral generate_series(1,historical_row_count) i
  where historical_name like 'fixture-gap-%';
`;

// The separately provisioned row-to-project relation is used by two repairs.
// Install the missing import contract after v19 and before the first such write.
export function rowProjectFixture(v19) {
  const start = v19.indexOf('create or replace view public.lease_transactions_read_v1');
  const end = v19.indexOf('revoke all', start);
  const clause = "from public.lease_building_project_map p\n  where p.market_code='BJ' and p.alias_name=trim(h.new_building)";
  const query = v19.slice(start,end);
  if (!query.includes(clause)) throw new Error('Unexpected September import view');
  return `
    create table public.lease_building_record_project_map (
      source_uid text references public.lease_transactions_history(source_uid),
      building_id uuid references public.buildings(id), market_code text not null, match_method text,
      verification_status text, evidence_snapshot jsonb, updated_at timestamptz default now(),
      primary key(source_uid,building_id)
    );
    revoke all on public.lease_building_record_project_map from anon,authenticated;
    ${query.replace(clause, `from (
      select building_id from public.lease_building_project_map where market_code='BJ' and alias_name=trim(h.new_building)
      union select building_id from public.lease_building_record_project_map where market_code='BJ' and source_uid=h.source_uid
    ) p`)}
  `;
}

const populations = {
  '20260921051415': { '北京.国际': 4, 北京国际大厦: 3, 潮驿178: 3, 金融街公寓: 3 },
  '20260921051711': { 保利大都会: 3, 国会一期: 3 },
  '20260921052316': { 庚坊: 3 },
  '20260921052321': { 索尼大厦: 3 },
  '20260921062441': { 东升海开园: 3 },
  '20260921063024': { 万豪酒店: 3 },
  '20260921063305': { 北京启皓: 2, 环贸: 2 },
  '20260921064135': { 国兴大厦: 1 },
  '20260921064733': { 航星园: 2, 盈创动力大厦: 2 },
  '20260921065208': { 颐提港: 2, 阿里中心A座: 2 },
  '20260921065215': { 东进国际中心: 2 },
  '20260922010514': { 启达北旺中心: 3 },
  '20260922012653': { 威盛大厦: 2, 恒祥大厦: 2 },
  '20260922012825': { 北方地产大厦: 2 },
  '20260922013129': { 京蒙高科大厦: 2 },
  '20260922013238': { 太极大厦: 2 },
  '20260922013421': { 远大中心: 2 },
  '20260922030427': { 国寿中心: 2, 东升三期: 4 },
  '20260922051310': { 启达北旺: 2 },
};
const tracked = {
  '20260921063024': ['荷华明城大厦'],
  '20260921063305': ['启皓北京','环球贸易中心A、B座','环球贸易中心C、D座','环球贸易中心E座','环球贸易中心F座'],
  '20260921064733': ['中关村雍和航星科技园'],
  '20260921065208': ['颐堤港'],
  '20260921071833': ['万科时代中心奥林'],
};

export function seedLaterAliases(name, text) {
  const prefix = name.slice(0,14);
  const rows = { ...populations[prefix] };
  const buildings = new Set(tracked[prefix]);
  const statements = [];
  const matches = [...text.matchAll(/^\('([^']+)','([^']+)'/gm)];
  if (/^20260921(063718|063935|064742|065215|065456|065705|065859)/.test(name)) {
    for (const [,label] of matches) rows[label] = 2;
  }
  if (/^20260921061(145|616)/.test(name)) {
    for (const [,label,target] of matches) {
      buildings.add(target);
      if (label.length < 64) rows[label] = 1;
    }
    if (prefix === '20260921061145') rows['融科A'] += 3;
  }
  if (prefix === '20260922051110') {
    for (const [,label] of matches) rows[label] = 1;
    statements.push(`insert into public.buildings(name,tracking_scope,project_type,is_active)
      select '首科大厦','reference_only','reference',false where not exists (select from public.buildings where name='首科大厦');`);
  }
  const refs = new Map([
    ['fd705f4a-558b-49cc-9358-be992c944b21','启达北旺中心'],
    ['75cccccb-154b-4a9f-9ec7-385bd0c79126','国寿中心样本'],
    ['e8f0bb18-2f8b-4e6b-889c-b174d6315c72','北方地产大厦'],
  ]);
  const ids = new Set([...text.matchAll(/'([a-f0-9-]{36})'/g)].map(m => m[1]));
  for (const [id,label] of refs) if (rows[label]) ids.add(id);
  for (const id of ids) {
    const label = refs.get(id) ?? (prefix === '20260921052321' ? '东煌大厦' : 'fixture-' + id);
    const role = refs.has(id) ? "'reference_only','reference',false" : "'tracked','office',true";
    statements.push(`insert into public.buildings(id,name,tracking_scope,project_type,is_active)
      values ('${id}','${label}',${role}) on conflict (id) do nothing;`);
  }
  for (const target of buildings) statements.push(`insert into public.buildings(name,is_active) select '${target}',true
    where not exists (select from public.buildings where name='${target}');`);
  for (const [label,n] of Object.entries(rows)) statements.push(`
    insert into public.lease_transactions_history(id,source_uid,new_building)
      select gen_random_uuid(),gen_random_uuid()::text,'${label}' from generate_series(1,${n});
    insert into public.lease_building_alias_review(historical_name,historical_row_count)
      values ('${label}',${n}) on conflict do nothing;`);
  const imported = new Set([...text.matchAll(/'([a-f0-9]{64})'/g)].map(m => m[1]));
  for (const uid of imported) {
    const label = uid.startsWith('85ca24') ? '北京国际' : uid.startsWith('b047bc') ? '北京国际中心'
      : prefix === '20260921064135' ? '国兴大厦' : 'sample-' + uid;
    statements.push(`insert into public.lease_transactions_history(id,source_uid,new_building)
      values (gen_random_uuid(),'${uid}','${label}') on conflict do nothing;`);
  }
  return statements.join('\n');
}
