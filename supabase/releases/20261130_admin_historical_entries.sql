begin;
set local lock_timeout='10s';
alter table compass_private.metric_entries add column if not exists admin_period_override boolean not null default false;
CREATE OR REPLACE FUNCTION public.compass_save_metric_entry(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare method compass_private.kpi_method_versions; cfg jsonb; formula text; definition compass_private.metric_definitions; existing compass_private.metric_entries; saved compass_private.metric_entries;
 entry_id uuid:=(payload->>'id')::uuid; observation date:=(payload->>'observedOn')::date;
 entry_period date; numeric_value numeric; count_n numeric:=(payload->>'numerator')::numeric; count_d numeric:=(payload->>'denominator')::numeric;
 kind text:=coalesce(payload->>'contributionKind','result'); linked_user uuid:=(payload->>'weeklyUserId')::uuid;
 linked_week date:=(payload->>'weeklyWeek')::date; linked_priority text:=nullif(payload->>'priorityId','');
 admin_entry boolean:=compass_private.is_admin(); period_override boolean:=false; dated_method_id uuid;
 component jsonb; component_value numeric; inputs jsonb:='{}'::jsonb;
 property_key uuid:=nullif(payload->>'propertyId','')::uuid; region_key uuid:=nullif(payload->>'regionId','')::uuid;
begin
 select * into definition from compass_private.metric_definitions where id=payload->>'metricId' and active;
 if not found then raise exception 'Unknown or inactive KPI'; end if;
 if not compass_private.can_access_metric(definition.id,payload->>'department',true) then raise exception 'KPI contribution access is disabled for this reporting department' using errcode='42501'; end if;
 if entry_id is null then raise exception 'A request ID is required'; end if;
 if coalesce(payload->>'period','') !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'Choose a reporting month'; end if;
 entry_period:=(payload->>'period'||'-01')::date;
 observation:=coalesce(observation,entry_period);
 if date_trunc('month',observation)::date<>entry_period then raise exception 'Observation date must be in the reporting month'; end if;
 if not admin_entry and not exists(select 1 from compass_private.kpi_annual_plans where metric_id=definition.id and year=extract(year from entry_period)) then raise exception 'Plan this KPI against an annual objective before recording progress'; end if;
 perform pg_advisory_xact_lock(hashtextextended('kpi-method:'||definition.id,0));
 method:=compass_private.kpi_method_at(definition.id,observation); dated_method_id:=method.id;
 if admin_entry then
  if nullif(payload->>'methodVersionId','') is not null then
   select * into method from compass_private.kpi_method_versions where id=(payload->>'methodVersionId')::uuid and metric_id=definition.id and state='published';
   if not found then raise exception 'Choose published rules for this KPI'; end if;
  elsif method.id is null then
   select * into method from compass_private.kpi_method_versions where metric_id=definition.id and state='published' order by effective_from desc,version desc limit 1;
  end if;
 end if;
 cfg:=coalesce(method.configuration,to_jsonb(definition)||jsonb_build_object('formula','reported','inputLabels',jsonb_build_object('value','Reported result')));
 period_override:=admin_entry and (method.id is null or method.id is distinct from dated_method_id or (cfg->>'year')::integer is distinct from extract(year from observation)::integer or observation<(cfg->>'startsOn')::date or not exists(select 1 from compass_private.kpi_annual_plans where metric_id=definition.id and year=extract(year from observation)));
 if not admin_entry and (method.id is null or (cfg->>'year')::integer<>extract(year from observation) or observation<(cfg->>'startsOn')::date) then raise exception 'This KPI is not yet tracking results on that date. Publish its calculation rules first'; end if;
 if (admin_entry or cfg->>'reportingMode'='snapshot' or (cfg->>'year')::integer>=2027) and kind='result' then
  payload:=payload||jsonb_build_object('description',coalesce(nullif(trim(payload->>'description'),''),'Reported KPI update'));
 end if;
 if definition.id='community-relations-1' and kind='result' and cfg->>'reportingMode' is distinct from 'snapshot' and nullif(payload->>'categoryId','') is null then raise exception 'Choose a contribution category'; end if;
 formula:=coalesce(cfg->>'formula','reported');
 if kind='support' then numeric_value:=0; count_n:=null; count_d:=null;
 elsif formula='weighted_blend' then
  perform compass_private.validate_kpi_blend(cfg);
  if jsonb_typeof(payload->'inputValues') is distinct from 'object' then raise exception 'Enter each reported component percentage'; end if;
  numeric_value:=0; count_n:=null; count_d:=null;
  for component in select value from jsonb_array_elements(cfg->'components') loop
   component_value:=(payload->'inputValues'->>(component->>'key'))::numeric;
   if component_value is null or component_value::text in ('NaN','Infinity','-Infinity') or component_value<0 or component_value>100 then raise exception 'Enter each component as a percentage from 0 to 100'; end if;
   inputs:=inputs||jsonb_build_object(component->>'key',component_value);
   numeric_value:=numeric_value+component_value*(component->>'weight')::numeric/100;
  end loop;
 elsif formula='reported' then numeric_value:=(payload->>'value')::numeric; count_n:=null; count_d:=null;
 else
  if count_n is null or count_d is null or count_n::text in ('NaN','Infinity','-Infinity') or count_d::text in ('NaN','Infinity','-Infinity') then raise exception 'Enter both named inputs as finite numbers'; end if;
  if formula in ('percentage','ratio','growth') and count_d=0 then raise exception 'The comparison amount cannot be zero'; end if;
  if formula='percentage' and (count_n<0 or count_d<=0) then raise exception 'Percentage counts must be non-negative and the eligible total must be positive'; end if;
  numeric_value:=case formula when 'percentage' then 100*count_n/count_d when 'ratio' then count_n/count_d when 'difference' then count_n-count_d when 'growth' then 100*(count_n-count_d)/abs(count_d) end;
 end if;
 if numeric_value is null or numeric_value::text in ('NaN','Infinity','-Infinity') then raise exception 'Enter a finite result'; end if;
 if cfg->>'unit'='percent' and formula<>'growth' and not coalesce((cfg->>'allowAbove100')::boolean,false) and (numeric_value<0 or numeric_value>100) then raise exception 'This KPI requires a percentage from 0 to 100'; end if;
 if linked_priority is not null or linked_user is not null or linked_week is not null then
  if linked_user is null or linked_week is null or linked_priority is null or not compass_private.person_weekly_access(linked_user,true) then raise exception 'Choose one of your submitted weekly priorities' using errcode='42501'; end if;
  if not exists(select 1 from compass_private.person_weekly_reports r cross join lateral jsonb_array_elements(r.submitted->'entries') e
   where r.user_id=linked_user and r.week=linked_week and e->>'id'=linked_priority and (e->'kpiIds') ? definition.id) then raise exception 'Submit this priority with its KPI link before recording progress'; end if;
 end if;
 if property_key is not null then
  if not exists(select 1 from compass_private.properties where id=property_key and active and region_id is not null) then raise exception 'Assign the property to a region before reporting'; end if;
  select region_id into region_key from compass_private.properties where id=property_key;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(entry_id::text,0));
 select * into existing from compass_private.metric_entries where id=entry_id for update;
 if found then
  if not admin_entry and existing.method_version_id is distinct from method.id then raise exception 'The observation date belongs to different locked rules. Create a new result instead'; end if;
  if existing.metric_id<>definition.id or existing.department<>payload->>'department' then raise exception 'Entry identity cannot change'; end if;
  if existing.created_by<>auth.uid() and not compass_private.is_admin() then raise exception 'Only the contributor or an Admin can correct this entry' using errcode='42501'; end if;
  if not(payload ? 'expectedRevision') then
   if existing.method_version_id is not distinct from method.id and existing.input_values=inputs and existing.value=numeric_value and existing.numerator is not distinct from count_n and existing.denominator is not distinct from count_d
   and existing.observed_on=observation and existing.description=trim(payload->>'description') and existing.contribution_kind=kind
   and existing.category_id is not distinct from nullif(payload->>'categoryId','') and existing.priority_id is not distinct from linked_priority
   and existing.weekly_user_id is not distinct from linked_user and existing.weekly_week is not distinct from linked_week
   and existing.property_id is not distinct from property_key and existing.region_id is not distinct from region_key then return to_jsonb(existing); end if;
   raise exception 'Entry already exists; use Correct entry';
  end if;
  if existing.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'Entry changed; reload before saving'; end if;
  update compass_private.metric_entries set method_version_id=method.id,admin_period_override=period_override,period=entry_period,observed_on=observation,value=numeric_value,numerator=count_n,denominator=count_d,input_values=inputs,
  description=trim(payload->>'description'),category_id=nullif(payload->>'categoryId',''),contribution_kind=kind,
  updated_at=clock_timestamp(),updated_by=auth.uid(),revision=revision+1,property_id=property_key,region_id=region_key
  where id=entry_id returning * into saved;
 else
  if payload ? 'expectedRevision' then raise exception 'Entry no longer exists'; end if;
  insert into compass_private.metric_entries(id,metric_id,department,period,observed_on,value,numerator,denominator,description,category_id,contribution_kind,
  created_by,updated_by,weekly_user_id,weekly_week,priority_id,property_id,region_id,leadership_roles,method_version_id,input_values,admin_period_override)
  values(entry_id,definition.id,payload->>'department',entry_period,observation,numeric_value,count_n,count_d,trim(payload->>'description'),nullif(payload->>'categoryId',''),kind,
  auth.uid(),auth.uid(),linked_user,linked_week,linked_priority,property_key,region_key,compass_private.person_roles(auth.uid()),method.id,inputs,period_override) returning * into saved;
 end if;
 insert into compass_private.metric_entry_revisions(entry_id,revision,snapshot,author_id) values(saved.id,saved.revision,to_jsonb(saved),auth.uid());
 return to_jsonb(saved);
end; $function$;

CREATE OR REPLACE FUNCTION public.compass_scorecard_data(report_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare data jsonb:=public.compass_scorecard_data_before_2027(report_month);
begin
 return data||jsonb_build_object('observations',(select coalesce(jsonb_agg(e||jsonb_build_object('adminPeriodOverride',(select admin_period_override from compass_private.metric_entries where id=(e->>'id')::uuid),'inputValues',(select input_values from compass_private.metric_entries where id=(e->>'id')::uuid))),'[]') from jsonb_array_elements(data->'observations') e));
end; $function$;

CREATE OR REPLACE FUNCTION public.compass_scorecard_range(start_date date, end_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare data jsonb; catalog jsonb; metrics jsonb:='[]';goals jsonb:='[]';report_year integer;
begin
 if not compass_private.can_read_metrics() then raise exception 'Scorecard access required' using errcode='42501'; end if;
 if start_date is null or end_date is null or start_date>end_date then raise exception 'Choose a valid reporting date range'; end if;
 data:=public.compass_scorecard_data(date_trunc('month',end_date)::date);
 for report_year in extract(year from start_date)::integer..extract(year from end_date)::integer loop
  catalog:=public.compass_kpi_catalog(report_year);metrics:=metrics||(catalog->'metrics');goals:=goals||(catalog->'annualObjectives');
 end loop;
 return data||jsonb_build_object('startDate',start_date,'endDate',end_date,
 'metrics',(select jsonb_agg(m) from (select distinct on(m->>'id') m from jsonb_array_elements(metrics) with ordinality x(m,i) order by m->>'id',i desc) chosen),
 'annualObjectives',goals,
 'observations',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'metricId',e.metric_id,'department',e.department,'period',to_char(e.period,'YYYY-MM'),
 'observedOn',e.observed_on,'value',e.value,'numerator',e.numerator,'denominator',e.denominator,'kind',e.contribution_kind,'description',e.description,
 'contributor',coalesce(nullif(p.display_name,''),u.raw_user_meta_data->>'full_name',u.email),'leadershipRoles',e.leadership_roles,'priorityId',e.priority_id,
 'weeklyUserId',e.weekly_user_id,'weeklyWeek',e.weekly_week,'propertyId',e.property_id,'regionId',e.region_id,'recordedAt',e.created_at,'adminPeriodOverride',e.admin_period_override,'methodVersionId',e.method_version_id,'inputValues',e.input_values) order by e.observed_on,e.created_at,e.id),'[]')
 from compass_private.metric_entries e join auth.users u on u.id=e.created_by left join compass_private.profiles p on p.user_id=e.created_by
 where e.observed_on>=date_trunc('year',start_date) and e.observed_on<=end_date),
 'workContributions',(select coalesce(jsonb_agg(jsonb_build_object('userId',r.user_id,'week',r.week,'priority',e,'reportedAt',v.recorded_at,'roles',v.leadership_roles,
 'person',coalesce(nullif(pr.display_name,''),u.raw_user_meta_data->>'full_name',u.email))),'[]') from compass_private.person_weekly_reports r
 join lateral (select * from compass_private.person_weekly_revisions where user_id=r.user_id and week=r.week and recorded_at<((end_date+1)::timestamp at time zone 'America/New_York') order by revision desc limit 1) v on true
 join auth.users u on u.id=r.user_id left join compass_private.profiles pr on pr.user_id=r.user_id cross join lateral jsonb_array_elements(v.snapshot->'entries') e
 where r.week<=end_date and r.week+6>=start_date),
 'actionEvents',(select coalesce(jsonb_agg(jsonb_build_object('date',a.recorded_at,'person',coalesce(nullif(p.display_name,''),u.raw_user_meta_data->>'full_name',u.email),'record',a.after_record) order by a.recorded_at),'[]')
 from compass_private.admin_events a join auth.users u on u.id=a.actor_id left join compass_private.profiles p on p.user_id=u.id
 where a.action='action_progress_saved' and a.recorded_at>=(start_date::timestamp at time zone 'America/New_York') and a.recorded_at<((end_date+1)::timestamp at time zone 'America/New_York')));
end; $function$;

insert into compass_private.releases(version) values('20261130_admin_historical_entries') on conflict do nothing;
notify pgrst,'reload schema';
commit;
