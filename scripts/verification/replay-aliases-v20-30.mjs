import assert from 'node:assert/strict';

const quote = value => "'" + value.replaceAll("'", "''") + "'";

function values(migration, temporaryTable) {
  const start = migration.indexOf(`insert into ${temporaryTable} values\n`);
  assert.ok(start >= 0, temporaryTable);
  const input = migration.slice(start).split('\n\n')[0];
  const rows = input.split('\n').slice(1).map(line => {
    const match = line.match(/^\('((?:[^']|'')*)',(\d+|'(?:[^']|'')*')/);
    assert.ok(match, line);
    return [match[1].replaceAll("''", "'"), match[2].startsWith("'") ? match[2].slice(1, -1).replaceAll("''", "'") : Number(match[2])];
  });
  assert.ok(rows.length > 0, temporaryTable);
  return rows;
}

function buildings(pairs) {
  if (!pairs.length) return '';
  return `
    insert into public.buildings(name) select distinct i.name
    from (values ${pairs.map(([, name]) => `(${quote(name)})`).join(',')}) i(name)
    where not exists(select from public.buildings b where b.name=i.name);
  `;
}

function history(group) {
  if (!group.length) return '';
  return `
    with expected(alias,amount) as (values ${group.map(([alias, amount]) => `(${quote(alias)},${amount})`).join(',')}),
    missing as (
      select e.*, (select count(*)::int from public.lease_transactions_history h where h.new_building=e.alias) current_count
      from expected e
    )
    insert into public.lease_transactions_history(id,source_uid,new_building)
    select gen_random_uuid(),'synthetic-replay-v20-30-'||md5(alias)||'-'||n,alias
    from missing, lateral generate_series(current_count+1,amount) n;
  `;
}

function reviews(group) {
  return `
    insert into public.lease_building_alias_review(historical_name,historical_row_count)
    values ${group.map(([alias, amount]) => `(${quote(alias)},${amount})`).join(',')}
    on conflict (historical_name) do nothing;
  `;
}

function amounts(pairs, total) {
  assert.ok(total >= pairs.length);
  return pairs.map(([alias], index) => [alias, index === 0 ? total - pairs.length + 1 : 1]);
}

export function seedAliasesV20to30(name, text) {
  switch (name.slice(0, 14)) {
    case '20260921022936': {
      const v20 = values(text, '_v20_targets');
      const exact = values(text, '_v21_exact');
      const project = values(text, '_v21_project');
      const expected = [
        ...amounts(v20, 17), ...amounts(exact, 49), ...amounts(project, 4),
        ...['中海国际中心阜成门', '北辰', '冠城', '融汇国际'].map(alias => [alias, 1]),
      ];
      return buildings([...v20, ...exact, ...project]) + history(expected) + reviews(expected);
    }
    case '20260921030839': {
      const aliases = values(text, '_v22_alias_family_targets');
      const expected = amounts(aliases, 60);
      return buildings(aliases) + history(expected) + reviews(expected) + `
        update public.buildings b
        set former_names=coalesce(b.former_names,'[]'::jsonb)||a.names
        from (
          select target,jsonb_agg(alias||'核验样本') names
          from (values ${aliases.map(([alias, target]) => `(${quote(alias)},${quote(target)})`).join(',')}) s(alias,target)
          group by target
        ) a where b.name=a.target;
      `;
    }
    case '20260921031405': {
      const members = [...new Set(values(text, '_v23_members').map(([, id]) => id))];
      const expected = [...values(text, '_v23_project_aliases'), ['中海大厦', 5]];
      return history(expected) + reviews(expected) + `
        insert into public.buildings(id,name)
        values ${members.map(id => `(${quote(id)},${quote('合成楼座 ' + id)})`).join(',')}
        on conflict(id) do nothing;
      `;
    }
    case '20260921032855': {
      const exact = values(text, '_strong_exact_targets');
      const references = values(text, '_strong_reference_aliases');
      const members = values(text, '_strong_project_members');
      const expected = [...amounts(exact, 22), ...amounts(references, 22), ['鼎好HD3', 3]];
      return buildings([...exact, ...members]) + history(expected) + reviews(expected);
    }
    case '20260921050654': {
      // Use the existing v23 parent-project member sets. The first group has
      // two towers and the second has three (84*2 + 23*3 = 237).
      const expected = Array.from({ length: 107 }, (_, index) => [
        `${index < 84 ? '远洋乐堤港' : '融科咨讯中心'}合成前缀样本${index + 1}`,
        index < 18 ? 2 : 1,
      ]);
      // These three aliases must still be unmapped after this migration.
      const excluded = [['中关村软件园15号楼', 2], ['凤凰置地中心', 1], ['远洋国际E', 1]];
      return history([...expected, ...excluded]) + reviews(expected);
    }
    default:
      return '';
  }
}
