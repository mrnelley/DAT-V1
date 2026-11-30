import {readFileSync,writeFileSync} from 'node:fs';
import {strategyObjectives} from '../src/features/planning/strategyObjectives.js';
const read=p=>readFileSync(p,'utf8').replace(/^\uFEFF/,'');
const load=p=>JSON.parse(read(p));
const maps=['rs','red','hr','cr','fin','pm'].map(s=>load(`supabase/seeds/2027/${s}-workplan-mapping.json`));
const commitments=load('supabase/seeds/2026/q4-must-get-dones.json');
const normalize=s=>s.toLowerCase().replace('rehabilition','rehabilitation').replace(/[^a-z0-9]/g,'');
for(const map of maps)for(const o of map.objectives)o.strategicObjectiveId=strategyObjectives.find(s=>normalize(s.title)===normalize(o.title))?.id || null;
let sql=read('supabase/templates/launch-workplans.sql');
sql+=`\n-- Import the supplied source documents without changing KPI observations or methods.\ndo $import$ declare department_plan jsonb; objective jsonb; tactic jsonb; item jsonb; ids text[]; position_number integer:=0; begin\n`;
sql+=`for department_plan in select value from jsonb_array_elements($plans$${JSON.stringify(maps)}$plans$::jsonb) loop
 for objective in select value from jsonb_array_elements(department_plan->'objectives') loop
  insert into compass_private.workplan_objectives(id,year,department,title,source_content)
  values(objective->>'id',2027,department_plan->>'department',objective->>'title',objective) on conflict(id) do nothing;
 end loop;
 for tactic in select value from jsonb_array_elements(department_plan->'tactics') loop
  select coalesce(array_agg(distinct metric),'{}') into ids from jsonb_array_elements(department_plan->'kpiLinks') k cross join jsonb_array_elements_text(k->'existingMetricIds') metric where k->>'tacticId'=tactic->>'id';
  if exists(select 1 from unnest(ids) id where not exists(select 1 from compass_private.metric_definitions m where m.id=id)) then raise exception 'Mapped KPI missing'; end if;
  insert into compass_private.departmental_priorities(id,year,title,department,source_file,source_refs,workplan_objective_id,source_content,metric_ids,source_kpis)
  values(tactic->>'id',2027,tactic->>'text',department_plan->>'department','2027 supplied department workplan',tactic->'sourceRows',tactic->>'objectiveId',
  tactic||jsonb_build_object('sourceRecords',(select jsonb_agg(r) from jsonb_array_elements(department_plan->'sourceRows') r where r->>'tacticId'=tactic->>'id')),
  ids,(select coalesce(jsonb_agg(k),'[]') from jsonb_array_elements(department_plan->'kpiLinks') k where k->>'tacticId'=tactic->>'id')) on conflict(id) do nothing;
 end loop;
end loop;
for item in select value from jsonb_array_elements($commitments$${JSON.stringify(commitments)}$commitments$::jsonb) loop
 position_number:=position_number+1;
 select array_agg(value) into ids from jsonb_array_elements_text(item->'metricIds');
 if exists(select 1 from unnest(ids) id where not exists(select 1 from compass_private.metric_definitions m where m.id=id)) then raise exception 'Commitment KPI missing'; end if;
 insert into compass_private.leadership_commitments(id,quarter_start,category,title,goal_text,owner_text,support_text,source_standing,current_standing,metric_ids,sort_order)
 values(item->>'id','2026-10-01',item->>'category',item->>'title',item->>'goal',item->>'owner',item->>'support',item->>'standing',item->>'standing',ids,position_number) on conflict(id) do nothing;
end loop;
end; $import$;
`;
// Preserve the action-progress overlay and all existing weekly fields.
sql+=`do $weekly$ declare definition text; begin
 select pg_get_functiondef('public.compass_weekly_context(date)'::regprocedure) into definition;
 if position('workplanContext' in definition)=0 then
  definition:=replace(definition,'return data||jsonb_build_object(', 'return data||jsonb_build_object(''workplanContext'',public.compass_workplans(extract(year from selected)::integer),');
  if position('workplanContext' in definition)=0 then raise exception 'Unexpected weekly context'; end if;
  execute definition;
 end if;
 select pg_get_functiondef('public.compass_save_weekly(jsonb,boolean)'::regprocedure) into definition;
 if position('source_content is not null and cardinality' in definition)=0 then
  definition:=replace(definition,'if finalizing and jsonb_array_length(coalesce(entry->''kpiIds'',''[]''))=0 then',
  'if finalizing and jsonb_array_length(coalesce(entry->''kpiIds'',''[]''))=0 and not exists(select 1 from compass_private.departmental_priorities where entry->>''commitmentType''=''department'' and nullif(entry->>''objectiveId'','''') is null and id=entry->>''departmentPriorityId'' and year=extract(year from reporting_week) and source_content is not null and cardinality(metric_ids)=0) then');
  if position('source_content is not null and cardinality' in definition)=0 then raise exception 'Unexpected weekly save'; end if;
  execute definition;
 end if;
end; $weekly$;
-- Extend view-as dispatch while preserving identity restoration and write-mode checks.
do $dispatch$ declare definition text; begin
 select pg_get_functiondef('public.compass_admin_workspace_call(uuid,text,jsonb)'::regprocedure) into definition;
 if position('compass_save_commitment' in definition)=0 then
  definition:=replace(definition,'''compass_save_elt_workspace''','''compass_save_elt_workspace'',''compass_save_commitment'',''compass_save_olt_workspace'',''compass_save_workplan''');
  -- Repair the CASE arm after expanding only lists above.
  definition:=replace(definition,'when ''compass_save_elt_workspace'',''compass_save_commitment'',''compass_save_olt_workspace'',''compass_save_workplan'' then','when ''compass_save_elt_workspace'' then');
  definition:=replace(definition,'''compass_elt_workspace'',''compass_attention_context''','''compass_elt_workspace'',''compass_commitments'',''compass_olt_workspace'',''compass_workplans'',''compass_attention_context''');
  definition:=replace(definition,'case operation','case operation
   when ''compass_commitments'' then result:=public.compass_commitments((arguments->>''as_of'')::date);
   when ''compass_save_commitment'' then result:=public.compass_save_commitment(arguments->''payload'');
   when ''compass_olt_workspace'' then result:=public.compass_olt_workspace((arguments->>''as_of'')::date);
   when ''compass_save_olt_workspace'' then result:=public.compass_save_olt_workspace(arguments->''payload'');
   when ''compass_workplans'' then result:=public.compass_workplans((arguments->>''plan_year'')::integer);
   when ''compass_save_workplan'' then result:=public.compass_save_workplan(arguments->''payload'');');
  if position('''compass_commitments'',''compass_olt_workspace'',''compass_workplans''' in definition)=0 then raise exception 'Unexpected workspace dispatcher'; end if;
  execute definition;
 end if;
end; $dispatch$;
insert into compass_private.releases(version) values('20261130_launch_workplans') on conflict do nothing;
notify pgrst,'reload schema';
commit;
`;
writeFileSync('supabase/releases/20261130_launch_workplans.sql',sql);
console.log(`Prepared ${commitments.length} commitments and ${maps.reduce((n,m)=>n+m.tactics.length,0)} tactics in six department plans.`);
