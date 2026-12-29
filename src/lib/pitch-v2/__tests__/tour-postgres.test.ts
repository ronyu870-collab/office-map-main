// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it } from 'vitest';

// Isolated local cluster. Use real media, inventory and share gates with synthetic upstream decisions.
const setup = `
create role anon;
create role authenticated;
create role service_role;
create schema private;
create schema auth;
create table auth.users(id uuid primary key);
create table public.pitch_projects(id uuid primary key, created_by uuid, version integer);
create table private.pitch_events(actor_id uuid,session_id uuid,action text,target_id text,after_value jsonb);
create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
create function private.pitch_session() returns uuid language sql as $$ select null::uuid $$;
-- The inventory gate runs before the client-media gate even for media-only requests.
create table public.pitch_content_assets(id uuid primary key, generated_project_id uuid);
create table public.pitch_business_generations(project_id uuid primary key, snapshots jsonb);
create function private.pitch_business_data_allowed(uuid,uuid,jsonb) returns boolean language sql as $$ select false $$;
create function private.pitch_delivery_blockers(uuid,uuid,text,jsonb) returns text[] language sql as $$ select '{}'::text[] $$;
create function private.pitch_project_visible(uuid,uuid,uuid,text) returns boolean language sql as $$ select true $$;
create function private.pitch_studio_access(uuid,uuid,jsonb) returns jsonb language sql as $$ select '{"projectVersion":1,"audienceAllowed":true,"pages":[{"id":"1","reasons":[]}]}'::jsonb $$;
`;
const verify = `
do $$
declare actor uuid:=gen_random_uuid(); pr uuid:=gen_random_uuid(); link uuid; req uuid:=gen_random_uuid();
begin
assert 'source_permission'=any(private.pitch_delivery_blockers(actor,gen_random_uuid(),'client',
  '{"inventoryRefs":[{}]}'::jsonb));
assert 'media_permission'=any(private.pitch_delivery_blockers(actor,gen_random_uuid(),'client',
  jsonb_build_object('media',jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'version',1)))));
insert into auth.users values(actor);
insert into public.pitch_projects values(pr,actor,1);
link:=(public.pitch_workspace_v2_share_create(actor,gen_random_uuid(),gen_random_uuid(),pr,1,7,
'{"format":"pitch-v2-presentation/1","title":"客户提案","tourBuildings":["正大中心"],"slides":[{"id":"1","interaction":{"kind":"closing-contact"}}]}'::jsonb,true)->>'id')::uuid;
assert public.pitch_workspace_v2_share_read(link)->>'status'='ready';
for i in 1..2 loop
perform public.pitch_v2_tour_request(link,req,array['正大中心'],'flexible','陈女士','chen-wechat','春和咨询');
end loop;
assert (select count(*) from public.pitch_v2_share_tour_requests where share_id=link and assigned_to=actor and company='春和咨询' and follow_up_status='pending')=1;
assert (select count(*) from private.pitch_workspace_v2_tour_requests where share_id=link)=1;
update public.pitch_v2_client_shares set expires_at=now()-interval '1 day' where id=link;
assert public.pitch_workspace_v2_share_read(link)->>'status'='expired';
update public.pitch_v2_client_shares set revoked_at=now() where id=link;
assert public.pitch_workspace_v2_share_read(link)->>'status'='revoked';
begin
perform public.pitch_v2_tour_request(link,gen_random_uuid(),array['正大中心'],'flexible','陈女士','chen-wechat','春和咨询');
raise exception 'revoked booking succeeded';
exception when insufficient_privilege then null; end;
raise notice 'Verified active, duplicate booking, company, assigned owner, expiry, revocation, denied booking';
end $$;
`;
const read = (name: string) => readFileSync(join('supabase/migrations', name + '.sql'), 'utf8');
const bin = process.env.PITCH_TEST_PG_BIN ?? process.env.AI_TRACE_PG_BIN;
it.runIf(bin)('stores a single assigned tour and enforces expiry and revocation in Postgres', () => {
  const dir = mkdtempSync(join(process.env.AI_TRACE_PG_TMP || tmpdir(), 'tour-'));
  const data = join(dir, 'db');
  const run = (tool: string, ...args: string[]) => execFileSync(join(bin!, tool), ['-D', data, ...args], { stdio: 'pipe' });
  let started = false;
  try {
    run('initdb', '-U', 'postgres', '-A', 'trust', '--no-locale', '-E', 'UTF8');
    run('pg_ctl', '-l', join(dir, 'server.log'), '-o', "-h '' -k " + dir + " -p 54595", '-w', 'start');
    started = true;
    const contracts = read('20261215133000_phase2_clear_legacy_ai_and_share_contracts').split('-- Only the retired')[0];
    // The bridge also upgrades the earlier client-media gate. Load its actual prerequisites in the empty cluster.
    const foundation = read('20261125165826_pitch_studio_foundation');
    const media = foundation.slice(foundation.indexOf('create table public.pitch_asset_categories'),
      foundation.indexOf('create table public.pitch_content_assets'));
    const library = read('20261125182357_pitch_studio_material_library')
      .split('alter table public.pitch_source_pages add column asset_id')[0];
    const inventory = read('20261201173000_pitch_proposal_inventory');
    const binding = inventory.slice(inventory.indexOf('create function private.pitch_inventory_ref_bound('),
      inventory.indexOf('create function private.pitch_inventory_pins_valid('));
    const blockers = inventory.slice(inventory.indexOf('alter function private.pitch_delivery_blockers('),
      inventory.indexOf('alter function private.pitch_share_page_allowed('));
    const bridge = read('20261215201500_pitch_delivery_share_bridge');
    const input = [setup, media, library, binding, blockers, read('20261207041106_pitch_v2_client_shares'), read('20261208022000_pitch_v2_share_engagement'),
      contracts, 'commit;', bridge, bridge, verify].join('\n');
    execFileSync(join(bin!, 'psql'), ['-X', '-v', 'ON_ERROR_STOP=1', '-h', dir, '-p', '54595', '-U', 'postgres', 'postgres'], { input, stdio: 'pipe' });
  } finally {
    if (started) run('pg_ctl', '-m', 'fast', '-w', 'stop');
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
