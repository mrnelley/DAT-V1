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
 __ALIASES__;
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
 for item in select value from jsonb_array_elements($roster$__ROSTER__$roster$::jsonb) loop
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
__FUNCTIONS__
insert into compass_private.releases(version) values('20261130_kpi_identity_reporting') on conflict do nothing;
notify pgrst,'reload schema';
commit;
