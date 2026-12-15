begin;
set local search_path = pg_catalog;

create table if not exists public.quarterly_research_publications (
  id uuid primary key default gen_random_uuid(),
  quarter_key text not null unique check (quarter_key ~ '^[0-9]{4}Q[1-4]$' and left(quarter_key, 4) <> '0000'),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  subtitle text not null default '' check (char_length(subtitle) <= 180),
  executive_summary text not null default '' check (char_length(executive_summary) <= 1000),
  commentary_markdown text not null default '' check (char_length(commentary_markdown) <= 20000),
  cover_image_url text check (char_length(cover_image_url) <= 2048 and cover_image_url ~ '^https://[^[:space:]]+$'),
  cover_storage_path text check (cover_storage_path ~ '^[0-9]{4}Q[1-4]/[a-f0-9-]{36}\.(jpg|png|webp)$'),
  visibility text not null default 'draft' check (visibility in ('draft', 'admin_only', 'all')),
  snapshot_payload jsonb not null check (jsonb_typeof(snapshot_payload) = 'object'
    and snapshot_payload->>'edition' is not distinct from quarter_key),
  source_snapshot_id uuid references public.quarterly_publish_snapshots(id),
  published_at timestamptz,
  published_by uuid,
  updated_by uuid,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check (cover_image_url is null or cover_storage_path is null),
  check (cover_storage_path is null or split_part(cover_storage_path, '/', 1) = quarter_key)
);

create index if not exists quarterly_research_publication_visibility_idx
  on public.quarterly_research_publications (visibility, quarter_key desc);

alter table public.quarterly_research_publications enable row level security;
revoke all on public.quarterly_research_publications from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.quarterly_research_publications to authenticated;

drop policy if exists quarterly_research_publication_read on public.quarterly_research_publications;
create policy quarterly_research_publication_read on public.quarterly_research_publications
  for select to authenticated
  using (visibility = 'all' and (select private.has_unified_permission('business_read')));

drop policy if exists quarterly_research_publication_manage on public.quarterly_research_publications;
create policy quarterly_research_publication_manage on public.quarterly_research_publications
  for all to authenticated
  using ((select private.has_unified_permission('manage')))
  with check ((select private.has_unified_permission('manage')));

create or replace function private.stamp_quarterly_research_publication() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  official_source jsonb;
begin
  if tg_op = 'UPDATE' and
     (new.id is distinct from old.id or new.quarter_key is distinct from old.quarter_key) then
    raise exception 'PUBLICATION_IDENTITY_IMMUTABLE' using errcode = '22023';
  end if;

  new.created_at := case when tg_op = 'INSERT' then clock_timestamp() else old.created_at end;
  new.updated_at := case when tg_op = 'INSERT' then clock_timestamp()
    else greatest(clock_timestamp(), old.updated_at + interval '1 microsecond') end;
  new.updated_by := auth.uid();

  if new.visibility in ('admin_only', 'all') and
     (tg_op = 'INSERT' or old.visibility = 'draft' or (old.visibility = 'admin_only' and new.visibility = 'all')) then
    if private.has_unified_permission('manage') is distinct from true then
      raise exception 'ADMIN_REQUIRED' using errcode = '42501';
    end if;
    -- Serialize visibility expansion with the existing quarterly metrics
    -- publisher/rollback guard. Downlisting and editorial edits remain available.
    lock table public.building_metrics in share mode;
    official_source := public.quarterly_research_source_v1(new.quarter_key);
    if official_source is null
       or (official_source->>'sourceSnapshotId')::uuid is distinct from new.source_snapshot_id
       or official_source->>'sourceFingerprint' is distinct from new.snapshot_payload->>'sourceVersion' then
      raise exception 'QUARTERLY_RESEARCH_SOURCE_CHANGED' using errcode = 'P0001';
    end if;
  end if;

  if new.visibility = 'draft' then
    new.published_at := null;
    new.published_by := null;
  elsif tg_op = 'INSERT' or new.visibility is distinct from old.visibility then
    new.published_at := new.updated_at;
    new.published_by := auth.uid();
  else
    new.published_at := old.published_at;
    new.published_by := old.published_by;
  end if;

  return new;
end;
$$;
revoke all on function private.stamp_quarterly_research_publication() from public, anon, authenticated, service_role;

create or replace function private.audit_quarterly_research_publication() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_logs
    (user_id, action_type, request_source, module, target_table, target_id, details)
  values
    (auth.uid()::text, 'QUARTERLY_RESEARCH_PUBLICATION_CHANGE', 'server', 'quarterly-research',
     'quarterly_research_publications', coalesce(new.id, old.id)::text,
     jsonb_build_object(
       'operation', tg_op,
       'quarter_key', coalesce(new.quarter_key, old.quarter_key),
       'visibility_before', old.visibility, 'visibility_after', new.visibility,
       'source_snapshot_before', old.source_snapshot_id, 'source_snapshot_after', new.source_snapshot_id,
       'editorial_changed', (new.title, new.subtitle, new.executive_summary, new.commentary_markdown)
         is distinct from (old.title, old.subtitle, old.executive_summary, old.commentary_markdown),
       'cover_changed', (new.cover_image_url, new.cover_storage_path)
         is distinct from (old.cover_image_url, old.cover_storage_path),
       'data_changed', new.snapshot_payload is distinct from old.snapshot_payload
     ));
  return null;
end;
$$;
revoke all on function private.audit_quarterly_research_publication() from public, anon, authenticated, service_role;

drop trigger if exists quarterly_research_publication_stamp on public.quarterly_research_publications;
create trigger quarterly_research_publication_stamp
  before insert or update on public.quarterly_research_publications
  for each row execute function private.stamp_quarterly_research_publication();

drop trigger if exists quarterly_research_publication_audit on public.quarterly_research_publications;
create trigger quarterly_research_publication_audit
  after insert or update or delete on public.quarterly_research_publications
  for each row execute function private.audit_quarterly_research_publication();

-- Private objects are written by the authorized server endpoint and signed only
-- after the publication's visibility has been checked in that request.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('quarterly-report-covers', 'quarterly-report-covers', false, 4194304, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists quarterly_report_covers_server_only on storage.objects;
create policy quarterly_report_covers_server_only on storage.objects as restrictive
  for all to anon, authenticated using (bucket_id <> 'quarterly-report-covers')
  with check (bucket_id <> 'quarterly-report-covers');

-- A common formal source for the catalog and draft. Query only official
-- metrics and the building directory. No submission rows or personal fields.
create or replace view private.quarterly_research_beijing_metrics as
  select m.building_id, m.record_year, m.record_quarter, m.total_area, m.net_effective_rent,
    m.vacancy_rate, m.vacant_area, m.locked_at, m.created_at,
    b.name, b.grade, b.submarket, b.district
  from public.building_metrics m
  join public.buildings b on b.id = m.building_id
  where m.is_locked is true and m.is_draft is false
    and lower(btrim(b.city)) in ('北京', '北京市', 'beijing') and b.project_type = 'stock';

revoke all on private.quarterly_research_beijing_metrics from public, anon, authenticated, service_role;

create or replace function public.quarterly_research_available_quarters_v1() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if private.has_unified_permission('manage') is distinct from true then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  return (
    with periods as (
      select record_year, record_quarter, max(coalesce(locked_at, created_at)) as locked_at
      from private.quarterly_research_beijing_metrics
      where record_year between 1 and 9999 and record_quarter between 1 and 4
      group by record_year, record_quarter
    ), events as (
      select distinct on (record_year, record_quarter) record_year, record_quarter, snapshot_kind, published_at
      from public.quarterly_publish_snapshots
      where snapshot_kind <> 'single_patch'
      order by record_year, record_quarter, published_at desc, id desc
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'quarterKey', lpad(p.record_year::text, 4, '0') || 'Q' || p.record_quarter,
      'publishedAt', coalesce(e.published_at, p.locked_at)
    ) order by p.record_year desc, p.record_quarter desc), '[]'::jsonb)
    from periods p left join events e using (record_year, record_quarter)
    where e.snapshot_kind is distinct from 'rollback'
  );
end;
$$;

-- One MVCC snapshot covers the current period, the comparison and the release
-- reference, avoiding partial reads during quarterly publication or rollback.
create or replace function public.quarterly_research_source_v1(p_quarter_key text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  target_year integer;
  target_quarter integer;
  previous_year integer;
  previous_quarter integer;
begin
  if private.has_unified_permission('manage') is distinct from true then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if p_quarter_key is null or p_quarter_key !~ '^[0-9]{4}Q[1-4]$' or left(p_quarter_key, 4) = '0000' then
    raise exception 'INVALID_QUARTER' using errcode = '22023';
  end if;
  target_year := left(p_quarter_key, 4)::integer;
  target_quarter := right(p_quarter_key, 1)::integer;
  previous_year := target_year - (target_quarter = 1)::integer;
  previous_quarter := case when target_quarter = 1 then 4 else target_quarter - 1 end;
  return (
    with events as (
      select id, snapshot_kind, published_at
      from public.quarterly_publish_snapshots
      where record_year = target_year and record_quarter = target_quarter
    ), bounds as (
      select (select id from events order by published_at desc, id desc limit 1) as snapshot_id,
        (select snapshot_kind from events where snapshot_kind <> 'single_patch'
         order by published_at desc, id desc limit 1) as snapshot_kind,
        (select p.snapshot_kind from public.quarterly_publish_snapshots p
         where record_year = previous_year and record_quarter = previous_quarter and snapshot_kind <> 'single_patch'
         order by published_at desc, id desc limit 1) as previous_kind
    ), rows as (
      select building_id, total_area, net_effective_rent, vacancy_rate, vacant_area, name,
        grade, submarket, district,
        record_year = target_year and record_quarter = target_quarter as is_current
      from private.quarterly_research_beijing_metrics cross join bounds
      where (record_year, record_quarter) = (target_year, target_quarter)
        or ((record_year, record_quarter) = (previous_year, previous_quarter) and previous_kind is distinct from 'rollback')
    ), grouped as (
      select
        jsonb_agg(to_jsonb(rows) - 'is_current' order by building_id) filter (where is_current) as current_rows,
        coalesce(jsonb_agg(to_jsonb(rows) - 'is_current' order by building_id) filter (where not is_current), '[]') as previous_rows
      from rows
    )
    select jsonb_build_object(
      'sourceSnapshotId', snapshot_id,
      'sourceFingerprint', encode(sha256(convert_to(jsonb_build_array(current_rows, previous_rows)::text, 'UTF8')), 'hex'),
      'current', current_rows, 'previous', previous_rows
    )
    from bounds cross join grouped
    where current_rows is not null and snapshot_kind is distinct from 'rollback'
  );
end;
$$;

revoke all on function public.quarterly_research_available_quarters_v1(), public.quarterly_research_source_v1(text)
  from public, anon, authenticated, service_role;
grant execute on function public.quarterly_research_available_quarters_v1(), public.quarterly_research_source_v1(text)
  to authenticated;

commit;
