begin;

alter table public.pitch_v2_client_shares
  add column if not exists created_by uuid references auth.users(id) on delete set null,
  add column if not exists created_at timestamptz,
  add column if not exists title text;
alter table public.pitch_v2_share_tour_requests
  add column if not exists follow_up_note text,
  add column if not exists updated_at timestamptz,
  add column if not exists updated_by uuid references auth.users(id) on delete set null;

create or replace function private.register_pitch_client_share()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.pitch_v2_client_shares(id,edition,expires_at,created_by,created_at,title)
    values(new.id,'client',new.expires_at,new.owner_id,new.created_at,new.snapshot->>'title')
    on conflict(id) do nothing;
  return new;
end $$;

update public.pitch_v2_client_shares l
set created_by=coalesce(l.created_by,s.owner_id),created_at=coalesce(l.created_at,s.created_at),
    title=coalesce(l.title,s.snapshot->>'title')
from private.pitch_workspace_v2_shares s
where s.id=l.id and (l.created_by is null or l.created_at is null or l.title is null);

drop trigger if exists notify_tour on public.pitch_v2_share_tour_requests;
-- Earlier submissions existed only in the private engagement log. Import each once.
insert into public.pitch_v2_share_tour_requests
  (share_id,request_id,assigned_to,name,contact,buildings,slot,created_at)
  select t.share_id,t.request_id,s.created_by,t.name,t.contact,t.buildings,t.slot,t.created_at
  from private.pitch_workspace_v2_tour_requests t join public.pitch_v2_client_shares s on s.id=t.share_id
  on conflict(share_id,request_id) do nothing;
update public.pitch_v2_share_tour_requests set updated_at=created_at where updated_at is null;
alter table public.pitch_v2_share_tour_requests
  alter column updated_at set default now(), alter column updated_at set not null;

create index if not exists pitch_v2_share_management_owner on public.pitch_v2_client_shares(created_by,created_at desc);
create index if not exists pitch_v2_tour_management_assignee on public.pitch_v2_share_tour_requests(assigned_to,created_at desc);

create or replace function private.pitch_share_manager_v1() returns boolean
language plpgsql stable security definer set search_path='' as $$
begin
  -- Share revocation and customer follow-up stay available while generation is paused.
  if not private.has_unified_permission('business_write') then
    raise exception 'PITCH_SHARE_MANAGEMENT_DENIED' using errcode='42501';
  end if;
  return (public.unified_permission_context()->>'role' = 'admin') is true;
end $$;

create or replace view private.pitch_share_advisors_v1 as
select r.user_id as id,coalesce(nullif(r.chinese_name,''),nullif(r.full_name,''),nullif(r.email,''),'未命名顾问') as name
from public.user_roles r join auth.users u on u.id=r.user_id
join public.site_system_config cfg on cfg.key='role_ai_policy' and cfg.schema_version=1
where r.role in ('editor','admin') and not r.is_offboarded and u.deleted_at is null
  and (u.banned_until is null or u.banned_until<=now())
  and coalesce(u.raw_app_meta_data->>'must_change_password','false')<>'true'
  and cfg.value->r.role->'business_write'='true'::jsonb;
revoke all on private.pitch_share_advisors_v1 from public,anon,authenticated,service_role;

create or replace function public.pitch_v2_share_management_list_v1() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid(); admin boolean:=private.pitch_share_manager_v1();
begin
  return jsonb_build_object(
    'canAssign', admin,
    'shares',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',l.id,'title',coalesce(nullif(l.title,''),'演示分享'),
        'creatorName',coalesce(nullif(r.chinese_name,''),nullif(r.full_name,''),nullif(r.email,'')),
        'edition',l.edition,'createdAt',l.created_at,'expiresAt',l.expires_at,
        'status',case when l.revoked_at is not null then 'revoked'
                      when l.expires_at<=statement_timestamp() then 'expired' else 'active' end,
        'viewCount',greatest(l.view_count,(select count(distinct v.visit_id) from private.pitch_workspace_v2_share_visits v where v.share_id=l.id)),
        'bookingCount',(select count(*) from public.pitch_v2_share_tour_requests t where t.share_id=l.id)
      ) order by l.created_at desc nulls last,l.id)
      from public.pitch_v2_client_shares l left join public.user_roles r on r.user_id=l.created_by
      where admin or l.created_by=actor
    ),'[]'::jsonb),
    'bookings',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',t.id,'shareId',t.share_id,'shareTitle',l.title,
        'name',t.name,'company',t.company,'contact',t.contact,'buildings',coalesce(t.buildings,array[]::text[]),'slot',t.slot,
        'followUpStatus',t.follow_up_status,'assignedTo',t.assigned_to,
        'assigneeName',coalesce(nullif(r.chinese_name,''),nullif(r.full_name,''),nullif(r.email,'')),
        'followUpNote',t.follow_up_note,'createdAt',t.created_at,'updatedAt',t.updated_at
      ) order by t.created_at desc,t.id)
      from public.pitch_v2_share_tour_requests t left join public.pitch_v2_client_shares l on l.id=t.share_id
      left join public.user_roles r on r.user_id=t.assigned_to where admin or t.assigned_to=actor
    ),'[]'::jsonb),
    'advisors',case when admin then coalesce((
      select jsonb_agg(jsonb_build_object('id',a.id,'name',a.name) order by a.name,a.id)
      from private.pitch_share_advisors_v1 a
    ),'[]'::jsonb) else '[]'::jsonb end
  );
end $$;

create or replace function public.pitch_v2_share_revoke_v1(p_share_id uuid,p_reason text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); admin boolean:=private.pitch_share_manager_v1();
  link public.pitch_v2_client_shares; reason text:=nullif(btrim(p_reason),'');
begin
  if length(reason)>500 then raise exception 'PITCH_SHARE_MANAGEMENT_INVALID' using errcode='22023'; end if;
  select * into link from public.pitch_v2_client_shares where id=p_share_id and (admin or created_by=actor) for update;
  if not found then raise exception 'PITCH_SHARE_MANAGEMENT_NOT_FOUND' using errcode='P0002'; end if;
  if link.revoked_at is null then
    update public.pitch_v2_client_shares set revoked_at=now(),revoked_by=actor,revoke_reason=reason
      where id=p_share_id returning * into link;
    insert into public.audit_logs(user_id,auth_session_id,action_type,module,request_source,target_table,target_id,details)
      values(actor::text,private.pitch_session(),'PITCH_SHARE_REVOKE','ppt-studio','server_rpc','pitch_v2_client_shares',
        p_share_id::text,jsonb_build_object('outcome','success'));
  end if;
  return jsonb_build_object('id',link.id,'revokedAt',link.revoked_at);
end $$;

create or replace function public.pitch_workspace_v2_share_read(p_share uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare link public.pitch_v2_client_shares; snapshot jsonb;
begin
  select * into link from public.pitch_v2_client_shares where id=p_share and edition='client' for share;
  if not found then return null; end if;
  if link.revoked_at is not null then return jsonb_build_object('status','revoked','message','此分享已撤销'); end if;
  if link.expires_at<=clock_timestamp() then return jsonb_build_object('status','expired'); end if;
  snapshot:=private.pitch_workspace_v2_share_read(p_share);
  if snapshot->>'status'='ready' then
    snapshot:=snapshot||jsonb_build_object('edition','client','expiresAt',least(link.expires_at,(snapshot->>'expiresAt')::timestamptz));
  end if;
  return snapshot;
end $$;

-- Lock the link before recording activity. The public viewer, booking and visit paths
-- all observe the same revocation and expiry.
create or replace function public.pitch_v2_share_telemetry(p_share uuid,p_visit uuid,p_request uuid,p_page integer,p_seconds integer)
returns void language plpgsql security invoker set search_path='' as $$
begin
  if (public.pitch_workspace_v2_share_read(p_share)->>'status') is distinct from 'ready' then
    raise exception 'PITCH_SHARE_UNAVAILABLE' using errcode='P0002';
  end if;
  perform private.pitch_v2_share_telemetry(p_share,p_visit,p_request,p_page,p_seconds);
end $$;

create or replace function private.notify_pitch_tour_v1() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  href text:='/intelligence/pitch/shares?requestId='||new.id;
  label text:=nullif(left(array_to_string(new.buildings,'、'),160),'');
begin
  if tg_op='INSERT' then
    perform public.enqueue_user_notification_v1(recipients.id,'tour_request','收到客户看房预约',label,href,'tour:'||new.id)
      from (select new.assigned_to as id union select user_id from public.user_roles where role='admin') recipients
      where recipients.id is not null;
  elsif old.assigned_to is distinct from new.assigned_to then
    -- The previous assignee loses access. Their old notification can still open the list.
    update public.user_notifications n
      set is_read=true,read_at=coalesce(n.read_at,now()),target_href='/intelligence/pitch/shares'
      where n.user_id=old.assigned_to and n.category='tour_request' and n.target_href=href
        and not exists(select from public.user_roles r where r.user_id=n.user_id and r.role='admin');
    if new.assigned_to is not null then
      perform public.enqueue_user_notification_v1(new.assigned_to,'tour_request','有看房预约转交给你',label,href,
        'tour-assigned:'||new.id||':'||gen_random_uuid());
    end if;
  end if;
  return new;
end $$;
create trigger notify_tour after insert or update of assigned_to on public.pitch_v2_share_tour_requests
  for each row execute function private.notify_pitch_tour_v1();

-- Keep preexisting reminders useful when the legacy keys can be matched to the contract.
update public.user_notifications n set target_href='/intelligence/pitch/shares?requestId='||t.id
from public.pitch_v2_share_tour_requests t
where n.category='tour_request' and n.target_href='/intelligence/pitch'
  and (n.dedupe_key='tour:'||t.id or n.dedupe_key='tour:'||t.share_id||':'||t.request_id)
  and (n.user_id=t.assigned_to or exists(select from public.user_roles r where r.user_id=n.user_id and r.role='admin'));
update public.user_notifications set target_href='/intelligence/pitch/shares'
  where category='tour_request' and target_href='/intelligence/pitch';

create or replace function public.pitch_v2_tour_request_update_v1(
  p_request_id uuid,p_follow_up_status text,p_assigned_to uuid default null,p_follow_up_note text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); admin boolean:=private.pitch_share_manager_v1();
  original public.pitch_v2_share_tour_requests; saved public.pitch_v2_share_tour_requests; note text;
begin
  if p_follow_up_status is null or p_follow_up_status not in ('pending','contacted','scheduled','closed') or length(p_follow_up_note)>2000 then
    raise exception 'PITCH_SHARE_MANAGEMENT_INVALID' using errcode='22023';
  end if;
  select * into original from public.pitch_v2_share_tour_requests
    where id=p_request_id and (admin or assigned_to=actor) for update;
  if not found then raise exception 'PITCH_SHARE_MANAGEMENT_NOT_FOUND' using errcode='P0002'; end if;
  if p_assigned_to is not null and p_assigned_to is distinct from original.assigned_to then
    if not admin then raise exception 'PITCH_SHARE_MANAGEMENT_DENIED' using errcode='42501'; end if;
    if not exists(select from private.pitch_share_advisors_v1 where id=p_assigned_to) then
      raise exception 'PITCH_TOUR_ASSIGNEE_UNAVAILABLE' using errcode='22023';
    end if;
  end if;
  note:=case when p_follow_up_note is null then original.follow_up_note else nullif(btrim(p_follow_up_note),'') end;
  saved:=original;
  if (p_follow_up_status,coalesce(p_assigned_to,original.assigned_to),note)
    is distinct from (original.follow_up_status,original.assigned_to,original.follow_up_note) then
    update public.pitch_v2_share_tour_requests
      set follow_up_status=p_follow_up_status,assigned_to=coalesce(p_assigned_to,original.assigned_to),
          follow_up_note=note,updated_at=clock_timestamp(),updated_by=actor
      where id=p_request_id returning * into saved;
    insert into public.audit_logs(user_id,auth_session_id,action_type,module,request_source,target_table,target_id,details)
      values(actor::text,private.pitch_session(),'PITCH_TOUR_REQUEST_UPDATE','ppt-studio','server_rpc','pitch_v2_share_tour_requests',
        p_request_id::text,jsonb_build_object('outcome','success','previousStatus',original.follow_up_status,
          'status',saved.follow_up_status,'previousAssignee',original.assigned_to,'assignee',saved.assigned_to,
          'noteChanged',original.follow_up_note is distinct from saved.follow_up_note));
  end if;
  return jsonb_build_object('id',saved.id,'updatedAt',saved.updated_at,'followUpStatus',saved.follow_up_status,
    'assignedTo',saved.assigned_to,'followUpNote',saved.follow_up_note,'assigneeName',(
      select coalesce(nullif(r.chinese_name,''),nullif(r.full_name,''),nullif(r.email,''))
      from public.user_roles r where r.user_id=saved.assigned_to
    ));
end $$;

-- Project insights retain their existing payload while applying the new scope.
create or replace function private.pitch_v2_share_insights(
  p_actor uuid,p_session uuid,p_project uuid,p_revision integer,p_share uuid,p_offset integer
) returns jsonb language plpgsql security definer set search_path='' as $$
declare share private.pitch_workspace_v2_shares; active_link jsonb; admin boolean;
begin
  if p_offset is null or p_offset not between 0 and 1000000 or p_revision is null or p_revision<1 then
    raise exception 'PITCH_INVALID' using errcode='22023';
  end if;
  if not private.pitch_project_visible(p_actor,p_session,p_project,'read') then raise exception 'PITCH_DENIED' using errcode='42501'; end if;
  admin:=(private.unified_context(p_actor,p_session)->>'role'='admin') is true;
  if private.pitch_project_visible(p_actor,p_session,p_project,'client') then
    select s.* into share from private.pitch_workspace_v2_shares s
      join public.pitch_v2_client_shares l on l.id=s.id and l.edition='client' and l.revoked_at is null and l.expires_at>clock_timestamp()
      where s.owner_id=p_actor and s.project_id=p_project and s.project_revision=p_revision and s.expires_at>clock_timestamp()
        and (p_share is null or s.id=p_share)
        and private.pitch_access(s.owner_id,s.owner_session,p_cap=>'client')
      order by s.created_at desc,s.id desc limit 1;
    if found then
      begin
        perform private.pitch_v2_engagement_active(share.id);
        active_link:=jsonb_build_object(
          'id',share.id,'expiresAt',(select least(expires_at,share.expires_at) from public.pitch_v2_client_shares where id=share.id),
          'visits',(select count(distinct visit_id) from private.pitch_workspace_v2_share_visits where share_id=share.id),
          'longestPage',(select page from private.pitch_workspace_v2_share_visits where share_id=share.id
            group by page having sum(seconds)>0 order by sum(seconds) desc,page limit 1)
        );
      exception when no_data_found then
        active_link:=null;
      end;
    end if;
  end if;
  return (
    with visible as (
      select r.* from public.pitch_v2_share_tour_requests r join private.pitch_workspace_v2_shares s on s.id=r.share_id
      where s.owner_id=p_actor and s.project_id=p_project and (admin or r.assigned_to=p_actor) and r.request_id is not null
    )
    select jsonb_build_object(
      'activeLink',active_link,'tourCount',(select count(*) from visible),
      'tours',coalesce((select jsonb_agg(jsonb_build_object(
        'requestId',r.request_id,'shareId',r.share_id,'createdAt',r.created_at,
        'buildings',r.buildings,'slot',r.slot,'name',r.name,'contact',r.contact) order by r.created_at desc,r.id)
        from (select * from visible order by created_at desc,id limit 25 offset p_offset) r),'[]'::jsonb)
    )
  );
end $$;

-- The raw engagement table only serves trusted functions. No direct customer-contact reads.
revoke select on private.pitch_workspace_v2_tour_requests from authenticated;
revoke all on function private.pitch_share_manager_v1(),private.notify_pitch_tour_v1()
  from public,anon,authenticated,service_role;
revoke all on function public.pitch_v2_share_management_list_v1(),public.pitch_v2_share_revoke_v1(uuid,text),
  public.pitch_v2_tour_request_update_v1(uuid,text,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.pitch_v2_share_management_list_v1(),public.pitch_v2_share_revoke_v1(uuid,text),
  public.pitch_v2_tour_request_update_v1(uuid,text,uuid,text) to authenticated;

-- Supabase Realtime uses the inbox RLS policy. Standalone PostgreSQL can
-- operate without the publication, with delivery by the regular inbox reads.
do $realtime$
begin
  if exists(select from pg_publication where pubname='supabase_realtime')
    and not exists(select from pg_publication_tables
      where pubname='supabase_realtime' and schemaname='public' and tablename='user_notifications') then
    alter publication supabase_realtime add table public.user_notifications;
  end if;
end $realtime$;

commit;
