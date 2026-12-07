begin;
do $test$
declare person uuid:=gen_random_uuid(); other_person uuid:=gen_random_uuid(); administrator uuid:=gen_random_uuid();
 doc jsonb; saved jsonb; original jsonb; payload jsonb; session_id uuid; readonly_id uuid; first_at timestamptz; context jsonb; points_before jsonb;
begin
 insert into auth.users(id,email) values(person,'correction-person@example.invalid'),(other_person,'correction-other@example.invalid'),(administrator,'correction-admin@example.invalid');
 insert into compass_private.positions(id,title,department,roles) values('correction-qa','Correction QA','Finance',array['olt']);
 insert into compass_private.members(user_id,position_title,roles,departments,primary_position_id) values(person,'Correction QA','{}',array['Finance'],'correction-qa'),(other_person,'Other QA',array['olt'],array['Finance'],null),(administrator,'Admin QA',array['admin'],array['Finance'],null);
 insert into compass_private.position_assignments values(person,'correction-qa');
 doc:='{"capacity":"capacity","note":"Meeting content","entries":[{"id":"one","supportType":"neither","title":"Meeting priority","desiredResult":"Keep the meeting moving","objectiveId":"","departmentPriorityId":"","due":"2099-02-06","status":"good","tasks":[],"kpiIds":[]},{"id":"two","supportType":"neither","title":"Second priority","desiredResult":"Review next steps","objectiveId":"","departmentPriorityId":"","due":"2099-02-06","status":"good","tasks":[],"kpiIds":[]}]}'::jsonb;
 payload:=jsonb_build_object('userId',person,'week','2099-02-02','expectedRevision',0,'draft',doc,'action','save','correctionReason','Late report filed in the wrong week');
 perform set_config('request.jwt.claim.sub',person::text,true);
 begin perform public.compass_admin_correct_weekly(payload);raise exception 'Non-admin correction accepted';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',administrator::text,true);
 readonly_id:=(public.compass_admin_start_workspace(person,false)->>'id')::uuid;
 begin perform public.compass_admin_correct_weekly(payload,readonly_id);raise exception 'Read-only correction accepted';exception when insufficient_privilege then null;end;
 session_id:=(public.compass_admin_start_workspace(person,true)->>'id')::uuid;
 begin perform public.compass_admin_correct_weekly(payload||jsonb_build_object('userId',other_person),session_id);raise exception 'Wrong workspace target accepted';exception when insufficient_privilege then null;end;
 begin perform public.compass_admin_correct_weekly(payload||'{"correctionReason":""}',session_id);raise exception 'Empty reason accepted';exception when raise_exception then if sqlerrm='Empty reason accepted' then raise;end if;end;
 saved:=public.compass_admin_correct_weekly(payload,session_id);
 if saved->'submitted'->'entries'->0->>'title' is distinct from 'Meeting priority' or saved->>'first_submitted_at' is not null then raise exception 'Correction did not publish content separately from submission';end if;
 if not exists(select 1 from compass_private.person_weekly_revisions where user_id=person and week='2099-02-02' and actor_id=administrator and not submission_credit) then raise exception 'Admin provenance missing';end if;
 context:=public.compass_weekly_context('2099-02-02');
 if not exists(select 1 from jsonb_array_elements(context->'records') e where e->>'userId'=person::text and e->'submitted'->'entries'->0->>'title'='Meeting priority') then raise exception 'Correction missing from shared weekly board';end if;
 begin perform public.compass_admin_correct_weekly(payload,session_id);raise exception 'Stale correction accepted';exception when raise_exception then if sqlerrm='Stale correction accepted' then raise;end if;end;
 -- Sorting or adding corrected work must not turn it into a real submission.
 perform set_config('request.jwt.claim.sub',person::text,true);
 saved:=public.compass_save_weekly(jsonb_build_object('userId',person,'week','2099-02-02','expectedRevision',1,'action','reorder','priorityIds','["two","one"]'::jsonb),true);
 saved:=public.compass_save_weekly(jsonb_build_object('userId',person,'week','2099-02-02','expectedRevision',2,'action','append','entry',(doc->'entries'->0)||'{"id":"three"}'),true);
 perform compass_private.evaluate_weekly_points('2099-02-03T15:00:00Z');
 if (select points from compass_private.person_weekly_points where user_id=person and week='2099-02-02') is distinct from -10 then raise exception 'Admin entry earned submission credit';end if;
 -- A genuine submission in grace keeps its late penalty after an admin correction.
 saved:=public.compass_save_weekly(jsonb_build_object('userId',person,'week','2099-02-09','expectedRevision',0,'draft',doc),true);
 update compass_private.person_weekly_revisions set recorded_at=(select deadline_at+interval '1 hour' from compass_private.weekly_boundaries('2099-02-09')) where user_id=person and week='2099-02-09';
 first_at:=(saved->>'first_submitted_at')::timestamptz;
 perform set_config('request.jwt.claim.sub',administrator::text,true);
 saved:=public.compass_admin_correct_weekly(payload||'{"week":"2099-02-09","expectedRevision":1}',session_id);
 if (saved->>'first_submitted_at')::timestamptz is distinct from first_at then raise exception 'Correction rewrote original timestamp';end if;
 perform compass_private.evaluate_weekly_points('2099-02-10T15:00:00Z');
 if (select points from compass_private.person_weekly_points where user_id=person and week='2099-02-09') is distinct from -3 then raise exception 'Late penalty changed';end if;
 select jsonb_agg(to_jsonb(p) order by week) into points_before from compass_private.person_weekly_points p where user_id=person;
 saved:=public.compass_admin_correct_weekly(payload||jsonb_build_object('week','2099-02-09','expectedRevision',saved->'revision','action','delete'),session_id);
 if saved->'submitted'<>'null'::jsonb or jsonb_array_length(saved->'draft'->'entries')<>0 then raise exception 'Delete left content visible';end if;
 if (select jsonb_agg(to_jsonb(p) order by week) from compass_private.person_weekly_points p where user_id=person) is distinct from points_before then raise exception 'Delete changed assessed points';end if;
 -- Delete a mistaken future submission before evaluation; history survives without credit.
 perform set_config('request.jwt.claim.sub',person::text,true);
 saved:=public.compass_save_weekly(jsonb_build_object('userId',person,'week','2099-02-16','expectedRevision',0,'draft',doc),true);
 original:=saved->'submitted';
 update compass_private.person_weekly_reports set expected=true where user_id=person and week='2099-02-16';
 perform set_config('request.jwt.claim.sub',administrator::text,true);
 saved:=public.compass_admin_correct_weekly(payload||'{"week":"2099-02-16","expectedRevision":1,"action":"delete"}',session_id);
 if (select snapshot from compass_private.person_weekly_revisions where user_id=person and week='2099-02-16' and revision=1) is distinct from original then raise exception 'Deletion destroyed audit snapshot';end if;
 perform compass_private.evaluate_weekly_points('2099-02-17T15:00:00Z');
 if (select points from compass_private.person_weekly_points where user_id=person and week='2099-02-16') is distinct from -10 then raise exception 'Deleted submission earned points';end if;
 -- Deleted weeks can be entered again using the retained revision.
 saved:=public.compass_admin_correct_weekly(payload||jsonb_build_object('week','2099-02-16','expectedRevision',saved->'revision'),session_id);
 if saved->'submitted' is null then raise exception 'Tombstone blocked correction';end if;
 update compass_private.workspace_sessions set expires_at=clock_timestamp()-interval '1 second' where id=session_id;
 begin perform public.compass_admin_correct_weekly(payload,session_id);raise exception 'Expired session accepted';exception when insufficient_privilege then null;end;
 if (select count(*) from compass_private.admin_events where actor_id=administrator and action like 'weekly_admin_%')<>5 then raise exception 'Admin audit incomplete';end if;
 if has_function_privilege('anon','public.compass_admin_correct_weekly(jsonb,uuid)','EXECUTE') then raise exception 'Anonymous correction granted';end if;
end; $test$;
rollback;
