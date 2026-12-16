// Installs actual reviewed source SQL and deterministic rows in a DISPOSABLE DB.
import {readFile} from 'node:fs/promises';
import {addSnapshotFixture} from '../ai-query-authority/snapshot-fixture.mjs';
import {installAi5QuarterlyFixture} from '../ai-query-authority/ai5-fixture.mjs';
import {installUnifiedQueryAuthority,section} from '../ai-query-authority/unified-fixture.mjs';

const load=file=>readFile(new URL('../../migrations/'+file,import.meta.url),'utf8');

export async function installLegacyAiQueryAuthority(sql) {
 const admin = await load('20261113123123_ai_admin_only_access.sql');
 await sql.query(section(admin, 'create or replace function private.ai_query_authority',
   'create or replace function private.ai_audit_console_authority'));
}

export async function ensurePitchExecutionMigrations(sql) {
 const { rows: [state] } = await sql.query(`select
   to_regprocedure('private.ai_query_authority(uuid,uuid,uuid)') is not null as ai,
   to_regprocedure('private.pitch_query_authority(uuid,uuid,uuid)') is not null as pitch,
   to_regprocedure('private.ai_model_budget(uuid,uuid,uuid,text,jsonb)') is not null as ai_budget,
   to_regprocedure('public.pitch_model_budget(uuid,uuid,uuid,text,jsonb)') is not null as pitch_budget`);
 if (!state.ai) return false;
 if (!state.pitch) await sql.query(await load('20261209082014_studio_data_execution.sql'));
 if (state.ai_budget && !state.pitch_budget) await sql.query(await load('20261209082643_studio_model_budget.sql'));
 return true;
}

export async function installPitchDataFixture(db) {
 if (await ensurePitchExecutionMigrations(db.setup)) return;
 for(const file of ['20261113003933_ai_query_audit_foundation.sql','20261113023341_ai_query_authority.sql','20261113063257_ai_query_internal_export_grant.sql'])await db.setup.query(await load(file));
 // Keep the exact current admin-only authority; other audit-console functions are outside this fixture.
 await installLegacyAiQueryAuthority(db.setup);
 await db.setup.query('create or replace function private.is_admin() returns boolean language sql stable security definer set search_path=\'\' as $$select exists(select 1 from public.user_roles where user_id=auth.uid() and role=\'admin\')$$');
 await addSnapshotFixture(db);await installAi5QuarterlyFixture(db.setup,load);
 // Preserve the reviewed public metadata entry point while retaining the newer
 // formal-source implementation installed above; needed by Pitch NL routing.
 const periodMigration=await load('20261115103701_ai_query_available_periods.sql');
 const wrapper=periodMigration.match(/create function public\.ai_query_available_periods\([\s\S]*?\$\$;/)?.[0];
 if(!wrapper)throw new Error('Missing reviewed period wrapper');
 await db.setup.query(wrapper);
 await db.setup.query('revoke all on function private.ai_query_available_periods(uuid,uuid,uuid,text,text[],text,text[],uuid[]),public.ai_query_available_periods(uuid,uuid,uuid,text,text[],text,text[],uuid[]) from public,anon,authenticated;grant execute on function private.ai_query_available_periods(uuid,uuid,uuid,text,text[],text,text[],uuid[]),public.ai_query_available_periods(uuid,uuid,uuid,text,text[],text,text[],uuid[]) to service_role');
 await ensurePitchExecutionMigrations(db.setup);
}

// The generation adapter uses current query authority. Keep historical Pitch
// workspace, inventory and share SQL fixtures isolated from this setup.
export async function installUnifiedPitchDataFixture(db) {
 await installPitchDataFixture(db);
 await installUnifiedQueryAuthority(db.setup,{pitch:true});
}
