export const BUSINESS_TABLE_SNAPSHOT_LABEL = '业务表快照导出（ZIP）'
export const BUSINESS_TABLE_SNAPSHOT_SCOPE = '所列业务表按表导出，用于核对或留存。全库事务级灾备需另行配置。'

export function businessTableSnapshotFilename(date = new Date()) {
  return '业务表快照-' + date.toISOString().slice(0, 10) + '.zip'
}

export const BACKUP_TABLES = [
  { table: 'buildings', label: '楼宇基础信息' },
  { table: 'building_metrics', label: '季度指标数据' },
  { table: 'future_supplies', label: '新增供应' },
  { table: 'pending_existing', label: '待加入存量' },
  { table: 'quarterly_submissions', label: '季度填报提交' },
  { table: 'lease_transactions', label: '租赁成交' },
  { table: 'building_assignments', label: '楼宇人员分配' },
  { table: 'future_supply_assignments', label: '未来供应分配' },
  { table: 'future_supply_submissions', label: '未来供应提交' },
  { table: 'user_roles', label: '用户角色' },
  { table: 'audit_logs', label: '审计日志' },
  { table: 'update_drafts', label: '填报草稿' },
  { table: 'memos', label: '备忘录' },
  { table: 'building_name_history', label: '楼宇曾用名' },
  { table: 'building_metrics_history', label: '指标变更历史' },
  { table: 'building_display_overrides', label: '显示覆盖配置' },
  { table: 'private_equity_transactions', label: '私募融资' },
  { table: 'app_settings', label: '应用配置' },
  { table: 'notices', label: '公告' },
  { table: 'changelog', label: '更新日志' },
  { table: 'building_current_data', label: '楼宇当前指标' },
  { table: 'site_system_config', label: '全站设置' },
  { table: 'industry_classification', label: '行业字典' },
  { table: 'building_brochure_data', label: '楼书资料' },
  { table: 'quarterly_updates', label: '季度更新记录' },
  { table: 'admin_issues', label: '用户反馈' },
  { table: 'admin_issue_comments', label: '反馈回复' },
  { table: 'memo_versions', label: '备忘录版本' },
  { table: 'announcements', label: '首页公告' },
  { table: 'messages', label: '留言' },
  { table: 'message_notifications', label: '留言通知' },
  { table: 'building_metric_change_history', label: '楼宇指标修改记录' },
  { table: 'building_photos', label: '楼宇图片目录' },
  { table: 'building_sales_materials', label: '楼宇招商资料' },
  { table: 'project_material_library', label: '项目资料' },
  { table: 'project_material_library_pages', label: '项目资料页' },
  { table: 'lease_building_name_map', label: '成交楼宇名称对应' },
  { table: 'lease_building_alias_review', label: '楼宇别名核对' },
  { table: 'lease_building_project_map', label: '成交项目对应' },
  { table: 'lease_building_record_map', label: '成交记录对应' },
  { table: 'lease_expiry_reviews', label: '租约到期核对' },
  { table: 'lease_expiry_review_events', label: '租约核对历史' },
  { table: 'lease_transaction_drafts', label: '成交草稿' },
  { table: 'quarterly_draft_history', label: '季度草稿历史' },
  { table: 'quarterly_submission_provenance', label: '季度填报来源' },
  { table: 'quarterly_publish_snapshots', label: '季度发布快照' },
  { table: 'map_submarket_profiles', label: '商圈资料' },
  { table: 'map_submarket_research_versions', label: '商圈研究版本' },
  { table: 'stacking_plan_sources', label: '楼层图来源' },
  { table: 'stacking_plan_towers', label: '楼层图楼栋' },
  { table: 'stacking_plan_floors', label: '楼层图楼层' },
  { table: 'stacking_plan_spaces', label: '楼层图空间' },
  { table: 'stacking_plan_space_events', label: '楼层空间变更记录' },
  { table: 'stacking_plan_source_events', label: '楼层资料变更记录' },
  { table: 'stacking_plan_export_events', label: '楼层图导出记录' },
  { table: 'i18n_professional_terms', label: '业务术语' },
]

export function backupScope(available: string[]) {
  return BACKUP_TABLES.filter(item => available.includes(item.table))
}
