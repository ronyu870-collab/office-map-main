begin;

-- One version order for the review, phase 0 writer and pending corrections.
create or replace function private.quarterly_review_rows_v1(y int,q int,full_at timestamptz)
returns table(building_id uuid,submission_id uuid,submitted_at timestamptz,operator_id uuid,
  operator_name text,source text,net_rent numeric,pending boolean)
language sql stable set search_path='' as $$
  with latest as (
    select distinct on (s.building_id) s.* from public.quarterly_submissions s
    where s.record_year=y and s.record_quarter=q
    order by s.building_id,s.created_at desc nulls last,s.updated_at desc nulls last,s.id desc
  ), synced as (
    select distinct on (h.building_id) h.building_id,h.submission_id,p.published_at
    from public.quarterly_publish_snapshots p join public.building_metric_change_history h on h.snapshot_id=p.id
    where p.record_year=y and p.record_quarter=q and p.published_at>=full_at
    order by h.building_id,p.published_at desc,p.id desc
  )
  select s.building_id,s.id,s.created_at,coalesce(s.actual_operator_id,s.user_id),
    coalesce(nullif(s.actual_operator_name,''),s.user_name),s.submission_source,s.net_effective_rent,
    full_at is not null and (
      (s.id is distinct from h.submission_id and s.created_at>coalesce(h.published_at,full_at))
      or s.updated_at>coalesce(h.published_at,full_at))
  from latest s left join synced h using(building_id)
$$;
revoke all on function private.quarterly_review_rows_v1(int,int,timestamptz) from public,anon,authenticated,service_role;

create or replace function public.quarterly_publish_status_v1(p_year int,p_quarter int)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform private.require_assignment_admin_v1();
  perform private.foundation_actor_v1(true);
  -- The last full publish/rollback determines state even after many single patches.
  return (
    with events as (
      select id,snapshot_kind,published_by,published_at,building_count,notes
      from public.quarterly_publish_snapshots where record_year=p_year and record_quarter=p_quarter
    ), current_full as (
      select * from events where snapshot_kind<>'single_patch' order by published_at desc,id desc limit 1
    ), active as (select * from current_full where snapshot_kind='full_publish'),
    recent as (select * from events order by published_at desc,id desc limit 20),
    changes as (
      select h.building_id,b.name,h.snapshot_id,h.changed_by,h.changed_at,h.submission_id,
        h.old_values->'vacancy_rate' as old_vacancy,h.new_values->'vacancy_rate' as new_vacancy,
        h.old_values->'net_effective_rent' as old_rent,h.new_values->'net_effective_rent' as new_rent
      from events e join public.building_metric_change_history h on h.snapshot_id=e.id
      left join public.buildings b on b.id=h.building_id order by h.changed_at desc,h.id desc limit 50
    ), revisions as (
      select r.building_id,b.name,r.submission_id,r.submitted_at,r.operator_id,r.operator_name,r.source
      from active a cross join lateral private.quarterly_review_rows_v1(p_year,p_quarter,a.published_at) r
      left join public.buildings b on b.id=r.building_id where r.pending
    )
    select jsonb_build_object('published',exists(select from active),'snapshotId',(select id from active),
      'publishedAt',(select published_at from active),
      'snapshots',coalesce((select jsonb_agg(recent order by published_at desc,id desc) from recent),'[]'),
      'history',coalesce((select jsonb_agg(changes order by changed_at desc) from changes),'[]'),
      'pending',coalesce((select jsonb_agg(revisions order by submitted_at desc,building_id) from revisions),'[]'))
  );
end $$;

-- A single HTTP request commits all selected buildings or none. Each phase 0 RPC
-- still records its own pre-image, change history and mandatory audit within this transaction.
create or replace function public.apply_quarterly_review_v1(p_year int,p_quarter int,p_action text,
  p_snapshot_id uuid default null,p_reason text default null,p_building_ids uuid[] default null,
  p_expected_ids uuid[] default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  active uuid; full_at timestamptz; ids uuid[]; versions uuid[]; valid boolean;
  target uuid; receipts uuid[]:='{}';
begin
  perform private.require_assignment_admin_v1();
  perform private.foundation_actor_v1(true);
  if p_year is null or p_year not between 2000 and 2100 or p_quarter is null or p_quarter not between 1 and 4
     or p_action is null or p_action not in ('publish','rollback','patch_buildings')
    then raise exception 'INVALID_ACTION' using errcode='22023'; end if;
  -- Same interlock as submit_quarterly_batch_v2 and submit_quarterly_admin_override_v1.
  perform pg_advisory_xact_lock(71405,p_year*10+p_quarter);
  lock table public.quarterly_submissions in share mode;
  lock table public.building_metrics in share row exclusive mode;
  select id,published_at into active,full_at from (
    select * from public.quarterly_publish_snapshots where record_year=p_year and record_quarter=p_quarter
      and snapshot_kind<>'single_patch' order by published_at desc,id desc limit 1
  ) last_event where snapshot_kind='full_publish';
  if (p_action='publish')<>(active is null) or (p_action='rollback' and p_snapshot_id is distinct from active)
    then raise exception 'REVIEW_CHANGED' using errcode='40001'; end if;
  if p_action='rollback' then
    receipts:=array[public.rollback_quarterly_publish_v1(active,p_reason)];
  else
    select array_agg(building_id order by building_id),array_agg(submission_id order by submission_id),
      bool_and(net_rent is not null and net_rent>0)
      into ids,versions,valid from private.quarterly_review_rows_v1(p_year,p_quarter,full_at)
      where p_action='publish' or (pending and building_id=any(p_building_ids));
    if ids is null or (p_action='patch_buildings' and cardinality(ids)<>cardinality(p_building_ids))
       or (p_expected_ids is not null and versions is distinct from array(select unnest(p_expected_ids) order by 1))
      then raise exception 'REVIEW_CHANGED' using errcode='40001'; end if;
    if not valid then raise exception 'INVALID_NET_RENT' using errcode='22023'; end if;
    if p_action='publish' then
      receipts:=array[public.publish_quarterly_metrics_v1(p_year,p_quarter,p_reason)];
    else
      foreach target in array ids loop
        receipts:=array_append(receipts,public.patch_published_building_metric_v1(target,p_year,p_quarter,p_reason));
      end loop;
    end if;
  end if;
  return jsonb_build_object('action',p_action,'snapshotIds',receipts);
end $$;

-- Prevent a direct authenticated RPC from bypassing pending, quarter and hard-error checks.
revoke execute on function public.publish_quarterly_metrics_v1(int,int,text),
  public.patch_published_building_metric_v1(uuid,int,int,text),public.rollback_quarterly_publish_v1(uuid,text) from authenticated;
revoke all on function public.quarterly_publish_status_v1(int,int),
  public.apply_quarterly_review_v1(int,int,text,uuid,text,uuid[],uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.quarterly_publish_status_v1(int,int),
  public.apply_quarterly_review_v1(int,int,text,uuid,text,uuid[],uuid[]) to authenticated;
commit;
