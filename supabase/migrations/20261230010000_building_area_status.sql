-- Keep the latest non-draft period and area on the same row. Patch only
-- the read clauses so existing audit wrappers, permissions and cleanup stay intact.
do $migration$
declare
  directory text := pg_get_functiondef('public.admin_buildings_read_v1(boolean,uuid)'::regprocedure);
  health text := pg_get_functiondef('public.admin_health_v1(text)'::regprocedure);
  old_area text := $old$(select total_area from public.building_metrics where building_id = b.id and is_draft is not true
       order by record_year desc, record_quarter desc, id desc limit 1) as total_area$old$;
  old_source text := $old$from public.buildings b
    left join lateral ($old$;
  old_gap text := '(coalesce(b.leasable_area,0)<=0 or (b.quarterly_reporting_enabled and coalesce(m.total_area,0)<=0)) as area';
  old_join text := $old$from public.buildings b left join lateral (
      select total_area from public.building_metrics where building_id=b.id and is_draft is not true
        order by record_year desc,record_quarter desc,id desc limit 1
    ) m on true$old$;
begin
  if strpos(directory, 'latest.total_area, latest.latest_report_quarter') > 0
     and strpos(health, '(coalesce(b.leasable_area,0)<=0) as area') > 0 then
    return;
  end if;
  if strpos(directory, old_area) = 0 or strpos(directory, old_source) = 0
     or strpos(health, old_gap) = 0 or strpos(health, old_join) = 0 then
    raise exception 'Unexpected building directory or health definition';
  end if;
  directory := replace(directory, old_area, 'latest.total_area, latest.latest_report_quarter');
  execute replace(directory, old_source, $new$from public.buildings b
    left join lateral (
      select m.total_area, m.record_year::text || 'Q' || m.record_quarter::text as latest_report_quarter
      from public.building_metrics m
      where m.building_id = b.id and m.is_draft is not true
      order by m.record_year desc, m.record_quarter desc, m.id desc limit 1
    ) latest on true
    left join lateral ($new$);
  health := replace(health, old_gap, '(coalesce(b.leasable_area,0)<=0) as area');
  execute replace(health, old_join, 'from public.buildings b');
end
$migration$;
