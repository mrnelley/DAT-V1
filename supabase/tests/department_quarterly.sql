begin;
-- All writes in this test are rolled back. It runs against a restored database.
do $test$
declare head uuid:=gen_random_uuid(); delegate uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); administrator uuid:=gen_random_uuid();
 request uuid:=gen_random_uuid(); draft jsonb; result jsonb; entry jsonb; before_count integer; source_count integer; session_id uuid; current_day date:=(now() at time zone 'America/New_York')::date;
begin
 select count(*) into before_count from compass_private.metric_entries;
 select count(*) into source_count from compass_private.leadership_commitments where quarter_start='2026-10-01';
 insert into auth.users(id,email) values(head,'qa-head@example.invalid'),(delegate,'qa-owner@example.invalid'),(outsider,'qa-staff@example.invalid'),(administrator,'qa-admin@example.invalid');
 insert into compass_private.positions(id,title,department,roles,head_departments) values ('qa-head','QA department head','Community Relations',array['elt'],array['Community Relations']),('qa-owner','QA department manager','Community Relations',array['staff'],'{}'),('qa-outsider','QA team member','Community Relations',array['olt'],'{}');
 update compass_private.positions set departments=array[department] where id in ('qa-head','qa-owner','qa-outsider');
 insert into compass_private.members(user_id,position_title,roles,departments,primary_position_id) values(head,'QA head','{}',array['Community Relations'],'qa-head'),(delegate,'QA owner','{}',array['Community Relations'],'qa-owner'),(outsider,'QA staff','{}',array['Community Relations'],'qa-outsider'),(administrator,'QA admin',array['admin'],'{}',null);
 insert into compass_private.position_assignments values(head,'qa-head'),(delegate,'qa-owner'),(outsider,'qa-outsider');
 insert into compass_private.departmental_priorities(id,department,title,year,active,source_file,source_refs,source_content,metric_ids,owner_ids) values('qa-workplan','Community Relations','QA owned workplan',extract(year from current_day),true,'QA','[]','{"ownerText":"QA manager","milestones":{"Q1":"Review"}}',array['community-relations-1'],array[delegate]);
 insert into compass_private.workplan_kpi_owners(priority_id,metric_id,user_id) values('qa-workplan','community-relations-1',delegate);
 perform set_config('request.jwt.claim.sub',administrator::text,true);
 if compass_private.can_manage_kpi('community-relations-1') or compass_private.can_access_metric('community-relations-1','Community Relations',true) then raise exception 'Admin alone received KPI authority'; end if;
 begin perform public.compass_admin_save_annual_target(jsonb_build_object('metricId','community-relations-1','effectiveMonth',date_trunc('month',current_day),'requestId',gen_random_uuid(),'value',10,'operator','gte'));raise exception 'Admin changed a KPI goal'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',outsider::text,true);
 if compass_private.can_access_metric('community-relations-1','Community Relations',true) then raise exception 'OLT membership alone received KPI ownership'; end if;
 perform set_config('request.jwt.claim.sub',head::text,true);
 if not compass_private.can_manage_kpi('community-relations-1') or compass_private.can_manage_kpi('finance-3') then raise exception 'Department-head scope is incorrect'; end if;
 if not (public.compass_metric_context()->'managedMetricIds') ? 'community-relations-1' then raise exception 'Missing UI capability'; end if;
 if not (public.compass_kpi_catalog(2026)->>'canCreate')::boolean then raise exception 'Head cannot plan KPIs'; end if;
 select configuration into draft from compass_private.kpi_method_versions where metric_id='finance-3' and state='published' order by version desc limit 1;
 begin perform public.compass_admin_save_kpi_draft(jsonb_build_object('metricId','finance-3','configuration',draft));raise exception 'Head changed another department KPI'; exception when insufficient_privilege then null; end;
 -- Heads can set a historical target without changing another year's target.
 perform public.compass_admin_save_annual_target(jsonb_build_object('metricId','community-relations-1','effectiveMonth','2026-02-01','requestId',request,'expectedRevision',null,'value',500,'operator','gte'));
 perform public.compass_admin_save_annual_target(jsonb_build_object('metricId','community-relations-1','effectiveMonth','2026-02-01','requestId',request,'expectedRevision',null,'value',500,'operator','gte'));
 perform set_config('request.jwt.claim.sub',delegate::text,true);
 if not compass_private.mvp_access() or not compass_private.can_report_kpi('community-relations-1',extract(year from current_day)::integer) or compass_private.can_manage_kpi('community-relations-1') or compass_private.can_report_kpi('community-relations-2') then raise exception 'Named owner scope is incorrect'; end if;
 begin perform public.compass_admin_save_annual_target(jsonb_build_object('metricId','community-relations-1','effectiveMonth',date_trunc('month',current_day),'requestId',gen_random_uuid(),'value',10,'operator','gte'));raise exception 'Named owner changed goal'; exception when insufficient_privilege then null; end;
 begin perform public.compass_save_metric_entry(jsonb_build_object('id',gen_random_uuid(),'metricId','community-relations-1','department','Community Relations','period','2026-10','observedOn','2026-10-01','value',10,'description','QA historical result'));raise exception 'Named owner changed historical results'; exception when insufficient_privilege then null; end;
 entry:=public.compass_save_metric_entry(jsonb_build_object('id',gen_random_uuid(),'metricId','community-relations-1','department','Community Relations','period',to_char(current_day,'YYYY-MM'),'observedOn',current_day,'value',10,'description','QA owner result'));
 result:=public.compass_save_workplan(jsonb_build_object('id','qa-workplan','expectedRevision',1,'title','Updated tactic','status','On track','note','Updated by owner','completedMilestones','[]'::jsonb,'milestones','{"Q1":"Updated milestone"}'::jsonb,'projectLinks','[{"title":"Project plan","url":"https://example.com/plan"}]'::jsonb));
 if result->>'title'<>'Updated tactic' or result->'project_links'->0->>'title'<>'Project plan' then raise exception 'Owner edit was not saved'; end if;
 begin perform public.compass_save_workplan(jsonb_build_object('id','qa-workplan','expectedRevision',2,'status','On track','note','','completedMilestones','[]'::jsonb,'ownerIds',jsonb_build_array(outsider)));raise exception 'Owner reassigned access'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',head::text,true);
 result:=public.compass_save_metric_entry(jsonb_build_object('id',entry->>'id','expectedRevision',1,'metricId','community-relations-1','department','Community Relations','period',to_char(current_day,'YYYY-MM'),'observedOn',current_day,'value',20,'description','Head corrected owner record'));
 if (result->>'value')::numeric<>20 or (result->>'revision')::integer<>2 then raise exception 'Head could not correct owned record'; end if;
 perform public.compass_save_commitment(jsonb_build_object('id','qa-q1','action','create','quarterStart','2027-01-01','category','QA','title','Q1 priority','owner','QA head','goal','Achieve result','metricIds',jsonb_build_array('community-relations-1')));
 if not exists(select 1 from jsonb_array_elements(public.compass_commitments('2027-02-01')->'items') e where e->>'id'='qa-q1') then raise exception 'Quarterly commitment not available'; end if;
 if exists(select 1 from jsonb_array_elements(public.compass_commitments('2027-05-01')->'items') e where e->>'id'='qa-q1') then raise exception 'Commitment leaked across quarters'; end if;
 if (select count(*) from compass_private.leadership_commitments where quarter_start='2026-10-01')<>source_count then raise exception 'Q4 commitments changed'; end if;
 -- Named owners can create their own workspace, but cannot edit another person's.
 perform set_config('request.jwt.claim.sub',delegate::text,true);
 result:=public.compass_save_olt_workspace(jsonb_build_object('id',gen_random_uuid(),'action','create','title','QA personal workspace'));
 perform set_config('request.jwt.claim.sub',outsider::text,true);
 begin perform public.compass_save_olt_workspace(jsonb_build_object('workspaceId',result->>'id','action','rename','title','Wrong person','expectedRevision',1));raise exception 'Another user edited a personal workspace'; exception when insufficient_privilege then null; end;
 -- Delegated sessions must enforce both read-only mode and the target's department scope.
 perform set_config('request.jwt.claim.sub',administrator::text,true);
 result:=public.compass_admin_start_workspace(head,false);session_id:=(result->>'id')::uuid;
 begin perform public.compass_admin_workspace_call(session_id,'compass_admin_save_annual_target',jsonb_build_object('payload',jsonb_build_object('metricId','community-relations-1')));raise exception 'Read-only session changed a target';exception when insufficient_privilege then null;end;
 if auth.uid()<>administrator then raise exception 'Delegated identity was not restored'; end if;
 result:=public.compass_admin_start_workspace(head,true);session_id:=(result->>'id')::uuid;
 result:=public.compass_admin_workspace_call(session_id,'compass_admin_save_annual_target',jsonb_build_object('payload',jsonb_build_object('metricId','community-relations-1','effectiveMonth','2026-03-01','requestId',gen_random_uuid(),'value',600,'operator','gte')));
 begin perform public.compass_admin_workspace_call(session_id,'compass_admin_save_annual_target',jsonb_build_object('payload',jsonb_build_object('metricId','finance-3','effectiveMonth','2026-03-01','requestId',gen_random_uuid(),'value',600,'operator','gte')));raise exception 'Delegated session crossed department scope';exception when insufficient_privilege then null;end;
 if auth.uid()<>administrator then raise exception 'Writable session identity was not restored'; end if;
 if not exists(select 1 from compass_private.admin_events where actor_id=administrator and subject=head::text and action='workspace_saved' and after_record->>'sessionId'=session_id::text) then raise exception 'Delegated write missing administrator audit'; end if;
 if (select count(*) from compass_private.metric_entries)<>before_count+1 then raise exception 'Unexpected result mutation'; end if;
end; $test$;
rollback;
