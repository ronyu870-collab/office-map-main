begin;

-- Terminal audit events are immutable. No encrypted content, actor, building or conversation reaches the worker.
create index ai_audit_terminal_day on private.ai_query_audit_events(occurred_at)
  where kind in ('succeeded','failed','denied','cancelled');

create table private.ai_ops_daily_deliveries (
  report_day date not null,
  destination text not null check (destination ~ '^[0-9a-f]{64}$'),
  observation_id uuid not null default gen_random_uuid(),
  snapshot jsonb not null,
  captured_at timestamptz not null default clock_timestamp(),
  lease_owner uuid,
  lease_until timestamptz,
  delivered_at timestamptz,
  primary key (report_day, destination)
);
alter table private.ai_ops_daily_deliveries enable row level security;
revoke all on private.ai_ops_daily_deliveries from public, anon, authenticated, service_role;

create function public.ai_ops_daily_delivery(p_day date, p_destination text, p_attempt uuid, p_action text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  receipt private.ai_ops_daily_deliveries;
  start_at timestamptz := p_day::timestamp at time zone 'Asia/Shanghai';
  end_at timestamptz := (p_day+1)::timestamp at time zone 'Asia/Shanghai';
begin
  if p_day is null or not isfinite(p_day) or p_day >= (clock_timestamp() at time zone 'Asia/Shanghai')::date
    or p_destination is null or p_destination !~ '^[0-9a-f]{64}$'
    or p_attempt is null or p_action is null or p_action not in ('claim','ack','release') then
    raise exception 'INVALID_DAILY_DELIVERY' using errcode='22023';
  end if;
  if p_action='claim' and not exists (select 1 from private.ai_ops_daily_deliveries where report_day=p_day and destination=p_destination) then
    insert into private.ai_ops_daily_deliveries(report_day,destination,snapshot)
    select p_day,p_destination,jsonb_build_object(
      'succeeded',count(*) filter (where e.kind='succeeded'),'failed',count(*) filter (where e.kind='failed'),
      'denied',count(*) filter (where e.kind='denied'),'cancelled',count(*) filter (where e.kind='cancelled'),
      'meanDurationMs',round(avg(greatest(0,extract(epoch from (e.occurred_at-s.received_at))*1000)))
    ) from private.ai_query_audit_events e join private.ai_query_audit_streams s using(request_id)
      where e.kind in ('succeeded','failed','denied','cancelled') and e.occurred_at>=start_at and e.occurred_at<end_at
    on conflict (report_day,destination) do nothing;
  end if;
  select * into strict receipt from private.ai_ops_daily_deliveries where report_day=p_day and destination=p_destination for update;
  if receipt.delivered_at is not null then return jsonb_build_object('state','delivered'); end if;
  if p_action='claim' then
    if receipt.lease_owner is distinct from p_attempt and receipt.lease_until>clock_timestamp() then
      return jsonb_build_object('state','busy');
    end if;
    update private.ai_ops_daily_deliveries set lease_owner=p_attempt,lease_until=clock_timestamp()+interval '30 seconds'
      where report_day=p_day and destination=p_destination;
    return jsonb_build_object('state','claimed','id',receipt.observation_id,'capturedAt',receipt.captured_at,'counts',receipt.snapshot);
  end if;
  if receipt.lease_owner is distinct from p_attempt then return jsonb_build_object('state','busy'); end if;
  update private.ai_ops_daily_deliveries set lease_owner=null,lease_until=null,
    delivered_at=case when p_action='ack' then clock_timestamp() end where report_day=p_day and destination=p_destination;
  return jsonb_build_object('state',case when p_action='ack' then 'delivered' else 'released' end);
end $$;
revoke all on function public.ai_ops_daily_delivery(date,text,uuid,text) from public,anon,authenticated;
grant execute on function public.ai_ops_daily_delivery(date,text,uuid,text) to service_role;
commit;
