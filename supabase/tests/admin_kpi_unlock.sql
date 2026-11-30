-- Transaction-only fixtures. This script must end in ROLLBACK.
begin;
do $test$
declare
 actor uuid; owner_name text; strategic_id text; outcome_id text; goal jsonb; draft jsonb; locked jsonb; newer jsonb;
 cfg jsonb; row_data jsonb; connection jsonb; payload jsonb; other jsonb;
 metric_key text:='validation-method-'||gen_random_uuid(); related_key text:='validation-related-'||gen_random_uuid();
begin
 select user_id into strict actor from compass_private.members where active and 'admin'=any(roles) order by user_id limit 1;
 perform set_config('request.jwt.claim.sub',actor::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 select name into strict owner_name from compass_private.departments order by name limit 1;
 select o.id,m.id into strict strategic_id,outcome_id from compass_private.strategic_objectives o join compass_private.strategic_measures m on m.pillar_id=o.pillar_id order by o.id,m.id limit 1;
 goal:=public.compass_admin_save_annual_objective(jsonb_build_object('title','Validation retention objective','year',2027,'strategicObjectiveId',strategic_id,'strategicMeasureId',outcome_id));
 cfg:=jsonb_build_object('name','Validation onboarding completion','definition','Completion of the onboarding process','sourceNote','HR register: eligible new hires; report each cohort once','scope','department','relatedDepartment',owner_name,'ownerDepartments',jsonb_build_array(owner_name),'unit','percent','formula','percentage','aggregation','weighted_rate','visualization','line','year',2027,'annualObjectiveId',goal->>'id','startsOn','2027-07-15','effectiveFrom','2027-07-15','inputLabels',jsonb_build_object('numerator','Completed onboarding','denominator','Eligible new hires'),'target',jsonb_build_object('operator','gte','value',90));
 draft:=public.compass_admin_save_kpi_draft(jsonb_build_object('metricId',metric_key,'configuration',cfg));
 locked:=public.compass_admin_publish_kpi(jsonb_build_object('draftId',draft->>'id','expectedRevision',draft->'revision'));
 if locked->>'state'<>'published' then raise exception 'Publish failed'; end if;
 payload:=jsonb_build_object('id',gen_random_uuid(),'metricId',metric_key,'department',owner_name,'period','2027-07','observedOn','2027-07-20','numerator',9,'denominator',10,'value',999,'description','Validation cohort','contributionKind','result');
 row_data:=public.compass_save_metric_entry(payload);
 if (row_data->>'value')::numeric<>90 or row_data->>'method_version_id'<>locked->>'id' then raise exception 'Server did not apply locked formula'; end if;
 perform public.compass_save_metric_entry(payload);
 perform public.compass_save_metric_entry(payload||jsonb_build_object('id',gen_random_uuid(),'numerator',9,'denominator',90));
 if (select count(*) from compass_private.metric_entries where metric_id=metric_key)<>2 then raise exception 'Repeated monthly results or retry failed'; end if;
 begin
  perform public.compass_save_metric_entry(payload||jsonb_build_object('id',gen_random_uuid(),'observedOn','2027-07-01'));
  raise exception 'Pre-start result accepted';
 exception when others then if sqlerrm='Pre-start result accepted' then raise; end if; end;
 begin
  update compass_private.kpi_method_versions set configuration=cfg where id=(locked->>'id')::uuid;
  raise exception 'Locked rules changed';
 exception when others then if sqlerrm='Locked rules changed' then raise; end if; end;
 draft:=public.compass_admin_unlock_kpi(jsonb_build_object('metricId',metric_key,'publishedVersionId',locked->>'id','reason','Use the latest cohort result going forward'));
 cfg:=draft->'configuration'||jsonb_build_object('effectiveFrom','2027-08-01','aggregation','latest');
 draft:=public.compass_admin_save_kpi_draft(jsonb_build_object('metricId',metric_key,'configuration',cfg,'expectedRevision',draft->'revision'));
 newer:=public.compass_admin_publish_kpi(jsonb_build_object('draftId',draft->>'id','expectedRevision',draft->'revision'));
 if (compass_private.kpi_method_at(metric_key,date '2027-07-31')).id is distinct from (locked->>'id')::uuid then raise exception 'July history changed'; end if;
 if (select count(*) from compass_private.metric_entries where metric_id=metric_key and method_version_id=(locked->>'id')::uuid)<>2 then raise exception 'Existing inputs were reinterpreted'; end if;
 row_data:=public.compass_save_metric_entry(payload||jsonb_build_object('id',gen_random_uuid(),'period','2027-08','observedOn','2027-08-02','numerator',8));
 if row_data->>'method_version_id'<>newer->>'id' or (row_data->>'value')::numeric<>80 then raise exception 'New rules not applied'; end if;
 begin
  perform public.compass_save_metric_entry(payload||jsonb_build_object('period','2027-08','observedOn','2027-08-03','expectedRevision',1));
  raise exception 'Correction moved between versions';
 exception when others then if sqlerrm='Correction moved between versions' then raise; end if; end;
 cfg:=cfg||jsonb_build_object('name','Validation retention outcome','effectiveFrom','2027-07-15');
 other:=public.compass_admin_save_kpi_draft(jsonb_build_object('metricId',related_key,'configuration',cfg));
 other:=public.compass_admin_publish_kpi(jsonb_build_object('draftId',other->>'id','expectedRevision',other->'revision'));
 payload:=jsonb_build_object('id',gen_random_uuid(),'sourceMetricId',metric_key,'targetMetricId',related_key,'relationshipType','supports','effectiveFrom','2027-07-15','rationale','Better onboarding may improve retention');
 connection:=public.compass_admin_save_kpi_relationship(payload);
 perform public.compass_admin_save_kpi_relationship(payload);
 perform public.compass_admin_end_kpi_relationship(jsonb_build_object('id',connection->>'id','expectedRevision',connection->'revision','effectiveTo','2027-12-31'));
 if not exists(select 1 from compass_private.kpi_relationships where id=(connection->>'id')::uuid and effective_to=date '2027-12-31') then raise exception 'Connection history missing'; end if;
 if not exists(select 1 from jsonb_array_elements(public.compass_scorecard_data(date '2027-08-01')->'observations') e where e->>'methodVersionId'=newer->>'id') then raise exception 'Scorecard version data missing'; end if;
 if (public.compass_admin_kpi_evidence(metric_key,2027)->>'totalEntries')::integer<>3 then raise exception 'Evidence count incorrect'; end if;
 draft:=public.compass_admin_unlock_kpi(jsonb_build_object('metricId',metric_key,'publishedVersionId',newer->>'id','reason','Admin configuration update'));
 cfg:=draft->'configuration'||jsonb_build_object('effectiveFrom','2027-09-01','unit','count','formula','reported','aggregation','latest','inputLabels',jsonb_build_object('value','Reported count'));
 draft:=public.compass_admin_save_kpi_draft(jsonb_build_object('metricId',metric_key,'configuration',cfg,'expectedRevision',draft->'revision'));
 newer:=public.compass_admin_publish_kpi(jsonb_build_object('draftId',draft->>'id','expectedRevision',draft->'revision'));
 if newer->'configuration'->>'unit'<>'count' then raise exception 'Admin unit edit did not publish'; end if;
 if (compass_private.kpi_method_at(metric_key,date '2027-07-31')).configuration->>'unit'<>'percent' then raise exception 'Historical unit changed'; end if;
 if (select count(*) from compass_private.metric_entries where metric_id=metric_key and method_version_id=(locked->>'id')::uuid)<>2 then raise exception 'Historical entries changed'; end if;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 begin
  perform public.compass_admin_unlock_kpi(jsonb_build_object('metricId',metric_key,'publishedVersionId',newer->>'id','reason','Not an admin'));
  raise exception 'Non-admin unlocked';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 begin
  perform public.compass_admin_publish_kpi(jsonb_build_object('draftId',draft->>'id','expectedRevision',draft->'revision'));
  raise exception 'Non-admin published';
 exception when insufficient_privilege then null; end;
end $test$;
select 'Admin KPI editing: unlock, unit changes, publish, history and access checks passed' as validation;
rollback;
