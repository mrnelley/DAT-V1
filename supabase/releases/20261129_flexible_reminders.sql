begin;
set local lock_timeout='10s';

-- Preserve existing reminder schedules, completions and audit history.
alter table compass_private.reporting_alerts
 add column message text not null default '' check(length(message)<=4000),
 add column page_key text,
 add column action_scope text not null default 'all' check(action_scope in ('all','selected')),
 add column action_refs jsonb not null default '[]' check(jsonb_typeof(action_refs)='array');
do $$ declare constraint_name text; begin
 for constraint_name in select conname from pg_constraint where conrelid='compass_private.reporting_alerts'::regclass and contype='c'
 and (pg_get_constraintdef(oid) like '%audience%' or pg_get_constraintdef(oid) like '%destination%') loop
 execute format('alter table compass_private.reporting_alerts drop constraint %I',constraint_name);
 end loop;
end; $$;
alter table compass_private.reporting_alerts
 add constraint reporting_alert_audience check(audience in ('people','everyone','elt','olt')),
 add constraint reporting_alert_recipients check(audience<>'people' or cardinality(recipient_ids)>0),
 add constraint reporting_alert_destination check(destination in ('note','page','baseline','progress','actions')),
 add constraint reporting_alert_metric check(destination not in ('baseline','progress') or metric_id is not null),
 add constraint reporting_alert_page check(destination<>'page' or (page_key is not null and page_key in ('leadership','weekly','annual','strategic','profile','learn','admin'))),
 add constraint reporting_alert_actions check(action_scope='all' or (destination='actions' and jsonb_array_length(action_refs)>0));

create function compass_private.reminder_recipient(audience text,recipients uuid[],person uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from compass_private.members m where m.user_id=person and m.active and
 case audience when 'everyone' then true when 'people' then person=any(recipients)
 when 'elt' then compass_private.person_roles(person) && array['elt','executive']
 when 'olt' then 'olt'=any(compass_private.person_roles(person)) else false end);
$$;

-- Action choices and saved selections use the same recipient rule as the inbox.
create function compass_private.reminder_action_choices(audience text,recipients uuid[]) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('userId',r.user_id,'week',r.week,'priorityId',e->>'id','taskId',t->>'id',
 'title',t->>'title','priorityTitle',e->>'title','recipientIds',people.ids) order by r.week desc,e->>'title',t->>'title'),'[]')
 from compass_private.person_weekly_reports r cross join lateral jsonb_array_elements(r.submitted->'entries') e
 cross join lateral jsonb_array_elements(e->'tasks') t
 cross join lateral (select array_agg(m.user_id) ids from compass_private.members m
 where compass_private.reminder_recipient(audience,recipients,m.user_id) and compass_private.person_weekly_access(m.user_id)
 and (r.user_id=m.user_id or exists(select 1 from compass_private.position_assignments a join compass_private.positions p on p.id=a.position_id and p.active where a.user_id=m.user_id and a.position_id=t->>'owner'))) people
 where cardinality(people.ids)>0;
$$;
create function public.compass_admin_reminder_action_choices(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 return compass_private.reminder_action_choices(payload->>'audience',array(select jsonb_array_elements_text(payload->'recipient_ids'))::uuid[]);
end; $$;

create or replace function public.compass_attention_context() returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 perform compass_private.require_mvp();
 result:=jsonb_build_object('serverNow',clock_timestamp(),'alerts',(select coalesce(jsonb_agg(jsonb_build_object(
 'id',a.id,'title',a.title,'message',a.message,'pageKey',a.page_key,'actionScope',a.action_scope,'actionRefs',a.action_refs,'destination',a.destination,'metricId',a.metric_id,'occurrenceOn',o.occurrence_date,
 'reportingMonth',to_char(o.occurrence_date+make_interval(months=>a.reporting_offset),'YYYY-MM')) order by o.occurrence_date,a.title),'[]')
 from compass_private.reporting_alerts a cross join lateral (select compass_private.alert_occurrence(a,now()) as occurrence_date) o
 where o.occurrence_date is not null and compass_private.reminder_recipient(a.audience,a.recipient_ids,auth.uid())
 and not exists(select 1 from compass_private.reporting_alert_completions c where c.alert_id=a.id and c.user_id=auth.uid() and c.occurrence_on=o.occurrence_date)),
 'actions',(select coalesce(jsonb_agg(jsonb_build_object('userId',r.user_id,'week',r.week,'priorityId',e->>'id','taskId',t->>'id',
 'priorityTitle',e->>'title','title',t->>'title','due',t->>'due','status',case when p.updated_at>=r.last_submitted_at then p.status else t->>'status' end,
 'note',case when p.updated_at>=r.last_submitted_at then p.note else '' end,'revision',coalesce(p.revision,0),'reportRevision',r.submitted_revision,
 'kpiIds',coalesce(e->'kpiIds','[]')) order by r.week desc,e->>'title',t->>'title'),'[]')
 from compass_private.person_weekly_reports r cross join lateral jsonb_array_elements(r.submitted->'entries') e
 cross join lateral jsonb_array_elements(e->'tasks') t
 left join compass_private.weekly_action_progress p on p.user_id=r.user_id and p.week=r.week and p.priority_id=e->>'id' and p.task_id=t->>'id'
 where compass_private.person_weekly_access(auth.uid()) and (r.user_id=auth.uid() or exists(select 1 from compass_private.position_assignments a join compass_private.positions pos on pos.id=a.position_id and pos.active where a.user_id=auth.uid() and a.position_id=t->>'owner'))));
 -- Do not expose references to other recipients' action items.
 return jsonb_set(result,'{alerts}',(select coalesce(jsonb_agg(alert||jsonb_build_object('actionRefs',
 (select coalesce(jsonb_agg(ref),'[]') from jsonb_array_elements(alert->'actionRefs') ref where exists(
 select 1 from jsonb_array_elements(result->'actions') item where item->>'userId'=ref->>'userId' and item->>'week'=ref->>'week'
 and item->>'priorityId'=ref->>'priorityId' and item->>'taskId'=ref->>'taskId')))),'[]') from jsonb_array_elements(result->'alerts') alert));
end; $$;

create or replace function public.compass_complete_alert(payload jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare a compass_private.reporting_alerts; occurrence date;
begin
 perform compass_private.require_mvp();
 select * into a from compass_private.reporting_alerts where id=(payload->>'id')::uuid;
 occurrence:=compass_private.alert_occurrence(a,now());
 if a.id is null or occurrence is null or occurrence is distinct from (payload->>'occurrenceOn')::date or not compass_private.reminder_recipient(a.audience,a.recipient_ids,auth.uid()) then raise exception 'This reminder is no longer available' using errcode='42501'; end if;
 insert into compass_private.reporting_alert_completions(alert_id,user_id,occurrence_on) values(a.id,auth.uid(),occurrence) on conflict do nothing;
end; $$;

create or replace function public.compass_admin_save_reporting_controls(payload jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare choices jsonb; prior jsonb; saved jsonb; target uuid; effective date; timezone_name text:=payload->>'timezone';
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
  if coalesce(payload->>'action_scope','all')='selected' then
   choices:=compass_private.reminder_action_choices(payload->>'audience',array(select jsonb_array_elements_text(payload->'recipient_ids'))::uuid[]);
   if jsonb_typeof(payload->'action_refs') is distinct from 'array' then raise exception 'Choose action items for these recipients'; end if;
   if exists(select 1 from jsonb_array_elements(payload->'action_refs') ref where not exists(
    select 1 from jsonb_array_elements(choices) item where item->>'userId'=ref->>'userId' and item->>'week'=ref->>'week'
    and item->>'priorityId'=ref->>'priorityId' and item->>'taskId'=ref->>'taskId')) then
    raise exception 'An action item is no longer available to these recipients. Reopen the reminder and choose again.';
   end if;
  end if;
  insert into compass_private.reporting_alerts(id,message,page_key,action_scope,action_refs,title,audience,recipient_ids,destination,metric_id,starts_on,local_time,timezone,recurrence,ends_on,reporting_offset,active,updated_by)
  values(target,coalesce(payload->>'message',''),nullif(payload->>'page_key',''),coalesce(payload->>'action_scope','all'),coalesce(payload->'action_refs','[]'),trim(payload->>'title'),payload->>'audience',array(select jsonb_array_elements_text(payload->'recipient_ids'))::uuid[],payload->>'destination',nullif(payload->>'metric_id',''),(payload->>'starts_on')::date,(payload->>'local_time')::time,timezone_name,payload->>'recurrence',nullif(payload->>'ends_on','')::date,(payload->>'reporting_offset')::integer,coalesce((payload->>'active')::boolean,true),auth.uid())
  on conflict(id) do update set message=excluded.message,page_key=excluded.page_key,action_scope=excluded.action_scope,action_refs=excluded.action_refs,title=excluded.title,audience=excluded.audience,recipient_ids=excluded.recipient_ids,destination=excluded.destination,metric_id=excluded.metric_id,starts_on=excluded.starts_on,local_time=excluded.local_time,timezone=excluded.timezone,recurrence=excluded.recurrence,ends_on=excluded.ends_on,reporting_offset=excluded.reporting_offset,active=excluded.active,revision=reporting_alerts.revision+1,updated_by=auth.uid(),updated_at=clock_timestamp();
  select to_jsonb(a) into saved from compass_private.reporting_alerts a where id=target;
 else raise exception 'Unknown reporting setting'; end if;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record) values(auth.uid(),'reporting_'||(payload->>'kind')||'_saved',coalesce(target::text,effective::text),prior,saved);
end; $$;

revoke all on function compass_private.reminder_recipient(text,uuid[],uuid),compass_private.reminder_action_choices(text,uuid[]) from public,anon,authenticated;
revoke all on function public.compass_admin_reminder_action_choices(jsonb) from public,anon;
grant execute on function public.compass_admin_reminder_action_choices(jsonb) to authenticated;
insert into compass_private.releases(version) values('20261129_flexible_reminders');
notify pgrst,'reload schema';
commit;
