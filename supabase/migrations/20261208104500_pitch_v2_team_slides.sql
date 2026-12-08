begin;

create function private.pitch_v2_team_org(p_actor uuid,p_session uuid)
returns text language sql stable security definer set search_path='' as $$
  select g.organization_id
  from private.pitch_grants g
  where g.user_id=p_actor and g.enabled and g.can_search and g.valid_until>clock_timestamp()
    and private.pitch_access(p_actor,p_session,g.organization_id)
  order by private.pitch_access(p_actor,p_session,g.organization_id,null,null,null,'generate') desc,g.organization_id
  limit 1
$$;

create table public.pitch_v2_team_slides (
  id uuid primary key,
  organization_id text not null,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  slide jsonb not null,
  constraint pitch_v2_team_slide_shape check (
    jsonb_typeof(slide)='object' and octet_length(slide::text)<=65536
    and jsonb_typeof(slide->'id') is not distinct from 'string'
    and jsonb_typeof(slide->'kind') is not distinct from 'string'
    and jsonb_typeof(slide->'variant') is not distinct from 'string'
    and jsonb_typeof(slide->'title') is not distinct from 'string'
    and slide::text !~* '"(speakerNotes|clientLogo|stackingReference|handoffFingerprint|handoffEvidence|aiEvidence|sourceProject|sourceReference|restrictedSource|privateBrief|briefMaterial|budget|monthlyBudget|rentBudget|clientBudget|clientBottomLine|privateNotes|privateFields|handoff|followCandidates|catalogGenerated)"[[:space:]]*:'
    and slide::text !~* '(私密|底线|不外传|不对外|不对客|仅内部|内部价|心理价|保密(?!会谈|会议|空间|要求|需求|隔音|设计|协议|措施|动线)|内部备注|经理备注|演讲备注|私下|confidential|walk.away|reservation price|bottom line|internal only|speaker notes)'
    and slide->>'kind' <> 'stacking-plan'
    and (not (slide ? 'sourceNote') or slide->>'kind'='location-schematic')
    and (not (slide ? 'contacts') or slide->'contacts'='[]'::jsonb)
    and not jsonb_path_exists(slide, '$.**.contacts[*]')
    and not jsonb_path_exists(slide, '$.**.src ? (@.type() != "string" || !(@ like_regex "^/pitch-studio/[a-z0-9-]+\\.webp$"))')
  )
);
create index pitch_v2_team_slides_org_created on public.pitch_v2_team_slides(organization_id,created_at desc,id);
create index pitch_v2_team_slides_owner on public.pitch_v2_team_slides(created_by);
alter table public.pitch_v2_team_slides enable row level security;
revoke all on public.pitch_v2_team_slides from public,anon,authenticated,service_role;
grant select on public.pitch_v2_team_slides to authenticated;

create function private.pitch_v2_team_current_org()
returns text language sql stable security definer set search_path='' as $$
  select private.pitch_v2_team_org(auth.uid(),private.pitch_session())
$$;

create policy pitch_v2_team_read on public.pitch_v2_team_slides for select to authenticated
  using (organization_id=(select private.pitch_v2_team_current_org())
    and private.pitch_access((select auth.uid()),(select private.pitch_session()),organization_id));

create function private.pitch_v2_team_save(p_actor uuid,p_session uuid,p_id uuid,p_slide jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  team text := private.pitch_v2_team_org(p_actor,p_session);
  current_page public.pitch_v2_team_slides;
begin
  if team is null or not private.pitch_access(p_actor,p_session,team,null,null,null,'generate') then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;
  -- Serialize inserts and deletes for the team, including requests from different accounts.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pitch-v2-team-slides:' || team,0));
  if not private.pitch_access(p_actor,p_session,team,null,null,null,'generate') then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;
  select * into current_page from public.pitch_v2_team_slides where id=p_id;
  if found then
    if (current_page.organization_id,current_page.created_by,current_page.slide) is distinct from (team,p_actor,p_slide) then
      raise exception 'PITCH_CONFLICT' using errcode='23505';
    end if;
    return jsonb_build_object('id',p_id,'created',false);
  end if;
  if (select count(*) from public.pitch_v2_team_slides where organization_id=team)>=60 then
    raise exception 'PITCH_TEAM_SLIDES_LIMIT' using errcode='P0001';
  end if;
  insert into public.pitch_v2_team_slides(id,organization_id,created_by,slide) values(p_id,team,p_actor,p_slide);
  insert into private.pitch_events(actor_id,session_id,action,target_id,after_value)
    values(p_actor,p_session,'v2_team_slide_save',p_id::text,jsonb_build_object('organizationId',team,'kind',p_slide->>'kind'));
  return jsonb_build_object('id',p_id,'created',true);
end
$$;

create function private.pitch_v2_team_remove(p_actor uuid,p_session uuid,p_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  team text := private.pitch_v2_team_org(p_actor,p_session);
  removed public.pitch_v2_team_slides;
begin
  if team is null then raise exception 'PITCH_DENIED' using errcode='42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pitch-v2-team-slides:' || team,0));
  delete from public.pitch_v2_team_slides where id=p_id and organization_id=team
    and private.pitch_access(p_actor,p_session,team)
    and (created_by=p_actor or private.pitch_access(p_actor,p_session,team,null,null,null,'admin'))
    returning * into removed;
  if not found then raise exception 'PITCH_DENIED' using errcode='42501'; end if;
  insert into private.pitch_events(actor_id,session_id,action,target_id,before_value)
    values(p_actor,p_session,'v2_team_slide_delete',p_id::text,jsonb_build_object('organizationId',team,'kind',removed.slide->>'kind'));
  return jsonb_build_object('id',p_id);
end
$$;

create function public.pitch_v2_team_save(p_actor uuid,p_session uuid,p_id uuid,p_slide jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select private.pitch_v2_team_save(p_actor,p_session,p_id,p_slide)
$$;
create function public.pitch_v2_team_remove(p_actor uuid,p_session uuid,p_id uuid)
returns jsonb language sql security invoker set search_path='' as $$
  select private.pitch_v2_team_remove(p_actor,p_session,p_id)
$$;

revoke all on function private.pitch_v2_team_org(uuid,uuid),private.pitch_v2_team_current_org(),
  private.pitch_v2_team_save(uuid,uuid,uuid,jsonb),public.pitch_v2_team_save(uuid,uuid,uuid,jsonb),
  private.pitch_v2_team_remove(uuid,uuid,uuid),public.pitch_v2_team_remove(uuid,uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function private.pitch_v2_team_current_org() to authenticated;
grant execute on function private.pitch_v2_team_save(uuid,uuid,uuid,jsonb),public.pitch_v2_team_save(uuid,uuid,uuid,jsonb),
  private.pitch_v2_team_remove(uuid,uuid,uuid),public.pitch_v2_team_remove(uuid,uuid,uuid) to service_role;

commit;
