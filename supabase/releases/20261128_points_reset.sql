-- User-authorized MVP reset. Preserve all previous awards before clearing balances.
begin;
set local lock_timeout='10s';
select pg_advisory_xact_lock(hashtextextended('compass-weekly-points-evaluation',0));
do $$ begin
 if not exists(select 1 from compass_private.releases where version='20261128_points_reset') then
  insert into compass_private.weekly_points_transition_archive select p.*,clock_timestamp() from compass_private.weekly_points p;
  delete from compass_private.weekly_points;
  -- First full submission cycle after the November 30 launch: Friday December 4 -> Monday December 7.
  update compass_private.weekly_settings set starts_on='2026-12-07',initial_points=100;
  update compass_private.weekly_evaluation_policy set starts_on='2026-12-07';
  insert into compass_private.weekly_audit(position_id,action,details)
  select id,'mvp_points_reset',jsonb_build_object('startingPoints',100,'scoringStartsOn','2026-12-07','reason','User requested MVP launch reset') from compass_private.positions where active;
  insert into compass_private.releases(version) values('20261128_points_reset');
 end if;
end $$;
commit;
