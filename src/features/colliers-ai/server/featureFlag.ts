import { createHash } from 'node:crypto';

type Actor = Readonly<{ actorId: string }>;

type RolloutEnvironment = Readonly<Record<string, string | undefined>>;

function rolloutPolicy(env: RolloutEnvironment) {
  const percent = env.COLLIERS_AI_V2_ROLLOUT_PERCENT?.trim() ?? '';
  return {
    paused: /^(true|1)$/i.test(env.COLLIERS_AI_V2_PAUSED?.trim() ?? ''),
    global: /^(true|1)$/i.test(env.COLLIERS_AI_V2_ENABLED?.trim() ?? ''),
    actors: new Set((env.COLLIERS_AI_V2_ACTOR_IDS ?? '').split(',').map(id => id.trim()).filter(Boolean)),
    percent: /^(?:[1-9]\d?|100)$/.test(percent) ? Number(percent) : 0,
  };
}

export function colliersAiRolloutSummary(env: RolloutEnvironment = process.env) {
  const { paused, global, actors, percent } = rolloutPolicy(env);
  return {
    scope: paused ? 'paused' : global ? 'global' : actors.size || percent ? 'limited' : 'off',
    listedCount: !paused && !global ? actors.size : 0,
    percent: !paused && !global ? percent : 0,
  } as const;
}

export function getColliersAiV2Status(actor: Actor, env: RolloutEnvironment = process.env) {
  const policy = rolloutPolicy(env);
  if (!actor.actorId || policy.paused) return { enabled: false, rollout: 'off' } as const;
  if (policy.global) return { enabled: true, rollout: 'global' } as const;
  if (policy.actors.has(actor.actorId)) return { enabled: true, rollout: 'actor' } as const;
  if (policy.percent) {
    const digest = createHash('sha256').update('colliers-ai-v2/cohort/1\0').update(actor.actorId).digest();
    if (digest.readUInt32BE(0) / 0x100000000 < policy.percent / 100)
      return { enabled: true, rollout: 'cohort' } as const;
  }
  return { enabled: false, rollout: 'off' } as const;
}

export function isColliersAiV2EnabledForActor(actor: Actor, env: RolloutEnvironment = process.env) {
  return getColliersAiV2Status(actor, env).enabled;
}
