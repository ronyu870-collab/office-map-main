begin;
-- Legacy project shares re-run export eligibility before rasterization and on
-- every read. The media dependencies include scene-only pins and team images.
-- A historical local upload is not a reviewed library asset.
do $migration$
begin
  if to_regprocedure('private.pitch_delivery_blockers_before_client_media(uuid,uuid,text,jsonb)') is null then
    alter function private.pitch_delivery_blockers(uuid,uuid,text,jsonb)
      rename to pitch_delivery_blockers_before_client_media;
  end if;
end $migration$;

create or replace function private.pitch_client_media_approved(p_media jsonb)
returns boolean language sql stable set search_path='' as $$
  select not exists (
    select 1 from jsonb_array_elements(p_media) pin
    where not exists (
      select 1 from public.pitch_media_assets m
      join public.pitch_source_pages sp on sp.id=m.source_page_id
      join public.pitch_source_documents d on d.id=sp.document_id
      where (m.id,m.version)=((pin->>'id')::uuid,(pin->>'version')::integer)
        and d.library_managed and d.upload_state='ready' and d.allow_client_export and not d.is_test_data
        and not sp.hidden and m.state='published' and d.state='published'
        and (m.valid_from is null or m.valid_from<=current_date) and (m.valid_until is null or m.valid_until>=current_date)
        and (d.valid_from is null or d.valid_from<=current_date) and (d.valid_until is null or d.valid_until>=current_date)
    )
  )
$$;

create or replace function private.pitch_delivery_blockers(p_actor uuid,p_session uuid,audience text,dependencies jsonb)
returns text[] language plpgsql security definer set search_path='' as $$
declare reasons text[]:=private.pitch_delivery_blockers_before_client_media(p_actor,p_session,audience,dependencies);
begin
  if audience='client' and not ('media_permission'=any(reasons))
    and not private.pitch_client_media_approved(dependencies->'media') then
    return array_append(reasons,'media_permission');
  end if;
  return reasons;
end $$;
revoke all on function private.pitch_delivery_blockers_before_client_media(uuid,uuid,text,jsonb),
  private.pitch_client_media_approved(jsonb), private.pitch_delivery_blockers(uuid,uuid,text,jsonb)
  from public,anon,authenticated,service_role;

-- Keep snapshots and customer contact details behind the existing service-only access checks.
create or replace function private.register_pitch_client_share()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.pitch_v2_client_shares(id,edition,expires_at)
  values(new.id,'client',new.expires_at) on conflict(id) do nothing;
  return new;
end $$;
revoke all on function private.register_pitch_client_share() from public,anon,authenticated;
create or replace trigger register_pitch_client_share after insert on private.pitch_workspace_v2_shares
  for each row execute function private.register_pitch_client_share();
insert into public.pitch_v2_client_shares(id,edition,expires_at)
select id,'client',expires_at from private.pitch_workspace_v2_shares on conflict(id) do nothing;

create or replace function public.pitch_workspace_v2_share_read(p_share uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare link public.pitch_v2_client_shares; snapshot jsonb;
begin
  select * into link from public.pitch_v2_client_shares where id=p_share and edition='client' for share;
  if not found then return null; end if;
  if link.revoked_at is not null then return jsonb_build_object('status','revoked'); end if;
  if link.expires_at<=clock_timestamp() then return jsonb_build_object('status','expired'); end if;
  snapshot:=private.pitch_workspace_v2_share_read(p_share);
  if snapshot->>'status'='ready' then
    snapshot:=snapshot||jsonb_build_object('edition','client','expiresAt',least(link.expires_at,(snapshot->>'expiresAt')::timestamptz));
  end if;
  return snapshot;
end $$;

alter table public.pitch_v2_share_tour_requests add column if not exists request_id uuid,
  add column if not exists company text, add column if not exists buildings text[],
  add column if not exists slot text, add column if not exists name text, add column if not exists contact text,
  add column if not exists created_at timestamptz not null default now();
create unique index if not exists pitch_tour_submission on public.pitch_v2_share_tour_requests(share_id,request_id);
-- The public record and the advisor's existing private inbox commit together.
create or replace function public.pitch_v2_tour_request(
  p_share uuid,p_request uuid,p_buildings text[],p_slot text,p_name text,p_contact text,p_company text
) returns void language plpgsql security definer set search_path='' as $$
begin
  if p_company is not null and (char_length(p_company) not between 1 and 100 or p_company<>btrim(p_company) or p_company ~ '[[:cntrl:]]') then
    raise exception 'PITCH_INVALID' using errcode='22023';
  end if;
  if (public.pitch_workspace_v2_share_read(p_share)->>'status') is distinct from 'ready' then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;
  perform private.pitch_v2_tour_request(p_share,p_request,p_buildings,p_slot,p_name,p_contact);
  insert into public.pitch_v2_share_tour_requests(share_id,request_id,assigned_to,name,company,contact,buildings,slot)
    select p_share,p_request,s.owner_id,p_name,p_company,p_contact,p_buildings,p_slot
    from private.pitch_workspace_v2_shares s where id=p_share
    on conflict(share_id,request_id) do nothing;
  if exists(select from public.pitch_v2_share_tour_requests where share_id=p_share and request_id=p_request and company is distinct from p_company)
    then raise exception 'PITCH_CONFLICT' using errcode='23505'; end if;
end $$;
-- Legacy consumers use the same gate. Only the contract row triggers a notification.
create or replace function public.pitch_v2_tour_request(p_share uuid,p_request uuid,p_buildings text[],p_slot text,p_name text,p_contact text)
returns void language sql security invoker set search_path='' as $$
  select public.pitch_v2_tour_request(p_share,p_request,p_buildings,p_slot,p_name,p_contact,null)
$$;
drop trigger if exists notify_tour on private.pitch_workspace_v2_tour_requests;
revoke all on function public.pitch_workspace_v2_share_read(uuid),public.pitch_v2_tour_request(uuid,uuid,text[],text,text,text,text)
  from public,anon,authenticated;
grant execute on function public.pitch_workspace_v2_share_read(uuid),public.pitch_v2_tour_request(uuid,uuid,text[],text,text,text,text)
  to service_role;
commit;
