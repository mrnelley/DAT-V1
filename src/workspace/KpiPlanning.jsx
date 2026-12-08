import KpiUpdates from './KpiUpdates.jsx';
import DomainSignals from './DomainSignals.jsx';
import KpiSignalEditor from './KpiSignalEditor.jsx';
import KpiOwnership from './KpiOwnership.jsx';
import { useState } from 'react';
import { useOperation, useResource, useUnsaved, useWorkspace, monthNow } from './hooks.js';
import { Action, Choices, Field, Help, Notice, Panel, ResourceState } from './ui.jsx';
import KpiMethodPlanner from './KpiMethodPlanner.jsx';

export default function KpiPlanning({ initialYear, initialMetricId }) {
  const { store, canNavigate } = useWorkspace(), [year, setYear] = useState(initialYear || Number(monthNow().slice(0, 4))), [tab, setTab] = useState('kpis');
  const resource = useResource(() => store.kpiCatalog(year), [store, year]);
  return <><h3>KPI planning</h3>
    <Field name="planningYear" label="Planning year" type="number" value={year} inputProps={{ min: 2026, max: 2100 }} onChange={e => { const y = Number(e.target.value); if (y >= 2026 && y <= 2100 && canNavigate()) setYear(y); }} />
    <Choices label="Planning" value={tab} onChange={value => { if (canNavigate()) setTab(value); }} items={[["kpis", "KPIs"], ["updates", "Update results"], ["signals", "KPI signals"], ["domains", "Domain signals"], ["objectives", "Annual objectives"]]} />
    <ResourceState resource={resource}>{data => tab === 'updates' ? <KpiUpdates/> : tab === 'domains' ? <DomainSignals data={data} reload={resource.reload}/> : tab === 'signals' ? <PlanningSignals data={data} reload={resource.reload}/> : tab === 'objectives' ? <ObjectivePlanner key={year} data={data} reload={resource.reload} /> : <KpiMethodPlanner key={year} initialMetricId={initialMetricId} data={data} reload={resource.reload} createObjective={() => { if (canNavigate()) setTab('objectives'); }} />}</ResourceState>
  </>;
}
function ObjectivePlanner({ data, reload }) {
  const { store, canNavigate } = useWorkspace(), op = useOperation({ target: '#annual-objective-form' });
  const fresh = () => ({ id: '', title: '', strategicObjectiveId: '', strategicMeasureId: '', expectedRevision: null, requestId: crypto.randomUUID() });
  const [form, setForm] = useState(fresh), [dirty, setDirty] = useState(false), [committed, setCommitted] = useState(false);
  useUnsaved(dirty, op.busy);
  const change = (key, value) => { setForm(f => ({ ...f, [key]: value })); setDirty(true); };
  const pillar = data.strategicObjectives.find(o => o.id === form.strategicObjectiveId)?.pillar_id;
  return <><h4>Annual objective alignment <Help label="annual objective alignment">{data.annualObjectives.length} annual objectives are configured for {data.year}. Choosing a strategic objective narrows the 2030 outcomes to its strategic pillar. Published KPI connections are retained; a different strategic alignment needs a new annual objective.</Help></h4><Field label="Annual objective" value={form.id} disabled={op.busy || committed} onChange={e => { if (canNavigate()) { const a = data.annualObjectives.find(x => x.id === e.target.value); setForm(a ? { id: a.id, title: a.title, strategicObjectiveId: a.strategic_objective_id, strategicMeasureId: a.strategic_measure_id, expectedRevision: a.revision } : fresh()); setDirty(false); setCommitted(false); } }}><option value="">Create an annual objective</option>{data.annualObjectives.map(a => <option key={a.id} value={a.id}>{a.title}</option>)}</Field>
    <Panel component="form" id="annual-objective-form" onSubmit={e => { e.preventDefault(); op.run(async () => { await store.saveAnnualObjective({ ...form, id: form.id || form.requestId, year: data.year }); setDirty(false); setCommitted(true); if (!await reload()) throw new Error('Objective saved. Refresh planning before editing again.'); setForm(fresh()); setCommitted(false); }, 'Annual objective saved. Ready for another.'); }}>
      <fieldset className="workspace-form" disabled={op.busy || committed}><Field label="Annual objective title" name="objectiveTitle" required value={form.title} onChange={e => change('title', e.target.value)} /><Field label="Strategic objective" required value={form.strategicObjectiveId} onChange={e => { change('strategicObjectiveId', e.target.value); change('strategicMeasureId', ''); }}><option value="">Choose a strategic objective</option>{data.strategicObjectives.map(o => <option key={o.id} value={o.id}>{o.title}</option>)}</Field><Field label="2030 outcome measure" required value={form.strategicMeasureId} onChange={e => change('strategicMeasureId', e.target.value)}><option value="">Choose a 2030 outcome</option>{data.strategicMeasures.filter(m => m.pillar_id === pillar).map(m => <option key={m.id} value={m.id}>{m.title}</option>)}</Field><Action primary type="submit">Save annual objective</Action></fieldset><Notice error={op.failed}>{op.message}</Notice>{committed && <Action onClick={() => op.run(async () => { if (!await reload()) throw new Error('Planning could not refresh.'); setForm(fresh()); setCommitted(false); })}>Try again</Action>}
    </Panel></>;
}

function PlanningSignals({data,reload}) {
 const {store,canNavigate}=useWorkspace(),[selected,setSelected]=useState('');
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const date=data.year===Number(today.slice(0,4))?today:data.year+'-12-31';
 const metrics=data.metrics.filter(m=>m.canManage),metric=metrics.find(m=>m.id===selected);
 return <><Field label="KPI to assess" value={selected} onChange={e=>{if(canNavigate())setSelected(e.target.value);}}><option value="">Choose a KPI</option>{metrics.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</Field>{metric && <><KpiOwnership metric={metric} date={date}/>{date<=today && store.workspaceSession?.()?.allowWrites!==false?<KpiSignalEditor key={selected+date} metric={metric} date={date} onCancel={()=>{if(canNavigate())setSelected('');}} onSaved={async()=>{const result=await reload();if(result)setSelected('');return result;}}/>:<Notice>Signal reporting is available for current and past dates when saving is enabled.</Notice>}</>}{!metrics.length && <Notice>No KPIs are assigned to departments you lead for this year.</Notice>}</>;
}
