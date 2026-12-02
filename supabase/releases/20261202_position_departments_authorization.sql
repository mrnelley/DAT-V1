-- Department membership, explicit KPI authorizations and modal creation APIs.
begin;
alter table compass_private.positions add column if not exists departments text[] not null default '{}';
do $$ begin
 if not exists(select 1 from compass_private.releases where version='20261202_position_departments_authorization') then
  update compass_private.positions p set departments=array(select distinct d from unnest(array[p.department]||p.head_departments) d where d is not null order by d);
 end if;
end $$;
alter table compass_private.workplan_kpi_owners add column if not exists authorized_by uuid references auth.users(id);
alter table compass_private.workplan_kpi_owners add column if not exists authorized_at timestamptz;
create or replace function compass_private.person_departments(person_id uuid) returns text[] language sql stable security definer set search_path='' as $$
 select case when exists(select 1 from compass_private.position_assignments where user_id=person_id)
 then array(select distinct d from compass_private.position_assignments a join compass_private.positions p on p.id=a.position_id and p.active join compass_private.members m on m.user_id=a.user_id and m.active cross join unnest(p.departments) d where a.user_id=person_id order by d)
 else coalesce((select departments from compass_private.members where user_id=person_id and active),'{}') end;
$$;
revoke all on function compass_private.person_departments(uuid) from public,anon,authenticated;
create or replace function public.compass_admin_save_department(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare chosen text:=regexp_replace(trim(coalesce(payload->>'name','')),'[[:space:]]+',' ','g'); existing text;
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 if length(chosen) not between 1 and 150 then raise exception 'Enter a department name of up to 150 characters'; end if;
 perform pg_advisory_xact_lock(hashtextextended('department:'||lower(chosen),0));
 select name into existing from compass_private.departments where lower(name)=lower(chosen);
 if existing is not null then return jsonb_build_object('name',existing); end if;
 insert into compass_private.departments(name) values(chosen);
 insert into compass_private.admin_events(actor_id,action,subject,after_record) values(auth.uid(),'department_created',chosen,jsonb_build_object('name',chosen));
 return jsonb_build_object('name',chosen);
end; $$;
revoke all on function public.compass_admin_save_department(jsonb) from public,anon;
grant execute on function public.compass_admin_save_department(jsonb) to authenticated;


CREATE OR REPLACE FUNCTION public.compass_admin_save_position(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare saved jsonb; prior compass_private.positions; associated text[]; heads text[]; kind text:=coalesce(payload->>'positionKind','standard');
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 if kind='property_manager' and (payload->'roles') ?| array['olt','elt','executive'] then raise exception 'Property Manager positions have no MVP access'; end if;
 if exists(select 1 from compass_private.properties where property_manager_position_id=payload->>'id')
 and (kind<>'property_manager' or (payload->>'active')::boolean is not true) then raise exception 'Reassign properties before changing or archiving their Property Manager position'; end if;
 if exists(select 1 from compass_private.property_regions where regional_manager_position_id=payload->>'id')
 and (kind<>'regional_manager' or (payload->>'active')::boolean is not true) then raise exception 'Reassign regions before changing or archiving their Regional Manager position'; end if;
 if exists(select 1 from compass_private.property_regions where director_position_id=payload->>'id')
 and (kind<>'property_management_director' or (payload->>'active')::boolean is not true or not ((payload->'roles') ?| array['olt','elt','executive'])) then raise exception 'Reassign regions before removing their leadership Director'; end if;
 select * into prior from compass_private.positions where id=payload->>'id';
 if payload ? 'departments' and jsonb_typeof(payload->'departments') is distinct from 'array' then raise exception 'Choose associated departments'; end if;
 if payload ? 'headDepartments' and jsonb_typeof(payload->'headDepartments') is distinct from 'array' then raise exception 'Choose department-head responsibilities'; end if;
 heads:=case when payload ? 'headDepartments' then array(select distinct jsonb_array_elements_text(payload->'headDepartments')) else coalesce(prior.head_departments,'{}') end;
 associated:=case when payload ? 'departments' then array(select distinct jsonb_array_elements_text(payload->'departments')) else array(select distinct d from unnest(coalesce(prior.departments,'{}')||array[nullif(payload->>'department','')]||heads) d where d is not null) end;
 if exists(select 1 from unnest(associated) d where d is null or not exists(select 1 from compass_private.departments where name=d)) then raise exception 'Choose existing departments'; end if;
 if not heads <@ associated then raise exception 'A department head must be associated with that department'; end if;
 if cardinality(heads)>0 and not (payload->'roles') ?| array['olt','elt'] then raise exception 'A department head must belong to OLT or ELT'; end if;
 if nullif(payload->>'department','') is not null and not (payload->>'department')=any(associated) then raise exception 'Primary department must be associated with the position'; end if;
 payload:=payload||jsonb_build_object('departments',associated,'headDepartments',heads,'department',coalesce(nullif(payload->>'department',''),associated[1]));
 saved:=public.compass_admin_save_position_before_mvp(payload);
 update compass_private.positions set position_kind=kind where id=saved->>'id';
 select to_jsonb(p) into saved from compass_private.positions p where p.id=saved->>'id';
 return saved;
end; $function$;


CREATE OR REPLACE FUNCTION public.compass_admin_save_position_before_mvp(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare prior compass_private.positions; saved compass_private.positions;
 target text:=coalesce(nullif(payload->>'id',''),gen_random_uuid()::text); chosen_roles text[];
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target,21));
 select * into prior from compass_private.positions where id=target for update;
 if prior.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'Position changed; reload before saving'; end if;
 if length(trim(coalesce(payload->>'title',''))) not between 1 and 150 then raise exception 'Enter a position title'; end if;
 if jsonb_typeof(payload->'roles') is distinct from 'array' then raise exception 'Select position roles'; end if;
 chosen_roles:=array(select jsonb_array_elements_text(payload->'roles'));
 if cardinality(chosen_roles)=0 or not chosen_roles <@ array['executive','elt','olt','director','staff','external'] then raise exception 'Select valid position roles'; end if;
 if jsonb_typeof(coalesce(payload->'features','{}'))<>'object' or exists(select 1 from jsonb_each(coalesce(payload->'features','{}')) f where jsonb_typeof(f.value)<>'boolean') then raise exception 'Feature settings must be true or false'; end if;
 insert into compass_private.positions(id,title,department,departments,head_departments,position_kind,roles,features,read_scorecards,required,active)
 values(target,trim(payload->>'title'),nullif(payload->>'department',''),array(select jsonb_array_elements_text(payload->'departments')),array(select jsonb_array_elements_text(payload->'headDepartments')),coalesce(payload->>'positionKind','standard'),chosen_roles,coalesce(payload->'features','{}'),
  (payload->>'readScorecards')::boolean,chosen_roles && array['executive','elt','olt'],coalesce((payload->>'active')::boolean,true))
 on conflict(id) do update set title=excluded.title,department=excluded.department,departments=excluded.departments,head_departments=excluded.head_departments,position_kind=excluded.position_kind,roles=excluded.roles,features=excluded.features,
 read_scorecards=excluded.read_scorecards,required=excluded.required,active=excluded.active,revision=compass_private.positions.revision+1 returning * into saved;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record)
 values(auth.uid(),'position_saved',target,to_jsonb(prior),to_jsonb(saved));
 return to_jsonb(saved);
end; $function$;


revoke all on function public.compass_admin_save_position_before_mvp(jsonb) from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION "compass_private"."head_departments"() RETURNS "text"[]
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
 select coalesce(array_agg(distinct d.department),'{}') from compass_private.members m
 join compass_private.position_assignments a on a.user_id=m.user_id
 join compass_private.positions p on p.id=a.position_id and p.active and p.roles && array['olt','elt']
 cross join unnest(p.head_departments) d(department)
 where m.user_id=auth.uid() and m.active and m.write_metrics is distinct from false and d.department=any(p.departments);
$$;

CREATE OR REPLACE FUNCTION public.compass_admin_positions()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 return jsonb_build_object('departments',(select coalesce(jsonb_agg(name order by name),'[]') from compass_private.departments),'positions',(select coalesce(jsonb_agg(to_jsonb(p)||jsonb_build_object('occupants',
  (select coalesce(jsonb_agg(a.user_id),'[]') from compass_private.position_assignments a where a.position_id=p.id)) order by p.title),'[]') from compass_private.positions p),
 'metrics',(select coalesce(jsonb_agg(to_jsonb(d) order by d.name),'[]') from compass_private.metric_definitions d where active),
 'grants',(select coalesce(jsonb_agg(to_jsonb(g)),'[]') from compass_private.position_metrics g));
end; $function$;


CREATE OR REPLACE FUNCTION public.compass_access_context()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m compass_private.members; p compass_private.positions;
begin
 perform compass_private.require_mvp();
 select * into strict m from compass_private.members where user_id=auth.uid() and active;
 select * into p from compass_private.positions where id=compass_private.current_position();
 return jsonb_build_object('userId',auth.uid(),'positionId',p.id,'positionTitle',coalesce(p.title,m.position_title),
 'departments',compass_private.person_departments(auth.uid()),'department',p.department,'headDepartments',compass_private.head_departments(),'kpiPlanning',cardinality(compass_private.head_departments())>0,'managedMetricIds',(select coalesce(jsonb_agg(id),'[]') from compass_private.metric_definitions where active and compass_private.can_manage_kpi(id)),
 'roles',compass_private.person_roles(auth.uid()),'admin',compass_private.is_admin(),
 'scorecards',compass_private.can_read_metrics(),'metrics',compass_private.can_read_metrics(),
 'weekly',compass_private.person_weekly_access(auth.uid()),'leadership',(compass_private.can_access_leadership_space('elt') or compass_private.can_access_leadership_space('olt')),'elt',compass_private.can_access_leadership_space('elt'),'olt',compass_private.can_access_leadership_space('olt'),
 'profile',jsonb_build_object('displayName',compass_private.person_name(auth.uid()),'photo',(select photo from compass_private.profiles where user_id=auth.uid())),
 'positions',(select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'title',q.title) order by q.title),'[]') from compass_private.positions q join compass_private.position_assignments a on a.position_id=q.id where a.user_id=auth.uid() and q.active),
 'features','{"myDashboard":false}'::jsonb||coalesce(p.features,'{}')||(select coalesce(jsonb_object_agg(feature_key,enabled),'{}') from compass_private.member_features where user_id=auth.uid()));
end; $function$;


CREATE OR REPLACE FUNCTION public.compass_admin_members()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 return jsonb_build_object('members',(select coalesce(jsonb_agg(jsonb_build_object(
 'userId',u.id,'name',compass_private.person_name(u.id),'email',u.email,'confirmed',u.email_confirmed_at is not null,'positionTitle',coalesce((select title from compass_private.positions where id=m.primary_position_id),m.position_title,''),'primaryPositionId',m.primary_position_id,'effectiveRoles',coalesce((select roles from compass_private.positions where id=m.primary_position_id),'{}')||coalesce(m.roles,'{}'),'roles',coalesce(m.roles,'{}'),
 'departments',compass_private.person_departments(u.id),'active',coalesce(m.active,false),
 'readMetrics',m.read_metrics,'writeMetrics',m.write_metrics,'readWeekly',m.read_weekly,'writeWeekly',m.write_weekly,
 'positions',(select coalesce(jsonb_agg(a.position_id),'[]') from compass_private.position_assignments a where a.user_id=u.id)
 ) order by u.email),'[]') from auth.users u left join compass_private.members m on m.user_id=u.id),
 'departments',(select jsonb_agg(name order by name) from compass_private.departments),
 'positions',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title) order by title),'[]') from compass_private.positions where active));
end; $function$;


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

 'points',case when m.user_id=auth.uid() or compass_private.is_admin() or compass_private.person_roles(auth.uid()) && array['executive']

 then 100+(select coalesce(sum(points),0) from compass_private.person_weekly_points where user_id=m.user_id) else null end) order by u.email),'[]') into people

 from compass_private.members m join auth.users u on u.id=m.user_id left join compass_private.profiles pr on pr.user_id=m.user_id

 left join compass_private.positions p on p.id=m.primary_position_id

 where m.active and (compass_private.person_roles(m.user_id) && array['elt','olt','executive'] or m.user_id=auth.uid());

 return jsonb_build_object('week',selected_week,'userId',auth.uid(),'positionId',auth.uid(),'positionTitle',(select position_title from compass_private.members where user_id=auth.uid()),

 'people',people,'positions',people,'actionPositions',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title)),'[]') from compass_private.positions where active and position_kind<>'property_manager'),

 'boundaries',(select to_jsonb(b) from compass_private.weekly_boundaries(selected_week) b),

 'objectives',(select coalesce(jsonb_agg(to_jsonb(o) order by sort_order,title),'[]') from compass_private.enterprise_objectives o where active),
 'objectiveHistory',(select coalesce(jsonb_agg(to_jsonb(o) order by period,title),'[]') from compass_private.enterprise_objectives o where not active),

 'departmentalObjectives',(select coalesce(jsonb_agg(to_jsonb(d) order by department,title),'[]') from compass_private.departmental_priorities d where active and year=extract(year from selected_week)),

 'kpis',(select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'scope',m.scope)),'[]') from compass_private.metric_definitions m join compass_private.kpi_annual_plans p on p.metric_id=m.id and p.year=extract(year from selected_week) where m.active),

 'records',(select coalesce(jsonb_agg(jsonb_build_object('userId',r.user_id,'positionId',r.user_id,'revision',r.revision,'submittedRevision',r.submitted_revision,

 'draft',case when r.user_id=auth.uid() or compass_private.is_admin() then r.draft else null end,'submitted',r.submitted,'firstAt',r.first_submitted_at,'lastAt',r.last_submitted_at,'expected',r.expected,'exempt',r.exempt)),'[]') from compass_private.person_weekly_reports r where week=selected_week),

 'events',(select coalesce(jsonb_agg(jsonb_build_object('userId',user_id,'positionId',user_id,'week',week,'points',points,'outcome',outcome)),'[]') from compass_private.person_weekly_points where extract(year from week)=extract(year from selected_week)

 and (user_id=auth.uid() or compass_private.is_admin() or compass_private.person_roles(auth.uid()) && array['executive'])));

end; $function$;


CREATE OR REPLACE FUNCTION "public"."compass_set_metric_member"("payload" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare prior compass_private.members; saved compass_private.members; target uuid:=(payload->>'userId')::uuid;
 assigned text[]; main_position text; label text;
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(20260916);
 if not exists(select 1 from auth.users where id=target) then raise exception 'Create the account before connecting positions'; end if;
 select * into prior from compass_private.members where user_id=target for update;
 if jsonb_typeof(payload->'positions') is distinct from 'array' then raise exception 'Choose positions'; end if;
 assigned:=array(select jsonb_array_elements_text(payload->'positions'));
 if exists(select 1 from unnest(assigned) a where not exists(select 1 from compass_private.positions p where p.id=a and p.active)) then raise exception 'Choose active positions'; end if;
 main_position:=coalesce(nullif(payload->>'primaryPositionId',''),assigned[1]);
 if main_position is not null and not main_position=any(assigned) then raise exception 'Primary position must be assigned'; end if;
 select title into label from compass_private.positions where id=main_position;
 insert into compass_private.members(user_id,position_title,roles,departments,active,primary_position_id,read_metrics,write_metrics,read_weekly,write_weekly)
 values(target,coalesce(label,'Unassigned'),array(select jsonb_array_elements_text(payload->'roles')),
 array(select distinct d from compass_private.positions p cross join unnest(p.departments) d where p.id=any(assigned)),
 coalesce((payload->>'active')::boolean,true),main_position,(payload->>'readMetrics')::boolean,(payload->>'writeMetrics')::boolean,(payload->>'readWeekly')::boolean,(payload->>'writeWeekly')::boolean)
 on conflict(user_id) do update set position_title=excluded.position_title,roles=excluded.roles,departments=excluded.departments,active=excluded.active,
 primary_position_id=excluded.primary_position_id,read_metrics=excluded.read_metrics,write_metrics=excluded.write_metrics,read_weekly=excluded.read_weekly,write_weekly=excluded.write_weekly returning * into saved;
 if not exists(select 1 from compass_private.members where active and 'admin'=any(roles)) then raise exception 'At least one active Admin is required'; end if;
 delete from compass_private.position_assignments where user_id=target;
 insert into compass_private.position_assignments(user_id,position_id) select target,unnest(assigned) on conflict do nothing;
 insert into compass_private.member_audit(actor_id,target_id,previous_record,next_record)
 values(auth.uid(),target,to_jsonb(prior),to_jsonb(saved)||jsonb_build_object('positions',assigned));
end; $$;

create or replace function compass_private.workplan_authorizations(priority_key text) returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('metricId',metric_id,'userId',user_id,'authorizedBy',authorized_by,'authorizedAt',authorized_at) order by metric_id,user_id),'[]') from compass_private.workplan_kpi_owners where priority_id=priority_key;
$$;
revoke all on function compass_private.workplan_authorizations(text) from public,anon,authenticated;


CREATE OR REPLACE FUNCTION public.compass_save_workplan(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare prior compass_private.departmental_priorities; result jsonb; quarters text[]; owners uuid[]; link jsonb; assignment jsonb; content jsonb; previous_authorizations jsonb;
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
 previous_authorizations:=compass_private.workplan_authorizations(prior.id);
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
   delete from compass_private.workplan_kpi_owners o where priority_id=prior.id and not exists(select 1 from jsonb_array_elements(payload->'kpiOwners') a where a->>'metricId'=o.metric_id and (a->>'userId')::uuid=o.user_id);
   for assignment in select value from jsonb_array_elements(payload->'kpiOwners') loop
    if coalesce(assignment->>'metricId','')='' or coalesce(assignment->>'userId','')='' or not (assignment->>'metricId')=any(prior.metric_ids) or not prior.department=any(compass_private.kpi_owner_departments(assignment->>'metricId',prior.year)) or not exists(select 1 from compass_private.members where user_id=(assignment->>'userId')::uuid and active) then raise exception 'Assign an active person to a KPI owned by this workplan department'; end if;
    insert into compass_private.workplan_kpi_owners(priority_id,metric_id,user_id,authorized_by,authorized_at) values(prior.id,assignment->>'metricId',(assignment->>'userId')::uuid,auth.uid(),clock_timestamp()) on conflict do nothing;
   end loop;
  end if;
 end if;
 update compass_private.departmental_priorities set title=coalesce(payload->>'title',title),source_content=content,owner_ids=coalesce(owners,owner_ids),project_links=coalesce(payload->'projectLinks',project_links),progress_status=payload->>'status',progress_note=payload->>'note',completed_milestones=quarters,revision=revision+1 where id=prior.id;
 select to_jsonb(p) into result from compass_private.departmental_priorities p where p.id=prior.id;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record) values(auth.uid(),'workplan_updated',prior.id,to_jsonb(prior)||jsonb_build_object('kpiOwners',previous_authorizations),result||jsonb_build_object('kpiOwners',compass_private.workplan_authorizations(prior.id)));
 return result;
end; $function$;


create or replace function public.compass_workplans(plan_year integer default extract(year from current_date)::integer) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform compass_private.require_mvp();
 return jsonb_build_object('year',plan_year,'headDepartments',compass_private.head_departments(),'canCreate',compass_private.person_roles(auth.uid()) && array['olt','elt'],'departments',(select coalesce(jsonb_agg(name order by name),'[]') from compass_private.departments),
 'people',(select coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'name',compass_private.person_name(m.user_id),'title',m.position_title) order by compass_private.person_name(m.user_id)),'[]') from compass_private.members m where m.active),
 'personalWorkspaces',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title)),'[]') from compass_private.olt_workspaces where owner_id=auth.uid() and archived_at is null),
 'sharedWorkspaces',(select coalesce(jsonb_agg(jsonb_build_object('id',w.id,'title',w.title,'metricIds',(select coalesce(jsonb_agg(metric_id),'[]') from compass_private.elt_workspace_metrics where workspace_id=w.id))),'[]') from compass_private.elt_workspaces w where w.archived_at is null),
 'tactics',(select coalesce(jsonb_agg(jsonb_build_object(
 'id',p.id,'department',p.department,'title',p.title,'objectiveId',p.workplan_objective_id,'objectiveTitle',o.title,'objectiveContent',o.source_content,
 'content',p.source_content,'kpis',p.source_kpis,'metricIds',p.metric_ids,'status',coalesce(p.progress_status,nullif(p.source_content->>'statusText','')),
 'note',p.progress_note,'completedMilestones',p.completed_milestones,'revision',p.revision,'canEdit',compass_private.can_edit_tactic(p.id),'canAssignOwners',compass_private.can_edit_workplan(p.department),
 'authorizableMetricIds',(select coalesce(jsonb_agg(id),'[]') from unnest(p.metric_ids) id where p.department=any(compass_private.kpi_owner_departments(id,p.year))),'ownerIds',p.owner_ids,'projectLinks',p.project_links,'kpiOwners',compass_private.workplan_authorizations(p.id)) order by p.department,p.id),'[]')
 from compass_private.departmental_priorities p left join compass_private.workplan_objectives o on o.id=p.workplan_objective_id
 where p.year=plan_year and p.source_content is not null and p.active));
end; $$;


create or replace function public.compass_create_workplan(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare target text:='workplan-'||(payload->>'id')::uuid::text; plan_year integer:=(payload->>'year')::integer; chosen text[]; saved compass_private.departmental_priorities;
begin
 perform compass_private.require_mvp();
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
 insert into compass_private.departmental_priorities(id,year,title,department,source_file,source_refs,source_content,metric_ids,source_kpis,owner_ids,progress_status)
 values(target,plan_year,trim(payload->>'title'),payload->>'department','Compass','[]',jsonb_build_object('navigationCaption',left(trim(payload->>'title'),180),'milestones','{}'::jsonb),chosen,
 (select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'sourceLabel',d.name,'existingMetricIds',jsonb_build_array(d.id))),'[]') from compass_private.metric_definitions d where d.id=any(chosen)),array[auth.uid()],'Not Started') returning * into saved;
 insert into compass_private.admin_events(actor_id,action,subject,after_record) values(auth.uid(),'workplan_created',target,to_jsonb(saved));
 return to_jsonb(saved);
end; $$;
revoke all on function public.compass_create_workplan(jsonb) from public,anon;
grant execute on function public.compass_create_workplan(jsonb) to authenticated;
CREATE OR REPLACE FUNCTION "public"."compass_admin_workspace_call"("workspace_session" "uuid", "operation" "text", "arguments" "jsonb" DEFAULT '{}'::"jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare s compass_private.workspace_sessions; actor uuid:=auth.uid(); result jsonb;
 old_claims text:=current_setting('request.jwt.claims',true);
 old_sub text:=current_setting('request.jwt.claim.sub',true);
 writing boolean:=operation in ('compass_save_quarterly','compass_admin_save_kpi_draft','compass_admin_unlock_kpi','compass_admin_publish_kpi','compass_admin_save_kpi_relationship','compass_admin_save_annual_objective','compass_admin_save_annual_target','compass_admin_end_kpi_relationship','compass_save_metric_entry','compass_save_weekly','compass_save_elt_workspace','compass_save_commitment','compass_save_olt_workspace','compass_save_workplan','compass_create_workplan','compass_save_action_progress','compass_save_baseline','compass_complete_alert');
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 select * into s from compass_private.workspace_sessions where id=workspace_session and actor_id=actor for share;
 if not found or s.ended_at is not null or s.expires_at<=clock_timestamp() then
  raise exception 'Workspace session ended. Return to Admin and open it again.' using errcode='42501';
 end if;
 if not exists(select 1 from compass_private.members where user_id=s.target_id and active) then
  raise exception 'This account is no longer active' using errcode='42501';
 end if;
 if operation is null or operation not in ('compass_quarterly','compass_save_quarterly','compass_admin_kpi_evidence','compass_admin_save_kpi_draft','compass_admin_unlock_kpi','compass_admin_publish_kpi','compass_admin_save_kpi_relationship','compass_admin_save_annual_objective','compass_admin_save_annual_target','compass_admin_end_kpi_relationship','compass_access_context','compass_metric_context','compass_metric_entries',
  'compass_elt_workspace','compass_commitments','compass_olt_workspace','compass_workplans','compass_attention_context','compass_baseline_context','compass_scorecard_range','compass_kpi_catalog','compass_scorecard_data','compass_scorecard_targets','compass_weekly_context','compass_save_metric_entry','compass_save_weekly','compass_save_elt_workspace','compass_save_commitment','compass_save_olt_workspace','compass_save_workplan','compass_create_workplan','compass_save_action_progress','compass_save_baseline','compass_complete_alert') then
  raise exception 'Return to your Admin account to use management controls' using errcode='42501';
 end if;
 if writing and not s.allow_writes then raise exception 'Viewing only. Reopen this workspace with saving enabled to make changes.' using errcode='42501'; end if;
 -- Scope identity to this transaction and only to the explicit operations below.
 -- Both claim representations are restored before returning or propagating errors.
 perform set_config('request.jwt.claim.sub',s.target_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',s.target_id,'role','authenticated')::text,true);
 begin
  case operation
when 'compass_quarterly' then result:=public.compass_quarterly((arguments->>'as_of')::date);
when 'compass_save_quarterly' then result:=public.compass_save_quarterly(arguments->'payload');
when 'compass_admin_kpi_evidence' then result:=public.compass_admin_kpi_evidence(arguments->>'metric_key',(arguments->>'plan_year')::integer);
when 'compass_admin_save_kpi_draft' then result:=public.compass_admin_save_kpi_draft(arguments->'payload');
when 'compass_admin_unlock_kpi' then result:=public.compass_admin_unlock_kpi(arguments->'payload');
when 'compass_admin_publish_kpi' then result:=public.compass_admin_publish_kpi(arguments->'payload');
when 'compass_admin_save_kpi_relationship' then result:=public.compass_admin_save_kpi_relationship(arguments->'payload');
when 'compass_admin_save_annual_objective' then result:=public.compass_admin_save_annual_objective(arguments->'payload');
when 'compass_admin_save_annual_target' then perform public.compass_admin_save_annual_target(arguments->'payload');result:='{}';
when 'compass_admin_end_kpi_relationship' then perform public.compass_admin_end_kpi_relationship(arguments->'payload');result:='{}';
   when 'compass_commitments' then result:=public.compass_commitments((arguments->>'as_of')::date);
   when 'compass_save_commitment' then result:=public.compass_save_commitment(arguments->'payload');
   when 'compass_olt_workspace' then result:=public.compass_olt_workspace((arguments->>'as_of')::date);
   when 'compass_save_olt_workspace' then result:=public.compass_save_olt_workspace(arguments->'payload');
   when 'compass_workplans' then result:=public.compass_workplans((arguments->>'plan_year')::integer);
   when 'compass_create_workplan' then result:=public.compass_create_workplan(arguments->'payload');
   when 'compass_save_workplan' then result:=public.compass_save_workplan(arguments->'payload');
  when 'compass_attention_context' then result:=public.compass_attention_context();
  when 'compass_baseline_context' then result:=public.compass_baseline_context(arguments->>'metric_key');
  when 'compass_scorecard_range' then result:=public.compass_scorecard_range((arguments->>'start_date')::date,(arguments->>'end_date')::date);
  when 'compass_save_action_progress' then result:=public.compass_save_action_progress(arguments->'payload');
  when 'compass_save_baseline' then perform public.compass_save_baseline(arguments->'payload');result:='{}';
  when 'compass_complete_alert' then perform public.compass_complete_alert(arguments->'payload');result:='{}';
   when 'compass_elt_workspace' then result:=public.compass_elt_workspace((arguments->>'as_of')::date);
   when 'compass_save_elt_workspace' then result:=public.compass_save_elt_workspace(arguments->'payload');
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



alter function compass_private.person_departments(uuid) owner to postgres;
alter function compass_private.workplan_authorizations(text) owner to postgres;
alter function public.compass_admin_save_department(jsonb) owner to postgres;
alter function public.compass_create_workplan(jsonb) owner to postgres;
insert into compass_private.releases(version) values('20261202_position_departments_authorization') on conflict do nothing;
commit;
