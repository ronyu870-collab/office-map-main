-- Autocommit only. Send each statement separately. Existing indexes cover
-- chronological paging, users, sessions, devices, IPs and legacy target keys.
-- Keep action/module filters and sparse object, batch and operation lookups.
-- Historical metadata is unbounded text. Omit exceptionally wide keys from
-- these secondary indexes, never reject/truncate a business event for a B-tree.
create index concurrently if not exists audit_logs_module_time on public.audit_logs(module,occurred_at desc,id desc) where octet_length(module)<=2048;
create index concurrently if not exists audit_logs_action_time on public.audit_logs(action_type,occurred_at desc,id desc) where octet_length(action_type)<=2048;
create index concurrently if not exists audit_logs_object_time on public.audit_logs(object_type,object_id,occurred_at desc,id desc) where object_id is not null and octet_length(object_id)+coalesce(octet_length(object_type),0)<=2048;
create index concurrently if not exists audit_logs_batch_time on public.audit_logs(batch_id,user_id,occurred_at desc,id desc) where batch_id is not null and octet_length(batch_id)+coalesce(octet_length(user_id),0)<=2048;
create index concurrently if not exists audit_logs_operation_time on public.audit_logs(operation_id,occurred_at desc,id desc) where operation_id is not null and octet_length(operation_id)<=2048;
