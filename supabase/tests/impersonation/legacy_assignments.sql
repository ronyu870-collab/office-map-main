-- Prior releases did not remove reporting assignments after a conversion.
-- One entered project has a matching stock building, the other is unconfirmed.
do $$
declare
  person uuid:='16200000-0000-4000-8000-000000000001';
  building uuid:='16200000-0000-4000-8000-000000000002';
  confirmed uuid:='16200000-0000-4000-8000-000000000003';
  other uuid:='16200000-0000-4000-8000-000000000004';
  y integer; q integer;
begin
  select submission_year,submission_quarter into strict y,q from private.active_submission_period_v1();
  insert into auth.users(id,email) values(person,'former-assignee@example.invalid');
  insert into public.user_roles(user_id,role,chinese_name) values(person,'editor','合成负责人')
    on conflict(user_id) do update set role=excluded.role,chinese_name=excluded.chinese_name;
  insert into public.buildings(id,name,grade,project_type,is_entered_market)
    values(building,'合成已转存量楼','A','stock',true);
  insert into public.future_supplies(id,building_id,name,grade,location_lng,location_lat,is_entered_market)
    values(confirmed,building,'合成已转存量楼','A',116,39,false),
          (other,null,'合成待确认供应','B',116,40,false);
  insert into public.future_supply_assignments(future_supply_id,user_id,record_year,record_quarter)
    values(confirmed,person,y-1,4),(confirmed,person,y,q),(confirmed,person,y+1,1),(other,person,y,q);
  update public.future_supplies set is_entered_market=true where id in (confirmed,other);
end $$;
