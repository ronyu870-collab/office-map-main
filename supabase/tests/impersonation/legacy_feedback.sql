-- Before migration: identical display email, different levels of proof.
insert into auth.users(id,email) values
  ('16100000-0000-4000-8000-000000000001','legacy-new@example.invalid'),
  ('16100000-0000-4000-8000-000000000002','legacy-old@example.invalid');
insert into public.admin_issues(title,source,created_by) values
  ('legacy confirmed','user_feedback','legacy-old@example.invalid'),
  ('legacy ambiguous','user_feedback','legacy-old@example.invalid');
insert into public.audit_logs(user_id,action_type,request_source,module,target_table,target_id,new_values,details)
  select '16100000-0000-4000-8000-000000000001','DB_INSERT','database_trigger','feedback','admin_issues',
    i.id::text,to_jsonb(i),'{"evidence":"transaction_committed","outcome":"success"}'
  from public.admin_issues i where title='legacy confirmed';
insert into public.audit_logs(user_id,action_type,request_source,module,target_table,target_id,new_values,details)
  select '16100000-0000-4000-8000-000000000002','FEEDBACK_SUBMITTED','web','feedback','admin_issues',
    i.id::text,to_jsonb(i),'{"evidence":"transaction_committed","outcome":"success"}'
  from public.admin_issues i where title='legacy ambiguous';
