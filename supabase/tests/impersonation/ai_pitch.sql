-- Rollback-only regression. An offline editor has no usable employee login.
begin;
insert into auth.users(id,email) values
  ('13450000-0000-4000-8000-000000000001','history-operator@example.invalid'),
  ('13450000-0000-4000-8000-000000000002','history-editor@example.invalid'),
  ('13450000-0000-4000-8000-000000000003','history-viewer@example.invalid');
insert into auth.sessions(id,user_id) values
  ('13450000-0000-4000-8000-000000000010','13450000-0000-4000-8000-000000000001');
insert into public.user_roles(user_id,role,session_id,chinese_name) values
  ('13450000-0000-4000-8000-000000000001','admin','13450000-0000-4000-8000-000000000011','操作员'),
  ('13450000-0000-4000-8000-000000000002','editor',null,'合成顾问'),
  ('13450000-0000-4000-8000-000000000003','viewer',null,'只读员工')
  on conflict(user_id) do update set role=excluded.role,session_id=excluded.session_id,chinese_name=excluded.chinese_name;
set local request.jwt.claims='{"sub":"13450000-0000-4000-8000-000000000001","session_id":"13450000-0000-4000-8000-000000000010","role":"authenticated"}';
reset role;
update public.user_roles set phone='13000000000' where user_id='13450000-0000-4000-8000-000000000001';
set local role authenticated;
select public.bind_login_device_v1('13000000000');
reset role;

set local request.headers='{}';
update public.site_system_config set value=value||'{"ai_entry":"role_based","lease_expiry":"role_based","ppt_studio":"role_based"}'
  where key='module_flags';
update public.site_system_config set value=jsonb_set(value,'{editor}',(value->'editor')||'{"ai_chat":true,"ppt_studio":true}')
  where key='role_ai_policy';
update private.ai_query_control set enabled=true where singleton;

insert into public.pitch_v2_drafts(draft_id,title,owner_id,organization_id,revision,payload) values
  ('own','员工草稿','13450000-0000-4000-8000-000000000002','colliers-china',3,'{"id":"own","title":"员工草稿","draftAccessRevision":"personal"}'),
  ('revoked','过期资料','13450000-0000-4000-8000-000000000002','colliers-china',2,'{"id":"revoked","title":"过期资料","draftAccessRevision":"withdrawn"}'),
  ('operator','管理员草稿','13450000-0000-4000-8000-000000000001','colliers-china',1,'{"id":"operator","title":"管理员草稿","draftAccessRevision":"personal"}');

do $seed$
declare
  employee uuid:='13450000-0000-4000-8000-000000000002';
  project uuid:='13450000-0000-4000-8000-000000000040';
  asset uuid:='13450000-0000-4000-8000-000000000041';
  building uuid:='13450000-0000-4000-8000-000000000030';
  doc uuid:='13450000-0000-4000-8000-000000000031';
  content jsonb:='{"protocol":"colliers-pitch/1","title":"合成页面","blocks":[],"sources":[]}';
  theme public.pitch_theme_versions%rowtype;
begin
  insert into public.buildings(id,name,city,grade,submarket) values (building,'合成历史楼','北京','A','中关村');
  insert into public.building_sales_materials(id,building_id,title,source,original_name,storage_path,mime_type,
    file_size,source_sha256,extraction_sha256,extraction,status,published_at,content_types,markdown_body,ai_visibility,ai_enabled)
    values(doc,building,'楼书样本','隔离测试','样本.md',building::text||'/'||doc::text||'/original.md','text/markdown',
      8,repeat('a',64),repeat('a',64),jsonb_build_object('extraction',jsonb_build_object('method','markdown_direct','source_sha256',repeat('a',64))),
      'ready',now(),array['brochure'],'合成引用','all',true);
  -- This material is individually visible but its building has left coverage.
  insert into public.buildings(id,name,city,grade,submarket,is_active)
    values('13450000-0000-4000-8000-000000000033','已停用楼宇','北京','A','中关村',false);
  insert into public.building_sales_materials(id,building_id,title,source,original_name,storage_path,mime_type,
    file_size,source_sha256,extraction_sha256,extraction,status,published_at,content_types,markdown_body,ai_visibility,ai_enabled)
    values('13450000-0000-4000-8000-000000000034','13450000-0000-4000-8000-000000000033',
      '停用项目的资料','隔离测试','过期.md','13450000-0000-4000-8000-000000000033/13450000-0000-4000-8000-000000000034/original.md','text/markdown',
      8,repeat('c',64),repeat('c',64),jsonb_build_object('extraction',jsonb_build_object('method','markdown_direct','source_sha256',repeat('c',64))),
      'ready',now(),array['brochure'],'不可再见','all',true);
  insert into private.ai_document_indexes(document_id,source_version,parser_version,chunk_count)
    select id,private.ai_document_version(m),'local-text/1',1 from public.building_sales_materials m where id=doc;
  insert into private.ai_document_chunks(id,document_id,ordinal,text,location,page,tokens)
    values('13450000-0000-4000-8000-000000000032',doc,0,'合成引用','第 1 页',1,'{}');

  insert into public.lease_transaction_drafts(user_id,draft_data) values(auth.uid(),'{"private":"operator"}');
  insert into public.pitch_source_documents(id,filename,mime,storage_path,sha256,size_bytes,language,visibility,
    created_by,updated_by,organization_id,region,city,business_line,data_as_of)
    values(doc,'operator.pdf','application/pdf','synthetic/operator',repeat('a',64),5,'zh','private',
      auth.uid(),auth.uid(),'colliers-china','华北','北京','办公',current_date);
  insert into public.pitch_source_pages(document_id,ordinal,locator,extracted_text,parser_version)
    values(doc,1,'page 1','operator-only text','1');
  select * into strict theme from public.pitch_theme_versions limit 1;
  insert into public.pitch_projects(id,title,theme_id,theme_version,is_test_data,created_by,updated_by,
    organization_id,region,city,business_line,data_as_of)
    values(project,'合成项目',theme.theme_id,theme.version,false,employee,employee,'colliers-china','华北','北京','办公',current_date);
  insert into public.pitch_content_assets(id,category_id,names,visibility,allow_internal_generation,disclosure,
    created_by,updated_by,organization_id,region,city,business_line,data_as_of)
    values(asset,(select id from public.pitch_asset_categories limit 1),'{}','private',true,'internal',employee,employee,
      'colliers-china','华北','北京','办公',current_date);
  insert into public.pitch_asset_versions(asset_id,version,state,visibility,allow_internal_generation,allow_client_export,
    allow_external_ai,disclosure,is_test_data,protocol,content,sha256,created_by)
    values(asset,1,'draft','private',true,false,false,'internal',false,'colliers-pitch/1',content,repeat('b',64),employee);
  insert into public.pitch_project_slides(id,project_id,position,asset_id,asset_version,template_id,template_version,
    layout_id,layout_version,theme_id,theme_version,content,scene,source_snapshot,created_by,updated_by)
    select '13450000-0000-4000-8000-000000000042',project,1,asset,1,t.template_id,t.version,l.id,l.version,
      theme.theme_id,theme.version,content,'{"protocol":"colliers-pitch/1","elements":[]}','[]',employee,employee
      from public.pitch_template_versions t cross join public.pitch_layout_definitions l limit 1;
end $seed$;

set local role authenticated;
do $$ begin
  if not exists(select from public.lease_transaction_drafts where user_id=auth.uid())
    or not exists(select from public.pitch_source_pages where extracted_text='operator-only text')
    then raise exception 'Owner control read failed'; end if;
end $$;
select set_config('t13.history_test_id',public.impersonation_control_v1('start','13450000-0000-4000-8000-000000000002',null,
    (public.impersonation_control_v1('binding')->>'operation_seq')::bigint+1,gen_random_uuid())->>'session_id',true);
do $untrusted$
declare tab regclass; leaked boolean;
begin
  foreach tab in array array['public.lease_transaction_drafts'::regclass,'public.pitch_source_documents'::regclass,
      'public.pitch_source_pages'::regclass] loop
    begin
      execute format('select exists(select from %s)',tab) into leaked;
      if leaked then raise exception 'Owner data leaked with missing headers'; end if;
    exception when insufficient_privilege then null; end;
  end loop;
  perform set_config('request.headers',jsonb_build_object('x-colliers-impersonate-user','13450000-0000-4000-8000-000000000002',
    'x-colliers-impersonate-session',current_setting('t13.history_test_id'))::text,true);
  if exists(select from public.user_roles) or exists(select from public.lease_transaction_drafts)
    or exists(select from public.pitch_source_documents) or exists(select from public.pitch_source_pages)
    then raise exception 'Direct owner data exposed during simulation'; end if;
  if exists(select from public.pitch_v2_drafts where draft_id='operator') then raise exception 'operator leaked'; end if;
  if has_function_privilege('authenticated','public.impersonation_history_read_v1(uuid,uuid,uuid,uuid,text,jsonb)','execute')
    or has_function_privilege('anon','public.impersonation_history_read_v1(uuid,uuid,uuid,uuid,text,jsonb)','execute')
    or has_function_privilege('authenticated','private.ih_pitch_project_visible(jsonb,uuid,uuid,uuid,text)','execute')
    then raise exception 'history privileges leaked'; end if;
end $untrusted$;
set local request.headers='{}';
reset role;
set local request.jwt.claims='{"role":"service_role"}';
set local role service_role;
do $observe$
declare
  actor uuid:='13450000-0000-4000-8000-000000000001';
  login uuid:='13450000-0000-4000-8000-000000000010';
  sid uuid:=current_setting('t13.history_test_id')::uuid;
  employee uuid:='13450000-0000-4000-8000-000000000002';
  other uuid:='13450000-0000-4000-8000-000000000003';
  result jsonb;
  revision text;
  operation text;
  evidence jsonb:=jsonb_build_object('p_document_id','13450000-0000-4000-8000-000000000031',
    'p_chunk_id','13450000-0000-4000-8000-000000000032','p_expected_source_sha256',repeat('a',64));
begin
  if public.ai_control_manage(actor,login,'read','{"admit":true}')->>'allowed' is distinct from 'false'
    or public.ai_control_manage(actor,login,'draft','{"scope":"budget"}')->>'allowed' is distinct from 'false'
    then raise exception 'Service-side budget management remained available during simulation'; end if;
  foreach operation in array array['ai_query_authority','pitch_query_authority'] loop
    result:=public.impersonation_history_read_v1(actor,login,sid,employee,operation);
    if result->>'allowed' is distinct from 'true' or result->>'actor_id' is distinct from employee::text
      or result->>'effective_user_id' is distinct from employee::text or result#>>'{permission_context,role}'<>'editor'
      then raise exception 'bad target authority %',result; end if;
    if operation='ai_query_authority' then revision:=result->>'permission_revision'; end if;
  end loop;
  if public.ai_query_authority(employee,employee,sid)->>'allowed'='true' then raise exception 'normal login widened'; end if;
  result:=public.impersonation_history_read_v1(actor,login,sid,employee,'ai_knowledge_read_passage',evidence);
  if result->>'allowed' is distinct from 'true' or result::text not like '%合成引用%' then raise exception 'citation unavailable %',result; end if;
  result:=public.impersonation_history_read_v1(actor,login,sid,employee,'ai_knowledge_read_passage',
    evidence||jsonb_build_object('p_expected_source_sha256',repeat('b',64)));
  if result->>'allowed' is distinct from 'false' then raise exception 'stale citation accepted'; end if;
  result:=public.impersonation_history_read_v1(actor,login,sid,employee,'ai_knowledge_access',
    '{"p_input":{"action":"catalog","buildingIds":["13450000-0000-4000-8000-000000000030"]}}');
  if result#>>'{documents,0,title}' is distinct from '楼书样本' then raise exception 'catalog unavailable %',result; end if;
  result:=public.impersonation_history_read_v1(actor,login,sid,employee,'ai_knowledge_access',
    '{"p_input":{"action":"catalog","buildingIds":["13450000-0000-4000-8000-000000000030","13450000-0000-4000-8000-000000000033"]}}');
  if result is distinct from '{"allowed":false}'::jsonb then raise exception 'inactive building in catalog %',result; end if;
  result:=public.impersonation_history_read_v1(actor,login,sid,employee,'ai_business_research_snapshot','{"p_plan":{"tool":"capabilities"}}');
  if result->>'allowed' is distinct from 'true' then raise exception 'target grants not visible'; end if;
  result:=public.impersonation_history_read_v1(actor,login,sid,employee,'ai_query_snapshot_read',
    jsonb_build_object('p_permission_revision',revision,'p_fields',array['height'],'p_periods','[]'::jsonb,
      'p_inventory','tracked','p_building_ids',array['13450000-0000-4000-8000-000000000030']));
  if result::text not like '%合成历史楼%' then raise exception 'snapshot unavailable %',result; end if;
  result:=public.impersonation_history_read_v1(actor,login,sid,employee,'pitch_history_drafts');
  if jsonb_array_length(result->'items')<>1 or result#>>'{items,0,title}' is distinct from '员工草稿'
    then raise exception 'wrong drafts %',result; end if;
  result:=public.impersonation_history_read_v1(actor,login,sid,employee,'pitch_history_drafts',
    '{"id":"own","organizationId":"colliers-china"}');
  if result#>>'{item,payload,title}' is distinct from '员工草稿' then raise exception 'wrong employee draft'; end if;
  result:=public.impersonation_history_read_v1(actor,login,sid,employee,'pitch_history_projects');
  if result#>>'{0,title}' is distinct from '合成项目' then raise exception 'project unavailable %',result; end if;
  result:=public.impersonation_history_read_v1(actor,login,sid,employee,'pitch_history_projects',
    '{"projectId":"13450000-0000-4000-8000-000000000040","page":1,"version":1}');
  if result#>>'{page,title}' is distinct from '合成页面' then raise exception 'slide unavailable'; end if;
  foreach operation in array array['pitch_v2_draft_save','pitch_studio_access','ai_knowledge_access','record_ai_trace_v1'] loop
    begin
      perform public.impersonation_history_read_v1(actor,login,sid,employee,operation,'{"p_input":{"action":"index"}}');
      raise exception 'write allowed %',operation;
    exception when insufficient_privilege then null; end;
  end loop;
  begin
    perform public.impersonation_history_read_v1(actor,login,sid,other,'pitch_history_drafts');
    raise exception 'forged target accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.impersonation_history_read_v1(actor,other,sid,employee,'ai_query_authority');
    raise exception 'forged login accepted';
  exception when insufficient_privilege then null; end;
end $observe$;
reset role;
do $$ begin
  if exists(select from private.ai_management_windows where actor_id='13450000-0000-4000-8000-000000000001')
    or exists(select from private.ai_control_drafts where actor_id='13450000-0000-4000-8000-000000000001')
    then raise exception 'Simulation polluted quota or budget drafts'; end if;
end $$;
set local request.jwt.claims='{"sub":"13450000-0000-4000-8000-000000000001","session_id":"13450000-0000-4000-8000-000000000010","role":"authenticated"}';
set local role authenticated;
select set_config('t13.viewer_test_id',public.impersonation_control_v1('switch',
  '13450000-0000-4000-8000-000000000003',current_setting('t13.history_test_id')::uuid,
    (public.impersonation_control_v1('binding')->>'operation_seq')::bigint+1,gen_random_uuid())->>'session_id',true);
reset role;
set local request.jwt.claims='{"role":"service_role"}';
set local role service_role;
do $switched$
declare
  actor uuid:='13450000-0000-4000-8000-000000000001';
  login uuid:='13450000-0000-4000-8000-000000000010';
  viewer uuid:='13450000-0000-4000-8000-000000000003';
  sid uuid:=current_setting('t13.viewer_test_id')::uuid;
begin
  if public.impersonation_history_read_v1(actor,login,sid,viewer,'ai_query_authority')->>'allowed' is distinct from 'false'
    then raise exception 'viewer borrowed operator AI permission'; end if;
  begin
    perform public.impersonation_history_read_v1(actor,login,sid,viewer,'pitch_history_drafts');
    raise exception 'viewer borrowed operator PPT permission';
  exception when insufficient_privilege then null; end;
  begin
    perform public.impersonation_history_read_v1(actor,login,current_setting('t13.history_test_id')::uuid,
      '13450000-0000-4000-8000-000000000002','pitch_history_projects');
    raise exception 'stale employee projection survived a switch';
  exception when insufficient_privilege then null; end;
end $switched$;
reset role;
do $verify$
begin
  if exists(select from private.pitch_v2_draft_operations where owner_id='13450000-0000-4000-8000-000000000002')
    or (select revision from public.pitch_v2_drafts where draft_id='own' and owner_id='13450000-0000-4000-8000-000000000002')<>3
    or (select text from private.ai_document_chunks where id='13450000-0000-4000-8000-000000000032')<>'合成引用'
    then raise exception 'read modified business state'; end if;
end $verify$;
rollback;
