import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { managementClient } from '../../managementAccess'
import { assignmentVersion, existing, fail, group, invalid, problem, response } from '../common'

const schema = group.extend({ ...existing, assignment_version: assignmentVersion })
  .refine(v => v.assignee_id === null || !!v.assignment_version, {path:['assignment_version']})
  .refine(v => v.quarterly_reporting_enabled !== false || v.assignee_id === null)
export const GET = withAuditOutcome('admin/buildings/pipeline', async function (request: Request) {
  const client = await managementClient(request)
  if (!client) return fail()
  const { data, error } = await client.rpc('admin_buildings_read_v1', { p_pipeline: true })
  if (error || !data?.buildings) return problem(error)
  return response(data)
});
export const POST = withAuditOutcome('admin/buildings/pipeline', async function (request: Request) {
  const client = await managementClient(request)
  if (!client) return fail()
  const input = schema.safeParse(await request.json().catch(() => null))
  if (!input.success) return invalid(input.error)
  const { data, error } = await client.rpc('admin_save_building_v1', { p_action: 'promote', p_data: input.data })
  if (error || data?.id !== input.data.id) return problem(error)
  return response(data)
});
