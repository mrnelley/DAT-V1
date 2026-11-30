-- Launch workspaces, Q4 commitments, and source-faithful department plans.
-- Data is imported by build-launch-workplans.mjs; reported KPI results are unchanged.
begin;
set local lock_timeout='10s';
create table if not exists compass_private.leadership_commitments (
 id text primary key, quarter_start date not null, category text not null, title text not null,
 goal_text text not null, owner_text text not null, support_text text not null default '',
 source_standing text not null, current_standing text not null, metric_ids text[] not null default '{}',
 sort_order integer not null, completed boolean not null default false,
 completed_at timestamptz, completed_by uuid references auth.users(id),
 revision integer not null default 1, updated_at timestamptz not null default now(), updated_by uuid references auth.users(id)
);
create table if not exists compass_private.olt_workspaces (
 id uuid primary key, owner_id uuid not null references compass_private.members(user_id),
 title text not null check(length(trim(title)) between 1 and 250), metric_ids text[] not null default '{}',
 revision integer not null default 1, created_at timestamptz not null default now()
);
create table if not exists compass_private.olt_quarterly_themes (
 owner_id uuid not null references compass_private.members(user_id), quarter_start date not null,
 title text not null check(length(trim(title)) between 1 and 250), revision integer not null default 1,
 primary key(owner_id,quarter_start)
);
create table if not exists compass_private.workplan_objectives (
 id text primary key, year integer not null, department text not null references compass_private.departments(name),
 title text not null, source_content jsonb not null
);
alter table compass_private.departmental_priorities add column if not exists workplan_objective_id text references compass_private.workplan_objectives(id);
alter table compass_private.departmental_priorities add column if not exists source_content jsonb;
alter table compass_private.departmental_priorities add column if not exists metric_ids text[] not null default '{}';
alter table compass_private.departmental_priorities add column if not exists source_kpis jsonb not null default '[]';
alter table compass_private.departmental_priorities add column if not exists progress_status text;
alter table compass_private.departmental_priorities add column if not exists progress_note text not null default '';
alter table compass_private.departmental_priorities add column if not exists completed_milestones text[] not null default '{}';
alter table compass_private.departmental_priorities add column if not exists revision integer not null default 1;
alter table compass_private.leadership_commitments enable row level security;
alter table compass_private.olt_workspaces enable row level security;
alter table compass_private.olt_quarterly_themes enable row level security;
alter table compass_private.workplan_objectives enable row level security;
revoke all on compass_private.leadership_commitments,compass_private.olt_workspaces,compass_private.olt_quarterly_themes,compass_private.workplan_objectives from public,anon,authenticated;

create or replace function compass_private.can_edit_leadership() returns boolean language sql stable security definer set search_path='' as $$
 select compass_private.is_admin() or (compass_private.mvp_access() and compass_private.person_roles(auth.uid()) && array['elt','executive','olt']
 and exists(select 1 from compass_private.members where user_id=auth.uid() and active and write_weekly is distinct from false));
$$;
create or replace function compass_private.can_edit_workplan(department_name text) returns boolean language sql stable security definer set search_path='' as $$
 select compass_private.can_edit_leadership() and (compass_private.is_admin() or compass_private.person_roles(auth.uid()) && array['elt','executive']
 or exists(select 1 from compass_private.positions where id=compass_private.current_position() and department=department_name));
$$;
create or replace function public.compass_commitments(as_of date default current_date) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform compass_private.require_mvp();
 return jsonb_build_object('canEdit',compass_private.can_edit_leadership(),
 'items',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'category',category,'title',title,'goal',goal_text,'owner',owner_text,'support',support_text,
 'sourceStanding',source_standing,'standing',current_standing,'metricIds',metric_ids,'completed',completed,'completedAt',completed_at,'revision',revision) order by sort_order),'[]')
 from compass_private.leadership_commitments where quarter_start=date_trunc('quarter',coalesce(as_of,current_date))::date));
end; $$;
create or replace function public.compass_save_commitment(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare prior compass_private.leadership_commitments; result jsonb; done boolean;
begin
 perform compass_private.require_mvp();
 if not compass_private.can_edit_leadership() then raise exception 'You cannot update these commitments' using errcode='42501'; end if;
 select * into prior from compass_private.leadership_commitments where id=payload->>'id' for update;
 if not found then raise exception 'Commitment not found'; end if;
 if prior.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'This commitment changed. Refresh and try again.'; end if;
 if payload->>'action'='complete' then
  if jsonb_typeof(payload->'completed') is distinct from 'boolean' then raise exception 'Choose Complete or Open'; end if;
  done:=(payload->>'completed')::boolean;
  update compass_private.leadership_commitments set completed=done,
  completed_at=case when done then coalesce(completed_at,clock_timestamp()) end,
  completed_by=case when done then coalesce(completed_by,auth.uid()) end,
  revision=revision+1,updated_at=clock_timestamp(),updated_by=auth.uid() where id=prior.id;
 elsif payload->>'action'='standing' then
  if payload->>'standing' is null or length(payload->>'standing')>6000 then raise exception 'Enter standing notes of up to 6000 characters'; end if;
  update compass_private.leadership_commitments set current_standing=payload->>'standing',revision=revision+1,updated_at=clock_timestamp(),updated_by=auth.uid() where id=prior.id;
 else raise exception 'Unknown commitment action'; end if;
 select to_jsonb(c) into result from compass_private.leadership_commitments c where id=prior.id;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record) values(auth.uid(),'commitment_'||(payload->>'action'),prior.id,to_jsonb(prior),result);
 return result;
end; $$;

create or replace function public.compass_olt_workspace(as_of date default current_date) returns jsonb language plpgsql security definer set search_path='' as $$
declare q date:=date_trunc('quarter',coalesce(as_of,current_date))::date;
begin
 perform compass_private.require_mvp();
 if not compass_private.can_read_metrics() then raise exception 'Scorecard access required' using errcode='42501'; end if;
 return jsonb_build_object('quarterStart',q,'quarterLabel',to_char(q,'"Q"Q YYYY'),'canEdit',compass_private.can_edit_leadership(),
 'theme',(select jsonb_build_object('title',title,'revision',revision) from compass_private.olt_quarterly_themes where owner_id=auth.uid() and quarter_start=q),
 'workspaces',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'revision',revision,'metricIds',metric_ids) order by created_at,id),'[]') from compass_private.olt_workspaces where owner_id=auth.uid()));
end; $$;
create or replace function public.compass_save_olt_workspace(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare action text:=payload->>'action'; prior compass_private.olt_workspaces; target uuid; q date; previous jsonb; result jsonb; clean_title text:=trim(payload->>'title');
begin
 perform compass_private.require_mvp();
 if not compass_private.can_edit_leadership() or not compass_private.can_read_metrics() then raise exception 'Workspace editing is unavailable' using errcode='42501'; end if;
 if action in ('create','rename','theme') and (clean_title is null or length(clean_title) not between 1 and 250) then raise exception 'Enter a title of 1 to 250 characters'; end if;
 if action='create' then
  target:=(payload->>'id')::uuid;
  if target is null then raise exception 'Workspace identifier required'; end if;
  insert into compass_private.olt_workspaces(id,owner_id,title) values(target,auth.uid(),clean_title) on conflict do nothing;
  if not exists(select 1 from compass_private.olt_workspaces where id=target and owner_id=auth.uid() and title=clean_title) then raise exception 'Workspace identifier already in use'; end if;
 elsif action='theme' then
  q:=(payload->>'quarterStart')::date;
  if q is null or q<>date_trunc('quarter',q)::date then raise exception 'Choose a valid quarter'; end if;
  perform pg_advisory_xact_lock(hashtextextended('olt-theme-'||auth.uid()::text||q::text,0));
  select to_jsonb(t) into previous from compass_private.olt_quarterly_themes t where owner_id=auth.uid() and quarter_start=q;
  if coalesce((previous->>'revision')::integer,0) is distinct from (payload->>'expectedRevision')::integer then raise exception 'The theme changed. Reopen it and try again.'; end if;
  insert into compass_private.olt_quarterly_themes(owner_id,quarter_start,title) values(auth.uid(),q,clean_title)
  on conflict(owner_id,quarter_start) do update set title=excluded.title,revision=olt_quarterly_themes.revision+1;
 else
  target:=(payload->>'workspaceId')::uuid;
  select * into prior from compass_private.olt_workspaces where id=target and owner_id=auth.uid() for update;
  if not found then raise exception 'Workspace not available' using errcode='42501'; end if;
  previous:=to_jsonb(prior);
  if action='rename' then
   if prior.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'This title changed. Reopen it and try again.'; end if;
   update compass_private.olt_workspaces set title=clean_title,revision=revision+1 where id=target;
  elsif action='addMetric' then
   if not exists(select 1 from compass_private.metric_definitions where id=payload->>'metricId' and active) then raise exception 'Choose an active KPI'; end if;
   update compass_private.olt_workspaces set metric_ids=array(select distinct unnest(metric_ids||array[payload->>'metricId'])) where id=target;
  elsif action='removeMetric' then
   update compass_private.olt_workspaces set metric_ids=array_remove(metric_ids,payload->>'metricId') where id=target;
  else raise exception 'Unknown workspace action'; end if;
 end if;
 if action='theme' then select to_jsonb(t) into result from compass_private.olt_quarterly_themes t where owner_id=auth.uid() and quarter_start=q;
 else select to_jsonb(w) into result from compass_private.olt_workspaces w where id=target; end if;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record) values(auth.uid(),'olt_'||action,coalesce(target::text,q::text),previous,result);
 return result;
end; $$;

create or replace function public.compass_workplans(plan_year integer default 2027) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform compass_private.require_mvp();
 return jsonb_build_object('year',plan_year,'tactics',(select coalesce(jsonb_agg(jsonb_build_object(
 'id',p.id,'department',p.department,'title',p.title,'objectiveId',p.workplan_objective_id,'objectiveTitle',o.title,'objectiveContent',o.source_content,
 'content',p.source_content,'kpis',p.source_kpis,'metricIds',p.metric_ids,'status',coalesce(p.progress_status,nullif(p.source_content->>'statusText','')),
 'note',p.progress_note,'completedMilestones',p.completed_milestones,'revision',p.revision,'canEdit',compass_private.can_edit_workplan(p.department)) order by p.department,p.id),'[]')
 from compass_private.departmental_priorities p left join compass_private.workplan_objectives o on o.id=p.workplan_objective_id
 where p.year=plan_year and p.source_content is not null and p.active));
end; $$;
create or replace function public.compass_save_workplan(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare prior compass_private.departmental_priorities; result jsonb; quarters text[];
begin
 perform compass_private.require_mvp();
 select * into prior from compass_private.departmental_priorities where id=payload->>'id' and source_content is not null for update;
 if not found then raise exception 'Workplan tactic not found'; end if;
 if not compass_private.can_edit_workplan(prior.department) then raise exception 'You cannot edit this department workplan' using errcode='42501'; end if;
 if prior.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'This tactic changed. Refresh before saving.'; end if;
 if coalesce(payload->>'status','') not in ('Not Started','On track','At risk','Behind','Complete') then raise exception 'Choose a status'; end if;
 if payload->>'note' is null or length(payload->>'note')>6000 then raise exception 'Enter a note of up to 6000 characters'; end if;
 if jsonb_typeof(payload->'completedMilestones') is distinct from 'array' then raise exception 'Choose completed milestones'; end if;
 select coalesce(array_agg(distinct value),'{}') into quarters from jsonb_array_elements_text(payload->'completedMilestones');
 if not quarters <@ array['Q1','Q2','Q3','Q4'] then raise exception 'Choose a valid quarter'; end if;
 update compass_private.departmental_priorities set progress_status=payload->>'status',progress_note=payload->>'note',completed_milestones=quarters,revision=revision+1 where id=prior.id;
 select jsonb_build_object('id',id,'status',progress_status,'note',progress_note,'completedMilestones',completed_milestones,'revision',revision) into result from compass_private.departmental_priorities where id=prior.id;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record) values(auth.uid(),'workplan_progress',prior.id,to_jsonb(prior),result);
 return result;
end; $$;

revoke all on function compass_private.can_edit_leadership(),compass_private.can_edit_workplan(text) from public,anon,authenticated;
revoke all on function public.compass_commitments(date),public.compass_save_commitment(jsonb),public.compass_olt_workspace(date),public.compass_save_olt_workspace(jsonb),public.compass_workplans(integer),public.compass_save_workplan(jsonb) from public,anon;
grant execute on function public.compass_commitments(date),public.compass_save_commitment(jsonb),public.compass_olt_workspace(date),public.compass_save_olt_workspace(jsonb),public.compass_workplans(integer),public.compass_save_workplan(jsonb) to authenticated;
