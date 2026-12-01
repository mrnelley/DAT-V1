-- Weekly support is explicit; independent work may include action items and optional KPIs.
begin;
set local lock_timeout='10s';
create or replace function compass_private.weekly_support_type(entry jsonb) returns text language sql immutable set search_path='' as $$
 select case when entry ? 'supportType' then entry->>'supportType'
 when nullif(entry->>'objectiveId','') is not null and nullif(entry->>'departmentPriorityId','') is not null then 'both'
 when nullif(entry->>'objectiveId','') is not null then 'enterprise'
 when nullif(entry->>'departmentPriorityId','') is not null then 'department'
 when entry->>'commitmentType' in ('enterprise','department') then entry->>'commitmentType'
 else 'neither' end;
$$;
alter function compass_private.weekly_support_type(jsonb) owner to postgres;
revoke all on function compass_private.weekly_support_type(jsonb) from public,anon,authenticated;
CREATE OR REPLACE FUNCTION compass_private.validate_weekly_document(document jsonb, finalizing boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare entry jsonb; task jsonb; enterprise_count integer := 0; support_type text;
begin
 if jsonb_typeof(document) is distinct from 'object' or jsonb_typeof(document->'entries') is distinct from 'array'
 or jsonb_array_length(document->'entries')>12 or length(document::text)>100000 then raise exception 'Invalid weekly record'; end if;
 if length(coalesce(document->>'note',''))>2000 then raise exception 'Weekly context is too long'; end if;
 -- Legacy submissions remain readable; newly typed entries have explicit links.
 for entry in select value from jsonb_array_elements(document->'entries') loop
  support_type:=compass_private.weekly_support_type(entry);
  if coalesce(support_type,'') not in ('enterprise','department','both','neither') then raise exception 'Choose what this priority supports'; end if;
  if support_type not in ('enterprise','both') and nullif(entry->>'objectiveId','') is not null then raise exception 'This support choice does not include an enterprise link'; end if;
  if support_type not in ('department','both') and nullif(entry->>'departmentPriorityId','') is not null then raise exception 'This support choice does not include a workplan link'; end if;
  if finalizing and support_type in ('enterprise','both') and nullif(entry->>'objectiveId','') is null then raise exception 'Choose an enterprise priority'; end if;
  if finalizing and support_type in ('department','both') and nullif(entry->>'departmentPriorityId','') is null then raise exception 'Choose a department workplan priority'; end if;
  if entry ? 'commitmentType' and coalesce(entry->>'commitmentType','') not in ('enterprise','department') then raise exception 'Choose a commitment type'; end if;
  if nullif(entry->>'departmentPriorityId','') is not null and not exists(select 1 from compass_private.departmental_priorities d where d.id=entry->>'departmentPriorityId' and d.active) then raise exception 'Choose an active department workplan priority'; end if;
 end loop;
 if not finalizing then return; end if;
 if coalesce(document->>'capacity','') not in ('enterprise','capacity') then raise exception 'Choose your enterprise capacity'; end if;
 for entry in select value from jsonb_array_elements(document->'entries') loop
  if length(trim(coalesce(entry->>'title',''))) not between 1 and 250
    or length(trim(coalesce(entry->>'desiredResult',''))) not between 1 and 2000 then raise exception 'Each priority needs a title and desired result'; end if;
  if coalesce(entry->>'due','') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'A priority due date is required'; end if;
  perform (entry->>'due')::date;
  if coalesce(entry->>'status','') not in ('good','watch','risk') then raise exception 'Invalid priority status'; end if;
  if coalesce(entry->>'objectiveId','')<>'' then
   if not exists(select 1 from compass_private.enterprise_objectives where id=entry->>'objectiveId') then raise exception 'Unknown enterprise objective'; end if;
   enterprise_count := enterprise_count+1;
  end if;
  if jsonb_typeof(entry->'tasks') is distinct from 'array' or jsonb_array_length(entry->'tasks')>30 then raise exception 'Invalid action items'; end if;
  for task in select value from jsonb_array_elements(entry->'tasks') loop
   if length(trim(coalesce(task->>'title',''))) not between 1 and 250
    or coalesce(task->>'status','') not in ('open','in_progress','complete','blocked','cancelled')
    or not exists(select 1 from compass_private.positions where id=task->>'owner' and active) then raise exception 'Action items need a title, responsible position and status'; end if;
   if coalesce(task->>'due','') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'An action item due date is required'; end if;
   perform (task->>'due')::date;
  end loop;
 end loop;
 if document->>'capacity'='enterprise' and enterprise_count=0 then raise exception 'Link a priority to an enterprise objective or choose the capacity option'; end if;
 if document->>'capacity'='capacity' and enterprise_count>0 then raise exception 'Remove enterprise links before submitting an opt-out'; end if;
end; $function$;

CREATE OR REPLACE FUNCTION public.compass_save_weekly(payload jsonb, finalizing boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare person_id uuid:=coalesce((payload->>'userId')::uuid,(payload->>'positionId')::uuid,auth.uid());
 reporting_week date:=(payload->>'week')::date; document jsonb:=payload->'draft'; r compass_private.person_weekly_reports;
 entry jsonb; kpi text; stamp timestamptz:=clock_timestamp();
begin
 if not compass_private.person_weekly_access(person_id,true) then raise exception 'You cannot edit another person''s weekly report' using errcode='42501'; end if;
 if not exists(select 1 from compass_private.members where user_id=person_id and active) then raise exception 'Choose an active person'; end if;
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
 update compass_private.person_weekly_reports set draft=document,revision=revision+1,updated_by=auth.uid(),updated_at=stamp,
 submitted=case when finalizing then document else submitted end,
 first_submitted_at=case when finalizing then coalesce(first_submitted_at,stamp) else first_submitted_at end,
 last_submitted_at=case when finalizing then stamp else last_submitted_at end,
 submitted_revision=case when finalizing then revision+1 else submitted_revision end
 where user_id=person_id and week=reporting_week returning * into r;
 if finalizing then insert into compass_private.person_weekly_revisions(user_id,week,revision,snapshot,actor_id,recorded_at,leadership_roles,correction_reason)
 values(person_id,reporting_week,r.revision,document,auth.uid(),stamp,compass_private.person_roles(person_id),nullif(payload->>'correctionReason','')); end if;
 return to_jsonb(r);
end; $function$;
insert into compass_private.releases(version) values('20261201_weekly_support_choices') on conflict do nothing;
notify pgrst,'reload schema';
commit;
