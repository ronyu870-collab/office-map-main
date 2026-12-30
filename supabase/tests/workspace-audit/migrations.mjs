// One ordered release manifest for the native replay and the focused fault harness.
export const mainMigrationCount = 266;
export const mainMigrationTip = '20261228021000_add_lease_start_month.sql';
export const workspaceMigrations = [
  '20261229011000_audit_outbox_and_identity.sql',
  '20261229011500_audit_logs_indexes_concurrent.sql',
  '20261229012000_workspace_drafts.sql',
  '20261229013000_audit_draft_health.sql',
  '20261229014000_p0_workspace_editors.sql',
  '20261229015000_p1_workspace_editors.sql',
  '20261229015500_p1_pitch_drafts_indexes_concurrent.sql',
  '20261229020000_p2_workspace_editors.sql',
  '20261229021000_lease_start_compatibility.sql',
  '20261230010000_building_area_status.sql',
];

// Audit only the new filenames. Historical versions are immutable even if
// an older numbering convention differed. UTC avoids host timezone rules.
let previousVersion = mainMigrationTip.slice(0,14);
for (const file of workspaceMigrations) {
  const stamp = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})_[a-z0-9_]+\.sql$/.exec(file);
  if (!stamp) throw new Error('Invalid workspace migration name: ' + file);
  const [,year,month,day,hour,minute,second] = stamp;
  const value = new Date(Date.UTC(+year,+month-1,+day,+hour,+minute,+second));
  const version = file.slice(0,14);
  if (value.toISOString().slice(0,19).replace(/\D/g,'') !== version || version <= previousVersion) {
    throw new Error('Invalid or out-of-order workspace migration version: ' + version);
  }
  previousVersion = version;
}
