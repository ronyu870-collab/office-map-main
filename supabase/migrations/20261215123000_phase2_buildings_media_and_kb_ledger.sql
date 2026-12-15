begin;
alter table public.building_photos add column if not exists is_cover boolean not null default false;
update public.building_photos set is_cover=false where is_cover is null or
 (is_cover and (status<>'ready' or photo_kind<>'exterior' or storage_path is null));
alter table public.building_photos alter column is_cover set default false, alter column is_cover set not null;
with ranked as (
  select id,row_number() over(partition by building_id order by sort_order,created_at desc,id) n
  from public.building_photos where is_cover and status='ready'
)
update public.building_photos p set is_cover=false from ranked r where r.id=p.id and r.n>1;
create unique index if not exists uq_building_photos_single_cover on public.building_photos(building_id)
  where is_cover is true and status='ready';

create or replace function private.media_audit_v1(t text, target uuid, event text, info jsonb)
returns void language sql set search_path='' as $$
  insert into public.audit_logs(user_id,action_type,module,request_source,target_table,target_id,details)
  values(auth.uid()::text,'ADMIN_DATA_OPERATION','admin','server',t,target::text,
    jsonb_build_object('operation',event)||info)
$$;
revoke all on function private.media_audit_v1(text,uuid,text,jsonb) from public,anon,authenticated;

create or replace function public.set_building_cover_photo_v1(p_building_id uuid,p_photo_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare previous uuid;
begin
  perform private.require_assignment_admin_v1();
  perform 1 from public.buildings where id=p_building_id for update;
  perform 1 from public.building_photos where building_id=p_building_id and id=p_photo_id
    and status='ready' and photo_kind='exterior' and storage_path is not null for update;
  if not found then raise exception 'INVALID_PHOTO'; end if;
  update public.building_photos set is_cover=false where building_id=p_building_id and is_cover and status='ready' returning id into previous;
  update public.building_photos set is_cover=true where id=p_photo_id;
  perform private.media_audit_v1('building_photos',p_photo_id,'set_cover',jsonb_build_object('building_id',p_building_id,'previous',previous));
  return p_photo_id;
end $$;

create or replace function public.admin_building_photo_v1(p_building_id uuid,p_photo_id uuid,p_file jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  perform private.require_assignment_admin_v1();
  perform 1 from public.buildings where id=p_building_id for update;
  if p_file is null then
    update public.building_photos set is_cover=false,status='archived'
      where id=p_photo_id and building_id=p_building_id and status='ready';
    if not found then raise exception 'INVALID_PHOTO'; end if;
  else
    insert into public.building_photos(id,building_id,image_url,source_url,source_name,caption,
      photo_kind,storage_path,width,height,sha256,file_size,status)
    values(p_photo_id,p_building_id,p_file->>'url',p_file->>'url','管理员上传',p_file->>'caption',
      'exterior',p_file->>'path',(p_file->>'width')::int,(p_file->>'height')::int,p_file->>'sha256',(p_file->>'size')::int,'ready');
  end if;
  perform private.media_audit_v1('building_photos',p_photo_id,case when p_file is null then 'archive_photo' else 'upload_photo' end,
    jsonb_build_object('building_id',p_building_id));
  return p_photo_id;
end $$;

create or replace function public.admin_buildings_read_v1(p_pipeline boolean,p_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare rows jsonb;
begin
  perform private.require_assignment_admin_v1();
  select coalesce(jsonb_agg(to_jsonb(x) order by x.submarket,x.sort_order,x.id),'[]') into rows from (
    select b.id,b.name,b.grade,b.submarket,b.project_type,b.former_names,b.location_lng,b.location_lat,b.leasable_area,
      b.district,b.city,b.owner,b.property_management,b.completion_year,b.contact_phone,b.sort_order,
      b.xmin::text as revision, h.address,h.building_height,h.building_floors,h.standard_floor_area,h.clear_height,
      h.elevator_passenger,h.parking_total,h.hvac_system,h.revision as brochure_revision,
      (select total_area from public.building_metrics where building_id=b.id and is_draft is not true
       order by record_year desc,record_quarter desc,id desc limit 1) as total_area,
      (select string_agg(a.user_name,'、' order by a.user_name) from public.building_assignments a where a.building_id=b.id) assignee
    from public.buildings b left join lateral (
      select d.*,d.xmin::text as revision from public.building_brochure_data d where d.building_id=b.id order by d.created_at desc,d.id desc limit 1
    ) h on true
    where (p_id is null or b.id=p_id) and b.merged_into_id is null and
      case when p_pipeline then b.project_type in ('future','entering')
        else b.is_active and b.tracking_scope='tracked' and b.project_type='stock' end
  ) x;
  return jsonb_build_object('buildings',rows,'people',public.project_assignment_snapshot_v1('people',null,null)->'people');
end $$;

create or replace function public.admin_save_building_v1(p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.buildings; h public.building_brochure_data; oldtype text; rev text; hr text; retired_supply uuid;
  target uuid:=(p_data->>'id')::uuid; assignee uuid:=(p_data->>'assignee_id')::uuid;
  today date:=(statement_timestamp() at time zone 'Asia/Shanghai')::date;
begin
  perform private.require_assignment_admin_v1();
  if p_action not in ('create','promote','edit') or private.baseline_grade_v1(p_data->>'grade') is null
    or coalesce(length(trim(p_data->>'submarket')),0)=0 then raise exception 'INVALID_GROUP'; end if;
  perform pg_advisory_xact_lock(71415,1);
  if p_action='create' then
    if assignee is null or p_data->>'location_lng' is null or p_data->>'location_lat' is null then raise exception 'INCOMPLETE_BUILDING'; end if;
    insert into public.buildings(name,grade,submarket,tracking_scope,is_active,is_entered_market,project_type)
      values(p_data->>'name',p_data->>'grade',p_data->>'submarket','tracked',true,true,'stock') returning * into b;
    target:=b.id;
  else
    select xmin::text,project_type into rev,oldtype from public.buildings where id=target and merged_into_id is null
      and case when p_action='promote' then project_type in ('future','entering') else project_type='stock' and is_active and tracking_scope='tracked' end for update;
    if not found or rev is distinct from p_data->>'revision' then raise exception 'STALE_BUILDING'; end if;
    update public.buildings set project_type='stock',is_active=true,tracking_scope='tracked',is_entered_market=true,
      grade=p_data->>'grade',submarket=p_data->>'submarket' where id=target returning * into b;
  end if;
  if p_action='promote' then
    -- Reporting has its own future inventory. Only a verified canonical link
    -- may retire a row; keep historic quarterly assignments and submissions.
    update public.future_supplies set is_entered_market=true
      where building_id=target and is_entered_market is not true returning id into retired_supply;
  end if;
  if p_action<>'promote' then
    b:=jsonb_populate_record(b,p_data);
    if coalesce(length(trim(b.name)),0)=0 or jsonb_typeof(b.former_names) is distinct from 'array'
      or (b.location_lng is null)<>(b.location_lat is null) or abs(b.location_lng)>180 or abs(b.location_lat)>90
      or b.leasable_area<=0 then raise exception 'INVALID_BUILDING'; end if;
    update public.buildings set name=b.name,former_names=b.former_names,city=b.city,district=b.district,
      location_lng=b.location_lng,location_lat=b.location_lat,leasable_area=b.leasable_area,
      owner=b.owner,property_management=b.property_management,contact_phone=b.contact_phone,
      completion_year=b.completion_year where id=target returning * into b;
    select id,xmin::text into h.id,hr from public.building_brochure_data where building_id=target order by created_at desc,id desc limit 1 for update;
    if hr is distinct from p_data->>'brochure_revision' then raise exception 'STALE_BUILDING'; end if;
    if h.id is null then insert into public.building_brochure_data(building_id) values(target) returning id into h.id; end if;
    update public.building_brochure_data set name_cn=b.name,grade=b.grade,submarket=b.submarket,district=b.district,
      property_management=b.property_management,address=p_data->>'address',building_height=(p_data->>'building_height')::numeric,
      building_floors=(p_data->>'building_floors')::int,standard_floor_area=(p_data->>'standard_floor_area')::numeric,
      clear_height=(p_data->>'clear_height')::numeric,elevator_passenger=(p_data->>'elevator_passenger')::int,
      parking_total=(p_data->>'parking_total')::int,hvac_system=p_data->>'hvac_system' where id=h.id;
  end if;
  if assignee is not null then
    perform public.assign_projects_v1('stock',array[target],assignee,extract(year from today)::int,extract(quarter from today)::int);
  else
    update public.building_assignments set project_name=b.name,grade=b.grade,submarket=b.submarket where building_id=target;
  end if;
  perform private.media_audit_v1('buildings',target,p_action,jsonb_build_object('from',oldtype,'name',b.name,
    'grade',b.grade,'submarket',b.submarket,'assignee',assignee,'sort_order',b.sort_order,'future_supply_id',retired_supply));
  return jsonb_build_object('id',target,'sort_order',b.sort_order);
end $$;

alter table public.building_sales_materials
  add column if not exists ai_enabled boolean not null default false,
  add column if not exists ai_visibility text not null default 'admin_only' check(ai_visibility in ('admin_only','all')),
  add column if not exists markdown_storage_path text,
  add column if not exists markdown_synced_at timestamptz,
  add column if not exists markdown_body text,
  add column if not exists markdown_filename text,
  add column if not exists markdown_inline_content text,
  add column if not exists ai_index_status text not null default 'not_indexed' check(ai_index_status in ('not_indexed','indexing','indexed','failed')),
  add column if not exists ai_index_source text check(ai_index_source in ('markdown_direct','offline_converted_markdown','raw_document')),
  add column if not exists ai_chunk_count integer not null default 0 check(ai_chunk_count>=0),
  add column if not exists ai_last_synced_at timestamptz,
  add column if not exists ai_last_error text,
  add column if not exists ai_job_id uuid,
  add column if not exists ai_job_started_at timestamptz,
  add column if not exists is_attachment boolean generated always as (mime_type<>'text/markdown') stored;

-- Preserve all original document checks. Standalone Markdown has an immutable
-- original of its own, with no fabricated extraction, review or sales facts.
do $$
declare c record;
begin
  for c in select conname,pg_get_expr(conbin,conrelid) expr from pg_constraint
    where conrelid='public.building_sales_materials'::regclass and contype='c'
      and (conname in ('building_sales_materials_mime_type_check','building_sales_materials_original_path_check')
       or pg_get_expr(conbin,conrelid) like any(array['%codex-vision%','%reviewed%','%jsonb_array_length%project_facts%published_at%','%published_at%jsonb_array_length%project_facts%']))
      and pg_get_expr(conbin,conrelid) not like '%text/markdown%'
  loop
    execute format('alter table public.building_sales_materials drop constraint %I, add constraint %I check (mime_type=''text/markdown'' or (%s))',c.conname,c.conname,c.expr);
  end loop;
  if not exists(select from pg_constraint where conrelid='public.building_sales_materials'::regclass and conname='standalone_markdown_original') then
    alter table public.building_sales_materials add constraint standalone_markdown_original check (
      mime_type<>'text/markdown' or (original_location='cloud' and storage_path=building_id::text||'/'||id::text||'/original.md'
       and markdown_body is not null and published_at is not null and extraction#>>'{extraction,method}'='markdown_direct') is true);
  end if;
end $$;
update storage.buckets set allowed_mime_types=array_append(allowed_mime_types,'text/markdown')
where id='building-sales-materials' and allowed_mime_types is not null and not ('text/markdown'=any(allowed_mime_types));

-- Keep phase 0.8 versions stable. Status writes and permissions cannot evict their own chunks.
create or replace function private.ai_document_version(m public.building_sales_materials) returns text
language sql immutable set search_path='' as $$
 select encode(sha256(convert_to(((to_jsonb(m)-array['ai_enabled','ai_visibility','ai_index_status','ai_index_source',
  'ai_chunk_count','ai_last_synced_at','ai_last_error','ai_job_id','ai_job_started_at','markdown_filename','markdown_inline_content','is_attachment'])
  -case when m.markdown_body is null and m.markdown_storage_path is null then
    array['markdown_storage_path','markdown_synced_at','markdown_body'] else array[]::text[] end)::text,'UTF8')),'hex')
$$;
create or replace function private.ledger_source_v1() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' then
    new.markdown_body:=coalesce(new.markdown_inline_content,new.markdown_body);
    new.markdown_inline_content:=new.markdown_body;
    return new;
  end if;
  if new.markdown_inline_content is distinct from old.markdown_inline_content then new.markdown_body:=new.markdown_inline_content;
  elsif new.markdown_body is distinct from old.markdown_body then new.markdown_inline_content:=new.markdown_body; end if;
  if private.ai_document_version(old) is distinct from private.ai_document_version(new) then
    new.ai_index_status:='not_indexed'; new.ai_chunk_count:=0; new.ai_index_source:=null;
    new.ai_last_synced_at:=null; new.ai_last_error:=null; new.ai_job_id:=null; new.ai_job_started_at:=null;
  end if;
  return new;
end $$;
create or replace trigger ledger_source before insert or update on public.building_sales_materials
  for each row execute function private.ledger_source_v1();
update public.building_sales_materials set markdown_inline_content=markdown_body
  where markdown_inline_content is null and markdown_body is not null;

create or replace view private.knowledge_ledger_index_v1 as
select i.document_id,i.indexed_at,i.chunk_count,i.source_version,
  case when m.markdown_inline_content is not null or m.markdown_body is not null then 'markdown_direct'
    when m.markdown_storage_path is not null then 'offline_converted_markdown' else 'raw_document' end as source
from private.ai_document_indexes i join public.building_sales_materials m on m.id=i.document_id
where i.source_version=private.ai_document_version(m) and i.chunk_count>0
  and i.chunk_count=(select count(*) from private.ai_document_chunks c where c.document_id=i.document_id);
revoke all on private.knowledge_ledger_index_v1 from public,anon,authenticated;
update public.building_sales_materials m set ai_index_status='indexed',ai_index_source=i.source,
 ai_chunk_count=i.chunk_count,ai_last_synced_at=i.indexed_at
from private.knowledge_ledger_index_v1 i where m.id=i.document_id and m.ai_index_status='not_indexed';

create or replace function public.admin_ledger_read_v1(p_building_id uuid default null,p_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare items jsonb;
begin
  perform private.require_assignment_admin_v1();
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc,x.id),'[]') into items from (
    select m.id,m.building_id,b.name as building_name,m.title,m.original_name,m.mime_type,m.created_at,
      m.status,m.original_location,m.markdown_filename,m.markdown_synced_at,m.ai_enabled,m.ai_visibility,
      coalesce(m.markdown_body,m.markdown_storage_path) is not null as linked,
      case when p_id is not null then m.markdown_body end as markdown_inline_content,
      case when p_id is not null then m.markdown_storage_path end as markdown_storage_path,
      case when p_id is not null then m.storage_path end as storage_path,
      case when m.ai_index_status='indexing' and m.ai_job_started_at>now()-interval '10 minutes' then 'indexing'
       when i.document_id is not null then 'indexed' when m.ai_index_status in ('failed','indexing') then 'failed'
       else 'not_indexed' end as ai_index_status,
      i.source as ai_index_source,coalesce(i.chunk_count,0) as ai_chunk_count,
      case when i.document_id is not null then coalesce(m.ai_last_synced_at,i.indexed_at) end as ai_last_synced_at,
      m.ai_last_error,m.xmin::text revision
    from public.building_sales_materials m join public.buildings b on b.id=m.building_id
    left join private.knowledge_ledger_index_v1 i on m.id=i.document_id
    where (p_building_id is null or m.building_id=p_building_id) and (p_id is null or m.id=p_id)
  ) x;
  return jsonb_build_object('items',items);
end $$;

create or replace function public.admin_ledger_write_v1(p_action text,p_id uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare m public.building_sales_materials; rev text; content text:=p_data->>'content'; filename text:=p_data->>'filename';
  bid uuid:=(p_data->>'building_id')::uuid; digest text; idx record; job uuid;
begin
  perform private.require_assignment_admin_v1();
  if p_action in ('standalone','markdown') and (coalesce(length(trim(content)),0)=0 or octet_length(content)>3000000
    or coalesce(filename,'') !~* '[.]md$' or length(filename)>160) then raise exception 'INVALID_MARKDOWN'; end if;
  if p_action='standalone' then
    digest:=encode(sha256(convert_to(content,'UTF8')),'hex');
    perform 1 from public.buildings where id=bid and is_active and tracking_scope='tracked' and merged_into_id is null for share;
    if not found then raise exception 'INVALID_BUILDING'; end if;
    insert into public.building_sales_materials(id,building_id,title,source,original_name,storage_path,mime_type,file_size,
      source_sha256,extraction_sha256,extraction,status,created_by,published_at,content_types,scope_label,markdown_filename,
      markdown_body,markdown_inline_content,markdown_synced_at,ai_enabled,ai_visibility)
    values(p_id,bid,filename,'管理员上传',filename,bid::text||'/'||p_id::text||'/original.md','text/markdown',octet_length(content),
      digest,digest,jsonb_build_object('extraction',jsonb_build_object('method','markdown_direct','source_sha256',digest)),
      'ready',auth.uid(),now(),array['brochure'],'知识库文档',filename,content,content,now(),false,'admin_only');
  else
    select xmin::text into rev from public.building_sales_materials where id=p_id for update;
    if not found then raise exception 'MISSING_MATERIAL'; end if;
    select * into m from public.building_sales_materials where id=p_id;
    if p_action in ('finish','fail') then
      if m.ai_job_id is null or m.ai_job_id is distinct from (p_data->>'job')::uuid then raise exception 'STALE_MATERIAL'; end if;
    elsif rev is distinct from p_data->>'revision' then raise exception 'STALE_MATERIAL'; end if;
    case p_action
    when 'markdown' then
      if m.mime_type not in ('application/pdf','text/markdown') and m.markdown_body is null and m.markdown_storage_path is null then raise exception 'INVALID_DOCUMENT'; end if;
      update public.building_sales_materials set markdown_inline_content=content,markdown_body=content,markdown_storage_path=null,
        markdown_filename=filename,markdown_synced_at=clock_timestamp() where id=p_id;
    when 'access' then
      update public.building_sales_materials set ai_enabled=coalesce((p_data->>'ai_enabled')::boolean,ai_enabled),
        ai_visibility=coalesce(p_data->>'ai_visibility',ai_visibility) where id=p_id;
    when 'publish' then
      if not m.is_attachment or m.status='pending' or m.association_status<>'confirmed' then raise exception 'NOT_REVIEWED'; end if;
      update public.building_sales_materials set status=case when (p_data->>'published')::boolean then 'ready' else 'archived' end,
        archived_at=case when not (p_data->>'published')::boolean then now() end,
        archived_by=case when not (p_data->>'published')::boolean then auth.uid() end where id=p_id;
    when 'index' then
      if not m.ai_enabled or m.status<>'ready' or m.original_location<>'cloud' or coalesce(m.markdown_body,m.markdown_storage_path) is null
       or (m.ai_job_id is not null and m.ai_job_started_at>now()-interval '10 minutes') then raise exception 'INDEX_UNAVAILABLE'; end if;
      job:=gen_random_uuid();
      update public.building_sales_materials set ai_job_id=job,ai_job_started_at=now(),ai_index_status='indexing',ai_last_error=null where id=p_id;
    when 'finish' then
      select * into idx from private.knowledge_ledger_index_v1 where document_id=p_id;
      if not found or idx.chunk_count is distinct from (p_data->>'count')::int or idx.source='raw_document' then raise exception 'INDEX_UNAVAILABLE'; end if;
      update public.building_sales_materials set ai_index_status='indexed',ai_index_source=idx.source,ai_chunk_count=idx.chunk_count,
        ai_last_synced_at=now(),ai_job_id=null,ai_job_started_at=null,ai_last_error=null where id=p_id;
    when 'fail' then
      update public.building_sales_materials set ai_index_status='failed',ai_job_id=null,ai_job_started_at=null,
        ai_last_error='未完成入库，请核对文档内容和读取权限后重试' where id=p_id;
    when 'original' then null;
    else raise exception 'INVALID_ACTION';
    end case;
  end if;
  perform private.media_audit_v1('building_sales_materials',p_id,p_action,jsonb_strip_nulls(jsonb_build_object(
    'ai_enabled',p_data->'ai_enabled','ai_visibility',p_data->'ai_visibility','published',p_data->'published',
    'filename',filename,'chunks',p_data->'count','building_id',coalesce(bid,m.building_id))));
  return jsonb_build_object('id',p_id,'job',job,'version',private.ai_document_version(m),'sha256',m.source_sha256);
end $$;

revoke all on function public.set_building_cover_photo_v1(uuid,uuid),public.admin_building_photo_v1(uuid,uuid,jsonb),
 public.admin_buildings_read_v1(boolean,uuid),public.admin_save_building_v1(text,jsonb),
 public.admin_ledger_read_v1(uuid,uuid),public.admin_ledger_write_v1(text,uuid,jsonb) from public,anon,service_role;
grant execute on function public.set_building_cover_photo_v1(uuid,uuid),public.admin_building_photo_v1(uuid,uuid,jsonb),
 public.admin_buildings_read_v1(boolean,uuid),public.admin_save_building_v1(text,jsonb),
 public.admin_ledger_read_v1(uuid,uuid),public.admin_ledger_write_v1(text,uuid,jsonb) to authenticated;
commit;
