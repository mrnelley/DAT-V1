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

CREATE OR REPLACE FUNCTION "public"."compass_admin_save_kpi_draft"("payload" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare metric_key text:=payload->>'metricId'; cfg jsonb:=payload->'configuration'; draft compass_private.kpi_method_versions; saved compass_private.kpi_method_versions;
begin
 perform compass_private.assert_kpi_configuration(metric_key,cfg);
 if nullif(metric_key,'') is null or jsonb_typeof(cfg) is distinct from 'object' then raise exception 'Choose a KPI and enter its setup'; end if;
 perform pg_advisory_xact_lock(hashtextextended('kpi-method:'||metric_key,0));
 if length(trim(coalesce(cfg->>'name',''))) not between 1 and 250 then raise exception 'Enter a KPI name'; end if;
 insert into compass_private.metric_definitions(id,name) values(metric_key,trim(cfg->>'name')) on conflict(id) do nothing;
 select * into draft from compass_private.kpi_method_versions where metric_id=metric_key and state='draft' and configuration->>'year'=cfg->>'year' for update;
 if exists(select 1 from compass_private.kpi_aliases where alias_id=metric_key) then raise exception 'Use the existing shared KPI'; end if;
 if draft.revision is distinct from (payload->>'expectedRevision')::integer then
  if draft.configuration=cfg then return to_jsonb(draft); end if;
  raise exception 'This draft changed. Refresh planning before saving';
 end if;
 if draft.id is null then
  if exists(select 1 from compass_private.kpi_method_versions where metric_id=metric_key and state='published' and configuration->>'year'=cfg->>'year') then raise exception 'Unlock this KPI for a dated change first'; end if;
  insert into compass_private.kpi_method_versions(metric_id,version,state,effective_from,configuration,change_reason,created_by)
  values(metric_key,(select coalesce(max(version),0)+1 from compass_private.kpi_method_versions where metric_id=metric_key),'draft',(cfg->>'effectiveFrom')::date,cfg,coalesce(payload->>'changeReason','Initial setup'),auth.uid()) returning * into saved;
 else
  update compass_private.kpi_method_versions set configuration=cfg,effective_from=(cfg->>'effectiveFrom')::date,change_reason=coalesce(payload->>'changeReason',change_reason),revision=revision+1 where id=draft.id returning * into saved;
 end if;
 return to_jsonb(saved);
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_admin_unlock_kpi"("payload" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare prior compass_private.kpi_method_versions; saved compass_private.kpi_method_versions; start_date date; plan_year integer; next_version integer;
begin
 if not (compass_private.can_manage_kpi(payload->>'metricId')) then raise exception 'Department-head authority required for this KPI' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('kpi-method:'||(payload->>'metricId'),0));
 select * into strict prior from compass_private.kpi_method_versions where metric_id=payload->>'metricId' and id=(payload->>'publishedVersionId')::uuid and state='published';
 plan_year:=(prior.configuration->>'year')::integer;
 if exists(select 1 from compass_private.kpi_method_versions where metric_id=prior.metric_id and state='published' and configuration->>'year'=plan_year::text and (effective_from,version)>(prior.effective_from,prior.version)) then raise exception 'Published rules changed. Refresh before unlocking'; end if;
 select * into saved from compass_private.kpi_method_versions where metric_id=prior.metric_id and state='draft' and configuration->>'year'=plan_year::text;
 if found then return to_jsonb(saved); end if;
 if length(trim(coalesce(payload->>'reason','')))<5 then raise exception 'Describe why the rules need to change'; end if;
 start_date:=greatest((date_trunc('month',prior.effective_from)+interval '1 month')::date,
 case when plan_year=extract(year from current_date) then date_trunc('month',current_date)::date else make_date(plan_year,1,1) end,
 coalesce((select (date_trunc('month',max(observed_on))+interval '1 month')::date from compass_private.metric_entries where metric_id=prior.metric_id and extract(year from observed_on)=plan_year),make_date(plan_year,1,1)));
 if extract(year from start_date)<>plan_year then raise exception 'No unreported month remains in %. Existing results can be corrected without changing their rules.',plan_year; end if;
 select coalesce(max(version),0)+1 into next_version from compass_private.kpi_method_versions where metric_id=prior.metric_id;
 insert into compass_private.kpi_method_versions(metric_id,version,state,effective_from,configuration,change_reason,created_by)
 values(prior.metric_id,next_version,'draft',start_date,prior.configuration||jsonb_build_object('effectiveFrom',start_date),trim(payload->>'reason'),auth.uid()) returning * into saved;
 insert into compass_private.admin_events(actor_id,action,subject,after_record) values(auth.uid(),'kpi_change_draft_opened',prior.metric_id,to_jsonb(saved));return to_jsonb(saved);
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_admin_publish_kpi"("payload" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare draft compass_private.kpi_method_versions; prior compass_private.kpi_method_versions; cfg jsonb; owner_name text; first_date date; latest_result date; plan_year integer;
begin
 if not (compass_private.can_manage_kpi((select metric_id from compass_private.kpi_method_versions where id=(payload->>'draftId')::uuid))) then raise exception 'Department-head authority required for this KPI' using errcode='42501'; end if;
 select metric_id into owner_name from compass_private.kpi_method_versions where id=(payload->>'draftId')::uuid;
 perform pg_advisory_xact_lock(hashtextextended('kpi-method:'||owner_name,0));
 select * into strict draft from compass_private.kpi_method_versions where id=(payload->>'draftId')::uuid for update;
 if draft.state='published' then return to_jsonb(draft); end if;
 if draft.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'Draft changed. Review it again before publishing'; end if;
 cfg:=draft.configuration; perform compass_private.assert_kpi_configuration(draft.metric_id,cfg); if cfg->>'formula'='weighted_blend' then perform compass_private.validate_kpi_blend(cfg); end if;
 if cfg->>'reportingMode'='snapshot' and (cfg->>'formula' is distinct from 'reported' or cfg->>'aggregation' is distinct from 'latest') then raise exception 'Direct reporting uses the reported value and latest result'; end if;
 if cfg->'baseline' is not null and cfg->'baseline'<>'null'::jsonb and (cfg->'baseline'->>'value' is null or (cfg->'baseline'->>'value')::numeric::text in ('NaN','Infinity','-Infinity') or nullif(cfg->'baseline'->>'date','') is null) then raise exception 'An opening balance requires a finite value and date'; end if;
  first_date:=(cfg->>'startsOn')::date; plan_year:=(cfg->>'year')::integer;
 if first_date is null or plan_year is null or plan_year not between 2026 and 2100 or draft.effective_from<first_date or extract(year from draft.effective_from)<>plan_year then raise exception 'Choose valid tracking and effective dates within the planning year'; end if;
 if length(trim(coalesce(cfg->>'definition','')))=0 or length(trim(coalesce(cfg->>'sourceNote','')))=0 then raise exception 'Describe the KPI and its data source'; end if;
 if coalesce(cfg->>'scope','') not in ('enterprise','department') or coalesce(cfg->>'visualization','') not in ('line','bar','number','progress') or nullif(cfg->>'unit','') is null then raise exception 'Choose the KPI scope, unit and display'; end if;
 if not exists(select 1 from compass_private.annual_objectives where id=(cfg->>'annualObjectiveId')::uuid and year=plan_year and active) then raise exception 'Choose an annual objective for this year'; end if;
 if jsonb_typeof(cfg->'ownerDepartments') is distinct from 'array' or jsonb_array_length(cfg->'ownerDepartments')=0 then raise exception 'Choose the owning departments'; end if;
 if coalesce(cfg->>'formula','') not in ('reported','percentage','ratio','difference','growth','weighted_blend') or coalesce(cfg->>'aggregation','') not in ('latest','sum','cumulative','average','weighted_rate','ratio_of_totals') then raise exception 'Choose a supported calculation'; end if;
 if cfg->>'formula' in ('percentage','growth','weighted_blend') and cfg->>'unit'<>'percent' then raise exception 'Percentage calculations use percent units'; end if;
 if cfg->>'aggregation' in ('sum','cumulative') and (cfg->>'unit' in ('percent','ratio','days') or cfg->>'formula' in ('percentage','ratio','growth')) then raise exception 'Rates, ratios and changes cannot be added'; end if;
 if (cfg->>'aggregation'='weighted_rate' and cfg->>'formula'<>'percentage') or (cfg->>'aggregation'='ratio_of_totals' and cfg->>'formula'<>'ratio') then raise exception 'The monthly rule does not match the calculation'; end if;
 if (cfg->>'formula'='reported' and nullif(trim(cfg->'inputLabels'->>'value'),'') is null) or (cfg->>'formula' not in ('reported','weighted_blend') and (nullif(trim(cfg->'inputLabels'->>'numerator'),'') is null or nullif(trim(cfg->'inputLabels'->>'denominator'),'') is null)) then raise exception 'Name the required inputs'; end if;
 select * into prior from compass_private.kpi_method_versions where metric_id=draft.metric_id and state='published' and configuration->>'year'=plan_year::text order by effective_from desc,version desc limit 1;
 select max(observed_on) into latest_result from compass_private.metric_entries where metric_id=draft.metric_id and extract(year from observed_on)=plan_year;
 if prior.id is not null then
  -- Units may change in a dated admin version; earlier results retain their method version.
  if first_date is distinct from (prior.configuration->>'startsOn')::date then raise exception 'The original tracking start is locked'; end if;
  if draft.effective_from<=prior.effective_from or extract(day from draft.effective_from)<>1 or (latest_result is not null and draft.effective_from<(date_trunc('month',latest_result)+interval '1 month')::date) then raise exception 'New rules must start after the latest reported month'; end if;
 end if;
 if not exists(select 1 from compass_private.kpi_method_versions where metric_id=draft.metric_id and state='published' and effective_from>draft.effective_from) then
 update compass_private.metric_definitions set name=cfg->>'name',definition=cfg->>'definition',scope=cfg->>'scope',department=nullif(nullif(cfg->>'relatedDepartment',''),'Operations'),unit=cfg->>'unit',aggregation=cfg->>'aggregation',visualization=cfg->>'visualization',tracking_starts_on=first_date,revision=revision+1 where id=draft.metric_id;
 delete from compass_private.kpi_department_owners where metric_id=draft.metric_id;
 for owner_name in select distinct jsonb_array_elements_text(cfg->'ownerDepartments') loop if owner_name<>'Operations' then insert into compass_private.kpi_department_owners values(draft.metric_id,owner_name); end if; end loop;
 end if;
 insert into compass_private.kpi_annual_plans values(draft.metric_id,plan_year,(cfg->>'annualObjectiveId')::uuid) on conflict(metric_id,year) do update set annual_objective_id=excluded.annual_objective_id;
 if cfg->'target' is not null and cfg->'target'<>'null'::jsonb then
  if coalesce(cfg->'target'->>'operator','') not in ('gte','gt','lte','lt') or cfg->'target'->>'value' is null or (cfg->'target'->>'value')::numeric::text in ('NaN','Infinity','-Infinity') then raise exception 'Enter a finite target and comparison'; end if;
 end if;
 update compass_private.kpi_method_versions set state='published',published_at=clock_timestamp(),published_by=auth.uid(),revision=revision+1 where id=draft.id returning * into draft;
 insert into compass_private.admin_events(actor_id,action,subject,after_record) values(auth.uid(),'kpi_rules_published',draft.metric_id,to_jsonb(draft));
 return to_jsonb(draft);
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_admin_save_annual_target"("payload" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
 metric_key text:=payload->>'metricId';
 effective date:=(payload->>'effectiveMonth')::date;
 request_id uuid:=(payload->>'requestId')::uuid;
 prior compass_private.annual_kpi_targets;
 saved compass_private.annual_kpi_targets;
 previous_event jsonb;
begin
 if not (compass_private.can_manage_kpi(metric_key,extract(year from effective)::integer)) then raise exception 'Department-head authority required for this KPI' using errcode='42501'; end if;
 if request_id is null or coalesce(metric_key,'')='' or effective is null
    or extract(day from effective)<>1 or extract(year from effective) not between 2026 and 2100 then
  raise exception 'Choose a reporting month from 2026 onward for the target';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('annual-target-request:'||request_id::text,0));
 select after_record into previous_event from compass_private.admin_events
 where actor_id=auth.uid() and action='annual_kpi_target_saved' and after_record->>'requestId'=request_id::text;
 if found then
  if previous_event->'request'=payload then return; end if;
  raise exception 'This request already saved a different target. Reopen the target editor';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('annual-target:'||metric_key||':'||effective,0));
 if not exists(select 1 from compass_private.kpi_annual_plans p
  join compass_private.annual_objectives a on a.id=p.annual_objective_id and a.active
  join compass_private.metric_definitions m on m.id=p.metric_id and m.active
  where p.metric_id=metric_key and p.year=extract(year from effective)) then
  raise exception 'Connect this KPI to an annual objective before setting a target';
 end if;
 select * into prior from compass_private.annual_kpi_targets where metric_id=metric_key and effective_month=effective for update;
 if prior.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'The target changed. Refresh the scorecard before saving'; end if;
 if coalesce(payload->>'operator','') not in ('gte','gt','lte','lt') or payload->>'value' is null or (payload->>'value')::numeric::text in ('NaN','Infinity','-Infinity') then
  raise exception 'Enter a finite target value and choose how to compare it';
 end if;
 insert into compass_private.annual_kpi_targets(metric_id,effective_month,value,operator)
 values(metric_key,effective,(payload->>'value')::numeric,payload->>'operator')
 on conflict(metric_id,effective_month) do update set value=excluded.value,operator=excluded.operator,revision=prior.revision+1 returning * into saved;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record)
 values(auth.uid(),'annual_kpi_target_saved',metric_key,to_jsonb(prior),
  to_jsonb(saved)||jsonb_build_object('requestId',request_id,'request',payload));
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_admin_kpi_evidence"("metric_key" "text", "plan_year" integer) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
 if not (compass_private.can_manage_kpi(metric_key,plan_year)) then raise exception 'Department-head authority required for this KPI' using errcode='42501'; end if;
 return jsonb_build_object('totalEntries',(select count(*) from compass_private.metric_entries where metric_id=metric_key),'observations',(select coalesce(jsonb_agg(to_jsonb(e)||jsonb_build_object('metricId',e.metric_id,'kind',e.contribution_kind,'observedOn',e.observed_on,'period',to_char(e.period,'YYYY-MM'),'methodVersionId',e.method_version_id) order by observed_on),'[]') from compass_private.metric_entries e where metric_id=metric_key and extract(year from observed_on)=plan_year));
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_admin_save_kpi_relationship"("payload" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare saved compass_private.kpi_relationships; start_date date:=(payload->>'effectiveFrom')::date;
begin
 if not (compass_private.can_manage_kpi(payload->>'sourceMetricId')) then raise exception 'Department-head authority required for this KPI' using errcode='42501'; end if;
 if start_date is null then raise exception 'Choose when this connection starts'; end if;
 if not exists(select 1 from compass_private.kpi_method_versions where metric_id=payload->>'sourceMetricId' and state='published') or not exists(select 1 from compass_private.kpi_method_versions where metric_id=payload->>'targetMetricId' and state='published') then raise exception 'Publish both KPIs before connecting them'; end if;
 if start_date<greatest((select tracking_starts_on from compass_private.metric_definitions where id=payload->>'sourceMetricId'),(select tracking_starts_on from compass_private.metric_definitions where id=payload->>'targetMetricId')) then raise exception 'A connection cannot start before its KPIs are tracked'; end if;
 insert into compass_private.kpi_relationships(id,source_metric_id,target_metric_id,relationship_type,rationale,effective_from,created_by)
 values((payload->>'id')::uuid,payload->>'sourceMetricId',payload->>'targetMetricId',payload->>'relationshipType',trim(payload->>'rationale'),start_date,auth.uid())
 on conflict(id) do nothing returning * into saved;
 if saved.id is null then
 select * into strict saved from compass_private.kpi_relationships where id=(payload->>'id')::uuid;
 if saved.source_metric_id is distinct from payload->>'sourceMetricId' or saved.target_metric_id is distinct from payload->>'targetMetricId' or saved.relationship_type is distinct from payload->>'relationshipType' or saved.rationale is distinct from trim(payload->>'rationale') or saved.effective_from is distinct from start_date then raise exception 'This request already saved a different connection. Refresh planning'; end if;
 end if;
 insert into compass_private.admin_events(actor_id,action,subject,after_record) values(auth.uid(),'kpi_connection_saved',saved.id::text,to_jsonb(saved));
 return to_jsonb(saved);
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_admin_end_kpi_relationship"("payload" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
 if not (compass_private.can_manage_kpi((select source_metric_id from compass_private.kpi_relationships where id=(payload->>'id')::uuid))) then raise exception 'Department-head authority required for this KPI' using errcode='42501'; end if;
 if (payload->>'effectiveTo')::date is null or (payload->>'effectiveTo')::date<current_date then raise exception 'Choose today or a future date to end this connection'; end if;
 if exists(select 1 from compass_private.kpi_relationships where id=(payload->>'id')::uuid and effective_to=(payload->>'effectiveTo')::date and revision=(payload->>'expectedRevision')::integer+1) then return; end if;
 update compass_private.kpi_relationships set effective_to=(payload->>'effectiveTo')::date,ended_by=auth.uid(),revision=revision+1 where id=(payload->>'id')::uuid and revision=(payload->>'expectedRevision')::integer and effective_to is null;
 if not found then raise exception 'Connection changed. Refresh before ending it'; end if;
 insert into compass_private.admin_events(actor_id,action,subject,after_record) values(auth.uid(),'kpi_connection_ended',payload->>'id',payload);
end; $$;

CREATE OR REPLACE FUNCTION public.compass_save_metric_entry(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare method compass_private.kpi_method_versions; cfg jsonb; formula text; definition compass_private.metric_definitions; existing compass_private.metric_entries; saved compass_private.metric_entries;
 entry_id uuid:=(payload->>'id')::uuid; observation date:=(payload->>'observedOn')::date;
 entry_period date; numeric_value numeric; count_n numeric:=(payload->>'numerator')::numeric; count_d numeric:=(payload->>'denominator')::numeric;
 kind text:=coalesce(payload->>'contributionKind','result'); linked_user uuid:=(payload->>'weeklyUserId')::uuid;
 linked_week date:=(payload->>'weeklyWeek')::date; linked_priority text:=nullif(payload->>'priorityId','');
 admin_entry boolean:=compass_private.can_manage_kpi(payload->>'metricId'); period_override boolean:=false; dated_method_id uuid;
 component jsonb; component_value numeric; inputs jsonb:='{}'::jsonb;
 property_key uuid:=nullif(payload->>'propertyId','')::uuid; region_key uuid:=nullif(payload->>'regionId','')::uuid;
begin
 select * into definition from compass_private.metric_definitions where id=payload->>'metricId' and active;
 if not found then raise exception 'Unknown or inactive KPI'; end if;
 if not compass_private.can_access_metric(definition.id,payload->>'department',true) then raise exception 'KPI contribution access is disabled for this reporting department' using errcode='42501'; end if;
 if not compass_private.can_report_kpi(definition.id,substring(payload->>'period',1,4)::integer) then raise exception 'KPI ownership is required for this year' using errcode='42501'; end if;
 if not admin_entry and (date_trunc('month',observation)::date<>date_trunc('month',now() at time zone 'America/New_York')::date or observation>(now() at time zone 'America/New_York')::date) then raise exception 'Only the department head can change historical KPI records' using errcode='42501'; end if;
 if entry_id is null then raise exception 'A request ID is required'; end if;
 if coalesce(payload->>'period','') !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'Choose a reporting month'; end if;
 entry_period:=(payload->>'period'||'-01')::date;
 observation:=coalesce(observation,entry_period);
 if date_trunc('month',observation)::date<>entry_period then raise exception 'Observation date must be in the reporting month'; end if;
 if not admin_entry and not exists(select 1 from compass_private.kpi_annual_plans where metric_id=definition.id and year=extract(year from entry_period)) then raise exception 'Plan this KPI against an annual objective before recording progress'; end if;
 perform pg_advisory_xact_lock(hashtextextended('kpi-method:'||definition.id,0));
 method:=compass_private.kpi_method_at(definition.id,observation); dated_method_id:=method.id;
 if admin_entry then
  if nullif(payload->>'methodVersionId','') is not null then
   select * into method from compass_private.kpi_method_versions where id=(payload->>'methodVersionId')::uuid and metric_id=definition.id and state='published';
   if not found then raise exception 'Choose published rules for this KPI'; end if;
  elsif method.id is null then
   select * into method from compass_private.kpi_method_versions where metric_id=definition.id and state='published' order by effective_from desc,version desc limit 1;
  end if;
 end if;
 cfg:=coalesce(method.configuration,to_jsonb(definition)||jsonb_build_object('formula','reported','inputLabels',jsonb_build_object('value','Reported result')));
 period_override:=admin_entry and (method.id is null or method.id is distinct from dated_method_id or (cfg->>'year')::integer is distinct from extract(year from observation)::integer or observation<(cfg->>'startsOn')::date or not exists(select 1 from compass_private.kpi_annual_plans where metric_id=definition.id and year=extract(year from observation)));
 if not admin_entry and (method.id is null or (cfg->>'year')::integer<>extract(year from observation) or observation<(cfg->>'startsOn')::date) then raise exception 'This KPI is not yet tracking results on that date. Publish its calculation rules first'; end if;
 if (admin_entry or cfg->>'reportingMode'='snapshot' or (cfg->>'year')::integer>=2027) and kind='result' then
  payload:=payload||jsonb_build_object('description',coalesce(nullif(trim(payload->>'description'),''),'Reported KPI update'));
 end if;
 if definition.id='community-relations-1' and kind='result' and cfg->>'reportingMode' is distinct from 'snapshot' and nullif(payload->>'categoryId','') is null then raise exception 'Choose a contribution category'; end if;
 formula:=coalesce(cfg->>'formula','reported');
 if kind='support' then numeric_value:=0; count_n:=null; count_d:=null;
 elsif formula='weighted_blend' then
  perform compass_private.validate_kpi_blend(cfg);
  if jsonb_typeof(payload->'inputValues') is distinct from 'object' then raise exception 'Enter each reported component percentage'; end if;
  numeric_value:=0; count_n:=null; count_d:=null;
  for component in select value from jsonb_array_elements(cfg->'components') loop
   component_value:=(payload->'inputValues'->>(component->>'key'))::numeric;
   if component_value is null or component_value::text in ('NaN','Infinity','-Infinity') or component_value<0 or component_value>100 then raise exception 'Enter each component as a percentage from 0 to 100'; end if;
   inputs:=inputs||jsonb_build_object(component->>'key',component_value);
   numeric_value:=numeric_value+component_value*(component->>'weight')::numeric/100;
  end loop;
 elsif formula='reported' then numeric_value:=(payload->>'value')::numeric; count_n:=null; count_d:=null;
 else
  if count_n is null or count_d is null or count_n::text in ('NaN','Infinity','-Infinity') or count_d::text in ('NaN','Infinity','-Infinity') then raise exception 'Enter both named inputs as finite numbers'; end if;
  if formula in ('percentage','ratio','growth') and count_d=0 then raise exception 'The comparison amount cannot be zero'; end if;
  if formula='percentage' and (count_n<0 or count_d<=0) then raise exception 'Percentage counts must be non-negative and the eligible total must be positive'; end if;
  numeric_value:=case formula when 'percentage' then 100*count_n/count_d when 'ratio' then count_n/count_d when 'difference' then count_n-count_d when 'growth' then 100*(count_n-count_d)/abs(count_d) end;
 end if;
 if numeric_value is null or numeric_value::text in ('NaN','Infinity','-Infinity') then raise exception 'Enter a finite result'; end if;
 if cfg->>'unit'='percent' and formula<>'growth' and not coalesce((cfg->>'allowAbove100')::boolean,false) and (numeric_value<0 or numeric_value>100) then raise exception 'This KPI requires a percentage from 0 to 100'; end if;
 if linked_priority is not null or linked_user is not null or linked_week is not null then
  if linked_user is null or linked_week is null or linked_priority is null or not compass_private.person_weekly_access(linked_user,true) then raise exception 'Choose one of your submitted weekly priorities' using errcode='42501'; end if;
  if not exists(select 1 from compass_private.person_weekly_reports r cross join lateral jsonb_array_elements(r.submitted->'entries') e
   where r.user_id=linked_user and r.week=linked_week and e->>'id'=linked_priority and (e->'kpiIds') ? definition.id) then raise exception 'Submit this priority with its KPI link before recording progress'; end if;
 end if;
 if property_key is not null then
  if not exists(select 1 from compass_private.properties where id=property_key and active and region_id is not null) then raise exception 'Assign the property to a region before reporting'; end if;
  select region_id into region_key from compass_private.properties where id=property_key;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(entry_id::text,0));
 select * into existing from compass_private.metric_entries where id=entry_id for update;
 if found then
  if not admin_entry and existing.method_version_id is distinct from method.id then raise exception 'The observation date belongs to different locked rules. Create a new result instead'; end if;
  if existing.metric_id<>definition.id or existing.department<>payload->>'department' then raise exception 'Entry identity cannot change'; end if;
  if existing.created_by<>auth.uid() and not admin_entry then raise exception 'Only its contributor or the KPI department head can correct this entry' using errcode='42501'; end if;
  if not(payload ? 'expectedRevision') then
   if existing.method_version_id is not distinct from method.id and existing.input_values=inputs and existing.value=numeric_value and existing.numerator is not distinct from count_n and existing.denominator is not distinct from count_d
   and existing.observed_on=observation and existing.description=trim(payload->>'description') and existing.contribution_kind=kind
   and existing.category_id is not distinct from nullif(payload->>'categoryId','') and existing.priority_id is not distinct from linked_priority
   and existing.weekly_user_id is not distinct from linked_user and existing.weekly_week is not distinct from linked_week
   and existing.property_id is not distinct from property_key and existing.region_id is not distinct from region_key then return to_jsonb(existing); end if;
   raise exception 'Entry already exists; use Correct entry';
  end if;
  if existing.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'Entry changed; reload before saving'; end if;
  update compass_private.metric_entries set method_version_id=method.id,admin_period_override=period_override,period=entry_period,observed_on=observation,value=numeric_value,numerator=count_n,denominator=count_d,input_values=inputs,
  description=trim(payload->>'description'),category_id=nullif(payload->>'categoryId',''),contribution_kind=kind,
  updated_at=clock_timestamp(),updated_by=auth.uid(),revision=revision+1,property_id=property_key,region_id=region_key
  where id=entry_id returning * into saved;
 else
  if payload ? 'expectedRevision' then raise exception 'Entry no longer exists'; end if;
  insert into compass_private.metric_entries(id,metric_id,department,period,observed_on,value,numerator,denominator,description,category_id,contribution_kind,
  created_by,updated_by,weekly_user_id,weekly_week,priority_id,property_id,region_id,leadership_roles,method_version_id,input_values,admin_period_override)
  values(entry_id,definition.id,payload->>'department',entry_period,observation,numeric_value,count_n,count_d,trim(payload->>'description'),nullif(payload->>'categoryId',''),kind,
  auth.uid(),auth.uid(),linked_user,linked_week,linked_priority,property_key,region_key,compass_private.person_roles(auth.uid()),method.id,inputs,period_override) returning * into saved;
 end if;
 insert into compass_private.metric_entry_revisions(entry_id,revision,snapshot,author_id) values(saved.id,saved.revision,to_jsonb(saved),auth.uid());
 return to_jsonb(saved);
end; $function$;

CREATE OR REPLACE FUNCTION "public"."compass_save_baseline"("payload" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare key text:=payload->>'metricId'; day date:=(payload->>'date')::date; prior compass_private.kpi_baselines; saved compass_private.kpi_baselines;
begin
 perform compass_private.require_mvp();
 if not compass_private.can_manage_kpi(key,extract(year from day)::integer) then raise exception 'KPI reporting access required. Contact Compass admin.' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('compass-baseline-'||key||day::text,0));
 select * into prior from compass_private.kpi_baselines where metric_id=key and effective_on=day;
 if coalesce(prior.revision,0) is distinct from (payload->>'expectedRevision')::integer then raise exception 'The baseline changed. Reopen it before saving.'; end if;
 insert into compass_private.kpi_baselines(metric_id,effective_on,value,note,updated_by) values(key,day,(payload->>'value')::numeric,coalesce(payload->>'note',''),auth.uid())
 on conflict(metric_id,effective_on) do update set value=excluded.value,note=excluded.note,revision=kpi_baselines.revision+1,updated_by=auth.uid(),updated_at=clock_timestamp() returning * into saved;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record) values(auth.uid(),'baseline_saved',key,to_jsonb(prior),to_jsonb(saved));
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_baseline_context"("metric_key" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
 if not compass_private.can_read_metrics() then raise exception 'KPI access required' using errcode='42501'; end if;
 return jsonb_build_object('baselines',(select coalesce(jsonb_agg(to_jsonb(b) order by effective_on desc),'[]') from compass_private.kpi_baselines b where metric_id=metric_key),
 'canWrite',compass_private.can_manage_kpi(metric_key));
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_access_context"() RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare m compass_private.members; p compass_private.positions;
begin
 perform compass_private.require_mvp();
 select * into strict m from compass_private.members where user_id=auth.uid() and active;
 select * into p from compass_private.positions where id=compass_private.current_position();
 return jsonb_build_object('userId',auth.uid(),'positionId',p.id,'positionTitle',coalesce(p.title,m.position_title),
 'headDepartments',compass_private.head_departments(),'kpiPlanning',cardinality(compass_private.head_departments())>0,'managedMetricIds',(select coalesce(jsonb_agg(id),'[]') from compass_private.metric_definitions where active and compass_private.can_manage_kpi(id)),
 'roles',compass_private.person_roles(auth.uid()),'admin',compass_private.is_admin(),
 'scorecards',compass_private.can_read_metrics(),'metrics',compass_private.can_read_metrics(),
 'weekly',compass_private.person_weekly_access(auth.uid()),'leadership',(compass_private.can_access_leadership_space('elt') or compass_private.can_access_leadership_space('olt')),'elt',compass_private.can_access_leadership_space('elt'),'olt',compass_private.can_access_leadership_space('olt'),
 'profile',jsonb_build_object('displayName',compass_private.person_name(auth.uid()),'photo',(select photo from compass_private.profiles where user_id=auth.uid())),
 'positions',(select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'title',q.title) order by q.title),'[]') from compass_private.positions q join compass_private.position_assignments a on a.position_id=q.id where a.user_id=auth.uid() and q.active),
 'features','{"myDashboard":false}'::jsonb||coalesce(p.features,'{}')||(select coalesce(jsonb_object_agg(feature_key,enabled),'{}') from compass_private.member_features where user_id=auth.uid()));
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_metric_context_before_methods"() RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare ctx jsonb:=public.compass_access_context();
begin
 if not compass_private.can_read_metrics() then raise exception 'KPI access is disabled' using errcode='42501'; end if;
 return ctx||jsonb_build_object(
 'departments',(select jsonb_agg(name order by name) from compass_private.departments),
 'metricPermissions',(select coalesce(jsonb_agg(jsonb_build_object('metricId',m.id,'department',d.name,'canWrite',compass_private.can_access_metric(m.id,d.name,true),'canManage',compass_private.can_manage_kpi(m.id))),'[]') from compass_private.metric_definitions m cross join compass_private.departments d where m.active),
 'metricDefinitions',(select coalesce(jsonb_agg(to_jsonb(m)||jsonb_build_object('trackingArea',m.tracking_area,'ownerDepartments',(select coalesce(jsonb_agg(department),'[]') from compass_private.kpi_department_owners where metric_id=m.id)) order by m.name),'[]') from compass_private.metric_definitions m where active),
 'properties',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'regionId',region_id) order by name),'[]') from compass_private.properties where active),
 'regions',(select coalesce(jsonb_agg(to_jsonb(r) order by name),'[]') from compass_private.property_regions r),
 'contributionCategories',(select jsonb_agg(jsonb_build_object('id',id,'label',label)) from compass_private.contribution_categories));
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_kpi_catalog_before_annual_targets"("plan_year" integer DEFAULT (EXTRACT(year FROM "now"()))::integer) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare data jsonb;
begin
 data:=public.compass_kpi_catalog_before_methods(plan_year);
 return data||jsonb_build_object('methodModel',1,'metrics',(select coalesce(jsonb_agg(m||jsonb_build_object('methods',(select coalesce(jsonb_agg(to_jsonb(v) order by version),'[]') from compass_private.kpi_method_versions v where v.metric_id=m->>'id' and (v.state='published' or compass_private.can_manage_kpi(v.metric_id,plan_year))))),'[]') from jsonb_array_elements(data->'metrics') m),
 'relationships',(select coalesce(jsonb_agg(to_jsonb(r) order by effective_from),'[]') from compass_private.kpi_relationships r));
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_kpi_catalog"("plan_year" integer DEFAULT (EXTRACT(year FROM "now"()))::integer) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare data jsonb:=public.compass_kpi_catalog_before_workflow(plan_year);
begin
 return data||jsonb_build_object('canCreate',cardinality(compass_private.head_departments())>0,'headDepartments',compass_private.head_departments(),'metrics',(select coalesce(jsonb_agg(m||jsonb_build_object('canManage',compass_private.can_manage_kpi(m->>'id',plan_year),'baselines',(select coalesce(jsonb_agg(jsonb_build_object('date',effective_on,'value',value,'label','Reported baseline','note',note,'revision',revision) order by effective_on),'[]') from compass_private.kpi_baselines where metric_id=m->>'id'))),'[]') from jsonb_array_elements(data->'metrics') m));
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_admin_save_annual_objective_before_methods"("payload" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare saved compass_private.annual_objectives; prior compass_private.annual_objectives; target_id uuid:=coalesce((payload->>'id')::uuid,gen_random_uuid());
begin
 if cardinality(compass_private.head_departments())=0 then raise exception 'Department-head authority required' using errcode='42501'; end if;
 if exists(select 1 from compass_private.annual_objectives a where a.id=target_id and not a.owner_departments <@ compass_private.head_departments()) then raise exception 'This annual objective is shared with another department' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_id::text,28));
 select * into prior from compass_private.annual_objectives where id=target_id for update;
 if prior.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'Objective changed; reload before saving'; end if;
 if not exists(select 1 from compass_private.strategic_objectives o join compass_private.strategic_measures m on m.pillar_id=o.pillar_id
 where o.id=payload->>'strategicObjectiveId' and m.id=payload->>'strategicMeasureId') then raise exception 'Choose a strategic objective and 2030 measure from the same pillar'; end if;
 insert into compass_private.annual_objectives(id,year,title,strategic_objective_id,strategic_measure_id,owner_departments)
 values(target_id,(payload->>'year')::integer,trim(payload->>'title'),payload->>'strategicObjectiveId',payload->>'strategicMeasureId',compass_private.head_departments())
 on conflict(id) do update set title=excluded.title,strategic_objective_id=excluded.strategic_objective_id,strategic_measure_id=excluded.strategic_measure_id,revision=compass_private.annual_objectives.revision+1
 returning * into saved;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record) values(auth.uid(),'annual_objective_saved',target_id::text,to_jsonb(prior),to_jsonb(saved));
 return to_jsonb(saved);
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_admin_save_position"("payload" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare saved jsonb; kind text:=coalesce(payload->>'positionKind','standard');
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 if kind='property_manager' and (payload->'roles') ?| array['olt','elt','executive'] then raise exception 'Property Manager positions have no MVP access'; end if;
 if exists(select 1 from compass_private.properties where property_manager_position_id=payload->>'id')
 and (kind<>'property_manager' or (payload->>'active')::boolean is not true) then raise exception 'Reassign properties before changing or archiving their Property Manager position'; end if;
 if exists(select 1 from compass_private.property_regions where regional_manager_position_id=payload->>'id')
 and (kind<>'regional_manager' or (payload->>'active')::boolean is not true) then raise exception 'Reassign regions before changing or archiving their Regional Manager position'; end if;
 if exists(select 1 from compass_private.property_regions where director_position_id=payload->>'id')
 and (kind<>'property_management_director' or (payload->>'active')::boolean is not true or not ((payload->'roles') ?| array['olt','elt','executive'])) then raise exception 'Reassign regions before removing their leadership Director'; end if;
 saved:=public.compass_admin_save_position_before_mvp(payload);
 if payload ? 'headDepartments' then
 if jsonb_typeof(payload->'headDepartments') is distinct from 'array' or (jsonb_array_length(payload->'headDepartments')>0 and not (payload->'roles') ?| array['olt','elt']) then raise exception 'A department head must belong to OLT or ELT'; end if;
 if exists(select 1 from jsonb_array_elements_text(payload->'headDepartments') d where not exists(select 1 from compass_private.departments where name=d.value)) then raise exception 'Choose existing departments'; end if;
 update compass_private.positions set head_departments=array(select jsonb_array_elements_text(payload->'headDepartments')) where id=saved->>'id';
 end if;
 update compass_private.positions set position_kind=kind where id=saved->>'id';
 return saved||jsonb_build_object('position_kind',kind);
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_olt_workspace"("as_of" "date" DEFAULT CURRENT_DATE) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare q date:=date_trunc('quarter',coalesce(as_of,current_date))::date;
begin
 perform compass_private.require_mvp();
 if not compass_private.can_read_metrics() then raise exception 'Scorecard access required' using errcode='42501'; end if;
 return jsonb_build_object('quarterStart',q,'quarterLabel',to_char(q,'"Q"Q YYYY'),'canEdit',compass_private.can_read_metrics(),
 'theme',(select jsonb_build_object('title',title,'revision',revision) from compass_private.olt_quarterly_themes where owner_id=auth.uid() and quarter_start=q),
 'workspaces',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'revision',revision,'metricIds',metric_ids) order by created_at,id),'[]') from compass_private.olt_workspaces where owner_id=auth.uid() and archived_at is null));
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_save_olt_workspace"("payload" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare action text:=payload->>'action'; prior compass_private.olt_workspaces; target uuid; q date; previous jsonb; result jsonb; clean_title text:=trim(payload->>'title');
begin
 perform compass_private.require_mvp();
 if not compass_private.can_read_metrics() then raise exception 'Workspace editing is unavailable' using errcode='42501'; end if;
 if action in ('create','rename','theme') and (clean_title is null or length(clean_title) not between 1 and 250) then raise exception 'Enter a title of 1 to 250 characters'; end if;
 if action='create' then
  target:=(payload->>'id')::uuid;
  if target is null then raise exception 'Workspace identifier required'; end if;
  insert into compass_private.olt_workspaces(id,owner_id,title) values(target,auth.uid(),clean_title) on conflict do nothing;
  if not exists(select 1 from compass_private.olt_workspaces where id=target and owner_id=auth.uid() and title=clean_title and archived_at is null) then raise exception 'Workspace identifier already in use'; end if;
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
  select * into prior from compass_private.olt_workspaces where id=target and owner_id=auth.uid() and archived_at is null for update;
  if not found then raise exception 'Workspace not available' using errcode='42501'; end if;
  previous:=to_jsonb(prior);

  if action='delete' then
   if prior.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'This workspace changed. Reopen it before deleting.'; end if;
   update compass_private.olt_workspaces set archived_at=clock_timestamp(),archived_by=auth.uid(),revision=revision+1 where id=target;
  elsif action='rename' then
   if prior.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'This title changed. Reopen it and try again.'; end if;
   update compass_private.olt_workspaces set title=clean_title,revision=revision+1 where id=target;
  elsif action='addMetric' then
   if not exists(select 1 from compass_private.metric_definitions where id=payload->>'metricId' and active) then raise exception 'Choose an active KPI'; end if;
   update compass_private.olt_workspaces set revision=revision+1,metric_ids=array(select distinct unnest(metric_ids||array[payload->>'metricId'])) where id=target;
  elsif action='removeMetric' then
   update compass_private.olt_workspaces set revision=revision+1,metric_ids=array_remove(metric_ids,payload->>'metricId') where id=target;
  else raise exception 'Unknown workspace action'; end if;
 end if;
 if action='theme' then select to_jsonb(t) into result from compass_private.olt_quarterly_themes t where owner_id=auth.uid() and quarter_start=q;
 else select to_jsonb(w) into result from compass_private.olt_workspaces w where id=target; end if;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record) values(auth.uid(),'olt_'||action,coalesce(target::text,q::text),previous,result);
 return result;
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_weekly_context_before_2027"("week_date" "date" DEFAULT NULL::"date") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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
 'objectives',(select coalesce(jsonb_agg(to_jsonb(o) order by title),'[]') from compass_private.enterprise_objectives o where active),
 'departmentalObjectives',(select coalesce(jsonb_agg(to_jsonb(d) order by department,title),'[]') from compass_private.departmental_priorities d where active and year=extract(year from selected_week)),
 'kpis',(select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'scope',m.scope)),'[]') from compass_private.metric_definitions m join compass_private.kpi_annual_plans p on p.metric_id=m.id and p.year=extract(year from selected_week) where m.active),
 'records',(select coalesce(jsonb_agg(jsonb_build_object('userId',r.user_id,'positionId',r.user_id,'revision',r.revision,'submittedRevision',r.submitted_revision,
 'draft',case when r.user_id=auth.uid() or compass_private.is_admin() then r.draft else null end,'submitted',r.submitted,'firstAt',r.first_submitted_at,'lastAt',r.last_submitted_at,'expected',r.expected,'exempt',r.exempt)),'[]') from compass_private.person_weekly_reports r where week=selected_week),
 'events',(select coalesce(jsonb_agg(jsonb_build_object('userId',user_id,'positionId',user_id,'week',week,'points',points,'outcome',outcome)),'[]') from compass_private.person_weekly_points where extract(year from week)=extract(year from selected_week)
 and (user_id=auth.uid() or compass_private.is_admin() or compass_private.person_roles(auth.uid()) && array['executive'])));
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_scorecard_data"("report_month" "date") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare data jsonb:=public.compass_scorecard_data_before_2027(report_month);
begin
 return data||jsonb_build_object('observations',(select coalesce(jsonb_agg(e||jsonb_build_object('inputValues',(select input_values from compass_private.metric_entries where id=(e->>'id')::uuid))),'[]') from jsonb_array_elements(data->'observations') e));
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_scorecard_range_before_kpi_identity"("start_date" "date", "end_date" "date") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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
 'contributor',compass_private.person_name(u.id),'leadershipRoles',e.leadership_roles,'priorityId',e.priority_id,
 'weeklyUserId',e.weekly_user_id,'weeklyWeek',e.weekly_week,'propertyId',e.property_id,'regionId',e.region_id,'recordedAt',e.created_at,'methodVersionId',e.method_version_id,'adminPeriodOverride',e.admin_period_override,'inputValues',e.input_values) order by e.observed_on,e.created_at,e.id),'[]')
 from compass_private.metric_entries e join auth.users u on u.id=e.created_by left join compass_private.profiles p on p.user_id=e.created_by
 where e.observed_on>=date_trunc('year',start_date) and e.observed_on<=end_date),
 'workContributions',(select coalesce(jsonb_agg(jsonb_build_object('userId',r.user_id,'week',r.week,'priority',e,'reportedAt',v.recorded_at,'roles',v.leadership_roles,
 'person',compass_private.person_name(u.id))),'[]') from compass_private.person_weekly_reports r
 join lateral (select * from compass_private.person_weekly_revisions where user_id=r.user_id and week=r.week and recorded_at<((end_date+1)::timestamp at time zone 'America/New_York') order by revision desc limit 1) v on true
 join auth.users u on u.id=r.user_id left join compass_private.profiles pr on pr.user_id=r.user_id cross join lateral jsonb_array_elements(v.snapshot->'entries') e
 where r.week<=end_date and r.week+6>=start_date),
 'actionEvents',(select coalesce(jsonb_agg(jsonb_build_object('date',a.recorded_at,'person',compass_private.person_name(u.id),'record',a.after_record) order by a.recorded_at),'[]')
 from compass_private.admin_events a join auth.users u on u.id=a.actor_id left join compass_private.profiles p on p.user_id=u.id
 where a.action='action_progress_saved' and a.recorded_at>=(start_date::timestamp at time zone 'America/New_York') and a.recorded_at<((end_date+1)::timestamp at time zone 'America/New_York')));
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_admin_start_workspace"("target_user" "uuid", "allow_writes" boolean DEFAULT false) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare s compass_private.workspace_sessions; m compass_private.members; u auth.users;
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 if target_user=auth.uid() then raise exception 'You are already in your own workspace'; end if;
 select * into m from compass_private.members where user_id=target_user and active;
 if not found then raise exception 'Choose an active account with assigned access'; end if;
 select * into u from auth.users where id=target_user;
 insert into compass_private.workspace_sessions(actor_id,target_id,allow_writes)
 values(auth.uid(),target_user,coalesce(allow_writes,false)) returning * into s;
 insert into compass_private.admin_events(actor_id,action,subject,after_record)
 values(auth.uid(),'workspace_opened',target_user::text,jsonb_build_object('sessionId',s.id,'allowWrites',s.allow_writes,'expiresAt',s.expires_at));
 return jsonb_build_object('id',s.id,'userId',target_user,'email',u.email,
  'name',compass_private.person_name(u.id),
  'positionTitle',m.position_title,'allowWrites',s.allow_writes,'expiresAt',s.expires_at);
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_admin_members"() RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 return jsonb_build_object('members',(select coalesce(jsonb_agg(jsonb_build_object(
 'userId',u.id,'name',compass_private.person_name(u.id),'email',u.email,'confirmed',u.email_confirmed_at is not null,'positionTitle',coalesce((select title from compass_private.positions where id=m.primary_position_id),m.position_title,''),'primaryPositionId',m.primary_position_id,'effectiveRoles',coalesce((select roles from compass_private.positions where id=m.primary_position_id),'{}')||coalesce(m.roles,'{}'),'roles',coalesce(m.roles,'{}'),
 'departments',coalesce(m.departments,'{}'),'active',coalesce(m.active,false),
 'readMetrics',m.read_metrics,'writeMetrics',m.write_metrics,'readWeekly',m.read_weekly,'writeWeekly',m.write_weekly,
 'positions',(select coalesce(jsonb_agg(a.position_id),'[]') from compass_private.position_assignments a where a.user_id=u.id)
 ) order by u.email),'[]') from auth.users u left join compass_private.members m on m.user_id=u.id),
 'departments',(select jsonb_agg(name order by name) from compass_private.departments),
 'positions',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title) order by title),'[]') from compass_private.positions where active));
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_my_workspace"() RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare ctx jsonb:=public.compass_access_context(); person jsonb;
begin
 if not compass_private.workspace_enabled() then raise exception 'Your working dashboard has not been enabled yet' using errcode='42501'; end if;
 select jsonb_build_object('displayName',compass_private.person_name(u.id),
 'email',u.email,'bio',coalesce(p.bio,''),'photo',p.photo,'revision',p.revision) into person
 from auth.users u left join compass_private.profiles p on p.user_id=u.id where u.id=auth.uid();
 return jsonb_build_object('profile',person,'access',ctx,
 'weekly',case when (ctx->>'weekly')::boolean then public.compass_weekly_context() else null end,
 'properties',(select coalesce(jsonb_agg(to_jsonb(p) order by p.name),'[]') from compass_private.properties p where p.active
 and (compass_private.is_admin() or exists(select 1 from compass_private.position_assignments a join compass_private.positions assigned on assigned.id=a.position_id and assigned.active
 left join compass_private.property_regions r on r.id=p.region_id where a.user_id=auth.uid()
 and a.position_id in (p.property_manager_position_id,r.regional_manager_position_id,r.director_position_id)))));
end; $$;

CREATE OR REPLACE FUNCTION "public"."compass_save_commitment"("payload" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare prior compass_private.leadership_commitments; result jsonb; done boolean;
begin
 perform compass_private.require_mvp();
 if not compass_private.can_edit_leadership() then raise exception 'You cannot update these commitments' using errcode='42501'; end if;
 if payload->>'action'='create' then
 if (payload->>'quarterStart')::date is null or (payload->>'quarterStart')::date<>date_trunc('quarter',(payload->>'quarterStart')::date)::date then raise exception 'Choose a quarter'; end if;
 if length(trim(coalesce(payload->>'title',''))) not between 1 and 250 or length(trim(coalesce(payload->>'category',''))) not between 1 and 100 or length(coalesce(payload->>'goal',''))>6000 or length(trim(coalesce(payload->>'owner',''))) not between 1 and 250 or length(coalesce(payload->>'support',''))>1000 then raise exception 'Enter a title, category, owner and goal'; end if;
 if exists(select 1 from jsonb_array_elements_text(coalesce(payload->'metricIds','[]')) id where not exists(select 1 from compass_private.metric_definitions where metric_definitions.id=id.value and active)) then raise exception 'Choose active KPIs'; end if;
 insert into compass_private.leadership_commitments(id,quarter_start,category,title,goal_text,owner_text,support_text,source_standing,current_standing,metric_ids,sort_order,updated_by)
 values(payload->>'id',(payload->>'quarterStart')::date,trim(payload->>'category'),trim(payload->>'title'),coalesce(payload->>'goal',''),coalesce(payload->>'owner',''),coalesce(payload->>'support',''),'','',array(select jsonb_array_elements_text(coalesce(payload->'metricIds','[]'))),coalesce((select max(sort_order)+1 from compass_private.leadership_commitments where quarter_start=(payload->>'quarterStart')::date),1),auth.uid()) returning to_jsonb(leadership_commitments.*) into result;
 insert into compass_private.admin_events(actor_id,action,subject,after_record) values(auth.uid(),'commitment_created',payload->>'id',result);
 return result;
 end if;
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

CREATE OR REPLACE FUNCTION "public"."compass_admin_workspace_call"("workspace_session" "uuid", "operation" "text", "arguments" "jsonb" DEFAULT '{}'::"jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare s compass_private.workspace_sessions; actor uuid:=auth.uid(); result jsonb;
 old_claims text:=current_setting('request.jwt.claims',true);
 old_sub text:=current_setting('request.jwt.claim.sub',true);
 writing boolean:=operation in ('compass_save_quarterly','compass_admin_save_kpi_draft','compass_admin_unlock_kpi','compass_admin_publish_kpi','compass_admin_save_kpi_relationship','compass_admin_save_annual_objective','compass_admin_save_annual_target','compass_admin_end_kpi_relationship','compass_save_metric_entry','compass_save_weekly','compass_save_elt_workspace','compass_save_commitment','compass_save_olt_workspace','compass_save_workplan','compass_save_action_progress','compass_save_baseline','compass_complete_alert');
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
  'compass_elt_workspace','compass_commitments','compass_olt_workspace','compass_workplans','compass_attention_context','compass_baseline_context','compass_scorecard_range','compass_kpi_catalog','compass_scorecard_data','compass_scorecard_targets','compass_weekly_context','compass_save_metric_entry','compass_save_weekly','compass_save_elt_workspace','compass_save_commitment','compass_save_olt_workspace','compass_save_workplan','compass_save_action_progress','compass_save_baseline','compass_complete_alert') then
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
    insert into compass_private.workplan_kpi_owners values(prior.id,assignment->>'metricId',(assignment->>'userId')::uuid) on conflict do nothing;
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

do $seed$ begin
if not exists(select 1 from compass_private.releases where version='20261201_department_quarterly') then
-- Populate annual-objective ownership from its existing KPI links.
update compass_private.annual_objectives a set owner_departments=coalesce((select array_agg(distinct d) from compass_private.kpi_annual_plans p cross join unnest(compass_private.kpi_owner_departments(p.metric_id,p.year)) d where p.annual_objective_id=a.id),'{}') where cardinality(owner_departments)=0;
-- Only exact named owners are carried forward automatically. Unresolved names remain visible for assignment.
update compass_private.departmental_priorities p set owner_ids=(select array_agg(m.user_id) from compass_private.members m where m.active and lower(trim(p.source_content->>'ownerText'))=lower(compass_private.person_name(m.user_id))) where source_content is not null and cardinality(owner_ids)=0 and exists(select 1 from compass_private.members m where m.active and lower(trim(p.source_content->>'ownerText'))=lower(compass_private.person_name(m.user_id)));
insert into compass_private.workplan_kpi_owners(priority_id,metric_id,user_id) select p.id,k,m from compass_private.departmental_priorities p cross join unnest(p.metric_ids) k cross join unnest(p.owner_ids) m where p.active and p.department=any(compass_private.kpi_owner_departments(k,p.year)) on conflict do nothing;
end if; end; $seed$;
insert into compass_private.releases(version) values('20261201_department_quarterly') on conflict do nothing;
notify pgrst,'reload schema';
commit;
