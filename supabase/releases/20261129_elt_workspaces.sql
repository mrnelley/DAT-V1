-- Shared ELT workspaces reference existing KPIs; results are never copied.
begin;
set local lock_timeout = '10s';
create table compass_private.elt_workspaces (
 id uuid primary key default gen_random_uuid(),
 title text not null check(length(trim(title)) between 1 and 250),
 source_objective_id uuid unique references compass_private.annual_objectives(id), revision integer not null default 1,
 created_by uuid references auth.users(id), created_at timestamptz not null default now()
);
create table compass_private.elt_workspace_metrics (
 workspace_id uuid not null references compass_private.elt_workspaces(id),
 metric_id text not null references compass_private.metric_definitions(id),
 added_by uuid references auth.users(id), added_at timestamptz not null default now(),
 primary key(workspace_id,metric_id)
);
create table compass_private.elt_quarterly_themes (
 quarter_start date primary key check(quarter_start=date_trunc('quarter',quarter_start)::date),
 title text not null check(length(trim(title)) between 1 and 250),
 revision integer not null default 1,
 updated_by uuid not null references auth.users(id), updated_at timestamptz not null default now()
);
alter table compass_private.elt_workspaces enable row level security;
alter table compass_private.elt_workspace_metrics enable row level security;
alter table compass_private.elt_quarterly_themes enable row level security;
revoke all on compass_private.elt_workspaces,compass_private.elt_workspace_metrics,compass_private.elt_quarterly_themes from public,anon,authenticated;

-- Preserve the original objective-derived cards as the initial workspaces.
insert into compass_private.elt_workspaces(title,source_objective_id)
select a.title,a.id from compass_private.annual_objectives a where a.year=2026 and a.active
and exists(select 1 from compass_private.kpi_annual_plans p join compass_private.metric_definitions m on m.id=p.metric_id and m.active where p.annual_objective_id=a.id);
insert into compass_private.elt_workspace_metrics(workspace_id,metric_id)
select distinct w.id,p.metric_id from compass_private.elt_workspaces w
join compass_private.annual_objectives original on original.id=w.source_objective_id
join compass_private.annual_objectives a on a.id=original.id or (a.year=2027 and a.strategic_objective_id=original.strategic_objective_id)
join compass_private.kpi_annual_plans p on p.annual_objective_id=a.id
on conflict do nothing;

create or replace function public.compass_elt_workspace(as_of date default current_date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare q date:=date_trunc('quarter',coalesce(as_of,current_date))::date;
begin
 perform compass_private.require_mvp();
 return jsonb_build_object('quarterStart',q,'quarterLabel',to_char(q,'"Q"Q YYYY'),
 'theme',(select jsonb_build_object('title',title,'revision',revision) from compass_private.elt_quarterly_themes where quarter_start=q),
 'canEdit',compass_private.can_read_metrics() and (compass_private.is_admin() or compass_private.person_roles(auth.uid()) && array['elt','executive']),
 'workspaces',case when compass_private.can_read_metrics() then (select coalesce(jsonb_agg(jsonb_build_object('id',w.id,'title',w.title,'revision',w.revision,
 'metricIds',(select coalesce(jsonb_agg(metric_id order by metric_id),'[]') from compass_private.elt_workspace_metrics where workspace_id=w.id)) order by w.created_at,w.title),'[]') from compass_private.elt_workspaces w) else '[]'::jsonb end);
end; $$;

create or replace function public.compass_save_elt_workspace(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare action text:=payload->>'action'; target uuid; q date; previous jsonb; result jsonb; clean_title text:=trim(payload->>'title');
begin
 perform compass_private.require_mvp();
 if not compass_private.can_read_metrics() or not (compass_private.is_admin() or compass_private.person_roles(auth.uid()) && array['elt','executive']) then
  raise exception 'ELT access required to edit workspaces or themes' using errcode='42501';
 end if;
 if action in ('create','theme','rename') and (clean_title is null or length(clean_title) not between 1 and 250) then raise exception 'Enter a title of 1 to 250 characters'; end if;
 case action
 when 'create' then
  target:=(payload->>'id')::uuid;
  if target is null then raise exception 'Workspace identifier required'; end if;
  insert into compass_private.elt_workspaces(id,title,created_by) values(target,clean_title,auth.uid()) on conflict(id) do nothing;
  if not exists(select 1 from compass_private.elt_workspaces where id=target and title=clean_title and created_by=auth.uid()) then raise exception 'Workspace identifier already in use'; end if;
  select to_jsonb(w) into result from compass_private.elt_workspaces w where id=target;
 when 'rename' then
  target:=(payload->>'workspaceId')::uuid;
  select to_jsonb(w) into previous from compass_private.elt_workspaces w where id=target for update;
  if previous is null then raise exception 'Workspace not found'; end if;
  if (previous->>'revision')::integer is distinct from (payload->>'expectedRevision')::integer then raise exception 'This title changed. Cancel and reopen it to see the latest title.'; end if;
  update compass_private.elt_workspaces set title=clean_title,revision=revision+1 where id=target;
  select to_jsonb(w) into result from compass_private.elt_workspaces w where id=target;
 when 'removeMetric' then
  target:=(payload->>'workspaceId')::uuid;
  delete from compass_private.elt_workspace_metrics where workspace_id=target and metric_id=payload->>'metricId';
  result:=jsonb_build_object('workspaceId',target,'metricId',payload->>'metricId');
 when 'addMetric' then
  target:=(payload->>'workspaceId')::uuid;
  if not exists(select 1 from compass_private.elt_workspaces where id=target) then raise exception 'Workspace not found'; end if;
  if not exists(select 1 from compass_private.metric_definitions where id=payload->>'metricId' and active) then raise exception 'Choose an active KPI'; end if;
  insert into compass_private.elt_workspace_metrics(workspace_id,metric_id,added_by) values(target,payload->>'metricId',auth.uid()) on conflict do nothing;
  result:=jsonb_build_object('workspaceId',target,'metricId',payload->>'metricId');
 when 'theme' then
  q:=(payload->>'quarterStart')::date;
  if q is null or q<>date_trunc('quarter',q)::date then raise exception 'Choose a valid quarter'; end if;
  perform pg_advisory_xact_lock(hashtextextended('compass-elt-theme-'||q::text,0));
  select to_jsonb(t) into previous from compass_private.elt_quarterly_themes t where quarter_start=q;
  if coalesce((previous->>'revision')::integer,0) is distinct from (payload->>'expectedRevision')::integer then raise exception 'The theme changed. Close and reopen it to review the latest version.'; end if;
  insert into compass_private.elt_quarterly_themes(quarter_start,title,updated_by) values(q,clean_title,auth.uid())
  on conflict(quarter_start) do update set title=excluded.title,revision=elt_quarterly_themes.revision+1,updated_by=auth.uid(),updated_at=clock_timestamp();
  select to_jsonb(t) into result from compass_private.elt_quarterly_themes t where quarter_start=q;
 else raise exception 'Unknown ELT workspace action';
 end case;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record)
 values(auth.uid(),'elt_'||action,coalesce(target::text,q::text),previous,result);
 return result;
end; $$;
revoke all on function public.compass_elt_workspace(date),public.compass_save_elt_workspace(jsonb) from public,anon;
grant execute on function public.compass_elt_workspace(date),public.compass_save_elt_workspace(jsonb) to authenticated;

-- Extend the existing explicit view-as dispatcher without weakening write checks.
do $dispatch$
declare definition text;
begin
 select pg_get_functiondef('public.compass_admin_workspace_call(uuid,text,jsonb)'::regprocedure) into definition;
 if position('compass_save_elt_workspace' in definition)=0 then
  definition:=replace(definition,'''compass_save_metric_entry'',''compass_save_weekly''','''compass_save_metric_entry'',''compass_save_weekly'',''compass_save_elt_workspace''');
  definition:=replace(definition,'''compass_kpi_catalog'',''compass_scorecard_data''','''compass_elt_workspace'',''compass_kpi_catalog'',''compass_scorecard_data''');
  definition:=replace(definition,'case operation','case operation
   when ''compass_elt_workspace'' then result:=public.compass_elt_workspace((arguments->>''as_of'')::date);
   when ''compass_save_elt_workspace'' then result:=public.compass_save_elt_workspace(arguments->''payload'');');
  if position('''compass_elt_workspace'',''compass_kpi_catalog''' in definition)=0 then raise exception 'Unexpected workspace dispatcher; review before extending'; end if;
  execute definition;
 end if;
end; $dispatch$;
insert into compass_private.releases(version) values('20261129_elt_workspaces');
notify pgrst,'reload schema';
commit;
