begin;
set local lock_timeout='10s';
-- Reported totals do not require a transaction category. Legacy contribution entries retain that requirement in the write function.
alter table compass_private.metric_entries drop constraint contribution_category_check;
alter table compass_private.metric_entries add constraint contribution_category_check check (
 (contribution_kind='support' and category_id is null) or
 (contribution_kind='result' and ((metric_id='community-relations-1' and value>=0) or (metric_id<>'community-relations-1' and category_id is null)))
);
create or replace function public.compass_save_metric_entry(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare method compass_private.kpi_method_versions; cfg jsonb; formula text; definition compass_private.metric_definitions; existing compass_private.metric_entries; saved compass_private.metric_entries;
 entry_id uuid:=(payload->>'id')::uuid; observation date:=(payload->>'observedOn')::date;
 entry_period date; numeric_value numeric; count_n numeric:=(payload->>'numerator')::numeric; count_d numeric:=(payload->>'denominator')::numeric;
 kind text:=coalesce(payload->>'contributionKind','result'); linked_user uuid:=(payload->>'weeklyUserId')::uuid;
 linked_week date:=(payload->>'weeklyWeek')::date; linked_priority text:=nullif(payload->>'priorityId','');
 property_key uuid:=nullif(payload->>'propertyId','')::uuid; region_key uuid:=nullif(payload->>'regionId','')::uuid;
begin
 select * into definition from compass_private.metric_definitions where id=payload->>'metricId' and active;
 if not found then raise exception 'Unknown or inactive KPI'; end if;
 if not compass_private.can_access_metric(definition.id,payload->>'department',true) then raise exception 'KPI contribution access is disabled for this reporting department' using errcode='42501'; end if;
 if entry_id is null then raise exception 'A request ID is required'; end if;
 if coalesce(payload->>'period','') !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'Choose a reporting month'; end if;
 entry_period:=(payload->>'period'||'-01')::date;
 observation:=coalesce(observation,entry_period);
 if date_trunc('month',observation)::date<>entry_period then raise exception 'Observation date must be in the reporting month'; end if;
 if not exists(select 1 from compass_private.kpi_annual_plans where metric_id=definition.id and year=extract(year from entry_period)) then raise exception 'Plan this KPI against an annual objective before recording progress'; end if;
 perform pg_advisory_xact_lock(hashtextextended('kpi-method:'||definition.id,0));
 method:=compass_private.kpi_method_at(definition.id,observation); cfg:=method.configuration;
 if method.id is null or (cfg->>'year')::integer<>extract(year from observation) or observation<(cfg->>'startsOn')::date then raise exception 'This KPI is not yet tracking results on that date. Publish its calculation rules first'; end if;
 if cfg->>'reportingMode'='snapshot' and kind='result' then
  payload:=payload||jsonb_build_object('description',coalesce(nullif(trim(payload->>'description'),''),'Reported KPI update'));
 end if;
 if definition.id='community-relations-1' and kind='result' and cfg->>'reportingMode' is distinct from 'snapshot' and nullif(payload->>'categoryId','') is null then raise exception 'Choose a contribution category'; end if;
 formula:=coalesce(cfg->>'formula','reported');
 if kind='support' then numeric_value:=0; count_n:=null; count_d:=null;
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
  if existing.method_version_id is distinct from method.id then raise exception 'The observation date belongs to different locked rules. Create a new result instead'; end if;
  if existing.metric_id<>definition.id or existing.department<>payload->>'department' then raise exception 'Entry identity cannot change'; end if;
  if existing.created_by<>auth.uid() and not compass_private.is_admin() then raise exception 'Only the contributor or an Admin can correct this entry' using errcode='42501'; end if;
  if not(payload ? 'expectedRevision') then
   if existing.value=numeric_value and existing.numerator is not distinct from count_n and existing.denominator is not distinct from count_d
   and existing.observed_on=observation and existing.description=trim(payload->>'description') and existing.contribution_kind=kind
   and existing.category_id is not distinct from nullif(payload->>'categoryId','') and existing.priority_id is not distinct from linked_priority
   and existing.weekly_user_id is not distinct from linked_user and existing.weekly_week is not distinct from linked_week
   and existing.property_id is not distinct from property_key and existing.region_id is not distinct from region_key then return to_jsonb(existing); end if;
   raise exception 'Entry already exists; use Correct entry';
  end if;
  if existing.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'Entry changed; reload before saving'; end if;
  update compass_private.metric_entries set period=entry_period,observed_on=observation,value=numeric_value,numerator=count_n,denominator=count_d,
  description=trim(payload->>'description'),category_id=nullif(payload->>'categoryId',''),contribution_kind=kind,
  updated_at=clock_timestamp(),updated_by=auth.uid(),revision=revision+1,property_id=property_key,region_id=region_key
  where id=entry_id returning * into saved;
 else
  if payload ? 'expectedRevision' then raise exception 'Entry no longer exists'; end if;
  insert into compass_private.metric_entries(id,metric_id,department,period,observed_on,value,numerator,denominator,description,category_id,contribution_kind,
  created_by,updated_by,weekly_user_id,weekly_week,priority_id,property_id,region_id,leadership_roles,method_version_id)
  values(entry_id,definition.id,payload->>'department',entry_period,observation,numeric_value,count_n,count_d,trim(payload->>'description'),nullif(payload->>'categoryId',''),kind,
  auth.uid(),auth.uid(),linked_user,linked_week,linked_priority,property_key,region_key,compass_private.person_roles(auth.uid()),method.id) returning * into saved;
 end if;
 insert into compass_private.metric_entry_revisions(entry_id,revision,snapshot,author_id) values(saved.id,saved.revision,to_jsonb(saved),auth.uid());
 return to_jsonb(saved);
end; $$;



create or replace function public.compass_admin_publish_kpi(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare draft compass_private.kpi_method_versions; prior compass_private.kpi_method_versions; cfg jsonb; owner_name text; first_date date; latest_result date; plan_year integer;
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 select metric_id into owner_name from compass_private.kpi_method_versions where id=(payload->>'draftId')::uuid;
 perform pg_advisory_xact_lock(hashtextextended('kpi-method:'||owner_name,0));
 select * into strict draft from compass_private.kpi_method_versions where id=(payload->>'draftId')::uuid for update;
 if draft.state='published' then return to_jsonb(draft); end if;
 if draft.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'Draft changed. Review it again before publishing'; end if;
 cfg:=draft.configuration;
 if cfg->>'reportingMode'='snapshot' and (cfg->>'formula' is distinct from 'reported' or cfg->>'aggregation' is distinct from 'latest') then raise exception 'Direct reporting uses the reported value and latest result'; end if;
 if cfg->'baseline' is not null and cfg->'baseline'<>'null'::jsonb and (cfg->'baseline'->>'value' is null or (cfg->'baseline'->>'value')::numeric::text in ('NaN','Infinity','-Infinity') or nullif(cfg->'baseline'->>'date','') is null) then raise exception 'An opening balance requires a finite value and date'; end if;
  first_date:=(cfg->>'startsOn')::date; plan_year:=(cfg->>'year')::integer;
 if first_date is null or plan_year is null or plan_year not between 2026 and 2100 or draft.effective_from<first_date or extract(year from draft.effective_from)<>plan_year then raise exception 'Choose valid tracking and effective dates within the planning year'; end if;
 if length(trim(coalesce(cfg->>'definition','')))=0 or length(trim(coalesce(cfg->>'sourceNote','')))=0 then raise exception 'Describe the KPI and its data source'; end if;
 if coalesce(cfg->>'scope','') not in ('enterprise','department') or coalesce(cfg->>'visualization','') not in ('line','bar','number','progress') or nullif(cfg->>'unit','') is null then raise exception 'Choose the KPI scope, unit and display'; end if;
 if not exists(select 1 from compass_private.annual_objectives where id=(cfg->>'annualObjectiveId')::uuid and year=plan_year and active) then raise exception 'Choose an annual objective for this year'; end if;
 if jsonb_typeof(cfg->'ownerDepartments') is distinct from 'array' or jsonb_array_length(cfg->'ownerDepartments')=0 then raise exception 'Choose the owning departments'; end if;
 if coalesce(cfg->>'formula','') not in ('reported','percentage','ratio','difference','growth') or coalesce(cfg->>'aggregation','') not in ('latest','sum','cumulative','average','weighted_rate','ratio_of_totals') then raise exception 'Choose a supported calculation'; end if;
 if cfg->>'formula' in ('percentage','growth') and cfg->>'unit'<>'percent' then raise exception 'Percentage calculations use percent units'; end if;
 if cfg->>'aggregation' in ('sum','cumulative') and (cfg->>'unit' in ('percent','ratio','days') or cfg->>'formula' in ('percentage','ratio','growth')) then raise exception 'Rates, ratios and changes cannot be added'; end if;
 if (cfg->>'aggregation'='weighted_rate' and cfg->>'formula'<>'percentage') or (cfg->>'aggregation'='ratio_of_totals' and cfg->>'formula'<>'ratio') then raise exception 'The monthly rule does not match the calculation'; end if;
 if (cfg->>'formula'='reported' and nullif(trim(cfg->'inputLabels'->>'value'),'') is null) or (cfg->>'formula'<>'reported' and (nullif(trim(cfg->'inputLabels'->>'numerator'),'') is null or nullif(trim(cfg->'inputLabels'->>'denominator'),'') is null)) then raise exception 'Name the required inputs'; end if;
 select * into prior from compass_private.kpi_method_versions where metric_id=draft.metric_id and state='published' order by version desc limit 1;
 select max(observed_on) into latest_result from compass_private.metric_entries where metric_id=draft.metric_id;
 if prior.id is not null then
  if cfg->>'unit' is distinct from prior.configuration->>'unit' then raise exception 'Create a related KPI to change units; historical units must remain comparable'; end if;
  if first_date is distinct from (prior.configuration->>'startsOn')::date then raise exception 'The original tracking start is locked'; end if;
  if draft.effective_from<=prior.effective_from or extract(day from draft.effective_from)<>1 or (latest_result is not null and draft.effective_from<(date_trunc('month',latest_result)+interval '1 month')::date) then raise exception 'New rules must start after the latest reported month'; end if;
 end if;
 update compass_private.metric_definitions set name=cfg->>'name',definition=cfg->>'definition',scope=cfg->>'scope',department=nullif(cfg->>'relatedDepartment',''),unit=cfg->>'unit',aggregation=cfg->>'aggregation',visualization=cfg->>'visualization',tracking_starts_on=first_date,revision=revision+1 where id=draft.metric_id;
 delete from compass_private.kpi_department_owners where metric_id=draft.metric_id;
 for owner_name in select distinct jsonb_array_elements_text(cfg->'ownerDepartments') loop insert into compass_private.kpi_department_owners values(draft.metric_id,owner_name); end loop;
 insert into compass_private.kpi_annual_plans values(draft.metric_id,plan_year,(cfg->>'annualObjectiveId')::uuid) on conflict(metric_id,year) do update set annual_objective_id=excluded.annual_objective_id;
 if cfg->'target' is not null and cfg->'target'<>'null'::jsonb then
  if coalesce(cfg->'target'->>'operator','') not in ('gte','gt','lte','lt') or cfg->'target'->>'value' is null or (cfg->'target'->>'value')::numeric::text in ('NaN','Infinity','-Infinity') then raise exception 'Enter a finite target and comparison'; end if;
 end if;
 update compass_private.kpi_method_versions set state='published',published_at=clock_timestamp(),published_by=auth.uid(),revision=revision+1 where id=draft.id returning * into draft;
 insert into compass_private.admin_events(actor_id,action,subject,after_record) values(auth.uid(),'kpi_rules_published',draft.metric_id,to_jsonb(draft));
 return to_jsonb(draft);
end; $$;


-- Prepare only untouched setup drafts. Published rules and existing observations remain immutable.
do $setup$
declare item jsonb; draft compass_private.kpi_method_versions; prior compass_private.kpi_method_versions; definition compass_private.metric_definitions; cfg jsonb; effective date;
begin
 for item in select value from jsonb_array_elements($presets$[
  {
    "id": "finance-3",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "USD",
      "relatedDepartment": "Finance",
      "ownerDepartments": [
        "Finance"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current accounts receivable balance (USD)"
      },
      "name": "Accounts receivable",
      "baseline": {
        "value": 1800000,
        "date": "2026-11-28",
        "label": "Assumed opening balance"
      },
      "definition": "Current accounts receivable balance, compared with an assumed opening balance of $1,800,000.",
      "target": null
    }
  },
  {
    "id": "finance-5",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "USD",
      "relatedDepartment": "Finance",
      "ownerDepartments": [
        "Finance"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported amount (USD)"
      }
    }
  },
  {
    "id": "finance-6",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "USD",
      "relatedDepartment": "Finance",
      "ownerDepartments": [
        "Finance"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported amount (USD)"
      }
    }
  },
  {
    "id": "finance-7",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "USD",
      "relatedDepartment": "Finance",
      "ownerDepartments": [
        "Finance"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported amount (USD)"
      }
    }
  },
  {
    "id": "finance-9",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "USD",
      "relatedDepartment": "Finance",
      "ownerDepartments": [
        "Finance"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported amount (USD)"
      }
    }
  },
  {
    "id": "finance-parent-noi",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "USD",
      "relatedDepartment": "Finance",
      "ownerDepartments": [
        "Finance"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported amount (USD)"
      }
    }
  },
  {
    "id": "asset-management-fees",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "USD",
      "relatedDepartment": "Finance",
      "ownerDepartments": [
        "Finance"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported amount (USD)"
      }
    }
  },
  {
    "id": "property-management-5",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "USD",
      "relatedDepartment": "Finance",
      "ownerDepartments": [
        "Finance"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported amount (USD)"
      }
    }
  },
  {
    "id": "finance-technology-cost-savings",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "USD",
      "relatedDepartment": "Finance",
      "ownerDepartments": [
        "Finance"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported amount (USD)"
      }
    }
  },
  {
    "id": "finance-1",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "days",
      "relatedDepartment": "Finance",
      "ownerDepartments": [
        "Finance"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported days"
      }
    }
  },
  {
    "id": "strategic-metric-10",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "days",
      "relatedDepartment": "Finance",
      "ownerDepartments": [
        "Finance"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported days"
      }
    }
  },
  {
    "id": "finance-4",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "ratio",
      "relatedDepartment": "Finance",
      "ownerDepartments": [
        "Finance"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported ratio"
      }
    }
  },
  {
    "id": "finance-2",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Finance",
      "ownerDepartments": [
        "Finance"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported percentage"
      }
    }
  },
  {
    "id": "finance-8",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Finance",
      "ownerDepartments": [
        "Finance"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported percentage"
      }
    }
  },
  {
    "id": "finance-10",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Finance",
      "ownerDepartments": [
        "Finance"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported percentage"
      }
    }
  },
  {
    "id": "finance-13",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Finance",
      "ownerDepartments": [
        "Finance"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported percentage"
      }
    }
  },
  {
    "id": "finance-12",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "count",
      "relatedDepartment": "Finance",
      "ownerDepartments": [
        "Finance"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "real-estate-development-2",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "units",
      "relatedDepartment": "Real Estate Development",
      "ownerDepartments": [
        "Real Estate Development"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "real-estate-development-4",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "units",
      "relatedDepartment": "Real Estate Development",
      "ownerDepartments": [
        "Real Estate Development"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "real-estate-development-5",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "units",
      "relatedDepartment": "Real Estate Development",
      "ownerDepartments": [
        "Real Estate Development"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "real-estate-development-6",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "units",
      "relatedDepartment": "Real Estate Development",
      "ownerDepartments": [
        "Real Estate Development"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "real-estate-development-7",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "units",
      "relatedDepartment": "Real Estate Development",
      "ownerDepartments": [
        "Real Estate Development"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "annual-new-units-acquired-placed",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "units",
      "relatedDepartment": "Real Estate Development",
      "ownerDepartments": [
        "Real Estate Development"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "annual-units-under-development",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "units",
      "relatedDepartment": "Real Estate Development",
      "ownerDepartments": [
        "Real Estate Development"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "strategic-metric-2",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "units",
      "relatedDepartment": "Real Estate Development",
      "ownerDepartments": [
        "Real Estate Development"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "real-estate-development-3",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "count",
      "relatedDepartment": "Real Estate Development",
      "ownerDepartments": [
        "Real Estate Development"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "real-estate-development-1",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Real Estate Development",
      "ownerDepartments": [
        "Real Estate Development"
      ],
      "visualization": "line",
      "sourceNote": "Report the current percentage using the latest submitted deadline. Project tracking remains outside Compass.",
      "inputLabels": {
        "value": "Reported project percentage"
      }
    }
  },
  {
    "id": "real-estate-development-9",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Real Estate Development",
      "ownerDepartments": [
        "Real Estate Development"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported percentage"
      }
    }
  },
  {
    "id": "strategic-metric-1",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Real Estate Development",
      "ownerDepartments": [
        "Real Estate Development"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported percentage"
      }
    }
  },
  {
    "id": "real-estate-development-8",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "USD",
      "relatedDepartment": "Real Estate Development",
      "ownerDepartments": [
        "Real Estate Development"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported amount (USD)"
      }
    }
  },
  {
    "id": "property-management-2",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "USD",
      "relatedDepartment": "Property Management",
      "ownerDepartments": [
        "Property Management"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported amount (USD)"
      },
      "name": "Rent collected",
      "definition": "Reported rent collection amount in dollars.",
      "target": null
    }
  },
  {
    "id": "property-management-13",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "USD",
      "relatedDepartment": "Property Management",
      "ownerDepartments": [
        "Property Management"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported amount (USD)"
      }
    }
  },
  {
    "id": "property-management-3",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Property Management",
      "ownerDepartments": [
        "Property Management"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported percentage"
      }
    }
  },
  {
    "id": "property-management-4",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Property Management",
      "ownerDepartments": [
        "Property Management"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported percentage"
      }
    }
  },
  {
    "id": "property-management-14",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Property Management",
      "ownerDepartments": [
        "Property Management"
      ],
      "visualization": "line",
      "sourceNote": "Report the current percentage using the latest submitted deadline. Project tracking remains outside Compass.",
      "inputLabels": {
        "value": "Reported project percentage"
      }
    }
  },
  {
    "id": "property-management-17",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Property Management",
      "ownerDepartments": [
        "Property Management"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported percentage"
      }
    }
  },
  {
    "id": "property-management-1",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "count",
      "relatedDepartment": "Property Management",
      "ownerDepartments": [
        "Property Management"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "property-management-7",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "count",
      "relatedDepartment": "Property Management",
      "ownerDepartments": [
        "Property Management"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "property-management-9",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "count",
      "relatedDepartment": "Property Management",
      "ownerDepartments": [
        "Property Management"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "property-management-12",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "days",
      "relatedDepartment": "Property Management",
      "ownerDepartments": [
        "Property Management"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported days"
      }
    }
  },
  {
    "id": "property-management-15",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "days",
      "relatedDepartment": "Property Management",
      "ownerDepartments": [
        "Property Management"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported days"
      }
    }
  },
  {
    "id": "property-management-8",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "score",
      "relatedDepartment": "Property Management",
      "ownerDepartments": [
        "Property Management"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "property-management-16",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "score",
      "relatedDepartment": "Property Management",
      "ownerDepartments": [
        "Property Management"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "human-resources-1",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Human Resources",
      "ownerDepartments": [
        "Human Resources"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported percentage"
      }
    }
  },
  {
    "id": "human-resources-2",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Human Resources",
      "ownerDepartments": [
        "Human Resources"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported percentage"
      },
      "definition": "Reported employee retention percentage across the entire organization."
    }
  },
  {
    "id": "human-resources-3",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Human Resources",
      "ownerDepartments": [
        "Human Resources"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported percentage"
      }
    }
  },
  {
    "id": "human-resources-11",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Human Resources",
      "ownerDepartments": [
        "Human Resources"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported percentage"
      }
    }
  },
  {
    "id": "human-resources-13",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Human Resources",
      "ownerDepartments": [
        "Human Resources"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported percentage"
      }
    }
  },
  {
    "id": "hr-retention-12-month",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Human Resources",
      "ownerDepartments": [
        "Human Resources"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported percentage"
      },
      "definition": "Reported employee retention percentage across the entire organization."
    }
  },
  {
    "id": "strategic-metric-5",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Human Resources",
      "ownerDepartments": [
        "Human Resources"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported percentage"
      }
    }
  },
  {
    "id": "strategic-metric-7",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Human Resources",
      "ownerDepartments": [
        "Human Resources"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported percentage"
      }
    }
  },
  {
    "id": "human-resources-4",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "count",
      "relatedDepartment": "Human Resources",
      "ownerDepartments": [
        "Human Resources"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "human-resources-5",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "count",
      "relatedDepartment": "Human Resources",
      "ownerDepartments": [
        "Human Resources"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "human-resources-6",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "count",
      "relatedDepartment": "Human Resources",
      "ownerDepartments": [
        "Human Resources"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "human-resources-9",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "count",
      "relatedDepartment": "Human Resources",
      "ownerDepartments": [
        "Human Resources"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "human-resources-7",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "score",
      "relatedDepartment": "Human Resources",
      "ownerDepartments": [
        "Human Resources"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "human-resources-12",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "score",
      "relatedDepartment": "Human Resources",
      "ownerDepartments": [
        "Human Resources"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "strategic-metric-6",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "score",
      "relatedDepartment": "Human Resources",
      "ownerDepartments": [
        "Human Resources"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "human-resources-10",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "days",
      "relatedDepartment": "Human Resources",
      "ownerDepartments": [
        "Human Resources"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported days"
      }
    }
  },
  {
    "id": "community-relations-1",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "USD",
      "relatedDepartment": "Community Relations",
      "ownerDepartments": [
        "Community Relations"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported amount (USD)"
      }
    }
  },
  {
    "id": "community-relations-2",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "USD",
      "relatedDepartment": "Community Relations",
      "ownerDepartments": [
        "Community Relations"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported amount (USD)"
      }
    }
  },
  {
    "id": "community-relations-3",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "USD",
      "relatedDepartment": "Community Relations",
      "ownerDepartments": [
        "Community Relations"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported amount (USD)"
      }
    }
  },
  {
    "id": "community-relations-4",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "USD",
      "relatedDepartment": "Community Relations",
      "ownerDepartments": [
        "Community Relations"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported amount (USD)"
      }
    }
  },
  {
    "id": "community-relations-5",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "USD",
      "relatedDepartment": "Community Relations",
      "ownerDepartments": [
        "Community Relations"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported amount (USD)"
      }
    }
  },
  {
    "id": "community-relations-8",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "USD",
      "relatedDepartment": "Community Relations",
      "ownerDepartments": [
        "Community Relations"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported amount (USD)"
      }
    }
  },
  {
    "id": "community-relations-11",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "USD",
      "relatedDepartment": "Community Relations",
      "ownerDepartments": [
        "Community Relations"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported amount (USD)"
      }
    }
  },
  {
    "id": "community-relations-6",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Community Relations",
      "ownerDepartments": [
        "Community Relations"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported percentage"
      }
    }
  },
  {
    "id": "community-relations-7",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Community Relations",
      "ownerDepartments": [
        "Community Relations"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported percentage"
      },
      "allowAbove100": true
    }
  },
  {
    "id": "community-relations-9",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Community Relations",
      "ownerDepartments": [
        "Community Relations"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported percentage"
      }
    }
  },
  {
    "id": "community-relations-10",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Community Relations",
      "ownerDepartments": [
        "Community Relations"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported percentage"
      }
    }
  },
  {
    "id": "community-relations-12",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Community Relations",
      "ownerDepartments": [
        "Community Relations"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported percentage"
      }
    }
  },
  {
    "id": "community-relations-15",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "relatedDepartment": "Community Relations",
      "ownerDepartments": [
        "Community Relations"
      ],
      "visualization": "line",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported percentage"
      }
    }
  },
  {
    "id": "community-relations-14",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "count",
      "relatedDepartment": "Community Relations",
      "ownerDepartments": [
        "Community Relations"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "community-relations-16",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "count",
      "relatedDepartment": "Community Relations",
      "ownerDepartments": [
        "Community Relations"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "community-relations-17",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "count",
      "relatedDepartment": "Community Relations",
      "ownerDepartments": [
        "Community Relations"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "annual-resident-stories",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "count",
      "relatedDepartment": "Community Relations",
      "ownerDepartments": [
        "Community Relations"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "annual-positive-news",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "count",
      "relatedDepartment": "Community Relations",
      "ownerDepartments": [
        "Community Relations"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "annual-policy-engagements",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "count",
      "relatedDepartment": "Community Relations",
      "ownerDepartments": [
        "Community Relations"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "annual-testimonies-op-eds",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "count",
      "relatedDepartment": "Community Relations",
      "ownerDepartments": [
        "Community Relations"
      ],
      "visualization": "bar",
      "sourceNote": "Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.",
      "inputLabels": {
        "value": "Current reported value"
      }
    }
  },
  {
    "id": "operations-5",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "visualization": "line",
      "inputLabels": {
        "value": "Reported project percentage"
      },
      "sourceNote": "Report the current percentage using the latest submitted deadline. Project tracking remains outside Compass."
    }
  },
  {
    "id": "operations-6",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "visualization": "line",
      "inputLabels": {
        "value": "Reported project percentage"
      },
      "sourceNote": "Report the current percentage using the latest submitted deadline. Project tracking remains outside Compass."
    }
  },
  {
    "id": "operations-7",
    "config": {
      "reportingMode": "snapshot",
      "formula": "reported",
      "aggregation": "latest",
      "unit": "percent",
      "visualization": "line",
      "inputLabels": {
        "value": "Reported project percentage"
      },
      "sourceNote": "Report the current percentage using the latest submitted deadline. Project tracking remains outside Compass."
    }
  }
]$presets$::jsonb) loop
  perform pg_advisory_xact_lock(hashtextextended('kpi-method:'||(item->>'id'),0));
  select * into definition from compass_private.metric_definitions where id=item->>'id' and active;
  if not found then continue; end if;
  select * into draft from compass_private.kpi_method_versions where metric_id=definition.id and state='draft' for update;
  select * into prior from compass_private.kpi_method_versions where metric_id=definition.id and state='published' order by version desc limit 1;
  if draft.id is not null and (draft.revision<>1 or draft.change_reason<>'Existing definition retained during transition') then continue; end if;
  if draft.id is null and prior.id is null then continue; end if;
  if prior.id is not null and prior.configuration->>'unit' is distinct from item->'config'->>'unit' then continue; end if;
  cfg:=coalesce(draft.configuration,prior.configuration)||(item->'config');
  cfg:=cfg||jsonb_build_object('definition',coalesce(nullif(cfg->>'definition',''),definition.name||' as reported by the responsible department.'));
  if draft.id is not null then
   update compass_private.kpi_method_versions set configuration=cfg,revision=revision+1,change_reason='Direct reporting setup from launch decisions' where id=draft.id;
  else
   effective:=greatest((date_trunc('month',prior.effective_from)+interval '1 month')::date,(date_trunc('month',current_date)+interval '1 month')::date,(select (date_trunc('month',max(observed_on))+interval '1 month')::date from compass_private.metric_entries where metric_id=definition.id));
   cfg:=cfg||jsonb_build_object('effectiveFrom',effective,'year',extract(year from effective)::integer);
   insert into compass_private.kpi_method_versions(metric_id,version,state,effective_from,configuration,change_reason)
   values(definition.id,prior.version+1,'draft',effective,cfg,'Direct reporting setup from launch decisions');
  end if;
 end loop;
end $setup$;
insert into compass_private.releases(version) values('20261128_reporting_defaults');
notify pgrst,'reload schema';
commit;
