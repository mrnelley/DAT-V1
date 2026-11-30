-- Workspace membership and user-confirmed 2027 KPI targets.
begin;
set local lock_timeout='10s';
create or replace function compass_private.can_access_leadership_space(space_name text) returns boolean language sql stable security definer set search_path='' as $$
 select space_name in ('elt','olt') and (compass_private.is_admin() or space_name=any(compass_private.person_roles(auth.uid())));
$$;
create or replace function compass_private.require_leadership_space(space_name text) returns void language plpgsql security definer set search_path='' as $$
begin
 if not compass_private.can_access_leadership_space(space_name) then raise exception '% membership required',upper(space_name) using errcode='42501'; end if;
end; $$;
revoke all on function compass_private.can_access_leadership_space(text),compass_private.require_leadership_space(text) from public,anon,authenticated;

do $access$ declare definition text; routine text; space_name text; begin
 foreach routine in array array['compass_elt_workspace(date)','compass_save_elt_workspace(jsonb)','compass_olt_workspace(date)','compass_save_olt_workspace(jsonb)'] loop
  space_name:=case when routine like '%_olt_%' then 'olt' else 'elt' end;
  select pg_get_functiondef(('public.'||routine)::regprocedure) into definition;
  if position('require_leadership_space' in definition)=0 then
   definition:=replace(definition,'perform compass_private.require_mvp();','perform compass_private.require_mvp(); perform compass_private.require_leadership_space('||quote_literal(space_name)||');');
   if position('require_leadership_space' in definition)=0 then raise exception 'Unexpected workspace routine %',routine; end if;
   execute definition;
  end if;
 end loop;
 select pg_get_functiondef('public.compass_access_context()'::regprocedure) into definition;
 if position('can_access_leadership_space' in definition)=0 then
  definition:=replace(definition,'''leadership'',compass_private.can_read_metrics()', '''leadership'',(compass_private.can_access_leadership_space(''elt'') or compass_private.can_access_leadership_space(''olt'')),''elt'',compass_private.can_access_leadership_space(''elt''),''olt'',compass_private.can_access_leadership_space(''olt'')');
  if position('can_access_leadership_space' in definition)=0 then raise exception 'Unexpected access context'; end if;
  execute definition;
 end if;
 -- Weekly users can still see the shared quarterly theme without reading the ELT workspace.
 select pg_get_functiondef('public.compass_weekly_context(date)'::regprocedure) into definition;
 if position('quarterlyTheme' in definition)=0 then
  definition:=replace(definition,'return data||jsonb_build_object(', 'return data||jsonb_build_object(''quarterlyTheme'',(select jsonb_build_object(''title'',title,''quarterLabel'',to_char(quarter_start,''"Q"Q YYYY'')) from compass_private.elt_quarterly_themes where quarter_start=date_trunc(''quarter'',selected)::date),');
  if position('quarterlyTheme' in definition)=0 then raise exception 'Unexpected weekly context'; end if;
  execute definition;
 end if;
end; $access$;
