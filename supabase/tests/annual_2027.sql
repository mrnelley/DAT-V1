begin;
do $test$
declare actor uuid; report jsonb; data jsonb; entry jsonb; corrected jsonb; payload jsonb; method_id uuid; cfg jsonb; original_goal numeric;
begin
 select user_id into strict actor from compass_private.members where active and 'admin'=any(roles) order by user_id limit 1;
 perform set_config('request.jwt.claim.sub',actor::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 data:=public.compass_kpi_catalog(2027);
 if jsonb_array_length(data->'metrics')<>108 then raise exception 'Expected 108 planned 2027 KPIs'; end if;
 if exists(select 1 from jsonb_array_elements(data->'metrics') m where (m->>'planned')::boolean is distinct from true or m->>'domain' is null) then raise exception 'Missing annual alignment or domain'; end if;
 if not exists(select 1 from jsonb_array_elements(data->'metrics') m where m->>'id'='property-management-5' and m->'ownerDepartments' ?& array['Finance','Property Management'] and m->'target'->>'value'='2509940') then raise exception 'Shared PM fee setup missing'; end if;
 if exists(select 1 from compass_private.departments where name='Operations') then raise exception 'Operations affiliation was changed'; end if;
 if not exists(select 1 from jsonb_array_elements(data->'metrics') m where m->>'id'='operations-2' and m->'ownerDepartments' ? 'Operations') then raise exception 'Operations reporting team missing'; end if;
 if (select count(*) from compass_private.strategic_measures)<>19 then raise exception '2030 catalog changed'; end if;
 if (select configuration->>'unit' from compass_private.kpi_method_versions where metric_id='human-resources-1' and version=1)<>'count' then raise exception 'Historical HR method was changed'; end if;
 if (select configuration->>'unit' from compass_private.kpi_method_versions where metric_id='property-management-2' and version=1)<>'USD' then raise exception 'Historical rent units were changed'; end if;
 if (select configuration->'baseline'->>'value' from compass_private.kpi_method_versions where metric_id='finance-3' and version=1)<>'1800000' then raise exception 'Historical baseline was changed'; end if;
 select id,configuration into method_id,cfg from compass_private.kpi_method_versions where metric_id='resident-services-2' and configuration->>'year'='2027' and state='published';
 payload:=jsonb_build_object('id',gen_random_uuid(),'metricId','resident-services-2','department','Resident Services','period','2027-02','observedOn','2027-02-14','value',999,
   'inputValues',jsonb_build_object('stability',99,'tenure',60,'positiveMoves',80,'satisfaction',90),'description','','contributionKind','result');
 entry:=public.compass_save_metric_entry(payload);
 if (entry->>'value')::numeric<>84.9 or entry->'input_values'->>'tenure'<>'60' or entry->>'method_version_id'<>method_id::text then raise exception 'Server must calculate and preserve the approved blend'; end if;
 if public.compass_save_metric_entry(payload)->>'id'<>entry->>'id' then raise exception 'Retry did not preserve entry identity'; end if;
 corrected:=public.compass_save_metric_entry(payload||jsonb_build_object('expectedRevision',1,'inputValues',jsonb_build_object('stability',99,'tenure',70,'positiveMoves',80,'satisfaction',90)));
 if (corrected->>'value')::numeric<>85.9 or corrected->>'revision'<>'2' then raise exception 'Correction did not update reported blend'; end if;
 if not exists(select 1 from compass_private.metric_entry_revisions where entry_id=(entry->>'id')::uuid and revision=1 and snapshot->'input_values'->>'tenure'='60') then raise exception 'Previous component inputs were lost'; end if;
 report:=public.compass_scorecard_data('2027-02-01');
 if not exists(select 1 from jsonb_array_elements(report->'observations') e where e->>'id'=entry->>'id' and e->'inputValues'->>'tenure'='70') then raise exception 'Scorecard lost component details'; end if;
 begin
  perform public.compass_save_metric_entry(payload||jsonb_build_object('id',gen_random_uuid(),'inputValues',jsonb_build_object('stability',99)));
  raise exception 'Missing component accepted' using errcode='XX000';
 exception when raise_exception then null; end;
 begin
  perform public.compass_save_metric_entry(payload||jsonb_build_object('id',gen_random_uuid(),'inputValues',jsonb_build_object('stability',99,'tenure',101,'positiveMoves',80,'satisfaction',90)));
  raise exception 'Out-of-range component accepted' using errcode='XX000';
 exception when raise_exception then null; end;
 payload:=jsonb_build_object('id',gen_random_uuid(),'metricId','human-resources-5','department','Human Resources','period','2027-02','observedOn','2027-02-15','value',3,'description','','contributionKind','result');
 perform public.compass_save_metric_entry(payload);
 if not exists(select 1 from jsonb_array_elements(data->'metrics') m where m->>'id'='human-resources-5' and m->'target'='null'::jsonb) then raise exception 'Tracking-only KPI acquired a target'; end if;
 perform public.compass_admin_save_annual_target(jsonb_build_object('requestId',gen_random_uuid(),'metricId','red-lihtc-awards','effectiveMonth','2027-06-01','expectedRevision',null,'value',5,'operator','gte'));
 select (configuration->'target'->>'value')::numeric into original_goal from compass_private.kpi_method_versions where metric_id='red-lihtc-awards' and state='published';
 if original_goal<>4 then raise exception 'A target edit rewrote the original method'; end if;
 report:=public.compass_weekly_context('2027-02-15');
 if jsonb_array_length(report->'kpis')<>108 then raise exception 'Weekly reporting roster is incomplete'; end if;
 if has_function_privilege('anon','public.compass_kpi_catalog(integer)','execute') or has_function_privilege('authenticated','public.compass_kpi_catalog_before_2027(integer)','execute') then raise exception 'Unexpected catalog permission'; end if;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 begin
  perform public.compass_save_metric_entry(payload||jsonb_build_object('id',gen_random_uuid()));
  raise exception 'Unauthorized result saved' using errcode='XX000';
 exception when insufficient_privilege then null; end;
end $test$;
select '2027 roster, reporting, blend history, annual target edits, weekly links and permissions passed' as validation;
rollback;
