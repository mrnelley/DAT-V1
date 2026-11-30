import fs from 'node:fs';import {annual2027Metrics} from '../src/features/scorecards/annual2027.js';
let sql=fs.readFileSync('supabase/templates/workspace-access-targets.sql','utf8').replace(/^\uFEFF/,'');
const metrics=annual2027Metrics.filter(m=>['property-management-12','pm-turnover-pt','operations-1'].includes(m.id));
sql+=`\ndo $targets$ declare item jsonb; prior compass_private.kpi_method_versions; cfg jsonb; next_version integer; begin
 if exists(select 1 from compass_private.releases where version='20261130_workspace_access_targets') then return; end if;
 for item in select value from jsonb_array_elements($metrics$${JSON.stringify(metrics)}$metrics$::jsonb) loop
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
`;
fs.writeFileSync('supabase/releases/20261130_workspace_access_targets.sql',sql);console.log('Prepared membership enforcement and three labeled KPI targets.');
