-- Weekly OLT agenda. Source weekly actions remain attached to their original reports.
begin;
set local lock_timeout='10s';
create table compass_private.meeting_agendas (
 week date primary key check(extract(isodow from week)=1), content jsonb not null default '{}',
 revision integer not null default 1, updated_at timestamptz not null default clock_timestamp(), updated_by uuid not null references auth.users(id)
);
create table compass_private.meeting_ratings (
 week date not null check(extract(isodow from week)=1), user_id uuid not null references auth.users(id),
 rating integer not null check(rating between 1 and 10), updated_at timestamptz not null default clock_timestamp(), primary key(week,user_id)
);
create table compass_private.meeting_actions (
 id uuid primary key, week date not null check(extract(isodow from week)=1), title text not null check(length(trim(title)) between 1 and 250),
 owner text not null references compass_private.positions(id), due date not null,
 status text not null check(status in ('open','in_progress','complete','blocked','cancelled')),
 note text not null default '' check(length(note)<=2000),revision integer not null default 1,
 created_at timestamptz not null default clock_timestamp(),updated_at timestamptz not null default clock_timestamp(),updated_by uuid not null references auth.users(id)
);
do $$ declare tab text; begin
 foreach tab in array array['meeting_agendas','meeting_ratings','meeting_actions'] loop
 execute format('alter table compass_private.%I enable row level security',tab);
 execute format('revoke all on compass_private.%I from public,anon,authenticated',tab);
 end loop;
end $$;
create function compass_private.agenda_current_week() returns date language sql volatile set search_path='' as $$
 select date_trunc('week',clock_timestamp() at time zone 'America/New_York')::date;
$$;
create function compass_private.agenda_facilitator(meeting_week date) returns text language sql immutable set search_path='' as $$
 select (array['Kim','Meg','Sam','Tammie'])[1+((((meeting_week-date '2026-12-07')/7)%4+4)%4)];
$$;
create function compass_private.require_agenda_access() returns void language plpgsql security definer set search_path='' as $$
begin
 perform compass_private.require_mvp();
 if not compass_private.person_weekly_access(auth.uid()) then raise exception 'Weekly access required' using errcode='42501'; end if;
end; $$;
create function public.compass_agenda(week_date date default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare selected date:=date_trunc('week',coalesce(week_date,compass_private.agenda_current_week()))::date; a compass_private.meeting_agendas; current_week date:=compass_private.agenda_current_week(); weekly_actions jsonb; meeting_actions jsonb;
begin
 perform compass_private.require_agenda_access();
 select * into a from compass_private.meeting_agendas where week=selected;
 select coalesce(jsonb_agg(jsonb_build_object('kind','weekly','userId',r.user_id,'week',r.week,'priorityId',e->>'id','taskId',t->>'id',
 'priorityTitle',e->>'title','date',(r.first_submitted_at at time zone 'America/New_York')::date,'title',t->>'title','owner',t->>'owner','due',t->>'due',
 'status',case when p.updated_at>=r.last_submitted_at then p.status else coalesce(t->>'status','open') end,
 'note',case when p.updated_at>=r.last_submitted_at then p.note else coalesce(t->>'progressNote','') end,
 'revision',coalesce(p.revision,0),'reportRevision',r.revision) order by r.first_submitted_at,r.user_id,en,tn),'[]') into weekly_actions
 from compass_private.person_weekly_reports r
 cross join lateral jsonb_array_elements(r.submitted->'entries') with ordinality entry(e,en)
 cross join lateral jsonb_array_elements(e->'tasks') with ordinality task(t,tn)
 left join compass_private.weekly_action_progress p on p.user_id=r.user_id and p.week=r.week and p.priority_id=e->>'id' and p.task_id=t->>'id'
 where r.week=selected;
 select coalesce(jsonb_agg(jsonb_build_object('kind','meeting','id',id,'week',week,'date',(created_at at time zone 'America/New_York')::date,'title',title,'owner',owner,'due',due,'status',status,'note',note,'revision',revision) order by created_at,id),'[]') into meeting_actions from compass_private.meeting_actions where week=selected;
 return jsonb_build_object('week',selected,'isCurrentWeek',selected=current_week,'canEdit',compass_private.is_admin(),
 'canVote',selected=current_week and compass_private.person_weekly_access(auth.uid(),true),
 'content',coalesce(a.content,'{}'),'revision',coalesce(a.revision,0),
 'defaultFacilitator',compass_private.agenda_facilitator(selected),'facilitator',coalesce(nullif(a.content->>'facilitator',''),compass_private.agenda_facilitator(selected)),
 'nextFacilitator',coalesce((select nullif(content->>'facilitator','') from compass_private.meeting_agendas where week=selected+7),compass_private.agenda_facilitator(selected+7)),
 'positions',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title) order by title),'[]') from compass_private.positions where active),
 'actions',weekly_actions||meeting_actions,
 'poll',jsonb_build_object('count',(select count(*) from compass_private.meeting_ratings where week=selected),'average',(select round(avg(rating),2) from compass_private.meeting_ratings where week=selected),
 'myRating',(select rating from compass_private.meeting_ratings where week=selected and user_id=auth.uid()),
 'distribution',(select coalesce(jsonb_object_agg(rating,n),'{}') from (select rating,count(*) n from compass_private.meeting_ratings where week=selected group by rating) counts)));
end; $$;
create function public.compass_save_agenda(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare selected date:=(payload->>'week')::date; prior compass_private.meeting_agendas; saved compass_private.meeting_agendas; content jsonb:=payload->'content'; key text; row jsonb;
begin
 perform compass_private.require_agenda_access();
 if not compass_private.is_admin() then raise exception 'Only Admin can edit the agenda' using errcode='42501'; end if;
 if selected is null or extract(isodow from selected)<>1 then raise exception 'Choose a Monday agenda week'; end if;
 if jsonb_typeof(content) is distinct from 'object' then raise exception 'Agenda content is required'; end if;
 if exists(select 1 from jsonb_object_keys(content) k where k not in ('facilitator','gratitude','issues','equity','events','pto','messages','forecast')) then raise exception 'Unknown agenda field'; end if;
 foreach key in array array['facilitator','gratitude','issues','equity','messages','forecast'] loop
  if content ? key and (jsonb_typeof(content->key) is distinct from 'string' or length(content->>key)>case when key='facilitator' then 150 else 10000 end) then raise exception 'Invalid or oversized agenda text'; end if;
 end loop;
 foreach key in array array['events','pto'] loop
  if content ? key then
   if jsonb_typeof(content->key) is distinct from 'array' then raise exception 'Agenda table must contain rows'; end if;
   if jsonb_array_length(content->key)>50 then raise exception 'Agenda table supports up to 50 rows'; end if;
   if (select count(distinct r->>'id') from jsonb_array_elements(content->key) r)<>jsonb_array_length(content->key) then raise exception 'Every agenda row needs a unique ID'; end if;
   for row in select value from jsonb_array_elements(content->key) loop
    if jsonb_typeof(row) is distinct from 'object' then raise exception 'Invalid agenda row'; end if;
    if exists(select 1 from jsonb_each(row) field where field.key not in ('id','date','who','detail','when') or jsonb_typeof(field.value)<>'string' or length(field.value#>>'{}')>2000) then raise exception 'Agenda row fields must be text of up to 2000 characters'; end if;
    if length(trim(coalesce(row->>'id','')))=0 or length(trim(coalesce(row->>'who','')))=0 then raise exception 'Enter who is involved'; end if;
    if key='events' then
     if nullif(row->>'date','') is null or nullif(trim(row->>'detail'),'') is null then raise exception 'Enter an event date and detail'; end if;
     perform (row->>'date')::date;
    elsif nullif(trim(row->>'when'),'') is null then raise exception 'Enter PTO dates'; end if;
   end loop;
  end if;
 end loop;
 perform pg_advisory_xact_lock(hashtextextended('agenda-'||selected,0));
 select * into prior from compass_private.meeting_agendas where week=selected for update;
 -- A retry after a lost response may return the exact saved content.
 if prior.content=content and prior.revision=(payload->>'expectedRevision')::integer+1 and prior.updated_by=auth.uid() then return to_jsonb(prior); end if;
 if coalesce(prior.revision,0) is distinct from (payload->>'expectedRevision')::integer then raise exception 'This agenda changed. Reopen the editor before saving.'; end if;
 insert into compass_private.meeting_agendas(week,content,updated_by) values(selected,content,auth.uid())
 on conflict(week) do update set content=excluded.content,revision=meeting_agendas.revision+1,updated_at=clock_timestamp(),updated_by=auth.uid() returning * into saved;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record) values(auth.uid(),'agenda_saved',selected::text,to_jsonb(prior),to_jsonb(saved));
 return to_jsonb(saved);
end; $$;
create function public.compass_rate_agenda(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare selected date:=(payload->>'week')::date; score integer:=(payload->>'rating')::integer;
begin
 perform compass_private.require_agenda_access();
 if not compass_private.person_weekly_access(auth.uid(),true) then raise exception 'Weekly participation access required' using errcode='42501'; end if;
 if selected is distinct from compass_private.agenda_current_week() then raise exception 'Rate the current week meeting only'; end if;
 if score is null or score not between 1 and 10 then raise exception 'Choose a rating from 1 to 10'; end if;
 insert into compass_private.meeting_ratings(week,user_id,rating) values(selected,auth.uid(),score)
 on conflict(week,user_id) do update set rating=excluded.rating,updated_at=clock_timestamp();
 return public.compass_agenda(selected)->'poll';
end; $$;
create function compass_private.replace_agenda_task(document jsonb,priority_key text,task_key text,replacement jsonb) returns jsonb language sql immutable set search_path='' as $$
 select jsonb_set(document,'{entries}',coalesce((select jsonb_agg(case when e->>'id'=priority_key then jsonb_set(e,'{tasks}',coalesce((select jsonb_agg(case when t->>'id'=task_key then replacement else t end order by tn) from jsonb_array_elements(e->'tasks') with ordinality tasks(t,tn)),'[]')) else e end order by en) from jsonb_array_elements(document->'entries') with ordinality entries(e,en)),'[]'));
$$;
create function public.compass_save_agenda_action(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare selected date:=(payload->>'week')::date; r compass_private.person_weekly_reports; saved_report compass_private.person_weekly_reports; old_task jsonb; draft_task jsonb; new_task jsonb; progress compass_private.weekly_action_progress; previous compass_private.meeting_actions; saved compass_private.meeting_actions; action_id uuid; has_draft boolean; stamp timestamptz:=clock_timestamp();
begin
 perform compass_private.require_agenda_access();
 if not compass_private.is_admin() then raise exception 'Only Admin can edit agenda action items' using errcode='42501'; end if;
 if selected is distinct from compass_private.agenda_current_week() then raise exception 'Agenda action items can be added or edited only for the current week'; end if;
 if length(trim(coalesce(payload->>'title',''))) not between 1 and 250 or nullif(payload->>'due','') is null or length(coalesce(payload->>'note',''))>2000 then raise exception 'Enter an action, due date and a status update of up to 2000 characters'; end if;
 if not exists(select 1 from compass_private.positions where id=payload->>'owner' and active) then raise exception 'Choose an active responsible position'; end if;
 if coalesce(payload->>'status','') not in ('open','in_progress','complete','blocked','cancelled') then raise exception 'Choose an action status'; end if;
 perform (payload->>'due')::date;
 if payload->>'kind'='meeting' then
  action_id:=(payload->>'id')::uuid;
  if action_id is null then raise exception 'Action ID required'; end if;
  perform pg_advisory_xact_lock(hashtextextended('agenda-action-'||action_id,0));
  select * into previous from compass_private.meeting_actions where id=action_id for update;
  if previous.id is not null and previous.week<>selected then raise exception 'Action belongs to another week'; end if;
  if previous.title=trim(payload->>'title') and previous.owner=payload->>'owner' and previous.due=(payload->>'due')::date and previous.status=payload->>'status' and previous.note=coalesce(payload->>'note','') and previous.revision=(payload->>'revision')::integer+1 and previous.updated_by=auth.uid() then return to_jsonb(previous); end if;
  if coalesce(previous.revision,0) is distinct from (payload->>'revision')::integer then raise exception 'Action changed. Reopen it before saving.'; end if;
  insert into compass_private.meeting_actions(id,week,title,owner,due,status,note,updated_by) values(action_id,selected,trim(payload->>'title'),payload->>'owner',(payload->>'due')::date,payload->>'status',coalesce(payload->>'note',''),auth.uid())
  on conflict(id) do update set title=excluded.title,owner=excluded.owner,due=excluded.due,status=excluded.status,note=excluded.note,revision=meeting_actions.revision+1,updated_at=stamp,updated_by=auth.uid() returning * into saved;
  insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record) values(auth.uid(),'agenda_action_saved',action_id::text,to_jsonb(previous),to_jsonb(saved));
  return to_jsonb(saved);
 elsif payload->>'kind'='weekly' then
  select * into r from compass_private.person_weekly_reports where user_id=(payload->>'userId')::uuid and week=selected for update;
  if r.user_id is null or r.submitted is null then raise exception 'Submitted weekly report not found'; end if;
  if r.revision is distinct from (payload->>'reportRevision')::integer then raise exception 'Weekly report changed. Reopen the action before saving.'; end if;
  select t into old_task from jsonb_array_elements(r.submitted->'entries') e cross join jsonb_array_elements(e->'tasks') t where e->>'id'=payload->>'priorityId' and t->>'id'=payload->>'taskId';
  if old_task is null then raise exception 'Weekly action no longer exists'; end if;
  select t into draft_task from jsonb_array_elements(r.draft->'entries') e cross join jsonb_array_elements(e->'tasks') t where e->>'id'=payload->>'priorityId' and t->>'id'=payload->>'taskId';
  if draft_task is distinct from old_task then raise exception 'This action has unpublished weekly edits. Submit or discard those edits before changing it in the agenda.'; end if;
  select * into progress from compass_private.weekly_action_progress where user_id=r.user_id and week=selected and priority_id=payload->>'priorityId' and task_id=payload->>'taskId' for update;
  if coalesce(progress.revision,0) is distinct from (payload->>'revision')::integer then raise exception 'Action progress changed. Reopen it before saving.'; end if;
  new_task:=old_task||jsonb_build_object('title',trim(payload->>'title'),'owner',payload->>'owner','due',payload->>'due','status',payload->>'status','progressNote',coalesce(payload->>'note',''));
  has_draft:=r.draft is distinct from r.submitted;
  update compass_private.person_weekly_reports set submitted=compass_private.replace_agenda_task(r.submitted,payload->>'priorityId',payload->>'taskId',new_task),
   draft=compass_private.replace_agenda_task(r.draft,payload->>'priorityId',payload->>'taskId',new_task),revision=r.revision+case when has_draft then 2 else 1 end,submitted_revision=r.revision+1,updated_at=stamp,updated_by=auth.uid()
  where user_id=r.user_id and week=selected returning * into saved_report;
  insert into compass_private.weekly_action_progress(user_id,week,priority_id,task_id,status,note,updated_by,updated_at) values(r.user_id,selected,payload->>'priorityId',payload->>'taskId',payload->>'status',coalesce(payload->>'note',''),auth.uid(),stamp)
  on conflict(user_id,week,priority_id,task_id) do update set status=excluded.status,note=excluded.note,revision=weekly_action_progress.revision+1,updated_by=auth.uid(),updated_at=stamp;
  insert into compass_private.person_weekly_revisions(user_id,week,revision,snapshot,actor_id,recorded_at,leadership_roles,correction_reason) values(r.user_id,selected,saved_report.submitted_revision,saved_report.submitted,auth.uid(),stamp,compass_private.person_roles(r.user_id),'Action item edited in current-week agenda');
  insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record) values(auth.uid(),'agenda_weekly_action_saved',r.user_id||'/'||selected||'/'||(payload->>'taskId'),old_task,new_task);
  return new_task;
 else raise exception 'Choose a weekly or meeting action'; end if;
end; $$;
-- Extend delegated workspace dispatch; keep its existing identity and read-only guards.
do $dispatch$ declare definition text; begin
 select pg_get_functiondef('public.compass_admin_workspace_call(uuid,text,jsonb)'::regprocedure) into definition;
 definition:=replace(definition,'''compass_save_weekly'',''', '''compass_save_agenda'',''compass_save_agenda_action'',''compass_rate_agenda'',''compass_save_weekly'',''');
 -- Both the read allowlist and dispatch must include the agenda RPC.
 definition:=replace(definition,'''compass_weekly_context'',''', '''compass_agenda'',''compass_weekly_context'',''');
 definition:=replace(definition,'case operation','case operation
   when ''compass_agenda'' then result:=public.compass_agenda((arguments->>''week_date'')::date);
   when ''compass_save_agenda'' then result:=public.compass_save_agenda(arguments->''payload'');
   when ''compass_save_agenda_action'' then result:=public.compass_save_agenda_action(arguments->''payload'');
   when ''compass_rate_agenda'' then result:=public.compass_rate_agenda(arguments->''payload'');');
 if position('''compass_agenda'',''compass_weekly_context''' in definition)=0 or position('''compass_save_agenda'',''compass_save_agenda_action'',''compass_rate_agenda'',''compass_save_weekly''' in definition)=0 then raise exception 'Unexpected workspace dispatch'; end if;
 execute definition;
end; $dispatch$;
revoke all on function compass_private.agenda_current_week(),compass_private.agenda_facilitator(date),compass_private.require_agenda_access(),compass_private.replace_agenda_task(jsonb,text,text,jsonb) from public,anon,authenticated;
revoke all on function public.compass_agenda(date),public.compass_save_agenda(jsonb),public.compass_save_agenda_action(jsonb),public.compass_rate_agenda(jsonb) from public,anon;
grant execute on function public.compass_agenda(date),public.compass_save_agenda(jsonb),public.compass_save_agenda_action(jsonb),public.compass_rate_agenda(jsonb) to authenticated;
insert into compass_private.releases(version) values('20261204_weekly_agenda');
notify pgrst,'reload schema';
commit;
