-- Additive Phase 7 storage. Rollback after exporting affected drafts: drop the
-- public draft RPCs, private draft functions/receipts and public draft table
-- in dependency order. Preserve private.pitch_events as the audit record.
begin;

create table if not exists public.pitch_v2_drafts (
  draft_id text not null check (draft_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  owner_id uuid not null references auth.users(id) on delete cascade,
  organization_id text not null,
  title text not null check (length(btrim(title)) between 1 and 240),
  revision integer not null check (revision > 0),
  payload jsonb not null check (
    jsonb_typeof(payload)='object'
    and jsonb_typeof(payload->'id') is not distinct from 'string'
    and payload->>'id' is not distinct from draft_id
    and payload->>'title' is not distinct from title
    and octet_length(payload::text)<=4194304
  ),
  updated_at timestamptz not null default now(),
  primary key (owner_id, organization_id, draft_id)
);
comment on table public.pitch_v2_drafts is 'Private, owner-only PPT Studio snapshots. Cloud revision is independent of browser timestamps.';

create index if not exists pitch_v2_drafts_recent
  on public.pitch_v2_drafts (owner_id,organization_id,updated_at desc,draft_id);

create table if not exists private.pitch_v2_draft_operations (
  owner_id uuid not null references auth.users(id) on delete cascade,
  organization_id text not null,
  operation_id uuid not null,
  draft_id text not null,
  action text not null check (action in ('save','delete')),
  request_fingerprint bytea not null,
  response_revision integer not null check (response_revision > 0),
  primary key (owner_id,organization_id,operation_id)
);
comment on table private.pitch_v2_draft_operations is 'Idempotency receipts and deletion markers. Stores digests and revisions, never draft content.';
create index if not exists pitch_v2_draft_operations_deleted
  on private.pitch_v2_draft_operations (owner_id,organization_id,draft_id) where action='delete';

alter table public.pitch_v2_drafts enable row level security;
alter table private.pitch_v2_draft_operations enable row level security;
revoke all on public.pitch_v2_drafts,private.pitch_v2_draft_operations from public,anon,authenticated,service_role;
grant select on public.pitch_v2_drafts to authenticated;
drop policy if exists pitch_v2_draft_read on public.pitch_v2_drafts;
create policy pitch_v2_draft_read on public.pitch_v2_drafts for select to authenticated using (
  owner_id=(select auth.uid())
  and organization_id=(select private.pitch_v2_team_current_org())
);

create or replace function private.pitch_v2_draft_write(
  p_actor uuid,p_session uuid,p_org text,p_id text,p_operation uuid,p_expected integer,p_payload jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  op text := case when p_payload is null then 'delete' else 'save' end;
  fingerprint bytea;
  receipt private.pitch_v2_draft_operations;
  prior_revision integer;
  next_revision integer;
begin
  if p_org is null or p_org is distinct from private.pitch_v2_team_org(p_actor,p_session) then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;
  if p_id is null or p_id !~ '^[A-Za-z0-9_-]{1,128}$' or p_operation is null or p_expected is null or p_expected < 0 then
    raise exception 'PITCH_DRAFT_INVALID' using errcode='22023';
  end if;
  if op='save' and (jsonb_typeof(p_payload)<>'object' or jsonb_typeof(p_payload->'id') is distinct from 'string'
    or p_payload->>'id' is distinct from p_id
    or jsonb_typeof(p_payload->'title') is distinct from 'string'
    or length(btrim(p_payload->>'title')) not between 1 and 240 or octet_length(p_payload::text)>4194304) then
    raise exception 'PITCH_DRAFT_INVALID' using errcode='22023';
  end if;

  -- One account transaction orders drafts, idempotency receipts and the cloud
  -- quota. Revalidate both organization and write access after waiting for the
  -- lock, including before returning an idempotency receipt.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    jsonb_build_array('pitch-v2-draft',p_org,p_actor)::text,0));
  if p_org is distinct from private.pitch_v2_team_org(p_actor,p_session)
    or not private.pitch_access(p_actor,p_session,p_org,null,null,null,'generate') then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;

  fingerprint := pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_array(op,p_id,p_expected,p_payload)::text,'UTF8'));
  select * into receipt from private.pitch_v2_draft_operations
    where owner_id=p_actor and organization_id=p_org and operation_id=p_operation;
  if found then
    if receipt.request_fingerprint is distinct from fingerprint then
      raise exception 'PITCH_DRAFT_REPLAY_MISMATCH' using errcode='23505';
    end if;
    return jsonb_build_object('id',receipt.draft_id,'revision',receipt.response_revision);
  end if;

  select revision into prior_revision from public.pitch_v2_drafts
    where owner_id=p_actor and organization_id=p_org and draft_id=p_id;
  if coalesce(prior_revision,0)<>p_expected or (op='delete' and prior_revision is null)
    or (prior_revision is null and exists (
      select 1 from private.pitch_v2_draft_operations where owner_id=p_actor and organization_id=p_org
        and draft_id=p_id and action='delete'
    )) then
    raise exception 'PITCH_DRAFT_CONFLICT' using errcode='23505';
  end if;

  next_revision := coalesce(prior_revision,0)+1;
  if op='delete' then
    delete from public.pitch_v2_drafts where owner_id=p_actor and organization_id=p_org and draft_id=p_id;
  elsif prior_revision is null then
    if (select count(*) from public.pitch_v2_drafts where owner_id=p_actor and organization_id=p_org)>=100 then
      raise exception 'PITCH_DRAFT_LIMIT' using errcode='P0001';
    end if;
    insert into public.pitch_v2_drafts (draft_id,owner_id,organization_id,title,revision,payload)
      values (p_id,p_actor,p_org,p_payload->>'title',next_revision,p_payload);
  else
    update public.pitch_v2_drafts
      set title=p_payload->>'title',revision=next_revision,payload=p_payload,updated_at=clock_timestamp()
      where owner_id=p_actor and organization_id=p_org and draft_id=p_id;
  end if;

  insert into private.pitch_v2_draft_operations
    (owner_id,organization_id,operation_id,draft_id,action,request_fingerprint,response_revision)
    values (p_actor,p_org,p_operation,p_id,op,fingerprint,next_revision);
  insert into private.pitch_events (actor_id,session_id,action,target_id,before_value,after_value)
    values (p_actor,p_session,'v2_draft_'||op,p_id,
      case when prior_revision is not null then jsonb_build_object('organizationId',p_org,'revision',prior_revision) end,
      case when op='save' then jsonb_build_object('organizationId',p_org,'revision',next_revision) end);
  return jsonb_build_object('id',p_id,'revision',next_revision);
end
$$;

-- Public RPCs only expose invoker wrappers to the verified server role. All
-- active session and organization checks are in private, pinned-path code.
create or replace function public.pitch_v2_draft_scope(p_actor uuid,p_session uuid)
returns text language sql security invoker set search_path='' as $$
  select private.pitch_v2_team_org(p_actor,p_session)
$$;
create or replace function public.pitch_v2_draft_save(
  p_actor uuid,p_session uuid,p_org text,p_id text,p_operation uuid,p_expected integer,p_payload jsonb
) returns jsonb language sql security invoker set search_path='' as $$
  select private.pitch_v2_draft_write(p_actor,p_session,p_org,p_id,p_operation,p_expected,
    coalesce(p_payload,'null'::jsonb))
$$;
create or replace function public.pitch_v2_draft_remove(
  p_actor uuid,p_session uuid,p_org text,p_id text,p_operation uuid,p_expected integer
) returns jsonb language sql security invoker set search_path='' as $$
  select private.pitch_v2_draft_write(p_actor,p_session,p_org,p_id,p_operation,p_expected,null)
$$;

grant usage on schema private to service_role;
revoke all on function private.pitch_v2_draft_write(uuid,uuid,text,text,uuid,integer,jsonb),
  public.pitch_v2_draft_scope(uuid,uuid),
  public.pitch_v2_draft_save(uuid,uuid,text,text,uuid,integer,jsonb),
  public.pitch_v2_draft_remove(uuid,uuid,text,text,uuid,integer)
  from public,anon,authenticated,service_role;
grant execute on function private.pitch_v2_team_org(uuid,uuid),
  private.pitch_v2_draft_write(uuid,uuid,text,text,uuid,integer,jsonb),
  public.pitch_v2_draft_scope(uuid,uuid),
  public.pitch_v2_draft_save(uuid,uuid,text,text,uuid,integer,jsonb),
  public.pitch_v2_draft_remove(uuid,uuid,text,text,uuid,integer)
  to service_role;

-- Team collections keep their existing authorized copy. The AI pool reads only
-- independently validated structural profiles. Legacy rows remain manual-only
-- until a page is saved and passes the current visual audit.
-- Rollback: first restore the four-argument private save body from
-- 20261208104500_pitch_v2_team_slides.sql, then drop the five-argument
-- wrappers, the reference index and these six nullable columns.
alter table public.pitch_v2_team_slides
  add column if not exists scenario text,
  add column if not exists slide_kind text,
  add column if not exists layout_variant text,
  add column if not exists structure_summary text,
  add column if not exists reference_tags text[],
  add column if not exists reference_score smallint;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid='public.pitch_v2_team_slides'::regclass and conname='pitch_v2_team_reference_shape'
  ) then
    alter table public.pitch_v2_team_slides add constraint pitch_v2_team_reference_shape check (
      num_nonnulls(scenario,slide_kind,layout_variant,structure_summary,reference_tags,reference_score)=0
      or (
        num_nonnulls(scenario,slide_kind,layout_variant,structure_summary,reference_tags,reference_score)=6
        and scenario in ('site-selection','leasing-agency','single-building','quarterly-brief','executive-report','project-review','general-document')
        and slide_kind=slide->>'kind' and layout_variant=slide->>'variant'
        and structure_summary=case slide_kind
          when 'process-flow' then 'action'
          when 'funnel-stages' then 'evidence'
          when 'matrix-2x2' then 'comparison'
          when 'layered-architecture' then 'action'
          when 'pros-cons-split' then 'comparison'
          when 'cover' then 'opening'
          when 'agenda' then 'navigation'
          when 'executive-summary' then 'answer'
          when 'dual-showcase' then 'comparison'
          when 'cost-waterfall' then 'evidence'
          when 'positioning-matrix' then 'comparison'
          when 'location-schematic' then 'evidence'
          when 'monograph-spread' then 'evidence'
          when 'credentials-team' then 'action'
          when 'closing-contact' then 'closing'
          when 'key-points' then 'evidence'
          when 'chart-insight' then 'evidence'
          when 'spotlight' then 'evidence'
          when 'comparison' then 'comparison'
          when 'cost-model' then 'comparison'
          when 'timeline' then 'action'
          when 'freeform' then 'evidence'
          when 'chapter-divider' then 'navigation'
          when 'kpi-showcase' then 'evidence'
          when 'property-gallery' then 'evidence'
          when 'decision-matrix' then 'comparison'
          when 'scenario-options' then 'comparison'
          when 'case-study' then 'evidence'
          when 'fee-structure' then 'comparison'
          when 'workstream-roadmap' then 'action'
          when 'market-overview' then 'evidence'
          when 'project-highlights' then 'evidence'
          when 'team-roster' then 'action'
          when 'value-proposition' then 'answer'
          else '' end
        and case slide_kind
          when 'process-flow' then layout_variant in ('stage-sequence')
          when 'funnel-stages' then layout_variant in ('stage-taper')
          when 'matrix-2x2' then layout_variant in ('strategy-quadrants')
          when 'layered-architecture' then layout_variant in ('layer-stack')
          when 'pros-cons-split' then layout_variant in ('paired-columns')
          when 'cover' then layout_variant in ('colliers-editorial','colliers-midnight','colliers-horizon','atelier-editorial','editorial-split','full-bleed-hero','architectural-frame','minimal-center')
          when 'agenda' then layout_variant in ('colliers-agenda','clean-index')
          when 'executive-summary' then layout_variant in ('board-brief','decision-split')
          when 'dual-showcase' then layout_variant in ('side-by-side','building-compare','editorial-feature')
          when 'cost-waterfall' then layout_variant in ('bridge')
          when 'positioning-matrix' then layout_variant in ('quadrants')
          when 'location-schematic' then layout_variant in ('transit')
          when 'monograph-spread' then layout_variant in ('detail-pair','detail-pair-tall')
          when 'credentials-team' then layout_variant in ('method-team')
          when 'closing-contact' then layout_variant in ('contact','colliers-signature','colliers-advisory')
          when 'key-points' then layout_variant in ('structured-grid','anchor-split','numbered-cards','numbered-brief')
          when 'chart-insight' then layout_variant in ('dual-split','kpi-band-chart','wide-chart')
          when 'spotlight' then layout_variant in ('photo-left','banner-trio','data-only','photo-top')
          when 'comparison' then layout_variant in ('cards-2-3','matrix-table','score-cards','matrix-transposed')
          when 'cost-model' then layout_variant in ('summary-breakdown','executive-ledger','assumption-ledger')
          when 'timeline' then layout_variant in ('horizontal-milestones','milestone-track','phased-roadmap')
          when 'freeform' then layout_variant in ('two-column-story','dark-quote-split','dark-quote-wide','open-story')
          when 'chapter-divider' then layout_variant in ('colliers-midnight','colliers-light','dark-split','oversized-numeral')
          when 'kpi-showcase' then layout_variant in ('hero-four-up','featured-metric')
          when 'property-gallery' then layout_variant in ('three-up-cards','featured-plus-two')
          when 'decision-matrix' then layout_variant in ('three-pillar-verdict','weighted-bars')
          when 'scenario-options' then layout_variant in ('three-columns','decision-table')
          when 'case-study' then layout_variant in ('editorial-case','track-record')
          when 'fee-structure' then layout_variant in ('milestone-fees','incentive-tiers')
          when 'workstream-roadmap' then layout_variant in ('swimlane-gantt','phased-workstreams')
          when 'market-overview' then layout_variant in ('pulse-submarkets','trend-implications')
          when 'project-highlights' then layout_variant in ('hero-pillars','spec-cards')
          when 'team-roster' then layout_variant in ('advisory-grid','governance-split')
          when 'value-proposition' then layout_variant in ('brief-alignment','colliers-difference')
          else false end
        and cardinality(reference_tags)<=8 and array_position(reference_tags,null) is null
        and reference_tags <@ array['decision','market','cost','schedule','risk','comparison','delivery','governance',
          'photo-anchor','evidence-band','shared-axis','action-tail']::text[]
        and reference_score between 85 and 100
      )
    );
  end if;
end;
$$;

comment on column public.pitch_v2_team_slides.structure_summary is 'Closed vocabulary for the narrative role of an audited layout. Never excerpts from a proposal.';
comment on column public.pitch_v2_team_slides.reference_tags is 'Allowlisted topics for ranking and slot patterns inferred from page shape. No free-form metadata.';
comment on column public.pitch_v2_team_slides.reference_score is 'Visual eligibility computed by the server from rendered geometry; null keeps older items outside the reference pool.';
create index if not exists pitch_v2_team_reference_lookup on public.pitch_v2_team_slides
  (organization_id, scenario, reference_score desc, created_at desc, id) where reference_score is not null;

create or replace function private.pitch_v2_team_save(
  p_actor uuid,p_session uuid,p_id uuid,p_slide jsonb,p_reference jsonb
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  team text := private.pitch_v2_team_org(p_actor,p_session);
  current_page public.pitch_v2_team_slides;
  profile public.pitch_v2_team_slides;
begin
  if team is null or not private.pitch_access(p_actor,p_session,team,null,null,null,'generate') then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;
  -- Serialize changes within the authorized team and recheck access under the lock.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pitch-v2-team-slides:' || team,0));
  if not private.pitch_access(p_actor,p_session,team,null,null,null,'generate') then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;
  if p_reference is not null then
    if jsonb_typeof(p_reference) <> 'object'
      or not p_reference ?& array['scenario','slide_kind','layout_variant','structure_summary','reference_tags','reference_score']
      or p_reference - array['scenario','slide_kind','layout_variant','structure_summary','reference_tags','reference_score'] <> '{}'::jsonb
      or jsonb_typeof(p_reference->'scenario') <> 'string'
      or jsonb_typeof(p_reference->'slide_kind') <> 'string'
      or jsonb_typeof(p_reference->'layout_variant') <> 'string'
      or jsonb_typeof(p_reference->'structure_summary') <> 'string'
      or jsonb_typeof(p_reference->'reference_tags') <> 'array'
      or jsonb_typeof(p_reference->'reference_score') <> 'number'
      or p_reference->>'reference_score' !~ '^[0-9]{2,3}$'
      then raise exception 'PITCH_TEAM_REFERENCE_INVALID' using errcode='23514';
    end if;
    select * into profile from jsonb_populate_record(null::public.pitch_v2_team_slides,p_reference);
  end if;
  select * into current_page from public.pitch_v2_team_slides where id=p_id and organization_id=team;
  if found then
    if (current_page.organization_id,current_page.created_by,current_page.slide) is distinct from (team,p_actor,p_slide)
      or (p_reference is not null
        and (current_page.scenario,current_page.slide_kind,current_page.layout_variant,current_page.structure_summary,
          current_page.reference_tags,current_page.reference_score) is distinct from (profile.scenario,profile.slide_kind,
          profile.layout_variant,profile.structure_summary,profile.reference_tags,profile.reference_score)) then
      raise exception 'PITCH_CONFLICT' using errcode='23505';
    end if;
    return jsonb_build_object('id',p_id,'created',false);
  end if;
  if (select count(*) from public.pitch_v2_team_slides where organization_id=team)>=60 then
    raise exception 'PITCH_TEAM_SLIDES_LIMIT' using errcode='P0001';
  end if;
  insert into public.pitch_v2_team_slides(id,organization_id,created_by,slide,scenario,slide_kind,layout_variant,
    structure_summary,reference_tags,reference_score)
    values(p_id,team,p_actor,p_slide,profile.scenario,profile.slide_kind,profile.layout_variant,profile.structure_summary,
      profile.reference_tags,profile.reference_score);
  insert into private.pitch_events(actor_id,session_id,action,target_id,after_value)
    values(p_actor,p_session,'v2_team_slide_save',p_id::text,jsonb_build_object('organizationId',team,'kind',p_slide->>'kind')
      || case when p_reference is null then '{}'::jsonb else jsonb_build_object('reference',p_reference) end);
  return jsonb_build_object('id',p_id,'created',true);
end;
$$;

create or replace function private.pitch_v2_team_save(p_actor uuid,p_session uuid,p_id uuid,p_slide jsonb)
returns jsonb language sql security definer set search_path='' as $$
  select private.pitch_v2_team_save(p_actor,p_session,p_id,p_slide,null)
$$;

create or replace function public.pitch_v2_team_save(p_actor uuid,p_session uuid,p_id uuid,p_slide jsonb,p_reference jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select private.pitch_v2_team_save(p_actor,p_session,p_id,p_slide,p_reference)
$$;

revoke all on function private.pitch_v2_team_save(uuid,uuid,uuid,jsonb,jsonb),
  public.pitch_v2_team_save(uuid,uuid,uuid,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.pitch_v2_team_save(uuid,uuid,uuid,jsonb,jsonb),
  public.pitch_v2_team_save(uuid,uuid,uuid,jsonb,jsonb) to service_role;

commit;
