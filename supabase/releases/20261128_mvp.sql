-- MVP: people own weekly reporting; KPI ownership is independent of contribution.
begin;
set local lock_timeout = '10s';
select pg_advisory_xact_lock(hashtextextended('compass-weekly-points-evaluation',0));
select pg_advisory_xact_lock(hashtextextended('compass-person-weekly-evaluation',0));

create table compass_private.strategic_objectives (
 id text primary key, title text not null, pillar_id text not null
);
create table compass_private.strategic_measures (
 id text primary key, title text not null, pillar_id text not null, target jsonb not null
);
create table compass_private.annual_objectives (
 id uuid primary key default gen_random_uuid(), year integer not null check(year between 2026 and 2100),
 title text not null check(length(trim(title)) between 1 and 250),
 strategic_objective_id text not null references compass_private.strategic_objectives(id),
 strategic_measure_id text not null references compass_private.strategic_measures(id),
 revision integer not null default 1, active boolean not null default true,
 unique(id,year)
);
alter table compass_private.metric_definitions
 add column scope text not null default 'department' check(scope in ('enterprise','department')),
 add column aggregation text not null default 'latest' check(aggregation in ('latest','sum','cumulative','average','weighted_rate')),
 add column visualization text not null default 'line' check(visualization in ('line','bar','progress','number')),
 add column definition text not null default '',
 add column revision integer not null default 1;
create table compass_private.kpi_department_owners (
 metric_id text not null references compass_private.metric_definitions(id),
 department text not null references compass_private.departments(name), primary key(metric_id,department)
);
insert into compass_private.kpi_department_owners select id,department from compass_private.metric_definitions where department is not null;
create table compass_private.kpi_annual_plans (
 metric_id text not null references compass_private.metric_definitions(id), year integer not null,
 annual_objective_id uuid not null, primary key(metric_id,year),
 foreign key(annual_objective_id,year) references compass_private.annual_objectives(id,year)
);
-- The old single department is retained as a related department, never an access boundary.
update compass_private.metric_definitions set aggregation='sum',visualization='bar' where id='community-relations-1';
drop index if exists compass_private.one_metric_period;
alter table compass_private.metric_entries
 add column observed_on date,
 add column numerator numeric,
 add column denominator numeric,
 add column contribution_kind text not null default 'result' check(contribution_kind in ('result','support')),
 add column priority_id text,
 add column weekly_user_id uuid,
 add column weekly_week date,
 add column region_id uuid,
 add column property_id uuid references compass_private.properties(id),
 add column leadership_roles text[] not null default '{}';

do $$ declare c record; begin for c in select conname from pg_constraint where conrelid='compass_private.metric_entries'::regclass and contype='c' and pg_get_constraintdef(oid) like '%community-relations-1%' loop execute format('alter table compass_private.metric_entries drop constraint %I',c.conname); end loop; end $$;
alter table compass_private.metric_entries add constraint contribution_category_check check ((contribution_kind='support' and category_id is null) or (metric_id='community-relations-1' and category_id is not null and value>=0) or (metric_id<>'community-relations-1' and category_id is null));
update compass_private.metric_entries set observed_on=period;
alter table compass_private.metric_entries alter column observed_on set not null;
create index metric_entries_time_idx on compass_private.metric_entries(metric_id,observed_on);

create table compass_private.property_regions (
 id uuid primary key default gen_random_uuid(), name text not null unique,
 regional_manager_position_id text not null references compass_private.positions(id),
 director_position_id text not null references compass_private.positions(id), revision integer not null default 1
);
alter table compass_private.properties
 add column property_manager_position_id text references compass_private.positions(id),
 add column region_id uuid references compass_private.property_regions(id);
alter table compass_private.metric_entries add foreign key(region_id) references compass_private.property_regions(id);
-- Preserve people-based legacy assignments for history; all new assignment editing uses positions.

create table compass_private.person_weekly_reports (
 user_id uuid not null references compass_private.members(user_id), week date not null check(extract(isodow from week)=1),
 expected boolean not null default false, exempt boolean not null default false, exemption_reason text,
 draft jsonb not null default '{"capacity":"","note":"","entries":[]}', submitted jsonb,
 first_submitted_at timestamptz, last_submitted_at timestamptz,
 revision integer not null default 0, submitted_revision integer not null default 0,
 updated_by uuid references auth.users(id), updated_at timestamptz not null default now(),
 primary key(user_id,week)
);
create table compass_private.person_weekly_revisions (
 user_id uuid not null, week date not null, revision integer not null, snapshot jsonb not null,
 actor_id uuid not null references auth.users(id), recorded_at timestamptz not null,
 leadership_roles text[] not null default '{}', correction_reason text,
 primary key(user_id,week,revision), foreign key(user_id,week) references compass_private.person_weekly_reports(user_id,week)
);
create table compass_private.person_weekly_points (
 user_id uuid not null, week date not null, points integer not null check(points in (5,3,0,-3,-10)),
 outcome text not null, submission_revision integer, evaluated_deadline timestamptz, recorded_at timestamptz not null default now(),
 primary key(user_id,week), foreign key(user_id,week) references compass_private.person_weekly_reports(user_id,week)
);
alter table compass_private.metric_entries add foreign key(weekly_user_id,weekly_week) references compass_private.person_weekly_reports(user_id,week);
create table compass_private.launch_points_reset (
 reset_id text primary key, reset_at timestamptz not null default now(), scoring_starts_on date not null,
 previous_settings jsonb not null, previous_points jsonb not null
);
insert into compass_private.launch_points_reset(reset_id,scoring_starts_on,previous_settings,previous_points)
 values('2026-11-30-mvp',date '2026-12-07',
 (select to_jsonb(s) from compass_private.weekly_settings s),
 (select coalesce(jsonb_agg(to_jsonb(p)),'[]') from compass_private.weekly_points p));
delete from compass_private.weekly_points;
update compass_private.weekly_settings set starts_on='2026-12-07';
update compass_private.weekly_evaluation_policy set starts_on='2026-12-07';

alter table compass_private.positions add column position_kind text not null default 'standard'
 check(position_kind in ('standard','property_manager','regional_manager','property_management_director'));
update compass_private.positions set position_kind='property_management_director' where department='Property Management' and title ilike '%director%';
update compass_private.positions set position_kind='regional_manager' where department='Property Management' and title ilike '%regional%';
update compass_private.positions set position_kind='property_manager' where department='Property Management' and position_kind='standard' and (title ilike '%community manager%' or title ilike '%property manager%');
insert into compass_private.positions(id,title,department,roles,position_kind)
 select 'property-manager','Property Manager','Property Management',array['staff'],'property_manager'
 where not exists(select 1 from compass_private.positions where position_kind='property_manager');
create or replace function compass_private.person_roles(person_id uuid) returns text[]
language sql stable security definer set search_path='' as $$
 select coalesce(array_agg(distinct role),'{}') from compass_private.members m
 join compass_private.position_assignments a on a.user_id=m.user_id
 join compass_private.positions p on p.id=a.position_id and p.active
 cross join unnest(p.roles) role where m.user_id=person_id and m.active;
$$;
create or replace function compass_private.mvp_access() returns boolean
language sql stable security definer set search_path='' as $$
 select compass_private.is_admin() or compass_private.person_roles(auth.uid()) && array['elt','olt','executive'];
$$;
create or replace function compass_private.require_mvp() returns void
language plpgsql security definer set search_path='' as $$
begin if not compass_private.mvp_access() then raise exception 'MVP access is limited to OLT and ELT' using errcode='42501'; end if; end; $$;
create or replace function compass_private.person_weekly_access(person_id uuid,writing boolean default false) returns boolean
language sql stable security definer set search_path='' as $$
 select compass_private.is_admin() or (compass_private.mvp_access() and exists(
 select 1 from compass_private.members where user_id=auth.uid() and active and read_weekly is distinct from false
 and (not writing or (write_weekly is distinct from false and person_id=auth.uid()))));
$$;
create or replace function compass_private.can_read_metrics() returns boolean
language sql stable security definer set search_path='' as $$
 select compass_private.is_admin() or (compass_private.mvp_access()
 and exists(select 1 from compass_private.members where user_id=auth.uid() and active and read_metrics is distinct from false)
 and coalesce((select read_scorecards from compass_private.positions where id=compass_private.current_position()),true));
$$;
create or replace function compass_private.can_access_metric(measure text,reporting_department text,writing boolean default false) returns boolean
language sql stable security definer set search_path='' as $$
 select compass_private.can_read_metrics() and exists(select 1 from compass_private.metric_definitions where id=measure and active)
 and exists(select 1 from compass_private.departments where name=reporting_department)
 and (not writing or compass_private.is_admin() or exists(select 1 from compass_private.members m where m.user_id=auth.uid() and m.write_metrics is distinct from false
 and (reporting_department=any(m.departments) or exists(select 1 from compass_private.position_assignments a join compass_private.positions p on p.id=a.position_id and p.active and p.position_kind<>'property_manager' join compass_private.position_metrics g on g.position_id=a.position_id
 where a.user_id=m.user_id and g.metric_id=measure and g.department=reporting_department and g.can_write))));
$$;

create or replace function public.compass_access_context() returns jsonb
language plpgsql security definer set search_path='' as $$
declare m compass_private.members; p compass_private.positions;
begin
 perform compass_private.require_mvp();
 select * into strict m from compass_private.members where user_id=auth.uid() and active;
 select * into p from compass_private.positions where id=compass_private.current_position();
 return jsonb_build_object('userId',auth.uid(),'positionId',p.id,'positionTitle',coalesce(p.title,m.position_title),
 'roles',compass_private.person_roles(auth.uid()),'admin',compass_private.is_admin(),
 'scorecards',compass_private.can_read_metrics(),'metrics',compass_private.can_read_metrics(),
 'weekly',compass_private.person_weekly_access(auth.uid()),'leadership',compass_private.can_read_metrics(),
 'profile',(select jsonb_build_object('displayName',display_name,'photo',photo) from compass_private.profiles where user_id=auth.uid()),
 'positions',(select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'title',q.title) order by q.title),'[]') from compass_private.positions q join compass_private.position_assignments a on a.position_id=q.id where a.user_id=auth.uid() and q.active),
 'features','{"myDashboard":false}'::jsonb||coalesce(p.features,'{}')||(select coalesce(jsonb_object_agg(feature_key,enabled),'{}') from compass_private.member_features where user_id=auth.uid()));
end; $$;

create or replace function public.compass_kpi_catalog(plan_year integer default extract(year from now())::integer) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform compass_private.require_mvp();
 if not compass_private.can_read_metrics() then raise exception 'KPI read access required' using errcode='42501'; end if;
 return jsonb_build_object('year',plan_year,
 'departments',(select jsonb_agg(name order by name) from compass_private.departments),
 'strategicObjectives',(select jsonb_agg(to_jsonb(s) order by id) from compass_private.strategic_objectives s),
 'strategicMeasures',(select jsonb_agg(to_jsonb(s) order by id) from compass_private.strategic_measures s),
 'annualObjectives',(select coalesce(jsonb_agg(to_jsonb(a) order by title),'[]') from compass_private.annual_objectives a where year=plan_year and active),
 'metrics',(select coalesce(jsonb_agg(to_jsonb(m)||jsonb_build_object('ownerDepartments',
 (select coalesce(jsonb_agg(department order by department),'[]') from compass_private.kpi_department_owners where metric_id=m.id),
 'annualObjectiveId',p.annual_objective_id,'planned',p.metric_id is not null,
 'target',(select to_jsonb(t) from compass_private.scorecard_targets t where t.metric_id=m.id and t.year=plan_year)) order by m.name),'[]')
 from compass_private.metric_definitions m left join compass_private.kpi_annual_plans p on p.metric_id=m.id and p.year=plan_year where m.active));
end; $$;
create or replace function public.compass_admin_save_annual_objective(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare saved compass_private.annual_objectives; prior compass_private.annual_objectives; target_id uuid:=coalesce((payload->>'id')::uuid,gen_random_uuid());
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_id::text,28));
 select * into prior from compass_private.annual_objectives where id=target_id for update;
 if prior.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'Objective changed; reload before saving'; end if;
 if not exists(select 1 from compass_private.strategic_objectives o join compass_private.strategic_measures m on m.pillar_id=o.pillar_id
 where o.id=payload->>'strategicObjectiveId' and m.id=payload->>'strategicMeasureId') then raise exception 'Choose a strategic objective and 2030 measure from the same pillar'; end if;
 insert into compass_private.annual_objectives(id,year,title,strategic_objective_id,strategic_measure_id)
 values(target_id,(payload->>'year')::integer,trim(payload->>'title'),payload->>'strategicObjectiveId',payload->>'strategicMeasureId')
 on conflict(id) do update set title=excluded.title,strategic_objective_id=excluded.strategic_objective_id,strategic_measure_id=excluded.strategic_measure_id,revision=compass_private.annual_objectives.revision+1
 returning * into saved;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record) values(auth.uid(),'annual_objective_saved',target_id::text,to_jsonb(prior),to_jsonb(saved));
 return to_jsonb(saved);
end; $$;
create or replace function public.compass_admin_save_kpi(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare saved compass_private.metric_definitions; prior compass_private.metric_definitions;
 target_id text:=coalesce(nullif(payload->>'id',''),'kpi-'||gen_random_uuid()::text); plan_year integer:=(payload->>'year')::integer; owner_name text;
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_id,28));
 select * into prior from compass_private.metric_definitions where id=target_id for update;
 if prior.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'KPI changed; reload before saving'; end if;
 if length(trim(coalesce(payload->>'name',''))) not between 1 and 250 or length(trim(coalesce(payload->>'definition',''))) not between 1 and 4000 then raise exception 'Enter a KPI name and a clear measurement definition'; end if;
 if not exists(select 1 from compass_private.annual_objectives where id=(payload->>'annualObjectiveId')::uuid and year=plan_year and active) then raise exception 'Choose an annual objective for this year'; end if;
 if jsonb_typeof(payload->'ownerDepartments') is distinct from 'array' or jsonb_array_length(payload->'ownerDepartments')=0 then raise exception 'Choose at least one owning department'; end if;
 if payload->>'aggregation' in ('sum','cumulative') and payload->>'unit' in ('percent','ratio','days') then raise exception 'Rates, ratios and days cannot be added; select latest, average or weighted rate'; end if;
 if payload->>'aggregation'='weighted_rate' and payload->>'unit'<>'percent' then raise exception 'Weighted rates use percent units'; end if;
 if prior.id is not null and (prior.aggregation<>payload->>'aggregation' or prior.unit is distinct from payload->>'unit')
 and exists(select 1 from compass_private.metric_entries where metric_id=target_id) then raise exception 'This KPI already has results. Create a new KPI to change its unit or calculation'; end if;
 insert into compass_private.metric_definitions(id,name,department,scope,unit,aggregation,visualization,definition)
 values(target_id,trim(payload->>'name'),nullif(payload->>'relatedDepartment',''),payload->>'scope',payload->>'unit',payload->>'aggregation',payload->>'visualization',trim(payload->>'definition'))
 on conflict(id) do update set name=excluded.name,department=excluded.department,scope=excluded.scope,unit=excluded.unit,aggregation=excluded.aggregation,
 visualization=excluded.visualization,definition=excluded.definition,revision=compass_private.metric_definitions.revision+1 returning * into saved;
 delete from compass_private.kpi_department_owners where metric_id=target_id;
 for owner_name in select distinct jsonb_array_elements_text(payload->'ownerDepartments') loop
 insert into compass_private.kpi_department_owners values(target_id,owner_name); end loop;
 insert into compass_private.kpi_annual_plans values(target_id,plan_year,(payload->>'annualObjectiveId')::uuid)
 on conflict(metric_id,year) do update set annual_objective_id=excluded.annual_objective_id;
 if payload->'target' is not null and payload->'target'<>'null'::jsonb then perform public.compass_set_scorecard_target((payload->'target')||jsonb_build_object('metricId',target_id,'year',plan_year)); end if;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record) values(auth.uid(),'kpi_planned',target_id,to_jsonb(prior),payload);
 return to_jsonb(saved);
end; $$;

create or replace function public.compass_metric_context() returns jsonb
language plpgsql security definer set search_path='' as $$
declare ctx jsonb:=public.compass_access_context();
begin
 if not compass_private.can_read_metrics() then raise exception 'KPI access is disabled' using errcode='42501'; end if;
 return ctx||jsonb_build_object(
 'departments',(select jsonb_agg(name order by name) from compass_private.departments),
 'metricPermissions',(select coalesce(jsonb_agg(jsonb_build_object('metricId',m.id,'department',d.name,'canWrite',compass_private.can_access_metric(m.id,d.name,true))),'[]') from compass_private.metric_definitions m cross join compass_private.departments d where m.active),
 'metricDefinitions',(select coalesce(jsonb_agg(to_jsonb(m)||jsonb_build_object('trackingArea',m.tracking_area,'ownerDepartments',(select coalesce(jsonb_agg(department),'[]') from compass_private.kpi_department_owners where metric_id=m.id)) order by m.name),'[]') from compass_private.metric_definitions m where active),
 'properties',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'regionId',region_id) order by name),'[]') from compass_private.properties where active),
 'regions',(select coalesce(jsonb_agg(to_jsonb(r) order by name),'[]') from compass_private.property_regions r),
 'contributionCategories',(select jsonb_agg(jsonb_build_object('id',id,'label',label)) from compass_private.contribution_categories));
end; $$;
create or replace function public.compass_metric_entries(target_department text) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if not compass_private.can_read_metrics() then raise exception 'KPI read access required' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(to_jsonb(e)||jsonb_build_object('metricId',e.metric_id,'categoryId',e.category_id,'observedOn',e.observed_on,
 'period',to_char(e.period,'YYYY-MM'),'label',m.name,'contributionKind',e.contribution_kind,'propertyId',e.property_id,'regionId',e.region_id,
 'weeklyUserId',e.weekly_user_id,'weeklyWeek',e.weekly_week,'priorityId',e.priority_id) order by e.observed_on desc,e.updated_at desc),'[]')
 from compass_private.metric_entries e join compass_private.metric_definitions m on m.id=e.metric_id where e.department=target_department);
end; $$;
create or replace function public.compass_save_metric_entry(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare definition compass_private.metric_definitions; existing compass_private.metric_entries; saved compass_private.metric_entries;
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
 if kind='support' then numeric_value:=0; count_n:=null; count_d:=null;
 elsif definition.aggregation='weighted_rate' then
  if count_n is null or count_d is null or count_n<0 or count_d<=0 or count_n>count_d or count_n::text in ('NaN','Infinity','-Infinity') or count_d::text in ('NaN','Infinity','-Infinity') then raise exception 'Enter valid numerator and denominator counts'; end if;
  numeric_value:=100*count_n/count_d;
 else numeric_value:=(payload->>'value')::numeric; count_n:=null; count_d:=null; end if;
 if numeric_value is null or numeric_value::text in ('NaN','Infinity','-Infinity') then raise exception 'Enter a finite result'; end if;
 if definition.unit='percent' and (numeric_value<0 or numeric_value>100) then raise exception 'A percentage must be between 0 and 100'; end if;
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
  created_by,updated_by,weekly_user_id,weekly_week,priority_id,property_id,region_id,leadership_roles)
  values(entry_id,definition.id,payload->>'department',entry_period,observation,numeric_value,count_n,count_d,trim(payload->>'description'),nullif(payload->>'categoryId',''),kind,
  auth.uid(),auth.uid(),linked_user,linked_week,linked_priority,property_key,region_key,compass_private.person_roles(auth.uid())) returning * into saved;
 end if;
 insert into compass_private.metric_entry_revisions(entry_id,revision,snapshot,author_id) values(saved.id,saved.revision,to_jsonb(saved),auth.uid());
 return to_jsonb(saved);
end; $$;

create or replace function compass_private.weekly_maintain(at_time timestamptz default clock_timestamp()) returns void
language plpgsql security definer set search_path='' as $$
declare current_week date:=date_trunc('week',at_time at time zone 'America/New_York')::date;
begin
 insert into compass_private.person_weekly_reports(user_id,week,expected)
 select m.user_id,w.week,true from compass_private.members m join auth.users u on u.id=m.user_id
 cross join (values(current_week),(current_week+7)) w(week)
 where m.active and u.email_confirmed_at is not null and compass_private.person_roles(m.user_id) && array['elt','olt','executive']
 and w.week>=(select starts_on from compass_private.weekly_settings)
 on conflict(user_id,week) do update set expected=true;
end; $$;
create or replace function compass_private.evaluate_weekly_points(at_time timestamptz default clock_timestamp()) returns integer
language plpgsql security definer set search_path='' as $$
declare r record; chosen record; award integer; outcome text; evaluated integer:=0;
begin
 perform pg_advisory_xact_lock(hashtextextended('compass-person-weekly-evaluation',0));
 for r in select w.*,b.deadline_at,b.grace_at from compass_private.person_weekly_reports w
 cross join lateral compass_private.weekly_boundaries(w.week) b
 where w.week>=(select starts_on from compass_private.weekly_settings) and not w.exempt and (w.expected or w.submitted is not null)
 and at_time>=b.grace_at and not exists(select 1 from compass_private.person_weekly_points p where p.user_id=w.user_id and p.week=w.week)
 for update of w loop
  select revision,snapshot into chosen from compass_private.person_weekly_revisions where user_id=r.user_id and week=r.week and recorded_at<=r.deadline_at order by recorded_at desc,revision desc limit 1;
  if found then
   award:=case when chosen.snapshot->>'capacity'='enterprise' then 5 when jsonb_array_length(chosen.snapshot->'entries')>0 then 3 else 0 end;
   outcome:=case when award=5 then 'on_time_priority' when award=3 then 'on_time_departmental' else 'on_time_opt_out' end;
  elsif exists(select 1 from compass_private.person_weekly_revisions where user_id=r.user_id and week=r.week and recorded_at<=r.grace_at) then award:=-3;outcome:='late_submission';
  else award:=-10;outcome:='missed_submission'; end if;
  insert into compass_private.person_weekly_points(user_id,week,points,outcome,submission_revision,evaluated_deadline,recorded_at)
  values(r.user_id,r.week,award,outcome,chosen.revision,r.deadline_at,at_time) on conflict do nothing;
  if found then evaluated:=evaluated+1; end if;
 end loop;
 return evaluated;
end; $$;
create or replace function public.compass_save_weekly(payload jsonb,finalizing boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare person_id uuid:=coalesce((payload->>'userId')::uuid,(payload->>'positionId')::uuid,auth.uid());
 reporting_week date:=(payload->>'week')::date; document jsonb:=payload->'draft'; r compass_private.person_weekly_reports;
 entry jsonb; kpi text; stamp timestamptz:=clock_timestamp();
begin
 if not compass_private.person_weekly_access(person_id,true) then raise exception 'You cannot edit another person''s weekly report' using errcode='42501'; end if;
 if not exists(select 1 from compass_private.members where user_id=person_id and active) then raise exception 'Choose an active person'; end if;
 perform compass_private.validate_weekly_document(document,finalizing);
 if exists(select 1 from jsonb_array_elements(document->'entries') e where nullif(e->>'id','') is null)
 or (select count(*)<>count(distinct e->>'id') from jsonb_array_elements(document->'entries') e) then raise exception 'Every weekly priority needs a unique ID'; end if;
 for entry in select value from jsonb_array_elements(document->'entries') loop
  if jsonb_typeof(coalesce(entry->'kpiIds','[]'))<>'array' then raise exception 'Choose affected KPIs'; end if;
  if finalizing and jsonb_array_length(coalesce(entry->'kpiIds','[]'))=0 then raise exception 'Choose at least one KPI affected by each weekly priority'; end if;
  for kpi in select jsonb_array_elements_text(coalesce(entry->'kpiIds','[]')) loop
   if not exists(select 1 from compass_private.kpi_annual_plans p join compass_private.metric_definitions m on m.id=p.metric_id where p.metric_id=kpi and p.year=extract(year from reporting_week) and m.active) then raise exception 'Choose a planned KPI for this reporting year'; end if;
  end loop;
  if nullif(entry->>'departmentPriorityId','') is not null and not exists(select 1 from compass_private.departmental_priorities where id=entry->>'departmentPriorityId' and year=extract(year from reporting_week)) then raise exception 'Choose a department priority for this year'; end if;
 end loop;
 if (payload->>'expectedRevision') is null then raise exception 'Reload the weekly report before saving'; end if;
 insert into compass_private.person_weekly_reports(user_id,week) values(person_id,reporting_week) on conflict do nothing;
 select * into r from compass_private.person_weekly_reports where user_id=person_id and week=reporting_week for update;
 if r.revision<>(payload->>'expectedRevision')::integer then
  if r.updated_by=auth.uid() and r.draft=document and (not finalizing or r.submitted=document) then return to_jsonb(r); end if;
  raise exception 'This report changed; reload before saving';
 end if;
 if r.exempt then raise exception 'This person is exempt for this week'; end if;
 update compass_private.person_weekly_reports set draft=document,revision=revision+1,updated_by=auth.uid(),updated_at=stamp,
 submitted=case when finalizing then document else submitted end,
 first_submitted_at=case when finalizing then coalesce(first_submitted_at,stamp) else first_submitted_at end,
 last_submitted_at=case when finalizing then stamp else last_submitted_at end,
 submitted_revision=case when finalizing then revision+1 else submitted_revision end
 where user_id=person_id and week=reporting_week returning * into r;
 if finalizing then insert into compass_private.person_weekly_revisions(user_id,week,revision,snapshot,actor_id,recorded_at,leadership_roles,correction_reason)
 values(person_id,reporting_week,r.revision,document,auth.uid(),stamp,compass_private.person_roles(person_id),nullif(payload->>'correctionReason','')); end if;
 return to_jsonb(r);
end; $$;

create or replace function public.compass_weekly_context(week_date date default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare selected_week date:=date_trunc('week',coalesce(week_date,(now() at time zone 'America/New_York')::date))::date; people jsonb;
begin
 if not compass_private.person_weekly_access(auth.uid()) then raise exception 'Weekly access required' using errcode='42501'; end if;
 perform compass_private.weekly_maintain();
 select coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'title',coalesce(nullif(pr.display_name,''),u.raw_user_meta_data->>'full_name',u.email),
 'positionTitle',p.title,'department',p.department,'canEdit',compass_private.person_weekly_access(m.user_id,true),
 'points',case when m.user_id=auth.uid() or compass_private.is_admin() or compass_private.person_roles(auth.uid()) && array['executive']
 then 100+(select coalesce(sum(points),0) from compass_private.person_weekly_points where user_id=m.user_id) else null end) order by u.email),'[]') into people
 from compass_private.members m join auth.users u on u.id=m.user_id left join compass_private.profiles pr on pr.user_id=m.user_id
 left join compass_private.positions p on p.id=m.primary_position_id
 where m.active and (compass_private.person_roles(m.user_id) && array['elt','olt','executive'] or m.user_id=auth.uid());
 return jsonb_build_object('week',selected_week,'userId',auth.uid(),'positionId',auth.uid(),'positionTitle',(select position_title from compass_private.members where user_id=auth.uid()),
 'people',people,'positions',people,'actionPositions',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title)),'[]') from compass_private.positions where active and position_kind<>'property_manager'),
 'boundaries',(select to_jsonb(b) from compass_private.weekly_boundaries(selected_week) b),
 'objectives',(select coalesce(jsonb_agg(to_jsonb(o) order by title),'[]') from compass_private.enterprise_objectives o where active),
 'departmentalObjectives',(select coalesce(jsonb_agg(to_jsonb(d) order by department,title),'[]') from compass_private.departmental_priorities d where active and year=extract(year from selected_week)),
 'kpis',(select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'scope',m.scope)),'[]') from compass_private.metric_definitions m join compass_private.kpi_annual_plans p on p.metric_id=m.id and p.year=extract(year from selected_week) where m.active),
 'records',(select coalesce(jsonb_agg(jsonb_build_object('userId',r.user_id,'positionId',r.user_id,'revision',r.revision,'submittedRevision',r.submitted_revision,
 'draft',case when r.user_id=auth.uid() or compass_private.is_admin() then r.draft else null end,'submitted',r.submitted,'firstAt',r.first_submitted_at,'lastAt',r.last_submitted_at,'expected',r.expected,'exempt',r.exempt)),'[]') from compass_private.person_weekly_reports r where week=selected_week),
 'events',(select coalesce(jsonb_agg(jsonb_build_object('userId',user_id,'positionId',user_id,'week',week,'points',points,'outcome',outcome)),'[]') from compass_private.person_weekly_points where extract(year from week)=extract(year from selected_week)
 and (user_id=auth.uid() or compass_private.is_admin() or compass_private.person_roles(auth.uid()) && array['executive'])));
end; $$;

create or replace function public.compass_scorecard_data(report_month date) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if not compass_private.can_read_metrics() then raise exception 'Scorecard access required' using errcode='42501'; end if;
 if report_month is null or extract(day from report_month)<>1 then raise exception 'Choose a reporting month'; end if;
 return public.compass_kpi_catalog(extract(year from report_month)::integer)||jsonb_build_object('modelVersion',2,'period',to_char(report_month,'YYYY-MM'),
 'observations',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'metricId',e.metric_id,'department',e.department,'period',to_char(e.period,'YYYY-MM'),
 'observedOn',e.observed_on,'value',e.value,'numerator',e.numerator,'denominator',e.denominator,'kind',e.contribution_kind,
 'description',e.description,'contributor',coalesce(nullif(p.display_name,''),u.raw_user_meta_data->>'full_name',u.email),
 'leadershipRoles',e.leadership_roles,'priorityId',e.priority_id,'weeklyUserId',e.weekly_user_id,'weeklyWeek',e.weekly_week,
 'propertyId',e.property_id,'regionId',e.region_id,'recordedAt',e.created_at) order by e.observed_on,e.created_at,e.id),'[]')
 from compass_private.metric_entries e join auth.users u on u.id=e.created_by left join compass_private.profiles p on p.user_id=e.created_by
 where e.observed_on>=date_trunc('year',report_month) and e.observed_on<(report_month+interval '1 month')),
 'regions',(select coalesce(jsonb_agg(to_jsonb(r) order by name),'[]') from compass_private.property_regions r),
 'properties',(select coalesce(jsonb_agg(to_jsonb(p) order by name),'[]') from compass_private.properties p where active),
 'leadershipPriorities',(select coalesce(jsonb_agg(jsonb_build_object('userId',r.user_id,'week',r.week,'priority',e,
 'person',coalesce(nullif(pr.display_name,''),u.raw_user_meta_data->>'full_name',u.email))),'[]')
 from compass_private.person_weekly_reports r join compass_private.person_weekly_revisions v on v.user_id=r.user_id and v.week=r.week and v.revision=r.submitted_revision
 join auth.users u on u.id=r.user_id left join compass_private.profiles pr on pr.user_id=r.user_id
 cross join lateral jsonb_array_elements(r.submitted->'entries') e
 where v.leadership_roles && array['elt','executive'] and r.week>=date_trunc('year',report_month) and r.week<report_month+interval '1 month'));
end; $$;

create or replace function compass_private.person_roles(person_id uuid) returns text[]
language sql stable security definer set search_path='' as $$
 select coalesce(array_agg(distinct role),'{}') from compass_private.members m
 join compass_private.position_assignments a on a.user_id=m.user_id
 join compass_private.positions p on p.id=a.position_id and p.active and p.position_kind<>'property_manager'
 cross join unnest(p.roles) role where m.user_id=person_id and m.active;
$$;
-- Reuse the existing audited position and property editors, adding hierarchy validation.
alter function public.compass_admin_save_position(jsonb) rename to compass_admin_save_position_before_mvp;
create function public.compass_admin_save_position(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare saved jsonb; kind text:=coalesce(payload->>'positionKind','standard');
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 if kind='property_manager' and (payload->'roles') ?| array['olt','elt','executive'] then raise exception 'Property Manager positions have no MVP access'; end if;
 if exists(select 1 from compass_private.properties where property_manager_position_id=payload->>'id')
 and (kind<>'property_manager' or (payload->>'active')::boolean is not true) then raise exception 'Reassign properties before changing or archiving their Property Manager position'; end if;
 if exists(select 1 from compass_private.property_regions where regional_manager_position_id=payload->>'id')
 and (kind<>'regional_manager' or (payload->>'active')::boolean is not true) then raise exception 'Reassign regions before changing or archiving their Regional Manager position'; end if;
 if exists(select 1 from compass_private.property_regions where director_position_id=payload->>'id')
 and (kind<>'property_management_director' or (payload->>'active')::boolean is not true or not ((payload->'roles') ?| array['olt','elt','executive'])) then raise exception 'Reassign regions before removing their leadership Director'; end if;
 saved:=public.compass_admin_save_position_before_mvp(payload);
 update compass_private.positions set position_kind=kind where id=saved->>'id';
 return saved||jsonb_build_object('position_kind',kind);
end; $$;
create or replace function public.compass_admin_property_hierarchy() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 return jsonb_build_object('regions',(select coalesce(jsonb_agg(to_jsonb(r) order by name),'[]') from compass_private.property_regions r),
 'positions',(select jsonb_agg(to_jsonb(p) order by title) from compass_private.positions p where active),
 'properties',(select coalesce(jsonb_agg(to_jsonb(p) order by name),'[]') from compass_private.properties p where active));
end; $$;
create or replace function public.compass_admin_save_region(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare target_id uuid:=coalesce((payload->>'id')::uuid,gen_random_uuid()); prior compass_private.property_regions; saved compass_private.property_regions;
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_id::text,28));
 select * into prior from compass_private.property_regions where id=target_id for update;
 if prior.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'Region changed; reload before saving'; end if;
 if length(trim(coalesce(payload->>'name',''))) not between 1 and 150 then raise exception 'Enter a region name'; end if;
 if not exists(select 1 from compass_private.positions where id=payload->>'regionalManagerPositionId' and active and position_kind='regional_manager') then raise exception 'Choose a Regional Manager position'; end if;
 if not exists(select 1 from compass_private.positions where id=payload->>'directorPositionId' and active and position_kind='property_management_director' and roles && array['olt','elt','executive']) then raise exception 'Choose a Property Management Director with leadership access'; end if;
 insert into compass_private.property_regions(id,name,regional_manager_position_id,director_position_id)
 values(target_id,trim(payload->>'name'),payload->>'regionalManagerPositionId',payload->>'directorPositionId')
 on conflict(id) do update set name=excluded.name,regional_manager_position_id=excluded.regional_manager_position_id,director_position_id=excluded.director_position_id,revision=compass_private.property_regions.revision+1 returning * into saved;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record) values(auth.uid(),'property_region_saved',target_id::text,to_jsonb(prior),to_jsonb(saved));
 return to_jsonb(saved);
end; $$;
create or replace function public.compass_admin_assign_property(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare prior compass_private.properties; saved compass_private.properties;
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 select * into strict prior from compass_private.properties where id=(payload->>'id')::uuid for update;
 if prior.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'Property changed; reload before saving'; end if;
 if not exists(select 1 from compass_private.positions where id=payload->>'propertyManagerPositionId' and active and position_kind='property_manager') then raise exception 'Choose a Property Manager position'; end if;
 if not exists(select 1 from compass_private.property_regions where id=(payload->>'regionId')::uuid) then raise exception 'Choose a region'; end if;
 update compass_private.properties set property_manager_position_id=payload->>'propertyManagerPositionId',region_id=(payload->>'regionId')::uuid,revision=revision+1
 where id=prior.id returning * into saved;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record) values(auth.uid(),'property_hierarchy_assigned',prior.id::text,to_jsonb(prior),to_jsonb(saved));
 return to_jsonb(saved);
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_admin_set_metric_positions"("payload" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare definition compass_private.metric_definitions; assignment jsonb; prior jsonb;
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 select * into definition from compass_private.metric_definitions where id=payload->>'metricId' and active for update;
 if not found then raise exception 'Unknown metric'; end if;
 if definition.governance_revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'Metric assignments changed; reload before saving'; end if;
 if not exists(select 1 from compass_private.departments where name=payload->>'department') then raise exception 'Choose a contributing department'; end if;
 if jsonb_typeof(payload->'positions') is distinct from 'array' then raise exception 'Choose positions'; end if;
 select coalesce(jsonb_agg(to_jsonb(g)),'[]') into prior from compass_private.position_metrics g where metric_id=definition.id and department=payload->>'department';
 delete from compass_private.position_metrics where metric_id=definition.id and department=payload->>'department';
 for assignment in select value from jsonb_array_elements(payload->'positions') loop
  if not exists(select 1 from compass_private.positions where id=assignment->>'positionId' and active) then raise exception 'Choose active positions'; end if;
  insert into compass_private.position_metrics(position_id,metric_id,department,can_write)
  values(assignment->>'positionId',definition.id,payload->>'department',coalesce((assignment->>'canWrite')::boolean,false));
 end loop;
 update compass_private.metric_definitions set governance_revision=governance_revision+1 where id=definition.id;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record)
 values(auth.uid(),'metric_positions_changed',definition.id,prior,payload);
end; $$;

-- Keep pre-launch position reports accessible, without assigning their history to a guessed person.
alter function public.compass_admin_records(text,integer,text) rename to compass_admin_records_before_mvp;
create function public.compass_admin_records(record_kind text,page_number integer default 0,search_text text default '') returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 if record_kind='legacy_weekly' then return public.compass_admin_records_before_mvp('weekly',page_number,search_text); end if;
 if record_kind not in ('weekly','actions') then return public.compass_admin_records_before_mvp(record_kind,page_number,search_text); end if;
 if page_number<0 then raise exception 'Invalid page'; end if;
 select coalesce(jsonb_agg(content),'[]') into result from (
 select content from (
 select to_jsonb(r) as content from compass_private.person_weekly_reports r where record_kind='weekly'
 union all select jsonb_build_object('userId',r.user_id,'week',r.week,'priority',e->>'title','action',t) from compass_private.person_weekly_reports r
 cross join lateral jsonb_array_elements(r.submitted->'entries') e cross join lateral jsonb_array_elements(e->'tasks') t where record_kind='actions'
 ) records where content::text ilike '%'||coalesce(search_text,'')||'%' order by content->>'week' desc,content::text offset page_number*100 limit 101) page;
 return result;
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_my_workspace"() RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare ctx jsonb:=public.compass_access_context(); person jsonb;
begin
 if not compass_private.workspace_enabled() then raise exception 'Your working dashboard has not been enabled yet' using errcode='42501'; end if;
 select jsonb_build_object('displayName',coalesce(nullif(p.display_name,''),u.raw_user_meta_data->>'full_name',u.raw_user_meta_data->>'name',u.email),
 'email',u.email,'bio',coalesce(p.bio,''),'photo',p.photo,'revision',p.revision) into person
 from auth.users u left join compass_private.profiles p on p.user_id=u.id where u.id=auth.uid();
 return jsonb_build_object('profile',person,'access',ctx,
 'weekly',case when (ctx->>'weekly')::boolean then public.compass_weekly_context() else null end,
 'properties',(select coalesce(jsonb_agg(to_jsonb(p) order by p.name),'[]') from compass_private.properties p where p.active
 and (compass_private.is_admin() or exists(select 1 from compass_private.position_assignments a join compass_private.positions assigned on assigned.id=a.position_id and assigned.active
 left join compass_private.property_regions r on r.id=p.region_id where a.user_id=auth.uid()
 and a.position_id in (p.property_manager_position_id,r.regional_manager_position_id,r.director_position_id)))));
end; $$;

-- Extended view-as dispatch retains the existing explicit allowlist and transaction-scoped identity.
create or replace function public.compass_admin_workspace_call(workspace_session uuid, operation text, arguments jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare s compass_private.workspace_sessions; actor uuid:=auth.uid(); result jsonb;
 old_claims text:=current_setting('request.jwt.claims',true);
 old_sub text:=current_setting('request.jwt.claim.sub',true);
 writing boolean:=operation in ('compass_save_metric_entry','compass_save_weekly');
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 select * into s from compass_private.workspace_sessions where id=workspace_session and actor_id=actor for share;
 if not found or s.ended_at is not null or s.expires_at<=clock_timestamp() then
  raise exception 'Workspace session ended. Return to Admin and open it again.' using errcode='42501';
 end if;
 if not exists(select 1 from compass_private.members where user_id=s.target_id and active) then
  raise exception 'This account is no longer active' using errcode='42501';
 end if;
 if operation is null or operation not in ('compass_access_context','compass_metric_context','compass_metric_entries',
  'compass_kpi_catalog','compass_scorecard_data','compass_scorecard_targets','compass_weekly_context','compass_save_metric_entry','compass_save_weekly') then
  raise exception 'Return to your Admin account to use management controls' using errcode='42501';
 end if;
 if writing and not s.allow_writes then raise exception 'Viewing only. Reopen this workspace with saving enabled to make changes.' using errcode='42501'; end if;
 -- Scope identity to this transaction and only to the explicit operations below.
 -- Both claim representations are restored before returning or propagating errors.
 perform set_config('request.jwt.claim.sub',s.target_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',s.target_id,'role','authenticated')::text,true);
 begin
  case operation
   when 'compass_access_context' then result:=public.compass_access_context()||jsonb_build_object('admin',false);
   when 'compass_metric_context' then result:=public.compass_metric_context();
   when 'compass_metric_entries' then result:=public.compass_metric_entries(arguments->>'target_department');
   when 'compass_kpi_catalog' then result:=public.compass_kpi_catalog((arguments->>'plan_year')::integer);
   when 'compass_scorecard_data' then result:=public.compass_scorecard_data((arguments->>'report_month')::date);
   when 'compass_scorecard_targets' then result:=public.compass_scorecard_targets((arguments->>'target_year')::integer);
   when 'compass_weekly_context' then result:=public.compass_weekly_context((arguments->>'week_date')::date);
   when 'compass_save_metric_entry' then result:=public.compass_save_metric_entry(arguments->'payload');
   when 'compass_save_weekly' then result:=public.compass_save_weekly(arguments->'payload',coalesce((arguments->>'finalizing')::boolean,false));
  end case;
 exception when others then
  perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
  perform set_config('request.jwt.claims',coalesce(old_claims,''),true);
  raise;
 end;
 perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
 perform set_config('request.jwt.claims',coalesce(old_claims,''),true);
 if writing then
  insert into compass_private.admin_events(actor_id,action,subject,after_record)
  values(actor,'workspace_saved',s.target_id::text,jsonb_build_object('sessionId',s.id,'operation',operation,'result',result));
 end if;
 return result;
end; $$;


insert into compass_private.strategic_objectives(id,title,pillar_id) values
('1.1.1','Advance Strategic Acquisitions','diversify-innovate'),
('1.1.2','Strengthen Rehabilitation & Preservation of Affordable Housing','diversify-innovate'),
('1.1.3','Develop New Affordable Housing','diversify-innovate'),
('1.2.1','Grow Enterprise-level Capital for Predevelopment','diversify-innovate'),
('1.2.2','Expand Strategic Partnerships to reduce funding gaps','diversify-innovate'),
('1.3.1','Explore Homeownership Development Initiatives','diversify-innovate'),
('1.3.2','Explore innovative housing models','diversify-innovate'),
('4.1.1','Strengthen talent management strategy','agility-capacity'),
('4.1.2','Strengthen workplace culture','agility-capacity'),
('4.1.3','Expand organizational collaboration','agility-capacity'),
('4.2.1','Expand cross-training and leadership development programs','agility-capacity'),
('4.2.2','Develop leadership succession planning strategies','agility-capacity'),
('4.2.3','Invest in leadership development','agility-capacity'),
('4.3.1','Strengthen Operational Efficiency','agility-capacity'),
('4.3.2','Deploy technology solutions (including AI) that enhance both efficiency and accessibility','agility-capacity'),
('4.3.3','Increase investment in IT and cybersecurity to protect organizational assets and data','agility-capacity'),
('5.1.1','Strengthen collaborative model of operations and inter-departmental synergy across departments','sustainable-growth'),
('5.1.2','Strengthen Asset Management Strategies','sustainable-growth'),
('5.2.1','Increase Brand Awareness','sustainable-growth'),
('5.2.2','Grow long-term financial resilience through philanthropic engagement','sustainable-growth'),
('5.3.1','Evaluate 3rd party property management business','sustainable-growth'),
('5.3.2','Assess the profitability and mission-related return on investment of key business lines','sustainable-growth'),
('5.3.3','Implement Impact Evaluation Framework','sustainable-growth'),
('5.3.4','Advance innovative design approaches to real estate development informed by community input and stakeholder engagement','sustainable-growth'),
('3.1.1','Establish a formal, proactive advocacy framework','advocate-change'),
('3.1.2','Identify and promote key policy priorities','advocate-change'),
('3.2.1','Build local, state, and federal advocacy capacity','advocate-change'),
('3.2.2','Develop, and empower resident leaders to share their stories of impact','advocate-change'),
('3.3.1','Elevate HDC leadership and Board of Directors in Advocacy work','advocate-change'),
('3.3.2','Explore the feasibility and strategic need of investing additional resources to enhance the execution and reach of advocacy efforts','advocate-change'),
('2.1.1','Improve the Resident Experience','care-connection'),
('2.1.2','Elevate access to critical resident services','care-connection'),
('2.1.3','Actively promote clear pathways for homeownership, workforce development, and job advancement opportunities for all residents','care-connection'),
('2.1.4','Leverage service delivery partners and community partnership to address the needs of residents','care-connection'),
('2.1.5','Continue engagement of executive leadership in resident community meetings','care-connection'),
('2.1.6','Increase resident participation in feedback loop of real estate development projects','care-connection'),
('2.2.1','Develop an enterprise-level communication and engagement strategy for residents','care-connection'),
('2.2.2','Improve collaboration and align shared goals between property management and resident services teams to ensure seamless support','care-connection'),
('2.2.3','Embrace a technology solution for transparent tracking, efficient resolution, and proactive communication regarding resident concerns and maintenance requests','care-connection'),
('2.2.4','Increase connection between the Resident Advisory Council and the Board of Directors','care-connection'),
('2.3.1','Advance a consistently trauma-informed, customer service-oriented approach across resident interactions and touchpoints','care-connection'),
('2.3.2','Create and implement enterprise-level standards of customer service excellence, with a focus on property management and resident services','care-connection');
insert into compass_private.strategic_measures(id,title,pillar_id,target) values
('strategic-metric-1','Growth in new units outside acquisitions','diversify-innovate','{"operator":"gt","value":15,"unit":"percent"}'),
('strategic-metric-2','Units created, acquired or preserved','diversify-innovate','{"operator":"gt","value":750,"unit":"units"}'),
('strategic-metric-3','Enterprise capital for real estate development','diversify-innovate','{"operator":"gte","value":1500000,"unit":"USD"}'),
('strategic-metric-4','Housing models explored and vetted','diversify-innovate','{"operator":"range","value":5,"unit":"models","upper":7}'),
('strategic-metric-5','Employee satisfaction','agility-capacity','{"operator":"gte","value":90,"unit":"percent"}'),
('strategic-metric-6','Employee net promoter score','agility-capacity','{"operator":"gt","value":50,"unit":"score"}'),
('strategic-metric-7','Employee engagement','agility-capacity','{"operator":"gt","value":50,"unit":"percent","definitionPending":true}'),
('strategic-metric-8','Technologies adopted with measurable savings','agility-capacity','{"operator":"gte","value":5,"unit":"technologies"}'),
('strategic-metric-9','Revenue diversification','sustainable-growth','{"operator":"mix","value":[33,33,33],"unit":"percent","definitionPending":true}'),
('strategic-metric-10','Days cash on hand','sustainable-growth','{"operator":"gte","value":150,"unit":"days"}'),
('strategic-metric-11','Philanthropic growth above national average','sustainable-growth','{"operator":"benchmark","value":null,"unit":"percent","definitionPending":true}'),
('strategic-metric-12','Positive brand visibility and reach','sustainable-growth','{"operator":"gt","value":80,"unit":"percent","definitionPending":true}'),
('strategic-metric-13','Coalitions and alliances with active involvement','advocate-change','{"operator":"range","value":2,"unit":"coalitions","upper":3}'),
('strategic-metric-14','Increase in policymaker engagement','advocate-change','{"operator":"gt","value":50,"unit":"percent"}'),
('strategic-metric-15','Resident leaders and stakeholders participating in advocacy','advocate-change','{"operator":"gte","value":100,"unit":"people"}'),
('strategic-metric-16','Policy wins','advocate-change','{"operator":"gte","value":3,"unit":"wins"}'),
('strategic-metric-17','Resident satisfaction','care-connection','{"operator":"gt","value":85,"unit":"percent"}'),
('strategic-metric-18','Resident Experience Score','care-connection','{"operator":"gt","value":60,"unit":"percent"}'),
('strategic-metric-19','Wage growth for working families (2026–2030)','care-connection','{"operator":"gt","value":25,"unit":"percent"}');


do $$ declare t text; f record; begin
 foreach t in array array['strategic_objectives','strategic_measures','annual_objectives','kpi_department_owners','kpi_annual_plans',
 'property_regions','person_weekly_reports','person_weekly_revisions','person_weekly_points','launch_points_reset'] loop
 execute format('alter table compass_private.%I enable row level security',t);
 execute format('revoke all on compass_private.%I from public,anon,authenticated',t);
 end loop;
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='compass_private' loop
 execute format('revoke all on function %s from public,anon,authenticated',f.signature); end loop;
 for f in select p.oid::regprocedure signature,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'compass_%' loop
 execute format('revoke all on function %s from public,anon',f.signature);
 if f.proname like '%before_mvp' then execute format('revoke all on function %s from authenticated',f.signature);
 else execute format('grant execute on function %s to authenticated',f.signature); end if;
 end loop;
end $$;
insert into compass_private.releases(version) values('20261128_mvp');
notify pgrst,'reload schema';
commit;
