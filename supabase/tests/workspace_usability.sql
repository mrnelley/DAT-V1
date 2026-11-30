begin;
do $test$
declare actor uuid; outsider uuid; elt_id uuid:=gen_random_uuid(); olt_id uuid:=gen_random_uuid(); revision integer; entries_before bigint;
begin
 select user_id into strict actor from compass_private.members where active and 'admin'=any(roles) order by user_id limit 1;
 perform set_config('request.jwt.claim.sub',actor::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 select count(*) into entries_before from compass_private.metric_entries;
 perform public.compass_save_elt_workspace(jsonb_build_object('action','create','id',elt_id,'title','Trash check ELT'));
 perform public.compass_save_elt_workspace(jsonb_build_object('action','addMetric','workspaceId',elt_id,'metricId','finance-1'));
 begin
  perform public.compass_save_elt_workspace(jsonb_build_object('action','delete','workspaceId',elt_id,'expectedRevision',1));
  raise exception 'Stale ELT delete allowed' using errcode='XX000';
 exception when raise_exception then null; end;
 select w.revision into revision from compass_private.elt_workspaces w where id=elt_id;
 perform public.compass_save_elt_workspace(jsonb_build_object('action','delete','workspaceId',elt_id,'expectedRevision',revision));
 if exists(select 1 from jsonb_array_elements(public.compass_elt_workspace()->'workspaces') w where w->>'id'=elt_id::text) then raise exception 'ELT card still visible'; end if;
 if not exists(select 1 from compass_private.elt_workspace_metrics where workspace_id=elt_id and metric_id='finance-1') then raise exception 'Archived membership lost'; end if;
 begin
  perform public.compass_save_elt_workspace(jsonb_build_object('action','addMetric','workspaceId',elt_id,'metricId','finance-1'));
  raise exception 'Archived ELT edit allowed' using errcode='XX000';
 exception when raise_exception then null; end;
 perform public.compass_save_olt_workspace(jsonb_build_object('action','create','id',olt_id,'title','Trash check OLT'));
 perform public.compass_save_olt_workspace(jsonb_build_object('action','addMetric','workspaceId',olt_id,'metricId','finance-1'));
 select w.revision into revision from compass_private.olt_workspaces w where id=olt_id;
 if revision<>2 then raise exception 'OLT membership revision not advanced'; end if;
 perform public.compass_save_olt_workspace(jsonb_build_object('action','delete','workspaceId',olt_id,'expectedRevision',revision));
 if exists(select 1 from jsonb_array_elements(public.compass_olt_workspace()->'workspaces') w where w->>'id'=olt_id::text) then raise exception 'OLT card still visible'; end if;
 if not exists(select 1 from compass_private.olt_workspaces where id=olt_id and archived_at is not null and metric_ids=array['finance-1']) then raise exception 'OLT archive lost'; end if;
 if (select count(*) from compass_private.metric_entries)<>entries_before then raise exception 'Result history changed'; end if;
 if not exists(select 1 from compass_private.admin_events where action='elt_delete' and subject=elt_id::text) or not exists(select 1 from compass_private.admin_events where action='olt_delete' and subject=olt_id::text) then raise exception 'Missing deletion audit'; end if;
 select user_id into outsider from compass_private.members where active and not ('admin'=any(roles)) and 'olt'=any(compass_private.person_roles(user_id)) and not ('elt'=any(compass_private.person_roles(user_id))) limit 1;
 if outsider is not null then
  perform set_config('request.jwt.claim.sub',outsider::text,true);
  begin perform public.compass_elt_workspace();raise exception 'ELT access leaked' using errcode='XX000';exception when insufficient_privilege then null;end;
  begin perform public.compass_save_olt_workspace(jsonb_build_object('action','delete','workspaceId',olt_id,'expectedRevision',revision));raise exception 'Other owner delete allowed' using errcode='XX000';exception when insufficient_privilege then null;end;
 end if;
end; $test$;
rollback;
