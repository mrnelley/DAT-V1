begin;
do $test$
declare admin_id uuid; olt_id uuid; first_workspace uuid:=gen_random_uuid(); second_workspace uuid:=gen_random_uuid(); data jsonb; saved jsonb; observations_before bigint; weekly_revision integer; view_session uuid;
begin
 select user_id into strict admin_id from compass_private.members where active and 'admin'=any(roles) limit 1;
 select m.user_id into strict olt_id from compass_private.members m where active and m.user_id<>admin_id and compass_private.person_roles(m.user_id) && array['olt'] limit 1;
 select count(*) into observations_before from compass_private.metric_entries;
 perform set_config('request.jwt.claim.sub',admin_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'role','authenticated')::text,true);
 data:=public.compass_commitments('2026-11-30');
 if jsonb_array_length(data->'items')<>10 then raise exception 'Expected ten Q4 commitments'; end if;
 if jsonb_array_length(public.compass_commitments('2027-01-01')->'items')<>0 then raise exception 'Wrong-quarter commitments leaked'; end if;
 data:=data->'items'->0;
 perform public.compass_save_commitment(jsonb_build_object('id',data->>'id','expectedRevision',data->'revision','action','complete','completed',true));
 if not (select completed from compass_private.leadership_commitments where id=data->>'id') then raise exception 'Completion did not persist'; end if;
 begin
  perform public.compass_save_commitment(jsonb_build_object('id',data->>'id','expectedRevision',data->'revision','action','complete','completed',false));
  raise exception 'Stale completion allowed' using errcode='XX000';
 exception when raise_exception then null; end;
 perform public.compass_save_commitment(jsonb_build_object('id',data->>'id','expectedRevision',(data->>'revision')::integer+1,'action','standing','standing','Test progress note'));
 if (select source_standing from compass_private.leadership_commitments where id=data->>'id') is distinct from data->>'sourceStanding' then raise exception 'Original standing was lost'; end if;
 perform public.compass_save_commitment(jsonb_build_object('id',data->>'id','expectedRevision',(data->>'revision')::integer+2,'action','complete','completed',false));
 if exists(select 1 from compass_private.leadership_commitments where id=data->>'id' and (completed or completed_at is not null or completed_by is not null)) then raise exception 'Reopen did not clear completion'; end if;
 if (select count(*) from compass_private.departmental_priorities where year=2027 and source_content is not null)<>63 then raise exception 'Expected 63 source tactics'; end if;
 if jsonb_array_length(public.compass_workplans(2027)->'tactics')<>63 then raise exception 'Workplan API incomplete'; end if;
 if (select count(*) from compass_private.workplan_objectives where year=2027)<>39 then raise exception 'Expected 39 department objective records'; end if;
 -- Current permissions require explicit tactic ownership even for Admin.
 -- This fixture assignment is rolled back with the lifecycle test.
 update compass_private.departmental_priorities set owner_ids=array_append(owner_ids,admin_id)
 where id=(public.compass_workplans(2027)->'tactics'->0->>'id') and not admin_id=any(owner_ids);
 data:=public.compass_workplans(2027)->'tactics'->0;
 perform public.compass_save_workplan(jsonb_build_object('id',data->>'id','expectedRevision',data->'revision','status','On track','note','Test workplan progress','completedMilestones',jsonb_build_array('Q1')));
 if (select source_content from compass_private.departmental_priorities where id=data->>'id') is distinct from data->'content' then raise exception 'Plan progress overwrote source'; end if;
 begin
  perform public.compass_save_workplan(jsonb_build_object('id',data->>'id','expectedRevision',data->'revision','status','Complete','note','','completedMilestones','[]'::jsonb));
  raise exception 'Stale workplan update allowed' using errcode='XX000';
 exception when raise_exception then null; end;
 data:=public.compass_weekly_context('2027-01-04');
 if jsonb_array_length(data->'workplanContext'->'tactics')<>63 then raise exception 'Weekly workplan context incomplete'; end if;
 select coalesce(max(revision),0) into weekly_revision from compass_private.person_weekly_reports where user_id=admin_id and week='2027-01-04';
 saved:=public.compass_save_weekly(jsonb_build_object('userId',admin_id,'week','2027-01-04','expectedRevision',weekly_revision,'draft',jsonb_build_object('capacity','capacity','note','Test workplan submission','entries',jsonb_build_array(jsonb_build_object('id','launch-rollback-test','title','Prepare disposition options','desiredResult','Options documented','commitmentType','department','departmentPriorityId','2027-red-tactic-02','due','2027-01-08','status','good','kpiIds','[]'::jsonb,'tasks','[]'::jsonb)))) ,true);
 if saved->'submitted'->'entries'->0->>'departmentPriorityId'<>'2027-red-tactic-02' then raise exception 'KPI-free tactic did not save'; end if;
 perform public.compass_save_olt_workspace(jsonb_build_object('action','create','id',first_workspace,'title','Admin personal board'));
 perform set_config('request.jwt.claim.sub',olt_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',olt_id,'role','authenticated')::text,true);
 data:=public.compass_olt_workspace('2026-11-30');
 if exists(select 1 from jsonb_array_elements(data->'workspaces') w where w->>'id'=first_workspace::text) then raise exception 'Personal workspace leaked'; end if;
 begin
  perform public.compass_save_olt_workspace(jsonb_build_object('action','rename','workspaceId',first_workspace,'title','Unauthorized','expectedRevision',1));
  raise exception 'Cross-user edit allowed' using errcode='XX000';
 exception when insufficient_privilege then null; end;
 perform public.compass_save_olt_workspace(jsonb_build_object('action','create','id',second_workspace,'title','OLT personal board'));
 perform public.compass_save_olt_workspace(jsonb_build_object('action','addMetric','workspaceId',second_workspace,'metricId','finance-1'));
 perform public.compass_save_olt_workspace(jsonb_build_object('action','addMetric','workspaceId',second_workspace,'metricId','finance-1'));
 if (select cardinality(metric_ids) from compass_private.olt_workspaces where id=second_workspace)<>1 then raise exception 'Duplicate personal KPI'; end if;
 perform public.compass_save_olt_workspace(jsonb_build_object('action','rename','workspaceId',second_workspace,'title','My priorities','expectedRevision',(select revision from compass_private.olt_workspaces where id=second_workspace)));
 perform public.compass_save_olt_workspace(jsonb_build_object('action','removeMetric','workspaceId',second_workspace,'metricId','finance-1'));
 if jsonb_array_length(public.compass_commitments('2026-11-30')->'items')<>10 then raise exception 'OLT cannot see shared Q4 list'; end if;
 perform set_config('request.jwt.claim.sub',admin_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'role','authenticated')::text,true);
 view_session:=(public.compass_admin_start_workspace(olt_id,false)->>'id')::uuid;
 data:=public.compass_admin_workspace_call(view_session,'compass_commitments',jsonb_build_object('as_of','2026-11-30'));
 if jsonb_array_length(data->'items')<>10 then raise exception 'View-as read failed'; end if;
 begin
  perform public.compass_admin_workspace_call(view_session,'compass_save_commitment',jsonb_build_object('payload',jsonb_build_object('id',data->'items'->0->>'id','expectedRevision',data->'items'->0->'revision','action','complete','completed',true)));
  raise exception 'Read-only view-as wrote commitment' using errcode='XX000';
 exception when insufficient_privilege then null; end;
 if auth.uid()<>admin_id then raise exception 'View-as failed to restore admin identity'; end if;
 view_session:=(public.compass_admin_start_workspace(olt_id,true)->>'id')::uuid;
 perform public.compass_admin_workspace_call(view_session,'compass_save_olt_workspace',jsonb_build_object('payload',jsonb_build_object('action','rename','workspaceId',second_workspace,'title','View-as OLT board','expectedRevision',(select revision from compass_private.olt_workspaces where id=second_workspace))));
 if (select title from compass_private.olt_workspaces where id=second_workspace)<>'View-as OLT board' then raise exception 'Enabled view-as save failed'; end if;
 if (select count(*) from compass_private.metric_entries)<>observations_before then raise exception 'Launch edits changed KPI observations'; end if;
 if has_function_privilege('anon','public.compass_save_commitment(jsonb)','execute') or has_table_privilege('authenticated','compass_private.leadership_commitments','UPDATE') then raise exception 'Public write access exposed'; end if;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 begin
  perform public.compass_commitments('2026-11-30');raise exception 'Unknown user read allowed' using errcode='XX000';
 exception when insufficient_privilege then null; end;
end; $test$;
rollback;
select 'Launch data, completion/reopen, source preservation, revision conflicts, weekly links, and personal-workspace isolation passed' as result;
