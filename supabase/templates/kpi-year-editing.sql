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