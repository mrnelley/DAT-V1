begin;
set local lock_timeout='10s';
-- Removing a workspace hides its card. Its former membership and audit remain.
alter table compass_private.elt_workspaces add column archived_at timestamptz, add column archived_by uuid references auth.users(id);
alter table compass_private.olt_workspaces add column archived_at timestamptz, add column archived_by uuid references auth.users(id);

do $patch$
declare definition text;
begin
 select pg_get_functiondef('public.compass_elt_workspace(date)'::regprocedure) into definition;
 definition:=replace(definition,'from compass_private.elt_workspaces w)', 'from compass_private.elt_workspaces w where w.archived_at is null)');
 if position('w.archived_at is null' in definition)=0 then raise exception 'Unexpected ELT reader'; end if;
 execute definition;
 select pg_get_functiondef('public.compass_olt_workspace(date)'::regprocedure) into definition;
 definition:=replace(definition,'from compass_private.olt_workspaces where owner_id=auth.uid())', 'from compass_private.olt_workspaces where owner_id=auth.uid() and archived_at is null)');
 if position('archived_at is null' in definition)=0 then raise exception 'Unexpected OLT reader'; end if;
 execute definition;

 select pg_get_functiondef('public.compass_save_elt_workspace(jsonb)'::regprocedure) into definition;
 definition:=replace(definition,' case action', $guard$
 if action in ('rename','addMetric','removeMetric','delete') then
  target:=(payload->>'workspaceId')::uuid;
  select to_jsonb(w) into previous from compass_private.elt_workspaces w where id=target and archived_at is null for update;
  if previous is null then raise exception 'Workspace no longer available. Reopen the board.'; end if;
 end if;
 case action$guard$);
 definition:=replace(definition, ' when ''create'' then', $delete$
 when 'delete' then
  if (previous->>'revision')::integer is distinct from (payload->>'expectedRevision')::integer then raise exception 'This workspace changed. Reopen it before deleting.'; end if;
  previous:=previous||jsonb_build_object('metricIds',(select coalesce(jsonb_agg(metric_id),'[]') from compass_private.elt_workspace_metrics where workspace_id=target));
  update compass_private.elt_workspaces set archived_at=clock_timestamp(),archived_by=auth.uid(),revision=revision+1 where id=target;
  select to_jsonb(w) into result from compass_private.elt_workspaces w where id=target;
 when 'create' then$delete$);
 definition:=replace(definition,'where id=target and title=clean_title and created_by=auth.uid()', 'where id=target and title=clean_title and created_by=auth.uid() and archived_at is null');
 definition:=replace(definition,$needle$  result:=jsonb_build_object('workspaceId',target,'metricId',payload->>'metricId');$needle$, $revision$  update compass_private.elt_workspaces set revision=revision+1 where id=target;$revision$||chr(10)||$needle$  result:=jsonb_build_object('workspaceId',target,'metricId',payload->>'metricId');$needle$);
 if position('require_leadership_space' in definition)=0 or position('when ''delete''' in definition)=0 then raise exception 'Unexpected ELT writer'; end if;
 execute definition;

 select pg_get_functiondef('public.compass_save_olt_workspace(jsonb)'::regprocedure) into definition;
 definition:=replace(definition,'where id=target and owner_id=auth.uid() for update', 'where id=target and owner_id=auth.uid() and archived_at is null for update');
 definition:=replace(definition,'where id=target and owner_id=auth.uid() and title=clean_title', 'where id=target and owner_id=auth.uid() and title=clean_title and archived_at is null');
 definition:=replace(definition,'  if action=''rename'' then', $delete$
  if action='delete' then
   if prior.revision is distinct from (payload->>'expectedRevision')::integer then raise exception 'This workspace changed. Reopen it before deleting.'; end if;
   update compass_private.olt_workspaces set archived_at=clock_timestamp(),archived_by=auth.uid(),revision=revision+1 where id=target;
  elsif action='rename' then$delete$);
 definition:=replace(definition,'set metric_ids=array(select distinct unnest(metric_ids||array[payload->>''metricId'']))', 'set revision=revision+1,metric_ids=array(select distinct unnest(metric_ids||array[payload->>''metricId'']))');
 definition:=replace(definition,'set metric_ids=array_remove(metric_ids,payload->>''metricId'')', 'set revision=revision+1,metric_ids=array_remove(metric_ids,payload->>''metricId'')');
 if position('require_leadership_space' in definition)=0 or position('action=''delete''' in definition)=0 then raise exception 'Unexpected OLT writer'; end if;
 execute definition;
end; $patch$;

-- Existing reminder links can open the OLT board too.
alter table compass_private.reporting_alerts drop constraint reporting_alert_page;
alter table compass_private.reporting_alerts add constraint reporting_alert_page check(destination<>'page' or (page_key is not null and page_key in ('leadership','olt','weekly','annual','strategic','profile','learn','admin')));
insert into compass_private.releases(version) values('20261130_workspace_usability');
notify pgrst,'reload schema';
commit;
