begin;

-- PPT Studio internal delivery is authorized by the Pitch generation grant.
-- Preserve the original AI query authority and its result for standalone AI.
create or replace function private.pitch_query_authority(p_actor uuid,p_effective uuid,p_session uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare control_revision uuid; control_version text; pitch_enabled boolean; pitch_revision uuid; pitch_grants jsonb; authority jsonb;
begin
  if p_actor is null or p_actor is distinct from p_effective then
    return jsonb_build_object('allowed',false);
  end if;
  select c.enabled,c.revision into pitch_enabled,pitch_revision from private.pitch_control c where c.singleton for share;
  select c.revision,c.policy_version into control_revision,control_version
    from private.ai_query_control c where c.singleton and c.enabled for share;
  if not found then return jsonb_build_object('allowed',false); end if;
  perform 1 from auth.users u join public.user_roles r on r.user_id=u.id
    where u.id=p_actor and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=clock_timestamp()) and r.role='admin' for share of u,r;
  if not found then return jsonb_build_object('allowed',false); end if;
  perform 1 from auth.sessions s where s.id=p_session and s.user_id=p_actor
    and (s.not_after is null or s.not_after>clock_timestamp()) for share;
  if not found then return jsonb_build_object('allowed',false,'reason','session'); end if;
  perform 1 from private.pitch_grants g where g.user_id=p_actor order by g.id for share;
  if pitch_enabled is distinct from true
    or not private.pitch_access(p_actor,p_session,null,null,null,null,'generate') then
    return jsonb_build_object('allowed',false);
  end if;
  perform 1 from private.ai_query_grants g where g.user_id=p_actor for share;
  if found then
    authority:=private.ai_query_authority(p_actor,p_effective,p_session);
    if authority->>'allowed'='true' and not (authority->'capabilities' ? 'export:internal') then
      -- This capability applies only after the PPT generation grant and the
      -- explicit AI data scope have both been verified. Keep the source revision
      -- so the same data limits, expiry and revocations apply to existing drafts.
      authority:=jsonb_set(authority,'{capabilities}',(authority->'capabilities')||jsonb_build_array('export:internal'));
    end if;
    return authority;
  end if;
  if not private.pitch_access(p_actor,p_session,null,null,'北京',null,'generate') then
    return jsonb_build_object('allowed',false);
  end if;
  select jsonb_agg(jsonb_build_array(to_jsonb(g),g.valid_until>clock_timestamp()) order by g.id)
    into pitch_grants from private.pitch_effective_grants(p_actor) g;
  return jsonb_build_object('allowed',true,'access_policy','pitch-admin-default/1',
    'actor_id',p_actor,'effective_user_id',p_effective,'session_id',p_session,
    'policy_version','pitch-admin-default/1',
    'permission_revision',encode(sha256(convert_to(jsonb_build_array(
      'pitch-admin-default/1',control_revision,control_version,p_actor,pitch_enabled,pitch_revision,pitch_grants)::text,'UTF8')),'hex'),
    'capabilities',array['query:catalog','query:quarter','export:internal'],
    'fields',array['totalArea','vacantArea','netEffectiveRent'],
    'all_submarkets',true,'submarkets','[]'::jsonb,'all_buildings',true,'building_ids','[]'::jsonb);
end $$;

commit;
