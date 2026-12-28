import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const migration = (name: string) => readFileSync('supabase/migrations/' + name + '.sql', 'utf8');
const sql = migration('20261228021000_add_lease_start_month');
const revision = migration('20261215063000_quarterly_publish_and_lease_family_active_view');
const flags = migration('20261225091000_lease_manual_flags');
const snapshot = migration('20261215060000_unified_system_config_and_role_permissions');
const search = migration('20261215143000_phase3_lease_fuzzy_search_and_notifications');
const mapping = migration('20260921020006_separate_reference_buildings_from_operational_inventory_v19');

it('只追加两列，保留三张视图的映射、权限和历史投影', () => {
  expect(sql).toContain(flags.match(/create or replace view public\.lease_transactions_active_v1[^;]+;/)![0]);
  const read = mapping.match(/create or replace view public\.lease_transactions_read_v1[^;]+;/)![0];
  expect(sql).toContain(read
    .replace('related_building_ids\nfrom public.lease_transactions l', 'related_building_ids,\n  l.lease_start_month, l.is_lease_start_unknown\nfrom public.lease_transactions_active_v1 l')
    .replace('related_building_ids\nfrom public.lease_transactions_history', 'related_building_ids,\n  null::date as lease_start_month, false as is_lease_start_unknown\nfrom public.lease_transactions_history'));
  const projection = search.match(/create or replace view private\.lease_search_rows_v1[\s\S]*?end \$view\$;/)![0];
  expect(sql).toContain(projection.replace('quality_status,submitter_id', 'quality_status,submitter_id,lease_start_month,is_lease_start_unknown'));
  expect(sql).toContain('grant insert(lease_start_month,is_lease_start_unknown) on public.lease_transactions to authenticated');
  expect(sql).toContain("isfinite(lease_start_month) and date_trunc('month', lease_start_month)::date = lease_start_month");
  expect(sql).toContain('not (is_lease_start_unknown and lease_start_month is not null)');
  expect(sql).not.toMatch(/draft|alter table public\.lease_transactions_history/i);
});

it('主线和代看四处行指纹统一使用兼容旧 JSON 的 UTC 算法', () => {
  const hash = sql.split('$hash$')[1];
  expect(snapshot.split(hash)).toHaveLength(2);
  expect(revision.split(hash)).toHaveLength(3);
  const impersonation = migration('20261227020300_impersonation_business_readonly_views');
  expect(impersonation).toContain("array['ai_lease_research_snapshot(uuid,uuid,uuid,text)'");
  expect(impersonation).toContain("signature:=format('private.ih_%s(history_scope jsonb,%s)',fn.proname,fn.args)");
  expect(impersonation).toContain("body:=regexp_replace(fn.prosrc");
  expect(sql).toContain("ih_snapshot text:=pg_get_functiondef('private.ih_ai_lease_research_snapshot(jsonb,uuid,uuid,uuid,text)'::regprocedure)");
  expect(sql).toContain('cardinality(string_to_array(ih_snapshot,old_hash)) <> 2');
  for (const name of ['snapshot','ih_snapshot','revision']) expect(sql).toContain('execute replace('+name+',old_hash,new_hash)');
  expect(sql).toContain("new_hash constant text:='private.lease_read_fingerprint_v1(v)'");
  expect(sql).toContain("set timezone='UTC'");
  expect(sql).toContain("when (v).lease_start_month is null and not (v).is_lease_start_unknown\n      then to_jsonb(v) - array['lease_start_month','is_lease_start_unknown']");
});

it('修订保留手动楼宇标志，合并前检查成对提交，合并后禁止清空', () => {
  const merge = 'current_row:=jsonb_populate_record(prior,patch);';
  const anchor = sql.split('$fields$')[1];
  expect(revision.split(merge)).toHaveLength(2);
  expect(revision.split(anchor)).toHaveLength(2);
  expect(flags).toContain("''is_manual_old_building'',''relocation_area_change''");
  expect(sql).toContain("anchor||$fields$,'lease_start_month','is_lease_start_unknown'$fields$");
  const [before, after] = sql.split('$guard$')[1].split(merge);
  expect(before).toContain("(patch ? 'lease_start_month') <> (patch ? 'is_lease_start_unknown')");
  expect(before).toContain('INVALID_LEASE_START_PAIR');
  expect(after).toContain('prior.lease_start_month is not null or prior.is_lease_start_unknown');
  expect(after).toContain('LEASE_START_CANNOT_CLEAR');
});
