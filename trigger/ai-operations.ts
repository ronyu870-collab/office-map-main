import { schemaTask } from '@trigger.dev/sdk';
import { DAILY_TASK, dailyInput, deliverDaily } from '../src/lib/shared-intelligence/operations/daily';

export const auditDaily = schemaTask({
  id: DAILY_TASK, schema: dailyInput, maxDuration: 60,
  retry: { maxAttempts: 7, minTimeoutInMs: 5000, maxTimeoutInMs: 60000, factor: 2 },
  run: async (payload) => deliverDaily(payload),
});
