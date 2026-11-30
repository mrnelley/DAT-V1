begin;
do $test$
declare actor uuid; outsider uuid; target uuid:=gen_random_uuid(); another uuid:=gen_random_uuid(); response jsonb; before_entries bigint; seed_count integer;
begin
 select user_id into strict actor from compass_private.members where active and 'admin'=any(roles) order by user_id limit 1;
 select count(*) into before_entries from compass_private.metric_entries;
 perform set_config('request.jwt.claim.sub',actor::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 response:=public.compass_elt_workspace('2027-02-01');
 if response->>'quarterStart'<>'2027-01-01' or response->>'quarterLabel'<>'Q1 2027' or response->>'canEdit'<>'true' then raise exception 'Theme period or edit access incorrect'; end if;
 select count(*) into seed_count from compass_private.elt_workspaces;
 raise notice 'Preserved % starting ELT workspaces',seed_count;
 if seed_count<1 then raise exception 'No starting workspaces'; end if;
 perform public.compass_save_elt_workspace(jsonb_build_object('action','create','id',target,'title','Retention focus'));
 perform public.compass_save_elt_workspace(jsonb_build_object('action','create','id',target,'title','Retention focus'));
 perform public.compass_save_elt_workspace(jsonb_build_object('action','create','id',another,'title','People'));
 perform public.compass_save_elt_workspace(jsonb_build_object('action','addMetric','workspaceId',target,'metricId','human-resources-12'));
 perform public.compass_save_elt_workspace(jsonb_build_object('action','addMetric','workspaceId',target,'metricId','human-resources-12'));
 perform public.compass_save_elt_workspace(jsonb_build_object('action','addMetric','workspaceId',another,'metricId','human-resources-12'));
 if (select count(*) from compass_private.elt_workspace_metrics where workspace_id in(target,another) and metric_id='human-resources-12')<>2 then raise exception 'KPI copy must preserve both memberships without duplicates'; end if;
 perform public.compass_save_elt_workspace(jsonb_build_object('action','rename','workspaceId',target,'title','People thrive','expectedRevision',(select revision from compass_private.elt_workspaces where id=target)));
 begin
  perform public.compass_save_elt_workspace(jsonb_build_object('action','rename','workspaceId',target,'title','Stale edit','expectedRevision',1));
  raise exception 'Stale rename allowed' using errcode='XX000';
 exception when raise_exception then null; end;
 perform public.compass_save_elt_workspace(jsonb_build_object('action','removeMetric','workspaceId',target,'metricId','human-resources-12'));
 if not exists(select 1 from compass_private.elt_workspace_metrics where workspace_id=another and metric_id='human-resources-12') then raise exception 'Remove changed another workspace'; end if;
 perform public.compass_save_elt_workspace(jsonb_build_object('action','theme','quarterStart','2099-01-01','title','Make room to grow','expectedRevision',0));
 perform public.compass_save_elt_workspace(jsonb_build_object('action','theme','quarterStart','2099-01-01','title','Make room to thrive','expectedRevision',1));
 if public.compass_elt_workspace('2099-03-29')->'theme'->>'title'<>'Make room to thrive' then raise exception 'Theme not visible throughout quarter'; end if;
 if public.compass_elt_workspace('2099-04-01')->'theme'<>'null'::jsonb then raise exception 'Theme leaked into next quarter'; end if;
 begin
  perform public.compass_save_elt_workspace(jsonb_build_object('action','theme','quarterStart','2099-01-01','title','Stale theme','expectedRevision',1));
  raise exception 'Stale theme allowed' using errcode='XX000';
 exception when raise_exception then null; end;
 if (select count(*) from compass_private.metric_entries)<>before_entries then raise exception 'Workspace updates changed result history'; end if;
 if has_function_privilege('anon','public.compass_elt_workspace(date)','execute') or has_function_privilege('anon','public.compass_save_elt_workspace(jsonb)','execute') then raise exception 'Anonymous access granted'; end if;
 select m.user_id into outsider from compass_private.members m where m.active and not ('admin'=any(m.roles)) and compass_private.person_roles(m.user_id) && array['olt'] and not compass_private.person_roles(m.user_id) && array['elt','executive'] limit 1;
 if outsider is not null then
  perform set_config('request.jwt.claim.sub',outsider::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','authenticated')::text,true);
  begin
   perform public.compass_elt_workspace('2099-01-01');
   raise exception 'OLT read of ELT workspace allowed' using errcode='XX000';
  exception when insufficient_privilege then null; end;
  begin
   perform public.compass_save_elt_workspace(jsonb_build_object('action','create','id',gen_random_uuid(),'title','Not permitted'));
   raise exception 'OLT edit allowed' using errcode='XX000';
  exception when insufficient_privilege then null; end;
 end if;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 begin
  perform public.compass_elt_workspace('2027-01-01');
  raise exception 'Unknown user access allowed' using errcode='XX000';
 exception when insufficient_privilege then null; end;
end; $test$;
rollback;
