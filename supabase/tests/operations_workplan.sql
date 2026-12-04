begin;
do $test$
declare data jsonb; admin_id uuid;
begin
 if (select count(*) from compass_private.departmental_priorities where id like '2027-ops-tactic-%' and year=2027 and department='Operations')<>6 then raise exception 'Expected six Operations tactics'; end if;
 if (select count(*) from compass_private.workplan_objectives where id like '2027-ops-objective-%')<>5 then raise exception 'Expected five Operations objectives'; end if;
 if exists(select 1 from compass_private.departmental_priorities where id like '2027-ops-tactic-%' and (source_content->>'projectPlanDueDateText' is null or cardinality(metric_ids)<>1)) then raise exception 'Deadline or KPI link missing'; end if;
 if (select count(*) from compass_private.departmental_priorities p cross join jsonb_each_text(p.source_content->'milestones') m where p.id like '2027-ops-tactic-%' and length(m.value)>0)<>24 then raise exception 'Expected 24 milestones'; end if;
 select user_id into strict admin_id from compass_private.members where active and 'admin'=any(roles) limit 1;
 perform set_config('request.jwt.claim.sub',admin_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'role','authenticated')::text,true);
 data:=public.compass_workplans(2027);
 if (select count(*) from jsonb_array_elements(data->'tactics') t where t->>'department'='Operations' and t->>'id' like '2027-ops-tactic-%')<>6 then raise exception 'Workplan API omitted Operations'; end if;
 data:=public.compass_weekly_context('2027-01-04');
 if (select count(*) from jsonb_array_elements(data->'workplanContext'->'tactics') t where t->>'id' like '2027-ops-tactic-%')<>6 then raise exception 'Weekly context omitted Operations'; end if;
end; $test$;
rollback;
select 'Operations workplan records, deadlines, milestones, KPI links and app/weekly API checks passed' as result;
