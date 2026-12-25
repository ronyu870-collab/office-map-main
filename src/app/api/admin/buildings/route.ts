import { z } from 'zod'
import { managementClient } from '../managementAccess'
import { existing, fail, group, invalid, problem, response } from './common'

const text = z.string().trim().max(300).nullable()
const length = z.number().nonnegative().max(1e8).nullable()
const count = z.int().nonnegative().max(100000).nullable()
const fields = group.extend({
  name: z.string().trim().min(1).max(160), former_names: z.array(z.string().trim().min(1).max(160)).max(80),
  city: text, district: text, address: text, completion_year: text, developer: text.optional(),
  owner: text, property_management: text, contact_phone: text, hvac_system: text,
  metro_access: text.optional(), leed_certification: text.optional(), delivery_standard: text.optional(),
  leasable_area: z.number().positive().nullable(), gfa_total: length.optional(),
  building_height: length, building_floors: count, standard_floor_area: length, clear_height: length,
  elevator_passenger: count, parking_total: count,
})
const lng = z.number().min(-180).max(180).refine(x => Math.abs(x)>=0.000001)
const lat = z.number().min(-90).max(90).refine(x => Math.abs(x)>=0.000001)
const create = fields.extend({ location_lng: lng, location_lat: lat, assignee_id: z.guid().nullable() })
  .refine(v => v.quarterly_reporting_enabled === false ? v.assignee_id === null : v.assignee_id !== null, {path:['assignee_id']})
const edit = fields.extend({ ...existing, brochure_revision: z.string().nullable(),
  location_lng: lng.nullable(), location_lat: lat.nullable() })
  .refine(v => (v.location_lng === null) === (v.location_lat === null), {path:['location_lat']})
  .refine(v => v.quarterly_reporting_enabled !== false || v.assignee_id === null, {path:['assignee_id']})
const toggleActive = z.strictObject({
  action: z.enum(['deactivate', 'reactivate']),
  ...existing,
})

async function locate(address: string, city: string) {
  const key = process.env.AMAP_WEB_SERVICE_KEY || process.env.AMAP_SERVER_KEY
  const fallback = '可在地图上选点，或手动填写经纬度'
  if (!key) return fail('尚未配置高德地址查询。' + fallback, 503)
  if (!address.trim() || address.length > 300 || city.length > 60) return invalid()
  try {
    const url = new URL('https://restapi.amap.com/v3/geocode/geo')
    url.search = new URLSearchParams({ key, address, city }).toString()
    const res = await fetch(url, { signal: AbortSignal.timeout(5000), cache: 'no-store' })
    const body = await res.json()
    const point = body.geocodes?.[0]?.location?.split(',').map(Number)
    if (res.ok && body.status === '1' && point && lng.safeParse(point[0]).success && lat.safeParse(point[1]).success)
      return response({ location_lng: point[0], location_lat: point[1] })
  } catch { /* External failures must not expose the key or block manual edits. */ }
  return fail('地址未能定位。' + fallback, 422)
}

export async function GET(request: Request) {
  const client = await managementClient(request)
  if (!client) return fail()
  const params = new URL(request.url).searchParams
  if (params.has('address')) return locate(params.get('address')!, params.get('city') || '北京')
  const id = z.guid().nullable().safeParse(params.get('id'))
  if (!id.success) return invalid()
  const { data, error } = await client.rpc('admin_buildings_read_v1', { p_pipeline: false, p_id: id.data })
  if (error || !data?.buildings) return problem(error)
  return response(data)
}

async function save(request: Request, creating: boolean) {
  const client = await managementClient(request)
  if (!client) return fail()
  const raw = await request.json().catch(() => null)
  if (!creating && raw && typeof raw === 'object' && 'action' in raw) {
    const toggle = toggleActive.safeParse(raw)
    if (!toggle.success) return invalid(toggle.error)
    const { action, id, revision } = toggle.data
    const { data, error } = await client.rpc('admin_save_building_v1', {
      p_action: action,
      p_data: { id, revision },
    })
    if (error || !data?.id || data.id !== id) return problem(error)
    return response(data)
  }
  const input = (creating ? create : edit).safeParse(raw)
  if (!input.success) return invalid(input.error)
  const { data, error } = await client.rpc('admin_save_building_v1', { p_action: creating ? 'create' : 'edit', p_data: input.data })
  if (error || !data?.id || ('id' in input.data && data.id !== input.data.id)) return problem(error)
  return response(data)
}
export async function POST(request: Request) { return save(request, true) }
export async function PATCH(request: Request) { return save(request, false) }
