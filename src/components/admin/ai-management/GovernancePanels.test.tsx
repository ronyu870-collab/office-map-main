import { expect, it } from 'vitest';
import { managementInputSchema } from '@/src/lib/intelligence/control/managementView';

it('rejects account searches and individual knowledge document grants', () => {
  expect(managementInputSchema.safeParse({ action: 'grants', search: '同事' }).success).toBe(false);
  expect(managementInputSchema.safeParse({ action: 'grant', targetId: crypto.randomUUID(), domain: 'knowledge',
    expectedRevision: null, reason: '测试', policy: { enabled: true, valid_until: new Date().toISOString(),
      document_ids: [crypto.randomUUID()], allow_public_search: false } }).success).toBe(false);
});
