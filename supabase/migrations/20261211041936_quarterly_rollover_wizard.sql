begin;
set local lock_timeout = '5s';

-- Keep the original rollout objects callable by older clients.
create or replace function public.get_quarterly_rollout_status()
returns table(quarter_configuration_frozen boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;
  return query select false;
end;
$$;

create or replace function private.require_quarterly_rollover_admin()
returns void
language plpgsql stable set search_path = '' as $$
begin
  if auth.uid() is null or private.is_admin() is not true or not exists (
    select from auth.users u where u.id = auth.uid() and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= now())
  ) then
    raise exception 'admin access required' using errcode = '42501';
  end if;
  if nullif(btrim(coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb
      ->> 'x-colliers-impersonate-user'), '') is not null then
    raise exception 'quarterly_rollover_impersonation_forbidden' using errcode = '42501';
  end if;
end;
$$;

revoke all on function private.require_quarterly_rollover_admin() from public, anon, authenticated;

create or replace function public.set_current_submission_period_v2(
  p_year integer,
  p_quarter integer
)
returns table(
  previous_year integer,
  previous_quarter integer,
  current_year integer,
  current_quarter integer,
  drafts_rolled integer,
  future_assignments_created integer
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_previous_year integer;
  v_previous_quarter integer;
  v_future_created integer := 0;
begin
  perform private.require_quarterly_rollover_admin();
  if p_year is null or p_quarter is null or p_year < 2020 or p_year > 2100 or p_quarter < 1 or p_quarter > 4 then
    raise exception using message = 'invalid_submission_period', errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(71402, 1);

  v_previous_year := private.current_submission_year();
  v_previous_quarter := private.current_submission_quarter();

  if (p_year * 4 + p_quarter) < (v_previous_year * 4 + v_previous_quarter) then
    raise exception using message = 'submission_period_cannot_move_backward', errcode = '22023';
  end if;

  if p_year = v_previous_year and p_quarter = v_previous_quarter then
    return query
      select v_previous_year, v_previous_quarter, p_year, p_quarter, 0, 0;
    return;
  end if;

  insert into public.future_supply_assignments (
    future_supply_id, user_id, user_name, record_year, record_quarter
  )
  select
    a.future_supply_id,
    a.user_id,
    a.user_name,
    p_year,
    p_quarter
  from public.future_supply_assignments a
  join public.future_supplies fs on fs.id = a.future_supply_id
  where a.record_year = v_previous_year
    and a.record_quarter = v_previous_quarter
    and coalesce(fs.is_entered_market, false) = false
  on conflict (future_supply_id, user_id, record_year, record_quarter) do nothing;

  get diagnostics v_future_created = row_count;

  -- Previous-quarter drafts retain their original period and payload.
  -- A later explicit save archives the old row before replacing it.

  insert into public.app_settings(key, value, updated_at)
  values ('current_submission_year', p_year::text, now())
  on conflict (key) do update
    set value = excluded.value,
        updated_at = excluded.updated_at;

  insert into public.app_settings(key, value, updated_at)
  values ('current_submission_quarter', p_quarter::text, now())
  on conflict (key) do update
    set value = excluded.value,
        updated_at = excluded.updated_at;

  return query
    select v_previous_year, v_previous_quarter, p_year, p_quarter,
           0, v_future_created;
end;
$function$;

revoke all on function public.set_current_submission_period_v2(integer, integer)
  from public, anon;
grant execute on function public.set_current_submission_period_v2(integer, integer)
  to authenticated, service_role;

-- Preserve the old signature while eliminating its draft-relabeling path.
create or replace function public.set_current_submission_period(p_year integer, p_quarter integer)
returns table(
  previous_year integer, previous_quarter integer, current_year integer, current_quarter integer,
  drafts_rolled integer, future_assignments_created integer
)
language sql security invoker set search_path = '' as $$
  select * from public.set_current_submission_period_v2(p_year, p_quarter);
$$;

revoke all on function public.set_current_submission_period(integer, integer) from public, anon;
grant execute on function public.set_current_submission_period(integer, integer) to authenticated, service_role;

-- The period keys may only be written through the guarded setters.
drop policy if exists "admin manage app settings" on public.app_settings;
create policy "admin manage app settings" on public.app_settings for all to authenticated
  using (private.is_admin() and key not in ('current_submission_year', 'current_submission_quarter'))
  with check (private.is_admin() and key not in ('current_submission_year', 'current_submission_quarter'));

create table if not exists private.quarterly_rollover_receipts (
  record_year integer not null,
  record_quarter integer not null check (record_quarter between 1 and 4),
  reviewed_version text not null,
  published_version text not null,
  primary key (record_year, record_quarter)
);

alter table private.quarterly_rollover_receipts enable row level security;
revoke all on private.quarterly_rollover_receipts from public, anon, authenticated;

create or replace function private.quarterly_rollover_rows(p_year integer, p_quarter integer)
returns table (
  building_id uuid, building_name text, owners jsonb, submission_id uuid,
  metrics jsonb, official_id bigint, official_values jsonb, official boolean,
  official_updated_at timestamptz, operation text
)
language sql stable set search_path = '' as $$
  with assigned as (
    select b.id, b.name,
      jsonb_agg(distinct coalesce(nullif(r.chinese_name, ''), nullif(r.full_name, ''),
        nullif(a.user_name, ''), r.user_id::text)
        order by coalesce(nullif(r.chinese_name, ''), nullif(r.full_name, ''), nullif(a.user_name, ''), r.user_id::text)) owners
    from public.buildings b
    join public.building_assignments a on a.building_id = b.id
    join public.user_roles r on r.user_id::text = a.user_id and r.role in ('viewer', 'editor', 'admin')
    join auth.users u on u.id = r.user_id and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
    where b.is_active is true and b.tracking_scope = 'tracked' and b.project_type = 'stock'
    group by b.id, b.name
  ), reviewed as (
    select a.id, a.name, a.owners, s.id as submission_id, m.id as official_id, m.updated_at,
      (m.is_locked is true and m.is_draft is not true) as official,
      case when s.id is not null then jsonb_build_object(
        'total_area', s.total_area::double precision,
        'vacant_area', s.vacant_area::double precision,
        'vacancy_rate', (s.vacancy_rate / 100)::double precision,
        'asking_rent', s.asking_rent::double precision,
        'management_fee', s.management_fee::double precision,
        'face_rent', s.face_rent::double precision,
        'rent_free_period', s.rent_free_period::double precision,
        'net_effective_rent', s.net_effective_rent::double precision
      ) end as metrics,
      case when m.id is not null then jsonb_build_object(
        'total_area', m.total_area,
        'vacant_area', m.vacant_area,
        'vacancy_rate', m.vacancy_rate,
        'asking_rent', m.asking_rent,
        'management_fee', m.management_fee,
        'face_rent', m.face_rent,
        'rent_free_period', m.rent_free_period,
        'net_effective_rent', m.net_effective_rent
      ) end as official_values
    from assigned a
    left join lateral (
      select s.* from public.quarterly_submissions s
      cross join lateral (select array[
        s.total_area, s.vacant_area, s.vacancy_rate, s.asking_rent, s.management_fee,
        s.face_rent, s.rent_free_period, s.net_effective_rent
      ] as values) n
      where s.building_id = a.id and s.record_year = p_year and s.record_quarter = p_quarter
        and exists (select 1 from unnest(n.values) v(value) where value is not null)
        and not exists (select 1 from unnest(n.values) v(value) where value < 0 or value >= 'Infinity'::numeric)
        and (s.vacant_area > s.total_area) is not true
        and (s.vacancy_rate > 100) is not true
        and (s.rent_free_period > 36) is not true
      order by s.created_at desc nulls last, s.updated_at desc nulls last, s.id desc
      limit 1
    ) s on true
    left join public.building_metrics m on m.building_id = a.id
      and m.record_year = p_year and m.record_quarter = p_quarter
  )
  select r.id, r.name, r.owners, r.submission_id, r.metrics, r.official_id, r.official_values,
    r.official, r.updated_at, case
      when r.submission_id is null then 'missing'
      when r.official_id is null then 'insert'
      when not r.official or r.metrics is distinct from r.official_values then 'update'
      else 'unchanged'
    end
  from reviewed r
$$;

create or replace function private.quarterly_rollover_snapshot(p_year integer, p_quarter integer)
returns jsonb
language sql stable set search_path = '' as $$
  with rows as materialized (select * from private.quarterly_rollover_rows(p_year, p_quarter)),
  stats as (
    select count(*) as assigned, count(submission_id) as submitted, count(*) filter (where official) as locked,
      count(*) filter (where operation = 'insert') as inserts, count(*) filter (where operation = 'update') as updates,
      md5(coalesce(jsonb_agg(to_jsonb(r) order by building_id), '[]'::jsonb)::text) as version
    from rows r
  )
  select jsonb_build_object(
    'year', p_year, 'quarter', p_quarter, 'nextYear', p_year + (p_quarter = 4)::integer,
    'nextQuarter', p_quarter % 4 + 1, 'version', s.version,
    'assigned', s.assigned, 'submitted', s.submitted, 'locked', s.locked,
    'inserts', s.inserts, 'updates', s.updates,
    'readyToOpen', s.inserts = 0 and s.updates = 0 and exists (
      select from private.quarterly_rollover_receipts r
      where r.record_year = p_year and r.record_quarter = p_quarter and r.published_version = s.version
    ),
    'gaps', coalesce((select jsonb_agg(jsonb_build_object(
      'buildingId', building_id, 'buildingName', building_name, 'owners', owners, 'hasComparison', official
    ) order by building_name, building_id) from rows where submission_id is null), '[]'::jsonb),
    'samples', coalesce((select jsonb_agg(jsonb_build_object(
      'buildingId', r.building_id, 'buildingName', r.building_name, 'operation', r.operation,
      'metrics', r.metrics, 'previous', r.official_values
    ) order by r.building_name, r.building_id) from (
      select * from rows where operation in ('insert', 'update') order by building_name, building_id limit 8
    ) r), '[]'::jsonb)
  ) from stats s
$$;

create or replace function public.get_quarterly_rollover_preview()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_year integer := private.current_submission_year();
  v_quarter integer := private.current_submission_quarter();
begin
  perform private.require_quarterly_rollover_admin();
  if v_year is null or v_quarter is null or v_year not between 2020 and 2100 or v_quarter not between 1 and 4 then
    raise exception 'invalid_submission_period' using errcode = '22023';
  end if;
  return private.quarterly_rollover_snapshot(v_year, v_quarter);
end;
$$;

-- Legacy table writes are also excluded while capturing the reviewed plan.
create or replace function private.lock_quarterly_rollover_writes()
returns void
language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(71402, 1);
  lock table public.buildings, public.building_assignments, public.user_roles, public.quarterly_submissions in share mode;
  lock table public.building_metrics in share row exclusive mode;
end;
$$;

create or replace function public.publish_quarterly_rollover(p_year integer, p_quarter integer, p_version text)
returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_before jsonb;
  v_after jsonb;
  v_sources jsonb;
begin
  perform private.require_quarterly_rollover_admin();
  perform private.lock_quarterly_rollover_writes();
  perform private.require_quarterly_rollover_admin();
  if private.is_current_submission_period(p_year, p_quarter) is not true then
    raise exception 'submission_period_changed' using errcode = '22023';
  end if;

  v_before := private.quarterly_rollover_snapshot(p_year, p_quarter);
  if (v_before->>'readyToOpen')::boolean and (
    p_version = v_before->>'version' or exists (
      select from private.quarterly_rollover_receipts r where r.record_year = p_year
      and r.record_quarter = p_quarter and r.reviewed_version = p_version
    )
  ) then return v_before; end if;
  if p_version is distinct from v_before->>'version' then
    raise exception 'quarterly_rollover_snapshot_changed' using errcode = '22023';
  end if;

  -- The existing audit_critical_metrics trigger records each changed metric row.
  with reviewed as materialized (
    select r.building_id, r.submission_id, r.operation, m.*
    from private.quarterly_rollover_rows(p_year, p_quarter) r
    cross join lateral jsonb_to_record(r.metrics) as m(total_area double precision, vacant_area double precision, vacancy_rate double precision, asking_rent double precision, management_fee double precision, face_rent double precision, rent_free_period double precision, net_effective_rent double precision)
    where r.operation in ('insert', 'update')
  ), written as (
    insert into public.building_metrics (
      building_id, record_year, record_quarter, total_area, vacant_area, vacancy_rate, asking_rent, management_fee, face_rent, rent_free_period, net_effective_rent,
      is_draft, is_locked, locked_at, locked_by, data_source
    )
    select r.building_id, p_year, p_quarter, r.total_area, r.vacant_area, r.vacancy_rate, r.asking_rent, r.management_fee, r.face_rent, r.rent_free_period, r.net_effective_rent,
      false, true, now(), auth.uid(), 'quarterly_submission'
    from reviewed r
    on conflict (building_id, record_year, record_quarter) do update
      set total_area = excluded.total_area,
          vacant_area = excluded.vacant_area,
          vacancy_rate = excluded.vacancy_rate,
          asking_rent = excluded.asking_rent,
          management_fee = excluded.management_fee,
          face_rent = excluded.face_rent,
          rent_free_period = excluded.rent_free_period,
          net_effective_rent = excluded.net_effective_rent,
          is_draft = false, is_locked = true, locked_at = excluded.locked_at,
          locked_by = excluded.locked_by, data_source = excluded.data_source
    returning id, building_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'metric_id', w.id, 'building_id', w.building_id, 'submission_id', r.submission_id, 'operation', r.operation
  ) order by w.building_id), '[]'::jsonb) into v_sources
  from written w join reviewed r on r.building_id = w.building_id;

  v_after := private.quarterly_rollover_snapshot(p_year, p_quarter);
  if (v_after->>'inserts')::int > 0 or (v_after->>'updates')::int > 0 then
    raise exception 'quarterly_rollover_snapshot_changed' using errcode = '22023';
  end if;

  insert into private.quarterly_rollover_receipts(record_year, record_quarter, reviewed_version, published_version)
  values (p_year, p_quarter, p_version, v_after->>'version')
  on conflict (record_year, record_quarter) do update
  set reviewed_version = excluded.reviewed_version, published_version = excluded.published_version;

  insert into public.audit_logs(user_id, action_type, request_source, module, target_table, target_id, details, event_id)
  values (auth.uid()::text, 'CONFIG_CHANGE', 'database_trigger', 'admin', 'quarterly_rollover_receipts',
    format('%s-Q%s', p_year, p_quarter), jsonb_build_object(
      'config_name', '季度收数结转', 'record_year', p_year, 'record_quarter', p_quarter,
      'operation_id', txid_current()::text, 'outcome', 'success', 'evidence', 'transaction_committed',
      'assigned', v_after->'assigned', 'locked', v_after->'locked', 'sources', v_sources
    ), gen_random_uuid()::text);
  return jsonb_set(v_after, '{readyToOpen}', 'true');
end;
$$;

create or replace function public.open_next_quarterly_rollover(
  p_year integer, p_quarter integer, p_version text, p_confirm_gaps boolean
)
returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_plan jsonb;
  v_year integer;
  v_quarter integer;
  v_created integer;
begin
  perform private.require_quarterly_rollover_admin();
  perform private.lock_quarterly_rollover_writes();
  perform private.require_quarterly_rollover_admin();
  if private.is_current_submission_period(p_year, p_quarter) is not true then
    raise exception 'submission_period_changed' using errcode = '22023';
  end if;
  v_plan := private.quarterly_rollover_snapshot(p_year, p_quarter);
  if p_version is distinct from v_plan->>'version' or (v_plan->>'readyToOpen')::boolean is not true then
    raise exception 'quarterly_rollover_snapshot_changed' using errcode = '22023';
  end if;
  if (v_plan->>'locked')::int < (v_plan->>'assigned')::int and p_confirm_gaps is not true then
    raise exception 'quarterly_rollover_confirm_gaps' using errcode = '22023';
  end if;

  v_year := p_year + (p_quarter = 4)::integer;
  v_quarter := p_quarter % 4 + 1;
  select s.future_assignments_created into v_created from public.set_current_submission_period_v2(v_year, v_quarter) s;
  insert into public.audit_logs(user_id, action_type, request_source, module, target_table, target_id, old_values, new_values, details, event_id)
  values (auth.uid()::text, 'CONFIG_CHANGE', 'database_trigger', 'admin', 'app_settings', 'current_submission_period',
    jsonb_build_object('year', p_year, 'quarter', p_quarter), jsonb_build_object('year', v_year, 'quarter', v_quarter),
    jsonb_build_object('config_name', '开启下一填报季度', 'operation_id', txid_current()::text,
      'outcome', 'success', 'evidence', 'transaction_committed', 'future_assignments_created', v_created,
      'comparison_available', v_plan->'locked', 'assigned', v_plan->'assigned', 'confirmed_gaps', p_confirm_gaps),
    gen_random_uuid()::text);
  return jsonb_build_object('year', v_year, 'quarter', v_quarter, 'futureAssignmentsCreated', v_created);
end;
$$;

revoke all on function private.quarterly_rollover_rows(integer, integer),
  private.quarterly_rollover_snapshot(integer, integer), private.lock_quarterly_rollover_writes()
  from public, anon, authenticated;
revoke all on function public.get_quarterly_rollover_preview(),
  public.publish_quarterly_rollover(integer, integer, text),
  public.open_next_quarterly_rollover(integer, integer, text, boolean)
  from public, anon;
grant execute on function public.get_quarterly_rollover_preview(),
  public.publish_quarterly_rollover(integer, integer, text),
  public.open_next_quarterly_rollover(integer, integer, text, boolean)
  to authenticated;

commit;
