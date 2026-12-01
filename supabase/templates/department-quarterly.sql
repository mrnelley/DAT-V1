-- Department-scoped KPI authority and durable workplan ownership.
begin;
set local lock_timeout='10s';
alter table compass_private.reporting_alerts drop constraint if exists reporting_alert_page;
alter table compass_private.reporting_alerts add constraint reporting_alert_page check(destination<>'page' or (page_key is not null and page_key=any(array['leadership','olt','quarterly','workplans','weekly','annual','strategic','profile','learn','admin'])));
alter table compass_private.metric_entries add column if not exists admin_period_override boolean not null default false;
alter table compass_private.positions add column if not exists head_departments text[] not null default '{}';
alter table compass_private.departmental_priorities add column if not exists owner_ids uuid[] not null default '{}';
alter table compass_private.departmental_priorities add column if not exists project_links jsonb not null default '[]';
create table if not exists compass_private.workplan_kpi_owners (
 priority_id text not null references compass_private.departmental_priorities(id),
 metric_id text not null references compass_private.metric_definitions(id),
 user_id uuid not null references compass_private.members(user_id),
 primary key(priority_id,metric_id,user_id)
);
alter table compass_private.workplan_kpi_owners enable row level security;
revoke all on compass_private.workplan_kpi_owners from public,anon,authenticated;
alter table compass_private.annual_objectives add column if not exists owner_departments text[] not null default '{}';

-- Explicit leadership positions, never a blanket grant to an OLT/ELT member or Admin.
do $$ begin
 if not exists(select 1 from compass_private.releases where version='20261201_department_quarterly') then
 update compass_private.positions p set head_departments=array[x.department],department=coalesce(p.department,x.department)
 from (values ('VP of Impact & Advancement','Community Relations'),('Chief Financial Officer','Finance'),('Director of Human Resources','Human Resources'),('Director of Resident Services','Resident Services'),('Sr. VP of Real Estate Development','Real Estate Development'),('Director of Property Management','Property Management')) x(title,department)
 where p.title=x.title and p.roles && array['olt','elt'];
 end if;
end; $$;
create or replace function compass_private.head_departments() returns text[] language sql stable security definer set search_path='' as $$
 select coalesce(array_agg(distinct d.department),'{}') from compass_private.members m
 join compass_private.position_assignments a on a.user_id=m.user_id
 join compass_private.positions p on p.id=a.position_id and p.active and p.roles && array['olt','elt']
 cross join unnest(p.head_departments) d(department)
 where m.user_id=auth.uid() and m.active and m.write_metrics is distinct from false;
$$;
create or replace function compass_private.kpi_owner_departments(metric_key text,plan_year integer default null) returns text[] language sql stable security definer set search_path='' as $$
 select coalesce(array_agg(distinct department),'{}') from (
 select department from compass_private.kpi_department_owners where metric_id=metric_key
 union select jsonb_array_elements_text(configuration->'ownerDepartments') from compass_private.kpi_method_versions
 where metric_id=metric_key and state='published' and (plan_year is null or configuration->>'year'=plan_year::text)
 ) owners;
$$;
create or replace function compass_private.can_manage_kpi(metric_key text,plan_year integer default null) returns boolean language sql stable security definer set search_path='' as $$
 select compass_private.head_departments() && compass_private.kpi_owner_departments(metric_key,plan_year);
$$;
create or replace function compass_private.can_report_kpi(metric_key text,plan_year integer default null) returns boolean language sql stable security definer set search_path='' as $$
 select compass_private.can_manage_kpi(metric_key,plan_year) or exists(
 select 1 from compass_private.workplan_kpi_owners o join compass_private.departmental_priorities p on p.id=o.priority_id and p.active
 join compass_private.members m on m.user_id=o.user_id and m.active and m.write_metrics is distinct from false
 where o.metric_id=metric_key and o.user_id=auth.uid() and (plan_year is null or p.year=plan_year));
$$;
create or replace function compass_private.mvp_access() returns boolean language sql stable security definer set search_path='' as $$
 select compass_private.is_admin() or compass_private.person_roles(auth.uid()) && array['elt','olt','executive']
 or exists(select 1 from compass_private.members m where m.user_id=auth.uid() and m.active and (
 exists(select 1 from compass_private.departmental_priorities p where p.active and m.user_id=any(p.owner_ids)) or exists(select 1 from compass_private.workplan_kpi_owners where user_id=m.user_id)));
$$;
create or replace function compass_private.can_access_metric(measure text,reporting_department text,writing boolean default false) returns boolean language sql stable security definer set search_path='' as $$
 select compass_private.can_read_metrics() and exists(select 1 from compass_private.metric_definitions where id=measure and active)
 and exists(select 1 from compass_private.departments where name=reporting_department)
 and (not writing or (compass_private.can_report_kpi(measure) and reporting_department=any(compass_private.kpi_owner_departments(measure))));
$$;
create or replace function compass_private.can_edit_workplan(department_name text) returns boolean language sql stable security definer set search_path='' as $$select department_name=any(compass_private.head_departments());$$;
create or replace function compass_private.can_edit_tactic(tactic_key text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from compass_private.departmental_priorities p join compass_private.members m on m.user_id=auth.uid() and m.active where p.id=tactic_key and p.active and (compass_private.can_edit_workplan(p.department) or m.user_id=any(p.owner_ids)));
$$;
create or replace function compass_private.can_edit_leadership() returns boolean language sql stable security definer set search_path='' as $$
 select compass_private.person_roles(auth.uid()) && array['olt','elt'] and exists(select 1 from compass_private.members where user_id=auth.uid() and active and write_weekly is distinct from false);
$$;
create or replace function compass_private.person_name(person_id uuid) returns text language sql stable security definer set search_path='' as $$
 select coalesce(nullif(p.display_name,''),nullif(u.raw_user_meta_data->>'full_name',''),nullif(u.raw_user_meta_data->>'name',''),nullif(u.raw_user_meta_data->'custom_claims'->>'name',''),
 initcap(left(split_part(u.email,'@',1),1))||'. '||initcap(substring(split_part(u.email,'@',1) from 2)))
 from auth.users u left join compass_private.profiles p on p.user_id=u.id where u.id=person_id;
$$;
create or replace function compass_private.assert_kpi_configuration(metric_key text,cfg jsonb) returns void language plpgsql security definer set search_path='' as $$
declare owners text[]; old_owners text[]; mine text[]:=compass_private.head_departments();
begin
 select coalesce(array_agg(value),'{}') into owners from jsonb_array_elements_text(cfg->'ownerDepartments');
 old_owners:=compass_private.kpi_owner_departments(metric_key,(cfg->>'year')::integer);
 if not owners && mine or (exists(select 1 from compass_private.metric_definitions where id=metric_key) and not compass_private.can_manage_kpi(metric_key,(cfg->>'year')::integer)) then raise exception 'Department-head authority required for this KPI' using errcode='42501'; end if;
 if exists(select 1 from unnest(owners||old_owners) d where not d=any(mine) and (d=any(owners))<>(d=any(old_owners))) then raise exception 'Another department head must approve a change to their ownership' using errcode='42501'; end if;
end; $$;
revoke all on function compass_private.head_departments(),compass_private.kpi_owner_departments(text,integer),compass_private.can_manage_kpi(text,integer),compass_private.can_report_kpi(text,integer),compass_private.can_edit_tactic(text),compass_private.person_name(uuid),compass_private.assert_kpi_configuration(text,jsonb) from public,anon,authenticated;

alter table compass_private.workplan_kpi_owners owner to postgres;
alter function compass_private.head_departments() owner to postgres;
alter function compass_private.kpi_owner_departments(text,integer) owner to postgres;
alter function compass_private.can_manage_kpi(text,integer) owner to postgres;
alter function compass_private.can_report_kpi(text,integer) owner to postgres;
alter function compass_private.can_edit_tactic(text) owner to postgres;
alter function compass_private.person_name(uuid) owner to postgres;
alter function compass_private.assert_kpi_configuration(text,jsonb) owner to postgres;
