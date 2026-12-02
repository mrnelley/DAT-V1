create or replace function public.compass_workplans(plan_year integer default extract(year from current_date)::integer) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform compass_private.require_mvp();
 return jsonb_build_object('year',plan_year,'headDepartments',compass_private.head_departments(),
 'people',(select coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'name',compass_private.person_name(m.user_id),'title',m.position_title) order by compass_private.person_name(m.user_id)),'[]') from compass_private.members m where m.active),
 'personalWorkspaces',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title)),'[]') from compass_private.olt_workspaces where owner_id=auth.uid() and archived_at is null),
 'sharedWorkspaces',(select coalesce(jsonb_agg(jsonb_build_object('id',w.id,'title',w.title,'metricIds',(select coalesce(jsonb_agg(metric_id),'[]') from compass_private.elt_workspace_metrics where workspace_id=w.id))),'[]') from compass_private.elt_workspaces w where w.archived_at is null),
 'tactics',(select coalesce(jsonb_agg(jsonb_build_object(
 'id',p.id,'department',p.department,'title',p.title,'objectiveId',p.workplan_objective_id,'objectiveTitle',o.title,'objectiveContent',o.source_content,
 'content',p.source_content,'kpis',p.source_kpis,'metricIds',p.metric_ids,'status',coalesce(p.progress_status,nullif(p.source_content->>'statusText','')),
 'note',p.progress_note,'completedMilestones',p.completed_milestones,'revision',p.revision,'canEdit',compass_private.can_edit_tactic(p.id),'canAssignOwners',compass_private.can_edit_workplan(p.department),
 'ownerIds',p.owner_ids,'projectLinks',p.project_links,'kpiOwners',(select coalesce(jsonb_agg(jsonb_build_object('metricId',metric_id,'userId',user_id)),'[]') from compass_private.workplan_kpi_owners where priority_id=p.id)) order by p.department,p.id),'[]')
 from compass_private.departmental_priorities p left join compass_private.workplan_objectives o on o.id=p.workplan_objective_id
 where p.year=plan_year and p.source_content is not null and p.active));
end; $$;
create or replace function public.compass_save_workplan(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare prior compass_private.departmental_priorities; result jsonb; quarters text[]; owners uuid[]; link jsonb; assignment jsonb; content jsonb;
begin
 perform compass_private.require_mvp();
 select * into prior from compass_private.departmental_priorities where id=payload->>'id' and source_content is not null and active for update;
 if not found then raise exception 'Workplan tactic not found'; end if;
 if not compass_private.can_edit_tactic(prior.id) then raise exception 'Workplan ownership or department-head authority required' using errcode='42501'; end if;
 if prior.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'This tactic changed. Refresh before saving.'; end if;
 if coalesce(payload->>'status','') not in ('Not Started','On track','At risk','Behind','Complete') then raise exception 'Choose a status'; end if;
 if payload->>'note' is null or length(payload->>'note')>6000 then raise exception 'Enter a note of up to 6000 characters'; end if;
 if jsonb_typeof(payload->'completedMilestones') is distinct from 'array' then raise exception 'Choose completed milestones'; end if;
 select coalesce(array_agg(distinct value),'{}') into quarters from jsonb_array_elements_text(payload->'completedMilestones');
 if not quarters <@ array['Q1','Q2','Q3','Q4'] then raise exception 'Choose a valid quarter'; end if;
 content:=prior.source_content;
 if payload ? 'title' then
  if length(trim(coalesce(payload->>'title',''))) not between 1 and 1200 then raise exception 'Enter the workplan tactic'; end if;
  content:=jsonb_set(content,'{navigationCaption}',to_jsonb(left(trim(payload->>'title'),180)));
 end if;
 if payload ? 'milestones' then
  if jsonb_typeof(payload->'milestones') is distinct from 'object' or length((payload->'milestones')::text)>16000 then raise exception 'Enter quarterly milestones'; end if;
  content:=jsonb_set(content,'{milestones}',payload->'milestones');
 end if;
 if payload ? 'projectLinks' then
  if jsonb_typeof(payload->'projectLinks') is distinct from 'array' or jsonb_array_length(payload->'projectLinks')>30 then raise exception 'Use up to 30 project plans'; end if;
  for link in select value from jsonb_array_elements(payload->'projectLinks') loop
   if length(trim(coalesce(link->>'title',''))) not between 1 and 250 or coalesce(link->>'url','') !~ '^https://[^[:space:]]+$' or length(link->>'url')>2000 then raise exception 'Give each project plan a title and an HTTPS link'; end if;
  end loop;
 end if;
 if payload ? 'ownerIds' or payload ? 'kpiOwners' then
  if not compass_private.can_edit_workplan(prior.department) then raise exception 'Only the department head can assign owners' using errcode='42501'; end if;
  if payload ? 'ownerIds' then
   if jsonb_typeof(payload->'ownerIds') is distinct from 'array' then raise exception 'Choose workplan owners'; end if;
   select coalesce(array_agg(distinct value::uuid),'{}') into owners from jsonb_array_elements_text(payload->'ownerIds');
   if exists(select 1 from unnest(owners) id where not exists(select 1 from compass_private.members where user_id=id and active)) then raise exception 'Choose active people'; end if;
  end if;
  if payload ? 'kpiOwners' then
   if jsonb_typeof(payload->'kpiOwners') is distinct from 'array' then raise exception 'Choose KPI owners'; end if;
   delete from compass_private.workplan_kpi_owners where priority_id=prior.id;
   for assignment in select value from jsonb_array_elements(payload->'kpiOwners') loop
    if not (assignment->>'metricId')=any(prior.metric_ids) or not prior.department=any(compass_private.kpi_owner_departments(assignment->>'metricId',prior.year)) or not exists(select 1 from compass_private.members where user_id=(assignment->>'userId')::uuid and active) then raise exception 'Assign an active person to a KPI owned by this workplan department'; end if;
    insert into compass_private.workplan_kpi_owners(priority_id,metric_id,user_id) values(prior.id,assignment->>'metricId',(assignment->>'userId')::uuid) on conflict do nothing;
   end loop;
  end if;
 end if;
 update compass_private.departmental_priorities set title=coalesce(payload->>'title',title),source_content=content,owner_ids=coalesce(owners,owner_ids),project_links=coalesce(payload->'projectLinks',project_links),progress_status=payload->>'status',progress_note=payload->>'note',completed_milestones=quarters,revision=revision+1 where id=prior.id;
 select to_jsonb(p) into result from compass_private.departmental_priorities p where p.id=prior.id;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record) values(auth.uid(),'workplan_updated',prior.id,to_jsonb(prior),result||jsonb_build_object('kpiOwners',payload->'kpiOwners'));
 return result;
end; $$;

create or replace function public.compass_quarterly(as_of date default current_date) returns jsonb language plpgsql security definer set search_path='' as $$
declare q date:=date_trunc('quarter',coalesce(as_of,current_date))::date;
begin
 perform compass_private.require_mvp();
 return jsonb_build_object('quarterStart',q,'quarterLabel',to_char(q,'"Q"Q YYYY'),'canEdit',compass_private.can_edit_leadership(),
 'theme',(select jsonb_build_object('title',title,'revision',revision) from compass_private.elt_quarterly_themes where quarter_start=q));
end; $$;
create or replace function public.compass_save_quarterly(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare q date:=(payload->>'quarterStart')::date; prior compass_private.elt_quarterly_themes; saved compass_private.elt_quarterly_themes;
begin
 perform compass_private.require_mvp();
 if not compass_private.can_edit_leadership() then raise exception 'OLT or ELT membership required' using errcode='42501'; end if;
 if q is null or q<>date_trunc('quarter',q)::date or length(trim(coalesce(payload->>'title',''))) not between 1 and 250 then raise exception 'Choose a quarter and a theme'; end if;
 perform pg_advisory_xact_lock(hashtextextended('quarter-theme-'||q::text,0));
 select * into prior from compass_private.elt_quarterly_themes where quarter_start=q;
 if coalesce(prior.revision,0) is distinct from (payload->>'expectedRevision')::integer then raise exception 'The theme changed. Reopen it.'; end if;
 insert into compass_private.elt_quarterly_themes(quarter_start,title) values(q,trim(payload->>'title')) on conflict(quarter_start) do update set title=excluded.title,revision=elt_quarterly_themes.revision+1 returning * into saved;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record) values(auth.uid(),'quarterly_theme_saved',q::text,to_jsonb(prior),to_jsonb(saved));
 return to_jsonb(saved);
end; $$;
revoke all on function public.compass_quarterly(date),public.compass_save_quarterly(jsonb) from public,anon;
grant execute on function public.compass_quarterly(date),public.compass_save_quarterly(jsonb) to authenticated;

alter function public.compass_quarterly(date) owner to postgres;
alter function public.compass_save_quarterly(jsonb) owner to postgres;
