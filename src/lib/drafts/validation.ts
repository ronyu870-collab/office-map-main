import { z } from 'zod';
import { DRAFT_ACTIONS, DRAFT_ID, DRAFT_MODULES, DRAFT_ORG, type DraftAction } from './registry';
import { cleanDraftValue, validDraftFileName } from './security';

const uuid = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);
const version = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const scope = { owner_id: uuid, organization_id: z.string().regex(DRAFT_ORG),
  module: z.string().refine(value => Object.hasOwn(DRAFT_MODULES, value)) };
const identity = { ...scope, draft_id: z.string().regex(DRAFT_ID) };
const operation = { ...identity, operation_id: uuid };
const write = { ...operation, expected_version: version };
const save = z.strictObject({ ...write, patch: z.record(z.string(), z.unknown()) });
const limit = z.number().int().min(1).max(100).optional();
const schemas = {
  get: z.strictObject(identity),
  center: z.strictObject({ owner_id: uuid, module: scope.module.optional(),
    status: z.enum(['active','archived','discarded','submitted']), conflicts: z.boolean().optional(),
    limit, before: z.iso.datetime({ offset: true }).optional(), before_id: uuid.optional() })
    .refine(value => !!value.before === !!value.before_id && (!value.conflicts || value.status === 'active')),
  list: z.strictObject({ ...scope, status: z.enum(['active','archived','discarded','submitted']).optional(),
    limit, before: z.iso.datetime({ offset: true }).optional(), before_id: uuid.optional() })
    .refine(value => !!value.before === !!value.before_id),
  save, restart: save, 'save-batch': z.strictObject({ items: z.array(save).min(1).max(32) }),
  versions: z.strictObject({ ...identity, version: version.optional(), before_version: version.optional(), limit }),
  restore: z.strictObject({ ...write, version, grant_id: uuid.optional() }),
  'authorize-restore': z.strictObject({ ...write, version, admin_id: uuid }),
  'resolve-conflict': z.strictObject({ ...write, conflict_id: uuid, resolution: z.enum(['local','cloud','merged']), value: z.unknown().optional() })
    .refine(value => (value.resolution === 'merged') === Object.hasOwn(value,'value')),
  archive: z.strictObject({ ...write, discard: z.boolean().optional() }),
  'submission-status': z.strictObject(operation),
  'file-prepare': z.strictObject({ ...operation, name: z.string().trim().refine(validDraftFileName),
    size: z.number().int().positive().max(25 * 1024 * 1024), media_type: z.string().min(1).max(120) }),
  'file-complete': z.strictObject({ ...operation, file_id: uuid }),
} satisfies Record<DraftAction, z.ZodType>;

export function normalizeDraftAction(raw: string): DraftAction | null {
  const action = raw.replace(/^draft_/, '').replaceAll('_', '-');
  return Object.hasOwn(DRAFT_ACTIONS, action) ? action as DraftAction : null;
}

export function validateDraftInput(action: DraftAction, input: unknown) {
  const result = schemas[action].safeParse(cleanDraftValue(input));
  return result.success ? result.data : null;
}
