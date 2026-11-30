begin;
do $test$
declare actor uuid; outsider uuid:=gen_random_uuid(); entry_id uuid:=gen_random_uuid(); method_id uuid; payload jsonb; saved jsonb; data jsonb;
begin
 select user_id into strict actor from compass_private.members where active and 'admin'=any(roles) order by user_id limit 1;
 perform set_config('request.jwt.claim.sub',actor::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 select id into strict method_id from compass_private.kpi_method_versions where metric_id='human-resources-1' and state='published' order by effective_from desc,version desc limit 1;
 payload:=jsonb_build_object('id',entry_id,'metricId','human-resources-1','department','Human Resources','period','2019-03','observedOn','2019-03-15','value',78,'methodVersionId',method_id,'contributionKind','result','description','Historical fixture');
 saved:=public.compass_save_metric_entry(payload);
 if saved->>'period'<>'2019-03-01' or not (saved->>'admin_period_override')::boolean or (saved->>'value')::numeric<>78 then raise exception 'Historical admin entry failed'; end if;
 perform public.compass_save_metric_entry(payload);
 if (select count(*) from compass_private.metric_entry_revisions where metric_entry_revisions.entry_id=(payload->>'id')::uuid)<>1 then raise exception 'Retry created duplicate revision'; end if;
 data:=public.compass_scorecard_range('2019-01-01','2019-03-31');
 if not exists(select 1 from jsonb_array_elements(data->'observations') e where e->>'id'=entry_id::text and (e->>'adminPeriodOverride')::boolean) then raise exception 'Historical reporting omitted entry'; end if;
 saved:=public.compass_save_metric_entry(payload||jsonb_build_object('expectedRevision',1,'period','2020-12','observedOn','2020-12-31','value',81));
 if saved->>'revision'<>'2' or saved->>'period'<>'2020-12-01' then raise exception 'Cross-year correction failed'; end if;
 if not exists(select 1 from compass_private.metric_entry_revisions r where r.entry_id=(payload->>'id')::uuid and revision=1 and snapshot->>'observed_on'='2019-03-15' and snapshot->>'value'='78') then raise exception 'Correction lost original record'; end if;
 begin
  perform public.compass_save_metric_entry(payload||jsonb_build_object('expectedRevision',1,'value',82));
  raise exception 'Stale correction accepted' using errcode='XX000';
 exception when raise_exception then null; end;
 perform public.compass_save_metric_entry(payload||jsonb_build_object('id',gen_random_uuid(),'period','2035-07','observedOn','2035-07-20'));
 perform set_config('request.jwt.claim.sub',outsider::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','authenticated')::text,true);
 begin
  perform public.compass_save_metric_entry(payload||jsonb_build_object('id',gen_random_uuid(),'admin',true));
  raise exception 'Unauthorized override accepted' using errcode='XX000';
 exception when insufficient_privilege then null; end;
end; $test$;
select 'Admin historical entries: any year, cross-year corrections, reporting, retries, audit and permissions passed' as validation;
rollback;
