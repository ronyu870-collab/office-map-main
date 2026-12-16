import { z } from 'zod';
import { APP_ROLES } from '@/src/types/auth';

const label = z.string().trim().min(1).max(120);
const order = z.array(label).min(1).max(200).refine(items => new Set(items).size === items.length);
const percent = z.number().positive().max(100);
const flag = z.enum(['off', 'admin_only', 'role_based']);
const role = z.strictObject({
  business_read: z.boolean(), business_write: z.boolean(), building_library: z.boolean(),
  knowledge: z.boolean(), ai_chat: z.boolean(), ppt_studio: z.boolean(),
  lease_expiry: z.boolean(), building_photo_previews: z.boolean(), company_lookup: z.boolean(),
  manage: z.boolean(),
});
export const rolePolicySchema = z.record(z.enum(APP_ROLES), role).refine(({ viewer, editor, admin }) =>
  !viewer.business_write && !viewer.manage && !viewer.ai_chat && !viewer.ppt_studio && !viewer.knowledge
  && !editor.manage && Object.values(admin).every(Boolean), '角色权限超出允许范围');
export const demandNames = ['新租', '搬迁', '扩租', '续租', '未知'] as const;
const demandOptions = z.array(z.strictObject({
  name: z.enum(demandNames), enabled: z.boolean(), aliases: z.array(label),
})).length(demandNames.length).refine(rows => {
  const terms = rows.flatMap(row => [row.name, ...row.aliases]);
  return rows.some(row => row.enabled) && new Set(terms).size === terms.length;
});
export const systemConfigSchema = z.strictObject({
  submarket_order: z.strictObject({ P: order, A: order, B: order, BP: order }),
  anomaly_thresholds: z.strictObject({ rent_qoq_pct: percent, vacancy_pp_delta: percent, vacancy_area_mismatch_pp: percent }),
  module_flags: z.strictObject({ ppt_studio: flag, lease_expiry: flag, ai_entry: flag, building_photo_previews: flag, company_lookup: flag }),
  industry_dictionary: z.strictObject({ use_table: z.literal('industry_classification'), custom_sub_industry_allowed: z.boolean(),
    aliases: z.record(label, label), revision: z.uuid().optional(), demand_types: demandOptions.optional() }),
  team_monitor_exclusions: z.strictObject({ user_ids: z.array(z.uuid().toLowerCase()), display_names: z.array(label) }),
  role_ai_policy: rolePolicySchema,
});
export type SystemConfig = z.infer<typeof systemConfigSchema>;
export type SystemConfigKey = keyof SystemConfig;
export const configUpdateSchema = z.strictObject({ key: systemConfigSchema.keyof(), value: z.unknown() })
  .transform(({ key, value }, ctx) => {
    const result = systemConfigSchema.shape[key].safeParse(value);
    if (!result.success) {
      ctx.addIssue({ code: 'custom', message: '配置内容无效', path: ['value'] });
      return z.NEVER;
    }
    return { key, value: result.data };
  });
