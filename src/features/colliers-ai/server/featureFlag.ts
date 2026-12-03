import { createHash } from 'node:crypto';

type Actor = Readonly<{ actorId: string }>;

export function getColliersAiV2Status(actor: Actor, env: Readonly<Record<string, string | undefined>> = process.env) {
  if (!actor.actorId || /^(true|1)$/i.test(env.COLLIERS_AI_V2_PAUSED?.trim() ?? '')) return { enabled: false, rollout: 'off' } as const;
  if (['true', '1'].includes(env.COLLIERS_AI_V2_ENABLED?.trim().toLowerCase() ?? '')) {
    return { enabled: true, rollout: 'global' } as const;
  }
  const allowed = (env.COLLIERS_AI_V2_ACTOR_IDS ?? '').split(',').some(id => id.trim() === actor.actorId);
  if (allowed) return { enabled: true, rollout: 'actor' } as const;
  const percent = env.COLLIERS_AI_V2_ROLLOUT_PERCENT?.trim() ?? '';
  if (/^(?:[1-9]\d?|100)$/.test(percent)) {
    const digest = createHash('sha256').update('colliers-ai-v2/cohort/1\0').update(actor.actorId).digest();
    if (digest.readUInt32BE(0) / 0x100000000 < Number(percent) / 100)
      return { enabled: true, rollout: 'cohort' } as const;
  }
  return { enabled: false, rollout: 'off' } as const;
}

export function isColliersAiV2EnabledForActor(actor: Actor, env: Readonly<Record<string, string | undefined>> = process.env) {
  return getColliersAiV2Status(actor, env).enabled;
}
