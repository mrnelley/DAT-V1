-- Owner signals and scoped reporter evidence. Apply after the 20261207 releases.
begin;
set local lock_timeout='10s';
create table compass_private.kpi_signals (
 id uuid primary key, metric_id text not null references compass_private.metric_definitions(id),
 observed_on date not null, status text not null check(status in ('pending','good','watch','risk')),
 note text not null default '' check(length(note)<=4000), official boolean not null,
 user_id uuid not null references auth.users(id), reporting_scope jsonb,
 entry_id uuid references compass_private.metric_entries(id), recorded_at timestamptz not null default clock_timestamp()
);
create index kpi_signals_asof on compass_private.kpi_signals(metric_id,observed_on,recorded_at);
alter table compass_private.kpi_signals enable row level security;
revoke all on compass_private.kpi_signals from public,anon,authenticated;

create function compass_private.kpi_reporter_scopes(metric_key text,plan_year integer)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(scope order by scope->>'name',scope->>'title'),'[]') from (
 select jsonb_build_object('kind','workplan','userId',m.user_id,'name',compass_private.person_name(m.user_id),
 'workplanId',p.id,'year',p.year,'title',p.title) scope
 from compass_private.workplan_kpi_owners o join compass_private.departmental_priorities p on p.id=o.priority_id
 join compass_private.members m on m.user_id=o.user_id
 where o.metric_id=metric_key and p.active and p.year=plan_year and metric_key=any(p.metric_ids)
 and m.active and m.write_metrics is distinct from false and p.department=any(compass_private.kpi_owner_departments(metric_key,plan_year))
 union
 select jsonb_build_object('kind','action','userId',m.user_id,'name',compass_private.person_name(m.user_id),
 'weeklyUserId',w.user_id,'week',w.week,'priorityId',e->>'id','actionId',t->>'id','title',t->>'title')
 from compass_private.person_weekly_reports w
 cross join lateral jsonb_array_elements(w.submitted->'entries') e
 cross join lateral jsonb_array_elements(e->'tasks') t
 join compass_private.position_assignments a on a.position_id=t->>'owner'
 join compass_private.positions p on p.id=a.position_id and p.active
 join compass_private.members m on m.user_id=a.user_id and m.active and m.write_metrics is distinct from false
 where extract(year from w.week)=plan_year and e->'kpiIds' ? metric_key and nullif(t->>'id','') is not null
 and coalesce(t->>'status','')<>'cancelled'
 ) scopes;
$$;
revoke all on function compass_private.kpi_reporter_scopes(text,integer) from public,anon,authenticated;
create or replace function compass_private.can_report_kpi(metric_key text,plan_year integer default null)
returns boolean language sql stable security definer set search_path='' as $$
 select compass_private.can_manage_kpi(metric_key,plan_year) or exists(select 1 from
 jsonb_array_elements(compass_private.kpi_reporter_scopes(metric_key,coalesce(plan_year,extract(year from now() at time zone 'America/New_York')::integer))) s
 where s->>'userId'=auth.uid()::text);
$$;
alter function compass_private.mvp_access() rename to mvp_access_before_signals;
create function compass_private.mvp_access() returns boolean language sql stable security definer set search_path='' as $$
 select compass_private.mvp_access_before_signals() or exists(
 select 1 from compass_private.members m join compass_private.position_assignments a on a.user_id=m.user_id
 join compass_private.positions p on p.id=a.position_id and p.active
 join compass_private.person_weekly_reports w on extract(year from w.week)=extract(year from now() at time zone 'America/New_York')
 cross join lateral jsonb_array_elements(w.submitted->'entries') e cross join lateral jsonb_array_elements(e->'tasks') t
 where m.user_id=auth.uid() and m.active and t->>'owner'=p.id and coalesce(jsonb_array_length(e->'kpiIds'),0)>0);
$$;
revoke all on function compass_private.mvp_access_before_signals(),compass_private.mvp_access() from public,anon,authenticated;

create function compass_private.kpi_signal_metadata(metric_key text,plan_year integer) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('signals',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'status',s.status,'official',s.official,
 'observedOn',s.observed_on,'recordedAt',s.recorded_at,'note',s.note,'userId',s.user_id,'name',compass_private.person_name(s.user_id),'scope',s.reporting_scope) order by observed_on,recorded_at),'[]') from compass_private.kpi_signals s where s.metric_id=metric_key and extract(year from s.observed_on)=plan_year),
 'signalOwners',(select coalesce(jsonb_agg(distinct jsonb_build_object('userId',m.user_id,'name',compass_private.person_name(m.user_id),'department',d.department)),'[]')
 from compass_private.members m join compass_private.position_assignments a on a.user_id=m.user_id
 join compass_private.positions p on p.id=a.position_id cross join unnest(p.head_departments) d(department)
 where m.active and p.active and p.roles && array['olt','elt'] and d.department=any(p.departments)
 and d.department=any(compass_private.kpi_owner_departments(metric_key,plan_year))),
 'reporters',compass_private.kpi_reporter_scopes(metric_key,plan_year));
$$;
create function compass_private.with_kpi_signals(data jsonb,collection text,plan_year integer) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_set(data,array[collection],(select coalesce(jsonb_agg(m||compass_private.kpi_signal_metadata(m->>'id',plan_year)),'[]') from jsonb_array_elements(data->collection) m));
$$;
revoke all on function compass_private.kpi_signal_metadata(text,integer),compass_private.with_kpi_signals(jsonb,text,integer) from public,anon,authenticated;

alter function public.compass_scorecard_data(date) rename to compass_scorecard_data_before_signals;
create function public.compass_scorecard_data(report_month date) returns jsonb language plpgsql security definer set search_path='' as $$
begin return compass_private.with_kpi_signals(public.compass_scorecard_data_before_signals(report_month),'metrics',extract(year from report_month)::integer); end; $$;
alter function public.compass_scorecard_range(date,date) rename to compass_scorecard_range_before_signals;
create function public.compass_scorecard_range(start_date date,end_date date) returns jsonb language plpgsql security definer set search_path='' as $$
begin return compass_private.with_kpi_signals(public.compass_scorecard_range_before_signals(start_date,end_date),'metrics',extract(year from end_date)::integer); end; $$;
alter function public.compass_metric_context() rename to compass_metric_context_before_signals;
create function public.compass_metric_context() returns jsonb language plpgsql security definer set search_path='' as $$
begin return compass_private.with_kpi_signals(public.compass_metric_context_before_signals(),'metricDefinitions',extract(year from now() at time zone 'America/New_York')::integer); end; $$;
alter function public.compass_kpi_catalog(integer) rename to compass_kpi_catalog_before_signals;
create function public.compass_kpi_catalog(plan_year integer default extract(year from current_date)::integer) returns jsonb language plpgsql security definer set search_path='' as $$
begin return compass_private.with_kpi_signals(public.compass_kpi_catalog_before_signals(plan_year),'metrics',plan_year); end; $$;
revoke all on function public.compass_scorecard_data_before_signals(date),public.compass_scorecard_range_before_signals(date,date),public.compass_metric_context_before_signals(),public.compass_kpi_catalog_before_signals(integer) from public,anon,authenticated;
revoke all on function public.compass_scorecard_data(date),public.compass_scorecard_range(date,date),public.compass_metric_context(),public.compass_kpi_catalog(integer) from public,anon;
grant execute on function public.compass_scorecard_data(date),public.compass_scorecard_range(date,date),public.compass_metric_context(),public.compass_kpi_catalog(integer) to authenticated;

create function public.compass_save_kpi_signal(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare saved compass_private.kpi_signals; key text:=payload->>'metricId'; day date:=(payload->>'observedOn')::date; request_id uuid:=(payload->>'id')::uuid;
begin
 perform compass_private.require_mvp();
 if not compass_private.can_read_metrics() or not compass_private.can_manage_kpi(key,extract(year from day)::integer) then raise exception 'Only an owning department head can set the KPI signal' using errcode='42501'; end if;
 if day is null or day>(now() at time zone 'America/New_York')::date or day<'2026-01-01' or length(trim(coalesce(payload->>'note',''))) not between 1 and 4000 or coalesce(payload->>'status','') not in ('pending','good','watch','risk') then raise exception 'Choose a signal, reporting date, and progress note'; end if;
 perform pg_advisory_xact_lock(hashtextextended('kpi-signal:'||request_id::text,0));
 select * into saved from compass_private.kpi_signals where id=request_id;
 if found then
  if saved.user_id=auth.uid() and saved.metric_id=key and saved.observed_on=day and saved.status=payload->>'status' and saved.note=trim(payload->>'note') then return to_jsonb(saved); end if;
  raise exception 'This signal request has already been used';
 end if;
 insert into compass_private.kpi_signals(id,metric_id,observed_on,status,note,official,user_id)
 values(request_id,key,day,payload->>'status',trim(payload->>'note'),true,auth.uid()) returning * into saved;
 insert into compass_private.admin_events(actor_id,action,subject,after_record) values(auth.uid(),'kpi_signal_recorded',key,to_jsonb(saved));
 return to_jsonb(saved);
end; $$;
revoke all on function public.compass_save_kpi_signal(jsonb) from public,anon;
grant execute on function public.compass_save_kpi_signal(jsonb) to authenticated;

-- Save measured progress and its signal in one transaction.
alter function public.compass_save_metric_entry(jsonb) rename to compass_save_metric_entry_before_signals;
create function public.compass_save_metric_entry(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare saved jsonb; prior compass_private.kpi_signals; after_signal compass_private.kpi_signals; scope jsonb; candidate jsonb;
 official boolean:=compass_private.can_manage_kpi(payload->>'metricId',substring(payload->>'period',1,4)::integer);
begin
 if coalesce(payload->>'signal','') not in ('pending','good','watch','risk') then raise exception 'Choose a progress signal'; end if;
 if not official then
  for candidate in select value from jsonb_array_elements(compass_private.kpi_reporter_scopes(payload->>'metricId',substring(payload->>'period',1,4)::integer)) loop
   if candidate->>'userId'=auth.uid()::text and candidate->>'kind'=payload->'reportingScope'->>'kind'
   and ((candidate->>'kind'='workplan' and candidate->>'workplanId'=payload->'reportingScope'->>'workplanId')
    or (candidate->>'kind'='action' and candidate->>'weeklyUserId'=payload->'reportingScope'->>'weeklyUserId' and candidate->>'week'=payload->'reportingScope'->>'week' and candidate->>'priorityId'=payload->'reportingScope'->>'priorityId' and candidate->>'actionId'=payload->'reportingScope'->>'actionId')) then scope:=candidate;exit;end if;
  end loop;
  if scope is null then raise exception 'Choose an authorized linked workplan or assigned action item' using errcode='42501'; end if;
 end if;
 saved:=public.compass_save_metric_entry_before_signals(payload);
 select * into prior from compass_private.kpi_signals where id=(saved->>'id')::uuid for update;
 if prior.id is not null and not (payload ? 'expectedRevision') then
  if prior.status=payload->>'signal' and prior.reporting_scope is not distinct from scope then return saved; end if;
  raise exception 'This entry already exists; use Correct entry';
 end if;
 insert into compass_private.kpi_signals(id,entry_id,metric_id,observed_on,status,note,official,user_id,reporting_scope)
 values((saved->>'id')::uuid,(saved->>'id')::uuid,saved->>'metric_id',(saved->>'observed_on')::date,payload->>'signal',saved->>'description',true,auth.uid(),scope)
 on conflict(id) do update set observed_on=excluded.observed_on,status=excluded.status,note=excluded.note,official=excluded.official,user_id=excluded.user_id,reporting_scope=excluded.reporting_scope,recorded_at=clock_timestamp() returning * into after_signal;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record) values(auth.uid(),'kpi_signal_recorded',saved->>'metric_id',case when prior.id is not null then to_jsonb(prior) end,to_jsonb(after_signal));
 return saved;
end; $$;
revoke all on function public.compass_save_metric_entry_before_signals(jsonb) from public,anon,authenticated;
revoke all on function public.compass_save_metric_entry(jsonb) from public,anon;
grant execute on function public.compass_save_metric_entry(jsonb) to authenticated;

alter function public.compass_metric_entries(text) rename to compass_metric_entries_before_signals;
create function public.compass_metric_entries(target_department text) returns jsonb language plpgsql security definer set search_path='' as $$
declare data jsonb:=public.compass_metric_entries_before_signals(target_department);
begin return (select coalesce(jsonb_agg(e||jsonb_build_object('signal',s.status,'reportingScope',s.reporting_scope)),'[]') from jsonb_array_elements(data) e left join compass_private.kpi_signals s on s.entry_id=(e->>'id')::uuid);end; $$;
revoke all on function public.compass_metric_entries_before_signals(text) from public,anon,authenticated;
revoke all on function public.compass_metric_entries(text) from public,anon;
grant execute on function public.compass_metric_entries(text) to authenticated;

-- Preserve view-as read-only enforcement.
do $patch$ declare definition text; begin
 select pg_get_functiondef('public.compass_admin_workspace_call(uuid,text,jsonb)'::regprocedure) into definition;
 if position('when ''compass_save_metric_entry''' in definition)=0 then raise exception 'Workspace dispatcher changed; reconcile before applying';end if;
 definition:=replace(definition,'''compass_save_metric_entry'',''compass_save_weekly''','''compass_save_kpi_signal'',''compass_save_metric_entry'',''compass_save_weekly''');
 definition:=replace(definition,'when ''compass_save_metric_entry'' then','when ''compass_save_kpi_signal'' then result:=public.compass_save_kpi_signal(arguments->''payload''); when ''compass_save_metric_entry'' then');
 execute definition;
end; $patch$;


CREATE OR REPLACE FUNCTION public.compass_weekly_context_before_2027(week_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$

declare selected_week date:=date_trunc('week',coalesce(week_date,(now() at time zone 'America/New_York')::date))::date; people jsonb;

begin

 if not compass_private.person_weekly_access(auth.uid()) then raise exception 'Weekly access required' using errcode='42501'; end if;

 perform compass_private.weekly_maintain();

 select coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'title',compass_private.person_name(u.id),

 'positionTitle',p.title,'department',p.department,'departments',compass_private.person_departments(m.user_id),'canEdit',compass_private.person_weekly_access(m.user_id,true),

 'points',case when m.user_id=auth.uid() or compass_private.is_admin() or compass_private.person_roles(auth.uid()) && array['executive'] or compass_private.head_departments() && compass_private.person_departments(m.user_id)

 then 100+(select coalesce(sum(points),0) from compass_private.person_weekly_points where user_id=m.user_id) else null end) order by u.email),'[]') into people

 from compass_private.members m join auth.users u on u.id=m.user_id left join compass_private.profiles pr on pr.user_id=m.user_id

 left join compass_private.positions p on p.id=m.primary_position_id

 where m.active and (compass_private.person_roles(m.user_id) && array['elt','olt','executive'] or m.user_id=auth.uid() or compass_private.head_departments() && compass_private.person_departments(m.user_id));

 return jsonb_build_object('week',selected_week,'userId',auth.uid(),'positionId',auth.uid(),'positionTitle',(select position_title from compass_private.members where user_id=auth.uid()),

 'headDepartments',to_jsonb(compass_private.head_departments()),'people',people,'positions',people,'actionPositions',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title)),'[]') from compass_private.positions where active and position_kind<>'property_manager'),

 'boundaries',(select to_jsonb(b) from compass_private.weekly_boundaries(selected_week) b),

 'objectives',(select coalesce(jsonb_agg(to_jsonb(o) order by sort_order,title),'[]') from compass_private.enterprise_objectives o where active),
 'objectiveHistory',(select coalesce(jsonb_agg(to_jsonb(o) order by period,title),'[]') from compass_private.enterprise_objectives o where not active),

 'departmentalObjectives',(select coalesce(jsonb_agg(to_jsonb(d) order by department,title),'[]') from compass_private.departmental_priorities d where active and year=extract(year from selected_week)),

 'kpis',(select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'scope',m.scope)),'[]') from compass_private.metric_definitions m join compass_private.kpi_annual_plans p on p.metric_id=m.id and p.year=extract(year from selected_week) where m.active),

 'records',(select coalesce(jsonb_agg(jsonb_build_object('userId',r.user_id,'positionId',r.user_id,'revision',r.revision,'submittedRevision',r.submitted_revision,

 'draft',case when r.user_id=auth.uid() or compass_private.is_admin() then r.draft else null end,'submitted',r.submitted,'firstAt',r.first_submitted_at,'lastAt',r.last_submitted_at,'expected',r.expected,'exempt',r.exempt)),'[]') from compass_private.person_weekly_reports r where week=selected_week),

 'events',(select coalesce(jsonb_agg(jsonb_build_object('userId',user_id,'positionId',user_id,'week',week,'points',points,'outcome',outcome)),'[]') from compass_private.person_weekly_points where extract(year from week)=extract(year from selected_week)

 and (user_id=auth.uid() or compass_private.is_admin() or compass_private.person_roles(auth.uid()) && array['executive'] or compass_private.head_departments() && compass_private.person_departments(user_id))));

end; $function$;
create or replace function public.compass_create_workplan(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare target text:='workplan-'||(payload->>'id')::uuid::text; plan_year integer:=(payload->>'year')::integer; chosen text[]; saved compass_private.departmental_priorities; link jsonb;
begin
 perform compass_private.require_mvp();
 if jsonb_typeof(coalesce(payload->'projectLinks','[]')) is distinct from 'array' or jsonb_array_length(coalesce(payload->'projectLinks','[]'))>30 then raise exception 'Use up to 30 project plans'; end if;
 for link in select value from jsonb_array_elements(coalesce(payload->'projectLinks','[]')) loop
  if length(trim(coalesce(link->>'title',''))) not between 1 and 250 or coalesce(link->>'url','') !~ '^https://[^[:space:]]+$' or length(link->>'url')>2000 then raise exception 'Give each project plan a title and an HTTPS link';end if;
 end loop;
 if not compass_private.person_roles(auth.uid()) && array['olt','elt'] then raise exception 'OLT or ELT membership required' using errcode='42501'; end if;
 if target is null or plan_year is null or plan_year not between 2026 and 2100 or length(trim(coalesce(payload->>'title',''))) not between 1 and 1200 then raise exception 'Choose a plan year and enter a workplan priority'; end if;
 if not exists(select 1 from compass_private.departments where name=payload->>'department') then raise exception 'Choose an existing department'; end if;
 if jsonb_typeof(payload->'metricIds') is distinct from 'array' then raise exception 'Choose linked KPIs'; end if;
 chosen:=array(select distinct jsonb_array_elements_text(payload->'metricIds'));
 if exists(select 1 from unnest(chosen) chosen_id where not exists(select 1 from compass_private.metric_definitions d join compass_private.kpi_annual_plans a on a.metric_id=d.id and a.year=plan_year where d.id=chosen_id and d.active)) then raise exception 'Choose active KPIs planned for this year'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target,0));
 select * into saved from compass_private.departmental_priorities where id=target;
 if found then
  if not auth.uid()=any(saved.owner_ids) then raise exception 'This workplan already exists' using errcode='42501'; end if;
  return to_jsonb(saved);
 end if;
 insert into compass_private.departmental_priorities(id,year,title,department,source_file,source_refs,source_content,metric_ids,source_kpis,owner_ids,progress_status,project_links)
 values(target,plan_year,trim(payload->>'title'),payload->>'department','Compass','[]',jsonb_build_object('navigationCaption',left(trim(payload->>'title'),180),'milestones','{}'::jsonb),chosen,
 (select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'sourceLabel',d.name,'existingMetricIds',jsonb_build_array(d.id))),'[]') from compass_private.metric_definitions d where d.id=any(chosen)),array[auth.uid()],'Not Started',coalesce(payload->'projectLinks','[]')) returning * into saved;
 insert into compass_private.admin_events(actor_id,action,subject,after_record) values(auth.uid(),'workplan_created',target,to_jsonb(saved));
 return to_jsonb(saved);
end; $$;
alter table compass_private.kpi_signals owner to postgres;
alter function compass_private.kpi_reporter_scopes(text,integer) owner to postgres;
alter function compass_private.mvp_access() owner to postgres;
alter function compass_private.kpi_signal_metadata(text,integer) owner to postgres;
alter function compass_private.with_kpi_signals(jsonb,text,integer) owner to postgres;
alter function public.compass_scorecard_data(date) owner to postgres;
alter function public.compass_scorecard_range(date,date) owner to postgres;
alter function public.compass_metric_context() owner to postgres;
alter function public.compass_kpi_catalog(integer) owner to postgres;
alter function public.compass_save_kpi_signal(jsonb) owner to postgres;
alter function public.compass_save_metric_entry(jsonb) owner to postgres;
alter function public.compass_metric_entries(text) owner to postgres;

-- A domain remains calculated unless a represented department head records an override.
create table compass_private.scorecard_domain_definitions(name text primary key,legacy_metric_ids text[] not null);

insert into compass_private.scorecard_domain_definitions(name,legacy_metric_ids) values
('Resident Impact',array['resident-services-4','resident-services-2','resident-services-6','resident-services-1','resident-services-3','rs-positive-move-out-rate','resident-services-7']::text[]),
('Financial Health',array['community-relations-8','finance-3','finance-1','finance-parent-noi','finance-4']::text[]),
('Talent Management',array['human-resources-1','human-resources-3','hr-retention-12-month']::text[]),
('Pipeline',array['annual-new-units-acquired-placed','real-estate-development-6','annual-units-under-development','real-estate-development-7']::text[]),
('Portfolio Performance',array['property-management-1','property-management-2','property-management-3','finance-6','finance-7']::text[]),
('Brand Visibility',array['annual-resident-stories','annual-positive-news','community-relations-13']::text[]),
('Revenue',array['property-management-5','real-estate-development-8','community-relations-1','finance-5']::text[]),
('Advocacy',array['annual-policy-engagements','annual-testimonies-op-eds']::text[]),
('Operational Efficiency',array['operations-3','finance-technology-cost-savings']::text[]),
('Enterprise Priorities',array[]::text[]);

create table compass_private.scorecard_domain_signals(
 id uuid primary key,domain text not null references compass_private.scorecard_domain_definitions(name),
 year integer not null check(year between 2026 and 2100),observed_on date not null,
 status text check(status in ('pending','good','watch','risk')),note text not null check(length(note) between 1 and 4000),
 user_id uuid not null references auth.users(id),recorded_at timestamptz not null default clock_timestamp()
);
alter table compass_private.scorecard_domain_definitions enable row level security;
alter table compass_private.scorecard_domain_signals enable row level security;
revoke all on compass_private.scorecard_domain_definitions,compass_private.scorecard_domain_signals from public,anon,authenticated;

create function compass_private.can_signal_domain(domain_key text,plan_year integer) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from compass_private.scorecard_domain_definitions d
 join compass_private.metric_definitions m on m.active and (
 (plan_year=2026 and m.id=any(d.legacy_metric_ids)) or
 (plan_year>2026 and exists(select 1 from compass_private.kpi_method_versions v where v.metric_id=m.id and v.state='published'
 and (v.configuration->>'year')::integer=plan_year and v.configuration->>'domain'=domain_key
 and not exists(select 1 from compass_private.kpi_method_versions newer where newer.metric_id=v.metric_id and newer.state='published' and newer.configuration->>'year'=v.configuration->>'year' and newer.version>v.version))))
 where d.name=domain_key and compass_private.can_manage_kpi(m.id,plan_year));
$$;
create function public.compass_domain_signals(plan_year integer) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not compass_private.can_read_metrics() then raise exception 'Scorecard access required' using errcode='42501';end if;
 return jsonb_build_object('domains',(select jsonb_agg(jsonb_build_object('name',d.name,'canManage',compass_private.can_signal_domain(d.name,plan_year),
 'latestId',(select id from compass_private.scorecard_domain_signals where domain=d.name and year=plan_year order by recorded_at desc,id desc limit 1),
 'signals',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'status',s.status,'observedOn',s.observed_on,'recordedAt',s.recorded_at,'name',compass_private.person_name(s.user_id),'note',s.note) order by observed_on,recorded_at),'[]')
 from compass_private.scorecard_domain_signals s where s.domain=d.name and s.year=plan_year)) order by d.name)
 from compass_private.scorecard_domain_definitions d));
end;$$;
create function public.compass_save_domain_signal(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare domain_key text:=payload->>'domain'; plan_year integer:=(payload->>'year')::integer; day date:=(payload->>'observedOn')::date;
 request_id uuid:=(payload->>'id')::uuid; prior_id uuid; saved compass_private.scorecard_domain_signals;
begin
 if not compass_private.can_read_metrics() or not compass_private.can_signal_domain(domain_key,plan_year) then raise exception 'A head of a department represented in this domain is required' using errcode='42501';end if;
 if day is null or extract(year from day)<>plan_year or day>(now() at time zone 'America/New_York')::date or length(trim(coalesce(payload->>'note',''))) not between 1 and 4000 or (payload->>'status' is not null and payload->>'status' not in ('pending','good','watch','risk')) then raise exception 'Choose a signal, date, and explanation';end if;
 perform pg_advisory_xact_lock(hashtextextended('domain-signal:'||domain_key||plan_year,0));
 select * into saved from compass_private.scorecard_domain_signals where id=request_id;
 if found then
  if saved.user_id=auth.uid() and saved.domain=domain_key and saved.year=plan_year and saved.observed_on=day and saved.status is not distinct from payload->>'status' and saved.note=trim(payload->>'note') then return to_jsonb(saved);end if;
  raise exception 'This request has already been used';
 end if;
 select id into prior_id from compass_private.scorecard_domain_signals where domain=domain_key and year=plan_year order by recorded_at desc,id desc limit 1;
 if prior_id is distinct from (payload->>'expectedId')::uuid then raise exception 'Another department head updated this domain. Refresh before saving.';end if;
 insert into compass_private.scorecard_domain_signals(id,domain,year,observed_on,status,note,user_id)
 values(request_id,domain_key,plan_year,day,payload->>'status',trim(payload->>'note'),auth.uid()) returning * into saved;
 insert into compass_private.admin_events(actor_id,action,subject,after_record) values(auth.uid(),'domain_signal_recorded',domain_key,to_jsonb(saved));
 return to_jsonb(saved);
end;$$;
revoke all on function compass_private.can_signal_domain(text,integer) from public,anon,authenticated;
revoke all on function public.compass_domain_signals(integer),public.compass_save_domain_signal(jsonb) from public,anon;
grant execute on function public.compass_domain_signals(integer),public.compass_save_domain_signal(jsonb) to authenticated;
alter table compass_private.scorecard_domain_definitions owner to postgres;
alter table compass_private.scorecard_domain_signals owner to postgres;
alter function compass_private.can_signal_domain(text,integer) owner to postgres;
alter function public.compass_domain_signals(integer) owner to postgres;
alter function public.compass_save_domain_signal(jsonb) owner to postgres;
do $patch$ declare definition text;begin
 select pg_get_functiondef('public.compass_admin_workspace_call(uuid,text,jsonb)'::regprocedure) into definition;
 if position('when ''compass_save_kpi_signal''' in definition)=0 then raise exception 'Signal dispatcher missing';end if;
 definition:=replace(definition,'''compass_save_kpi_signal'',''compass_save_metric_entry''','''compass_save_domain_signal'',''compass_save_kpi_signal'',''compass_save_metric_entry''');
 definition:=replace(definition,'''compass_metric_context'',''compass_metric_entries''','''compass_domain_signals'',''compass_metric_context'',''compass_metric_entries''');
 definition:=replace(definition,'when ''compass_save_kpi_signal'' then','when ''compass_save_domain_signal'' then result:=public.compass_save_domain_signal(arguments->''payload''); when ''compass_domain_signals'' then result:=public.compass_domain_signals((arguments->>''plan_year'')::integer); when ''compass_save_kpi_signal'' then');
 execute definition;
end;$patch$;


insert into compass_private.releases(version) values('20261208_owner_signals');
notify pgrst,'reload schema';
commit;
