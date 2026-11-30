-- Workspace membership and user-confirmed 2027 KPI targets.
begin;
set local lock_timeout='10s';
create or replace function compass_private.can_access_leadership_space(space_name text) returns boolean language sql stable security definer set search_path='' as $$
 select space_name in ('elt','olt') and (compass_private.is_admin() or space_name=any(compass_private.person_roles(auth.uid())));
$$;
create or replace function compass_private.require_leadership_space(space_name text) returns void language plpgsql security definer set search_path='' as $$
begin
 if not compass_private.can_access_leadership_space(space_name) then raise exception '% membership required',upper(space_name) using errcode='42501'; end if;
end; $$;
revoke all on function compass_private.can_access_leadership_space(text),compass_private.require_leadership_space(text) from public,anon,authenticated;

do $access$ declare definition text; routine text; space_name text; begin
 foreach routine in array array['compass_elt_workspace(date)','compass_save_elt_workspace(jsonb)','compass_olt_workspace(date)','compass_save_olt_workspace(jsonb)'] loop
  space_name:=case when routine like '%_olt_%' then 'olt' else 'elt' end;
  select pg_get_functiondef(('public.'||routine)::regprocedure) into definition;
  if position('require_leadership_space' in definition)=0 then
   definition:=replace(definition,'perform compass_private.require_mvp();','perform compass_private.require_mvp(); perform compass_private.require_leadership_space('||quote_literal(space_name)||');');
   if position('require_leadership_space' in definition)=0 then raise exception 'Unexpected workspace routine %',routine; end if;
   execute definition;
  end if;
 end loop;
 select pg_get_functiondef('public.compass_access_context()'::regprocedure) into definition;
 if position('can_access_leadership_space' in definition)=0 then
  definition:=replace(definition,'''leadership'',compass_private.can_read_metrics()', '''leadership'',(compass_private.can_access_leadership_space(''elt'') or compass_private.can_access_leadership_space(''olt'')),''elt'',compass_private.can_access_leadership_space(''elt''),''olt'',compass_private.can_access_leadership_space(''olt'')');
  if position('can_access_leadership_space' in definition)=0 then raise exception 'Unexpected access context'; end if;
  execute definition;
 end if;
 -- Weekly users can still see the shared quarterly theme without reading the ELT workspace.
 select pg_get_functiondef('public.compass_weekly_context(date)'::regprocedure) into definition;
 if position('quarterlyTheme' in definition)=0 then
  definition:=replace(definition,'return data||jsonb_build_object(', 'return data||jsonb_build_object(''quarterlyTheme'',(select jsonb_build_object(''title'',title,''quarterLabel'',to_char(quarter_start,''"Q"Q YYYY'')) from compass_private.elt_quarterly_themes where quarter_start=date_trunc(''quarter'',selected)::date),');
  if position('quarterlyTheme' in definition)=0 then raise exception 'Unexpected weekly context'; end if;
  execute definition;
 end if;
end; $access$;

do $targets$ declare item jsonb; prior compass_private.kpi_method_versions; cfg jsonb; next_version integer; begin
 if exists(select 1 from compass_private.releases where version='20261130_workspace_access_targets') then return; end if;
 for item in select value from jsonb_array_elements($metrics$[{"id":"property-management-12","name":"Average turnover time — FT","domain":"Portfolio Performance","objective":"liquidity","unit":"days","scope":"department","relatedDepartment":"Property Management","ownerDepartments":["Property Management"],"departmentScopes":{"Property Management":"department"},"definition":"Reported average turnover time in days for FT properties.","reportingMode":"snapshot","aggregation":"latest","formula":"reported","visualization":"line","sourceNote":"Enter the current reported figure. Add context when useful. Updates retain their date and author.","inputLabels":{"value":"FT average turnover time (days)"},"target":{"value":8,"operator":"lte"},"goalStatus":"set","operator":"lte","goalNote":"FT target: 8 days. Lower is better."},{"id":"pm-turnover-pt","name":"Average turnover time — PT","domain":"Portfolio Performance","objective":"liquidity","unit":"days","scope":"department","relatedDepartment":"Property Management","ownerDepartments":["Property Management"],"departmentScopes":{"Property Management":"department"},"definition":"Reported average turnover time in days for PT properties.","reportingMode":"snapshot","aggregation":"latest","formula":"reported","visualization":"line","sourceNote":"Enter the current reported figure. Add context when useful. Updates retain their date and author.","inputLabels":{"value":"PT average turnover time (days)"},"target":{"value":14,"operator":"lte"},"goalStatus":"set","operator":"lte","goalNote":"PT target: 14 days. Lower is better."},{"id":"operations-1","name":"Cybersecurity risk score","domain":"Operational Efficiency","objective":"security","unit":"score","scope":"enterprise","relatedDepartment":"Operations","ownerDepartments":["Operations"],"departmentScopes":{"Operations":"enterprise"},"definition":"Reported cybersecurity risk score.","reportingMode":"snapshot","aggregation":"latest","formula":"reported","visualization":"line","sourceNote":"Enter the current reported figure. Add context when useful. Updates retain their date and author.","inputLabels":{"value":"Reported score"},"target":{"value":630,"operator":"gte"},"goalStatus":"set","operator":"gte","goalNote":"Target: 630. Higher is better."}]$metrics$::jsonb) loop
  select * into strict prior from compass_private.kpi_method_versions where metric_id=case when item->>'id'='pm-turnover-pt' then 'property-management-12' else item->>'id' end and state='published' and configuration->>'year'='2027' order by version desc limit 1;
  cfg:=prior.configuration||jsonb_build_object('name',item->>'name','definition',item->>'definition','target',item->'target','goalStatus','set','goalNote',item->>'goalNote','inputLabels',item->'inputLabels');
  insert into compass_private.metric_definitions(id,name,department,tracking_area,scope,unit,aggregation,visualization,definition,tracking_starts_on)
  values(item->>'id',cfg->>'name',nullif(cfg->>'relatedDepartment',''),cfg->>'trackingArea',cfg->>'scope',cfg->>'unit',cfg->>'aggregation',cfg->>'visualization',cfg->>'definition',(cfg->>'startsOn')::date)
  on conflict(id) do update set name=excluded.name,definition=excluded.definition,revision=compass_private.metric_definitions.revision+1;
  select coalesce(max(version),0)+1 into next_version from compass_private.kpi_method_versions where metric_id=item->>'id';
  insert into compass_private.kpi_method_versions(metric_id,version,state,effective_from,configuration,change_reason,published_at)
  values(item->>'id',next_version,'published','2027-01-01',cfg,'User confirmed FT 8 days, PT 14 days, cybersecurity 630 higher is better',clock_timestamp());
  insert into compass_private.kpi_annual_plans(metric_id,year,annual_objective_id) values(item->>'id',2027,(cfg->>'annualObjectiveId')::uuid) on conflict do nothing;
 end loop;
 insert into compass_private.kpi_department_owners(metric_id,department) values('pm-turnover-pt','Property Management') on conflict do nothing;
 insert into compass_private.position_metrics(position_id,metric_id,department,can_write) select position_id,'pm-turnover-pt',department,can_write from compass_private.position_metrics where metric_id='property-management-12' on conflict do nothing;
 -- The supplied turnover tactic now links to both labeled property types.
 update compass_private.departmental_priorities p set metric_ids=array_append(metric_ids,'pm-turnover-pt'),source_kpis=(select jsonb_agg(case when k->'existingMetricIds' ? 'property-management-12' then jsonb_set(k,'{existingMetricIds}',(k->'existingMetricIds')||'"pm-turnover-pt"'::jsonb) else k end) from jsonb_array_elements(p.source_kpis) k),revision=revision+1 where year=2027 and 'property-management-12'=any(metric_ids) and not 'pm-turnover-pt'=any(metric_ids);
 insert into compass_private.releases(version) values('20261130_workspace_access_targets');
end; $targets$;
notify pgrst,'reload schema';
commit;
