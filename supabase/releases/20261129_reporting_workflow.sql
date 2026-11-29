begin;
set local lock_timeout='10s';

create table compass_private.reporting_time_policies (
 effective_week date primary key check(extract(isodow from effective_week)=1),
 timezone text not null default 'America/New_York', deadline_offset integer not null default -3 check(deadline_offset between -7 and -1),
 deadline_time time not null default '17:00', grace_offset integer not null default 0 check(grace_offset between 0 and 6),
 grace_time time not null default '09:00', revision integer not null default 1,
 updated_by uuid references auth.users(id), updated_at timestamptz not null default now()
);
insert into compass_private.reporting_time_policies(effective_week) values('2025-12-29');
create or replace function compass_private.weekly_boundaries(week_date date)
returns table(opens_at timestamptz,deadline_at timestamptz,grace_at timestamptz)
language sql stable security definer set search_path='' as $$
 select (week_date-7)::timestamp at time zone p.timezone,
 (week_date+p.deadline_offset+p.deadline_time) at time zone p.timezone,
 (week_date+p.grace_offset+p.grace_time) at time zone p.timezone
 from compass_private.reporting_time_policies p where effective_week<=week_date order by effective_week desc limit 1;
$$;

create table compass_private.reporting_alerts (
 id uuid primary key, title text not null check(length(trim(title)) between 1 and 250),
 audience text not null check(audience in ('people','everyone')), recipient_ids uuid[] not null default '{}',
 destination text not null check(destination in ('baseline','progress','actions')),
 metric_id text references compass_private.metric_definitions(id),
 starts_on date not null, local_time time not null default '09:00', timezone text not null default 'America/New_York',
 recurrence text not null default 'once' check(recurrence in ('once','weekly','monthly','quarterly','yearly')),
 ends_on date, reporting_offset integer not null default 0 check(reporting_offset between -12 and 0),
 active boolean not null default true, revision integer not null default 1,
 updated_by uuid not null references auth.users(id), updated_at timestamptz not null default now(),
 check(ends_on is null or ends_on>=starts_on), check(destination='actions' or metric_id is not null),
 check(audience='everyone' or cardinality(recipient_ids)>0)
);
create table compass_private.reporting_alert_completions (
 alert_id uuid not null references compass_private.reporting_alerts(id),user_id uuid not null references auth.users(id),
 occurrence_on date not null, completed_at timestamptz not null default now(),primary key(alert_id,user_id,occurrence_on)
);
create table compass_private.kpi_baselines (
 metric_id text not null references compass_private.metric_definitions(id), effective_on date not null,
 value numeric not null check(value::text not in ('NaN','Infinity','-Infinity')),note text not null default '' check(length(note)<=2000),
 revision integer not null default 1,updated_by uuid not null references auth.users(id),updated_at timestamptz not null default now(),
 primary key(metric_id,effective_on)
);
create table compass_private.weekly_action_progress (
 user_id uuid not null,week date not null,priority_id text not null,task_id text not null,
 status text not null check(status in ('open','in_progress','complete','blocked','cancelled')),
 note text not null default '' check(length(note)<=2000),revision integer not null default 1,
 updated_by uuid not null references auth.users(id),updated_at timestamptz not null default now(),
 primary key(user_id,week,priority_id,task_id),foreign key(user_id,week) references compass_private.person_weekly_reports(user_id,week)
);
do $$ declare name text; begin
 foreach name in array array['reporting_time_policies','reporting_alerts','reporting_alert_completions','kpi_baselines','weekly_action_progress'] loop
 execute format('alter table compass_private.%I enable row level security',name);
 execute format('revoke all on compass_private.%I from public,anon,authenticated',name);
 end loop;
end $$;

create function compass_private.alert_occurrence(a compass_private.reporting_alerts,stamp timestamptz) returns date
language plpgsql stable set search_path='' as $$
declare local_today date:=(stamp at time zone a.timezone)::date; occurrence date; months_step integer; steps integer; month_start date;
begin
 if not a.active or local_today<a.starts_on or (a.ends_on is not null and local_today>a.ends_on) then return null; end if;
 if a.recurrence='once' then occurrence:=a.starts_on;
 elsif a.recurrence='weekly' then occurrence:=a.starts_on+((local_today-a.starts_on)/7)*7;
 else
  months_step:=case a.recurrence when 'quarterly' then 3 when 'yearly' then 12 else 1 end;
  steps:=((extract(year from local_today)::integer-extract(year from a.starts_on)::integer)*12+extract(month from local_today)::integer-extract(month from a.starts_on)::integer)/months_step;
  month_start:=(date_trunc('month',a.starts_on)+make_interval(months=>steps*months_step))::date;
  occurrence:=month_start+least(extract(day from a.starts_on)::integer,extract(day from month_start+interval '1 month - 1 day')::integer)-1;
  if occurrence>local_today or (occurrence=local_today and (occurrence+a.local_time) at time zone a.timezone>stamp) then
   month_start:=(month_start-make_interval(months=>months_step))::date;
   occurrence:=month_start+least(extract(day from a.starts_on)::integer,extract(day from month_start+interval '1 month - 1 day')::integer)-1;
  end if;
 end if;
 if (occurrence+a.local_time) at time zone a.timezone>stamp then
  if a.recurrence='weekly' then occurrence:=occurrence-7; else return null; end if;
 end if;
 return case when occurrence>=a.starts_on then occurrence else null end;
end; $$;

create function compass_private.apply_action_progress(document jsonb,person uuid,report_week date,submitted_at timestamptz) returns jsonb
language sql stable security definer set search_path='' as $$
 select case when document is null or jsonb_typeof(document)<>'object' then document else jsonb_set(document,'{entries}',coalesce((select jsonb_agg(
 e||jsonb_build_object('tasks',coalesce((select jsonb_agg(t||case when p.updated_at>=submitted_at then jsonb_build_object('status',p.status,'progressNote',p.note,'progressRevision',p.revision,'progressUpdatedAt',p.updated_at) else '{}'::jsonb end order by task_order)
 from jsonb_array_elements(coalesce(e->'tasks','[]')) with ordinality task(t,task_order)
 left join compass_private.weekly_action_progress p on p.user_id=person and p.week=report_week and p.priority_id=e->>'id' and p.task_id=t->>'id'),'[]')) order by priority_order)
 from jsonb_array_elements(coalesce(document->'entries','[]')) with ordinality priority(e,priority_order)),'[]')) end;
$$;

alter function public.compass_weekly_context(date) rename to compass_weekly_context_before_workflow;
revoke all on function public.compass_weekly_context_before_workflow(date) from public,anon,authenticated;
create function public.compass_weekly_context(week_date date default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare selected date:=coalesce(week_date,date_trunc('week',now() at time zone 'America/New_York')::date+7);data jsonb;
begin
 data:=public.compass_weekly_context_before_workflow(selected);
 return data||jsonb_build_object('serverNow',clock_timestamp(),'records',(select coalesce(jsonb_agg(e||jsonb_build_object(
 'submitted',compass_private.apply_action_progress(e->'submitted',(e->>'userId')::uuid,(data->>'week')::date,(e->>'lastAt')::timestamptz),
 'draft',compass_private.apply_action_progress(e->'draft',(e->>'userId')::uuid,(data->>'week')::date,(e->>'lastAt')::timestamptz))),'[]') from jsonb_array_elements(data->'records') e));
end; $$;

create function public.compass_attention_context() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform compass_private.require_mvp();
 return jsonb_build_object('serverNow',clock_timestamp(),'alerts',(select coalesce(jsonb_agg(jsonb_build_object(
 'id',a.id,'title',a.title,'destination',a.destination,'metricId',a.metric_id,'occurrenceOn',o.occurrence_date,
 'reportingMonth',to_char(o.occurrence_date+make_interval(months=>a.reporting_offset),'YYYY-MM')) order by o.occurrence_date,a.title),'[]')
 from compass_private.reporting_alerts a cross join lateral (select compass_private.alert_occurrence(a,now()) as occurrence_date) o
 where o.occurrence_date is not null and (a.audience='everyone' or auth.uid()=any(a.recipient_ids))
 and not exists(select 1 from compass_private.reporting_alert_completions c where c.alert_id=a.id and c.user_id=auth.uid() and c.occurrence_on=o.occurrence_date)),
 'actions',(select coalesce(jsonb_agg(jsonb_build_object('userId',r.user_id,'week',r.week,'priorityId',e->>'id','taskId',t->>'id',
 'priorityTitle',e->>'title','title',t->>'title','due',t->>'due','status',case when p.updated_at>=r.last_submitted_at then p.status else t->>'status' end,
 'note',case when p.updated_at>=r.last_submitted_at then p.note else '' end,'revision',coalesce(p.revision,0),'reportRevision',r.submitted_revision,
 'kpiIds',coalesce(e->'kpiIds','[]')) order by r.week desc,e->>'title',t->>'title'),'[]')
 from compass_private.person_weekly_reports r cross join lateral jsonb_array_elements(r.submitted->'entries') e
 cross join lateral jsonb_array_elements(e->'tasks') t
 left join compass_private.weekly_action_progress p on p.user_id=r.user_id and p.week=r.week and p.priority_id=e->>'id' and p.task_id=t->>'id'
 where compass_private.person_weekly_access(auth.uid()) and (r.user_id=auth.uid() or exists(select 1 from compass_private.position_assignments a join compass_private.positions pos on pos.id=a.position_id and pos.active where a.user_id=auth.uid() and a.position_id=t->>'owner'))));
end; $$;

create function public.compass_complete_alert(payload jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare a compass_private.reporting_alerts; occurrence date;
begin
 perform compass_private.require_mvp();
 select * into a from compass_private.reporting_alerts where id=(payload->>'id')::uuid;
 occurrence:=compass_private.alert_occurrence(a,now());
 if a.id is null or occurrence is null or occurrence is distinct from (payload->>'occurrenceOn')::date or not(a.audience='everyone' or auth.uid()=any(a.recipient_ids)) then raise exception 'This reminder is no longer available' using errcode='42501'; end if;
 insert into compass_private.reporting_alert_completions(alert_id,user_id,occurrence_on) values(a.id,auth.uid(),occurrence) on conflict do nothing;
end; $$;

create function public.compass_save_action_progress(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r compass_private.person_weekly_reports; prior compass_private.weekly_action_progress; saved compass_private.weekly_action_progress; task jsonb;
begin
 perform compass_private.require_mvp();
 if not compass_private.person_weekly_access(auth.uid(),true) then raise exception 'Weekly reporting access required' using errcode='42501'; end if;
 select * into r from compass_private.person_weekly_reports where user_id=(payload->>'userId')::uuid and week=(payload->>'week')::date for update;
 select t into task from jsonb_array_elements(r.submitted->'entries') e cross join lateral jsonb_array_elements(e->'tasks') t where e->>'id'=payload->>'priorityId' and t->>'id'=payload->>'taskId';
 if task is null or not(r.user_id=auth.uid() or compass_private.is_admin() or exists(select 1 from compass_private.position_assignments a join compass_private.positions p on p.id=a.position_id and p.active where a.user_id=auth.uid() and a.position_id=task->>'owner')) then raise exception 'This action item is not assigned to you' using errcode='42501'; end if;
 if r.submitted_revision is distinct from (payload->>'reportRevision')::integer then raise exception 'The submitted priority changed. Reopen the action item before saving.'; end if;
 select * into prior from compass_private.weekly_action_progress where user_id=r.user_id and week=r.week and priority_id=payload->>'priorityId' and task_id=payload->>'taskId';
 if coalesce(prior.revision,0) is distinct from (payload->>'revision')::integer then raise exception 'This action item changed. Reopen it before saving.'; end if;
 insert into compass_private.weekly_action_progress(user_id,week,priority_id,task_id,status,note,updated_by)
 values(r.user_id,r.week,payload->>'priorityId',payload->>'taskId',payload->>'status',coalesce(payload->>'note',''),auth.uid())
 on conflict(user_id,week,priority_id,task_id) do update set status=excluded.status,note=excluded.note,revision=weekly_action_progress.revision+1,updated_by=auth.uid(),updated_at=clock_timestamp() returning * into saved;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record) values(auth.uid(),'action_progress_saved',r.user_id||'/'||r.week||'/'||saved.task_id,to_jsonb(prior),to_jsonb(saved));
 return to_jsonb(saved);
end; $$;

create function public.compass_baseline_context(metric_key text) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if not compass_private.can_read_metrics() then raise exception 'KPI access required' using errcode='42501'; end if;
 return jsonb_build_object('baselines',(select coalesce(jsonb_agg(to_jsonb(b) order by effective_on desc),'[]') from compass_private.kpi_baselines b where metric_id=metric_key),
 'canWrite',exists(select 1 from compass_private.departments d where compass_private.can_access_metric(metric_key,d.name,true)));
end; $$;
create function public.compass_save_baseline(payload jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare key text:=payload->>'metricId'; day date:=(payload->>'date')::date; prior compass_private.kpi_baselines; saved compass_private.kpi_baselines;
begin
 perform compass_private.require_mvp();
 if not exists(select 1 from compass_private.departments d where compass_private.can_access_metric(key,d.name,true)) then raise exception 'KPI reporting access required. Contact Compass admin.' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('compass-baseline-'||key||day::text,0));
 select * into prior from compass_private.kpi_baselines where metric_id=key and effective_on=day;
 if coalesce(prior.revision,0) is distinct from (payload->>'expectedRevision')::integer then raise exception 'The baseline changed. Reopen it before saving.'; end if;
 insert into compass_private.kpi_baselines(metric_id,effective_on,value,note,updated_by) values(key,day,(payload->>'value')::numeric,coalesce(payload->>'note',''),auth.uid())
 on conflict(metric_id,effective_on) do update set value=excluded.value,note=excluded.note,revision=kpi_baselines.revision+1,updated_by=auth.uid(),updated_at=clock_timestamp() returning * into saved;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record) values(auth.uid(),'baseline_saved',key,to_jsonb(prior),to_jsonb(saved));
end; $$;

create function public.compass_admin_reporting_controls() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 return jsonb_build_object('serverNow',clock_timestamp(),'policies',(select jsonb_agg(to_jsonb(p) order by effective_week desc) from compass_private.reporting_time_policies p),
 'alerts',(select coalesce(jsonb_agg(to_jsonb(a) order by active desc,title),'[]') from compass_private.reporting_alerts a),
 'scheduler',(select jsonb_build_object('active',j.active,'schedule',j.schedule,'lastStatus',(select status from cron.job_run_details where jobid=j.jobid order by start_time desc limit 1),'lastRun',(select start_time from cron.job_run_details where jobid=j.jobid order by start_time desc limit 1)) from cron.job j where jobname='compass-weekly-points-evaluation'));
end; $$;
create function public.compass_admin_save_reporting_controls(payload jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare prior jsonb; saved jsonb; target uuid; effective date; timezone_name text:=payload->>'timezone';
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 if not exists(select 1 from pg_timezone_names where name=timezone_name) then raise exception 'Choose a valid timezone'; end if;
 if payload->>'kind'='policy' then
  effective:=(payload->>'effective_week')::date;
  if effective is null or extract(isodow from effective)<>1 or ((effective+(payload->>'deadline_offset')::integer+(payload->>'deadline_time')::time) at time zone timezone_name)<=clock_timestamp() then raise exception 'Choose a future week whose submission deadline has not passed'; end if;
  perform pg_advisory_xact_lock(hashtextextended('compass-reporting-policy-'||effective,0));
  select to_jsonb(p) into prior from compass_private.reporting_time_policies p where effective_week=effective;
  if coalesce((prior->>'revision')::integer,0) is distinct from (payload->>'expectedRevision')::integer then raise exception 'This timing policy changed. Reopen it before saving.'; end if;
  insert into compass_private.reporting_time_policies(effective_week,timezone,deadline_offset,deadline_time,grace_offset,grace_time,updated_by)
  values(effective,timezone_name,(payload->>'deadline_offset')::integer,(payload->>'deadline_time')::time,(payload->>'grace_offset')::integer,(payload->>'grace_time')::time,auth.uid())
  on conflict(effective_week) do update set timezone=excluded.timezone,deadline_offset=excluded.deadline_offset,deadline_time=excluded.deadline_time,grace_offset=excluded.grace_offset,grace_time=excluded.grace_time,revision=reporting_time_policies.revision+1,updated_by=auth.uid(),updated_at=clock_timestamp();
  select to_jsonb(p) into saved from compass_private.reporting_time_policies p where effective_week=effective;
 elsif payload->>'kind'='alert' then
  target:=(payload->>'id')::uuid;
  if target is null then raise exception 'Reminder identifier required'; end if;
  perform pg_advisory_xact_lock(hashtextextended('compass-alert-'||target,0));
  select to_jsonb(a) into prior from compass_private.reporting_alerts a where id=target;
  if coalesce((prior->>'revision')::integer,0) is distinct from (payload->>'expectedRevision')::integer then raise exception 'This reminder changed. Reopen it before saving.'; end if;
  if exists(select 1 from jsonb_array_elements_text(payload->'recipient_ids') person where not exists(select 1 from compass_private.members m where m.user_id=person::uuid and m.active)) then raise exception 'Choose active recipients'; end if;
  insert into compass_private.reporting_alerts(id,title,audience,recipient_ids,destination,metric_id,starts_on,local_time,timezone,recurrence,ends_on,reporting_offset,active,updated_by)
  values(target,trim(payload->>'title'),payload->>'audience',array(select jsonb_array_elements_text(payload->'recipient_ids'))::uuid[],payload->>'destination',nullif(payload->>'metric_id',''),(payload->>'starts_on')::date,(payload->>'local_time')::time,timezone_name,payload->>'recurrence',nullif(payload->>'ends_on','')::date,(payload->>'reporting_offset')::integer,coalesce((payload->>'active')::boolean,true),auth.uid())
  on conflict(id) do update set title=excluded.title,audience=excluded.audience,recipient_ids=excluded.recipient_ids,destination=excluded.destination,metric_id=excluded.metric_id,starts_on=excluded.starts_on,local_time=excluded.local_time,timezone=excluded.timezone,recurrence=excluded.recurrence,ends_on=excluded.ends_on,reporting_offset=excluded.reporting_offset,active=excluded.active,revision=reporting_alerts.revision+1,updated_by=auth.uid(),updated_at=clock_timestamp();
  select to_jsonb(a) into saved from compass_private.reporting_alerts a where id=target;
 else raise exception 'Unknown reporting setting'; end if;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record) values(auth.uid(),'reporting_'||(payload->>'kind')||'_saved',coalesce(target::text,effective::text),prior,saved);
end; $$;

alter function public.compass_kpi_catalog(integer) rename to compass_kpi_catalog_before_workflow;
revoke all on function public.compass_kpi_catalog_before_workflow(integer) from public,anon,authenticated;
create function public.compass_kpi_catalog(plan_year integer default extract(year from now())::integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare data jsonb:=public.compass_kpi_catalog_before_workflow(plan_year);
begin
 return data||jsonb_build_object('metrics',(select coalesce(jsonb_agg(m||jsonb_build_object('baselines',(select coalesce(jsonb_agg(jsonb_build_object('date',effective_on,'value',value,'label','Reported baseline','note',note,'revision',revision) order by effective_on),'[]') from compass_private.kpi_baselines where metric_id=m->>'id'))),'[]') from jsonb_array_elements(data->'metrics') m));
end; $$;

alter function public.compass_metric_context() rename to compass_metric_context_before_workflow;
revoke all on function public.compass_metric_context_before_workflow() from public,anon,authenticated;
create function public.compass_metric_context() returns jsonb
language plpgsql security definer set search_path='' as $$
declare data jsonb:=public.compass_metric_context_before_workflow();
begin
 return data||jsonb_build_object('metricDefinitions',(select coalesce(jsonb_agg(m||jsonb_build_object('baselines',(select coalesce(jsonb_agg(jsonb_build_object('date',effective_on,'value',value,'label','Reported baseline','note',note) order by effective_on),'[]') from compass_private.kpi_baselines where metric_id=m->>'id'))),'[]') from jsonb_array_elements(data->'metricDefinitions') m));
end; $$;

create function public.compass_scorecard_range(start_date date,end_date date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare data jsonb; catalog jsonb; metrics jsonb:='[]';goals jsonb:='[]';report_year integer;
begin
 if not compass_private.can_read_metrics() then raise exception 'Scorecard access required' using errcode='42501'; end if;
 if start_date is null or end_date is null or start_date>end_date or start_date<'2026-01-01' or end_date>'2100-12-31' then raise exception 'Choose a valid reporting date range'; end if;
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
 'weeklyUserId',e.weekly_user_id,'weeklyWeek',e.weekly_week,'propertyId',e.property_id,'regionId',e.region_id,'recordedAt',e.created_at,'methodVersionId',e.method_version_id,'inputValues',e.input_values) order by e.observed_on,e.created_at,e.id),'[]')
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
end; $$;

do $dispatch$
declare definition text;
begin
 select pg_get_functiondef('public.compass_admin_workspace_call(uuid,text,jsonb)'::regprocedure) into definition;
 definition:=replace(definition,'''compass_save_elt_workspace''','''compass_save_elt_workspace'',''compass_save_action_progress'',''compass_save_baseline'',''compass_complete_alert''');
 -- Replacement above affects only the two operation lists, not the CASE label with its trailing THEN.
 definition:=replace(definition,'when ''compass_save_elt_workspace'',''compass_save_action_progress'',''compass_save_baseline'',''compass_complete_alert'' then','when ''compass_save_elt_workspace'' then');
 definition:=replace(definition,'''compass_elt_workspace'',''compass_kpi_catalog''','''compass_elt_workspace'',''compass_attention_context'',''compass_baseline_context'',''compass_scorecard_range'',''compass_kpi_catalog''');
 definition:=replace(definition,'case operation','case operation
  when ''compass_attention_context'' then result:=public.compass_attention_context();
  when ''compass_baseline_context'' then result:=public.compass_baseline_context(arguments->>''metric_key'');
  when ''compass_scorecard_range'' then result:=public.compass_scorecard_range((arguments->>''start_date'')::date,(arguments->>''end_date'')::date);
  when ''compass_save_action_progress'' then result:=public.compass_save_action_progress(arguments->''payload'');
  when ''compass_save_baseline'' then perform public.compass_save_baseline(arguments->''payload'');result:=''{}'';
  when ''compass_complete_alert'' then perform public.compass_complete_alert(arguments->''payload'');result:=''{}'';');
 execute definition;
end; $dispatch$;
revoke all on function compass_private.alert_occurrence(compass_private.reporting_alerts,timestamptz),compass_private.apply_action_progress(jsonb,uuid,date,timestamptz) from public,anon,authenticated;
revoke all on function public.compass_metric_context(),public.compass_weekly_context(date),public.compass_kpi_catalog(integer),public.compass_attention_context(),public.compass_complete_alert(jsonb),public.compass_save_action_progress(jsonb),public.compass_baseline_context(text),public.compass_save_baseline(jsonb),public.compass_admin_reporting_controls(),public.compass_admin_save_reporting_controls(jsonb),public.compass_scorecard_range(date,date) from public,anon;
grant execute on function public.compass_metric_context(),public.compass_weekly_context(date),public.compass_kpi_catalog(integer),public.compass_attention_context(),public.compass_complete_alert(jsonb),public.compass_save_action_progress(jsonb),public.compass_baseline_context(text),public.compass_save_baseline(jsonb),public.compass_admin_reporting_controls(),public.compass_admin_save_reporting_controls(jsonb),public.compass_scorecard_range(date,date) to authenticated;
insert into compass_private.releases(version) values('20261129_reporting_workflow');
notify pgrst,'reload schema';
commit;
