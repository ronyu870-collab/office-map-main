begin;

create table public.admin_roadmap_overrides (
  project_id text primary key check (project_id in (
    'building-base','lease-base','ops-base','q4-report','annual-report','research-center',
    'pitch-ppt','ai-hub','lead-gen','client-archive','deal-execution','external-intel'
  )),
  status text not null check (char_length(btrim(status)) between 1 and 60),
  progress integer not null check (progress between 0 and 100),
  focus text check (char_length(focus) <= 600),
  revision uuid not null default gen_random_uuid(),
  updated_by uuid not null,
  updated_at timestamptz not null default clock_timestamp()
);

alter table public.admin_roadmap_overrides enable row level security;
revoke all on public.admin_roadmap_overrides from public, anon, authenticated;
grant select, insert, update on public.admin_roadmap_overrides to service_role;

create function public.admin_project_roadmap_read(p_actor uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise insufficient_privilege;
  end if;
  return jsonb_build_object(
    'overrides', coalesce((select jsonb_agg(jsonb_build_object(
      'project_id', project_id, 'status', status, 'progress', progress, 'focus', focus, 'revision', revision
    )) from public.admin_roadmap_overrides), '[]'::jsonb),
    'counts', coalesce((select jsonb_agg(to_jsonb(grouped)) from (
      select roadmap_project_id, module,
        count(*) filter (where status = 'ready') as ready,
        count(*) filter (where status = 'in_progress') as in_progress,
        count(*) filter (where status = 'done') as done
      from public.admin_dev_plans
      where status in ('ready', 'in_progress', 'done')
      group by roadmap_project_id, module
    ) grouped), '[]'::jsonb)
  );
end $$;

create function public.admin_project_roadmap_save(
  p_actor uuid, p_project text, p_project_title text, p_expected_revision uuid, p_status text, p_progress integer, p_focus text
)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  actor_role text;
  previous public.admin_roadmap_overrides;
  saved public.admin_roadmap_overrides;
begin
  select role into actor_role from public.user_roles where user_id = p_actor for share;
  if actor_role is distinct from 'admin' then raise insufficient_privilege; end if;

  select * into previous from public.admin_roadmap_overrides where project_id = p_project for update;
  if previous.revision is distinct from p_expected_revision then raise serialization_failure; end if;
  if previous.project_id is null then
    insert into public.admin_roadmap_overrides (project_id, status, progress, focus, updated_by)
    values (p_project, btrim(p_status), p_progress, nullif(btrim(p_focus), ''), p_actor)
    on conflict (project_id) do nothing returning * into saved;
    if not found then raise serialization_failure; end if;
  elsif (previous.status, previous.progress, previous.focus) is not distinct from
    (btrim(p_status), p_progress, nullif(btrim(p_focus), '')) then
    saved := previous;
  else
    update public.admin_roadmap_overrides
    set status = btrim(p_status), progress = p_progress, focus = nullif(btrim(p_focus), ''),
      updated_by = p_actor, updated_at = clock_timestamp(), revision = gen_random_uuid()
    where project_id = p_project returning * into saved;
  end if;

  if previous.revision is distinct from saved.revision then
    insert into public.audit_logs (
      user_id, action_type, request_source, module, target_table, target_id, target_name, old_values, new_values, event_id, details
    ) values (
      p_actor::text, 'ADMIN_DATA_OPERATION', 'server', 'admin', 'admin_roadmap_overrides', p_project, left(p_project_title, 120),
      case when previous.project_id is not null then jsonb_build_object('status', previous.status, 'progress', previous.progress, 'focus', previous.focus) end,
      jsonb_build_object('status', saved.status, 'progress', saved.progress, 'focus', saved.focus),
      gen_random_uuid()::text, jsonb_build_object('operation','roadmap_update','table_label','项目总览','outcome','success')
    );
  end if;

  return jsonb_build_object(
    'project_id', saved.project_id, 'status', saved.status, 'progress', saved.progress, 'focus', saved.focus, 'revision', saved.revision
  );
end $$;

revoke all on function public.admin_project_roadmap_read(uuid) from public, anon, authenticated;
revoke all on function public.admin_project_roadmap_save(uuid,text,text,uuid,text,integer,text) from public, anon, authenticated;
grant execute on function public.admin_project_roadmap_read(uuid) to service_role;
grant execute on function public.admin_project_roadmap_save(uuid,text,text,uuid,text,integer,text) to service_role;

commit;
