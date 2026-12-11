-- Apply after 20261208_owner_signals.sql, before deploying the matching frontend.
begin;
set local lock_timeout='10s';
-- Preserve all existing head assignments; the CFO also heads Property Management.
update compass_private.positions
set head_departments=array(select distinct d from unnest(head_departments || array['Finance','Property Management']) d order by d),
    revision=revision+1
where active and title='Chief Financial Officer'
  and not array['Finance','Property Management'] <@ head_departments;

-- Score viewing is independent of permission to edit KPI results.
create or replace function compass_private.submission_head_departments()
returns text[] language sql stable security definer set search_path='' as $$
 select coalesce(array_agg(distinct d.department),'{}')
 from compass_private.members m
 join compass_private.position_assignments a on a.user_id=m.user_id
 join compass_private.positions p on p.id=a.position_id and p.active
 cross join unnest(p.head_departments) d(department)
 where m.user_id=auth.uid() and m.active;
$$;
revoke all on function compass_private.submission_head_departments() from public,anon,authenticated;
alter function compass_private.submission_head_departments() owner to postgres;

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

 'points',case when m.user_id=auth.uid() or compass_private.is_admin() or compass_private.person_roles(auth.uid()) && array['executive'] or compass_private.submission_head_departments() && compass_private.person_departments(m.user_id)

 then 100+(select coalesce(sum(points),0) from compass_private.person_weekly_points where user_id=m.user_id) else null end) order by u.email),'[]') into people

 from compass_private.members m join auth.users u on u.id=m.user_id left join compass_private.profiles pr on pr.user_id=m.user_id

 left join compass_private.positions p on p.id=m.primary_position_id

 where m.active and (compass_private.person_roles(m.user_id) && array['elt','olt','executive'] or m.user_id=auth.uid() or compass_private.submission_head_departments() && compass_private.person_departments(m.user_id));

 return jsonb_build_object('week',selected_week,'userId',auth.uid(),'positionId',auth.uid(),'positionTitle',(select position_title from compass_private.members where user_id=auth.uid()),

 'headDepartments',to_jsonb(compass_private.submission_head_departments()),'people',people,'positions',people,'actionPositions',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title)),'[]') from compass_private.positions where active and position_kind<>'property_manager'),

 'boundaries',(select to_jsonb(b) from compass_private.weekly_boundaries(selected_week) b),

 'objectives',(select coalesce(jsonb_agg(to_jsonb(o) order by sort_order,title),'[]') from compass_private.enterprise_objectives o where active),
 'objectiveHistory',(select coalesce(jsonb_agg(to_jsonb(o) order by period,title),'[]') from compass_private.enterprise_objectives o where not active),

 'departmentalObjectives',(select coalesce(jsonb_agg(to_jsonb(d) order by department,title),'[]') from compass_private.departmental_priorities d where active and year=extract(year from selected_week)),

 'kpis',(select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'scope',m.scope)),'[]') from compass_private.metric_definitions m join compass_private.kpi_annual_plans p on p.metric_id=m.id and p.year=extract(year from selected_week) where m.active),

 'records',(select coalesce(jsonb_agg(jsonb_build_object('userId',r.user_id,'positionId',r.user_id,'revision',r.revision,'submittedRevision',r.submitted_revision,

 'draft',case when r.user_id=auth.uid() or compass_private.is_admin() then r.draft else null end,'submitted',r.submitted,'firstAt',r.first_submitted_at,'lastAt',r.last_submitted_at,'expected',r.expected,'exempt',r.exempt)),'[]') from compass_private.person_weekly_reports r where week=selected_week),

 'events',(select coalesce(jsonb_agg(jsonb_build_object('userId',user_id,'positionId',user_id,'week',week,'points',points,'outcome',outcome)),'[]') from compass_private.person_weekly_points where extract(year from week)=extract(year from selected_week)

 and (user_id=auth.uid() or compass_private.is_admin() or compass_private.person_roles(auth.uid()) && array['executive'] or compass_private.submission_head_departments() && compass_private.person_departments(user_id))));

end; $function$;

insert into compass_private.releases(version) values('20261208_submission_department_heads');
notify pgrst,'reload schema';
commit;
