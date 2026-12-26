import { administrationInputs } from './administrationView';
import { operationsInputs } from './operationsView';
import { z } from 'zod';
import { controlConfigSchema, managementCapabilitySchema, modelSchema, requestLimitsSchema } from './config';
import type { ControlConfig, ManagementCapability } from './config';

export const controlStateSchema = z.object({ version: z.uuid().nullable(), revision: z.uuid(), paused: z.boolean(),
  disabled_providers: z.array(z.enum(['deepseek', 'openai'])).max(2), disabled_models: z.array(z.string().max(120)).max(100), changed_at: z.iso.datetime({ offset: true }) });
const draftScope = z.enum(['full', 'budget']);
export const draftSchema = z.object({ scope: draftScope.optional(), id: z.uuid(), actor_id: z.uuid(), base_revision: z.uuid(), config: controlConfigSchema, updated_at: z.iso.datetime({ offset: true }) });
export const managementReadSchema = z.object({ allowed: z.literal(true), capabilities: z.array(managementCapabilitySchema), state: controlStateSchema,
  globalControl:z.object({enabled:z.boolean(),revision:z.uuid()}).optional(), config: controlConfigSchema.nullable(), models: z.array(modelSchema).max(100), drafts: z.array(draftSchema.extend({ scope: z.literal('full').optional() })).max(1),
  budgetDraft: draftSchema.extend({ scope: z.literal('budget') }).nullish() });
export type ManagementRead = z.infer<typeof managementReadSchema>;
export const historySchema = z.object({ allowed: z.literal(true), versions: z.array(z.object({ version: z.uuid(), created_at: z.iso.datetime({ offset: true }),
  actor_id: z.uuid(), reason: z.string().max(500), restored_from: z.uuid().nullable(), config: controlConfigSchema })).max(50) });
const expectedRevision = z.uuid(), reason = z.string().trim().min(1).max(500);
// A budget editor can only send request ceilings and cross-request budgets.
// Never accept a copied model policy, tools list or purpose override from that view.
const budgetMode = z.strictObject({ limits: requestLimitsSchema });
export const budgetConfigSchema = z.strictObject({
  budget: controlConfigSchema.shape.budget,
  modes: z.strictObject({ quick: budgetMode, professional: budgetMode, deep: budgetMode }),
});
type BudgetConfig = z.infer<typeof budgetConfigSchema>;

export function budgetFields(config: ControlConfig): BudgetConfig {
  const { quick, professional, deep } = config.modes;
  return { budget: config.budget, modes: {
    quick: { limits: quick.limits }, professional: { limits: professional.limits }, deep: { limits: deep.limits },
  } };
}

export function applyBudget(live: ControlConfig, patch: BudgetConfig): ControlConfig {
  const mode = (name: keyof ControlConfig['modes']) => ({ ...live.modes[name], limits: patch.modes[name].limits });
  return { ...live, budget: patch.budget, modes: { quick: mode('quick'), professional: mode('professional'), deep: mode('deep') } };
}

const expectedDraftId = z.uuid().nullable().optional();
const generalInput = z.discriminatedUnion('action', [
  ...operationsInputs, ...administrationInputs,
  z.strictObject({ action: z.literal('read') }), z.strictObject({ action: z.literal('history') }),
  z.strictObject({ action: z.literal('validate'), scope: z.literal('full').optional(), config: controlConfigSchema, expectedRevision }),
  z.strictObject({ action: z.literal('draft'), scope: z.literal('full').optional(), expectedDraftId, config: controlConfigSchema, expectedRevision }),
  z.strictObject({ action: z.literal('publish'), scope: draftScope.optional(), draftId: z.uuid(), expectedRevision, reason }),
  z.strictObject({ action: z.literal('rollback'), version: z.uuid(), expectedRevision, reason }),
  z.strictObject({ action: z.literal('emergency'), expectedRevision, reason, paused: z.boolean(), disabledProviders: z.array(z.enum(['deepseek','openai'])).max(2),
    disabledModels: z.array(z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/)).max(100) }),
]);
export const managementInputSchema = z.union([
  generalInput,
  z.strictObject({ action: z.literal('validate'), scope: z.literal('budget'), config: budgetConfigSchema, expectedRevision }),
  z.strictObject({ action: z.literal('draft'), scope: z.literal('budget'), expectedDraftId, config: budgetConfigSchema, expectedRevision }),
]);
export type ManagementInput = z.infer<typeof managementInputSchema>;

export function mayChangeConfiguration(before:ControlConfig|null,after:ControlConfig,caps:ManagementCapability[],scope: 'budget' | 'full' = 'full') {
  if (scope === 'budget') {
    return !!before && caps.includes('budgets:write')
      && !configurationDiff(applyBudget(before, budgetFields(after)), after).length;
  }
  // A budgets-only operator cannot overwrite a full draft even if its routes happen to match.
  if (!caps.includes('models:write')) return false;
  if (caps.includes('budgets:write')) return true;
  return !!before && !configurationDiff(budgetFields(before), budgetFields(after)).length;
}

/** Structural diff, no inferred prices, model capabilities or historical routing. */
export function configurationDiff(before: unknown, after: unknown): { path: string; before: unknown; after: unknown }[] {
  const differences: { path: string; before: unknown; after: unknown }[] = [];
  const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);
  const visit = (a: unknown, b: unknown, path: string) => {
    if (JSON.stringify(a) === JSON.stringify(b)) return;
    // Initial publication and new provider/model limits need a row per setting too.
    if ((isRecord(a) && (isRecord(b) || b == null)) || (a == null && isRecord(b))) {
      const left = isRecord(a) ? a : {}, right = isRecord(b) ? b : {};
      for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
        visit(left[key], right[key], path ? path + '.' + key : key);
      }
    } else differences.push({ path, before: a ?? null, after: b ?? null });
  };
  visit(before,after,'');return differences;
}
