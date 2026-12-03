// @vitest-environment node
import { resourceCatalog } from '@trigger.dev/core/v3';
import { afterEach, expect, it, vi } from 'vitest';
import * as operations from './daily';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it('registers the daily worker in the configured task directory and parses the submitted payload', async () => {
  vi.stubEnv('TRIGGER_PROJECT_REF', 'proj_local_test');
  const registered = vi.spyOn(resourceCatalog, 'registerTaskMetadata');
  const { default: config } = await import('../../../../trigger.config');
  const { auditDaily } = await import('../../../../trigger/ai-operations');
  expect(config).toMatchObject({ project: 'proj_local_test', dirs: ['./trigger'] });
  expect(auditDaily.id).toBe(operations.DAILY_TASK);
  const task = registered.mock.calls.find(([task]) => task.id === operations.DAILY_TASK)?.[0];
  expect(task).toMatchObject({ maxDuration: 60, retry: { maxAttempts: 7 } });
  const payload = { day: '2025-10-01' };
  expect(await task!.fns.parsePayload!(payload)).toEqual(payload);
  expect(operations.dailyInput.safeParse({ ...payload, question: 'private' }).success).toBe(false);
  vi.stubEnv('LANGFUSE_BASE_URL', '');
  await expect(Reflect.apply(task!.fns.run, undefined, [payload, {}])).rejects.toThrow('OPS_MISSING_ENDPOINT');
});

it('requires an explicit HTTPS service or a local loopback endpoint', () => {
  expect(operations.serviceUrl('http://127.0.0.1:4000/')).toBe('http://127.0.0.1:4000');
  expect(operations.serviceUrl('https://operations.example.test/prefix/')).toBe('https://operations.example.test/prefix');
  for (const invalid of [undefined, 'http://operations.example.test', 'https://user:pass@example.test',
    'https://operations.example.test/?token=example']) expect(() => operations.serviceUrl(invalid)).toThrow();
});
