begin;
do $test$
declare actor uuid; other_user uuid; identifier uuid:=gen_random_uuid(); payload jsonb; data jsonb; item jsonb; ref jsonb; doc jsonb; week_date date:='2099-02-02';
begin
 select user_id into strict actor from compass_private.members where active and 'admin'=any(roles) order by user_id limit 1;
 perform set_config('request.jwt.claim.sub',actor::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 payload:=jsonb_build_object('kind','alert','id',identifier,'title','Set next quarter’s theme','message','Please agree the theme at the next ELT meeting.','audience','people','recipient_ids',jsonb_build_array(actor),'destination','note','starts_on','2026-01-01','local_time','09:00','timezone','America/New_York','recurrence','once','reporting_offset',0,'active',true,'expectedRevision',0);
 perform public.compass_admin_save_reporting_controls(payload);
 select a into item from jsonb_array_elements(public.compass_attention_context()->'alerts') a where a->>'id'=identifier::text;
 if item->>'message'<>payload->>'message' or item->>'destination'<>'note' then raise exception 'Message-only reminder failed'; end if;
 perform public.compass_complete_alert(jsonb_build_object('id',identifier,'occurrenceOn','2026-01-01'));
 if exists(select 1 from jsonb_array_elements(public.compass_attention_context()->'alerts') a where a->>'id'=identifier::text) then raise exception 'Acknowledged reminder still visible'; end if;
 perform public.compass_admin_save_reporting_controls(payload||jsonb_build_object('id',gen_random_uuid(),'audience','elt','recipient_ids','[]'::jsonb,'destination','page','page_key','leadership'));
 if exists(select 1 from compass_private.members m where m.active and compass_private.reminder_recipient('elt','{}',m.user_id) is distinct from (compass_private.person_roles(m.user_id) && array['elt','executive'])) then raise exception 'ELT audience mismatch'; end if;
 if exists(select 1 from compass_private.members m where m.active and compass_private.reminder_recipient('olt','{}',m.user_id) is distinct from ('olt'=any(compass_private.person_roles(m.user_id)))) then raise exception 'OLT audience mismatch'; end if;
 begin
  perform public.compass_admin_save_reporting_controls(payload||jsonb_build_object('id',gen_random_uuid(),'destination','page','page_key','unknown'));
  raise exception 'Invalid destination accepted' using errcode='XX000';
 exception when check_violation then null; end;
 doc:=jsonb_build_object('entries',jsonb_build_array(jsonb_build_object('id','reminder-priority','title','Follow up decision','tasks',jsonb_build_array(jsonb_build_object('id','reminder-task','title','Review decision','status','open')))));
 insert into compass_private.person_weekly_reports(user_id,week,revision,submitted_revision,submitted,draft,last_submitted_at) values(actor,week_date,1,1,doc,doc,now()-interval '1 hour');
 ref:=jsonb_build_object('userId',actor,'week',week_date,'priorityId','reminder-priority','taskId','reminder-task');
 data:=public.compass_admin_reminder_action_choices(jsonb_build_object('audience','people','recipient_ids',jsonb_build_array(actor)));
 if not exists(select 1 from jsonb_array_elements(data) a where a @> ref) then raise exception 'Recipient action missing from picker'; end if;
 identifier:=gen_random_uuid();
 perform public.compass_admin_save_reporting_controls(payload||jsonb_build_object('id',identifier,'destination','actions','action_scope','selected','action_refs',jsonb_build_array(ref)));
 select a into item from jsonb_array_elements(public.compass_attention_context()->'alerts') a where a->>'id'=identifier::text;
 if item->>'actionScope'<>'selected' or item->'actionRefs'<>jsonb_build_array(ref) then raise exception 'Selected action reference lost'; end if;
 select user_id into other_user from compass_private.members where active and user_id<>actor order by user_id limit 1;
 if other_user is not null then
  begin
   perform public.compass_admin_save_reporting_controls(payload||jsonb_build_object('id',gen_random_uuid(),'recipient_ids',jsonb_build_array(other_user),'destination','actions','action_scope','selected','action_refs',jsonb_build_array(ref)));
   raise exception 'Unrelated action accepted' using errcode='XX000';
  exception when raise_exception then null; end;
 end if;
 begin
  perform public.compass_admin_save_reporting_controls(payload||jsonb_build_object('id',identifier,'expectedRevision',0));
  raise exception 'Stale reminder edit accepted' using errcode='XX000';
 exception when raise_exception then null; end;
 if has_function_privilege('anon','public.compass_admin_reminder_action_choices(jsonb)','execute') then raise exception 'Anonymous picker access'; end if;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 begin perform public.compass_admin_reminder_action_choices('{}');raise exception 'Non-admin picker access' using errcode='XX000';exception when insufficient_privilege then null;end;
end; $test$;
rollback;
