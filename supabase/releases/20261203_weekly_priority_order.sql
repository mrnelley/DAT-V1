-- Add priorities and change their order without replacing existing records.
begin;
set local lock_timeout='10s';
create table compass_private.weekly_priority_additions (
 user_id uuid not null,
 week date not null,
 priority_id text not null,
 actor_id uuid not null references auth.users(id),
 created_at timestamptz not null default clock_timestamp(),
 primary key(user_id,week,priority_id),
 foreign key(user_id,week) references compass_private.person_weekly_reports(user_id,week)
);
alter table compass_private.weekly_priority_additions owner to postgres;
alter table compass_private.weekly_priority_additions enable row level security;
revoke all on compass_private.weekly_priority_additions from public,anon,authenticated;

create or replace function compass_private.change_weekly_priorities(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 person uuid:=coalesce((payload->>'userId')::uuid,(payload->>'positionId')::uuid,auth.uid());
 report_week date:=(payload->>'week')::date;
 r compass_private.person_weekly_reports; saved compass_private.person_weekly_reports;
 entry jsonb:=payload->'entry'; document jsonb; next_draft jsonb; ids jsonb:=payload->'priorityIds';
 stamp timestamptz:=clock_timestamp(); has_draft boolean;
begin
 if not compass_private.person_weekly_access(person,true) then raise exception 'You cannot edit another person''s weekly report' using errcode='42501'; end if;
 if not exists(select 1 from compass_private.members where user_id=person and active) then raise exception 'Choose an active person'; end if;
 select * into r from compass_private.person_weekly_reports where user_id=person and week=report_week for update;
 if not found or r.submitted is null then raise exception 'Submit your weekly priorities first'; end if;
 if r.exempt then raise exception 'This person is exempt for this week'; end if;
 if payload->>'expectedRevision' is null then raise exception 'Reload the weekly report before saving'; end if;
 if payload->>'action'='append' then
  entry:=entry||jsonb_build_object('supportType',compass_private.weekly_support_type(entry),'commitmentType',case when nullif(entry->>'objectiveId','') is not null then 'enterprise' else 'department' end);
  -- A lost response can be retried without creating another priority or revision.
  if exists(select 1 from compass_private.weekly_priority_additions a where a.user_id=person and a.week=report_week and a.priority_id=entry->>'id')
   and exists(select 1 from jsonb_array_elements(r.submitted->'entries') e where e=entry) then return to_jsonb(r); end if;
 end if;
 if r.revision<>(payload->>'expectedRevision')::integer then raise exception 'This report changed; refresh before saving'; end if;
 has_draft:=r.draft is distinct from r.submitted;
 if payload->>'action'='reorder' then
  if jsonb_typeof(ids) is distinct from 'array' then raise exception 'Supply the complete priority order'; end if;
  if (select jsonb_agg(e order by e) from jsonb_array_elements(ids) e) is distinct from
     (select jsonb_agg(e->'id' order by e->'id') from jsonb_array_elements(r.submitted->'entries') e)
  then raise exception 'Reordering must retain every priority exactly once'; end if;
  document:=jsonb_set(r.submitted,'{entries}',coalesce((select jsonb_agg(e order by n) from jsonb_array_elements(r.submitted->'entries') e join jsonb_array_elements_text(ids) with ordinality a(id,n) on id=e->>'id'),'[]'));
  if document=r.submitted then return to_jsonb(r); end if;
  next_draft:=jsonb_set(r.draft,'{entries}',coalesce((select jsonb_agg(e order by n nulls last,old_n) from jsonb_array_elements(r.draft->'entries') with ordinality old(e,old_n) left join jsonb_array_elements_text(ids) with ordinality a(id,n) on id=e->>'id'),'[]'));
  update compass_private.person_weekly_reports set submitted=document,draft=next_draft,revision=r.revision+case when has_draft then 2 else 1 end,submitted_revision=r.revision+1,updated_at=stamp,updated_by=auth.uid()
  where user_id=person and week=report_week returning * into saved;
  insert into compass_private.person_weekly_revisions(user_id,week,revision,snapshot,actor_id,recorded_at,leadership_roles,correction_reason)
  values(person,report_week,saved.submitted_revision,document,auth.uid(),stamp,compass_private.person_roles(person),'Priority order updated');
 elsif payload->>'action'='append' then
  if jsonb_typeof(entry) is distinct from 'object' or nullif(entry->>'id','') is null then raise exception 'A priority ID is required'; end if;
  if exists(select 1 from jsonb_array_elements((r.draft->'entries')||(r.submitted->'entries')) e where e->>'id'=entry->>'id')
   or exists(select 1 from compass_private.person_weekly_revisions h cross join lateral jsonb_array_elements(h.snapshot->'entries') e where h.user_id=person and h.week=report_week and e->>'id'=entry->>'id')
  then raise exception 'This priority ID is already in use'; end if;
  if greatest(jsonb_array_length(r.draft->'entries'),jsonb_array_length(r.submitted->'entries'))>=12 then raise exception 'The weekly limit of 12 priorities has been reached'; end if;
  document:=jsonb_set(r.submitted,'{entries}',r.submitted->'entries'||jsonb_build_array(entry));
  document:=jsonb_set(document,'{capacity}',to_jsonb(case when exists(select 1 from jsonb_array_elements(document->'entries') e where nullif(e->>'objectiveId','') is not null) then 'enterprise'::text else 'capacity'::text end));
  perform public.compass_save_weekly(jsonb_build_object('userId',person,'week',report_week,'expectedRevision',r.revision,'draft',document,'correctionReason','Priority added'),true);
  next_draft:=jsonb_set(r.draft,'{entries}',r.draft->'entries'||jsonb_build_array(entry));
  next_draft:=jsonb_set(next_draft,'{capacity}',to_jsonb(case when exists(select 1 from jsonb_array_elements(next_draft->'entries') e where nullif(e->>'objectiveId','') is not null) then 'enterprise'::text else 'capacity'::text end));
  -- Keep the submission cutoff used by action-progress reconciliation. Adding or
  -- sorting work is not a new snapshot of the existing tasks or their notes.
  update compass_private.person_weekly_reports set draft=case when has_draft then next_draft else submitted end,
   revision=revision+case when has_draft then 1 else 0 end,last_submitted_at=r.last_submitted_at
  where user_id=person and week=report_week returning * into saved;
 else raise exception 'Unknown priority action'; end if;
 return to_jsonb(saved);
end; $$;
alter function compass_private.change_weekly_priorities(jsonb) owner to postgres;
revoke all on function compass_private.change_weekly_priorities(jsonb) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION "public"."compass_save_weekly"("payload" "jsonb", "finalizing" boolean DEFAULT false) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$

declare person_id uuid:=coalesce((payload->>'userId')::uuid,(payload->>'positionId')::uuid,auth.uid());

 reporting_week date:=(payload->>'week')::date; document jsonb:=payload->'draft'; r compass_private.person_weekly_reports;

 entry jsonb; kpi text; stamp timestamptz:=clock_timestamp();

begin

 if not compass_private.person_weekly_access(person_id,true) then raise exception 'You cannot edit another person''s weekly report' using errcode='42501'; end if;

 if not exists(select 1 from compass_private.members where user_id=person_id and active) then raise exception 'Choose an active person'; end if;

 if payload->>'action' in ('append','reorder') then return compass_private.change_weekly_priorities(payload); end if;
 if nullif(payload->>'action','') is not null then raise exception 'Unknown priority action'; end if;
 perform compass_private.validate_weekly_document(document,finalizing);

 -- The two links are independent; retain the legacy type only for compatibility.

 document:=jsonb_set(document,'{entries}',coalesce((select jsonb_agg(e||jsonb_build_object('supportType',compass_private.weekly_support_type(e),'commitmentType',case when nullif(e->>'objectiveId','') is not null then 'enterprise' else 'department' end) order by n) from jsonb_array_elements(document->'entries') with ordinality a(e,n)),'[]'));

 if exists(select 1 from jsonb_array_elements(document->'entries') e where nullif(e->>'id','') is null)

 or (select count(*)<>count(distinct e->>'id') from jsonb_array_elements(document->'entries') e) then raise exception 'Every weekly priority needs a unique ID'; end if;

 for entry in select value from jsonb_array_elements(document->'entries') loop

  if jsonb_typeof(coalesce(entry->'kpiIds','[]'))<>'array' then raise exception 'Choose affected KPIs'; end if;

  if finalizing and compass_private.weekly_support_type(entry)<>'neither' and jsonb_array_length(coalesce(entry->'kpiIds','[]'))=0 and not exists(select 1 from compass_private.departmental_priorities where entry->>'commitmentType'='department' and nullif(entry->>'objectiveId','') is null and id=entry->>'departmentPriorityId' and year=extract(year from reporting_week) and source_content is not null and cardinality(metric_ids)=0) then raise exception 'Choose at least one KPI affected by each weekly priority'; end if;

  for kpi in select jsonb_array_elements_text(coalesce(entry->'kpiIds','[]')) loop

   if not exists(select 1 from compass_private.kpi_annual_plans p join compass_private.metric_definitions m on m.id=p.metric_id where p.metric_id=kpi and p.year=extract(year from reporting_week) and m.active) then raise exception 'Choose a planned KPI for this reporting year'; end if;

  end loop;

  if nullif(entry->>'departmentPriorityId','') is not null and not exists(select 1 from compass_private.departmental_priorities where id=entry->>'departmentPriorityId' and year=extract(year from reporting_week)) then raise exception 'Choose a department priority for this year'; end if;

 end loop;

 if (payload->>'expectedRevision') is null then raise exception 'Reload the weekly report before saving'; end if;

 insert into compass_private.person_weekly_reports(user_id,week) values(person_id,reporting_week) on conflict do nothing;

 select * into r from compass_private.person_weekly_reports where user_id=person_id and week=reporting_week for update;

 if r.revision<>(payload->>'expectedRevision')::integer then

  if r.updated_by=auth.uid() and r.draft=document and (not finalizing or r.submitted=document) then return to_jsonb(r); end if;

  raise exception 'This report changed; reload before saving';

 end if;

 -- Retired links may survive on the same saved priority, never on newly created work.

 for entry in select value from jsonb_array_elements(document->'entries') loop

  if nullif(entry->>'objectiveId','') is not null and not exists(select 1 from compass_private.enterprise_objectives where id=entry->>'objectiveId' and active)

   and not exists(select 1 from jsonb_array_elements(coalesce(r.draft->'entries','[]')||coalesce(r.submitted->'entries','[]')) old where old->>'id'=entry->>'id' and old->>'objectiveId'=entry->>'objectiveId') then

   raise exception 'Choose a current enterprise priority for new work';

  end if;

 end loop;

 if r.exempt then raise exception 'This person is exempt for this week'; end if;
 -- Server-owned provenance survives edits and cannot be cleared by a client.
 -- Existing rows and historical awards are deliberately left untouched.
 if r.submitted is not null then
  insert into compass_private.weekly_priority_additions(user_id,week,priority_id,actor_id)
  select person_id,reporting_week,e->>'id',auth.uid() from jsonb_array_elements(document->'entries') e
  where not exists(select 1 from jsonb_array_elements(coalesce(r.draft->'entries','[]')||coalesce(r.submitted->'entries','[]')) old where old->>'id'=e->>'id')
   and not exists(select 1 from compass_private.person_weekly_revisions h cross join lateral jsonb_array_elements(h.snapshot->'entries') old where h.user_id=person_id and h.week=reporting_week and old->>'id'=e->>'id')
  on conflict do nothing;
 end if;

 update compass_private.person_weekly_reports set draft=document,revision=revision+1,updated_by=auth.uid(),updated_at=stamp,

 submitted=case when finalizing then document else submitted end,

 first_submitted_at=case when finalizing then coalesce(first_submitted_at,stamp) else first_submitted_at end,

 last_submitted_at=case when finalizing then stamp else last_submitted_at end,

 submitted_revision=case when finalizing then revision+1 else submitted_revision end

 where user_id=person_id and week=reporting_week returning * into r;

 if finalizing then insert into compass_private.person_weekly_revisions(user_id,week,revision,snapshot,actor_id,recorded_at,leadership_roles,correction_reason)

 values(person_id,reporting_week,r.revision,document,auth.uid(),stamp,compass_private.person_roles(person_id),nullif(payload->>'correctionReason','')); end if;

 return to_jsonb(r);

end; $$;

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
  select revision,snapshot into chosen from compass_private.person_weekly_revisions where user_id=r.user_id and week=r.week and recorded_at<=r.deadline_at order by recorded_at desc,revision desc limit 1;
  if found then
   if exists(select 1 from compass_private.weekly_priority_additions a where a.user_id=r.user_id and a.week=r.week) then
    select coalesce(jsonb_agg(e),'[]') into eligible from jsonb_array_elements(chosen.snapshot->'entries') e
    where not exists(select 1 from compass_private.weekly_priority_additions a where a.user_id=r.user_id and a.week=r.week and a.priority_id=e->>'id');
    award:=case when exists(select 1 from jsonb_array_elements(eligible) e where nullif(e->>'objectiveId','') is not null) then 5 when jsonb_array_length(eligible)>0 then 3 else 0 end;
   else
   award:=case when chosen.snapshot->>'capacity'='enterprise' then 5 when jsonb_array_length(chosen.snapshot->'entries')>0 then 3 else 0 end;
   end if;
   outcome:=case when award=5 then 'on_time_priority' when award=3 then 'on_time_departmental' else 'on_time_opt_out' end;
  elsif exists(select 1 from compass_private.person_weekly_revisions where user_id=r.user_id and week=r.week and recorded_at<=r.grace_at) then award:=-3;outcome:='late_submission';
  else award:=-10;outcome:='missed_submission'; end if;
  insert into compass_private.person_weekly_points(user_id,week,points,outcome,submission_revision,evaluated_deadline,recorded_at)
  values(r.user_id,r.week,award,outcome,chosen.revision,r.deadline_at,at_time) on conflict do nothing;
  if found then evaluated:=evaluated+1; end if;
 end loop;
 return evaluated;
end; $$;

insert into compass_private.releases(version) values('20261203_weekly_priority_order');
notify pgrst,'reload schema';
commit;
