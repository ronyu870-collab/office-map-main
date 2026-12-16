begin;

-- No browser receives table grants. Only the server can record an owned turn.
create table if not exists public.ai_trace_runs (
  id uuid primary key,
  request_kind text not null check (request_kind in ('qa','ppt_generate','ppt_refine')),
  actor_id uuid not null,
  actor_name text,
  selected_model text,
  provider text,
  route_tier text,
  latency_ms integer not null check (latency_ms >= 0),
  status text not null check (status in ('ok','partial','failed')),
  slide_count integer not null default 0 check (slide_count >= 0),
  failed_slide_count integer not null default 0 check (failed_slide_count between 0 and slide_count),
  retry_count integer not null default 0 check (retry_count >= 0),
  retry_reasons jsonb not null default '[]' check (jsonb_typeof(retry_reasons)='array'),
  estimated_usd numeric check (estimated_usd >= 0),
  created_at timestamptz not null default now()
);
create index if not exists ai_trace_recent on public.ai_trace_runs(created_at desc, id desc);
alter table public.ai_trace_runs enable row level security;
revoke all on public.ai_trace_runs from public,anon,authenticated,service_role;

alter table private.ai_turn_feedback
  add column if not exists trace_id uuid,
  add column if not exists actor_name text,
  add column if not exists question text,
  add column if not exists answer_summary text,
  add column if not exists review_status text not null default 'pending'
    check (review_status in ('pending','kb_added','data_fixed','closed')),
  add column if not exists error_tags text[] not null default '{}',
  add column if not exists review_notes text,
  add column if not exists reviewed_by uuid,
  add column if not exists reviewed_by_name text,
  add column if not exists reviewed_at timestamptz;
create index if not exists ai_feedback_recent on private.ai_turn_feedback(created_at desc,id desc) where rating='needs_fix';
alter table private.ai_turn_feedback enable row level security;
revoke all on private.ai_turn_feedback from public,anon,authenticated,service_role;

create or replace function public.record_ai_trace_v1(p_run jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.ai_trace_runs(id,request_kind,actor_id,actor_name,selected_model,provider,route_tier,
    latency_ms,status,slide_count,failed_slide_count,retry_count,retry_reasons,estimated_usd)
  select r.id,r.request_kind,r.actor_id,u.full_name,r.selected_model,r.provider,r.route_tier,
    r.latency_ms,r.status,r.slide_count,r.failed_slide_count,r.retry_count,r.retry_reasons,r.estimated_usd
  from jsonb_populate_record(null::public.ai_trace_runs,p_run) r
  left join public.user_roles u on u.user_id=r.actor_id
  on conflict (id) do nothing
$$;
revoke all on function public.record_ai_trace_v1(jsonb) from public,anon,authenticated;
grant execute on function public.record_ai_trace_v1(jsonb) to service_role;

-- Both feedback RPCs update these columns, including repeated votes with identical content.
-- Administrative reviews update other columns and never trigger a requeue.
create or replace function private.requeue_ai_feedback_v1() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.rating='needs_fix' then
    new.review_status:='pending';
    new.error_tags:='{}';
    new.review_notes:=null;
    new.reviewed_by:=null;
    new.reviewed_by_name:=null;
    new.reviewed_at:=null;
    new.created_at:=clock_timestamp();
  end if;
  return new;
end $$;
revoke all on function private.requeue_ai_feedback_v1() from public,anon,authenticated,service_role;
create or replace trigger requeue_ai_feedback before update of rating,reason_tag,note on private.ai_turn_feedback
  for each row execute function private.requeue_ai_feedback_v1();

-- Keep the 6-argument service RPC for in-flight callers during rolling deployment.
-- Trace capture is best effort. Its absence must never prevent a vote.
create or replace function public.save_ai_turn_feedback(
  p_actor uuid,p_conversation uuid,p_message text,p_rating text,p_reason text,p_note text,
  p_trace_id uuid,p_question text,p_answer_summary text
) returns boolean language sql security definer set search_path = '' as $$
  with saved as (
    insert into private.ai_turn_feedback as f(actor_id,conversation_id,message_id,rating,reason_tag,note,
      trace_id,question,answer_summary,actor_name)
    values(p_actor,p_conversation,p_message,p_rating,p_reason,nullif(left(p_note,280),''),
      p_trace_id,case when p_rating='needs_fix' then p_question end,
      case when p_rating='needs_fix' then left(p_answer_summary,600) end,
      (select full_name from public.user_roles where user_id=p_actor))
    on conflict (actor_id,message_id) do update set
      rating=excluded.rating,reason_tag=excluded.reason_tag,note=excluded.note,trace_id=excluded.trace_id,
      question=excluded.question,answer_summary=excluded.answer_summary,
      created_at=case when f.rating<>excluded.rating then now() else f.created_at end
    where f.conversation_id=excluded.conversation_id
    returning id
  ) select exists(select 1 from saved)
$$;
revoke all on function public.save_ai_turn_feedback(uuid,uuid,text,text,text,text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.save_ai_turn_feedback(uuid,uuid,text,text,text,text,uuid,text,text) to service_role;

create or replace function public.admin_ai_trace_review_v1(
  p_days integer default 7,p_status text default null,p_tag text default null,
  p_run_page integer default 0,p_feedback_page integer default 0,p_actor uuid default null
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_assignment_admin_v1();
  if p_days is null or p_days not in (7,30) or p_run_page<0 or p_feedback_page<0 then
    raise exception 'INVALID_RANGE' using errcode='22023';
  end if;
  return (
    with runs as (
      select * from public.ai_trace_runs where created_at>=now()-make_interval(days=>p_days)
        and (p_actor is null or actor_id=p_actor)
    ), totals as (
      select count(*) as total, count(*) filter(where status='failed') as failures,
        round(avg(latency_ms) filter(where request_kind='qa')) as qa_ms,
        round(avg(latency_ms) filter(where request_kind<>'qa')) as ppt_ms,
        sum(slide_count) as pages, sum((select count(distinct item->>'page_id')
          from jsonb_array_elements(retry_reasons) item where item->>'event'='retry')) as retried
      from runs
    ), feedback as (
      select f.* from private.ai_turn_feedback f where rating='needs_fix'
        and (p_status is null or review_status=p_status) and (p_tag is null or p_tag=any(error_tags))
        and (p_actor is null or actor_id=p_actor)
    )
    select jsonb_build_object(
      'summary',jsonb_build_object('total',total,'qa_ms',qa_ms,'ppt_ms',ppt_ms,
        'failure_rate',round(failures::numeric/nullif(total,0),5),
        'retry_rate',round(retried::numeric/nullif(pages,0),5),
        'models',coalesce((select jsonb_agg(to_jsonb(m) order by calls desc,selected_model)
          from (select selected_model,count(*) as calls from runs group by selected_model) m),'[]')),
      'runs',coalesce((select jsonb_agg(to_jsonb(r) order by created_at desc,id desc) from (
        select * from runs order by created_at desc,id desc limit 6 offset p_run_page*6) r),'[]'),
      'feedback_total',(select count(*) from feedback),
      'feedback',coalesce((select jsonb_agg(to_jsonb(b) order by created_at desc,id desc) from (
        select f.id,f.trace_id,f.question,f.answer_summary,coalesce(f.actor_name,u.full_name) as actor_name,
          f.created_at,f.reason_tag,f.note,f.review_status,f.error_tags,f.review_notes,f.reviewed_by_name,f.reviewed_at,
          r.selected_model,r.latency_ms from feedback f
          left join public.user_roles u on u.user_id=f.actor_id
          left join public.ai_trace_runs r on r.id=f.trace_id and r.actor_id=f.actor_id and r.request_kind='qa'
          order by f.created_at desc,f.id desc limit 5 offset p_feedback_page*5) b),'[]')
    ) from totals
  );
end $$;

create or replace function public.admin_update_ai_feedback_v1(p_id uuid,p_status text,p_tags text[],p_notes text,
  p_expected_at timestamptz default null,p_check_version boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare prior private.ai_turn_feedback; changed private.ai_turn_feedback;
begin
  perform private.require_assignment_admin_v1();
  if p_status is null or p_status not in ('pending','kb_added','data_fixed','closed')
    or p_tags is null or cardinality(p_tags)>5 or array_position(p_tags,null) is not null
    or not p_tags <@ array['知识库缺漏','数据口径偏差','图表/排版异常','回答跑偏/空话','生成超时/失败']
    or length(p_notes)>2000 then raise exception 'INVALID_REVIEW' using errcode='22023'; end if;
  select * into prior from private.ai_turn_feedback where id=p_id and rating='needs_fix' for update;
  if not found then raise exception 'NOT_FOUND' using errcode='P0002'; end if;
  if p_check_version and prior.reviewed_at is distinct from p_expected_at then
    raise exception 'STALE_REVIEW' using errcode='40001';
  end if;
  update private.ai_turn_feedback set review_status=p_status,error_tags=p_tags,review_notes=nullif(trim(p_notes),''),
    reviewed_by=auth.uid(),reviewed_by_name=(select full_name from public.user_roles where user_id=auth.uid()),
    reviewed_at=clock_timestamp() where id=p_id returning * into changed;
  insert into public.audit_logs(user_id,action_type,module,request_source,target_table,target_id,details)
    values(auth.uid()::text,'AI_FEEDBACK_REVIEW_UPDATE','ai','server','ai_turn_feedback',p_id::text,
      jsonb_build_object('from',prior.review_status,'to',changed.review_status,'tags',changed.error_tags,
        'notes_changed',prior.review_notes is distinct from changed.review_notes,'trace_id',changed.trace_id));
  return jsonb_build_object('id',p_id,'review_status',changed.review_status,'reviewed_at',changed.reviewed_at);
end $$;
revoke all on function public.admin_ai_trace_review_v1(integer,text,text,integer,integer,uuid),
  public.admin_update_ai_feedback_v1(uuid,text,text[],text,timestamptz,boolean) from public,anon,service_role;
grant execute on function public.admin_ai_trace_review_v1(integer,text,text,integer,integer,uuid),
  public.admin_update_ai_feedback_v1(uuid,text,text[],text,timestamptz,boolean) to authenticated;
commit;
