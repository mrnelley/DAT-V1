-- One active identity per KPI; dated definitions and observations remain distinct.
-- Requires the November 2026 reporting/workplan releases. Run after backing up the schema and data.
begin;
set local lock_timeout='10s';
create table if not exists compass_private.kpi_aliases (
 alias_id text primary key, metric_id text not null references compass_private.metric_definitions(id),
 check(alias_id<>metric_id)
);
create table if not exists compass_private.kpi_reconciliation_backups (
 release text not null, table_name text not null, rows jsonb not null, saved_at timestamptz not null default clock_timestamp(),
 primary key(release,table_name)
);
revoke all on compass_private.kpi_aliases,compass_private.kpi_reconciliation_backups from public,anon,authenticated;
create or replace function compass_private.canonical_kpi_id(key text) returns text language sql stable set search_path='' as $$
 select coalesce((select metric_id from compass_private.kpi_aliases where alias_id=key),key);
$$;
create or replace function compass_private.canonical_kpi_ids(keys text[]) returns text[] language sql stable set search_path='' as $$
 select coalesce(array_agg(id order by first_seen),'{}') from (select compass_private.canonical_kpi_id(key) id,min(i) first_seen from unnest(keys) with ordinality x(key,i) group by 1) deduplicated;
$$;
-- Only KPI reference fields are rewritten. Prose, reported values and source notes remain unchanged.
create or replace function compass_private.canonical_kpi_document(doc jsonb) returns jsonb language plpgsql stable set search_path='' as $$
declare result jsonb; item record;
begin
 if jsonb_typeof(doc)='object' then
  result:='{}';
  for item in select key,value from jsonb_each(doc) loop
   result:=result||jsonb_build_object(item.key,case
    when item.key in ('metricId','metric_id','source_metric_id','target_metric_id') and jsonb_typeof(item.value)='string' then to_jsonb(compass_private.canonical_kpi_id(item.value#>>'{}'))
    when item.key in ('kpiIds','metricIds','existingMetricIds','metric_ids') and jsonb_typeof(item.value)='array' then to_jsonb(compass_private.canonical_kpi_ids(array(select jsonb_array_elements_text(item.value))))
    else compass_private.canonical_kpi_document(item.value) end);
  end loop;return result;
 elsif jsonb_typeof(doc)='array' then return (select coalesce(jsonb_agg(compass_private.canonical_kpi_document(value) order by i),'[]') from jsonb_array_elements(doc) with ordinality x(value,i));
 else return doc;end if;
end; $$;
revoke all on function compass_private.canonical_kpi_id(text),compass_private.canonical_kpi_ids(text[]),compass_private.canonical_kpi_document(jsonb) from public,anon,authenticated;

do $reconcile$
declare pair record; tab text; offset_version integer; draft_record record; original_entries jsonb; original_2027 jsonb;
begin
 if exists(select 1 from compass_private.releases where version='20261130_kpi_identity_reporting') then return; end if;
 -- Prevent writes between snapshot, reference movement, and invariant checks.
 lock table compass_private.metric_definitions,compass_private.kpi_method_versions,compass_private.metric_entries,compass_private.kpi_annual_plans,compass_private.position_metrics,compass_private.kpi_department_owners,compass_private.annual_kpi_targets,compass_private.scorecard_targets,compass_private.kpi_baselines,compass_private.kpi_relationships,compass_private.elt_workspace_metrics,compass_private.elt_workspaces,compass_private.olt_workspaces,compass_private.leadership_commitments,compass_private.departmental_priorities,compass_private.person_weekly_reports,compass_private.weekly_records,compass_private.reporting_alerts in share row exclusive mode;
 foreach tab in array array['metric_definitions','kpi_method_versions','metric_entries','metric_entry_revisions','kpi_annual_plans','kpi_department_owners','position_metrics','annual_kpi_targets','scorecard_targets','kpi_baselines','kpi_relationships','elt_workspace_metrics','elt_workspaces','olt_workspaces','leadership_commitments','departmental_priorities','person_weekly_reports','person_weekly_revisions','weekly_records','weekly_revisions','reporting_alerts','annual_objectives'] loop
  execute format('insert into compass_private.kpi_reconciliation_backups(release,table_name,rows) select %L,%L,coalesce(jsonb_agg(to_jsonb(t)),''[]'') from compass_private.%I t','20261130_kpi_identity_reporting',tab,tab);
 end loop;
 select jsonb_agg(to_jsonb(e)-'metric_id' order by id) into original_entries from compass_private.metric_entries e;
 select jsonb_agg(jsonb_build_object('id',id,'configuration',configuration,'state',state,'effective_from',effective_from) order by id) into original_2027 from compass_private.kpi_method_versions where configuration->>'year'='2027';
 insert into compass_private.kpi_aliases(alias_id,metric_id) values
 ('hr-employee-satisfaction','human-resources-1'),
('human-resources-2','hr-retention-12-month'),
('property-management-4','resident-services-1'),
('strategic-metric-17','resident-services-1'),
('property-management-17','resident-services-9'),
('finance-9','property-management-13'),
('property-management-11','pm-troubled-properties'),
('human-resources-11','hr-leadership-development-rate'),
('annual-rs-utilization-rate','resident-services-4'),
('annual-service-partner-connection-rate','resident-services-7'),
('strategic-metric-12','community-relations-13'),
('strategic-metric-13','cr-active-coalitions'),
('strategic-metric-4','red-housing-models-vetted'),
('strategic-metric-15','resident-advocacy-participants'),
('strategic-metric-7','human-resources-3');
 alter table compass_private.kpi_method_versions disable trigger published_kpi_method_is_immutable;
 for pair in select * from compass_private.kpi_aliases order by alias_id loop
  if not exists(select 1 from compass_private.metric_definitions where id=pair.alias_id) then continue; end if;
  -- Only untouched transition drafts can be superseded by an existing same-year draft.
  for draft_record in select s.* from compass_private.kpi_method_versions s where s.metric_id=pair.alias_id and s.state='draft' and exists(select 1 from compass_private.kpi_method_versions t where t.metric_id=pair.metric_id and t.state='draft' and t.configuration->>'year'=s.configuration->>'year') loop
   if draft_record.change_reason not in ('Existing definition retained during transition','Direct reporting setup from launch decisions') or draft_record.revision>2 then raise exception 'Custom draft conflict for %; no records changed',pair.alias_id; end if;
   delete from compass_private.kpi_method_versions where id=draft_record.id;
  end loop;
  select coalesce(max(version),0) into offset_version from compass_private.kpi_method_versions where metric_id=pair.metric_id;
  update compass_private.kpi_method_versions set metric_id=pair.metric_id,version=version+offset_version where metric_id=pair.alias_id;
  update compass_private.metric_entries set metric_id=pair.metric_id where metric_id=pair.alias_id;
  foreach tab in array array['annual_kpi_targets','scorecard_targets','kpi_baselines'] loop
   -- Never silently choose between conflicting numeric baselines or targets.
   if tab='annual_kpi_targets' and exists(select 1 from compass_private.annual_kpi_targets a join compass_private.annual_kpi_targets c on c.metric_id=pair.metric_id and a.effective_month=c.effective_month where a.metric_id=pair.alias_id and (a.value,a.operator) is distinct from (c.value,c.operator)) then raise exception 'Target conflict for %',pair.alias_id; end if;
   if tab='scorecard_targets' and exists(select 1 from compass_private.scorecard_targets a join compass_private.scorecard_targets c on c.metric_id=pair.metric_id and a.year=c.year where a.metric_id=pair.alias_id and (a.value,a.operator) is distinct from (c.value,c.operator)) then raise exception 'Target conflict for %',pair.alias_id; end if;
   if tab='kpi_baselines' and exists(select 1 from compass_private.kpi_baselines a join compass_private.kpi_baselines c on c.metric_id=pair.metric_id and a.effective_on=c.effective_on where a.metric_id=pair.alias_id and a.value is distinct from c.value) then raise exception 'Baseline conflict for %',pair.alias_id; end if;
  end loop;
  insert into compass_private.position_metrics(position_id,metric_id,department,can_write) select position_id,pair.metric_id,department,can_write from compass_private.position_metrics where metric_id=pair.alias_id on conflict(position_id,metric_id,department) do update set can_write=compass_private.position_metrics.can_write or excluded.can_write;
  delete from compass_private.position_metrics where metric_id=pair.alias_id;
  foreach tab in array array['kpi_department_owners','kpi_annual_plans','annual_kpi_targets','scorecard_targets','kpi_baselines','elt_workspace_metrics'] loop
   execute format('insert into compass_private.%1$I select (jsonb_populate_record(null::compass_private.%1$I,to_jsonb(t)||jsonb_build_object(''metric_id'',$1))).* from compass_private.%1$I t where metric_id=$2 on conflict do nothing',tab) using pair.metric_id,pair.alias_id;
   execute format('delete from compass_private.%I where metric_id=$1',tab) using pair.alias_id;
  end loop;
  update compass_private.reporting_alerts set metric_id=pair.metric_id where metric_id=pair.alias_id;
  -- Relationship conflicts abort the transaction rather than discard rationale or history.
  update compass_private.kpi_relationships set source_metric_id=pair.metric_id where source_metric_id=pair.alias_id;
  update compass_private.kpi_relationships set target_metric_id=pair.metric_id where target_metric_id=pair.alias_id;
  delete from compass_private.metric_definitions where id=pair.alias_id;
 end loop;
 -- Renumber chronologically; at an identical effective date the canonical definition wins.
 create temporary table reconciled_version_order on commit drop as
 select v.id,row_number() over(partition by v.metric_id order by v.effective_from,(b.value->>'metric_id'=v.metric_id),v.version)::integer new_version
 from compass_private.kpi_method_versions v join compass_private.kpi_reconciliation_backups backup on backup.release='20261130_kpi_identity_reporting' and backup.table_name='kpi_method_versions'
 join lateral jsonb_array_elements(backup.rows) b(value) on b.value->>'id'=v.id::text
 where v.metric_id in (select metric_id from compass_private.kpi_aliases);
 update compass_private.kpi_method_versions set version=-version where id in (select id from reconciled_version_order);
 update compass_private.kpi_method_versions v set version=o.new_version from reconciled_version_order o where o.id=v.id;
 alter table compass_private.kpi_method_versions enable trigger published_kpi_method_is_immutable;
 foreach tab in array array['olt_workspaces','leadership_commitments','departmental_priorities'] loop
  execute format('update compass_private.%I set metric_ids=compass_private.canonical_kpi_ids(metric_ids) where metric_ids is distinct from compass_private.canonical_kpi_ids(metric_ids)',tab);
 end loop;
 update compass_private.departmental_priorities set source_kpis=compass_private.canonical_kpi_document(source_kpis) where source_kpis is distinct from compass_private.canonical_kpi_document(source_kpis);
 foreach tab in array array['person_weekly_reports','weekly_records'] loop
  execute format('update compass_private.%I set draft=compass_private.canonical_kpi_document(draft),submitted=compass_private.canonical_kpi_document(submitted) where draft is distinct from compass_private.canonical_kpi_document(draft) or submitted is distinct from compass_private.canonical_kpi_document(submitted)',tab);
 end loop;
 -- Audit snapshots remain verbatim. Readers resolve their references through the alias map.
 if original_entries is distinct from (select jsonb_agg(to_jsonb(e)-'metric_id' order by id) from compass_private.metric_entries e) then raise exception 'A saved observation changed'; end if;
 if original_2027 is distinct from (select jsonb_agg(jsonb_build_object('id',id,'configuration',configuration,'state',state,'effective_from',effective_from) order by id) from compass_private.kpi_method_versions where configuration->>'year'='2027') then raise exception 'A 2027 definition changed'; end if;
end; $reconcile$;

-- Drafts are scoped to a planning year; a future plan must not block this year's edits.
drop index if exists compass_private.one_kpi_change_draft;
create unique index if not exists one_kpi_change_draft_per_year on compass_private.kpi_method_versions(metric_id,(configuration->>'year')) where state='draft';

do $restore_2026$
declare item jsonb; cfg jsonb; source compass_private.kpi_method_versions; goal_id uuid; version_number integer; domain text; objective text; measure text; goal_title text;
begin
 if exists(select 1 from compass_private.releases where version='20261130_kpi_identity_reporting') then return; end if;
 for item in select value from jsonb_array_elements($roster$[{"id":"resident-services-4","name":"Resident Services Utilization Rate","department":"Resident Services","unit":"percent","domain":"Resident Impact","objective":"2.1.1","measure":"strategic-metric-18"},{"id":"resident-services-2","name":"Resident Experience Score","department":"Resident Services","unit":"percent","domain":"Resident Impact","objective":"2.1.1","measure":"strategic-metric-18"},{"id":"resident-services-6","name":"Household (Resident) Engagement Rate","department":"Resident Services","unit":"percent","domain":"Resident Impact","objective":"2.1.1","measure":"strategic-metric-18"},{"id":"resident-services-1","name":"Resident Satisfaction Rate","department":"Resident Services","unit":"percent","domain":"Resident Impact","objective":"2.1.1","measure":"strategic-metric-18"},{"id":"resident-services-3","name":"Housing Stability Rate","department":"Resident Services","unit":"percent","domain":"Resident Impact","objective":"2.1.1","measure":"strategic-metric-18"},{"id":"rs-positive-move-out-rate","name":"Positive Move-Out Rate","department":"Resident Services","unit":"percent","domain":"Resident Impact","objective":"2.1.1","measure":"strategic-metric-18"},{"id":"resident-services-7","name":"Service Delivery Partner Connection Rate","department":"Resident Services","unit":"percent","domain":"Resident Impact","objective":"2.1.1","measure":"strategic-metric-18"},{"id":"community-relations-8","name":"Predevelopment Capital Raised","department":"Community Relations","unit":"USD","domain":"Financial Health","objective":"5.1.2","measure":"strategic-metric-10"},{"id":"finance-3","name":"Accounts Receivable Reduction","department":"Finance","unit":"USD","domain":"Financial Health","objective":"5.1.2","measure":"strategic-metric-10"},{"id":"finance-1","name":"Days Cash on Hand","department":"Finance","unit":"days","domain":"Financial Health","objective":"5.1.2","measure":"strategic-metric-10"},{"id":"finance-parent-noi","name":"Net Operating Income","department":"Finance","unit":"USD","domain":"Financial Health","objective":"5.1.2","measure":"strategic-metric-10"},{"id":"finance-4","name":"Current Ratio","department":"Finance","unit":"ratio","domain":"Financial Health","objective":"5.1.2","measure":"strategic-metric-10"},{"id":"human-resources-1","name":"Employee Satisfaction Rate","department":"Human Resources","unit":"percent","domain":"Talent Management","objective":"4.1.1","measure":"strategic-metric-5"},{"id":"human-resources-3","name":"Employee Engagement Rate","department":"Human Resources","unit":"percent","domain":"Talent Management","objective":"4.1.1","measure":"strategic-metric-5"},{"id":"hr-retention-12-month","name":"Employee Retention Rate (12-month)","department":"Human Resources","unit":"percent","domain":"Talent Management","objective":"4.1.1","measure":"strategic-metric-5"},{"id":"annual-new-units-acquired-placed","name":"New Units Acquired or Placed in Service","department":"Real Estate Development","unit":"units","domain":"Pipeline","objective":"1.1.3","measure":"strategic-metric-2"},{"id":"real-estate-development-6","name":"Existing Units Rehabbed","department":"Real Estate Development","unit":"units","domain":"Pipeline","objective":"1.1.3","measure":"strategic-metric-2"},{"id":"annual-units-under-development","name":"Units Under Development (LIHTC Applied/Awarded)","department":"Real Estate Development","unit":"units","domain":"Pipeline","objective":"1.1.3","measure":"strategic-metric-2"},{"id":"real-estate-development-7","name":"Units in Closing","department":"Real Estate Development","unit":"units","domain":"Pipeline","objective":"1.1.3","measure":"strategic-metric-2"},{"id":"property-management-1","name":"Events of Noncompliance","department":"Property Management","unit":"count","domain":"Portfolio Performance","objective":"5.1.2","measure":"strategic-metric-10"},{"id":"property-management-2","name":"Rent Collection Rate","department":"Property Management","unit":"percent","domain":"Portfolio Performance","objective":"5.1.2","measure":"strategic-metric-10"},{"id":"property-management-3","name":"Vacancy Rate","department":"Property Management","unit":"percent","domain":"Portfolio Performance","objective":"5.1.2","measure":"strategic-metric-10"},{"id":"finance-6","name":"Payment of Deferred Developer Fee","department":"Finance","unit":"USD","domain":"Portfolio Performance","objective":"5.1.2","measure":"strategic-metric-10"},{"id":"finance-7","name":"Vacancy Loss","department":"Finance","unit":"USD","domain":"Portfolio Performance","objective":"5.1.2","measure":"strategic-metric-10"},{"id":"annual-resident-stories","name":"Resident Stories Collected & Shared","department":"Community Relations","unit":"count","domain":"Brand Visibility","objective":"5.2.1","measure":"strategic-metric-12"},{"id":"annual-positive-news","name":"Positive News Mentions","department":"Community Relations","unit":"count","domain":"Brand Visibility","objective":"5.2.1","measure":"strategic-metric-12"},{"id":"community-relations-13","name":"Brand Visibility & Reach Score","department":"Community Relations","unit":"percent","domain":"Brand Visibility","objective":"5.2.1","measure":"strategic-metric-12"},{"id":"property-management-5","name":"Property Management Fee","department":"Finance","unit":"USD","domain":"Revenue","objective":"5.3.2","measure":"strategic-metric-9"},{"id":"real-estate-development-8","name":"Developer Fee Earned","department":"Real Estate Development","unit":"USD","domain":"Revenue","objective":"5.3.2","measure":"strategic-metric-9"},{"id":"community-relations-1","name":"Contributed Revenue","department":"Community Relations","unit":"USD","domain":"Revenue","objective":"5.3.2","measure":"strategic-metric-9"},{"id":"finance-5","name":"Excess Cash to Parent","department":"Finance","unit":"USD","domain":"Revenue","objective":"5.3.2","measure":"strategic-metric-9"},{"id":"annual-policy-engagements","name":"Engagements with Policy Decision-Makers","department":"Community Relations","unit":"count","domain":"Advocacy","objective":"3.2.2","measure":"strategic-metric-15"},{"id":"annual-testimonies-op-eds","name":"Testimonies / Op-Eds Delivered","department":"Community Relations","unit":"count","domain":"Advocacy","objective":"3.2.2","measure":"strategic-metric-15"},{"id":"operations-3","name":"User Engagement Rate (CRM & AM)","department":"Operations","unit":"percent","domain":"Operational Efficiency","objective":"4.3.1","measure":"strategic-metric-8"},{"id":"finance-technology-cost-savings","name":"Cost Savings from Technology","department":"Finance","unit":"USD","domain":"Operational Efficiency","objective":"4.3.1","measure":"strategic-metric-8"},{"id":"resident-services-9","name":"Resident survey response rate","unit":"percent","department":"Resident Services","domain":"Resident Impact","objective":"2.1.1","measure":"strategic-metric-18"},{"id":"operations-2","name":"Technologies adopted","unit":"count","department":"Operations","domain":"Operational Efficiency","objective":"4.3.1","measure":"strategic-metric-8"}]$roster$::jsonb) loop
  if exists(select 1 from compass_private.kpi_method_versions where metric_id=item->>'id' and state='published' and configuration->>'year'='2026') then
   select annual_objective_id into goal_id from compass_private.kpi_annual_plans where metric_id=item->>'id' and year=2026;
   if goal_id is null then
    select id into goal_id from compass_private.annual_objectives where year=2026 and strategic_objective_id=item->>'objective' and strategic_measure_id=item->>'measure' order by id limit 1;
    if goal_id is null then
     goal_id:=md5('compass:2026:reconciled:'||(item->>'objective')||':'||(item->>'measure'))::uuid;
     insert into compass_private.annual_objectives(id,year,title,strategic_objective_id,strategic_measure_id) values(goal_id,2026,'Report '||(item->>'domain')||' outcomes',item->>'objective',item->>'measure');
    end if;
    insert into compass_private.kpi_annual_plans(metric_id,year,annual_objective_id) values(item->>'id',2026,goal_id);
   end if;
   -- Repair missing annual alignment only; retain the method ID, numeric rules, and recorded results.
   alter table compass_private.kpi_method_versions disable trigger published_kpi_method_is_immutable;
   update compass_private.kpi_method_versions set configuration=jsonb_set(configuration,'{annualObjectiveId}',to_jsonb(goal_id)) where metric_id=item->>'id' and state='published' and configuration->>'year'='2026' and nullif(configuration->>'annualObjectiveId','') is null;
   alter table compass_private.kpi_method_versions enable trigger published_kpi_method_is_immutable;
   continue;
  end if;
  select * into strict source from compass_private.kpi_method_versions where metric_id=item->>'id' order by (state='published') desc,(configuration->>'year')::integer desc,version desc limit 1;
  domain:=item->>'domain';
  select a.id into goal_id from compass_private.kpi_annual_plans p join compass_private.annual_objectives a on a.id=p.annual_objective_id where p.metric_id=item->>'id' and p.year=2026;
  if goal_id is null then
   select strategic_objective_id,strategic_measure_id,title into objective,measure,goal_title from compass_private.annual_objectives where id=nullif(source.configuration->>'annualObjectiveId','')::uuid;
   if objective is null then objective:=item->>'objective';measure:=item->>'measure';goal_title:='Report '||domain||' outcomes';end if;
   select id into goal_id from compass_private.annual_objectives where year=2026 and strategic_objective_id=objective and strategic_measure_id=measure order by id limit 1;
   if goal_id is null then
    goal_id:=md5('compass:2026:reconciled:'||objective||':'||measure)::uuid;
    insert into compass_private.annual_objectives(id,year,title,strategic_objective_id,strategic_measure_id) values(goal_id,2026,goal_title,objective,measure);
   end if;
  end if;
  -- 2027 formulas and targets stay untouched. 2026 accepts a directly reported result.
  cfg:=(source.configuration-'baseline'-'target'-'components'-'replacesMetricId')||jsonb_build_object('year',2026,'name',item->>'name','domain',domain,'unit',item->>'unit','annualObjectiveId',goal_id,'startsOn','2026-01-01','effectiveFrom','2026-01-01','formula','reported','aggregation','latest','reportingMode','snapshot','scope','enterprise','target',null,'goalStatus','tracking','goalNote','Report the 2026 result. No unconfirmed numeric target is assumed.','sourceNote','Enter the reported 2026 figure from the responsible department.','definition','Reported '||(item->>'name')||' for 2026.','inputLabels',jsonb_build_object('value','Reported result ('||(item->>'unit')||')'));
  if jsonb_array_length(coalesce(cfg->'ownerDepartments','[]'))=0 then cfg:=cfg||jsonb_build_object('ownerDepartments',jsonb_build_array(item->>'department'),'relatedDepartment',item->>'department');end if;
  select coalesce(max(version),0)+1 into version_number from compass_private.kpi_method_versions where metric_id=item->>'id';
  insert into compass_private.kpi_method_versions(metric_id,version,state,effective_from,configuration,change_reason,published_at) values(item->>'id',version_number,'published','2026-01-01',cfg,'Restore 2026 reporting on the shared KPI identity; preserve all 2027 definitions',clock_timestamp());
  -- Preserve any custom working draft; superseded import drafts are retained in the backup.
  delete from compass_private.kpi_method_versions where metric_id=item->>'id' and state='draft' and configuration->>'year'='2026' and revision<=2 and change_reason in ('Existing definition retained during transition','Direct reporting setup from launch decisions');
  insert into compass_private.kpi_annual_plans(metric_id,year,annual_objective_id) values(item->>'id',2026,goal_id) on conflict do nothing;
  update compass_private.metric_definitions set tracking_starts_on=least(tracking_starts_on,'2026-01-01'::date) where id=item->>'id';
 end loop;
 -- Only explicit Q4 year-end targets, never the supplied standing figures or project-specific fees.
 insert into compass_private.annual_kpi_targets(metric_id,effective_month,value,operator) values
 ('community-relations-1','2026-10-01',960000,'gte'),('finance-1','2026-10-01',90,'gte'),
 ('finance-parent-noi','2026-10-01',-287000,'gte'),('finance-3','2026-10-01',1820000,'lte'),
 ('hr-retention-12-month','2026-10-01',62,'gte'),('human-resources-1','2026-10-01',80,'gte'),
 ('resident-services-1','2026-10-01',85,'gte'),('resident-services-9','2026-10-01',30,'gte') on conflict do nothing;
end; $restore_2026$;
CREATE OR REPLACE FUNCTION "public"."compass_admin_save_kpi_draft"("payload" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare metric_key text:=payload->>'metricId'; cfg jsonb:=payload->'configuration'; draft compass_private.kpi_method_versions; saved compass_private.kpi_method_versions;
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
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

create or replace function public.compass_admin_unlock_kpi(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare prior compass_private.kpi_method_versions; saved compass_private.kpi_method_versions; start_date date; plan_year integer; next_version integer;
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('kpi-method:'||(payload->>'metricId'),0));
 select * into strict prior from compass_private.kpi_method_versions where metric_id=payload->>'metricId' and id=(payload->>'publishedVersionId')::uuid and state='published';
 plan_year:=(prior.configuration->>'year')::integer;
 if exists(select 1 from compass_private.kpi_method_versions where metric_id=prior.metric_id and state='published' and configuration->>'year'=plan_year::text and (effective_from,version)>(prior.effective_from,prior.version)) then raise exception 'Published rules changed. Refresh before unlocking'; end if;
 select * into saved from compass_private.kpi_method_versions where metric_id=prior.metric_id and state='draft' and configuration->>'year'=plan_year::text;
 if found then return to_jsonb(saved); end if;
 if length(trim(coalesce(payload->>'reason','')))<5 then raise exception 'Describe why the rules need to change'; end if;
 start_date:=greatest((date_trunc('month',prior.effective_from)+interval '1 month')::date,
 case when plan_year=extract(year from current_date) then (date_trunc('month',current_date)+interval '1 month')::date else make_date(plan_year,1,1) end,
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
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 select metric_id into owner_name from compass_private.kpi_method_versions where id=(payload->>'draftId')::uuid;
 perform pg_advisory_xact_lock(hashtextextended('kpi-method:'||owner_name,0));
 select * into strict draft from compass_private.kpi_method_versions where id=(payload->>'draftId')::uuid for update;
 if draft.state='published' then return to_jsonb(draft); end if;
 if draft.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'Draft changed. Review it again before publishing'; end if;
 cfg:=draft.configuration; if cfg->>'formula'='weighted_blend' then perform compass_private.validate_kpi_blend(cfg); end if;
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

do $reader$ begin
 if to_regprocedure('public.compass_scorecard_range_before_kpi_identity(date,date)') is null then
  alter function public.compass_scorecard_range(date,date) rename to compass_scorecard_range_before_kpi_identity;
  revoke all on function public.compass_scorecard_range_before_kpi_identity(date,date) from public,anon,authenticated;
 end if;
end; $reader$;
create or replace function public.compass_scorecard_range(start_date date,end_date date) returns jsonb language sql security definer set search_path='' as $$select compass_private.canonical_kpi_document(public.compass_scorecard_range_before_kpi_identity(start_date,end_date));$$;
revoke all on function public.compass_scorecard_range(date,date) from public,anon;
grant execute on function public.compass_scorecard_range(date,date) to authenticated;
create or replace function compass_private.prevent_duplicate_kpi() returns trigger language plpgsql set search_path='' as $$
declare existing_id text;
begin
 if exists(select 1 from compass_private.metric_definitions where id=new.id) then return new;end if;
 existing_id:=compass_private.canonical_kpi_id(new.id);
 if existing_id<>new.id then raise exception 'This KPI already exists as %. Select it and add a dated plan.',existing_id;end if;
 perform pg_advisory_xact_lock(hashtextextended('kpi-name:'||lower(regexp_replace(trim(new.name),'[[:space:]]+',' ','g')),0));
 select id into existing_id from compass_private.metric_definitions where active and lower(regexp_replace(trim(name),'[[:space:]]+',' ','g'))=lower(regexp_replace(trim(new.name),'[[:space:]]+',' ','g')) limit 1;
 if existing_id is not null then raise exception 'A KPI named % already exists. Select it and edit its planning year.',new.name;end if;
 return new;
end; $$;
revoke all on function compass_private.prevent_duplicate_kpi() from public,anon,authenticated;
drop trigger if exists prevent_duplicate_kpi on compass_private.metric_definitions;
create trigger prevent_duplicate_kpi before insert on compass_private.metric_definitions for each row execute function compass_private.prevent_duplicate_kpi();
insert into compass_private.releases(version) values('20261130_kpi_identity_reporting') on conflict do nothing;
notify pgrst,'reload schema';
commit;
