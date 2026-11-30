begin read only;
select jsonb_build_object(
 'savedResults',(select count(*) from compass_private.metric_entries),
 'changedOrMissingResults',(select count(*) from compass_private.kpi_reconciliation_backups b cross join lateral jsonb_array_elements(b.rows) old left join compass_private.metric_entries e on e.id=(old->>'id')::uuid where b.release='20261130_kpi_identity_reporting' and b.table_name='metric_entries' and (old-'metric_id') is distinct from (to_jsonb(e)-'metric_id')),
 'changedOrMissing2027Definitions',(select count(*) from compass_private.kpi_reconciliation_backups b cross join lateral jsonb_array_elements(b.rows) old left join compass_private.kpi_method_versions v on v.id=(old->>'id')::uuid where b.release='20261130_kpi_identity_reporting' and b.table_name='kpi_method_versions' and old->'configuration'->>'year'='2027' and (v.configuration is distinct from old->'configuration' or v.state is distinct from old->>'state' or v.effective_from is distinct from (old->>'effective_from')::date)),
 'aliasesConsolidated',(select count(*) from compass_private.kpi_aliases),
 'remainingAliasDefinitions',(select count(*) from compass_private.metric_definitions m join compass_private.kpi_aliases a on a.alias_id=m.id),
 'q4Missing2026Rules',(select coalesce(jsonb_agg(id),'[]') from (select distinct unnest(metric_ids) id from compass_private.leadership_commitments where quarter_start='2026-10-01') q where not exists(select 1 from compass_private.kpi_method_versions v join compass_private.kpi_annual_plans p on p.metric_id=v.metric_id and p.year=2026 where v.metric_id=q.id and v.state='published' and v.configuration->>'year'='2026')),
 'futureDatedResults',(select count(*) from compass_private.metric_entries where extract(year from observed_on)=2027)
) as verification;
rollback;
