-- Run against an isolated restored database. All test writes roll back.
begin;
do $test$
declare actor uuid; before_data jsonb; item record; result jsonb; catalog jsonb; cfg jsonb; prior compass_private.kpi_method_versions; draft jsonb; draft_2027 jsonb; published jsonb; future jsonb; original jsonb;
begin
 select user_id into strict actor from compass_private.members where active and 'admin'=any(roles) order by user_id limit 1;
 perform set_config('request.jwt.claim.sub',actor::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 select rows into before_data from compass_private.kpi_reconciliation_backups where release='20261130_kpi_identity_reporting' and table_name='metric_entries';
 if (select jsonb_agg(e-'metric_id' order by e->>'id') from jsonb_array_elements(before_data) e) is distinct from (select jsonb_agg(to_jsonb(e)-'metric_id' order by id) from compass_private.metric_entries e) then raise exception 'Saved results were changed';end if;
 select rows into before_data from compass_private.kpi_reconciliation_backups where release='20261130_kpi_identity_reporting' and table_name='kpi_method_versions';
 for item in select e from jsonb_array_elements(before_data) e where e->'configuration'->>'year'='2027' loop
  if not exists(select 1 from compass_private.kpi_method_versions where id=(item.e->>'id')::uuid and configuration=item.e->'configuration' and state=item.e->>'state' and effective_from=(item.e->>'effective_from')::date) then raise exception '2027 definition lost';end if;
 end loop;
 if exists(select 1 from compass_private.metric_definitions m join compass_private.kpi_aliases a on a.alias_id=m.id) then raise exception 'Duplicate identity remains';end if;
 catalog:=public.compass_kpi_catalog(2026);
 for item in select distinct unnest(metric_ids) id from compass_private.leadership_commitments where quarter_start='2026-10-01' loop
  select * into prior from compass_private.kpi_method_versions where metric_id=item.id and state='published' and configuration->>'year'='2026' order by effective_from desc,version desc limit 1;
  if prior.id is null then raise exception 'Q4 KPI cannot report in 2026: %',item.id;end if;
  if not exists(select 1 from jsonb_array_elements(catalog->'metrics') m where m->>'id'=item.id and (m->>'planned')::boolean) then raise exception 'Q4 KPI missing from catalog: %',item.id;end if;
  result:=public.compass_save_metric_entry(jsonb_build_object('id',gen_random_uuid(),'metricId',item.id,'department',coalesce((select name from compass_private.departments where name=prior.configuration->>'relatedDepartment'),'Finance'),'period','2026-11','observedOn','2026-11-30','value',10,'description','Rollback-only 2026 reporting test','contributionKind','result'));
  if result->>'metric_id'<>item.id or result->>'period'<>'2026-11-01' then raise exception 'Wrong reporting identity/year';end if;
 end loop;
 -- The future-year draft and definition cannot block or be changed by a 2026 edit.
 select jsonb_agg(to_jsonb(v) order by id) into future from compass_private.kpi_method_versions v where metric_id='human-resources-1' and configuration->>'year'='2027';
 select * into prior from compass_private.kpi_method_versions where metric_id='human-resources-1' and state='published' and configuration->>'year'='2027' order by effective_from desc,version desc limit 1;
 draft_2027:=public.compass_admin_unlock_kpi(jsonb_build_object('metricId',prior.metric_id,'publishedVersionId',prior.id,'reason','Rollback future-year draft test'));
 select * into prior from compass_private.kpi_method_versions where metric_id='human-resources-1' and state='published' and configuration->>'year'='2026' order by effective_from desc,version desc limit 1;
 draft:=public.compass_admin_unlock_kpi(jsonb_build_object('metricId',prior.metric_id,'publishedVersionId',prior.id,'reason','Rollback current-year draft test'));
 if draft->'configuration'->>'year'<>'2026' then raise exception 'Unlocked wrong planning year';end if;
 cfg:=draft->'configuration'||jsonb_build_object('definition','Updated 2026 survey instructions only.','sourceNote','Employee survey register');
 draft:=public.compass_admin_save_kpi_draft(jsonb_build_object('metricId',prior.metric_id,'configuration',cfg,'expectedRevision',draft->'revision'));
 published:=public.compass_admin_publish_kpi(jsonb_build_object('draftId',draft->>'id','expectedRevision',draft->'revision'));
 if published->'configuration'->>'year'<>'2026' then raise exception 'Published wrong year';end if;
 if not exists(select 1 from compass_private.kpi_method_versions where id=(draft_2027->>'id')::uuid and state='draft' and configuration=draft_2027->'configuration') then raise exception '2027 draft changed';end if;
 if future is distinct from (select jsonb_agg(to_jsonb(v) order by id) from compass_private.kpi_method_versions v where metric_id='human-resources-1' and configuration->>'year'='2027' and state='published') then raise exception '2027 published rules changed';end if;
 begin
  insert into compass_private.metric_definitions(id,name) values('validation-duplicate-kpi','Employee satisfaction');
  raise exception 'Duplicate KPI was accepted' using errcode='ZX001';
 exception when sqlstate 'ZX001' then raise;when others then if position('already exists' in sqlerrm)=0 then raise;end if;end;
 result:=public.compass_scorecard_range('2026-10-01','2026-11-30');
 if exists(select 1 from jsonb_array_elements(result->'metrics') m join compass_private.kpi_aliases a on a.alias_id=m->>'id') then raise exception 'Scorecard contains aliases';end if;
end; $test$;
rollback;
