import { AUDIT_EVENT_REGISTRY, READING_FILE_ACTIONS, READING_TRAIL_ACTIONS } from '@/src/utils/auditRegistry';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
type AuditQuery=ReturnType<ReturnType<SupabaseClient['from']>['select']>;
export const TRAIL_ACTIONS=[...READING_TRAIL_ACTIONS,'SUBMIT_QUARTERLY_DATA','PAGE_VIEW','ENTER_MODULE','MAP_FILTER','SEARCH','VIEW_BUILDING','VIEW_BUILDING_CONTACT','VIEW_BUILDING_TREND','VIEW_BUILDING_SECTION','VIEW_BUILDING_MATERIALS','VIEW_MATERIAL_ORIGINAL','VIEW_BI_CHART','OPEN_LEASE_FORM','LOOKUP_LEASE_COMPANY_HISTORY','VIEW_USER_SUBMISSION','CLIENT_MUTATION_OBSERVED'];
export const OVERRIDE_ACTIONS=['DRAFT_ADMIN_RESTORE','ADMIN_QUARTERLY_OVERRIDE','LEASE_TRANSACTION_VOID','LEASE_TRANSACTION_RESTORE','USER_OFFBOARDED_AND_RELEASED'];
export const REVISION_ACTIONS=['LEASE_TRANSACTION_REVISE','LEASE_TRANSACTION_UPDATE'];
export const OVERRIDE_FILTER=`action_type.in.(${OVERRIDE_ACTIONS.join(',')}),and(action_type.in.(${REVISION_ACTIONS.join(',')}),or(is_admin_override.eq.true,and(is_admin_override.is.null,details->>is_admin_override.eq.true)))`;
export const DATABASE_ACTIONS=['AI_FIELD_FILL','ADMIN_FIELD_CHANGE','QUARTERLY_RECORD_INSERT','QUARTERLY_RECORD_UPDATE','QUARTERLY_RECORD_DELETE','DB_INSERT','DB_UPDATE','DB_DELETE','QUARTERLY_PUBLISH','QUARTERLY_PATCH','QUARTERLY_ROLLBACK','LEASE_TRANSACTION_VOID','LEASE_TRANSACTION_RESTORE','LEASE_TRANSACTION_UPDATE','LEASE_TRANSACTION_INSERT','LEASE_TRANSACTION_DELETE','METRICS_INSERT','METRICS_UPDATE','METRICS_DELETE','LEASE_EXPIRY_REVIEW_SAVE','BUILDING_INSERT','BUILDING_UPDATE','BUILDING_DELETE'];
export const FILE_ACTIONS=[...new Set([...READING_FILE_ACTIONS,'VIEW_BUILDING_MATERIALS','VIEW_MATERIAL_ORIGINAL','OSS_FILE_ACCESS','OSS_FILE_DOWNLOAD','OSS_UPLOAD','OSS_DELETE','OSS_BATCH_DELETE','OSS_CREATE_FOLDER','OSS_MOVE','EXPORT_DATA','EXPORT_LEASE_TRANSACTIONS','EXPORT_BACKUP','EXPORT_MAP_DATA','EXPORT_REPORT','EXPORT_TABLE','EXPORT_CHART','UPLOAD_FILE','DELETE_FILE','IMPORT_DATA','SALES_MATERIAL_IMPORT','SALES_MATERIAL_ACCESS','SALES_MATERIAL_DOWNLOAD','BUILDING_PHOTO_IMPORT','BUILDING_PHOTO_STORAGE_BACKFILL','BUILDING_PHOTO_STORAGE_BACKFILL_RECEIPT','BUILDING_PHOTO_STORAGE_BACKFILL_BACKUP','EXPORT_BUILDING_COMPARISON','AUDIT_EXPORT','PPT_STUDIO_EXPORT','PITCH_EXPORT','RESEARCH_REPORT_EXPORT','AI_ARTIFACT_DOWNLOAD'])];
export const AUTH_ACTIONS = ['LOGIN', 'LOGIN_FAILED', 'LOGOUT'];
export const AUDIT_EXPORT_ACTIONS = [
 'EXPORT_DATA','EXPORT_LEASE_TRANSACTIONS','EXPORT_BACKUP','EXPORT_MAP_DATA','EXPORT_REPORT','EXPORT_TABLE',
 'EXPORT_CHART','EXPORT_BUILDING_COMPARISON','AUDIT_EXPORT','AI_AUDIT_EXPORT','OSS_FILE_DOWNLOAD',
 'SALES_MATERIAL_DOWNLOAD','BUILDING_PHOTO_DOWNLOAD','STACKING_PLAN_EXPORT','STACKING_PLAN_ORIGINAL_DOWNLOAD',
 'PPT_STUDIO_EXPORT','PITCH_EXPORT','RESEARCH_REPORT_EXPORT','AI_ARTIFACT_DOWNLOAD',
];
export const AUDIT_DELETE_ACTIONS = [
 'DB_DELETE','DATA_DELETE','DELETE_PROJECT','OSS_BATCH_DELETE','OSS_DELETE','DELETE_FILE','DELETE_NOTICE',
 'DELETE_USER','BUILDING_DELETE','LEASE_TRANSACTION_DELETE','METRICS_DELETE','QUARTERLY_RECORD_DELETE',
 'PPT_TEAM_SLIDE_DELETE','PITCH_WORKSPACE_DELETE','DEV_PLAN_DELETE',
];
export const AUDIT_PERMISSION_ACTIONS = ['CREATE_USER','UPDATE_USER','DELETE_USER','USER_PERMISSION_CHANGE','AUDIT_ACCESS_CHANGE','AI_GRANT_UPDATE'];
export const AUDIT_DENIAL_FILTER = 'audit_outcome.eq.denied,action_type.in.(CLIENT_ACCESS_DENIED,ACCESS_DENIED),and(audit_outcome.is.null,or(action_type.eq.ACCESS_DENIED,details->>blocked.eq.true,details->>outcome.eq.denied,details->>business_outcome.eq.denied))';
export const AUDIT_FAILURE_FILTER = 'audit_outcome.eq.failed,action_type.eq.CLIENT_MUTATION_FAILED,and(audit_outcome.is.null,or(request_source.is.null,request_source.neq.frontend),or(error_message.not.is.null,details->>success.eq.false,details->>outcome.in.(failed,failure,error),details->>business_outcome.eq.failed))';
export const AUDIT_PARTIAL_FILTER = 'audit_outcome.eq.partial,and(audit_outcome.is.null,request_source.neq.frontend,or(details->>outcome.eq.partial,details->>business_outcome.eq.partial))';

export const PEOPLE_ACTIONS=['CREATE_USER','DELETE_USER','UPDATE_USER','USER_PERMISSION_CHANGE','CHANGE_PASSWORD','IMPERSONATE_START','IMPERSONATE_END','impersonate_start','impersonate_end','AUDIT_ACCESS_CHANGE','AI_GRANT_UPDATE'];
export const HIGH_RISK_ACTIONS=['DRAFT_ADMIN_RESTORE','DRAFT_PERMISSION_DENIED','DRAFT_AUTHORIZE_RESTORE','DRAFT_DISCARD',...PEOPLE_ACTIONS,'DELETE_PROJECT','DB_DELETE','BUILDING_DELETE','LEASE_TRANSACTION_DELETE','OSS_DELETE','OSS_BATCH_DELETE','ACCESS_DENIED','BUSINESS_ACCESS_DENIED','CLIENT_ACCESS_DENIED','CLIENT_MUTATION_UNCONFIRMED','CLIENT_MUTATION_FAILED','BUSINESS_REQUEST_FAILED','EXPORT_BACKUP','AUDIT_EXPORT','EXPORT_LEASE_TRANSACTIONS','PPT_STUDIO_EXPORT','PITCH_EXPORT','RESEARCH_REPORT_EXPORT','AI_ARTIFACT_DOWNLOAD','PITCH_SHARE_CREATE','PITCH_SHARE_UPDATE','PITCH_SHARE_REVOKE','PPT_TEAM_SLIDE_DELETE','PITCH_WORKSPACE_DELETE','AI_CONFIG_UPDATE','SYSTEM_CONFIG_UPDATE'];
export const HIGH_RISK_FILTER=`action_type.in.(${HIGH_RISK_ACTIONS.join(',')}),error_message.not.is.null,actor_kind.eq.unknown,${AUDIT_DENIAL_FILTER}`;
const string=z.string().max(500).default('');
export const auditFiltersSchema=z.strictObject({
 view:z.enum(['all','overrides','important','user','files','admin','database','trail','security','people']).default('user'),
 signal:z.enum(['exports','deletes','permissions','denials','failures','unknown']).optional(),
 users:z.array(z.string().max(320)).max(300).nullable().default(null), excludedUsers:z.array(z.string().max(320)).max(300).nullable().default(null),
 excludeCodex:z.boolean().default(true),action:string,module:string,object:string,ip:string,device:string,
 session:z.union([z.uuid(),z.literal('')]).default(''),deviceType:z.enum(['','desktop','mobile','tablet','unknown']).default(''),
 from:z.union([z.iso.datetime({offset:true}),z.literal('')]).default(''),to:z.union([z.iso.datetime({offset:true}),z.literal('')]).default(''),
 highRisk:z.boolean().default(false),tier:z.enum(['','A','B']).default(''),outcome:z.enum(['','success','failed','denied','observed','partial']).default(''),
 evidence:z.enum(['','server_authoritative','client_observed']).optional(),
 source:z.string().max(60).regex(/^[a-z_]*$/).optional(),
 quarter:z.string().regex(/^(?:[12]\d{3} Q[1-4])?$/).optional(),
 targetTable:string,targetId:string,operationId:z.string().max(100).regex(/^[A-Za-z0-9:_-]*$/).default(''),
});
export type AuditFilters=z.infer<typeof auditFiltersSchema>;
/** Shared bounded server-side filter semantics for list and export. Values go through the SDK, never raw OR interpolation. */
export function applyAuditFilters(query:AuditQuery,f:AuditFilters):AuditQuery {
 if(f.view==='overrides') query=query.or(OVERRIDE_FILTER);
 if(f.view==='admin') query=query.in('action_type',['ADMIN_DATA_OPERATION','SYSTEM_CONFIG_UPDATE']);
 if(f.view==='files') query=query.in('action_type',FILE_ACTIONS);
 if(f.view==='people') query=query.in('action_type',PEOPLE_ACTIONS);
 if(f.view==='database') query=query.or(`request_source.eq.database_trigger,action_type.in.(${DATABASE_ACTIONS.join(',')})`);
 if(f.view==='trail') query=query.in('action_type',TRAIL_ACTIONS);
 if(f.view==='important') query=query.not('action_type','in',`(${[...new Set([...TRAIL_ACTIONS,...AUTH_ACTIONS])].join(',')})`);
 if(f.signal==='exports') query=query.in('action_type',AUDIT_EXPORT_ACTIONS);
 if(f.signal==='deletes') query=query.in('action_type',AUDIT_DELETE_ACTIONS);
 if(f.signal==='permissions') query=query.in('action_type',AUDIT_PERMISSION_ACTIONS);
 if(f.signal==='denials') query=query.or(AUDIT_DENIAL_FILTER);
 if(f.signal==='failures')query=query.or([AUDIT_FAILURE_FILTER,AUDIT_PARTIAL_FILTER].join(','));
 if(f.signal==='unknown') query=query.eq('actor_kind','unknown');
 if(f.view==='security'||f.highRisk) query=query.or(HIGH_RISK_FILTER);
 if(f.view==='user') {
  for(const action of new Set(['ADMIN_DATA_OPERATION',...DATABASE_ACTIONS,...TRAIL_ACTIONS,...AUTH_ACTIONS])) query=query.neq('action_type',action);
  query=query.or('request_source.neq.database_trigger,request_source.is.null');
 }
 if(f.users)query=query.in('user_id',f.users);
 else if(f.excludedUsers)for(const id of f.excludedUsers)query=query.neq('user_id',id);
 if(f.excludeCodex&&!f.users)query=query.neq('user_id','codex');
 if(f.module==='ai'||f.module==='intelligence')query=query.in('module',['ai','intelligence']);
 else if(f.module)query=query.eq('module',f.module);
 if(f.evidence==='client_observed')query=query.or('evidence.eq.client_observed,request_source.eq.frontend');
 if(f.evidence==='server_authoritative')query=query.or('and(evidence.eq.server_authoritative,or(request_source.is.null,request_source.neq.frontend)),and(evidence.is.null,request_source.in.(server,server_rpc,database_trigger))');
 if(f.source==='server')query=query.in('audit_source',['server','server_rpc']);
 else if(f.source==='database')query=query.in('audit_source',['database','database_trigger']);
 else if(f.source==='authorized_tool')query=query.in('audit_source',['authorized_tool','chatgpt_mcp']);
 else if(f.source)query=query.eq('audit_source',f.source);
 if(f.quarter && /^[12]\d{3} Q[1-4]$/.test(f.quarter)) {
  const year=f.quarter.slice(0,4), number=f.quarter.slice(-1);
  query=query.or(`quarter.eq.${f.quarter},and(quarter.is.null,or(and(details->>record_year.eq.${year},details->>record_quarter.in.(${number},Q${number})),and(details->>year.eq.${year},details->>quarter.in.(${number},Q${number}))))`);
 }
 for(const [column,value] of [['action_type',f.action],['auth_session_id',f.session],['device_type',f.deviceType]])if(value)query=query.eq(column,value);
 for(const [column,value] of [['target_name',f.object],['ip_address',f.ip],['client_device_id',f.device]])if(value.trim())query=query.ilike(column,`%${value.trim().replaceAll('\\','\\\\').replaceAll('%','\\%').replaceAll('_','\\_')}%`);
 const businessTypes:Record<string,string>={buildings:'building',building:'building',future_supplies:'future_supply',
   future_supply:'future_supply',lease_transactions:'lease_transaction',lease_transaction:'lease_transaction'};
 const kind=Object.hasOwn(businessTypes,f.targetTable) ? businessTypes[f.targetTable] : '';
 if(kind && /^[a-zA-Z0-9:_-]{1,128}$/.test(f.targetId)){
  const table=kind==='building'?'buildings':kind==='future_supply'?'future_supplies':'lease_transactions';
  const field=kind==='building'?'building_id':kind==='future_supply'?'future_supply_id':'family_id';
  query=query.or(`and(object_type.eq.${kind},object_id.eq.${f.targetId}),and(object_id.is.null,or(and(target_table.eq.${table},target_id.eq.${f.targetId}),details->>${field}.eq.${f.targetId}))`);
 } else if(!f.targetTable && /^[a-zA-Z0-9:_-]{1,128}$/.test(f.targetId)) {
  query=query.or(`object_id.eq.${f.targetId},target_id.eq.${f.targetId}`);
 } else {
  if(f.targetTable)query=query.eq('target_table',f.targetTable);
  if(f.targetId)query=query.eq('target_id',f.targetId);
 }
 if(f.operationId)query=query.or(`operation_id.eq.${f.operationId},batch_id.eq.${f.operationId},event_id.eq.${f.operationId},and(operation_id.is.null,or(details->>operation_id.eq.${f.operationId},details->>request_id.eq.${f.operationId},details->>correlation_id.eq.${f.operationId},details->>event_group.eq.${f.operationId}))`);
 if(f.outcome==='observed')query=query.or('audit_outcome.eq.observed,and(audit_outcome.is.null,request_source.eq.frontend)');
 else if(f.outcome==='denied')query=query.or(AUDIT_DENIAL_FILTER);
 else if(f.outcome==='failed')query=query.or(AUDIT_FAILURE_FILTER);
 else if(f.outcome) {
  const legacy=f.outcome==='success'
   ?'and(or(details->>outcome.eq.success,request_source.eq.database_trigger),or(details->>business_outcome.is.null,details->>business_outcome.eq.success))'
   :`or(details->>outcome.eq.${f.outcome},details->>business_outcome.eq.${f.outcome})`;
  query=query.or(`audit_outcome.eq.${f.outcome},and(audit_outcome.is.null,request_source.neq.frontend,${legacy})`);
 }
 if(f.from)query=query.gte('occurred_at',f.from);
 if(f.to)query=query.lte('occurred_at',f.to);
 if(f.tier){
  const entries=Object.entries(AUDIT_EVENT_REGISTRY);
  const critical=entries.filter(([,d])=>d.tier==='A').flatMap(([key])=>[key,key.toLowerCase()]);
  const ordinary=entries.filter(([,d])=>d.tier!=='A').flatMap(([key])=>[key,key.toLowerCase()]);
  const words=['DELETE','PERMISSION','GRANT','REVOKE','IMPORT','PASSWORD','BACKUP','CONFIG','ROLE','EXPORT'];
  // Same conservative fallback as auditDefinition; explicit ordinary exports win.
  const legacy=f.tier==='A'
   ?`or(action_type.in.(${critical.join(',')}),and(action_type.not.in.(${ordinary.join(',')}),or(${words.map(word=>`action_type.ilike.*${word}*`).join(',')})))`
   :`and(action_type.not.in.(${critical.join(',')}),or(action_type.in.(${ordinary.join(',')}),and(${words.map(word=>`action_type.not.ilike.*${word}*`).join(',')})))`;
  query=query.or(`audit_tier.eq.${f.tier},and(audit_tier.is.null,${legacy})`);
 }

 return query;
}
