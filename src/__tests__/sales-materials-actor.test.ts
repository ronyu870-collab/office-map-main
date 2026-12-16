import { expect, it } from 'vitest';
import { resolveImportActor } from '../../scripts/sales-materials/audit-actor.mjs';

const userId = '00000000-0000-4000-8000-000000000001';
function actor(role: string) {
  const query = {
    from: () => query, select: () => query, eq: () => query,
    maybeSingle: async () => ({ data: { user_id: userId, role }, error: null }),
  };
  return resolveImportActor(query, userId);
}

it('attributes a materials import to an Admin', async () => {
  await expect(actor('admin')).resolves.toBe(userId);
});

it.each(['super_admin', 'viewer', 'editor', ''])('rejects an import attributed to %s', async role => {
  await expect(actor(role)).rejects.toThrow('不是管理员');
});
