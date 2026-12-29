import {expect,it} from 'vitest';
import {createClient} from '@supabase/supabase-js';
import {applyAuditFilters,auditFiltersSchema} from '../query';
import {auditOutcome,auditDefinition} from '@/src/utils/auditRegistry';
it('keeps historical lowercase critical events and conservative fallback in the actual SDK filter URL',async()=>{
 const requests:URL[]=[];
 const client=createClient('https://example.supabase.co','synthetic',{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:async input=>{
  requests.push(new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url));return Response.json([]);
 }}});
 await applyAuditFilters(client.from('audit_logs').select('id'),auditFiltersSchema.parse({view:'all',excludeCodex:false,tier:'A'}));
 const critical=requests[0].searchParams.get('or');expect(critical).toContain('impersonate_start');expect(critical).toContain('DB_UPDATE');expect(critical).toContain('action_type.ilike.*DELETE*');
 expect(auditDefinition('impersonate_start').tier).toBe('A');expect(auditDefinition('FUTURE_SENSITIVE_EXPORT').tier).toBe('A');expect(auditDefinition('EXPORT_TEMPLATE').tier).toBe('B');
 await applyAuditFilters(client.from('audit_logs').select('id'),auditFiltersSchema.parse({view:'all',excludeCodex:false,tier:'B'}));
 const ordinary=requests[1].searchParams.get('or');expect(ordinary).toContain('export_template');expect(ordinary).toContain('action_type.not.ilike.*DELETE*');
});

it('does not present a durably recorded partial business result as full success',()=>{
 expect(auditOutcome({request_source:'server',details:{outcome:'success',business_outcome:'partial'}})).toBe('部分完成');
 expect(auditOutcome({request_source:'server',details:{outcome:'success',business_outcome:'failed'}})).toBe('失败');
 expect(auditOutcome({request_source:'frontend',details:{outcome:'success',business_outcome:'partial'}})).toBe('客户端报告');
});
it('finds all canonical downloads, photos and content observations in files and correlates their stages',async()=>{
 const requests:URL[]=[];
 const client=createClient('https://example.supabase.co','synthetic',{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:async input=>{requests.push(new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url));return Response.json([]);}}});
 await applyAuditFilters(client.from('audit_logs').select('id'),auditFiltersSchema.parse({view:'files',excludeCodex:false,operationId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'}));
 const actions=requests[0].searchParams.get('action_type')!;
 for(const action of ['BUILDING_PHOTO_ACCESS','BUILDING_PHOTO_DOWNLOAD','VIEW_BUILDING_PHOTO','VIEW_MATERIAL_CONTENT','SALES_MATERIAL_DOWNLOAD','OSS_FILE_DOWNLOAD','STACKING_PLAN_EXPORT','STACKING_PLAN_ORIGINAL_DOWNLOAD'])expect(actions).toContain(action);
 expect(requests[0].searchParams.get('or')).toContain('details->>correlation_id.eq.');
});

it('selects core module files, high-risk actions and personnel changes via the actual PostgREST query builder', async () => {
  const requests: URL[] = [];
  const client = createClient('https://example.supabase.co', 'synthetic', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async input => { requests.push(new URL(String(input))); return Response.json([]); } },
  });
  const run = (filters: unknown) => applyAuditFilters(client.from('audit_logs').select('id'), auditFiltersSchema.parse(filters));
  await run({ view: 'files', module: 'research', outcome: 'success' });
  await run({ view: 'security', module: 'ppt-studio' });
  await run({ view: 'people', module: 'ai', action: 'AI_GRANT_UPDATE' });
  const files = requests[0].searchParams;
  expect(files.get('module')).toBe('eq.research');
  for (const action of ['PPT_STUDIO_EXPORT', 'PITCH_EXPORT', 'RESEARCH_REPORT_EXPORT', 'AI_ARTIFACT_DOWNLOAD'])
    expect(files.get('action_type')).toContain(action);
  expect(files.getAll('or').join(' ')).toContain('details->>outcome.eq.success');

  const security = requests[1].searchParams;
  expect(security.get('module')).toBe('eq.ppt-studio');
  for (const action of ['PITCH_SHARE_CREATE', 'PITCH_SHARE_REVOKE', 'PPT_TEAM_SLIDE_DELETE', 'PITCH_WORKSPACE_DELETE', 'AI_CONFIG_UPDATE'])
    expect(security.get('or')).toContain(action);

  const people = requests[2].searchParams;
  expect(people.get('module')).toBe('in.(ai,intelligence)');
  expect(people.getAll('action_type')).toEqual([expect.stringContaining('AI_GRANT_UPDATE'), 'eq.AI_GRANT_UPDATE']);
});

it('管理员代改视图仅纳入代改修订，同时保留季度、作废、恢复和离职释放', async () => {
  const urls:URL[]=[]
  const client=createClient('https://example.supabase.co','synthetic',{
    auth:{persistSession:false,autoRefreshToken:false},
    global:{fetch:async input=>{urls.push(new URL(String(input)));return Response.json([])}},
  })
  await applyAuditFilters(client.from('audit_logs').select('id'),auditFiltersSchema.parse({view:'overrides'}))
  expect(urls[0].searchParams.getAll('or')).toContain(
    '(action_type.in.(DRAFT_ADMIN_RESTORE,ADMIN_QUARTERLY_OVERRIDE,LEASE_TRANSACTION_VOID,LEASE_TRANSACTION_RESTORE,USER_OFFBOARDED_AND_RELEASED),and(action_type.in.(LEASE_TRANSACTION_REVISE,LEASE_TRANSACTION_UPDATE),or(is_admin_override.eq.true,and(is_admin_override.is.null,details->>is_admin_override.eq.true))))'
  )
})

it('filters new projections and uses historical fields only when the projection is absent',async()=>{
 const requests: URL[]=[];
 const client=createClient('https://example.supabase.co','synthetic',{
  auth:{persistSession:false,autoRefreshToken:false},
  global:{fetch:async input=>{requests.push(new URL(String(input)));return Response.json([]);}},
 });
 const run=(filters:unknown)=>applyAuditFilters(client.from('audit_logs').select('id'),auditFiltersSchema.parse(filters));
 await run({view:'all',source:'server',evidence:'server_authoritative',quarter:'2026 Q4',outcome:'partial'});
 const params=requests[0].searchParams;
 expect(params.get('audit_source')).toBe('in.(server,server_rpc)');
 expect(params.getAll('or')).toContain('(and(evidence.eq.server_authoritative,or(request_source.is.null,request_source.neq.frontend)),and(evidence.is.null,request_source.in.(server,server_rpc,database_trigger)))');
 expect(params.getAll('or')).toContainEqual(expect.stringContaining('quarter.eq.2026 Q4,and(quarter.is.null,or(and(details->>record_year.eq.2026,details->>record_quarter.in.(4,Q4))'));
 expect(params.getAll('or')).toContainEqual(expect.stringContaining('audit_outcome.eq.partial,and(audit_outcome.is.null'));
 await run({view:'all',source:'web_submission',evidence:'client_observed'});
 expect(requests[1].searchParams.get('audit_source')).toBe('eq.web_submission');
 expect(requests[1].searchParams.getAll('or')).toContain('(evidence.eq.client_observed,request_source.eq.frontend)');
});
