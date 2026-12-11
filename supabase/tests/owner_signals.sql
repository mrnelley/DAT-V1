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

 update compass_private.positions set department='Community Relations',departments=array['Finance','Community Relations'] where id='qa-owner';
 perform set_config('request.jwt.claim.sub',head::text,true);
 result:=public.compass_save_kpi_signal(jsonb_build_object('id',request,'metricId','community-relations-1','observedOn',current_day,'status','risk','note','Head assessment'));
 perform public.compass_save_kpi_signal(jsonb_build_object('id',request,'metricId','community-relations-1','observedOn',current_day,'status','risk','note','Head assessment'));
 if (select count(*) from compass_private.kpi_signals where id=request)<>1 then raise exception 'Duplicate signal';end if;
 if not (result->>'official')::boolean then raise exception 'Head signal not official';end if;
 result:=public.compass_weekly_context(current_day);
 if not exists(select 1 from jsonb_array_elements(result->'people') p where p->>'id'=delegate::text and p->>'points' is not null) then raise exception 'Department head cannot see staff points';end if;
 result:=public.compass_create_workplan(jsonb_build_object('id',gen_random_uuid(),'year',extract(year from current_day),'department','Community Relations','title','Linked plan','metricIds','[]'::jsonb,'projectLinks','[{"title":"External plan","url":"https://example.invalid/plan"}]'::jsonb));
 if result->'project_links'->0->>'url'<>'https://example.invalid/plan' then raise exception 'External plan not persisted at creation';end if;
 perform set_config('request.jwt.claim.sub',delegate::text,true);
 begin perform public.compass_save_kpi_signal(jsonb_build_object('id',gen_random_uuid(),'metricId','community-relations-1','observedOn',current_day,'status','good','note','Unauthorized official'));raise exception 'Reporter bypassed linked progress scope';exception when insufficient_privilege then null;end;
 entry:=public.compass_save_metric_entry(jsonb_build_object('id',gen_random_uuid(),'metricId','community-relations-1','department','Community Relations','period',to_char(current_day,'YYYY-MM'),'observedOn',current_day,'value',10,'description','Reporter update','signal','watch','reportingScope',jsonb_build_object('kind','workplan','workplanId','qa-workplan')));
 if not exists(select 1 from compass_private.kpi_signals where entry_id=(entry->>'id')::uuid and official and status='watch') then raise exception 'Reporter did not update official signal';end if;
 result:=public.compass_metric_context();
 if not exists(select 1 from jsonb_array_elements(result->'metricDefinitions') m where m->>'id'='community-relations-1' and jsonb_array_length(m->'signals')>=2) then raise exception 'Signal metadata missing from forms';end if;
 begin perform public.compass_save_metric_entry(jsonb_build_object('id',gen_random_uuid(),'metricId','community-relations-1','department','Community Relations','period',to_char(current_day,'YYYY-MM'),'observedOn',current_day,'value',10,'description','Forged scope','signal','good','reportingScope',jsonb_build_object('kind','workplan','workplanId','other')));raise exception 'Forged scope accepted';exception when insufficient_privilege then null;end;
 delete from compass_private.workplan_kpi_owners where priority_id='qa-workplan';
 if compass_private.can_report_kpi('community-relations-1',extract(year from current_day)::integer) then raise exception 'Revoked reporter retained access';end if;
 perform set_config('request.jwt.claim.sub',outsider::text,true);
 result:=public.compass_weekly_context(current_day);
 if exists(select 1 from jsonb_array_elements(result->'people') p where p->>'id'=head::text and p->>'points' is not null) then raise exception 'Peer can see head score';end if;
 perform set_config('request.jwt.claim.sub',administrator::text,true);
 begin perform public.compass_save_kpi_signal(jsonb_build_object('id',gen_random_uuid(),'metricId','community-relations-1','observedOn',current_day,'status','good','note','Admin is not the owner'));raise exception 'Admin received official signal authority';exception when insufficient_privilege then null;end;

 -- Shared Financial Health includes Community Relations as well as Finance.
 perform set_config('request.jwt.claim.sub',head::text,true);
 if not compass_private.can_signal_domain('Financial Health',2026) or compass_private.can_signal_domain('Talent Management',2026) then raise exception 'Domain representation is incorrect';end if;
 result:=public.compass_save_domain_signal(jsonb_build_object('id',gen_random_uuid(),'domain','Financial Health','year',2026,'observedOn','2026-12-01','status','watch','note','Shared-domain review','expectedId',null));
 begin perform public.compass_save_domain_signal(jsonb_build_object('id',gen_random_uuid(),'domain','Financial Health','year',2026,'observedOn','2026-12-02','status','good','note','Stale update','expectedId',null));raise exception 'Stale domain update accepted';exception when raise_exception then if sqlerrm not like 'Another department head updated%' then raise;end if;end;
 result:=public.compass_save_domain_signal(jsonb_build_object('id',gen_random_uuid(),'domain','Financial Health','year',2026,'observedOn','2026-12-02','status',null,'note','Return to nested signals','expectedId',result->>'id'));
 if result->>'status' is not null then raise exception 'Domain reset did not clear override';end if;
 perform set_config('request.jwt.claim.sub',outsider::text,true);
 begin perform public.compass_save_domain_signal(jsonb_build_object('id',gen_random_uuid(),'domain','Financial Health','year',2026,'observedOn','2026-12-02','status','good','note','Unauthorized override'));raise exception 'Non-head changed domain';exception when insufficient_privilege then null;end;
 -- Action assignment independently qualifies a reporter after the workplan authorization was revoked.
 insert into compass_private.person_weekly_reports(user_id,week,draft,submitted) values(head,date_trunc('week',current_day)::date,'{}',jsonb_build_object('entries',jsonb_build_array(jsonb_build_object('id','scope-priority','title','Scoped priority','kpiIds',jsonb_build_array('community-relations-1'),'tasks',jsonb_build_array(jsonb_build_object('id','scope-action','title','Scoped action','owner','qa-owner','status','in_progress'))))));
 perform set_config('request.jwt.claim.sub',delegate::text,true);
 if not compass_private.can_report_kpi('community-relations-1',extract(year from current_day)::integer) then raise exception 'Linked action did not qualify';end if;
 entry:=public.compass_save_metric_entry(jsonb_build_object('id',gen_random_uuid(),'metricId','community-relations-1','department','Community Relations','period',to_char(current_day,'YYYY-MM'),'observedOn',current_day,'value',12,'description','Assigned action update','signal','risk','reportingScope',jsonb_build_object('kind','action','weeklyUserId',head,'week',date_trunc('week',current_day)::date,'priorityId','scope-priority','actionId','scope-action')));
 if not exists(select 1 from compass_private.kpi_signals where entry_id=(entry->>'id')::uuid and official and status='risk') then raise exception 'Action signal did not reach official KPI';end if;
 delete from compass_private.position_assignments where user_id=delegate;
 if compass_private.can_report_kpi('community-relations-1',extract(year from current_day)::integer) then raise exception 'Removed action assignee retained access';end if;


 perform set_config('request.jwt.claim.sub',administrator::text,true);
 result:=public.compass_admin_start_workspace(head,false);session_id:=(result->>'id')::uuid;
 result:=public.compass_admin_workspace_call(session_id,'compass_domain_signals',jsonb_build_object('plan_year',2026));
 if result->'domains' is null then raise exception 'Domain view-as read unavailable';end if;
 begin perform public.compass_admin_workspace_call(session_id,'compass_save_domain_signal',jsonb_build_object('payload',jsonb_build_object('id',gen_random_uuid(),'domain','Financial Health','year',2026,'observedOn','2026-12-02','status','good','note','Blocked read-only write')));raise exception 'Read-only view-as changed domain';exception when insufficient_privilege then null;end;
 begin perform public.compass_admin_workspace_call(session_id,'compass_save_kpi_signal',jsonb_build_object('payload',jsonb_build_object('id',gen_random_uuid(),'metricId','community-relations-1','observedOn',current_day,'status','good','note','Blocked read-only write')));raise exception 'Read-only view-as changed KPI signal';exception when insufficient_privilege then null;end;


 perform set_config('request.jwt.claim.sub',head::text,true);
 result:=public.compass_scorecard_data(date_trunc('month',current_day)::date);
 if not exists(select 1 from jsonb_array_elements(result->'metrics') m where m->>'id'='community-relations-1' and jsonb_array_length(m->'signals')>=3) then raise exception 'Monthly scorecard lost assessments';end if;
 result:=public.compass_scorecard_range(date_trunc('year',current_day)::date,current_day);
 if not exists(select 1 from jsonb_array_elements(result->'metrics') m where m->>'id'='community-relations-1' and jsonb_array_length(m->'signals')>=3) then raise exception 'Dated scorecard lost assessments';end if;
 result:=public.compass_kpi_catalog(extract(year from current_day)::integer);
 if not exists(select 1 from jsonb_array_elements(result->'metrics') m where m->>'id'='community-relations-1' and jsonb_array_length(m->'signals')>=3) then raise exception 'Planning lost assessments';end if;
 result:=public.compass_metric_entries('Community Relations');
 if not exists(select 1 from jsonb_array_elements(result) e where e->>'id'=entry->>'id' and e->>'signal'='risk') then raise exception 'Correction history lost assessment';end if;

end; $test$;
rollback;
