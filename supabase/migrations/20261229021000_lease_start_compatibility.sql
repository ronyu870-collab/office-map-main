-- The mainline migration already created the lease columns, views, grants,
-- both CHECK constraints and all four UTC fingerprint sites. Never replay it.
-- Patch only the installed revision body, keeping the audit isolation wrapper
-- and any other reviewed changes. No table rewrite or data backfill is needed.
begin;
set local lock_timeout='100ms';
lock table public.lease_transactions in access share mode nowait;
do $migration$
declare
  snapshot text:=pg_get_functiondef('private.ai_lease_research_snapshot(uuid,uuid,uuid,text)'::regprocedure);
  ih_snapshot text:=pg_get_functiondef('private.ih_ai_lease_research_snapshot(jsonb,uuid,uuid,uuid,text)'::regprocedure);
  revision text:=pg_get_functiondef('private.change_lease_version_v1(text,uuid,timestamptz,jsonb,text,text)'::regprocedure);
  fingerprint constant text:='private.lease_read_fingerprint_v1(v)';
  entry_step constant text:='if source_id_arg is null or op not in';
  pair_step constant text:=$step$or (patch ? 'is_lease_start_unknown' and jsonb_typeof(patch->'is_lease_start_unknown') <> 'boolean')$step$;
  normalize constant text:=$normalize$
    if op='revise' and patch->>'lease_start_month' ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
      patch:=jsonb_set(patch,'{lease_start_month}',to_jsonb((patch->>'lease_start_month')||'-01'));
    end if;
    $normalize$;
  strict_month constant text:=$guard$
      or (patch->>'lease_start_month' is not null and patch->>'lease_start_month' !~ '^[0-9]{4}-(0[1-9]|1[0-2])-01$')$guard$;
begin
  if cardinality(string_to_array(snapshot,fingerprint))<>2
    or cardinality(string_to_array(ih_snapshot,fingerprint))<>2
    or cardinality(string_to_array(revision,fingerprint))<>3
    or cardinality(string_to_array(revision,entry_step))<>2
    or cardinality(string_to_array(revision,pair_step))<>2
    or position('LEASE_START_CANNOT_CLEAR' in revision)=0
    or position('INVALID_LEASE_START_PAIR' in revision)=0
    or (select count(*) from pg_constraint where conrelid='public.lease_transactions'::regclass and convalidated
      and conname in ('lease_start_month_first_day','lease_start_unknown_excludes_month'))<>2 then
    raise exception 'LEASE_START_COMPATIBILITY_CONTRACT_MISMATCH';
  end if;
  -- YYYY-MM and YYYY-MM-01 must resolve to one immutable request body.
  -- The historical pair and cannot-clear markers alone are not proof of this fix.
  if position(normalize||entry_step in revision)>0 and position(pair_step||strict_month in revision)>0 then return; end if;
  if position(normalize in revision)>0 or position(strict_month in revision)>0 then
    raise exception 'LEASE_START_PARTIAL_COMPATIBILITY_PATCH';
  end if;
  revision:=replace(revision,entry_step,normalize||entry_step);
  revision:=replace(revision,pair_step,pair_step||strict_month);
  execute revision;
end $migration$;
commit;

-- Verify the committed change independently in a new snapshot. The P0 writer
-- already accepts both request shapes, including during the upgrade window.
begin read only;
set local lock_timeout='100ms';
do $verify$
declare
  writer regprocedure:='public.submit_lease_transaction_draft_v1(jsonb,jsonb)'::regprocedure;
  revision text:=pg_get_functiondef('private.change_lease_version_v1(text,uuid,timestamptz,jsonb,text,text)'::regprocedure);
begin
  if position('patch:=jsonb_set(patch,''{lease_start_month}''' in revision)=0
    or position('lease_start_month'' !~ ''^[0-9]{4}-(0[1-9]|1[0-2])-01$''' in revision)=0
    or position('LEASE_START_REQUIRED' in pg_get_functiondef(writer))=0
    or position('lease_receipt_not_confirmed' in pg_get_functiondef(writer))=0
    or (select prosecdef from pg_proc where oid=writer)
    or not has_function_privilege('authenticated',writer,'EXECUTE')
    or has_function_privilege('anon',writer,'EXECUTE')
    or not exists (select from pg_trigger where tgrelid='public.lease_transactions'::regclass
      and tgname='workspace_lease_creation_receipt' and tgenabled='O') then
    raise exception 'LEASE_START_COMPATIBILITY_VERIFICATION_FAILED';
  end if;
end $verify$;
commit;
