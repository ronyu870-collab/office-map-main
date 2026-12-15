import type { SystemConfig } from './schema';

const gradeA = ['CBD', '东城商务区', '金融街', '燕莎', '中关村', '望京-酒仙桥', '亚奥', '丽泽', '其他', '通州'];
export const SUBMARKET_ORDER: SystemConfig['submarket_order'] = {
  P: [...gradeA], A: gradeA,
  B: ['CBD', '东城商务区', '金融街', '燕莎', '中关村', '望京-酒仙桥', '亚奥', '其他'],
  BP: ['望京-酒仙桥', '丰台科技园', '上地', '亦庄', '北清路', '通惠河传媒走廊', '其他'],
};
const viewer = { business_read: true, business_write: false, building_library: true, knowledge: false,
  ai_chat: false, ppt_studio: false, lease_expiry: false, building_photo_previews: true, company_lookup: false, manage: false };
const editor = { ...viewer, business_write: true, knowledge: true, lease_expiry: true, company_lookup: true };
export const DEFAULT_SYSTEM_CONFIG: SystemConfig = {
  submarket_order: SUBMARKET_ORDER,
  anomaly_thresholds: { rent_qoq_pct: 15, vacancy_pp_delta: 10, vacancy_area_mismatch_pp: 0.011 },
  module_flags: { ppt_studio: 'admin_only', lease_expiry: 'admin_only', ai_entry: 'admin_only',
    building_photo_previews: 'role_based', company_lookup: 'admin_only' },
  industry_dictionary: { use_table: 'industry_classification', custom_sub_industry_allowed: true, aliases: {} },
  team_monitor_exclusions: { user_ids: [], display_names: ['演示账号', 'Demo User', '测试账号', 'Hannah Wang', '王楚涵'] },
  role_ai_policy: { viewer, editor, admin: { ...editor, ai_chat: true, ppt_studio: true, manage: true } },
};

export function submarketRank(grade: string | null, name: string, orders = SUBMARKET_ORDER) {
  const key = grade === 'GradeA' ? 'A' : grade === 'GradeB' ? 'B' : grade;
  const list = key === 'P' || key === 'A' || key === 'B' || key === 'BP' ? orders[key] : [];
  const index = list.indexOf(name);
  return index < 0 ? Number.MAX_SAFE_INTEGER : index;
}

export function isExcludedFromTeamView(name?: string | null, userId?: string | null,
  exclusions = DEFAULT_SYSTEM_CONFIG.team_monitor_exclusions) {
  if (userId && exclusions.user_ids.includes(userId.trim().toLowerCase())) return true;
  return !!name?.trim() && exclusions.display_names.includes(name.trim());
}

export function quarterlyAnomalies(rentChangePct: number | null, vacancyChangePp: number | null,
  limits = DEFAULT_SYSTEM_CONFIG.anomaly_thresholds) {
  return { rent: rentChangePct !== null && Math.abs(rentChangePct) >= limits.rent_qoq_pct,
    vacancy: vacancyChangePp !== null && Math.abs(vacancyChangePp) >= limits.vacancy_pp_delta };
}
