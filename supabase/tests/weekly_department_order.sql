-- Rollback-only regression: direct assignments survive even without a primary position.
begin;
do $test$
declare actor uuid; department_name text; data jsonb; person jsonb;
begin
 select user_id into strict actor from compass_private.members where active and 'admin'=any(roles) order by user_id limit 1;
 select name into strict department_name from compass_private.departments order by name limit 1;
 perform set_config('request.jwt.claim.sub',actor::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 update compass_private.members set primary_position_id=null,departments=array[department_name] where user_id=actor;
 data:=public.compass_weekly_context('2027-01-04');
 select value into strict person from jsonb_array_elements(data->'people') where value->>'id'=actor::text;
 if person->'departments' is distinct from jsonb_build_array(department_name) then raise exception 'Assigned departments missing from weekly roster'; end if;
 if not (data ? 'workplanContext') or not (data ? 'quarterlyTheme') then raise exception 'Weekly context wrappers lost'; end if;
 update compass_private.members set departments='{}' where user_id=actor;
 data:=public.compass_weekly_context('2027-01-04');
 select value into strict person from jsonb_array_elements(data->'people') where value->>'id'=actor::text;
 if person->'departments' is distinct from '[]'::jsonb then raise exception 'Unassigned person received a department'; end if;
end; $test$;
rollback;
