begin;
do $test$ declare member_id uuid; admin_id uuid; role_set text[]; space_name text; expected boolean; definition jsonb; ctx jsonb; session_id uuid; begin
 select user_id into strict member_id from compass_private.members where active and not 'admin'=any(roles) and compass_private.person_roles(user_id) && array['elt','olt'] limit 1;
 select user_id into strict admin_id from compass_private.members where active and 'admin'=any(roles) limit 1;
 perform set_config('request.jwt.claim.sub',member_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',member_id,'role','authenticated')::text,true);
 foreach role_set slice 1 in array array[['elt','elt'],['olt','olt'],['elt','olt'],['staff','staff'],['admin','admin']] loop
  update compass_private.positions set roles=case when role_set[1]='admin' then array['staff'] else role_set end where id in(select position_id from compass_private.position_assignments where user_id=member_id);
  update compass_private.members set roles=case when role_set[1]='admin' then array['admin'] else array['staff'] end where user_id=member_id;
  foreach space_name in array array['elt','olt'] loop
   expected:=space_name=any(role_set) or role_set[1]='admin';
   if compass_private.can_access_leadership_space(space_name) is distinct from expected then raise exception 'Membership mismatch % %',role_set,space_name; end if;
   if expected then
    execute format('select public.compass_%s_workspace(current_date)',space_name) into ctx;
    execute format('select public.compass_save_%s_workspace($1)',space_name) using jsonb_build_object('action','create','id',gen_random_uuid(),'title','Rollback access check');
   else
    begin execute format('select public.compass_%s_workspace(current_date)',space_name);raise exception 'Denied space was readable' using errcode='XX000';exception when insufficient_privilege then null;end;
    begin execute format('select public.compass_save_%s_workspace($1)',space_name) using jsonb_build_object('action','create','id',gen_random_uuid(),'title','Unauthorized');raise exception 'Denied space was writable' using errcode='XX000';exception when insufficient_privilege then null;end;
   end if;
  end loop;
  if role_set[1]<>'staff' then
   ctx:=public.compass_access_context();
   if (ctx->>'elt')::boolean is distinct from ('elt'=any(role_set) or role_set[1]='admin') or (ctx->>'olt')::boolean is distinct from ('olt'=any(role_set) or role_set[1]='admin') then raise exception 'Incorrect navigation flags'; end if;
  end if;
 end loop;
 -- A viewing Admin receives the target person's access, not the Admin bypass.
 update compass_private.members set roles=array['staff'] where user_id=member_id;
 update compass_private.positions set roles=array['olt'] where id in(select position_id from compass_private.position_assignments where user_id=member_id);
 if not public.compass_weekly_context('2027-01-04') ? 'quarterlyTheme' then raise exception 'Weekly theme missing'; end if;
 perform set_config('request.jwt.claim.sub',admin_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'role','authenticated')::text,true);
 session_id:=(public.compass_admin_start_workspace(member_id,true)->>'id')::uuid;
 begin perform public.compass_admin_workspace_call(session_id,'compass_elt_workspace',jsonb_build_object('as_of','2026-11-30'));raise exception 'View-as bypassed membership' using errcode='XX000';exception when insufficient_privilege then null;end;
 perform public.compass_admin_workspace_call(session_id,'compass_olt_workspace',jsonb_build_object('as_of','2026-11-30'));
 if auth.uid()<>admin_id then raise exception 'View-as did not restore Admin'; end if;
 select configuration into definition from compass_private.kpi_method_versions where metric_id='property-management-12' and state='published' order by version desc limit 1;
 if definition->'target'<>'{"value":8,"operator":"lte"}'::jsonb or definition->>'goalStatus'<>'set' or definition->>'name' not like '%FT' then raise exception 'FT definition incorrect'; end if;
 select configuration into definition from compass_private.kpi_method_versions where metric_id='pm-turnover-pt' and state='published' order by version desc limit 1;
 if definition->'target'<>'{"value":14,"operator":"lte"}'::jsonb or definition->>'goalStatus'<>'set' or definition->>'name' not like '%PT' then raise exception 'PT definition incorrect'; end if;
 select configuration into definition from compass_private.kpi_method_versions where metric_id='operations-1' and state='published' order by version desc limit 1;
 if definition->'target'<>'{"value":630,"operator":"gte"}'::jsonb or definition->>'goalStatus'<>'set' then raise exception 'Cybersecurity definition incorrect'; end if;
 if not exists(select 1 from compass_private.departmental_priorities where id='2027-pm-tactic-08' and metric_ids @> array['property-management-12','pm-turnover-pt']) then raise exception 'Turnover workplan links missing'; end if;
end; $test$;
rollback;
select 'ELT-only, OLT-only, dual membership, neither, Admin, delegated access and confirmed KPI targets passed' as result;
