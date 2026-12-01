begin;
do $test$
declare person uuid:=gen_random_uuid(); entry jsonb; document jsonb; payload jsonb; saved jsonb; ctx jsonb; old_goal text; q4_before jsonb; kpi_before integer; awarded integer;
begin
 select jsonb_agg(to_jsonb(c) order by id) into q4_before from compass_private.leadership_commitments c;
 select count(*) into kpi_before from compass_private.metric_entries;
 insert into auth.users(id,email) values(person,'alignment-qa@example.invalid');
 insert into compass_private.positions(id,title,department,roles) values('alignment-qa','Alignment QA','Finance',array['olt']);
 insert into compass_private.members(user_id,position_title,roles,departments,primary_position_id) values(person,'Alignment QA','{}',array['Finance'],'alignment-qa');
 insert into compass_private.position_assignments values(person,'alignment-qa');
 insert into compass_private.departmental_priorities(id,department,title,year,active,source_file,source_refs) values('alignment-workplan','Finance','QA cash workplan',2026,true,'QA','[]'),('alignment-wrong-year','Finance','Next year plan',2027,true,'QA','[]');
 perform set_config('request.jwt.claim.sub',person::text,true);
 ctx:=public.compass_weekly_context('2026-12-07');
 if ctx->'objectives' is null or (select jsonb_agg(o->>'title' order by n) from jsonb_array_elements(ctx->'objectives') with ordinality a(o,n)) is distinct from '["Enterprise Revenue","Robust Pipeline","Employee Retention & Satisfaction","Operational Efficiency","Resident Experience | Customer Service"]'::jsonb then raise exception 'Incorrect enterprise choices'; end if;
 if jsonb_array_length(ctx->'objectiveHistory')<>14 then raise exception 'Prior objective history missing'; end if;
 entry:=jsonb_build_object('id','alignment-priority','title','Improve cash','desiredResult','Recover outstanding cash','objectiveId','enterprise-revenue','departmentPriorityId','alignment-workplan','commitmentType','department','due','2026-12-11','status','good','tasks','[]'::jsonb,'kpiIds',jsonb_build_array('finance-1'));
 document:=jsonb_build_object('capacity','enterprise','note','','entries',jsonb_build_array(entry));
 payload:=jsonb_build_object('userId',person,'week','2026-12-07','expectedRevision',0,'draft',document);
 saved:=public.compass_save_weekly(payload,true);
 if saved->'submitted'->'entries'->0->>'objectiveId'<>'enterprise-revenue' or saved->'submitted'->'entries'->0->>'departmentPriorityId'<>'alignment-workplan' or saved->'submitted'->'entries'->0->>'commitmentType'<>'enterprise' then raise exception 'Dual links lost'; end if;
 -- Retrying one submission creates no second revision.
 perform public.compass_save_weekly(payload,true);
 if (select count(*) from compass_private.person_weekly_revisions where user_id=person)<>1 then raise exception 'Retry duplicated submission'; end if;
 payload:=jsonb_set(payload,'{expectedRevision}','1');
 begin perform public.compass_save_weekly(jsonb_set(payload,'{draft,entries,0,departmentPriorityId}','"alignment-wrong-year"'),true);raise exception 'Wrong-year workplan accepted';exception when raise_exception then if sqlerrm<>'Choose a department priority for this year' then raise; end if;end;
 begin perform public.compass_save_weekly(jsonb_set(payload,'{draft,entries,0,objectiveId}','"unknown"'),true);raise exception 'Unknown enterprise accepted';exception when raise_exception then if sqlerrm<>'Unknown enterprise objective' then raise; end if;end;
 begin perform public.compass_save_weekly(jsonb_set(jsonb_set(payload,'{draft,entries,0,objectiveId}','""'),'{draft,entries,0,departmentPriorityId}','""'),true);raise exception 'Unlinked final priority accepted';exception when raise_exception then if sqlerrm<>'Link an enterprise priority, a department workplan priority, or both' then raise; end if;end;
 select id into old_goal from compass_private.enterprise_objectives where not active order by id limit 1;
 begin perform public.compass_save_weekly(jsonb_set(payload,'{draft,entries,0,objectiveId}',to_jsonb(old_goal)),false);raise exception 'Retired enterprise accepted for new work';exception when raise_exception then if sqlerrm<>'Choose a current enterprise priority for new work' then raise; end if;end;
 -- Existing reports keep their original enterprise link when corrected.
 update compass_private.person_weekly_reports set draft=jsonb_set(draft,'{entries,0,objectiveId}',to_jsonb(old_goal)),submitted=jsonb_set(submitted,'{entries,0,objectiveId}',to_jsonb(old_goal)) where user_id=person;
 saved:=public.compass_save_weekly(jsonb_set(payload,'{draft,entries,0,objectiveId}',to_jsonb(old_goal)),true);
 if saved->'submitted'->'entries'->0->>'objectiveId'<>old_goal then raise exception 'Historical link changed'; end if;
 -- One enterprise award, even when the same priority also supports a department.
 update compass_private.person_weekly_revisions set recorded_at=(select deadline_at-interval '1 hour' from compass_private.weekly_boundaries('2026-12-07')) where user_id=person;
 perform compass_private.evaluate_weekly_points('2026-12-08T15:00:00Z');
 perform compass_private.evaluate_weekly_points('2026-12-08T15:00:00Z');
 select sum(points) into awarded from compass_private.person_weekly_points where user_id=person and week='2026-12-07';
 if awarded is distinct from 5 then raise exception 'Dual alignment changed points: %',awarded; end if;
 if (select jsonb_agg(to_jsonb(c) order by id) from compass_private.leadership_commitments c) is distinct from q4_before or (select count(*) from compass_private.metric_entries)<>kpi_before then raise exception 'Unrelated KPI or Must Get Done records changed'; end if;
end;$test$;
rollback;
