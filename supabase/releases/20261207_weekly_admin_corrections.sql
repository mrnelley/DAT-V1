-- Administrative content corrections never count as employee submissions.
begin;
set local lock_timeout='10s';
alter table compass_private.person_weekly_revisions add column submission_credit boolean not null default true;

create function public.compass_admin_correct_weekly(payload jsonb, workspace_session uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); person uuid:=(payload->>'userId')::uuid; report_week date:=(payload->>'week')::date;
 reason text:=nullif(trim(payload->>'correctionReason'),''); s compass_private.workspace_sessions;
 before_report compass_private.person_weekly_reports; saved compass_private.person_weekly_reports;
 stamp timestamptz:=clock_timestamp(); document jsonb;
begin
 if not compass_private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 if workspace_session is not null then
  select * into s from compass_private.workspace_sessions where id=workspace_session and actor_id=actor for share;
  if not found or s.ended_at is not null or s.expires_at<=stamp then raise exception 'Workspace session ended. Return to Admin and open it again.' using errcode='42501'; end if;
  if not s.allow_writes then raise exception 'Viewing only. Reopen this workspace with saving enabled.' using errcode='42501'; end if;
  if s.target_id is distinct from person then raise exception 'The correction must match the selected person' using errcode='42501'; end if;
 end if;
 if person is null or not exists(select 1 from compass_private.members where user_id=person and active) then raise exception 'Choose an active person'; end if;
 if report_week is null or extract(isodow from report_week)<>1 then raise exception 'Choose a Monday reporting week'; end if;
 if reason is null or length(reason)>1000 then raise exception 'Enter a correction reason of up to 1000 characters'; end if;
 if payload->>'action' is null or payload->>'action' not in ('save','delete') then raise exception 'Choose save or delete'; end if;
 if payload->>'expectedRevision' is null then raise exception 'Reload the weekly report before saving'; end if;
 -- A tombstone retains revision checks, audit, points and linked KPI evidence.
 insert into compass_private.person_weekly_reports(user_id,week) values(person,report_week) on conflict do nothing;
 select * into before_report from compass_private.person_weekly_reports where user_id=person and week=report_week for update;
 if before_report.revision<>(payload->>'expectedRevision')::integer then raise exception 'This report changed; refresh before saving'; end if;
 if payload->>'action'='save' then
  -- Reuse every ordinary validation rule, but keep the real administrator as actor.
  perform public.compass_save_weekly(jsonb_build_object('userId',person,'week',report_week,'expectedRevision',before_report.revision,'draft',payload->'draft','correctionReason',reason),true);
  update compass_private.person_weekly_reports set first_submitted_at=before_report.first_submitted_at
   where user_id=person and week=report_week returning * into saved;
  update compass_private.person_weekly_revisions set submission_credit=false
   where user_id=person and week=report_week and revision=saved.submitted_revision;
 else
  document:='{"capacity":"","note":"","entries":[]}'::jsonb;
  update compass_private.person_weekly_reports set draft=document,submitted=null,revision=revision+1,submitted_revision=0,
   first_submitted_at=null,last_submitted_at=null,updated_by=actor,updated_at=stamp
   where user_id=person and week=report_week returning * into saved;
  -- A mistakenly filed future report must not earn points after it is deleted.
  -- Previously evaluated points and all original snapshots remain untouched.
  update compass_private.person_weekly_revisions set submission_credit=false where user_id=person and week=report_week;
  insert into compass_private.person_weekly_revisions(user_id,week,revision,snapshot,actor_id,recorded_at,leadership_roles,correction_reason,submission_credit)
   values(person,report_week,saved.revision,document,actor,stamp,compass_private.person_roles(person),reason,false);
 end if;
 insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record)
 values(actor,'weekly_admin_'||(payload->>'action'),person::text||'/'||report_week::text,to_jsonb(before_report),
  to_jsonb(saved)||jsonb_build_object('correctionReason',reason,'workspaceSession',workspace_session));
 return to_jsonb(saved);
end; $$;
alter function public.compass_admin_correct_weekly(jsonb,uuid) owner to postgres;
revoke all on function public.compass_admin_correct_weekly(jsonb,uuid) from public,anon;
grant execute on function public.compass_admin_correct_weekly(jsonb,uuid) to authenticated;

-- Append and reorder are content operations, not new submission-credit evidence.
-- This also stops a reorder of admin-entered content from creating credit.
do $patch$
declare definition text; original text;
begin
 select pg_get_functiondef('compass_private.change_weekly_priorities(jsonb)'::regprocedure) into original;
 definition:=replace(original,'return to_jsonb(saved);',
 'update compass_private.person_weekly_revisions set submission_credit=false where user_id=person and week=report_week and revision=saved.submitted_revision;
 return to_jsonb(saved);');
 definition:=replace(definition,'last_submitted_at=r.last_submitted_at','last_submitted_at=r.last_submitted_at,first_submitted_at=r.first_submitted_at');
 if definition=original then raise exception 'Unexpected weekly priority function'; end if;
 execute definition;
end; $patch$;

CREATE OR REPLACE FUNCTION "compass_private"."evaluate_weekly_points"("at_time" timestamp with time zone DEFAULT "clock_timestamp"()) RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare r record; chosen record; award integer; outcome text; evaluated integer:=0; eligible jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('compass-person-weekly-evaluation',0));
 for r in select w.*,b.deadline_at,b.grace_at from compass_private.person_weekly_reports w
 cross join lateral compass_private.weekly_boundaries(w.week) b
 where w.week>=(select starts_on from compass_private.weekly_settings) and not w.exempt and (w.expected or w.submitted is not null)
 and at_time>=b.grace_at and not exists(select 1 from compass_private.person_weekly_points p where p.user_id=w.user_id and p.week=w.week)
 for update of w loop
  select revision,snapshot into chosen from compass_private.person_weekly_revisions where user_id=r.user_id and week=r.week and submission_credit and recorded_at<=r.deadline_at order by recorded_at desc,revision desc limit 1;
  if found then
   if exists(select 1 from compass_private.weekly_priority_additions a where a.user_id=r.user_id and a.week=r.week) then
    select coalesce(jsonb_agg(e),'[]') into eligible from jsonb_array_elements(chosen.snapshot->'entries') e
    where not exists(select 1 from compass_private.weekly_priority_additions a where a.user_id=r.user_id and a.week=r.week and a.priority_id=e->>'id');
    award:=case when exists(select 1 from jsonb_array_elements(eligible) e where nullif(e->>'objectiveId','') is not null) then 5 when jsonb_array_length(eligible)>0 then 3 else 0 end;
   else
   award:=case when chosen.snapshot->>'capacity'='enterprise' then 5 when jsonb_array_length(chosen.snapshot->'entries')>0 then 3 else 0 end;
   end if;
   outcome:=case when award=5 then 'on_time_priority' when award=3 then 'on_time_departmental' else 'on_time_opt_out' end;
  elsif exists(select 1 from compass_private.person_weekly_revisions where user_id=r.user_id and week=r.week and submission_credit and recorded_at<=r.grace_at) then award:=-3;outcome:='late_submission';
  else award:=-10;outcome:='missed_submission'; end if;
  insert into compass_private.person_weekly_points(user_id,week,points,outcome,submission_revision,evaluated_deadline,recorded_at)
  values(r.user_id,r.week,award,outcome,chosen.revision,r.deadline_at,at_time) on conflict do nothing;
  if found then evaluated:=evaluated+1; end if;
 end loop;
 return evaluated;
end; $$;


insert into compass_private.releases(version) values('20261207_weekly_admin_corrections');
notify pgrst,'reload schema';
commit;
