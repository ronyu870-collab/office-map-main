import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { handleAuditExport } from '@/src/lib/intelligence/query/auditExport';
import { queryHttpDependencies } from '@/src/lib/intelligence/query/dependencies';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const POST = withAuditOutcome('intelligence/audit/export', async function (request:Request){
  try{return await handleAuditExport(request,{...queryHttpDependencies(),auditEnabled:process.env.AI_AUDIT_HTTP_ENABLED==='true'});}
  catch{return Response.json({status:'unavailable'},{status:503,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});}
});
