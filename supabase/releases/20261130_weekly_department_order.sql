-- Include direct department assignments for department-first weekly choices.
-- Patch the person roster source while preserving the later workplan and view-as wrappers.
begin;
set local lock_timeout='10s';
do $departments$
declare definition text;
begin
 select pg_get_functiondef('public.compass_weekly_context_before_2027(date)'::regprocedure) into definition;
 if position('''departments'',m.departments' in definition)=0 then
  if position('''department'',p.department' in definition)=0 then raise exception 'Unexpected weekly person roster'; end if;
  definition:=replace(definition,'''department'',p.department','''department'',p.department,''departments'',m.departments');
  execute definition;
 end if;
end; $departments$;
insert into compass_private.releases(version) values('20261130_weekly_department_order') on conflict do nothing;
notify pgrst,'reload schema';
commit;
