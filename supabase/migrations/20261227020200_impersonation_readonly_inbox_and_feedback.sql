begin;
set local lock_timeout = '5s';

-- A notification may deep-link to the employee's quarterly workspace.
-- Keep the existing business_read restriction. Project only rows keyed by
-- this employee's immutable id, even when the original login owns other rows.
do $$
declare tab text;
begin
  foreach tab in array array['building_assignments','future_supply_assignments',
                             'quarterly_submissions','future_supply_submissions','update_drafts'] loop
    execute format('drop policy if exists simulation_quarterly_owner on public.%I',tab);
    execute format('drop policy if exists simulation_quarterly_fence on public.%I',tab);
    execute format('create policy simulation_quarterly_owner on public.%I for select to authenticated
      using (user_id::text = (select public.impersonation_target_v1()::text)
        and (select private.has_unified_permission(''business_read'')))',tab);
    execute format('create policy simulation_quarterly_fence on public.%I as restrictive for select to authenticated
      using ((select public.impersonation_readonly_v1()) is false
        or user_id::text = (select public.impersonation_target_v1()::text))',tab);
  end loop;
end $$;

-- HTTP admission can precede the start of a simulation. The service role
-- must carry the verified login through to the final write transaction.
create or replace function private.assert_live_writer_v1(p_actor uuid,p_login uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_actor is null or p_login is null then raise exception 'LOGIN_REQUIRED' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_login::text,13));
  perform 1 from public.user_roles where user_id=p_actor for share;
  if not private.login_bound_v1(p_actor,p_login) then raise exception 'LOGIN_REVOKED' using errcode='42501'; end if;
  if exists(select from private.impersonation_sessions where admin_id=p_actor and login_id=p_login and ended_at is null)
    or not exists(select from auth.users u where u.id=p_actor
      and coalesce(u.raw_app_meta_data->>'must_change_password','false')<>'true') then
    raise exception 'IMPERSONATION_READ_ONLY' using errcode='42501';
  end if;
end $$;
revoke all on function private.assert_live_writer_v1(uuid,uuid) from public,anon,authenticated,service_role;

-- Guard all three draft mutations at their common implementation, before
-- taking its quota/receipt lock. Keep the original validation and replay rules.
do $patch$
declare definition text:=pg_get_functiondef(
  'private.pitch_v2_draft_write(uuid,uuid,text,text,uuid,integer,jsonb,uuid)'::regprocedure);
begin
  if position('private.assert_live_writer_v1' in definition)=0 then
    definition:=replace(definition,'  if p_org is null or p_owner is null',
      '  perform private.assert_live_writer_v1(p_actor,p_session);
  if p_org is null or p_owner is null');
    if position('private.assert_live_writer_v1' in definition)=0 then raise exception 'DRAFT_GUARD_MISSING'; end if;
    execute definition;
  end if;
end $patch$;
revoke all on function private.pitch_v2_draft_write(uuid,uuid,text,text,uuid,integer,jsonb,uuid)
  from public,anon,authenticated,service_role;

create or replace function public.transfer_lease_submission_v1(
  p_request_id uuid,p_actor_id uuid,p_submission_id uuid,p_target_user_id uuid,
  p_expected_submitter_id text,p_expected_updated_at timestamptz,p_login_id uuid
) returns jsonb language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
begin
  perform private.assert_live_writer_v1(p_actor_id,p_login_id);
  return public.transfer_lease_submission_v1(p_request_id,p_actor_id,p_submission_id,p_target_user_id,
    p_expected_submitter_id,p_expected_updated_at);
end $$;
revoke all on function public.transfer_lease_submission_v1(uuid,uuid,uuid,uuid,text,timestamptz),
  public.transfer_lease_submission_v1(uuid,uuid,uuid,uuid,text,timestamptz,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.transfer_lease_submission_v1(uuid,uuid,uuid,uuid,text,timestamptz,uuid) to service_role;

-- Serialize an in-flight normal send with start/switch/end on the same
-- verified login. The service client has no caller JWT in its own request.
create or replace function public.post_market_message(
  p_actor_user_id uuid, p_segments jsonb, p_reply_to_id bigint, p_login_id uuid
) returns bigint language plpgsql security definer set search_path='' as $$
begin
  perform private.assert_live_writer_v1(p_actor_user_id,p_login_id);
  return public.post_market_message(p_actor_user_id,p_segments,p_reply_to_id);
end $$;
revoke all on function public.post_market_message(uuid,jsonb,bigint),
  public.post_market_message(uuid,jsonb,bigint,uuid) from public,anon,authenticated,service_role;
grant execute on function public.post_market_message(uuid,jsonb,bigint,uuid) to service_role;

-- Email is a display snapshot, never an ownership key. Backfill once,
-- only from a unique, committed row-insert record with an immutable actor.
-- A client FEEDBACK_SUBMITTED event, old email or read receipt is not proof.
-- Unattributable legacy rows stay NULL and visible to administrators only.
do $$
begin
  if not exists(select from pg_attribute where attrelid='public.admin_issues'::regclass
      and attname='user_id' and not attisdropped) then
    alter table public.admin_issues add column user_id uuid;
    with evidence as (
      select i.id,min(a.user_id) as actor from public.admin_issues i
        join public.audit_logs a on a.target_id=i.id::text and a.target_table='admin_issues'
      where i.source='user_feedback' and a.request_source='database_trigger' and a.action_type='DB_INSERT'
        and a.details->>'evidence'='transaction_committed' and a.details->>'outcome'='success'
        and a.new_values->>'source'=i.source and a.new_values->>'created_by'=i.created_by
        and a.new_values->>'id'=i.id::text and a.new_values->>'created_at'=(to_jsonb(i.created_at)#>>'{}')
      group by i.id having count(*)=1
    )
    update public.admin_issues i set user_id=u.id from evidence e
      join auth.users u on u.id::text=e.actor where i.id=e.id;
  end if;
end $$;
alter table public.admin_issue_comments add column if not exists user_id uuid;
create index if not exists admin_issues_user_activity_idx on public.admin_issues(user_id,last_activity_at desc)
  where source='user_feedback';

create or replace function private.stamp_feedback_author_v1()
returns trigger language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
  if tg_op='UPDATE' then
    if new.user_id is distinct from old.user_id or new.created_by is distinct from old.created_by then
      raise exception 'FEEDBACK_AUTHOR_IMMUTABLE' using errcode='42501';
    end if;
    if tg_table_name='admin_issues' then
      if new.source is distinct from old.source then raise exception 'FEEDBACK_SOURCE_IMMUTABLE' using errcode='42501'; end if;
    elsif new.issue_id is distinct from old.issue_id then
      raise exception 'FEEDBACK_ISSUE_IMMUTABLE' using errcode='42501';
    end if;
    return new;
  end if;
  if actor is not null then
    if new.user_id is not null and new.user_id<>actor then raise exception 'FEEDBACK_AUTHOR_MISMATCH' using errcode='42501'; end if;
    new.user_id:=actor;
    select u.email into new.created_by from auth.users u where u.id=actor;
  elsif current_setting('role',true) in ('anon','authenticated') then
    raise exception 'FEEDBACK_AUTH_REQUIRED' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function private.stamp_feedback_author_v1() from public,anon,authenticated,service_role;
create or replace trigger stamp_feedback_author before insert or update on public.admin_issues
  for each row execute function private.stamp_feedback_author_v1();
create or replace trigger stamp_feedback_author before insert or update on public.admin_issue_comments
  for each row execute function private.stamp_feedback_author_v1();

drop policy if exists "users read own feedback" on public.admin_issues;
create policy "users read own feedback" on public.admin_issues for select to authenticated
  using (source='user_feedback' and user_id=(select auth.uid()));
drop policy if exists "users create own feedback" on public.admin_issues;
create policy "users create own feedback" on public.admin_issues for insert to authenticated with check (
  source='user_feedback' and user_id=(select auth.uid()) and status='open' and priority='medium'
  and resolved_at is null and coalesce(resolved_by,'')='' and reopened_at is null
  and char_length(trim(title)) between 1 and 120 and char_length(trim(coalesce(description,''))) between 1 and 4000
  and cardinality(coalesce(images,'{}'::text[]))<=3);
drop policy if exists "users read comments on own feedback" on public.admin_issue_comments;
create policy "users read comments on own feedback" on public.admin_issue_comments for select to authenticated
  using (exists(select from public.admin_issues i where i.id=issue_id and i.source='user_feedback' and i.user_id=(select auth.uid())));
drop policy if exists "users comment on own feedback" on public.admin_issue_comments;
create policy "users comment on own feedback" on public.admin_issue_comments for insert to authenticated with check (
  user_id=(select auth.uid()) and is_admin=false and char_length(coalesce(content,''))<=2000
  and (char_length(trim(coalesce(content,'')))>0 or cardinality(coalesce(images,'{}'::text[]))>0)
  and cardinality(coalesce(images,'{}'::text[]))<=3
  and exists(select from public.admin_issues i where i.id=issue_id and i.source='user_feedback' and i.user_id=(select auth.uid())));
drop policy if exists "users manage own issue reads" on public.admin_issue_reads;
create policy "users manage own issue reads" on public.admin_issue_reads for all to authenticated
  using (user_id=(select auth.uid()) and ((select private.is_admin()) or exists(
    select from public.admin_issues i where i.id=issue_id and i.source='user_feedback' and i.user_id=(select auth.uid()))))
  with check (user_id=(select auth.uid()) and ((select private.is_admin()) or exists(
    select from public.admin_issues i where i.id=issue_id and i.source='user_feedback' and i.user_id=(select auth.uid()))));

create or replace function public.feedback_reopen(p_issue_id uuid,p_message text default '')
returns public.admin_issues language plpgsql security definer set search_path='' as $$
declare result public.admin_issues;
begin
  if public.impersonation_readonly_v1() then raise exception 'FEEDBACK_DENIED' using errcode='42501'; end if;
  perform 1 from public.admin_issues where id=p_issue_id and source='user_feedback' and status='resolved'
    and user_id=auth.uid() for update;
  if not found then raise exception 'feedback_not_reopenable' using errcode='42501'; end if;
  if nullif(btrim(p_message),'') is not null then
    insert into public.admin_issue_comments(issue_id,content,images,is_admin,kind,metadata)
      values(p_issue_id,btrim(p_message),'{}',false,'comment','{}');
  end if;
  update public.admin_issues set status='open' where id=p_issue_id returning * into result;
  perform public.feedback_mark_read(p_issue_id);
  return result;
end $$;
revoke all on function public.feedback_reopen(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.feedback_reopen(uuid,text) to authenticated;

-- The old administrator and owner policies are permissive (OR). Intersect them
-- with one fence. Simulations can only use the narrowly scoped readers below.
do $$
declare tab text;
begin
  foreach tab in array array['admin_issues','admin_issue_comments','admin_issue_reads',
                             'user_notifications','messages','message_notifications'] loop
    execute format('drop policy if exists simulation_inbox_fence on public.%I', tab);
    execute format('create policy simulation_inbox_fence on public.%I as restrictive for all to authenticated
      using ((select public.impersonation_readonly_v1()) is false)
      with check ((select public.impersonation_readonly_v1()) is false)', tab);
  end loop;
end $$;

drop policy if exists simulation_issue_images_fence on storage.objects;
create policy simulation_issue_images_fence on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'issue-images' or (select public.impersonation_readonly_v1()) is false)
  with check (bucket_id <> 'issue-images' or (select public.impersonation_readonly_v1()) is false);

-- post_market_message already requires a non-hidden parent. Older installations
-- predate this column. Do not expose hidden text through a preview or quote.
alter table public.messages add column if not exists is_hidden boolean not null default false;
drop policy if exists visible_market_posts on public.messages;
create policy visible_market_posts on public.messages as restrictive for select to authenticated using (is_hidden is false);
drop policy if exists visible_market_mentions on public.message_notifications;
create policy visible_market_mentions on public.message_notifications as restrictive for select to authenticated
  using (exists (select from public.messages m where m.id=message_id and m.is_hidden is false));

-- The caller, login, active simulation, target employment and current permission
-- snapshot are all verified inside the same SQL statement as each read.
create or replace function private.impersonation_inbox_identity_v1(
  out actor uuid, out email text, out permissions jsonb
) language plpgsql stable security definer set search_path='' as $$
begin
  actor := public.impersonation_target_v1();
  permissions := private.impersonation_target_context_v1();
  if actor is null or private.unified_allowed(permissions,'business_read') is not true then
    raise exception 'INBOX_DENIED' using errcode='42501';
  end if;
  select lower(nullif(btrim(u.email),'')) into email from auth.users u where u.id=actor;
end $$;
revoke all on function private.impersonation_inbox_identity_v1() from public,anon,authenticated,service_role;

create or replace function public.impersonation_feedback_list_v1()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare owner record;
begin
  select * into owner from private.impersonation_inbox_identity_v1();
  return (
    select coalesce(jsonb_agg(to_jsonb(item) order by item.last_activity_at desc nulls last,
      item.created_at desc,item.id),'[]'::jsonb)
    from (
      select i.id,i.title,i.description,i.status,i.priority,i.category,i.module,i.images,
        i.created_at,i.created_by,i.resolved_at,i.resolved_by,i.reopened_at,i.source,i.context,
        i.last_activity_at,i.last_admin_activity_at,i.last_user_activity_at,r.last_read_at,
        (i.last_admin_activity_at is not null and (r.last_read_at is null or i.last_admin_activity_at>r.last_read_at))
          as has_unread_admin_activity
      from public.admin_issues i
      left join public.admin_issue_reads r on r.issue_id=i.id and r.user_id=owner.actor
      where i.source='user_feedback' and i.user_id=owner.actor
    ) item
  );
end $$;

create or replace function public.impersonation_feedback_thread_v1(p_issue_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare owner record; result jsonb;
begin
  select * into owner from private.impersonation_inbox_identity_v1();
  select jsonb_build_object(
    'last_read_at',r.last_read_at,
    'comments',coalesce((
      select jsonb_agg(to_jsonb(item) order by item.created_at,item.id)
      from (
        select c.id,c.issue_id,c.content,c.images,c.created_by,c.is_admin,c.created_at,c.kind,c.metadata
        from public.admin_issue_comments c where c.issue_id=i.id
      ) item
    ),'[]'::jsonb)
  ) into result
  from public.admin_issues i left join public.admin_issue_reads r on r.issue_id=i.id and r.user_id=owner.actor
  where i.id=p_issue_id and i.source='user_feedback' and i.user_id=owner.actor;
  if not found then raise exception 'FEEDBACK_NOT_FOUND' using errcode='42501'; end if;
  return result;
end $$;

-- The ordinary atomic opener was missing on some installations. Restore it
-- without granting the legacy SECURITY DEFINER acknowledgement any simulation rights.
create or replace function public.feedback_mark_read(p_issue_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid := auth.uid();
begin
  if actor is null or public.impersonation_readonly_v1() is not false
    or (private.is_admin() is not true and not exists (
      select from public.admin_issues i where i.id=p_issue_id and i.source='user_feedback'
        and i.user_id=actor
    )) then raise exception 'FEEDBACK_DENIED' using errcode='42501'; end if;
  insert into public.admin_issue_reads(issue_id,user_id,last_read_at)
    values (p_issue_id,actor,now())
    on conflict (issue_id,user_id) do update
      set last_read_at=greatest(admin_issue_reads.last_read_at,excluded.last_read_at);
end $$;

create or replace function public.feedback_open_thread(p_issue_id uuid)
returns table (read_at timestamptz, comment jsonb, comment_created_at timestamptz)
language plpgsql volatile security invoker set search_path='' as $$
begin
  if public.impersonation_readonly_v1() is not false then
    raise exception 'FEEDBACK_DENIED' using errcode='42501';
  end if;
  perform public.feedback_mark_read(p_issue_id);
  return query
    select r.last_read_at,to_jsonb(item),item.created_at
    from public.admin_issue_reads r left join lateral (
      select c.id,c.issue_id,c.content,c.images,c.created_by,c.is_admin,c.created_at,c.kind,c.metadata
      from public.admin_issue_comments c where c.issue_id=r.issue_id
    ) item on true
    where r.issue_id=p_issue_id and r.user_id=(select auth.uid())
    order by item.created_at,item.id;
end $$;
revoke all on function public.feedback_mark_read(uuid),public.feedback_open_thread(uuid) from public,anon,service_role;
grant execute on function public.feedback_mark_read(uuid),public.feedback_open_thread(uuid) to authenticated;

-- Compute live assignments once, without inserting notifications or changing
-- receipts. A virtual quarter id is deterministic until the owner acknowledges it.
create or replace function private.quarter_notification_preview_v1(p_actor uuid,p_can_submit boolean)
returns table (notice_id uuid, notification_key text, title text, summary text, target_href text,
               quarter_buildings jsonb, available_at timestamptz, pending integer)
language plpgsql stable security definer set search_path='' as $$
declare y int; q int;
begin
  if p_actor is null or p_can_submit is not true then return; end if;
  select max(value::int) filter(where key='current_submission_year'),
    max(value::int) filter(where key='current_submission_quarter'),max(updated_at) into y,q,available_at
    from public.app_settings where key in ('current_submission_year','current_submission_quarter')
      and value ~ '^[0-9]{1,4}$';
  if y is null or q is null or q not between 1 and 4 or private.is_current_submission_period(y,q) is not true then
    return;
  end if;
  with remaining as (
    select distinct b.id,b.name,'stock' as kind
      from public.building_assignments a join public.buildings b on b.id=a.building_id
      where a.user_id=p_actor::text and b.is_active and b.tracking_scope='tracked' and b.project_type='stock'
        and b.quarterly_reporting_enabled
        and not exists(select from public.quarterly_submissions s where s.building_id=b.id
          and s.record_year=y and s.record_quarter=q)
    union all
    select distinct f.id,f.name,'future'
      from public.future_supply_assignments a join public.future_supplies f on f.id=a.future_supply_id
      where a.user_id=p_actor and a.record_year=y and a.record_quarter=q and f.is_entered_market is not true
        and f.quarterly_reporting_enabled
        and not exists(select from public.future_supply_submissions s where s.future_supply_id=f.id
          and s.record_year=y and s.record_quarter=q)
  ), ranked as (
    select *,row_number() over(order by name,kind,id) position from remaining
  )
  select count(*),coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'target_href',
    '/update?buildingId='||id::text||'&kind='||kind) order by position) filter(where position<=3),'[]'::jsonb)
    into pending,quarter_buildings from ranked;
  notification_key:='quarter:'||y||':'||q;
  notice_id:=overlay(overlay(md5(p_actor::text||':'||notification_key) placing '3' from 13 for 1)
    placing '8' from 17 for 1)::uuid;
  available_at:=coalesce(available_at,statement_timestamp());
  title:=concat(y,' Q',q,' 季度填报已开放');
  summary:=case when pending=0 then '本季度已无待交楼宇' else concat('名下还有 ',pending,' 栋楼宇待提交') end;
  target_href:=coalesce(quarter_buildings#>>'{0,target_href}','/update');
  return next;
end $$;

-- Only an explicit receipt may persist a new quarter notification. GET uses the
-- same projection for the owner and for a verified administrator's preview.
create or replace function private.refresh_quarter_notification_v1() returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid := auth.uid();
begin
  if actor is null or public.impersonation_readonly_v1() is not false then
    raise exception 'INBOX_DENIED' using errcode='42501';
  end if;
  insert into public.user_notifications(id,user_id,category,title,summary,target_href,dedupe_key,quarter_buildings,created_at)
    select q.notice_id,actor,'quarter_open',q.title,q.summary,q.target_href,q.notification_key,q.quarter_buildings,q.available_at
    from private.quarter_notification_preview_v1(actor,private.has_unified_permission('business_write')) q
    where q.pending>0
    on conflict(user_id,dedupe_key) do nothing;
end $$;

-- Only the feedback trigger changes. Other producers keep their own routes.
create or replace function private.notify_feedback_v1() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.source='user_feedback' then
    perform public.enqueue_user_notification_v1(r.user_id,'admin_feedback','收到新的用户反馈',left(new.title,160),
      '/admin?section=operations&tab=feedback&issueId='||new.id,'feedback:'||new.id)
    from public.user_roles r where r.role='admin';
  end if;
  return new;
end $$;
revoke all on function private.notify_feedback_v1() from public,anon,authenticated,service_role;
create or replace trigger notify_feedback after insert on public.admin_issues
  for each row execute function private.notify_feedback_v1();

-- The bell and the board must agree after a linked message is removed.
-- The transfer and mention categories share a name, but have distinct keys.
create or replace function private.inbox_visible_v1(n public.user_notifications,p_admin boolean,p_expiry boolean)
returns boolean language sql stable security invoker set search_path='' as $$
  select (p_admin or ((n).category<>'admin_feedback' and (n).source_scope='shared'))
    and ((n).category<>'lease_expiry_assignment' or p_expiry)
    and case when (n).dedupe_key like 'mention:%' then exists (
      select from public.messages m where m.is_hidden is false
        and m.id=case when (n).dedupe_key ~ '^mention:[0-9]{1,18}$' then substring((n).dedupe_key from 9)::bigint end
    ) else true end
$$;
revoke all on function private.inbox_visible_v1(public.user_notifications,boolean,boolean) from public,anon,authenticated,service_role;

create or replace function private.inbox_snapshot_v1(p_actor uuid,p_admin boolean,p_expiry boolean,p_submit boolean)
returns jsonb language sql stable security definer set search_path='' as $$
  with quarter as materialized (
    select * from private.quarter_notification_preview_v1(p_actor,p_submit)
  ), visible as (
    select n.id,n.category,n.title,
      case when n.category='quarter_open' then q.summary else n.summary end as summary,
      case when n.category='quarter_open' then coalesce(q.target_href,'/update')
        -- Resolve older generic links on read, without altering any receipts.
        when n.category='admin_feedback' and n.target_href='/admin?section=operations&tab=feedback'
          and n.dedupe_key ~ '^feedback:[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
          then n.target_href||'&issueId='||substring(n.dedupe_key from 10)
        else n.target_href end as target_href,
      case when n.category='quarter_open' then coalesce(q.quarter_buildings,'[]'::jsonb) else n.quarter_buildings end as quarter_buildings,
      (n.is_read or (n.category='quarter_open' and coalesce(q.pending,0)=0)) as is_read,
      n.read_at,n.created_at
    from public.user_notifications n left join quarter q
      on n.category='quarter_open' and n.dedupe_key=q.notification_key
    where n.user_id=p_actor and private.inbox_visible_v1(n,p_admin,p_expiry)
    union all
    select q.notice_id,'quarter_open',q.title,q.summary,q.target_href,q.quarter_buildings,false,null,q.available_at
      from quarter q where q.pending>0 and not exists(
        select from public.user_notifications n where n.user_id=p_actor and n.dedupe_key=q.notification_key
      )
  )
  select jsonb_build_object(
    'unreadCount',(select count(*) from visible where not is_read),
    'notifications',coalesce((select jsonb_agg(to_jsonb(n) order by n.is_read,n.created_at desc,n.id)
      from (select * from visible order by is_read,created_at desc,id limit 30) n),'[]'::jsonb)
  )
$$;
revoke all on function private.quarter_notification_preview_v1(uuid,boolean),private.refresh_quarter_notification_v1(),
  private.inbox_snapshot_v1(uuid,boolean,boolean,boolean) from public,anon,authenticated,service_role;

create or replace function public.impersonation_user_inbox_v1()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare owner record;
begin
  select * into owner from private.impersonation_inbox_identity_v1();
  return private.inbox_snapshot_v1(owner.actor,
    private.unified_allowed(owner.permissions,'manage'),
    private.unified_allowed(owner.permissions,'lease_expiry'),
    private.unified_allowed(owner.permissions,'business_write'));
end $$;

-- Retain the existing API, access filters, synchronized mention receipts and
-- atomic audit for non-simulated users. A read alone performs no writes.
create or replace function public.user_inbox_v1(p_id uuid default null,p_all boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  admin boolean;
  can_read_expiry boolean;
  changed int:=0;
begin
  if actor is null or public.impersonation_readonly_v1() is not false
    or private.has_unified_permission('business_read') is not true then
    raise exception 'INBOX_DENIED' using errcode='42501';
  end if;
  if p_all and p_id is not null then raise exception 'INVALID_INBOX_ACTION' using errcode='22023'; end if;
  admin:=private.has_unified_permission('manage');
  can_read_expiry:=private.has_unified_permission('lease_expiry');
  if p_all or p_id is not null then
    -- Do not materialize a quarter when acknowledging an unrelated reminder.
    if p_all or not exists(select from public.user_notifications where user_id=actor and id=p_id) then
      perform private.refresh_quarter_notification_v1();
    end if;
    if p_id is not null and not exists(select from public.user_notifications n
      where n.user_id=actor and n.id=p_id and private.inbox_visible_v1(n,admin,can_read_expiry)) then
      raise exception 'NOTIFICATION_NOT_FOUND' using errcode='P0002';
    end if;
    with marked as (
      update public.user_notifications n set is_read=true,read_at=now()
        where n.user_id=actor and not n.is_read and (p_all or n.id=p_id)
          and private.inbox_visible_v1(n,admin,can_read_expiry)
        returning n.dedupe_key
    ), mentions as (
      update public.message_notifications m set read_at=now() from marked
        where m.recipient_user_id=actor and m.read_at is null and marked.dedupe_key='mention:'||m.message_id
    ) select count(*) into changed from marked;
    if changed>0 then
      insert into public.audit_logs(user_id,action_type,module,request_source,target_table,target_id,details)
        values(actor::text,'NOTIFICATIONS_READ','notifications','server_rpc','user_notifications',p_id::text,
          jsonb_build_object('all',p_all,'count',changed));
    end if;
  end if;
  return private.inbox_snapshot_v1(actor,admin,can_read_expiry,private.has_unified_permission('business_write'));
end $$;
revoke all on function public.user_inbox_v1(uuid,boolean) from public,anon,service_role;
grant execute on function public.user_inbox_v1(uuid,boolean) to authenticated;

create or replace function public.impersonation_market_board_v1(p_message_id bigint default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare owner record;
begin
  select * into owner from private.impersonation_inbox_identity_v1();
  return (
    with recent as materialized (
      select id,user_email,user_name,content,created_at,rich_segments,reply_to_id,mention_everyone
      from public.messages where is_hidden is false order by created_at desc,id desc limit 50
    ), linked as (
      select id,user_email,user_name,content,created_at,rich_segments,reply_to_id,mention_everyone
      from public.messages where id=p_message_id and is_hidden is false and not exists(select from recent where id=p_message_id)
    ), parents as (
      select id,user_name,content from public.messages
        where is_hidden is false and id in (select reply_to_id from recent union select reply_to_id from linked)
    )
    select jsonb_build_object(
      'messages',coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at,r.id) from recent r),'[]'::jsonb),
      'parents',coalesce((select jsonb_agg(to_jsonb(p) order by p.id) from parents p),'[]'::jsonb),
      'linkedMessage',(select to_jsonb(l) from linked l),
      'unreadMentions',(select count(*) from public.message_notifications n
        join public.messages m on m.id=n.message_id and m.is_hidden is false
        where n.recipient_user_id=owner.actor and n.read_at is null)
    )
  );
end $$;

revoke all on function public.impersonation_feedback_list_v1(),public.impersonation_feedback_thread_v1(uuid),
  public.impersonation_user_inbox_v1(),public.impersonation_market_board_v1(bigint) from public,anon,service_role;
grant execute on function public.impersonation_feedback_list_v1(),public.impersonation_feedback_thread_v1(uuid),
  public.impersonation_user_inbox_v1(),public.impersonation_market_board_v1(bigint) to authenticated;

notify pgrst, 'reload schema';
commit;
