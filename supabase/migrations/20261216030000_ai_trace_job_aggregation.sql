begin;

-- The first release kept the service-only table in public. Move its rows and ACLs
-- with the relation. A complete replay can recreate public after the move.
do $$
begin
  if to_regclass('public.ai_trace_runs') is not null then
    if to_regclass('private.ai_trace_runs') is null then
      alter table public.ai_trace_runs set schema private;
    else
      insert into private.ai_trace_runs(id,request_kind,actor_id,actor_name,selected_model,provider,route_tier,
        latency_ms,status,slide_count,failed_slide_count,retry_count,retry_reasons,estimated_usd,created_at)
      select id,request_kind,actor_id,actor_name,selected_model,provider,route_tier,
        latency_ms,status,slide_count,failed_slide_count,retry_count,retry_reasons,estimated_usd,created_at
      from public.ai_trace_runs on conflict (id) do nothing;
      drop table public.ai_trace_runs;
    end if;
  end if;
end $$;

alter table private.ai_trace_runs
  add column if not exists job_id uuid,
  add column if not exists expected_slide_count integer check (expected_slide_count between 0 and 120),
  add column if not exists page_results jsonb not null default '[]' check (jsonb_typeof(page_results)='array');
create index if not exists ai_trace_job_id_idx on private.ai_trace_runs(job_id,actor_id,created_at desc)
  where job_id is not null;
alter table private.ai_trace_runs enable row level security;
revoke all on private.ai_trace_runs from public,anon,authenticated,service_role;

create or replace function public.record_ai_trace_v1(p_run jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into private.ai_trace_runs(id,request_kind,actor_id,actor_name,selected_model,provider,route_tier,
    latency_ms,status,slide_count,failed_slide_count,retry_count,retry_reasons,estimated_usd,created_at,
    job_id,expected_slide_count,page_results)
  select r.id,r.request_kind,r.actor_id,u.full_name,r.selected_model,r.provider,r.route_tier,
    r.latency_ms,r.status,r.slide_count,r.failed_slide_count,r.retry_count,r.retry_reasons,r.estimated_usd,
    coalesce(r.created_at,clock_timestamp()),r.job_id,r.expected_slide_count,coalesce(r.page_results,'[]')
  from jsonb_populate_record(null::private.ai_trace_runs,p_run) r
  left join public.user_roles u on u.user_id=r.actor_id
  on conflict (id) do nothing
$$;
revoke all on function public.record_ai_trace_v1(jsonb) from public,anon,authenticated;
grant execute on function public.record_ai_trace_v1(jsonb) to service_role;

-- Job pages are paged independently of calls. Read all attempts for the selected
-- jobs, including those started before the review window or written out of order.
create or replace function public.admin_ai_trace_review_v1(
  p_days integer,p_status text,p_tag text,p_run_page integer,p_feedback_page integer,p_actor uuid,p_job_page integer
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_assignment_admin_v1();
  if p_days is null or p_days not in (7,30) or p_run_page<0 or p_feedback_page<0 or p_job_page is null or p_job_page not between 0 and 1000000 then
    raise exception 'INVALID_RANGE' using errcode='22023';
  end if;
  return (
    with runs as (
      select * from private.ai_trace_runs where created_at>=now()-make_interval(days=>p_days)
        and (p_actor is null or actor_id=p_actor)
    ), totals as (
      select count(*) as total, count(*) filter(where status='failed') as failures,
        round(avg(latency_ms) filter(where request_kind='qa')) as qa_ms,
        round(avg(latency_ms) filter(where request_kind<>'qa')) as ppt_ms,
        sum(slide_count) as pages, sum((select count(distinct item->>'page_id')
          from jsonb_array_elements(retry_reasons) item where item->>'event'='retry')) as retried
      from runs
    ), jobs as (
      select job_id,actor_id,max(created_at) as finished_at from runs
      where request_kind='ppt_generate' and job_id is not null group by job_id,actor_id
    ), job_runs as (
      select r.* from (
        select * from jobs order by finished_at desc,job_id,actor_id limit 6 offset p_job_page*6
      ) j join private.ai_trace_runs r on r.job_id=j.job_id and r.actor_id=j.actor_id
      where r.request_kind='ppt_generate'
    ), job_times as (
      select job_id,actor_id,(array_agg(actor_name order by created_at desc,id desc))[1] as actor_name,
        (array_agg(status order by created_at desc,id desc))[1] as latest_status,
        max(created_at) as finished_at,max(expected_slide_count) as expected_pages,
        round(extract(epoch from max(created_at) - min(created_at-make_interval(secs=>latency_ms/1000.0)))*1000)::bigint as latency_ms
      from job_runs group by job_id,actor_id
    ), page_attempts as (
      select r.job_id,r.actor_id,r.created_at-make_interval(secs=>r.latency_ms/1000.0) as started_at,
        r.created_at,r.id,coalesce(p.page_token,p.page_number::text) as page_key,p.status,
        count(*) over (partition by r.job_id,r.actor_id,coalesce(p.page_token,p.page_number::text))>1
          or bool_or(p.retried) over (partition by r.job_id,r.actor_id,coalesce(p.page_token,p.page_number::text)) as retried
      from job_runs r cross join lateral jsonb_to_recordset(r.page_results) as p(page_number integer,page_token text,status text,retried boolean)
      where p.status in ('ok','failed') and p.page_number between 1 and 120
    ), final_pages as (
      select distinct on (job_id,actor_id,page_key) job_id,actor_id,page_key,status,retried
      from page_attempts order by job_id,actor_id,page_key,started_at desc,created_at desc,id desc
    ), job_pages as (
      select job_id,actor_id,count(*) as attempted_pages,count(*) filter (where status='ok') as successful_pages,
        count(*) filter (where status='failed') as failed_pages,count(*) filter (where retried) as retried_pages
      from final_pages group by job_id,actor_id
    ), job_metrics as (
      select t.job_id,t.actor_id,t.actor_name,t.finished_at,t.latency_ms,
        greatest(t.expected_pages,coalesce(p.attempted_pages,0)) as slide_count,
        coalesce(p.successful_pages,0) as successful_pages,coalesce(p.failed_pages,0) as failed_pages,
        greatest(t.expected_pages-coalesce(p.attempted_pages,0),0) as remaining_pages,
        round(p.retried_pages::numeric/nullif(p.attempted_pages,0),5) as retry_rate,
        -- A streamed request can deliver all pages before its final authorization or receipt fails.
        case when t.latest_status='failed' and coalesce(p.successful_pages,0)=0 then 'failed'
          when t.latest_status='failed' or coalesce(p.failed_pages,0)>0
            or coalesce(p.attempted_pages,0)<t.expected_pages then 'partial'
          else 'ok' end as status
      from job_times t left join job_pages p using (job_id,actor_id)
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
      'job_total',(select count(*) from jobs),
      'jobs',coalesce((select jsonb_agg(to_jsonb(j) order by finished_at desc,job_id,actor_id) from job_metrics j),'[]'),
      'runs',coalesce((select jsonb_agg(to_jsonb(r)-'page_results' order by created_at desc,id desc) from (
        select * from runs order by created_at desc,id desc limit 6 offset p_run_page*6) r),'[]'),
      'feedback_total',(select count(*) from feedback),
      'feedback',coalesce((select jsonb_agg(to_jsonb(b) order by created_at desc,id desc) from (
        select f.id,f.trace_id,f.question,f.answer_summary,coalesce(f.actor_name,u.full_name) as actor_name,
          f.created_at,f.reason_tag,f.note,f.review_status,f.error_tags,f.review_notes,f.reviewed_by_name,f.reviewed_at,
          r.selected_model,r.latency_ms from feedback f
          left join public.user_roles u on u.user_id=f.actor_id
          left join private.ai_trace_runs r on r.id=f.trace_id and r.actor_id=f.actor_id and r.request_kind='qa'
          order by f.created_at desc,f.id desc limit 5 offset p_feedback_page*5) b),'[]')
    ) from totals
  );
end $$;

-- Keep the previous RPC signature for in-flight requests and a rolling deploy.
create or replace function public.admin_ai_trace_review_v1(
  p_days integer default 7,p_status text default null,p_tag text default null,
  p_run_page integer default 0,p_feedback_page integer default 0,p_actor uuid default null
) returns jsonb language sql stable security invoker set search_path = '' as $$
  select public.admin_ai_trace_review_v1(p_days,p_status,p_tag,p_run_page,p_feedback_page,p_actor,0)
$$;

revoke all on function public.admin_ai_trace_review_v1(integer,text,text,integer,integer,uuid,integer),
  public.admin_ai_trace_review_v1(integer,text,text,integer,integer,uuid) from public,anon,service_role;
grant execute on function public.admin_ai_trace_review_v1(integer,text,text,integer,integer,uuid,integer),
  public.admin_ai_trace_review_v1(integer,text,text,integer,integer,uuid) to authenticated;

commit;
