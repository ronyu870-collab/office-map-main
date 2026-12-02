-- Extend the existing service-only projection while keeping the durable audit and its grants intact.
create or replace function private.ai_operations_project(p_request_id uuid,p_events jsonb) returns void
language plpgsql security definer set search_path='' set statement_timeout='3s' as $$
declare item jsonb; meta jsonb; ev private.ai_query_audit_events; stream private.ai_query_audit_streams; next_state text;
begin
  if jsonb_typeof(p_events) is distinct from 'array' or jsonb_array_length(p_events)>32 then raise exception using errcode='22023',message='invalid projection batch';end if;
  select * into stream from private.ai_query_audit_streams where request_id=p_request_id;
  if not found then raise exception using errcode='22023',message='audit stream absent';end if;
  insert into private.ai_operation_requests(request_id,received_at,updated_at) values(p_request_id,stream.received_at,stream.received_at) on conflict do nothing;
  for item in select value from jsonb_array_elements(p_events) loop
    meta:=item->'metadata';
    if jsonb_typeof(meta) is distinct from 'object' or meta->>'protocol' is distinct from 'ai-operations/1'
      or octet_length(meta::text)>8192
      or exists(select 1 from jsonb_object_keys(meta) k where k not in ('protocol','kind','type','testing','commitSha','requestedMode','sourceRequestId','modelHttpStatus','finishReason','deliveryState','recoveryState','budgetRejection','failureCode','mode','configurationVersion','route','taskType','status','phase','tool','tools','durationMs','formalResult','recoveryRequested','recoveryCompleted','paidModelCalls','filesRequested','filesCompleted','toolCalls','reusedTools','attempt','provider','model','purpose','fallback','attemptState','errorCode','errorCategory','usageStatus','inputTokens','outputTokens','cachedInputTokens','reasoningTokens','reservationTokens','chargedTokens','estimateUsd','messageBytes','toolBytes','opaqueBytes','systemBytes','observationBytes'))
      then raise exception using errcode='22023',message='invalid projection metadata';end if;
    select * into ev from private.ai_query_audit_events where event_id=(item->>'eventId')::uuid and request_id=p_request_id and kind=meta->>'kind';
    if not found then raise exception using errcode='22023',message='audit event absent';end if;
    insert into private.ai_operation_events(event_id,request_id,sequence,at,metadata)
      values(ev.event_id,p_request_id,ev.sequence,ev.occurred_at,meta) on conflict do nothing;
    -- Out-of-order delivery never regresses the visible request lifecycle.
    next_state:=case when meta->>'kind'='succeeded' then coalesce(meta->>'status',case when (select metadata->>'formalResult' from private.ai_operation_requests where request_id=p_request_id)='true' then 'completed' else 'unknown' end)
      when meta->>'kind'='denied' then coalesce(meta->>'status','denied')
      when meta->>'kind' in ('failed','cancelled') then meta->>'kind'
      when meta->>'kind'='correction' then coalesce(meta->>'status','unknown')
      when meta->>'kind'='received' then 'received'
      when meta->>'status' in ('partial','completed') then meta->>'status'
      when meta->>'kind' in ('running','tool_started','tool_finished','accounting') then 'running' else null end;
    update private.ai_operation_requests set updated_at=greatest(updated_at,ev.occurred_at),last_sequence=ev.sequence,
      state=coalesce(next_state,state),
      metadata=metadata|| (meta-array['protocol','kind','type','attempt','provider','model','purpose','fallback','attemptState','modelHttpStatus','finishReason','usageStatus','inputTokens','outputTokens','cachedInputTokens','reasoningTokens','reservationTokens','chargedTokens','estimateUsd','messageBytes','toolBytes','opaqueBytes','systemBytes','observationBytes'] - case when meta->>'type'='summary' then '{}'::text[] else array['durationMs'] end)
      where request_id=p_request_id and last_sequence<ev.sequence;
  end loop;
end $$;
-- The endpoint name lets the application detect the expanded whitelist
-- before a durable event is written. Older PostgREST schemas use the v1 writer.
create function public.ai_query_audit_append_operational_v2(
  p_request_id uuid,p_event_id uuid,p_kind text,p_payload_digest text,p_cipher jsonb,p_metadata jsonb
) returns jsonb
language sql security invoker set search_path='' as $$select private.ai_query_audit_append_operational($1,$2,$3,$4,$5,$6)$$;
revoke all on function public.ai_query_audit_append_operational_v2(uuid,uuid,text,text,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.ai_query_audit_append_operational_v2(uuid,uuid,text,text,jsonb,jsonb) to service_role;
