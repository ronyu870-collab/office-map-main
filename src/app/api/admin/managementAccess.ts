import 'server-only'
import { randomInt } from 'node:crypto'
import { evaluatePermission } from '@/src/lib/permissions'
import { resolvePermissionContext } from '@/src/lib/permissions/server'
import { configClient } from '@/src/lib/system-config/service'
import { IMPERSONATION_REQUEST_HEADER } from '@/src/services/impersonationHeaders'

// Always call RPCs with the operator's JWT, never the service key used for Auth.
export async function managementClient(request: Request) {
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1]
  if (!token || request.headers.has(IMPERSONATION_REQUEST_HEADER)) return null
  const client = configClient(token)
  const { data, error } = await client.rpc('unified_permission_context')
  if (error || !data?.active || !evaluatePermission(resolvePermissionContext(data), 'manage')) return null
  return client
}

export function temporaryPassword() {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!@#$%*-_']
  const pick = (alphabet: string) => alphabet[randomInt(alphabet.length)]
  const chars = [...sets.map(pick), ...Array.from({ length: 18 }, () => pick(sets.join('')))]
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('')
}
