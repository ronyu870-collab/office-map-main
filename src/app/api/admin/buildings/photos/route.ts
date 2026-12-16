import { createHash, randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { z } from 'zod'
import { BUILDING_PHOTO_BUCKET, isBuildingPhotoPath, publicPhotoUrl } from '@/src/lib/building-photos/model'
import { configClient } from '@/src/lib/system-config/service'
import { managementClient } from '../../managementAccess'
import { fail, invalid, problem, response } from '../common'

const target = z.strictObject({ building_id: z.guid(), id: z.guid() })
export async function GET(request: Request) {
  if (!await managementClient(request)) return fail()
  const id = z.guid().safeParse(new URL(request.url).searchParams.get('building_id'))
  if (!id.success) return invalid()
  const admin = configClient()
  const { data, error } = await admin.from('building_photos')
    .select('id,caption,storage_path,image_url,is_cover,photo_kind').eq('building_id', id.data)
    .eq('status','ready').order('is_cover', { ascending: false }).order('sort_order').order('id')
  if (error || !data) return problem(error)
  const photos = await Promise.all(data.map(async row => {
    const stored = isBuildingPhotoPath(row.storage_path, id.data, row.id)
    const url = stored ? (await admin.storage.from(BUILDING_PHOTO_BUCKET).createSignedUrl(row.storage_path, 600)).data?.signedUrl
      : !row.storage_path && publicPhotoUrl(row.image_url)
    return { id: row.id, caption: row.caption, is_cover: row.is_cover, url: url || null, eligible: stored && row.photo_kind==='exterior' }
  }))
  return response({ photos })
}

export async function POST(request: Request) {
  const client = await managementClient(request)
  if (!client) return fail()
  const form = await request.formData().catch(() => null)
  const building = z.guid().safeParse(form?.get('building_id'))
  const file = form?.get('file')
  if (!building.success || !(file instanceof File) || !file.size || file.size > 4 * 1024 * 1024) return fail('请选择 4 MB 以内的外观实景照片', 400)
  const photo = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 40000000 })
  const meta = await photo.metadata().catch(() => null)
  if (!meta || !['jpeg','png','webp'].includes(meta.format) || (meta.pages ?? 1)>1) return invalid()
  const image = await photo.rotate().resize({ width: 2200, withoutEnlargement: true }).webp({ quality: 88 })
    .toBuffer({ resolveWithObject: true }).catch(() => null)
  if (!image) return invalid()
  const id = randomUUID()
  const path = 'building-photos/v1/' + building.data + '/' + id + '/exterior.webp'
  const bucket = configClient().storage.from(BUILDING_PHOTO_BUCKET)
  const upload = await bucket.upload(path, image.data, { contentType: 'image/webp', upsert: false })
  if (upload.error) return problem()
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL + '/storage/v1/object/authenticated/' + BUILDING_PHOTO_BUCKET + '/' + path
  const { data, error } = await client.rpc('admin_building_photo_v1', { p_building_id: building.data, p_photo_id: id,
    p_file: { path, url, caption: '楼宇外观实景', width: image.info.width, height: image.info.height,
      sha256: createHash('sha256').update(image.data).digest('hex'), size: image.data.length } })
  if (error || data !== id) {
    if (error?.code && !error.code.startsWith('PGRST')) await bucket.remove([path])
    return problem(error)
  }
  return response({ id })
}
async function change(request: Request, remove: boolean) {
  const client = await managementClient(request)
  if (!client) return fail()
  const input = target.safeParse(await request.json().catch(() => null))
  if (!input.success) return invalid()
  const args = { p_building_id: input.data.building_id, p_photo_id: input.data.id }
  const { data, error } = remove ? await client.rpc('admin_building_photo_v1', { ...args, p_file: null })
    : await client.rpc('set_building_cover_photo_v1', args)
  if (error || data !== input.data.id) return problem(error)
  return response({ id: data })
}
export async function PATCH(request: Request) { return change(request, false) }
export async function DELETE(request: Request) { return change(request, true) }
