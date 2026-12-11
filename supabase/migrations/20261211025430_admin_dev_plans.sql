begin;

create sequence public.admin_dev_plan_number;
create function public.admin_dev_plan_code() returns text language sql volatile security invoker set search_path = '' as $$
  select 'DEV-' || lpad(n, greatest(3, length(n)), '0') from (select nextval('public.admin_dev_plan_number')::text as n) number
$$;

create table public.admin_dev_plans (
  id uuid primary key default gen_random_uuid(),
  plan_code text not null unique default public.admin_dev_plan_code(),
  title text not null check (char_length(btrim(title)) between 1 and 180),
  module text not null default 'general' check (module in ('map','lease','update','research','pitch','ppt','ai','oss','admin','data','general')),
  roadmap_project_id text check (roadmap_project_id in ('building-base','lease-base','ops-base','q4-report','annual-report','research-center','pitch-ppt','ai-hub','lead-gen','client-archive','deal-execution','external-intel')),
  status text not null default 'ready' check (status in ('draft','ready','in_progress','done','paused')),
  priority text not null default 'medium' check (priority in ('high','medium','low')),
  effort text not null default 'medium' check (effort in ('small','medium','large')),
  prompt_body text not null default '' check (char_length(prompt_body) <= 100000),
  notes text not null default '' check (char_length(notes) <= 30000),
  source_issue_id uuid unique,
  sort_order integer not null default 0 check (sort_order in (0,1)),
  created_by uuid not null,
  updated_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default clock_timestamp()
);

create table public.admin_dev_plan_images (
  id uuid primary key,
  plan_id uuid not null references public.admin_dev_plans on delete cascade,
  storage_bucket text not null default 'admin-dev-plan-images' check (storage_bucket = 'admin-dev-plan-images'),
  storage_path text not null unique,
  file_name text not null check (char_length(file_name) between 1 and 100),
  caption text not null default '' check (char_length(caption) <= 240),
  mime_type text not null check (mime_type in ('image/png','image/jpeg','image/webp','image/gif')),
  size_bytes integer not null check (size_bytes between 1 and 10485760),
  sort_order integer not null,
  created_at timestamptz not null default clock_timestamp(),
  uploaded_at timestamptz,
  check (storage_path = 'dev-plans/' || plan_id::text || '/' || id::text)
);
create index admin_dev_plan_images_plan_order on public.admin_dev_plan_images(plan_id, sort_order, id);

-- Keep deletion receipts through the life of signed upload capabilities. The service
-- removes files immediately and retries after capability expiry if cleanup was interrupted.
create table public.admin_dev_plan_image_cleanup (
  storage_path text primary key,
  retry_after timestamptz not null
);

alter table public.admin_dev_plans enable row level security;
alter table public.admin_dev_plan_images enable row level security;
alter table public.admin_dev_plan_image_cleanup enable row level security;
revoke all on public.admin_dev_plans, public.admin_dev_plan_images, public.admin_dev_plan_image_cleanup from public, anon, authenticated;
revoke all on sequence public.admin_dev_plan_number from public, anon, authenticated;
revoke all on function public.admin_dev_plan_code() from public, anon, authenticated;
grant select, insert, update, delete on public.admin_dev_plans, public.admin_dev_plan_images, public.admin_dev_plan_image_cleanup to service_role;
grant usage on sequence public.admin_dev_plan_number to service_role;
grant execute on function public.admin_dev_plan_code() to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('admin-dev-plan-images','admin-dev-plan-images',false,10485760,array['image/png','image/jpeg','image/webp','image/gif']);

create policy admin_dev_plan_images_server_only on storage.objects as restrictive
for all to anon, authenticated
using (bucket_id <> 'admin-dev-plan-images')
with check (bucket_id <> 'admin-dev-plan-images');

create function public.admin_dev_plan_action(p_actor uuid, p_action text, p_plan uuid, p_input jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  actor_role text;
  plan public.admin_dev_plans;
  prior public.admin_dev_plans;
  screenshot public.admin_dev_plan_images;
  issue public.admin_issues;
  attachment_count integer;
  current_image_count integer;
  image_id uuid;
  removed_paths text[] := '{}';
  new_status text;
  source_id uuid;
begin
  select role into actor_role from public.user_roles where user_id = p_actor for share;
  if actor_role is distinct from 'admin' then raise insufficient_privilege; end if;

  if p_action = 'cleanup' then
    with expired as (
      delete from public.admin_dev_plan_images where uploaded_at is null and created_at < now() - interval '2 hours 5 minutes'
      returning storage_path
    )
    insert into public.admin_dev_plan_image_cleanup(storage_path,retry_after)
    select storage_path, now() from expired on conflict do nothing;
    return (select coalesce(jsonb_agg(row_to_json(entry)), '[]'::jsonb) from (
      select storage_path,retry_after from public.admin_dev_plan_image_cleanup where retry_after <= now()
      order by retry_after limit 24
    ) entry);
  end if;

  if p_action in ('create','convert') then
    if p_action = 'convert' then
      source_id := (p_input->>'source_issue_id')::uuid;
      select * into plan from public.admin_dev_plans where source_issue_id = source_id;
      if found then return jsonb_build_object('id',plan.id,'created',false); end if;
      select * into issue from public.admin_issues where id = source_id for share;
      if not found then raise no_data_found; end if;
      p_input := jsonb_build_object(
        'title',left(issue.title,180),'prompt_body',left(coalesce(issue.description,''),100000),
        'module',case when issue.module in ('map','lease','update','research','pitch','ppt','ai','oss','admin','data','general') then issue.module else 'general' end,
        'status','draft','priority',case when issue.priority in ('high','medium','low') then issue.priority else 'medium' end
      );
    end if;
    insert into public.admin_dev_plans (id,title,module,roadmap_project_id,status,priority,effort,prompt_body,notes,sort_order,source_issue_id,created_by,updated_by)
    values(coalesce(p_plan,gen_random_uuid()),p_input->>'title',coalesce(p_input->>'module','general'),p_input->>'roadmap_project_id',coalesce(p_input->>'status','ready'),
      coalesce(p_input->>'priority','medium'),coalesce(p_input->>'effort','medium'),coalesce(p_input->>'prompt_body',''),
      coalesce(p_input->>'notes',''),coalesce((p_input->>'sort_order')::integer,0),source_id,p_actor,p_actor)
    on conflict do nothing returning * into plan;
    if not found then
      select * into plan from public.admin_dev_plans where id = p_plan or source_issue_id = source_id;
      if not found then raise unique_violation; end if;
      return jsonb_build_object('id',plan.id,'created',false);
    end if;
  else
    select * into plan from public.admin_dev_plans where id = p_plan for update;
    if not found then raise no_data_found; end if;
    prior := plan;
    if p_action in ('patch','order','export') and plan.updated_at is distinct from (p_input->>'updated_at')::timestamptz then
      raise serialization_failure;
    end if;

    case p_action
      when 'patch' then
        update public.admin_dev_plans set
          title = coalesce(p_input->>'title',plan.title),module = coalesce(p_input->>'module',plan.module),
          roadmap_project_id = case when p_input ? 'roadmap_project_id' then p_input->>'roadmap_project_id' else plan.roadmap_project_id end,
          status = coalesce(p_input->>'status',plan.status),priority = coalesce(p_input->>'priority',plan.priority),
          effort = coalesce(p_input->>'effort',plan.effort),prompt_body = coalesce(p_input->>'prompt_body',plan.prompt_body),
          notes = coalesce(p_input->>'notes',plan.notes),sort_order = coalesce((p_input->>'sort_order')::integer,plan.sort_order),
          updated_by = p_actor,updated_at = clock_timestamp() where id = p_plan returning * into plan;
      when 'reserve' then
        if (select count(*) from public.admin_dev_plan_images where plan_id = p_plan) >= 12 then raise check_violation; end if;
        image_id := (p_input->>'id')::uuid;
        insert into public.admin_dev_plan_images(id,plan_id,storage_path,file_name,mime_type,size_bytes,sort_order)
        values(image_id,p_plan,'dev-plans/' || p_plan::text || '/' || image_id::text,p_input->>'file_name',p_input->>'mime_type',(p_input->>'size_bytes')::integer,
          (select coalesce(max(sort_order),0)+1 from public.admin_dev_plan_images where plan_id = p_plan))
        returning * into screenshot;
        return to_jsonb(screenshot);
      when 'complete' then
        update public.admin_dev_plan_images set uploaded_at = clock_timestamp()
        where plan_id = p_plan and id = (p_input->>'image_id')::uuid and uploaded_at is null returning * into screenshot;
        if not found then
          if not exists (select 1 from public.admin_dev_plan_images where plan_id = p_plan and id = (p_input->>'image_id')::uuid) then raise no_data_found; end if;
          return jsonb_build_object('id',p_plan);
        end if;
      when 'order' then
        select count(*) into current_image_count from public.admin_dev_plan_images where plan_id = p_plan and uploaded_at is not null;
        select count(distinct value->>'id') into attachment_count from jsonb_array_elements(p_input->'images');
        if attachment_count <> current_image_count or attachment_count <> jsonb_array_length(p_input->'images') then raise serialization_failure; end if;
        update public.admin_dev_plan_images image set sort_order = item.position, caption = item.value->>'caption'
        from jsonb_array_elements(p_input->'images') with ordinality item(value, position)
        where image.plan_id = p_plan and image.uploaded_at is not null and image.id = (item.value->>'id')::uuid;
        get diagnostics attachment_count = row_count;
        if attachment_count <> current_image_count then raise serialization_failure; end if;
      when 'delete','delete_image' then
        with affected as (
          select storage_path, created_at from public.admin_dev_plan_images where plan_id = p_plan
          and (p_action = 'delete' or id = (p_input->>'image_id')::uuid)
        ), queued as (
          insert into public.admin_dev_plan_image_cleanup (storage_path,retry_after)
          select storage_path, greatest(now(),created_at + interval '2 hours 5 minutes') from affected
          on conflict(storage_path) do update set retry_after = excluded.retry_after returning storage_path
        )
        select coalesce(array_agg(storage_path),'{}') into removed_paths from queued;
        if p_action = 'delete' then
          delete from public.admin_dev_plans where id = p_plan;
        else
          delete from public.admin_dev_plan_images where plan_id = p_plan and id = (p_input->>'image_id')::uuid;
          if not found then return jsonb_build_object('id',p_plan); end if;
        end if;
      when 'export' then null;
      else raise invalid_parameter_value;
    end case;

    if p_action in ('complete','order','delete_image') then
      update public.admin_dev_plans set updated_by=p_actor,updated_at=clock_timestamp() where id=p_plan returning * into plan;
    end if;
  end if;

  new_status := case when p_action = 'delete' then null else plan.status end;
  insert into public.audit_logs (user_id,action_type,request_source,module,target_table,target_id,target_name,old_values,new_values,event_id,details)
  values (p_actor::text,case when p_action = 'export' then 'EXPORT_DATA' else 'ADMIN_DATA_OPERATION' end,'server','admin',
    'admin_dev_plans',plan.id::text,plan.plan_code,
    case when prior.id is not null then jsonb_build_object('status',prior.status) end,
    case when new_status is not null then jsonb_build_object('status',new_status) end,gen_random_uuid()::text,
    jsonb_build_object('operation',p_action,'evidence','server_confirmed','outcome','success','plan_code',plan.plan_code));
  return jsonb_build_object('id',plan.id,'created',p_action in ('create','convert'),'removed_paths',removed_paths);
end $$;
revoke all on function public.admin_dev_plan_action(uuid,text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.admin_dev_plan_action(uuid,text,uuid,jsonb) to service_role;

commit;
