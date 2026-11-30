-- Admin configuration edits remain dated versions; historical values and rules are retained.
begin;
set local lock_timeout='10s';
do $publish$ declare definition text; old_guard text := 'if cfg->>''unit'' is distinct from prior.configuration->>''unit'' then raise exception ''Create a related KPI to change units; historical units must remain comparable''; end if;'; begin
 select pg_get_functiondef('public.compass_admin_publish_kpi(jsonb)'::regprocedure) into definition;
 if position(old_guard in definition)>0 then
  execute replace(definition,old_guard,'-- Units may change in a dated admin version; earlier results retain their method version.');
 elsif position('Units may change in a dated admin version' in definition)=0 then raise exception 'Unexpected KPI publish routine'; end if;
end; $publish$;
do $correction$
declare prior compass_private.kpi_method_versions; saved compass_private.kpi_method_versions; actor uuid; cfg jsonb;
begin
 if exists(select 1 from compass_private.releases where version='20261130_admin_kpi_unlock') then return; end if;
 perform pg_advisory_xact_lock(hashtextextended('kpi-method:human-resources-1',0));
 select * into strict prior from compass_private.kpi_method_versions where metric_id='human-resources-1' and state='published' and (configuration->>'year')::integer=2026 order by version desc limit 1;
 if prior.configuration->>'unit'='count' then
  if exists(select 1 from compass_private.kpi_method_versions where metric_id=prior.metric_id and (state='draft' or effective_from>='2026-11-01')) then raise exception 'Employee satisfaction changed; review before correcting'; end if;
  select user_id into strict actor from compass_private.members where active and 'admin'=any(roles) order by user_id limit 1;
  cfg:=prior.configuration||jsonb_build_object('unit','percent','effectiveFrom','2026-11-01','inputLabels',coalesce(prior.configuration->'inputLabels','{}')||jsonb_build_object('value','Reported employee satisfaction (%)'));
  insert into compass_private.kpi_method_versions(metric_id,version,state,effective_from,configuration,change_reason,created_by,published_by,published_at)
  values(prior.metric_id,prior.version+1,'published','2026-11-01',cfg,'User confirmed Employee satisfaction is measured as a percentage; correct the 2026 unit without changing recorded values',actor,actor,clock_timestamp()) returning * into saved;
  update compass_private.metric_definitions set unit='percent',revision=revision+1 where id=prior.metric_id;
  insert into compass_private.admin_events(actor_id,action,subject,before_record,after_record) values(actor,'kpi_unit_corrected',prior.metric_id,to_jsonb(prior),to_jsonb(saved));
 elsif prior.configuration->>'unit'<>'percent' then raise exception 'Unexpected Employee satisfaction unit'; end if;
 insert into compass_private.releases(version) values('20261130_admin_kpi_unlock');
end; $correction$;
notify pgrst,'reload schema';
commit;
