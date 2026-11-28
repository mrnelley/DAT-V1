begin;
do $test$
declare
 actor uuid;
 month_start date:=date_trunc('month',now() at time zone 'America/New_York')::date;
 payload jsonb;
 report jsonb;
begin
 select user_id into strict actor from compass_private.members where active and 'admin'=any(roles) order by user_id limit 1;
 perform set_config('request.jwt.claim.sub',actor::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 if not exists(select 1 from compass_private.kpi_annual_plans where metric_id='finance-3' and year=2026) then raise exception 'Missing accounts receivable annual link'; end if;
 if not exists(select 1 from compass_private.kpi_method_versions where metric_id='finance-3' and state='published' and configuration->'baseline'->>'value'='1800000') then raise exception 'Missing opening balance'; end if;
 if exists(select 1 from compass_private.kpi_annual_plans p join compass_private.metric_definitions m on m.id=p.metric_id where (m.department='Resident Services' or m.id='finance-11') and p.annual_objective_id in (select a.id from compass_private.annual_objectives a where a.year=2026 and a.id=md5('compass:2026:annual-objective:'||a.strategic_objective_id||':'||a.strategic_measure_id)::uuid)) then raise exception 'Reserved definitions were linked'; end if;
 payload:=jsonb_build_object('requestId',gen_random_uuid(),'metricId','finance-3','effectiveMonth',month_start,'expectedRevision',null,'value',1600000,'operator','lte');
 perform public.compass_admin_save_annual_target(payload);
 perform public.compass_admin_save_annual_target(payload);
 perform public.compass_admin_save_annual_target(payload||jsonb_build_object('requestId',gen_random_uuid(),'expectedRevision',1,'value',1550000));
 report:=public.compass_scorecard_data(month_start);
 if not exists(select 1 from jsonb_array_elements(report->'metrics') m cross join lateral jsonb_array_elements(m->'annualTargets') t where m->>'id'='finance-3' and t->'target'->>'value'='1550000' and t->>'revision'='2') then raise exception 'Target revision missing from scorecard'; end if;
 if exists(select 1 from compass_private.annual_kpi_targets where metric_id='finance-3' and effective_month<month_start) then raise exception 'Earlier months changed'; end if;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 begin
  perform public.compass_admin_save_annual_target(payload);
  raise exception 'Unauthorized target write';
 exception when insufficient_privilege then null; end;
end $test$;
select 'Annual links, accounts receivable baseline, target updates, history and permissions passed' as validation;
rollback;
