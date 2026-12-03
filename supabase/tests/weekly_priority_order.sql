begin;
do $test$
declare person uuid:=gen_random_uuid(); other_person uuid:=gen_random_uuid(); administrator uuid:=gen_random_uuid();
 entry jsonb; extra jsonb; saved jsonb; payload jsonb; original jsonb; first_snapshot jsonb; original_at timestamptz; rev integer; n integer; rejected boolean; session_id uuid;
begin
 insert into auth.users(id,email) values(person,'priority-order@example.invalid'),(other_person,'priority-other@example.invalid'),(administrator,'priority-admin@example.invalid');
 insert into compass_private.positions(id,title,department,roles) values('priority-order-qa','Priority Order QA','Finance',array['olt']);
 insert into compass_private.members(user_id,position_title,roles,departments,primary_position_id) values(person,'Priority Order QA','{}',array['Finance'],'priority-order-qa'),(other_person,'Priority Other QA',array['olt'],array['Finance'],null),(administrator,'Priority Admin QA',array['admin'],array['Finance'],null);
 insert into compass_private.position_assignments values(person,'priority-order-qa');
 perform set_config('request.jwt.claim.sub',person::text,true);
 entry:=jsonb_build_object('id','original','supportType','neither','title','Original priority','desiredResult','Original outcome','objectiveId','','departmentPriorityId','','due','2026-12-11','status','watch','tasks',jsonb_build_array(jsonb_build_object('id','original-task','title','Original action','owner','priority-order-qa','due','2026-12-11','status','open')),'kpiIds',jsonb_build_array('finance-1'));
 extra:=entry||jsonb_build_object('id','additional','title','New priority','supportType','enterprise','objectiveId','enterprise-revenue','tasks','[]'::jsonb);
 payload:=jsonb_build_object('userId',person,'week','2026-12-07','expectedRevision',0,'draft',jsonb_build_object('capacity','capacity','note','Original context','entries',jsonb_build_array(entry)));
 saved:=public.compass_save_weekly(payload,true);original:=saved->'submitted';original_at:=(saved->>'last_submitted_at')::timestamptz;
 select snapshot into first_snapshot from compass_private.person_weekly_revisions where user_id=person and week='2026-12-07' and revision=1;
 perform public.compass_save_action_progress(jsonb_build_object('userId',person,'week','2026-12-07','priorityId','original','taskId','original-task','status','complete','note','Evidence is preserved','revision',0,'reportRevision',1));
 -- Simulate a later request; the table default now() is transaction-scoped.
 update compass_private.weekly_action_progress set updated_at=clock_timestamp() where user_id=person;
 -- Keep a separate unpublished draft. Neither append nor sort may publish or erase it.
 saved:=public.compass_save_weekly(payload||jsonb_build_object('expectedRevision',1,'draft',jsonb_set(original,'{note}','"Unpublished context"')),false);
 payload:=jsonb_build_object('userId',person,'week','2026-12-07','expectedRevision',2,'action','append','entry',extra);
 saved:=public.compass_save_weekly(payload,true);
 if saved->'submitted'->'entries'->0 is distinct from original->'entries'->0 or saved->'submitted'->>'note'<>'Original context' then raise exception 'Append changed original priority or context'; end if;
 if saved->'draft'->>'note'<>'Unpublished context' or (saved->>'revision')::integer=(saved->>'submitted_revision')::integer then raise exception 'Append lost unpublished draft'; end if;
 if (saved->>'last_submitted_at')::timestamptz<>original_at or saved->>'first_submitted_at'<>saved->>'last_submitted_at' then raise exception 'Append reset submission timestamps'; end if;
 if (select count(*) from compass_private.weekly_priority_additions where user_id=person)<>1 then raise exception 'Additional priority not classified by server'; end if;
 rev:=(saved->>'revision')::integer;
 perform public.compass_save_weekly(payload,true);
 if (select revision from compass_private.person_weekly_reports where user_id=person and week='2026-12-07')<>rev then raise exception 'Append retry duplicated priority'; end if;
 payload:=jsonb_build_object('userId',person,'week','2026-12-07','expectedRevision',rev,'action','reorder','priorityIds','["additional","original"]'::jsonb);
 saved:=public.compass_save_weekly(payload,true);
 if saved->'submitted'->'entries'->1 is distinct from original->'entries'->0 or saved->'draft'->>'note'<>'Unpublished context' or saved->'draft'->'entries'->0->>'id'<>'additional' then raise exception 'Order changed content or erased draft'; end if;
 if (select h.snapshot from compass_private.person_weekly_revisions h where user_id=person and week='2026-12-07' and revision=1) is distinct from first_snapshot then raise exception 'History changed'; end if;
 original:=compass_private.apply_action_progress(saved->'submitted',person,'2026-12-07',(saved->>'last_submitted_at')::timestamptz);
 if original->'entries'->1->'tasks'->0->>'status'<>'complete' or original->'entries'->1->'tasks'->0->>'progressNote'<>'Evidence is preserved' then raise exception 'Order or append hid action progress'; end if;
 rev:=(saved->>'revision')::integer;
 for n in 1..4 loop
  rejected:=false;
  begin
   perform public.compass_save_weekly(payload||jsonb_build_object('expectedRevision',case when n=4 then rev-1 else rev end,'priorityIds',case n when 1 then '["original"]'::jsonb when 2 then '["original","original"]'::jsonb when 3 then '["original","unknown"]'::jsonb else '["original","additional"]'::jsonb end),true);
  exception when raise_exception then rejected:=true; end;
  if not rejected then raise exception 'Invalid or stale reorder accepted: %',n; end if;
 end loop;
 -- Before evaluation, an added enterprise link must not turn +3 into +5.
 update compass_private.person_weekly_revisions r set recorded_at=(select deadline_at-interval '1 hour' from compass_private.weekly_boundaries(r.week)) where user_id=person;
 perform compass_private.evaluate_weekly_points('2026-12-15T15:00:00Z');
 if (select points from compass_private.person_weekly_points where user_id=person and week='2026-12-07')<>3 then raise exception 'Additional priority changed initial award'; end if;
 -- Editing the added priority through the ordinary editor cannot clear exclusion.
 saved:=public.compass_save_weekly(jsonb_build_object('userId',person,'week','2026-12-07','expectedRevision',rev,'draft',saved->'submitted'),true);
 if (select count(*) from compass_private.weekly_priority_additions where user_id=person)<>1 then raise exception 'Exclusion cleared on edit'; end if;
 extra:=extra||'{"id":"third","title":"Third priority"}';
 perform public.compass_save_weekly(jsonb_build_object('userId',person,'week','2026-12-07','expectedRevision',(saved->>'revision')::integer,'action','append','entry',extra),true);
 perform compass_private.evaluate_weekly_points('2026-12-15T15:00:00Z');
 if (select count(*) from compass_private.person_weekly_points where user_id=person)<>1 or (select points from compass_private.person_weekly_points where user_id=person)<>3 then raise exception 'Award changed after evaluation'; end if;
 -- Opt-out remains zero even if enterprise work is added before the deadline.
 saved:=public.compass_save_weekly(jsonb_build_object('userId',person,'week','2026-12-14','expectedRevision',0,'draft','{"capacity":"capacity","entries":[]}'::jsonb),true);
 perform public.compass_save_weekly(jsonb_build_object('userId',person,'week','2026-12-14','expectedRevision',1,'action','append','entry',extra),true);
 update compass_private.person_weekly_revisions r set recorded_at=(select deadline_at-interval '1 hour' from compass_private.weekly_boundaries(r.week)) where user_id=person and week='2026-12-14';
 perform compass_private.evaluate_weekly_points('2026-12-22T15:00:00Z');
 if (select points from compass_private.person_weekly_points where user_id=person and week='2026-12-14')<>0 then raise exception 'Additional work changed opt-out award'; end if;
 -- The existing full editor also marks new IDs server-side (no older-client bypass).
 saved:=public.compass_save_weekly(jsonb_build_object('userId',person,'week','2026-12-21','expectedRevision',0,'draft',jsonb_build_object('capacity','capacity','entries',jsonb_build_array(entry))),true);
 saved:=public.compass_save_weekly(jsonb_build_object('userId',person,'week','2026-12-21','expectedRevision',1,'draft',jsonb_build_object('capacity','enterprise','entries',jsonb_build_array(entry,extra))),true);
 if not exists(select 1 from compass_private.weekly_priority_additions where user_id=person and week='2026-12-21' and priority_id='third') then raise exception 'Older client bypassed scoring exclusion'; end if;
 -- Same permissions as every other weekly change; delegated read-only stays read-only.
 perform set_config('request.jwt.claim.sub',other_person::text,true);
 begin perform public.compass_save_weekly(payload,true);raise exception 'Another person reordered work';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',administrator::text,true);
 session_id:=(public.compass_admin_start_workspace(person,false)->>'id')::uuid;
 begin perform public.compass_admin_workspace_call(session_id,'compass_save_weekly',jsonb_build_object('payload',payload,'finalizing',true));raise exception 'Read-only session reordered work';exception when insufficient_privilege then null;end;
 if has_table_privilege('authenticated','compass_private.weekly_priority_additions','INSERT') or has_function_privilege('authenticated','compass_private.change_weekly_priorities(jsonb)','EXECUTE') then raise exception 'Scoring provenance is client writable'; end if;
end; $test$;
rollback;
