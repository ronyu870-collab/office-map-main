begin;
set local search_path = pg_catalog;

-- Keep the public reader on the original table. Seed one independently editable
-- copy of every existing edition, including legacy drafts, without changing any
-- public content, visibility, provenance, revision or cover reference.
create table if not exists public.quarterly_research_drafts (
  like public.quarterly_research_publications including defaults including constraints,
  primary key (id),
  unique (quarter_key),
  foreign key (source_snapshot_id) references public.quarterly_publish_snapshots(id),
  check (visibility = 'draft' and published_at is null and published_by is null)
);
alter table public.quarterly_research_drafts enable row level security;
-- This table is newer than the session migration's scan. Guard direct
-- statements and SECURITY DEFINER callers from the very first deployment.
create or replace trigger reject_impersonation_writes_v1
  before insert or update or delete or truncate on public.quarterly_research_drafts
  for each statement execute function private.reject_impersonation_writes_v1();
revoke all on public.quarterly_research_drafts from public, anon, authenticated, service_role;
grant select, insert, update on public.quarterly_research_drafts to authenticated;
drop policy if exists quarterly_research_draft_manage on public.quarterly_research_drafts;
create policy quarterly_research_draft_manage on public.quarterly_research_drafts
  for all to authenticated
  using ((select private.has_unified_permission('manage')))
  with check ((select private.has_unified_permission('manage')));

-- No old client or direct table update can accidentally edit the live edition.
revoke insert, update, delete on public.quarterly_research_publications from public, anon, authenticated, service_role;
lock table public.quarterly_research_publications in share row exclusive mode;
insert into public.quarterly_research_drafts (
  quarter_key, title, subtitle, executive_summary, commentary_markdown, cover_image_url,
  cover_storage_path, snapshot_payload, source_snapshot_id, updated_by, created_at, updated_at
)
select p.quarter_key, p.title, p.subtitle, p.executive_summary, p.commentary_markdown, p.cover_image_url,
  p.cover_storage_path, p.snapshot_payload, p.source_snapshot_id, p.updated_by, p.created_at, p.updated_at
from public.quarterly_research_publications p
where not exists (select from public.quarterly_research_drafts d where d.quarter_key = p.quarter_key)
on conflict (quarter_key) do nothing;

-- Validate every publish, including same-audience replacements. Saving new
-- editorial copy to an older draft and withdrawing stale public reports stay safe.
create or replace function private.stamp_quarterly_research_publication() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  official_source jsonb;
  draft boolean := tg_table_name = 'quarterly_research_drafts';
begin
  if private.has_unified_permission('manage') is distinct from true then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and (new.id, new.quarter_key) is distinct from (old.id, old.quarter_key) then
    raise exception 'PUBLICATION_IDENTITY_IMMUTABLE' using errcode = '22023';
  end if;

  if new.visibility <> 'draft' or (draft and
    (tg_op = 'INSERT' or new.snapshot_payload is distinct from old.snapshot_payload
      or new.source_snapshot_id is distinct from old.source_snapshot_id)) then
    -- The source fingerprint includes names, submarkets and prior-quarter values.
    lock table public.buildings, public.building_metrics in share mode;
    official_source := public.quarterly_research_source_v1(new.quarter_key);
    if official_source is null
       or (official_source->>'sourceSnapshotId')::uuid is distinct from new.source_snapshot_id
       or official_source->>'sourceFingerprint' is distinct from new.snapshot_payload->>'sourceVersion' then
      raise exception 'QUARTERLY_RESEARCH_SOURCE_CHANGED' using errcode = 'P0001';
    end if;
  end if;

  new.created_at := case when tg_op = 'INSERT' then clock_timestamp() else old.created_at end;
  new.updated_at := case when tg_op = 'INSERT' then clock_timestamp()
    else greatest(clock_timestamp(), old.updated_at + interval '1 microsecond') end;
  new.updated_by := auth.uid();
  new.published_at := case when new.visibility <> 'draft' then new.updated_at end;
  new.published_by := case when new.visibility <> 'draft' then auth.uid() end;
  return new;
end;
$$;
revoke all on function private.stamp_quarterly_research_publication() from public, anon, authenticated, service_role;

create or replace function private.audit_quarterly_research_draft() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_logs (user_id, action_type, request_source, module, target_table, target_id, details)
  values (auth.uid()::text, 'QUARTERLY_RESEARCH_DRAFT_CHANGE', 'server', 'quarterly-research',
    'quarterly_research_drafts', new.id::text, jsonb_build_object(
      'operation', tg_op, 'quarter_key', new.quarter_key, 'updated_at', new.updated_at,
      'source_snapshot_before', old.source_snapshot_id, 'source_snapshot_after', new.source_snapshot_id,
      'editorial_changed', (new.title,new.subtitle,new.executive_summary,new.commentary_markdown)
        is distinct from (old.title,old.subtitle,old.executive_summary,old.commentary_markdown),
      'cover_changed', (new.cover_image_url,new.cover_storage_path)
        is distinct from (old.cover_image_url,old.cover_storage_path),
      'data_changed', new.snapshot_payload is distinct from old.snapshot_payload
    ));
  return null;
end;
$$;
revoke all on function private.audit_quarterly_research_draft() from public, anon, authenticated, service_role;

drop trigger if exists quarterly_research_draft_stamp on public.quarterly_research_drafts;
create trigger quarterly_research_draft_stamp before insert or update on public.quarterly_research_drafts
  for each row execute function private.stamp_quarterly_research_publication();
drop trigger if exists quarterly_research_draft_audit on public.quarterly_research_drafts;
create trigger quarterly_research_draft_audit after insert or update on public.quarterly_research_drafts
  for each row execute function private.audit_quarterly_research_draft();

-- Both versions are checked inside the transaction. Replaying an earlier
-- confirmation cannot replace a newer draft or undo another admin's decision.
create or replace function public.release_quarterly_research_v1(
  p_quarter_key text, p_draft_updated_at timestamptz, p_live_updated_at timestamptz, p_visibility text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.quarterly_research_drafts;
  live public.quarterly_research_publications;
begin
  if private.has_unified_permission('manage') is distinct from true then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if p_quarter_key is null or p_quarter_key !~ '^[0-9]{4}Q[1-4]$' or p_quarter_key in ('2026Q2','2026Q3')
    or p_visibility is null or p_visibility not in ('all','admin_only','draft') then
    raise exception 'INVALID_REPORT_RELEASE' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(71405, left(p_quarter_key,4)::int * 10 + right(p_quarter_key,1)::int);
  select * into d from public.quarterly_research_drafts where quarter_key = p_quarter_key for update;
  if not found or d.updated_at is distinct from p_draft_updated_at then
    raise exception 'REPORT_CHANGED' using errcode = '40001';
  end if;
  select * into live from public.quarterly_research_publications where quarter_key = p_quarter_key for update;
  -- Keep the revision even when withdrawn. A publish then withdraw by another
  -- administrator must invalidate a confirmation that originally saw no release.
  if live.updated_at is distinct from p_live_updated_at
    or (p_visibility = 'draft' and (live.id is null or live.visibility = 'draft')) then
    raise exception 'REPORT_CHANGED' using errcode = '40001';
  end if;

  if p_visibility = 'draft' then
    update public.quarterly_research_publications set visibility = 'draft'
      where id = live.id returning * into live;
  elsif live.id is null then
    insert into public.quarterly_research_publications (
      quarter_key, title, subtitle, executive_summary, commentary_markdown, cover_image_url,
      cover_storage_path, visibility, snapshot_payload, source_snapshot_id
    ) values (
      d.quarter_key, d.title, d.subtitle, d.executive_summary, d.commentary_markdown, d.cover_image_url,
      d.cover_storage_path, p_visibility, d.snapshot_payload, d.source_snapshot_id
    ) returning * into live;
  else
    update public.quarterly_research_publications set
      title = d.title, subtitle = d.subtitle, executive_summary = d.executive_summary,
      commentary_markdown = d.commentary_markdown, cover_image_url = d.cover_image_url,
      cover_storage_path = d.cover_storage_path, visibility = p_visibility,
      snapshot_payload = d.snapshot_payload, source_snapshot_id = d.source_snapshot_id
    where id = live.id returning * into live;
  end if;
  return to_jsonb(live) - 'snapshot_payload';
end;
$$;

-- The summary deliberately distinguishes locked rows from a full map release.
-- The report's source is the latest event, which can be a later single patch.
-- Also compare the original source fingerprint to detect changes to the prior
-- quarter, the building directory, or a legacy locked quarter with no snapshot.
create or replace function public.quarterly_status_summary_v1(p_year int, p_quarter int)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  k text := p_year::text || 'Q' || p_quarter::text;
begin
  if private.has_unified_permission('manage') is distinct from true then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if p_year is null or p_year not between 2000 and 2100 or p_quarter is null or p_quarter not between 1 and 4 then
    raise exception 'INVALID_QUARTER' using errcode = '22023';
  end if;
  return (
    with events as (
      select id, snapshot_kind, published_at from public.quarterly_publish_snapshots
      where record_year = p_year and record_quarter = p_quarter
    ), whole as (
      select * from events where snapshot_kind <> 'single_patch' order by published_at desc, id desc limit 1
    ), latest as (
      select * from events order by published_at desc, id desc limit 1
    ), versions as (
      select 'live' as target, visibility, updated_at, source_snapshot_id, snapshot_payload->>'sourceVersion' as fingerprint
      from public.quarterly_research_publications where quarter_key = k and visibility <> 'draft'
      union all
      select 'draft', visibility, updated_at, source_snapshot_id, snapshot_payload->>'sourceVersion'
      from public.quarterly_research_drafts where quarter_key = k
    ), current_source as materialized (
      select public.quarterly_research_source_v1(k) as src where exists (select from versions)
    ), version_info as (
      select v.target, jsonb_build_object(
        'visibility', v.visibility, 'updatedAt', v.updated_at,
        'sourceSnapshotId', v.source_snapshot_id, 'sourceSnapshotAt', e.published_at, 'sourceKind', e.snapshot_kind,
        'sourceChanged', c.src is null or v.source_snapshot_id is distinct from (c.src->>'sourceSnapshotId')::uuid
          or v.fingerprint is distinct from c.src->>'sourceFingerprint'
      ) as info from versions v left join events e on e.id = v.source_snapshot_id cross join current_source c
    )
    select jsonb_build_object(
      'quarterKey', k,
      'lockedCount', (select count(distinct building_id) from public.building_metrics
        where record_year = p_year and record_quarter = p_quarter and is_locked and not is_draft),
      'fullSnapshotId', (select id from whole where snapshot_kind = 'full_publish'),
      'fullPublishedAt', (select published_at from whole where snapshot_kind = 'full_publish'),
      'lastPatchAt', (select published_at from latest where snapshot_kind = 'single_patch'),
      'rolledBack', exists (select from whole where snapshot_kind = 'rollback'),
      'releaseUpdatedAt', (select updated_at from public.quarterly_research_publications where quarter_key = k),
      'live', (select info from version_info where target = 'live'),
      'draft', (select info from version_info where target = 'draft')
    )
  );
end;
$$;

-- Protect the entire rollback image, including unlocked, draft and newly
-- inserted rows. Hash a deterministic ordering and a fixed time zone. xmin
-- detects delete + insert of the same values by another transaction.
create or replace function private.quarterly_metrics_fingerprint_v1(p_year int,p_quarter int)
returns text language sql stable set search_path = '' set timezone = 'UTC' as $$
  select encode(sha256(convert_to(coalesce(string_agg(
    m.xmin::text || ':' || to_jsonb(m)::text, E'\n' order by m.id
  ),''),'UTF8')),'hex')
  from public.building_metrics m where m.record_year=p_year and m.record_quarter=p_quarter
$$;
revoke all on function private.quarterly_metrics_fingerprint_v1(int,int) from public,anon,authenticated,service_role;

-- Keep v1's authoritative active snapshot and attribution. Compare the eight
-- metrics actually written by write_quarterly_metrics_v1, in submission units.
create or replace function public.quarterly_publish_status_v2(p_year int, p_quarter int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  base jsonb := public.quarterly_publish_status_v1(p_year,p_quarter);
  summary jsonb;
  pending jsonb;
  last_event uuid;
  fingerprint text;
begin
  select public.quarterly_status_summary_v1(p_year,p_quarter),
    (select id from public.quarterly_publish_snapshots where record_year=p_year and record_quarter=p_quarter
     order by published_at desc,id desc limit 1),
    private.quarterly_metrics_fingerprint_v1(p_year,p_quarter),
    coalesce(jsonb_agg(item || jsonb_build_object(
      'revision', s.xmin::text || ':' || coalesce(m.xmin::text, '-'),
      'changes', (
        select coalesce(jsonb_agg(jsonb_build_object('field', field, 'before', prior, 'after', proposed)), '[]')
        from (values
          ('total_area',m.total_area,s.total_area), ('vacant_area',m.vacant_area,s.vacant_area),
          ('vacancy_rate',m.vacancy_rate::numeric * 100,s.vacancy_rate), ('asking_rent',m.asking_rent,s.asking_rent),
          ('management_fee',m.management_fee,s.management_fee), ('face_rent',m.face_rent,s.face_rent),
          ('rent_free_period',m.rent_free_period,s.rent_free_period),
          ('net_effective_rent',m.net_effective_rent,s.net_effective_rent)
        ) diff(field,prior,proposed) where prior is distinct from proposed
      )
    ) order by ord), '[]') into summary, last_event, fingerprint, pending
  from jsonb_array_elements(base->'pending') with ordinality as items(item,ord)
  join public.quarterly_submissions s on s.id = (item->>'submission_id')::uuid
  left join public.building_metrics m on m.building_id = s.building_id
    and m.record_year = p_year and m.record_quarter = p_quarter;
  if last_event is distinct from (base#>>'{snapshots,0,id}')::uuid or
     summary->'fullSnapshotId' is distinct from base->'snapshotId' or
     jsonb_array_length(pending) <> jsonb_array_length(base->'pending') then
    raise exception 'REVIEW_CHANGED' using errcode = '40001';
  end if;
  return base || jsonb_build_object('summary',summary,'pending',pending,'metricsFingerprint',fingerprint);
end;
$$;

-- The old signatures cannot express the administrator's confirmation.
drop function if exists public.apply_quarterly_review_v1(int,int,text,uuid,text,uuid[],uuid[],text[]);
create or replace function public.apply_quarterly_review_v1(
  p_year int, p_quarter int, p_action text, p_snapshot_id uuid, p_reason text,
  p_building_ids uuid[], p_expected_ids uuid[], p_expected_revisions text[],
  p_expected_event_id uuid, p_expected_metrics_fingerprint text
) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_assignment_admin_v1();
  perform private.foundation_actor_v1(true);
  if p_year is null or p_year not between 2000 and 2100 or p_quarter is null or p_quarter not between 1 and 4
    or p_action is null or p_action not in ('publish','rollback','patch_buildings') then
    raise exception 'INVALID_ACTION' using errcode = '22023';
  end if;
  if p_action <> 'rollback' and coalesce(cardinality(p_expected_ids),0) = 0 then
    raise exception 'REVIEW_CHANGED' using errcode = '40001';
  end if;
  perform pg_advisory_xact_lock(71405,p_year*10+p_quarter);
  lock table public.quarterly_submissions in share mode;
  lock table public.building_metrics in share row exclusive mode;
  if p_action in ('publish','rollback') then
    if p_expected_metrics_fingerprint is distinct from private.quarterly_metrics_fingerprint_v1(p_year,p_quarter)
      or p_expected_event_id is distinct from (
        select id from public.quarterly_publish_snapshots where record_year = p_year and record_quarter = p_quarter
        order by published_at desc, id desc limit 1
      ) then
      raise exception 'REVIEW_CHANGED' using errcode = '40001';
    end if;
  elsif p_action = 'patch_buildings' then
    if p_snapshot_id is null or p_snapshot_id is distinct from (
      select id from public.quarterly_publish_snapshots where record_year = p_year and record_quarter = p_quarter
        and snapshot_kind <> 'single_patch' order by published_at desc,id desc limit 1
    ) or exists (
      select from unnest(p_building_ids,p_expected_ids,p_expected_revisions) as expected(building_id,submission_id,revision)
      left join public.quarterly_submissions s on s.id = expected.submission_id and s.building_id = expected.building_id
      left join public.building_metrics m on m.building_id = expected.building_id
        and m.record_year = p_year and m.record_quarter = p_quarter
      where s.id is null or expected.revision is distinct from (s.xmin::text || ':' || coalesce(m.xmin::text,'-'))
    ) then
      raise exception 'REVIEW_CHANGED' using errcode = '40001';
    end if;
  end if;
  return public.apply_quarterly_review_v1(p_year,p_quarter,p_action,p_snapshot_id,p_reason,p_building_ids,
    case when p_action = 'rollback' then null else p_expected_ids end);
end;
$$;

revoke all on function public.apply_quarterly_review_v1(int,int,text,uuid,text,uuid[],uuid[]) from public,anon,authenticated,service_role;
revoke all on function public.release_quarterly_research_v1(text,timestamptz,timestamptz,text),
  public.quarterly_status_summary_v1(int,int), public.quarterly_publish_status_v2(int,int),
  public.apply_quarterly_review_v1(int,int,text,uuid,text,uuid[],uuid[],text[],uuid,text)
  from public, anon, authenticated, service_role;
grant execute on function public.release_quarterly_research_v1(text,timestamptz,timestamptz,text),
  public.quarterly_status_summary_v1(int,int), public.quarterly_publish_status_v2(int,int),
  public.apply_quarterly_review_v1(int,int,text,uuid,text,uuid[],uuid[],text[],uuid,text)
  to authenticated;
commit;
