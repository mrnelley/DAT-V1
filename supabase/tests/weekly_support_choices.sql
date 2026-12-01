begin;
do $test$
declare person uuid:=gen_random_uuid(); entry jsonb; independent jsonb; document jsonb; payload jsonb; saved jsonb; rejected boolean; modes text[]; n integer;
begin
 insert into auth.users(id,email) values(person,'support-qa@example.invalid');
 insert into compass_private.positions(id,title,department,roles) values('support-qa','Support QA','Finance',array['olt']);
 insert into compass_private.members(user_id,position_title,roles,departments,primary_position_id) values(person,'Support QA','{}',array['Finance'],'support-qa');
 insert into compass_private.position_assignments values(person,'support-qa');
 insert into compass_private.departmental_priorities(id,department,title,year,source_file,source_refs) values('support-workplan','Finance','QA workplan',2026,'QA','[]');
 perform set_config('request.jwt.claim.sub',person::text,true);
 entry:=jsonb_build_object('id','enterprise','supportType','enterprise','title','Improve cash','desiredResult','Recover outstanding cash','objectiveId','enterprise-revenue','departmentPriorityId','','due','2026-12-11','status','good','tasks','[]'::jsonb,'kpiIds',jsonb_build_array('finance-1'));
 independent:=entry||jsonb_build_object('id','independent','supportType','neither','objectiveId','','kpiIds','[]'::jsonb,'tasks',jsonb_build_array(jsonb_build_object('id','task','title','Prepare rollout','owner','support-qa','due','2026-12-11','status','open')));
 document:=jsonb_build_object('capacity','enterprise','note','','entries',jsonb_build_array(entry,entry||jsonb_build_object('id','department','supportType','department','objectiveId','','departmentPriorityId','support-workplan'),entry||jsonb_build_object('id','both','supportType','both','departmentPriorityId','support-workplan'),independent));
 payload:=jsonb_build_object('userId',person,'week','2026-12-07','expectedRevision',0,'draft',document);
 saved:=public.compass_save_weekly(payload,true);
 select array_agg(e->>'supportType' order by a.n) into modes from jsonb_array_elements(saved->'submitted'->'entries') with ordinality a(e,n);
 if modes is distinct from array['enterprise','department','both','neither'] or saved->'submitted'->'entries'->3->'tasks'->0->>'title'<>'Prepare rollout' then raise exception 'Support choices or independent action items lost'; end if;
 perform public.compass_save_weekly(payload,true);
 if (select count(*) from compass_private.person_weekly_revisions where user_id=person)<>1 then raise exception 'Retry duplicated submission'; end if;
 -- Independent work can be submitted without KPI links, then gain an optional planned KPI.
 payload:=jsonb_build_object('userId',person,'week','2026-12-14','expectedRevision',0,'draft',jsonb_build_object('capacity','capacity','entries',jsonb_build_array(independent)));
 saved:=public.compass_save_weekly(payload,true);
 if jsonb_array_length(saved->'submitted'->'entries'->0->'kpiIds')<>0 then raise exception 'Independent work forced a KPI'; end if;
 payload:=jsonb_set(payload,'{expectedRevision}','1');
 payload:=jsonb_set(payload,'{draft,entries,0,kpiIds}','["finance-1"]');
 saved:=public.compass_save_weekly(payload,true);
 if saved->'submitted'->'entries'->0->>'supportType'<>'neither' or saved->'submitted'->'entries'->0->'kpiIds'<>'["finance-1"]'::jsonb then raise exception 'Optional KPI not retained'; end if;
 -- Hidden links cannot contradict the selected scenario, including on draft saves.
 rejected:=false;
 begin perform public.compass_save_weekly(jsonb_set(jsonb_set(payload,'{expectedRevision}','2'),'{draft,entries,0,objectiveId}','"enterprise-revenue"'),false);exception when raise_exception then rejected:=sqlerrm='This support choice does not include an enterprise link';end;
 if not rejected then raise exception 'Independent priority retained hidden enterprise alignment'; end if;
 rejected:=false;
 begin perform public.compass_save_weekly(jsonb_set(jsonb_set(payload,'{expectedRevision}','2'),'{draft,entries,0,departmentPriorityId}','"support-workplan"'),false);exception when raise_exception then rejected:=sqlerrm='This support choice does not include a workplan link';end;
 if not rejected then raise exception 'Independent priority retained hidden workplan alignment'; end if;
 rejected:=false;
 begin perform public.compass_save_weekly(jsonb_set(jsonb_set(payload,'{expectedRevision}','2'),'{draft,entries,0,kpiIds}','["unknown"]'),true);exception when raise_exception then rejected:=sqlerrm='Choose a planned KPI for this reporting year';end;
 if not rejected then raise exception 'Invalid optional KPI accepted'; end if;
 rejected:=false;
 begin perform public.compass_save_weekly(jsonb_set(jsonb_set(payload,'{expectedRevision}','2'),'{draft,entries,0,tasks,0,title}','""'),true);exception when raise_exception then rejected:=sqlerrm='Action items need a title, responsible position and status';end;
 if not rejected then raise exception 'Incomplete independent action item accepted'; end if;
 -- Both requires both links; neither is the only explicit scenario with no required alignment.
 rejected:=false;
 begin perform compass_private.validate_weekly_document(jsonb_build_object('capacity','enterprise','entries',jsonb_build_array(entry||jsonb_build_object('supportType','both'))),true);exception when raise_exception then rejected:=sqlerrm='Choose a department workplan priority';end;
 if not rejected then raise exception 'Both accepted without a workplan'; end if;
 rejected:=false;
 begin perform compass_private.validate_weekly_document(jsonb_build_object('capacity','enterprise','entries',jsonb_build_array(entry||jsonb_build_object('objectiveId',''))),true);exception when raise_exception then rejected:=sqlerrm='Choose an enterprise priority';end;
 if not rejected then raise exception 'Enterprise accepted without a priority'; end if;
 -- Existing awards remain one per week: +5 for enterprise, +3 for other submitted priorities.
 update compass_private.person_weekly_revisions r set recorded_at=(select deadline_at-interval '1 hour' from compass_private.weekly_boundaries(r.week)) where user_id=person;
 perform compass_private.evaluate_weekly_points('2026-12-15T15:00:00Z');perform compass_private.evaluate_weekly_points('2026-12-15T15:00:00Z');
 select sum(points) into n from compass_private.person_weekly_points where user_id=person;
 if n is distinct from 8 or (select count(*) from compass_private.person_weekly_points where user_id=person)<>2 then raise exception 'Support selection changed or duplicated awards'; end if;
end;$test$;
rollback;
