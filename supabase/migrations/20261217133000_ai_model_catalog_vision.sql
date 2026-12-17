begin;

create or replace function private.ai_control_admin(p_actor uuid,p_session uuid,p_action text,p_input jsonb) returns jsonb
language plpgsql security definer set search_path='' set statement_timeout='6s' as $$
declare caps text[]; needed text; reason text; old jsonb; after_value jsonb; model private.ai_model_catalog; test private.ai_model_tests;
 target uuid; tab text; columns text; assignments text; domain text; expected uuid; s private.ai_control_state; selected_id text; policy jsonb;
begin
 caps:=private.ai_management_authority(p_actor,p_session);
 needed:=case when p_action in ('registry','diagnostics','evaluations','evaluation_save') then 'operations:read'
  when p_action in ('catalog','inherit','approve') then 'models:write'
  when p_action in ('test_start','test_check','test_finish') then 'tests:run'
  when p_action in ('grants','grant') then 'grants:write'
  when p_action in ('alert_rule','alert_action') then 'emergency:write'
  when p_action='global' then 'emergency:write' else null end;
 if needed is null or caps is null or not (needed=any(caps) or p_action in ('registry','evaluations','evaluation_save') and ('models:write'=any(caps) or 'tests:run'=any(caps))) then return jsonb_build_object('allowed',false);end if;
 if p_action='evaluations' then
  return jsonb_build_object('allowed',true,'runs',coalesce((select jsonb_agg(to_jsonb(x)) from(select id,created_at,configuration_version,summary from private.ai_offline_evaluations order by created_at desc limit 100)x),'[]'));
 elsif p_action='evaluation_save' then
  if p_input->'summary'->>'suiteVersion'<>'ai6-control-1' or p_input->'summary'->>'scope'<>'synthetic_offline_only' or p_input->'summary'->>'paidCalls'<>'0' or jsonb_array_length(p_input->'summary'->'results')>30 then raise exception using errcode='22023',message='invalid registered evaluation';end if;
  insert into private.ai_offline_evaluations(actor_id,session_id,configuration_version,summary) values(p_actor,p_session,(p_input->>'configurationVersion')::uuid,p_input->'summary') returning to_jsonb(ai_offline_evaluations.*) into after_value;
  return jsonb_build_object('allowed',true,'run',after_value);
 elsif p_action='registry' then
  return jsonb_build_object('allowed',true,'models',coalesce((select jsonb_agg(to_jsonb(c) order by id) from private.ai_model_catalog c),'[]'),
   'tests',coalesce((select jsonb_agg(to_jsonb(t)) from(select id,model_id,catalog_revision,kind,state,started_at,finished_at,summary from private.ai_model_tests order by started_at desc limit 100)t),'[]'));
 elsif p_action='diagnostics' then
  perform private.ai_alert_evaluate();
  return jsonb_build_object('allowed',true,'asOf',clock_timestamp(),
   'rules',coalesce((select jsonb_agg(to_jsonb(r) order by id) from private.ai_alert_rules r),'[]'),
   'alerts',coalesce((select jsonb_agg(to_jsonb(a) order by last_at desc) from private.ai_alerts a),'[]'),
   'toolsHealth',coalesce((select jsonb_agg(to_jsonb(x)) from(select tool->>'name' name,count(*) calls,count(*) filter(where tool->>'status'='limited') failures,
     max(e.at) filter(where tool->>'status'='ready') last_success,max(e.at) filter(where tool->>'status'='limited') last_failure
     from private.ai_operation_events e cross join lateral jsonb_array_elements(coalesce(e.metadata->'tools','[]')) tool
     where e.at>clock_timestamp()-interval '24 hours' and e.metadata->>'type'='summary' group by 1 order by 1 limit 80)x),'[]'),
   'errors',coalesce((select jsonb_agg(to_jsonb(x)) from(select metadata->>'errorCode' code,metadata->>'provider' provider,metadata->>'model' model,metadata->>'tool' tool,metadata->>'phase' phase,
     count(distinct request_id) requests,min(at) first_at,max(at) last_at from private.ai_operation_events where at>clock_timestamp()-interval '24 hours' and metadata ? 'errorCode' group by 1,2,3,4,5 order by count(distinct request_id) desc limit 100)x),'[]'));
 elsif p_action='grants' then
  if length(coalesce(p_input->>'search',''))>100 then raise exception using errcode='22023',message='invalid search';end if;
  return jsonb_build_object('allowed',true,'users',coalesce((select jsonb_agg(to_jsonb(x)) from (
   select u.id,left(coalesce(u.raw_user_meta_data->>'name',u.raw_user_meta_data->>'full_name',''),120) name,r.role,
    to_jsonb(m) management,to_jsonb(q) query,to_jsonb(ar) audit_read,to_jsonb(ae) audit_export,to_jsonb(l) lease,to_jsonb(b) business,to_jsonb(k) knowledge
   from auth.users u join public.user_roles r on r.user_id=u.id
   left join private.ai_management_grants m on m.user_id=u.id left join private.ai_query_grants q on q.user_id=u.id
   left join private.ai_audit_read_grants ar on ar.user_id=u.id left join private.ai_audit_export_grants ae on ae.user_id=u.id
   left join private.ai_lease_research_grants l on l.user_id=u.id left join private.ai_business_research_grants b on b.user_id=u.id
   left join private.ai_knowledge_grants k on k.user_id=u.id
   where u.deleted_at is null and (p_input->>'beforeId' is null or u.id>(p_input->>'beforeId')::uuid)
    and (coalesce(p_input->>'search','')='' or u.id::text=p_input->>'search' or position(lower(p_input->>'search') in lower(coalesce(u.raw_user_meta_data->>'name',u.raw_user_meta_data->>'full_name','')))>0)
   order by u.id limit 26)x),'[]'));
 end if;
 reason:=p_input->>'reason';
 if p_action not in ('test_check','test_finish') and (reason is null or length(btrim(reason)) not between 1 and 500) then raise exception using errcode='22023',message='reason required';end if;
 if p_action in ('catalog','inherit','approve') then
  selected_id:=coalesce(p_input->'definition'->>'id',p_input->>'modelId');
  if selected_id is null or selected_id !~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$' then raise exception using errcode='22023',message='invalid model';end if;
  -- Publication and registry updates share the same lock order.
  select * into s from private.ai_control_state where singleton for update;
  select * into model from private.ai_model_catalog where id=selected_id for update;
  old:=to_jsonb(model);
  expected:=(p_input->>'expectedRevision')::uuid;
  if p_action<>'inherit' and model.revision is distinct from expected then return jsonb_build_object('allowed',true,'conflict',true);end if;
  if p_action='approve' then
   if model.id is null or exists(select 1 from unnest(array['connection','structured','tools','stream']) k where not exists(select 1 from private.ai_model_tests t where t.model_id=model.id and t.catalog_revision=model.revision and t.kind=k and t.state='passed')) then return jsonb_build_object('allowed',false);end if;
   after_value:=model.definition||jsonb_build_object('verification','verified','verifiedAt',clock_timestamp());
  else
   after_value:=p_input->'definition';
   if jsonb_typeof(after_value) is distinct from 'object' or octet_length(after_value::text)>4096
    or exists(select 1 from jsonb_object_keys(after_value) k where k not in ('id','provider','model','name','enabled','verification','verifiedAt','tools','structured','streaming','reasoning','continuation','vision','contextLimit','outputLimit','inputRate','cachedInputRate','outputRate','currency','priceSource','priceDate'))
    or (after_value ? 'vision' and jsonb_typeof(after_value->'vision') is distinct from 'boolean')
    or after_value->>'id' is distinct from selected_id or after_value->>'provider' not in ('deepseek','openai') then raise exception using errcode='22023',message='invalid candidate';end if;
   if p_action='inherit' and model.id is not null then return jsonb_build_object('allowed',true,'conflict',true);end if;
   after_value:=after_value||jsonb_build_object('verification',case p_action when 'inherit' then 'environment_legacy' else 'unverified' end,'verifiedAt',null);
  end if;
  if model.id is null and (select count(*) from private.ai_model_catalog)>=100 then raise exception using errcode='22023',message='catalog full';end if;
  insert into private.ai_model_catalog(id,definition) values(selected_id,after_value) on conflict(id) do update set definition=excluded.definition,revision=gen_random_uuid(),updated_at=clock_timestamp();
  select to_jsonb(c) into after_value from private.ai_model_catalog c where id=selected_id;
 elsif p_action in ('test_start','test_check','test_finish') then
  target:=(p_input->>'requestId')::uuid;
  if p_action='test_start' then
   select * into s from private.ai_control_state where singleton for share;
   if s.paused or not exists(select 1 from private.ai_query_control where enabled) then return jsonb_build_object('allowed',false);end if;
   select * into model from private.ai_model_catalog where id=p_input->>'modelId' for share;
   if model.id is null or model.revision is distinct from (p_input->>'expectedRevision')::uuid or model.definition->>'enabled'<>'true' or model.id=any(s.disabled_models) or model.definition->>'model'=any(s.disabled_models) or model.definition->>'provider'=any(s.disabled_providers) then return jsonb_build_object('allowed',false);end if;
   if exists(select 1 from private.ai_model_tests where actor_id=p_actor and started_at>clock_timestamp()-interval '1 minute') then return jsonb_build_object('allowed',false);end if;
   insert into private.ai_model_tests(id,model_id,catalog_revision,actor_id,session_id,kind,max_usd) values(target,model.id,model.revision,p_actor,p_session,p_input->>'kind',(p_input->>'maxUsd')::numeric) returning * into test;
  else
   select * into test from private.ai_model_tests where id=target and actor_id=p_actor and session_id=p_session for update;
   if not found then return jsonb_build_object('allowed',false);end if;
   select * into model from private.ai_model_catalog where id=test.model_id for share;
   if model.revision<>test.catalog_revision then return jsonb_build_object('allowed',false);end if;
  end if;
  if p_action='test_finish' then
   if test.state<>'running' then return jsonb_build_object('allowed',false);end if;
   if p_input->>'state' not in ('passed','failed') or octet_length((p_input->'summary')::text)>4096 then raise exception using errcode='22023',message='invalid test result';end if;
   update private.ai_model_tests set state=p_input->>'state',finished_at=clock_timestamp(),summary=p_input->'summary' where id=target;
  else
   select * into s from private.ai_control_state where singleton for share;
   if test.state<>'running' or test.started_at<clock_timestamp()-interval '2 minutes' or s.paused or model.definition->>'enabled'<>'true'
    or model.definition->>'provider'=any(s.disabled_providers) or model.id=any(s.disabled_models) or model.definition->>'model'=any(s.disabled_models)
    or not exists(select 1 from private.ai_query_control where enabled) then return jsonb_build_object('allowed',false);end if;
   if p_action='test_check' then return jsonb_build_object('allowed',true,'model',model.definition,'test',to_jsonb(test));end if;
  end if;
  after_value:=jsonb_build_object('testId',target,'state',p_input->>'state');
 elsif p_action='grant' then
  target:=(p_input->>'targetId')::uuid;domain:=p_input->>'domain';policy:=p_input->'policy';
  if target=p_actor or not exists(select 1 from auth.users u join public.user_roles r on r.user_id=u.id where u.id=target and r.role='admin' and u.deleted_at is null and (u.banned_until is null or u.banned_until<clock_timestamp())) then return jsonb_build_object('allowed',false);end if;
  tab:=case domain when 'management' then 'ai_management_grants' when 'query' then 'ai_query_grants' when 'audit_read' then 'ai_audit_read_grants' when 'audit_export' then 'ai_audit_export_grants' when 'lease' then 'ai_lease_research_grants' when 'business' then 'ai_business_research_grants' when 'knowledge' then 'ai_knowledge_grants' else null end;
  columns:=case domain when 'management' then 'capabilities,valid_until' when 'query' then 'enabled,valid_until,capabilities,fields,all_submarkets,submarkets,all_buildings,building_ids'
   when 'audit_read' then 'valid_until' when 'audit_export' then 'enabled,valid_until' when 'lease' then 'enabled,valid_until,sources,allow_details,allow_financials,allow_export,min_group_size,all_submarkets,submarkets,all_buildings,building_ids'
   when 'business' then 'enabled,valid_until,modules,profile_fields,allow_submissions,allow_export,all_submarkets,submarkets,all_buildings,building_ids' when 'knowledge' then 'enabled,valid_until,document_ids,allow_public_search' end;
  if tab is null or jsonb_typeof(policy) is distinct from 'object' or exists(select 1 from jsonb_object_keys(policy) k where not k=any(string_to_array(columns,','))) then raise exception using errcode='22023',message='invalid grant';end if;
  -- Serialize a newly created target policy as well as existing revisions.
  perform pg_advisory_xact_lock(hashtextextended(tab||target::text,0));
  execute format('select to_jsonb(g) from private.%I g where user_id=$1 for update',tab) into old using target;
  expected:=(p_input->>'expectedRevision')::uuid;
  if coalesce((old->>'revision')::uuid,case when old is not null then md5(old::text)::uuid else null end) is distinct from expected then return jsonb_build_object('allowed',true,'conflict',true);end if;
  policy:=policy||jsonb_build_object('user_id',target,'revision',gen_random_uuid(),case domain when 'management' then 'reason' when 'audit_read' then 'grant_reference' when 'audit_export' then 'grant_reference' else 'change_reference' end,reason);
  select string_agg(format('%I=excluded.%I',c,c),',') into assignments from jsonb_object_keys(policy) c where c<>'user_id';
  execute format('insert into private.%I select (jsonb_populate_record(null::private.%I,$1)).* on conflict(user_id) do update set %s returning to_jsonb(%I.*)',tab,tab,assignments,tab) into after_value using policy;
 elsif p_action='global' then
  select to_jsonb(c) into old from private.ai_query_control c where singleton for update;
  if (old->>'revision')::uuid is distinct from (p_input->>'expectedRevision')::uuid then return jsonb_build_object('allowed',true,'conflict',true);end if;
  update private.ai_query_control set enabled=(p_input->>'enabled')::boolean,change_reference=reason where singleton returning to_jsonb(ai_query_control.*) into after_value;
 elsif p_action='alert_rule' then
  selected_id:=p_input->'rule'->>'id';
  if selected_id !~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$' or (select count(*) from private.ai_alert_rules)>=30 and not exists(select 1 from private.ai_alert_rules where id=selected_id) then raise exception using errcode='22023',message='invalid alert rule';end if;
  perform pg_advisory_xact_lock(hashtextextended('alert:'||selected_id,0));
  select to_jsonb(r) into old from private.ai_alert_rules r where id=selected_id for update;
  if (old->>'revision')::uuid is distinct from (p_input->>'expectedRevision')::uuid then return jsonb_build_object('allowed',true,'conflict',true);end if;
  insert into private.ai_alert_rules(id,definition) values(selected_id,p_input->'rule') on conflict(id) do update set definition=excluded.definition,revision=gen_random_uuid() returning to_jsonb(ai_alert_rules.*) into after_value;
 elsif p_action='alert_action' then
  select to_jsonb(a) into old from private.ai_alerts a where id=(p_input->>'alertId')::uuid for update;
  if old is null then return jsonb_build_object('allowed',false);end if;
  if p_input->>'state' not in ('acknowledged','closed','silenced') or p_input->>'state'='silenced' and ((p_input->>'until')::timestamptz is null or (p_input->>'until')::timestamptz not between clock_timestamp() and clock_timestamp()+interval '7 days') then raise exception using errcode='22023',message='invalid alert action';end if;
  update private.ai_alerts set state=p_input->>'state',silenced_until=(p_input->>'until')::timestamptz where id=(p_input->>'alertId')::uuid returning to_jsonb(ai_alerts.*) into after_value;
 end if;
 insert into private.ai_management_events(actor_id,session_id,action,reason,before_state,after_state) values(p_actor,p_session,p_action,coalesce(reason,'fixed protocol completion'),old,after_value);
 return jsonb_build_object('allowed',true,'result',after_value);
end $$;

commit;
