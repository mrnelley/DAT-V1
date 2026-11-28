-- Transaction-only verification; no sample reporting records are retained.
begin;
do $test$
declare actor uuid; objective_id text; measure_id text; goal jsonb; draft jsonb; cfg jsonb; locked jsonb; payload jsonb; saved jsonb;
begin
 select user_id into strict actor from compass_private.members where active and 'admin'=any(roles) order by user_id limit 1;
 perform set_config('request.jwt.claim.sub',actor::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 select o.id,m.id into strict objective_id,measure_id from compass_private.strategic_objectives o join compass_private.strategic_measures m on m.pillar_id=o.pillar_id order by o.id,m.id limit 1;
 goal:=public.compass_admin_save_annual_objective(jsonb_build_object('title','Validation reported fundraising','year',2027,'strategicObjectiveId',objective_id,'strategicMeasureId',measure_id));
 select to_jsonb(v) into strict draft from compass_private.kpi_method_versions v where metric_id='community-relations-1' and state='draft';
 cfg:=draft->'configuration'||jsonb_build_object('year',2027,'effectiveFrom','2027-01-01','annualObjectiveId',goal->>'id','reportingMode','snapshot','formula','reported','aggregation','latest','sourceNote','Report the current fundraising total');
 draft:=public.compass_admin_save_kpi_draft(jsonb_build_object('metricId','community-relations-1','configuration',cfg,'expectedRevision',draft->'revision'));
 locked:=public.compass_admin_publish_kpi(jsonb_build_object('draftId',draft->>'id','expectedRevision',draft->'revision'));
 payload:=jsonb_build_object('id',gen_random_uuid(),'metricId','community-relations-1','department','Community Relations','period','2027-01','observedOn','2027-01-02','value',150000,'contributionKind','result');
 saved:=public.compass_save_metric_entry(payload);
 if saved->>'description'<>'Reported KPI update' or (saved->>'value')::numeric<>150000 or saved->>'category_id' is not null then raise exception 'Direct reporting incorrectly required notes or a transaction category'; end if;
 if saved->>'created_by'<>actor::text or saved->>'method_version_id'<>locked->>'id' then raise exception 'Update author or locked rules were not retained'; end if;
 if public.compass_save_metric_entry(payload)->>'id'<>saved->>'id' then raise exception 'Retry created another entry'; end if;
 perform public.compass_save_metric_entry(payload||jsonb_build_object('id',gen_random_uuid(),'value',200000,'observedOn','2027-01-20'));
 if (select count(*) from compass_private.metric_entries where metric_id='community-relations-1' and period=date '2027-01-01')<>2 then raise exception 'As-needed updates were not retained individually'; end if;
end $test$;
select 'Direct reporting: dated amounts, optional notes, no transaction category, author history and retry passed' as validation;
rollback;
