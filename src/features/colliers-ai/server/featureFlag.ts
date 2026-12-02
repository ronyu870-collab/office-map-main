type Actor = Readonly<{ actorId: string }>;

export function getColliersAiV2Status(actor: Actor, env: Readonly<Record<string, string | undefined>> = process.env) {
  if (!actor.actorId) return { enabled: false, rollout: 'off' } as const;
  if (['true', '1'].includes(env.COLLIERS_AI_V2_ENABLED?.trim().toLowerCase() ?? '')) {
    return { enabled: true, rollout: 'global' } as const;
  }
  const allowed = (env.COLLIERS_AI_V2_ACTOR_IDS ?? '').split(',').some(id => id.trim() === actor.actorId);
  return allowed ? { enabled: true, rollout: 'actor' } as const : { enabled: false, rollout: 'off' } as const;
}

export function isColliersAiV2EnabledForActor(actor: Actor, env: Readonly<Record<string, string | undefined>> = process.env) {
  return getColliersAiV2Status(actor, env).enabled;
}
