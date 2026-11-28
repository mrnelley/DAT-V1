-- Run inside a transaction and roll back: these fixtures must never be retained.
begin;
do $$
declare
 admin_id uuid; owner_name text; objective_id text; measure_id text; enterprise_id text;
 goal jsonb; kpi jsonb; first_entry jsonb; payload jsonb; report jsonb; result jsonb;
 priority_id text:=gen_random_uuid()::text; kpi_id text:='validation-'||gen_random_uuid()::text;
 region jsonb; property_record jsonb; manager jsonb; regional jsonb; director jsonb;
begin
 select user_id into strict admin_id from compass_private.members where active and 'admin'=any(roles) order by user_id limit 1;
 perform set_config('request.jwt.claim.sub',admin_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'role','authenticated')::text,true);
 select name into strict owner_name from compass_private.departments order by name limit 1;
 select o.id,m.id into strict objective_id,measure_id from compass_private.strategic_objectives o join compass_private.strategic_measures m on m.pillar_id=o.pillar_id order by o.id,m.id limit 1;
 goal:=public.compass_admin_save_annual_objective(jsonb_build_object('title','Validation objective','year',2026,'strategicObjectiveId',objective_id,'strategicMeasureId',measure_id));
 kpi:=public.compass_admin_save_kpi_draft(jsonb_build_object('metricId',kpi_id,'configuration',jsonb_build_object('formula','percentage','startsOn','2026-11-01','effectiveFrom','2026-11-01','sourceNote','Validation register','inputLabels',jsonb_build_object('numerator','Successful count','denominator','Eligible total'),'name','Validation utilization','definition','Participants divided by eligible population.','scope','enterprise','relatedDepartment',owner_name,'ownerDepartments',jsonb_build_array(owner_name),'unit','percent','aggregation','weighted_rate','visualization','line','year',2026,'annualObjectiveId',goal->>'id')));
 kpi:=public.compass_admin_publish_kpi(jsonb_build_object('draftId',kpi->>'id','expectedRevision',kpi->'revision'));
 payload:=jsonb_build_object('id',gen_random_uuid(),'metricId',kpi_id,'department',owner_name,'period','2026-11','observedOn','2026-11-28','numerator',9,'denominator',10,'description','Validation result','contributionKind','result');
 first_entry:=public.compass_save_metric_entry(payload);
 result:=public.compass_save_metric_entry(payload);
 if result->>'id'<>first_entry->>'id' or (result->>'revision')::integer<>1 then raise exception 'Entry retry was not idempotent'; end if;
 perform public.compass_save_metric_entry(payload||jsonb_build_object('id',gen_random_uuid(),'numerator',9,'denominator',90));
 if (select count(*) from compass_private.metric_entries where metric_id=kpi_id)<>2 then raise exception 'Multiple results per department/month failed'; end if;
 if abs((select 100*sum(numerator)/sum(denominator) from compass_private.metric_entries where metric_id=kpi_id)-18)>0.001 then raise exception 'Weighted rate inputs were not preserved'; end if;
 begin
  perform public.compass_save_metric_entry(payload||jsonb_build_object('id',gen_random_uuid(),'denominator',0));
  raise exception 'Invalid denominator was accepted';
 exception when others then if sqlerrm='Invalid denominator was accepted' then raise; end if; end;
 select id into strict enterprise_id from compass_private.enterprise_objectives where active order by id limit 1;
 payload:=jsonb_build_object('userId',admin_id,'week','2026-12-07','expectedRevision',0,'draft',jsonb_build_object('capacity','enterprise','note','Validation only','entries',jsonb_build_array(jsonb_build_object('id',priority_id,'title','Validation weekly priority','desiredResult','Verify annual alignment','commitmentType','enterprise','objectiveId',enterprise_id,'departmentPriorityId','','due','2026-12-11','status','good','support','','tasks','[]'::jsonb,'kpiIds',jsonb_build_array(kpi_id)))));
 report:=public.compass_save_weekly(payload,true);
 if report->>'user_id'<>admin_id::text or (report->>'revision')::integer<>1 then raise exception 'Weekly report did not belong to the user'; end if;
 result:=public.compass_save_weekly(payload,true);
 if (result->>'revision')::integer<>1 then raise exception 'Weekly retry created a second revision'; end if;
 perform public.compass_save_metric_entry(jsonb_build_object('id',gen_random_uuid(),'metricId',kpi_id,'department',owner_name,'period','2026-12','observedOn','2026-12-07','description','Validation supporting action','contributionKind','support','weeklyUserId',admin_id,'weeklyWeek','2026-12-07','priorityId',priority_id));
 if (select count(*) from compass_private.metric_entries e where e.metric_id=kpi_id and e.priority_id=payload->'draft'->'entries'->0->>'id' and e.contribution_kind='support')<>1 then raise exception 'Weekly KPI link failed'; end if;
 result:=public.compass_scorecard_data(date '2026-12-01');
 if (result->>'modelVersion')::integer<>2 or jsonb_typeof(result->'observations')<>'array' then raise exception 'New scorecard data contract failed'; end if;
 if not exists(select 1 from jsonb_array_elements(public.compass_kpi_catalog(2026)->'metrics') m where m->>'id'=kpi_id and (m->>'planned')::boolean) then raise exception 'KPI catalog omitted the annual plan'; end if;
 manager:=public.compass_admin_save_position(jsonb_build_object('title','Validation Property Manager','department','Property Management','positionKind','property_manager','roles',jsonb_build_array('staff'),'features','{}'::jsonb,'active',true));
 regional:=public.compass_admin_save_position(jsonb_build_object('title','Validation Regional Manager','department','Property Management','positionKind','regional_manager','roles',jsonb_build_array('olt'),'features','{}'::jsonb,'active',true));
 director:=public.compass_admin_save_position(jsonb_build_object('title','Validation PM Director','department','Property Management','positionKind','property_management_director','roles',jsonb_build_array('olt'),'features','{}'::jsonb,'active',true));
 region:=public.compass_admin_save_region(jsonb_build_object('name','Validation region '||gen_random_uuid(),'regionalManagerPositionId',regional->>'id','directorPositionId',director->>'id'));
 property_record:=jsonb_build_object('id',public.compass_admin_save_property(jsonb_build_object('name','Validation property','location','Validation only','units',0,'active',true)),'revision',1);
 result:=public.compass_admin_assign_property(jsonb_build_object('id',property_record->>'id','expectedRevision',property_record->'revision','propertyManagerPositionId',manager->>'id','regionId',region->>'id'));
 if result->>'region_id'<>region->>'id' or result->>'property_manager_position_id'<>manager->>'id' then raise exception 'Property hierarchy assignment failed'; end if;
 begin
  perform public.compass_admin_save_position(jsonb_build_object('id',manager->>'id','title','Invalid role change','positionKind','standard','active',true,'roles',jsonb_build_array('olt'),'expectedRevision',manager->'revision'));
  raise exception 'Referenced Property Manager position was allowed to change type';
 exception when others then if sqlerrm='Referenced Property Manager position was allowed to change type' then raise; end if; end;
 perform compass_private.evaluate_weekly_points(timestamptz '2026-12-07 14:01:00+00');
 perform compass_private.evaluate_weekly_points(timestamptz '2026-12-07 14:01:00+00');
 if (select count(*) from compass_private.person_weekly_points where user_id=admin_id and week=date '2026-12-07')<>1
 or (select points from compass_private.person_weekly_points where user_id=admin_id and week=date '2026-12-07')<>5 then raise exception 'One weekly award per person failed'; end if;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 begin
  perform public.compass_kpi_catalog(2026);
  raise exception 'Unassigned account accessed KPI catalog';
 exception when insufficient_privilege then null; end;
end $$;
rollback;
