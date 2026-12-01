import fs from 'node:fs';
const parts=['department-quarterly.sql','department-quarterly-functions.sql','department-workplans.sql'];
const tail=`
do $seed$ begin
if not exists(select 1 from compass_private.releases where version='20261201_department_quarterly') then
-- Populate annual-objective ownership from its existing KPI links.
update compass_private.annual_objectives a set owner_departments=coalesce((select array_agg(distinct d) from compass_private.kpi_annual_plans p cross join unnest(compass_private.kpi_owner_departments(p.metric_id,p.year)) d where p.annual_objective_id=a.id),'{}') where cardinality(owner_departments)=0;
-- Only exact named owners are carried forward automatically. Unresolved names remain visible for assignment.
update compass_private.departmental_priorities p set owner_ids=(select array_agg(m.user_id) from compass_private.members m where m.active and lower(trim(p.source_content->>'ownerText'))=lower(compass_private.person_name(m.user_id))) where source_content is not null and cardinality(owner_ids)=0 and exists(select 1 from compass_private.members m where m.active and lower(trim(p.source_content->>'ownerText'))=lower(compass_private.person_name(m.user_id)));
insert into compass_private.workplan_kpi_owners(priority_id,metric_id,user_id) select p.id,k,m from compass_private.departmental_priorities p cross join unnest(p.metric_ids) k cross join unnest(p.owner_ids) m where p.active and p.department=any(compass_private.kpi_owner_departments(k,p.year)) on conflict do nothing;
end if; end; $seed$;
insert into compass_private.releases(version) values('20261201_department_quarterly') on conflict do nothing;
notify pgrst,'reload schema';
commit;
`;
fs.writeFileSync('supabase/releases/20261201_department_quarterly.sql',parts.map(p=>fs.readFileSync('supabase/templates/'+p,'utf8').replace(/^\uFEFF/,'')).join('\n')+tail);
