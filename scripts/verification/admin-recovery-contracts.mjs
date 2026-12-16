const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const [admin, editor, viewer] = [1, 2, 3].map(id);
const [a, b, c, d, inactive, other, future] = [211, 212, 213, 214, 215, 216, 217].map(id);
const claims = user => `set_config('request.jwt.claims','{"sub":"${user}","session_id":"${user}","role":"authenticated"}',true)`;

export const adminRecoveryContracts = `
begin;
do $$
declare
  prior jsonb; pending jsonb; batch jsonb; next_batch jsonb; cleanup jsonb; note jsonb;
  draft_id bigint; y integer; q integer; snapshot text; blocked boolean;
begin
  perform ${claims(admin)};
  select submission_year,submission_quarter into y,q from private.active_submission_period_v1();
  insert into public.buildings(id,name,is_active,tracking_scope,project_type)
    values('${a}','A 样本楼',true,'tracked','stock'),('${b}','B 样本楼',true,'tracked','stock'),
      ('${c}','C 样本楼',true,'tracked','stock'),('${d}','D 样本楼',true,'tracked','stock'),
      ('${inactive}','停用样本楼',false,'tracked','stock'),('${other}','正常样本楼',true,'tracked','stock');
  insert into public.building_assignments(building_id,project_name,user_id,user_name)
    values('${a}','A 样本楼','${editor}','原负责人');
  prior:=private.assignment_scope_rows_v1('stock',array['${a}','${b}']::uuid[],y,q);
  pending:=private.assignment_scope_versions_v1('stock',array['${a}','${b}']::uuid[],y,q);
  if not exists(select from jsonb_array_elements(public.project_assignment_snapshot_v1('stock',y,q)->'projects') p
    where p->>'id'='${a}' and p->'owner_names'='["原负责人"]'::jsonb
      and p->>'review_version'=pending->>'${a}') then raise exception 'Assignment review data is incorrect'; end if;

  batch:=public.assign_projects_v1('stock',array['${a}','${b}']::uuid[],'${admin}',y,q,pending);
  if batch->>'count'<>'2' then raise exception 'Assignment batch count is incorrect'; end if;
  blocked:=false;
  perform ${claims(viewer)};
  begin perform public.undo_project_assignment_batch_v1((batch->>'batchId')::uuid);
  exception when insufficient_privilege then blocked:=true; end;
  if not blocked then raise exception 'Viewer could undo assignment'; end if;
  perform ${claims(admin)};
  blocked:=false;
  begin perform public.assign_projects_v1('stock',array['${a}','${b}']::uuid[],'${admin}',y,q,pending);
  exception when serialization_failure then blocked:=true; end;
  if not blocked then raise exception 'Stale assignment review accepted'; end if;
  if public.undo_project_assignment_batch_v1((batch->>'batchId')::uuid)->>'count'<>'2' then
    raise exception 'Undo result mismatch';
  end if;
  if prior is distinct from private.assignment_scope_rows_v1('stock',array['${a}','${b}']::uuid[],y,q) then
    raise exception 'Undo did not exactly restore rows and empty scopes';
  end if;
  blocked:=false;
  begin perform public.undo_project_assignment_batch_v1((batch->>'batchId')::uuid);
  exception when serialization_failure then blocked:=true; end;
  if not blocked then raise exception 'Repeat assignment undo accepted'; end if;

  next_batch:=public.assign_projects_v1('stock',array['${a}','${b}']::uuid[],'${admin}',y,q);
  update public.building_assignments set user_name='后来编辑' where building_id='${b}';
  blocked:=false;
  begin perform public.undo_project_assignment_batch_v1((next_batch->>'batchId')::uuid);
  exception when serialization_failure then blocked:=true; end;
  if not blocked or not exists(select from public.building_assignments where building_id='${b}' and user_name='后来编辑') then
    raise exception 'Undo overwrote later edits';
  end if;
  insert into public.future_supplies(id,name,location_lng,location_lat) values('${future}','B1 期未来供应',116,40);
  insert into public.future_supply_assignments(future_supply_id,user_id,user_name,record_year,record_quarter)
    values('${future}','${editor}','未来供应原负责人',y,q);
  prior:=private.assignment_scope_rows_v1('future',array['${future}']::uuid[],y,q);
  next_batch:=public.assign_projects_v1('future',array['${future}']::uuid[],'${admin}',y,q);
  perform public.undo_project_assignment_batch_v1((next_batch->>'batchId')::uuid);
  if prior is distinct from private.assignment_scope_rows_v1('future',array['${future}']::uuid[],y,q) then
    raise exception 'Future assignment undo mismatch';
  end if;

  insert into public.building_assignments(building_id,project_name,user_id,user_name)
    values('${inactive}','停用样本楼','${editor}','原负责人');
  insert into public.update_drafts(user_id,user_name,tab,record_year,record_quarter,draft_data,revision)
    values('${editor}','验证编辑','regular',y,q,jsonb_build_object('${inactive}','{"ask":42}'::jsonb,
      '${other}','{"keep":true}'::jsonb,'__quarterly_meta__',jsonb_build_object('version',2,'year',y,'quarter',q,'revision',7)),7)
    returning id into draft_id;
  snapshot:=public.admin_health_v1()->>'snapshot';
  cleanup:=public.admin_health_v1(snapshot);
  if (cleanup->>'cleared')::integer<2 or exists(select from public.building_assignments where building_id='${inactive}')
    or not exists(select from public.update_drafts where id=draft_id and revision=8
      and draft_data ? '${other}' and not (draft_data ? '${inactive}')) then raise exception 'Cleanup missed scope'; end if;
  if public.admin_health_v1()#>>'{recovery,cleanupId}' is distinct from cleanup->>'cleanupId' then
    raise exception 'Latest recovery receipt missing'; end if;
  blocked:=false;
  perform ${claims(viewer)};
  begin perform public.restore_inactive_cleanup_v1((cleanup->>'cleanupId')::uuid);
  exception when insufficient_privilege then blocked:=true; end;
  if not blocked then raise exception 'Viewer could restore cleanup'; end if;
  perform ${claims(admin)};
  pending:=public.restore_inactive_cleanup_v1((cleanup->>'cleanupId')::uuid);
  if (pending->>'restored')::integer<2
    or not exists(select from public.building_assignments where building_id='${inactive}' and user_id='${editor}')
    or not exists(select from public.update_drafts where id=draft_id and revision=9
      and draft_data->'${inactive}'='{"ask":42}'::jsonb and draft_data->'${other}'='{"keep":true}'::jsonb
      and draft_data#>>'{__quarterly_meta__,revision}'='9') then raise exception 'Cleanup recovery mismatch'; end if;
  blocked:=false;
  begin perform public.restore_inactive_cleanup_v1((cleanup->>'cleanupId')::uuid);
  exception when serialization_failure then blocked:=true; end;
  if not blocked then raise exception 'Repeat cleanup restore accepted'; end if;

  cleanup:=public.admin_health_v1(public.admin_health_v1()->>'snapshot');
  update public.update_drafts set draft_data=jsonb_set(draft_data,'{${other}}','{"keep":"edited"}'),revision=revision+1
    where id=draft_id;
  blocked:=false;
  begin perform public.restore_inactive_cleanup_v1((cleanup->>'cleanupId')::uuid);
  exception when serialization_failure then blocked:=true; end;
  if not blocked or exists(select from public.building_assignments where building_id='${inactive}') then
    raise exception 'Cleanup restore crossed a later draft version'; end if;

  if (select count(*) from public.audit_logs where action_type='ADMIN_DATA_OPERATION' and (
    details->>'operation'='undo_project_assignment_batch' and target_id=batch->>'batchId'
    or details->>'operation'='restore_inactive_assignments_and_drafts'))<2 then
    raise exception 'Recovery audit entries missing'; end if;

  insert into public.building_assignments(building_id,project_name,user_id,user_name)
    values('${a}','A 样本楼','${editor}','验证编辑'),('${b}','B 样本楼','${editor}','验证编辑'),
      ('${c}','C 样本楼','${editor}','验证编辑'),('${d}','D 样本楼','${editor}','验证编辑');
  perform ${claims(editor)};
  select n into note from jsonb_array_elements(public.user_inbox_v1()->'notifications') n where n->>'category'='quarter_open';
  if jsonb_array_length(note->'quarter_buildings') is distinct from 3
    or note#>>'{quarter_buildings,0,id}' is distinct from '${a}'
    or note#>>'{quarter_buildings,2,id}' is distinct from '${future}'
    or note#>>'{quarter_buildings,2,target_href}' is distinct from '/update?buildingId=${future}&kind=future'
    or note->>'target_href' is distinct from '/update?buildingId=${a}&kind=stock' then
    raise exception 'Quarter reminder previews or targets incorrect: %',note;
  end if;
  perform public.user_inbox_v1((note->>'id')::uuid);
  delete from public.building_assignments where building_id='${a}' and user_id='${editor}';
  set local role authenticated;
  if exists(select from public.user_notifications where category='quarter_open') then
    raise exception 'Stale quarter details leaked through direct table access'; end if;
  select n into note from jsonb_array_elements(public.user_inbox_v1()->'notifications') n where n->>'category'='quarter_open';
  reset role;
  if note->>'is_read' is distinct from 'true' or note#>>'{quarter_buildings,0,id}'='${a}' then
    raise exception 'Same-quarter reminder refresh reset read receipt or kept stale building link'; end if;
end $$;
rollback;
`;
