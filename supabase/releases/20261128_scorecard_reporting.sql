begin;
set local lock_timeout='10s';

create table compass_private.annual_kpi_targets (
 metric_id text not null references compass_private.metric_definitions(id),
 effective_month date not null check(extract(day from effective_month)=1),
 value numeric not null check(value::text not in ('NaN','Infinity','-Infinity')),
 operator text not null check(operator in ('gte','gt','lte','lt')),
 revision integer not null default 1,
 primary key(metric_id,effective_month)
);
alter table compass_private.annual_kpi_targets enable row level security;
revoke all on compass_private.annual_kpi_targets from public,anon,authenticated;

create function public.compass_admin_save_annual_target(payload jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare
 metric_key text:=payload->>'metricId';
 effective date:=(payload->>'effectiveMonth')::date;
 request_id uuid:=(payload->>'requestId')::uuid;
 prior compass_private.annual_kpi_targets;
 saved compass_private.annual_kpi_targets;
 previous_event jsonb;
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 if request_id is null or coalesce(metric_key,'')='' or effective is null
    or extract(day from effective)<>1 or effective<date_trunc('month',now() at time zone 'America/New_York')::date then
  raise exception 'Choose the current month or a future month for the target';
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
revoke all on function public.compass_admin_save_annual_target(jsonb) from public,anon;
grant execute on function public.compass_admin_save_annual_target(jsonb) to authenticated;

alter function public.compass_kpi_catalog(integer) rename to compass_kpi_catalog_before_annual_targets;
revoke all on function public.compass_kpi_catalog_before_annual_targets(integer) from public,anon,authenticated;
create function public.compass_kpi_catalog(plan_year integer default extract(year from now())::integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare data jsonb:=public.compass_kpi_catalog_before_annual_targets(plan_year);
begin
 return data||jsonb_build_object('metrics',(
  select coalesce(jsonb_agg(metric||jsonb_build_object('annualTargets',(
   select coalesce(jsonb_agg(jsonb_build_object('effectiveMonth',effective_month,'revision',revision,
    'target',jsonb_build_object('value',value,'operator',operator)) order by effective_month),'[]'::jsonb)
   from compass_private.annual_kpi_targets where metric_id=metric->>'id' and extract(year from effective_month)=plan_year
  )) order by metric->>'name'),'[]'::jsonb)
  from jsonb_array_elements(data->'metrics') metric
 ));
end; $$;
revoke all on function public.compass_kpi_catalog(integer) from public,anon;
grant execute on function public.compass_kpi_catalog(integer) to authenticated;

-- Link closely related reported KPIs to shared annual objectives. Leave existing plans,
-- published versions and measures awaiting a definition with their current settings.
do $setup$
declare
 mapping record;
 draft compass_private.kpi_method_versions;
 cfg jsonb;
 goal uuid;
 owner_name text;
 affected integer;
 goal_key text;
begin
 for mapping in select * from (values
  ('Develop new affordable housing','1.1.3','strategic-metric-2',array['real-estate-development-1','real-estate-development-2','real-estate-development-3','real-estate-development-4','real-estate-development-5','real-estate-development-7','annual-units-under-development','strategic-metric-2']),
  ('Acquire and place affordable units in service','1.1.1','strategic-metric-2',array['annual-new-units-acquired-placed']),
  ('Rehabilitate and preserve affordable homes','1.1.2','strategic-metric-2',array['real-estate-development-6']),
  ('Grow new housing production','1.1.3','strategic-metric-1',array['strategic-metric-1']),
  ('Grow capital for predevelopment','1.2.1','strategic-metric-3',array['community-relations-8']),
  ('Strengthen liquidity and financial resilience','5.1.2','strategic-metric-10',array['finance-1','finance-3','finance-4','finance-5','finance-6','finance-7','finance-parent-noi','finance-10','property-management-2','property-management-3']),
  ('Grow and diversify community funding','5.2.2','strategic-metric-9',array['community-relations-1','community-relations-2','community-relations-3','community-relations-4','community-relations-5','community-relations-6','community-relations-11','community-relations-12']),
  ('Improve employee satisfaction and retention','4.1.2','strategic-metric-5',array['human-resources-1','human-resources-2','hr-retention-12-month']),
  ('Improve employee advocacy','4.1.2','strategic-metric-6',array['human-resources-12']),
  ('Improve efficiency through technology','4.3.2','strategic-metric-8',array['finance-technology-cost-savings']),
  ('Expand engagement with policymakers','3.2.1','strategic-metric-14',array['annual-policy-engagements','annual-testimonies-op-eds'])
 ) as list(title,objective_id,measure_id,metric_ids) loop
  goal_key:=mapping.objective_id||':'||mapping.measure_id;
  goal:=md5('compass:2026:annual-objective:'||goal_key)::uuid;
  for draft in select v.* from compass_private.kpi_method_versions v
   join compass_private.metric_definitions m on m.id=v.metric_id and m.active
   where v.metric_id=any(mapping.metric_ids) and v.state='draft'
   and v.change_reason='Direct reporting setup from launch decisions' and v.revision=2
   and v.configuration->>'year'='2026' and v.configuration->>'annualObjectiveId' is null
   and not exists(select 1 from compass_private.kpi_method_versions p where p.metric_id=v.metric_id and p.state='published')
   and not exists(select 1 from compass_private.kpi_annual_plans p where p.metric_id=v.metric_id and p.year=2026)
   order by v.metric_id for update of v loop
   insert into compass_private.annual_objectives(id,year,title,strategic_objective_id,strategic_measure_id)
   values(goal,2026,mapping.title,mapping.objective_id,mapping.measure_id) on conflict(id) do nothing;
   cfg:=draft.configuration||jsonb_build_object('annualObjectiveId',goal,'scope',case when draft.metric_id in ('finance-1','finance-parent-noi','human-resources-1','human-resources-2','hr-retention-12-month','human-resources-12') or draft.metric_id like 'strategic-metric-%' then 'enterprise' else draft.configuration->>'scope' end);
   update compass_private.metric_definitions set name=cfg->>'name',definition=cfg->>'definition',scope=cfg->>'scope',department=nullif(cfg->>'relatedDepartment',''),
    unit=cfg->>'unit',aggregation=cfg->>'aggregation',visualization=cfg->>'visualization',tracking_starts_on=(cfg->>'startsOn')::date,revision=revision+1
   where id=draft.metric_id;
   for owner_name in select distinct jsonb_array_elements_text(cfg->'ownerDepartments') loop
    insert into compass_private.kpi_department_owners values(draft.metric_id,owner_name) on conflict do nothing;
   end loop;
   insert into compass_private.kpi_annual_plans values(draft.metric_id,2026,goal) on conflict do nothing;
   get diagnostics affected=row_count;
   if affected<>1 then raise exception 'Annual planning changed concurrently for %',draft.metric_id; end if;
   update compass_private.kpi_method_versions set configuration=cfg,state='published',published_at=clock_timestamp(),
    revision=revision+1,change_reason='2026 annual scorecard setup' where id=draft.id;
  end loop;
 end loop;
end $setup$;

insert into compass_private.releases(version) values('20261128_scorecard_reporting');
notify pgrst,'reload schema';
commit;
