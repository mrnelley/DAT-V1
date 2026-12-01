-- Current enterprise priorities are independent of quarterly Must Get Dones.
begin;
set local lock_timeout='10s';
alter table compass_private.enterprise_objectives add column if not exists sort_order integer not null default 0;
do $catalog$ begin
if not exists(select 1 from compass_private.releases where version='20261201_weekly_alignment') then
 update compass_private.enterprise_objectives set active=false where active;
 insert into compass_private.enterprise_objectives(id,title,pillar_id,area,period,active,sort_order) values
 ('enterprise-revenue','Enterprise Revenue','','Enterprise priorities','Current',true,1),
 ('robust-pipeline','Robust Pipeline','','Enterprise priorities','Current',true,2),
 ('employee-retention-satisfaction','Employee Retention & Satisfaction','','Enterprise priorities','Current',true,3),
 ('operational-efficiency','Operational Efficiency','','Enterprise priorities','Current',true,4),
 ('resident-experience-customer-service','Resident Experience | Customer Service','','Enterprise priorities','Current',true,5)
 on conflict(id) do update set title=excluded.title,period=excluded.period,active=true,sort_order=excluded.sort_order;
end if; end; $catalog$;
CREATE OR REPLACE FUNCTION compass_private.validate_weekly_document(document jsonb, finalizing boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare entry jsonb; task jsonb; enterprise_count integer := 0;
begin
 if jsonb_typeof(document) is distinct from 'object' or jsonb_typeof(document->'entries') is distinct from 'array'
 or jsonb_array_length(document->'entries')>12 or length(document::text)>100000 then raise exception 'Invalid weekly record'; end if;
 if length(coalesce(document->>'note',''))>2000 then raise exception 'Weekly context is too long'; end if;
 -- Legacy submissions remain readable; newly typed entries have explicit links.
 for entry in select value from jsonb_array_elements(document->'entries') loop
  if finalizing and nullif(entry->>'objectiveId','') is null and nullif(entry->>'departmentPriorityId','') is null then raise exception 'Link an enterprise priority, a department workplan priority, or both'; end if;
  if entry ? 'commitmentType' and coalesce(entry->>'commitmentType','') not in ('enterprise','department') then raise exception 'Choose a commitment type'; end if;
  if nullif(entry->>'departmentPriorityId','') is not null and not exists(select 1 from compass_private.departmental_priorities d where d.id=entry->>'departmentPriorityId' and d.active) then raise exception 'Choose an active department workplan priority'; end if;
 end loop;
 if not finalizing then return; end if;
 if coalesce(document->>'capacity','') not in ('enterprise','capacity') then raise exception 'Choose your enterprise capacity'; end if;
 for entry in select value from jsonb_array_elements(document->'entries') loop
  if length(trim(coalesce(entry->>'title',''))) not between 1 and 250
    or length(trim(coalesce(entry->>'desiredResult',''))) not between 1 and 2000 then raise exception 'Each priority needs a title and desired result'; end if;
  if coalesce(entry->>'due','') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'A priority due date is required'; end if;
  perform (entry->>'due')::date;
  if coalesce(entry->>'status','') not in ('good','watch','risk') then raise exception 'Invalid priority status'; end if;
  if coalesce(entry->>'objectiveId','')<>'' then
   if not exists(select 1 from compass_private.enterprise_objectives where id=entry->>'objectiveId') then raise exception 'Unknown enterprise objective'; end if;
   enterprise_count := enterprise_count+1;
  end if;
  if jsonb_typeof(entry->'tasks') is distinct from 'array' or jsonb_array_length(entry->'tasks')>30 then raise exception 'Invalid action items'; end if;
  for task in select value from jsonb_array_elements(entry->'tasks') loop
   if length(trim(coalesce(task->>'title',''))) not between 1 and 250
    or coalesce(task->>'status','') not in ('open','in_progress','complete','blocked','cancelled')
    or not exists(select 1 from compass_private.positions where id=task->>'owner' and active) then raise exception 'Action items need a title, responsible position and status'; end if;
   if coalesce(task->>'due','') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'An action item due date is required'; end if;
   perform (task->>'due')::date;
  end loop;
 end loop;
 if document->>'capacity'='enterprise' and enterprise_count=0 then raise exception 'Link a priority to an enterprise objective or choose the capacity option'; end if;
 if document->>'capacity'='capacity' and enterprise_count>0 then raise exception 'Remove enterprise links before submitting an opt-out'; end if;
end; $function$;

CREATE OR REPLACE FUNCTION public.compass_save_weekly(payload jsonb, finalizing boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare person_id uuid:=coalesce((payload->>'userId')::uuid,(payload->>'positionId')::uuid,auth.uid());
 reporting_week date:=(payload->>'week')::date; document jsonb:=payload->'draft'; r compass_private.person_weekly_reports;
 entry jsonb; kpi text; stamp timestamptz:=clock_timestamp();
begin
 if not compass_private.person_weekly_access(person_id,true) then raise exception 'You cannot edit another person''s weekly report' using errcode='42501'; end if;
 if not exists(select 1 from compass_private.members where user_id=person_id and active) then raise exception 'Choose an active person'; end if;
 perform compass_private.validate_weekly_document(document,finalizing);
 -- The two links are independent; retain the legacy type only for compatibility.
 document:=jsonb_set(document,'{entries}',coalesce((select jsonb_agg(e||jsonb_build_object('commitmentType',case when nullif(e->>'objectiveId','') is not null then 'enterprise' else 'department' end) order by n) from jsonb_array_elements(document->'entries') with ordinality a(e,n)),'[]'));
 if exists(select 1 from jsonb_array_elements(document->'entries') e where nullif(e->>'id','') is null)
 or (select count(*)<>count(distinct e->>'id') from jsonb_array_elements(document->'entries') e) then raise exception 'Every weekly priority needs a unique ID'; end if;
 for entry in select value from jsonb_array_elements(document->'entries') loop
  if jsonb_typeof(coalesce(entry->'kpiIds','[]'))<>'array' then raise exception 'Choose affected KPIs'; end if;
  if finalizing and jsonb_array_length(coalesce(entry->'kpiIds','[]'))=0 and not exists(select 1 from compass_private.departmental_priorities where entry->>'commitmentType'='department' and nullif(entry->>'objectiveId','') is null and id=entry->>'departmentPriorityId' and year=extract(year from reporting_week) and source_content is not null and cardinality(metric_ids)=0) then raise exception 'Choose at least one KPI affected by each weekly priority'; end if;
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
 -- Retired links may survive on the same saved priority, never on newly created work.
 for entry in select value from jsonb_array_elements(document->'entries') loop
  if nullif(entry->>'objectiveId','') is not null and not exists(select 1 from compass_private.enterprise_objectives where id=entry->>'objectiveId' and active)
   and not exists(select 1 from jsonb_array_elements(coalesce(r.draft->'entries','[]')||coalesce(r.submitted->'entries','[]')) old where old->>'id'=entry->>'id' and old->>'objectiveId'=entry->>'objectiveId') then
   raise exception 'Choose a current enterprise priority for new work';
  end if;
 end loop;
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

 'positionTitle',p.title,'department',p.department,'departments',m.departments,'canEdit',compass_private.person_weekly_access(m.user_id,true),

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

insert into compass_private.releases(version) values('20261201_weekly_alignment') on conflict do nothing;
notify pgrst,'reload schema';
commit;
