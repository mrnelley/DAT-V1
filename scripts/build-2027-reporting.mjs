import fs from 'node:fs';
import crypto from 'node:crypto';
import { annual2027Metrics, annual2027Objectives, configuration2027 } from '../src/features/scorecards/annual2027.js';

const uuid = text => { const h=crypto.createHash('md5').update(text).digest('hex'); return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`; };
const goalId = key => uuid(`compass:2027:objective:${key}`);
const methods = fs.readFileSync('supabase/releases/20261128_reporting_defaults.sql','utf8').replaceAll('\r\n','\n');
const fn = name => {
  const start = methods.indexOf(`create or replace function public.${name}(`);
  if(start<0)throw new Error(`Missing function ${name}`);
  return methods.slice(start,methods.indexOf('end; $$;',start)+8);
};
const replace = (text,before,after) => { if(!text.includes(before))throw new Error(`Missing SQL anchor ${before}`);return text.replaceAll(before,after); };
let save = fn('compass_save_metric_entry');
save=replace(save," property_key uuid:"," component jsonb; component_value numeric; inputs jsonb:='{}'::jsonb;\n property_key uuid:");
save=replace(save,"if cfg->>'reportingMode'='snapshot' and kind='result' then","if (cfg->>'reportingMode'='snapshot' or (cfg->>'year')::integer>=2027) and kind='result' then");
save=replace(save," elsif formula='reported' then",` elsif formula='weighted_blend' then
  perform compass_private.validate_kpi_blend(cfg);
  if jsonb_typeof(payload->'inputValues') is distinct from 'object' then raise exception 'Enter each reported component percentage'; end if;
  numeric_value:=0; count_n:=null; count_d:=null;
  for component in select value from jsonb_array_elements(cfg->'components') loop
   component_value:=(payload->'inputValues'->>(component->>'key'))::numeric;
   if component_value is null or component_value::text in ('NaN','Infinity','-Infinity') or component_value<0 or component_value>100 then raise exception 'Enter each component as a percentage from 0 to 100'; end if;
   inputs:=inputs||jsonb_build_object(component->>'key',component_value);
   numeric_value:=numeric_value+component_value*(component->>'weight')::numeric/100;
  end loop;
 elsif formula='reported' then`);
save=replace(save,'if existing.value=numeric_value and existing.numerator','if existing.input_values=inputs and existing.value=numeric_value and existing.numerator');
save=replace(save,'value=numeric_value,numerator=count_n,denominator=count_d,','value=numeric_value,numerator=count_n,denominator=count_d,input_values=inputs,');
save=replace(save,'leadership_roles,method_version_id)','leadership_roles,method_version_id,input_values)');
save=replace(save,'compass_private.person_roles(auth.uid()),method.id)','compass_private.person_roles(auth.uid()),method.id,inputs)');
let publish=fn('compass_admin_publish_kpi');
publish=replace(publish,"('reported','percentage','ratio','difference','growth')","('reported','percentage','ratio','difference','growth','weighted_blend')");
publish=replace(publish,"cfg->>'formula' in ('percentage','growth')", "cfg->>'formula' in ('percentage','growth','weighted_blend')");
publish=replace(publish,"cfg->>'formula'<>'reported' and", "cfg->>'formula' not in ('reported','weighted_blend') and");
publish=replace(publish," cfg:=draft.configuration;", " cfg:=draft.configuration; if cfg->>'formula'='weighted_blend' then perform compass_private.validate_kpi_blend(cfg); end if;");
publish=replace(publish,"insert into compass_private.kpi_department_owners values(draft.metric_id,owner_name);", "if owner_name<>'Operations' then insert into compass_private.kpi_department_owners values(draft.metric_id,owner_name); end if;");
publish=replace(publish,"nullif(cfg->>'relatedDepartment','')", "nullif(nullif(cfg->>'relatedDepartment',''),'Operations')");

const objectives=Object.entries(annual2027Objectives).map(([key,[title,strategicObjectiveId,strategicMeasureId]])=>({id:goalId(key),title,strategicObjectiveId,strategicMeasureId}));
const roster=annual2027Metrics.map(metric=>({id:metric.id,configuration:configuration2027(metric,goalId(metric.objective))}));
const sql=`-- Generated from annual2027.js by scripts/build-2027-reporting.mjs.
begin;
set local lock_timeout='10s';
select pg_advisory_xact_lock(hashtextextended('compass:2027:reporting-roster',0));
do $$ begin
 if exists(select 1 from compass_private.releases where version='20261128_2027_reporting') then raise exception '2027 reporting release already applied'; end if;
 if exists(select 1 from compass_private.kpi_annual_plans where year=2027) then raise exception 'Existing 2027 plans require reconciliation before applying this release'; end if;
end; $$;

alter table compass_private.metric_entries add column input_values jsonb not null default '{}'::jsonb check(jsonb_typeof(input_values)='object');
create function compass_private.validate_kpi_blend(cfg jsonb) returns void
language plpgsql set search_path='' as $$
declare component jsonb; total numeric:=0; seen text[]:='{}'; weight numeric;
begin
 if jsonb_typeof(cfg->'components') is distinct from 'array' or jsonb_array_length(cfg->'components') not between 2 and 12 then raise exception 'Add two to twelve percentage components'; end if;
 for component in select value from jsonb_array_elements(cfg->'components') loop
  if coalesce(component->>'key','') !~ '^[a-zA-Z][a-zA-Z0-9_]{0,39}$' or (component->>'key')=any(seen) or length(trim(coalesce(component->>'label','')))=0 then raise exception 'Give each component a unique key and label'; end if;
  weight:=(component->>'weight')::numeric;
  if weight is null or weight::text in ('NaN','Infinity','-Infinity') or weight<=0 then raise exception 'Enter a positive component weight'; end if;
  total:=total+weight; seen:=array_append(seen,component->>'key');
 end loop;
 if abs(total-100)>0.000001 then raise exception 'Component weights must total 100 percent'; end if;
 if cfg->>'unit'<>'percent' or cfg->>'aggregation' not in ('latest','average') then raise exception 'A percentage blend uses percent units and latest or average results'; end if;
end; $$;
revoke all on function compass_private.validate_kpi_blend(jsonb) from public,anon,authenticated;

${save}

${publish}

-- Dated plans retain earlier methods and all reported observations.
do $seed$
declare goal jsonb; item jsonb; cfg jsonb; prior compass_private.kpi_method_versions; draft compass_private.kpi_method_versions; owner_name text; next_version integer;
begin
 for goal in select value from jsonb_array_elements($goals$${JSON.stringify(objectives)}$goals$::jsonb) loop
  insert into compass_private.annual_objectives(id,year,title,strategic_objective_id,strategic_measure_id)
  values((goal->>'id')::uuid,2027,goal->>'title',goal->>'strategicObjectiveId',goal->>'strategicMeasureId');
 end loop;
 for item in select value from jsonb_array_elements($roster$${JSON.stringify(roster)}$roster$::jsonb) loop
  cfg:=item->'configuration';
  select * into prior from compass_private.kpi_method_versions where metric_id=item->>'id' and state='published' order by version desc limit 1;
  if prior.id is not null then
   if prior.configuration->>'unit' is distinct from cfg->>'unit' then raise exception 'Historical unit mismatch for %',item->>'id'; end if;
   cfg:=cfg||jsonb_build_object('startsOn',prior.configuration->>'startsOn');
  end if;
  if cfg->>'formula'='weighted_blend' then perform compass_private.validate_kpi_blend(cfg); end if;
  insert into compass_private.metric_definitions(id,name,department,tracking_area,scope,unit,aggregation,visualization,definition,tracking_starts_on)
  values(item->>'id',cfg->>'name',nullif(cfg->>'relatedDepartment',''),cfg->>'trackingArea',cfg->>'scope',cfg->>'unit',cfg->>'aggregation',cfg->>'visualization',cfg->>'definition',(cfg->>'startsOn')::date)
  on conflict(id) do update set name=excluded.name,department=excluded.department,tracking_area=excluded.tracking_area,scope=excluded.scope,unit=excluded.unit,
   aggregation=excluded.aggregation,visualization=excluded.visualization,definition=excluded.definition,tracking_starts_on=excluded.tracking_starts_on,revision=compass_private.metric_definitions.revision+1;
  select * into draft from compass_private.kpi_method_versions where metric_id=item->>'id' and state='draft';
  if draft.id is not null then
   if prior.id is not null or draft.change_reason not in ('Existing definition retained during transition','Direct reporting setup from launch decisions') or draft.revision>2 then raise exception 'A custom draft needs review for %',item->>'id'; end if;
   update compass_private.kpi_method_versions set configuration=cfg,effective_from='2027-01-01',state='published',published_at=clock_timestamp(),revision=revision+1,change_reason='Approved 2027 department reporting roster' where id=draft.id;
  else
   select coalesce(max(version),0)+1 into next_version from compass_private.kpi_method_versions where metric_id=item->>'id';
   insert into compass_private.kpi_method_versions(metric_id,version,state,effective_from,configuration,change_reason,published_at)
   values(item->>'id',next_version,'published','2027-01-01',cfg,'Approved 2027 department reporting roster',clock_timestamp());
  end if;
  for owner_name in select jsonb_array_elements_text(cfg->'ownerDepartments') loop
   if owner_name<>'Operations' then insert into compass_private.kpi_department_owners values(item->>'id',owner_name) on conflict do nothing; end if;
  end loop;
  insert into compass_private.kpi_annual_plans values(item->>'id',2027,(cfg->>'annualObjectiveId')::uuid);
  -- Carry existing explicit access to replacement measures without changing memberships.
  if cfg->>'replacesMetricId' is not null then
   insert into compass_private.position_metrics(position_id,metric_id,department,can_write)
   select position_id,item->>'id',department,can_write from compass_private.position_metrics where metric_id=cfg->>'replacesMetricId' on conflict do nothing;
  end if;
 end loop;
end $seed$;

alter function public.compass_kpi_catalog(integer) rename to compass_kpi_catalog_before_2027;
revoke all on function public.compass_kpi_catalog_before_2027(integer) from public,anon,authenticated;
create function public.compass_kpi_catalog(plan_year integer default extract(year from now())::integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare data jsonb:=public.compass_kpi_catalog_before_2027(plan_year);
begin
 return data||jsonb_build_object('departments',data->'departments'||'"Operations"'::jsonb,'metrics',(
  select coalesce(jsonb_agg(m||coalesce(v.configuration,'{}')||jsonb_build_object('id',m->>'id','department',v.configuration->>'relatedDepartment',
   'methods',m->'methods','annualTargets',m->'annualTargets','planned',m->'planned','annualObjectiveId',m->'annualObjectiveId') order by coalesce(v.configuration->>'name',m->>'name')),'[]')
  from jsonb_array_elements(data->'metrics') m
  left join lateral (select configuration from compass_private.kpi_method_versions where metric_id=m->>'id' and (configuration->>'year')::integer<=plan_year
   and (state='published' or compass_private.is_admin()) order by (configuration->>'year')::integer desc,(state='published') desc,version desc limit 1) v on true
  where plan_year<>2027 or (m->>'planned')::boolean or (v.configuration->>'year')::integer=2027
 ));
end; $$;
revoke all on function public.compass_kpi_catalog(integer) from public,anon;
grant execute on function public.compass_kpi_catalog(integer) to authenticated;

alter function public.compass_weekly_context(date) rename to compass_weekly_context_before_2027;
revoke all on function public.compass_weekly_context_before_2027(date) from public,anon,authenticated;
create function public.compass_weekly_context(week_date date default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare data jsonb:=public.compass_weekly_context_before_2027(week_date); reporting_year integer;
begin
 reporting_year:=extract(year from (data->>'week')::date)::integer;
 return data||jsonb_build_object('kpis',(select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',coalesce(v.configuration->>'name',m.name),
  'scope',coalesce(v.configuration->>'scope',m.scope),'department',coalesce(v.configuration->>'relatedDepartment',m.department),
  'ownerDepartments',coalesce(v.configuration->'ownerDepartments','[]')) order by m.name),'[]')
  from compass_private.metric_definitions m join compass_private.kpi_annual_plans p on p.metric_id=m.id and p.year=reporting_year
  left join lateral (select configuration from compass_private.kpi_method_versions where metric_id=m.id and state='published'
   and (configuration->>'year')::integer=reporting_year order by version desc limit 1) v on true where m.active));
end; $$;
revoke all on function public.compass_weekly_context(date) from public,anon;
grant execute on function public.compass_weekly_context(date) to authenticated;

alter function public.compass_scorecard_data(date) rename to compass_scorecard_data_before_2027;
revoke all on function public.compass_scorecard_data_before_2027(date) from public,anon,authenticated;
create function public.compass_scorecard_data(report_month date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare data jsonb:=public.compass_scorecard_data_before_2027(report_month);
begin
 return data||jsonb_build_object('observations',(select coalesce(jsonb_agg(e||jsonb_build_object('inputValues',(select input_values from compass_private.metric_entries where id=(e->>'id')::uuid))),'[]') from jsonb_array_elements(data->'observations') e));
end; $$;
revoke all on function public.compass_scorecard_data(date) from public,anon;
grant execute on function public.compass_scorecard_data(date) to authenticated;

insert into compass_private.releases(version) values('20261128_2027_reporting');
notify pgrst,'reload schema';
commit;
`;
fs.writeFileSync('supabase/releases/20261128_2027_reporting.sql',sql);
console.log(`Prepared ${roster.length} KPI plans and ${objectives.length} annual objectives.`);
