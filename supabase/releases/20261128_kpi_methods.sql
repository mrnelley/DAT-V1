begin;
set local lock_timeout='10s';

alter table compass_private.metric_definitions add column tracking_starts_on date;
alter table compass_private.metric_definitions drop constraint metric_definitions_aggregation_check;
alter table compass_private.metric_definitions add constraint metric_definitions_aggregation_check check(aggregation in ('latest','sum','cumulative','average','weighted_rate','ratio_of_totals'));
create table compass_private.kpi_method_versions (
 id uuid primary key default gen_random_uuid(), metric_id text not null references compass_private.metric_definitions(id),
 version integer not null, state text not null check(state in ('draft','published')), effective_from date not null,
 configuration jsonb not null, revision integer not null default 1,
 change_reason text not null default '', created_by uuid references auth.users(id), created_at timestamptz not null default now(),
 published_by uuid references auth.users(id), published_at timestamptz,
 unique(metric_id,version)
);
create unique index one_kpi_change_draft on compass_private.kpi_method_versions(metric_id) where state='draft';
create index kpi_methods_by_date on compass_private.kpi_method_versions(metric_id,effective_from,version) where state='published';
alter table compass_private.metric_entries add column method_version_id uuid references compass_private.kpi_method_versions(id);
create table compass_private.kpi_relationships (
 id uuid primary key default gen_random_uuid(), source_metric_id text not null references compass_private.metric_definitions(id),
 target_metric_id text not null references compass_private.metric_definitions(id),
 relationship_type text not null check(relationship_type in ('supports','monitors')),
 rationale text not null check(length(trim(rationale)) between 1 and 2000),
 effective_from date not null, effective_to date, created_by uuid not null references auth.users(id),created_at timestamptz not null default now(),
 ended_by uuid references auth.users(id), revision integer not null default 1,
 check(source_metric_id<>target_metric_id),check(effective_to is null or effective_to>effective_from)
);
create unique index one_current_kpi_relationship on compass_private.kpi_relationships(source_metric_id,target_metric_id,relationship_type) where effective_to is null;

-- Only existing results establish an historical tracking start. Unplanned KPIs remain drafts.
update compass_private.metric_definitions m set tracking_starts_on=least((select min(observed_on) from compass_private.metric_entries where metric_id=m.id),(select make_date(min(year),1,1) from compass_private.kpi_annual_plans where metric_id=m.id));
insert into compass_private.kpi_method_versions(metric_id,version,state,effective_from,configuration,change_reason,published_at)
select m.id,1,case when m.tracking_starts_on is null then 'draft' else 'published' end,coalesce(m.tracking_starts_on,current_date),
jsonb_build_object('name',m.name,'definition',m.definition,'scope',m.scope,'relatedDepartment',m.department,
 'ownerDepartments',(select coalesce(jsonb_agg(department),'[]') from compass_private.kpi_department_owners where metric_id=m.id),
 'unit',coalesce(m.unit,'count'),'formula',case when m.aggregation='weighted_rate' then 'percentage' else 'reported' end,
 'aggregation',m.aggregation,'visualization',m.visualization,'sourceNote',coalesce(m.definition,''),
 'annualObjectiveId',(select annual_objective_id from compass_private.kpi_annual_plans where metric_id=m.id and year=extract(year from coalesce(m.tracking_starts_on,current_date))),
 'target',(select jsonb_build_object('value',value,'operator',operator) from compass_private.scorecard_targets where metric_id=m.id and year=extract(year from coalesce(m.tracking_starts_on,current_date))),
 'inputLabels',jsonb_build_object('value','Reported result','numerator','Successful or participating count','denominator','Eligible total'),
 'startsOn',coalesce(m.tracking_starts_on,current_date),'effectiveFrom',coalesce(m.tracking_starts_on,current_date),
 'year',extract(year from coalesce(m.tracking_starts_on,current_date))::integer,'allowAbove100',false),
 'Existing definition retained during transition',case when m.tracking_starts_on is not null then now() end
from compass_private.metric_definitions m;
insert into compass_private.kpi_method_versions(metric_id,version,state,effective_from,configuration,change_reason,published_at)
select p.metric_id,1+row_number() over(partition by p.metric_id order by p.year),'published',make_date(p.year,1,1),
 v.configuration||jsonb_build_object('year',p.year,'effectiveFrom',make_date(p.year,1,1),'annualObjectiveId',p.annual_objective_id,'target',(select jsonb_build_object('value',value,'operator',operator) from compass_private.scorecard_targets where metric_id=p.metric_id and year=p.year)),
 'Existing annual plan retained during transition',now()
from compass_private.kpi_annual_plans p join compass_private.kpi_method_versions v on v.metric_id=p.metric_id and v.version=1 where p.year>(v.configuration->>'year')::integer;
update compass_private.metric_entries e set method_version_id=(select v.id from compass_private.kpi_method_versions v where v.metric_id=e.metric_id and v.state='published' and v.effective_from<=e.observed_on order by effective_from desc,version desc limit 1);

create function compass_private.protect_published_kpi_method() returns trigger language plpgsql set search_path='' as $$
begin if old.state='published' then raise exception 'Published calculation rules are locked. Create a dated change draft.'; end if; return case when tg_op='DELETE' then old else new end; end; $$;
create trigger published_kpi_method_is_immutable before update or delete on compass_private.kpi_method_versions for each row execute function compass_private.protect_published_kpi_method();
create function compass_private.kpi_method_at(metric_key text,observation_date date) returns compass_private.kpi_method_versions
language sql stable security definer set search_path='' as $$
 select v from compass_private.kpi_method_versions v where metric_id=metric_key and state='published' and effective_from<=observation_date order by effective_from desc,version desc limit 1;
$$;

create function public.compass_admin_save_kpi_draft(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare metric_key text:=payload->>'metricId'; cfg jsonb:=payload->'configuration'; draft compass_private.kpi_method_versions; saved compass_private.kpi_method_versions;
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 if nullif(metric_key,'') is null or jsonb_typeof(cfg) is distinct from 'object' then raise exception 'Choose a KPI and enter its setup'; end if;
 perform pg_advisory_xact_lock(hashtextextended('kpi-method:'||metric_key,0));
 if length(trim(coalesce(cfg->>'name',''))) not between 1 and 250 then raise exception 'Enter a KPI name'; end if;
 insert into compass_private.metric_definitions(id,name) values(metric_key,trim(cfg->>'name')) on conflict(id) do nothing;
 select * into draft from compass_private.kpi_method_versions where metric_id=metric_key and state='draft' for update;
 if draft.revision is distinct from (payload->>'expectedRevision')::integer then
  if draft.configuration=cfg then return to_jsonb(draft); end if;
  raise exception 'This draft changed. Refresh planning before saving';
 end if;
 if draft.id is null then
  if exists(select 1 from compass_private.kpi_method_versions where metric_id=metric_key and state='published') then raise exception 'Unlock this KPI for a dated change first'; end if;
  insert into compass_private.kpi_method_versions(metric_id,version,state,effective_from,configuration,change_reason,created_by)
  values(metric_key,1,'draft',(cfg->>'effectiveFrom')::date,cfg,coalesce(payload->>'changeReason','Initial setup'),auth.uid()) returning * into saved;
 else
  update compass_private.kpi_method_versions set configuration=cfg,effective_from=(cfg->>'effectiveFrom')::date,change_reason=coalesce(payload->>'changeReason',change_reason),revision=revision+1 where id=draft.id returning * into saved;
 end if;
 return to_jsonb(saved);
end; $$;

create function public.compass_admin_unlock_kpi(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare prior compass_private.kpi_method_versions; saved compass_private.kpi_method_versions; start_date date;
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('kpi-method:'||(payload->>'metricId'),0));
 select * into saved from compass_private.kpi_method_versions where metric_id=payload->>'metricId' and state='draft';
 if found then return to_jsonb(saved); end if;
 select * into strict prior from compass_private.kpi_method_versions where metric_id=payload->>'metricId' and state='published' order by version desc limit 1;
 if prior.id::text is distinct from payload->>'publishedVersionId' then raise exception 'Published rules changed. Refresh before unlocking'; end if;
 if length(trim(coalesce(payload->>'reason','')))<5 then raise exception 'Describe why the rules need to change'; end if;
 start_date:=greatest((date_trunc('month',prior.effective_from)+interval '1 month')::date,(date_trunc('month',current_date)+interval '1 month')::date,coalesce((select (date_trunc('month',max(observed_on))+interval '1 month')::date from compass_private.metric_entries where metric_id=prior.metric_id),current_date));
 insert into compass_private.kpi_method_versions(metric_id,version,state,effective_from,configuration,change_reason,created_by)
 values(prior.metric_id,prior.version+1,'draft',start_date,prior.configuration||jsonb_build_object('effectiveFrom',start_date),trim(payload->>'reason'),auth.uid()) returning * into saved;
 insert into compass_private.admin_events(actor_id,action,subject,after_record) values(auth.uid(),'kpi_change_draft_opened',prior.metric_id,to_jsonb(saved));
 return to_jsonb(saved);
end; $$;

create function public.compass_admin_publish_kpi(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare draft compass_private.kpi_method_versions; prior compass_private.kpi_method_versions; cfg jsonb; owner_name text; first_date date; latest_result date; plan_year integer;
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 select metric_id into owner_name from compass_private.kpi_method_versions where id=(payload->>'draftId')::uuid;
 perform pg_advisory_xact_lock(hashtextextended('kpi-method:'||owner_name,0));
 select * into strict draft from compass_private.kpi_method_versions where id=(payload->>'draftId')::uuid for update;
 if draft.state='published' then return to_jsonb(draft); end if;
 if draft.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'Draft changed. Review it again before publishing'; end if;
 cfg:=draft.configuration; first_date:=(cfg->>'startsOn')::date; plan_year:=(cfg->>'year')::integer;
 if first_date is null or plan_year is null or plan_year not between 2026 and 2100 or draft.effective_from<first_date or extract(year from draft.effective_from)<>plan_year then raise exception 'Choose valid tracking and effective dates within the planning year'; end if;
 if length(trim(coalesce(cfg->>'definition','')))=0 or length(trim(coalesce(cfg->>'sourceNote','')))=0 then raise exception 'Describe the KPI and its data source'; end if;
 if coalesce(cfg->>'scope','') not in ('enterprise','department') or coalesce(cfg->>'visualization','') not in ('line','bar','number','progress') or nullif(cfg->>'unit','') is null then raise exception 'Choose the KPI scope, unit and display'; end if;
 if not exists(select 1 from compass_private.annual_objectives where id=(cfg->>'annualObjectiveId')::uuid and year=plan_year and active) then raise exception 'Choose an annual objective for this year'; end if;
 if jsonb_typeof(cfg->'ownerDepartments') is distinct from 'array' or jsonb_array_length(cfg->'ownerDepartments')=0 then raise exception 'Choose the owning departments'; end if;
 if coalesce(cfg->>'formula','') not in ('reported','percentage','ratio','difference','growth') or coalesce(cfg->>'aggregation','') not in ('latest','sum','cumulative','average','weighted_rate','ratio_of_totals') then raise exception 'Choose a supported calculation'; end if;
 if cfg->>'formula' in ('percentage','growth') and cfg->>'unit'<>'percent' then raise exception 'Percentage calculations use percent units'; end if;
 if cfg->>'aggregation' in ('sum','cumulative') and (cfg->>'unit' in ('percent','ratio','days') or cfg->>'formula' in ('percentage','ratio','growth')) then raise exception 'Rates, ratios and changes cannot be added'; end if;
 if (cfg->>'aggregation'='weighted_rate' and cfg->>'formula'<>'percentage') or (cfg->>'aggregation'='ratio_of_totals' and cfg->>'formula'<>'ratio') then raise exception 'The monthly rule does not match the calculation'; end if;
 if (cfg->>'formula'='reported' and nullif(trim(cfg->'inputLabels'->>'value'),'') is null) or (cfg->>'formula'<>'reported' and (nullif(trim(cfg->'inputLabels'->>'numerator'),'') is null or nullif(trim(cfg->'inputLabels'->>'denominator'),'') is null)) then raise exception 'Name the required inputs'; end if;
 select * into prior from compass_private.kpi_method_versions where metric_id=draft.metric_id and state='published' order by version desc limit 1;
 select max(observed_on) into latest_result from compass_private.metric_entries where metric_id=draft.metric_id;
 if prior.id is not null then
  if cfg->>'unit' is distinct from prior.configuration->>'unit' then raise exception 'Create a related KPI to change units; historical units must remain comparable'; end if;
  if first_date is distinct from (prior.configuration->>'startsOn')::date then raise exception 'The original tracking start is locked'; end if;
  if draft.effective_from<=prior.effective_from or extract(day from draft.effective_from)<>1 or (latest_result is not null and draft.effective_from<(date_trunc('month',latest_result)+interval '1 month')::date) then raise exception 'New rules must start after the latest reported month'; end if;
 end if;
 update compass_private.metric_definitions set name=cfg->>'name',definition=cfg->>'definition',scope=cfg->>'scope',department=nullif(cfg->>'relatedDepartment',''),unit=cfg->>'unit',aggregation=cfg->>'aggregation',visualization=cfg->>'visualization',tracking_starts_on=first_date,revision=revision+1 where id=draft.metric_id;
 delete from compass_private.kpi_department_owners where metric_id=draft.metric_id;
 for owner_name in select distinct jsonb_array_elements_text(cfg->'ownerDepartments') loop insert into compass_private.kpi_department_owners values(draft.metric_id,owner_name); end loop;
 insert into compass_private.kpi_annual_plans values(draft.metric_id,plan_year,(cfg->>'annualObjectiveId')::uuid) on conflict(metric_id,year) do update set annual_objective_id=excluded.annual_objective_id;
 if cfg->'target' is not null and cfg->'target'<>'null'::jsonb then
  if coalesce(cfg->'target'->>'operator','') not in ('gte','gt','lte','lt') or cfg->'target'->>'value' is null or (cfg->'target'->>'value')::numeric::text in ('NaN','Infinity','-Infinity') then raise exception 'Enter a finite target and comparison'; end if;
 end if;
 update compass_private.kpi_method_versions set state='published',published_at=clock_timestamp(),published_by=auth.uid(),revision=revision+1 where id=draft.id returning * into draft;
 insert into compass_private.admin_events(actor_id,action,subject,after_record) values(auth.uid(),'kpi_rules_published',draft.metric_id,to_jsonb(draft));
 return to_jsonb(draft);
end; $$;

create function public.compass_admin_save_kpi_relationship(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare saved compass_private.kpi_relationships; start_date date:=(payload->>'effectiveFrom')::date;
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 if start_date is null then raise exception 'Choose when this connection starts'; end if;
 if not exists(select 1 from compass_private.kpi_method_versions where metric_id=payload->>'sourceMetricId' and state='published') or not exists(select 1 from compass_private.kpi_method_versions where metric_id=payload->>'targetMetricId' and state='published') then raise exception 'Publish both KPIs before connecting them'; end if;
 if start_date<greatest((select tracking_starts_on from compass_private.metric_definitions where id=payload->>'sourceMetricId'),(select tracking_starts_on from compass_private.metric_definitions where id=payload->>'targetMetricId')) then raise exception 'A connection cannot start before its KPIs are tracked'; end if;
 insert into compass_private.kpi_relationships(id,source_metric_id,target_metric_id,relationship_type,rationale,effective_from,created_by)
 values((payload->>'id')::uuid,payload->>'sourceMetricId',payload->>'targetMetricId',payload->>'relationshipType',trim(payload->>'rationale'),start_date,auth.uid())
 on conflict(id) do nothing returning * into saved;
 if saved.id is null then
 select * into strict saved from compass_private.kpi_relationships where id=(payload->>'id')::uuid;
 if saved.source_metric_id is distinct from payload->>'sourceMetricId' or saved.target_metric_id is distinct from payload->>'targetMetricId' or saved.relationship_type is distinct from payload->>'relationshipType' or saved.rationale is distinct from trim(payload->>'rationale') or saved.effective_from is distinct from start_date then raise exception 'This request already saved a different connection. Refresh planning'; end if;
 end if;
 insert into compass_private.admin_events(actor_id,action,subject,after_record) values(auth.uid(),'kpi_connection_saved',saved.id::text,to_jsonb(saved));
 return to_jsonb(saved);
end; $$;
create function public.compass_admin_end_kpi_relationship(payload jsonb) returns void language plpgsql security definer set search_path='' as $$
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 if (payload->>'effectiveTo')::date is null or (payload->>'effectiveTo')::date<current_date then raise exception 'Choose today or a future date to end this connection'; end if;
 if exists(select 1 from compass_private.kpi_relationships where id=(payload->>'id')::uuid and effective_to=(payload->>'effectiveTo')::date and revision=(payload->>'expectedRevision')::integer+1) then return; end if;
 update compass_private.kpi_relationships set effective_to=(payload->>'effectiveTo')::date,ended_by=auth.uid(),revision=revision+1 where id=(payload->>'id')::uuid and revision=(payload->>'expectedRevision')::integer and effective_to is null;
 if not found then raise exception 'Connection changed. Refresh before ending it'; end if;
 insert into compass_private.admin_events(actor_id,action,subject,after_record) values(auth.uid(),'kpi_connection_ended',payload->>'id',payload);
end; $$;

alter function public.compass_kpi_catalog(integer) rename to compass_kpi_catalog_before_methods;
create function public.compass_kpi_catalog(plan_year integer default extract(year from now())::integer) returns jsonb language plpgsql security definer set search_path='' as $$
declare data jsonb;
begin
 data:=public.compass_kpi_catalog_before_methods(plan_year);
 return data||jsonb_build_object('methodModel',1,'metrics',(select coalesce(jsonb_agg(m||jsonb_build_object('methods',(select coalesce(jsonb_agg(to_jsonb(v) order by version),'[]') from compass_private.kpi_method_versions v where v.metric_id=m->>'id' and (v.state='published' or compass_private.is_admin())))),'[]') from jsonb_array_elements(data->'metrics') m),
 'relationships',(select coalesce(jsonb_agg(to_jsonb(r) order by effective_from),'[]') from compass_private.kpi_relationships r));
end; $$;
create function public.compass_admin_kpi_evidence(metric_key text,plan_year integer) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 return jsonb_build_object('totalEntries',(select count(*) from compass_private.metric_entries where metric_id=metric_key),'observations',(select coalesce(jsonb_agg(to_jsonb(e)||jsonb_build_object('metricId',e.metric_id,'kind',e.contribution_kind,'observedOn',e.observed_on,'period',to_char(e.period,'YYYY-MM'),'methodVersionId',e.method_version_id) order by observed_on),'[]') from compass_private.metric_entries e where metric_id=metric_key and extract(year from observed_on)=plan_year));
end; $$;

-- Replaced below with the existing write contract plus version-specific validation.
create or replace function public.compass_save_metric_entry(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare method compass_private.kpi_method_versions; cfg jsonb; formula text; definition compass_private.metric_definitions; existing compass_private.metric_entries; saved compass_private.metric_entries;
 entry_id uuid:=(payload->>'id')::uuid; observation date:=(payload->>'observedOn')::date;
 entry_period date; numeric_value numeric; count_n numeric:=(payload->>'numerator')::numeric; count_d numeric:=(payload->>'denominator')::numeric;
 kind text:=coalesce(payload->>'contributionKind','result'); linked_user uuid:=(payload->>'weeklyUserId')::uuid;
 linked_week date:=(payload->>'weeklyWeek')::date; linked_priority text:=nullif(payload->>'priorityId','');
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
 if not exists(select 1 from compass_private.kpi_annual_plans where metric_id=definition.id and year=extract(year from entry_period)) then raise exception 'Plan this KPI against an annual objective before recording progress'; end if;
 perform pg_advisory_xact_lock(hashtextextended('kpi-method:'||definition.id,0));
 method:=compass_private.kpi_method_at(definition.id,observation); cfg:=method.configuration;
 if method.id is null or (cfg->>'year')::integer<>extract(year from observation) or observation<(cfg->>'startsOn')::date then raise exception 'This KPI is not yet tracking results on that date. Publish its calculation rules first'; end if;
 formula:=coalesce(cfg->>'formula','reported');
 if kind='support' then numeric_value:=0; count_n:=null; count_d:=null;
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
  if existing.method_version_id is distinct from method.id then raise exception 'The observation date belongs to different locked rules. Create a new result instead'; end if;
  if existing.metric_id<>definition.id or existing.department<>payload->>'department' then raise exception 'Entry identity cannot change'; end if;
  if existing.created_by<>auth.uid() and not compass_private.is_admin() then raise exception 'Only the contributor or an Admin can correct this entry' using errcode='42501'; end if;
  if not(payload ? 'expectedRevision') then
   if existing.value=numeric_value and existing.numerator is not distinct from count_n and existing.denominator is not distinct from count_d
   and existing.observed_on=observation and existing.description=trim(payload->>'description') and existing.contribution_kind=kind
   and existing.category_id is not distinct from nullif(payload->>'categoryId','') and existing.priority_id is not distinct from linked_priority
   and existing.weekly_user_id is not distinct from linked_user and existing.weekly_week is not distinct from linked_week
   and existing.property_id is not distinct from property_key and existing.region_id is not distinct from region_key then return to_jsonb(existing); end if;
   raise exception 'Entry already exists; use Correct entry';
  end if;
  if existing.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'Entry changed; reload before saving'; end if;
  update compass_private.metric_entries set period=entry_period,observed_on=observation,value=numeric_value,numerator=count_n,denominator=count_d,
  description=trim(payload->>'description'),category_id=nullif(payload->>'categoryId',''),contribution_kind=kind,
  updated_at=clock_timestamp(),updated_by=auth.uid(),revision=revision+1,property_id=property_key,region_id=region_key
  where id=entry_id returning * into saved;
 else
  if payload ? 'expectedRevision' then raise exception 'Entry no longer exists'; end if;
  insert into compass_private.metric_entries(id,metric_id,department,period,observed_on,value,numerator,denominator,description,category_id,contribution_kind,
  created_by,updated_by,weekly_user_id,weekly_week,priority_id,property_id,region_id,leadership_roles,method_version_id)
  values(entry_id,definition.id,payload->>'department',entry_period,observation,numeric_value,count_n,count_d,trim(payload->>'description'),nullif(payload->>'categoryId',''),kind,
  auth.uid(),auth.uid(),linked_user,linked_week,linked_priority,property_key,region_key,compass_private.person_roles(auth.uid()),method.id) returning * into saved;
 end if;
 insert into compass_private.metric_entry_revisions(entry_id,revision,snapshot,author_id) values(saved.id,saved.revision,to_jsonb(saved),auth.uid());
 return to_jsonb(saved);
end; $$;


alter function public.compass_metric_context() rename to compass_metric_context_before_methods;
create function public.compass_metric_context() returns jsonb language plpgsql security definer set search_path='' as $$
declare data jsonb:=public.compass_metric_context_before_methods();
begin return data||jsonb_build_object('methodModel',1,'metricDefinitions',(select jsonb_agg(m||jsonb_build_object('methods',(select coalesce(jsonb_agg(to_jsonb(v) order by version),'[]') from compass_private.kpi_method_versions v where metric_id=m->>'id' and state='published'))) from jsonb_array_elements(data->'metricDefinitions') m)); end; $$;
alter function public.compass_scorecard_data(date) rename to compass_scorecard_data_before_methods;
create function public.compass_scorecard_data(report_month date) returns jsonb language plpgsql security definer set search_path='' as $$
declare data jsonb:=public.compass_scorecard_data_before_methods(report_month);
begin
 return data||jsonb_build_object('observations',(select coalesce(jsonb_agg(e||jsonb_build_object('methodVersionId',(select method_version_id from compass_private.metric_entries where id=(e->>'id')::uuid))),'[]') from jsonb_array_elements(data->'observations') e),
 'workContributions',(select coalesce(jsonb_agg(jsonb_build_object('userId',r.user_id,'week',r.week,'priority',e,'person',coalesce(nullif(p.display_name,''),u.raw_user_meta_data->>'full_name',u.email),'roles',v.leadership_roles)),'[]')
 from compass_private.person_weekly_reports r join compass_private.person_weekly_revisions v on v.user_id=r.user_id and v.week=r.week and v.revision=r.submitted_revision
 join auth.users u on u.id=r.user_id left join compass_private.profiles p on p.user_id=r.user_id cross join lateral jsonb_array_elements(r.submitted->'entries') e
 where r.week>=date_trunc('year',report_month) and r.week<report_month+interval '1 month'));
end; $$;
alter function public.compass_admin_save_annual_objective(jsonb) rename to compass_admin_save_annual_objective_before_methods;
create function public.compass_admin_save_annual_objective(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 if exists(select 1 from compass_private.annual_objectives a where a.id=(payload->>'id')::uuid and (a.strategic_objective_id is distinct from payload->>'strategicObjectiveId' or a.strategic_measure_id is distinct from payload->>'strategicMeasureId')
 and exists(select 1 from compass_private.kpi_method_versions v where state='published' and v.configuration->>'annualObjectiveId'=a.id::text)) then raise exception 'Published KPIs use this alignment. Create a new annual objective to change its strategic connection'; end if;
 return public.compass_admin_save_annual_objective_before_methods(payload);
end; $$;


create or replace function public.compass_admin_save_kpi(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
begin raise exception 'Use KPI planning to save a draft and publish locked rules'; end; $$;
create or replace function public.compass_set_scorecard_target(payload jsonb) returns void language plpgsql security definer set search_path='' as $$
begin raise exception 'Set targets in KPI planning so dated rules preserve the target history'; end; $$;
alter table compass_private.kpi_method_versions enable row level security;
alter table compass_private.kpi_relationships enable row level security;
revoke all on compass_private.kpi_method_versions,compass_private.kpi_relationships from public,anon,authenticated;
do $$ declare f record; begin
 for f in select p.oid::regprocedure signature,p.proname,n.nspname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='public' and p.proname in ('compass_admin_save_kpi_draft','compass_admin_unlock_kpi','compass_admin_publish_kpi','compass_admin_save_kpi_relationship','compass_admin_end_kpi_relationship','compass_kpi_catalog','compass_kpi_catalog_before_methods','compass_admin_kpi_evidence','compass_save_metric_entry','compass_metric_context','compass_metric_context_before_methods','compass_scorecard_data','compass_scorecard_data_before_methods','compass_admin_save_annual_objective','compass_admin_save_annual_objective_before_methods','compass_admin_save_kpi','compass_set_scorecard_target')) or (n.nspname='compass_private' and p.proname in ('kpi_method_at','protect_published_kpi_method')) loop
 execute format('revoke all on function %s from public,anon',f.signature);
 if f.nspname='public' and f.proname not like '%before_methods' and f.proname not like '%before_mvp' then execute format('grant execute on function %s to authenticated',f.signature);
 else execute format('revoke all on function %s from authenticated',f.signature); end if;
 end loop;
end $$;
insert into compass_private.releases(version) values('20261128_kpi_methods');
notify pgrst,'reload schema';
commit;
