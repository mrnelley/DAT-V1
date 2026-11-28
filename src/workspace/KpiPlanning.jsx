import { useState } from 'react';
import { useOperation, useResource, useUnsaved, useWorkspace, monthNow } from './hooks.js';
import { Action, Check, Choices, Field, Notice, Panel, ResourceState } from './ui.jsx';
import { KpiChart } from './KpiScorecards.jsx';

export default function KpiPlanning() {
  const { store, canNavigate } = useWorkspace(), [year, setYear] = useState(Number(monthNow().slice(0, 4))), [tab, setTab] = useState('kpis');
  const resource = useResource(() => store.kpiCatalog(year), [store, year]);
  return <><h3>KPI planning</h3><p>Connect annual objectives to the 2030 plan. Define ownership, calculations and how each KPI appears.</p>
    <Field name="planningYear" label="Planning year" type="number" value={year} inputProps={{ min: 2026, max: 2100 }} onChange={e => { const y = Number(e.target.value); if (y >= 2026 && y <= 2100 && canNavigate()) setYear(y); }} />
    <Choices label="Planning" value={tab} onChange={value => { if (canNavigate()) setTab(value); }} items={[["kpis", "KPIs"], ["objectives", "Annual objectives"]]} />
    <Action disabled={resource.loading} onClick={() => { if (canNavigate()) resource.reload(); }}>Refresh planning</Action><ResourceState resource={resource}>{data => tab === 'objectives' ? <ObjectivePlanner key={year} data={data} reload={resource.reload} /> : <KpiPlanner key={year} data={data} reload={resource.reload} />}</ResourceState>
  </>;
}
function ObjectivePlanner({ data, reload }) {
  const { store, canNavigate } = useWorkspace(), op = useOperation({ target: '#annual-objective-form' });
  const fresh = () => ({ id: '', title: '', strategicObjectiveId: '', strategicMeasureId: '', expectedRevision: null, requestId: crypto.randomUUID() });
  const [form, setForm] = useState(fresh), [dirty, setDirty] = useState(false), [committed, setCommitted] = useState(false);
  useUnsaved(dirty, op.busy);
  const change = (key, value) => { setForm(f => ({ ...f, [key]: value })); setDirty(true); };
  const pillar = data.strategicObjectives.find(o => o.id === form.strategicObjectiveId)?.pillar_id;
  return <><Field label="Annual objective" value={form.id} disabled={op.busy || committed} onChange={e => { if (canNavigate()) { const a = data.annualObjectives.find(x => x.id === e.target.value); setForm(a ? { id: a.id, title: a.title, strategicObjectiveId: a.strategic_objective_id, strategicMeasureId: a.strategic_measure_id, expectedRevision: a.revision } : fresh()); setDirty(false); setCommitted(false); } }}><option value="">Create an annual objective</option>{data.annualObjectives.map(a => <option key={a.id} value={a.id}>{a.title}</option>)}</Field>
    <Panel component="form" id="annual-objective-form" onSubmit={e => { e.preventDefault(); op.run(async () => { await store.saveAnnualObjective({ ...form, id: form.id || form.requestId, year: data.year }); setDirty(false); setCommitted(true); if (!await reload()) throw new Error('Objective saved. Refresh planning before editing again.'); setForm(fresh()); setCommitted(false); }, 'Annual objective saved. Ready for another.'); }}>
      <fieldset className="workspace-form" disabled={op.busy || committed}><Field label="Annual objective title" name="objectiveTitle" required value={form.title} onChange={e => change('title', e.target.value)} /><Field label="Strategic objective" required value={form.strategicObjectiveId} onChange={e => { change('strategicObjectiveId', e.target.value); change('strategicMeasureId', ''); }}><option value="">Choose a strategic objective</option>{data.strategicObjectives.map(o => <option key={o.id} value={o.id}>{o.title}</option>)}</Field><Field label="2030 outcome measure" required value={form.strategicMeasureId} onChange={e => change('strategicMeasureId', e.target.value)}><option value="">Choose a 2030 outcome</option>{data.strategicMeasures.filter(m => m.pillar_id === pillar).map(m => <option key={m.id} value={m.id}>{m.title}</option>)}</Field><Action primary type="submit">Save annual objective</Action></fieldset><Notice error={op.failed}>{op.message}</Notice>{committed && <Action onClick={() => op.run(async () => { if (!await reload()) throw new Error('Planning could not refresh.'); setForm(fresh()); setCommitted(false); })}>Refresh planning</Action>}
    </Panel></>;
}
function KpiPlanner({ data, reload }) {
  const { store, canNavigate } = useWorkspace(), op = useOperation({ target: '#kpi-planning-form' });
  const fresh = () => ({ id: '', name: '', definition: '', scope: 'department', relatedDepartment: '', ownerDepartments: [], unit: 'count', aggregation: 'sum', visualization: 'bar', annualObjectiveId: '', expectedRevision: null, targetValue: '', targetOperator: 'gte', targetRevision: null, requestId: 'kpi-' + crypto.randomUUID() });
  const [form, setForm] = useState(fresh), [dirty, setDirty] = useState(false), [committed, setCommitted] = useState(false);
  useUnsaved(dirty, op.busy);
  const change = (key, value) => { setForm(f => ({ ...f, [key]: value })); setDirty(true); };
  const select = id => { if (!canNavigate()) return; const m = data.metrics.find(x => x.id === id); setForm(m ? { ...fresh(), ...m, relatedDepartment: m.department || '', annualObjectiveId: m.annualObjectiveId || '', expectedRevision: m.revision, targetValue: m.target?.value ?? '', targetOperator: m.target?.operator || 'gte', targetRevision: m.target?.revision ?? null } : fresh()); setDirty(false); setCommitted(false); };
  return <><Field label="KPI to plan" name="planningKpi" value={form.id} disabled={op.busy || committed} onChange={e => select(e.target.value)}><option value="">Create a KPI</option>{data.metrics.map(m => <option key={m.id} value={m.id}>{m.name}{m.planned ? '' : ' · Needs planning'}</option>)}</Field>
    {!data.annualObjectives.length && <Notice>Create an annual objective first, then connect a KPI to it.</Notice>}
    <Panel component="form" id="kpi-planning-form" onSubmit={e => { e.preventDefault(); op.run(async () => {
      if (!form.ownerDepartments.length) throw new Error('Choose at least one department responsible for this KPI.');
      if (['sum', 'cumulative'].includes(form.aggregation) && ['percent', 'ratio', 'days'].includes(form.unit)) throw new Error('Rates, ratios and days cannot be added. Choose latest result or average.');
      if (form.aggregation === 'weighted_rate' && form.unit !== 'percent') throw new Error('Combined numerator and denominator requires percent units.');
      await store.saveKpi({ ...form, id: form.id || form.requestId, year: data.year, target: form.targetValue === '' ? null : { value: Number(form.targetValue), operator: form.targetOperator, expectedRevision: form.targetRevision } });
      setDirty(false); setCommitted(true); if (!await reload()) throw new Error('KPI saved. Refresh planning before editing again.'); setForm(fresh()); setCommitted(false);
    }, 'KPI saved. Ready for another.'); }}>
      <fieldset className="workspace-form" disabled={op.busy || committed}>
        <Field label="KPI name" name="kpiName" required value={form.name} onChange={e => change('name', e.target.value)} />
        <Field label="What is counted, and from which source?" name="definition" required multiline value={form.definition} onChange={e => change('definition', e.target.value)} />
        <Field label="Scope" value={form.scope} onChange={e => change('scope', e.target.value)}><option value="department">Department KPI</option><option value="enterprise">Enterprise KPI</option></Field>
        <Field label="Related department" value={form.relatedDepartment} onChange={e => change('relatedDepartment', e.target.value)}><option value="">Cross-department</option>{data.departments.map(d => <option key={d}>{d}</option>)}</Field>
        <fieldset><legend>Departments responsible for success</legend>{data.departments.map(d => <Check key={d} label={d} checked={form.ownerDepartments.includes(d)} onChange={checked => change('ownerDepartments', checked ? [...form.ownerDepartments, d] : form.ownerDepartments.filter(x => x !== d))} />)}<p>Other departments can contribute to this KPI.</p></fieldset>
        <Field label="Annual objective" required value={form.annualObjectiveId} onChange={e => change('annualObjectiveId', e.target.value)}><option value="">Choose an annual objective</option>{data.annualObjectives.map(a => <option key={a.id} value={a.id}>{a.title}</option>)}</Field>
        <Field label="Unit" value={form.unit || ''} onChange={e => { change('unit', e.target.value); if (['percent','ratio','days'].includes(e.target.value) && ['sum','cumulative'].includes(form.aggregation)) change('aggregation','latest'); if (e.target.value !== 'percent' && form.aggregation === 'weighted_rate') change('aggregation','latest'); }}>{['count', 'units', 'people', 'USD', 'percent', 'days', 'ratio', 'score'].map(u => <option key={u}>{u}</option>)}</Field>
        <Field label="How repeated results are combined" value={form.aggregation} onChange={e => change('aggregation', e.target.value)}>{[['sum', 'Add contributions within each month'], ['cumulative', 'Running total across the year'], ['latest', 'Latest observed result each month'], ['average', 'Average of results each month'], ['weighted_rate', 'Combined numerator / denominator × 100']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Field>
        <Field label="Scorecard display" value={form.visualization} onChange={e => change('visualization', e.target.value)}>{[['bar', 'Monthly columns'], ['line', 'Trend line'], ['progress', 'Progress toward target'], ['number', 'Headline number with monthly detail']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Field>
        <Field label="Target comparison" value={form.targetOperator} onChange={e => change('targetOperator', e.target.value)}>{[['gte', 'At least'], ['lte', 'At most'], ['gt', 'Greater than'], ['lt', 'Less than']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Field><Field label="Annual target (optional)" type="number" inputProps={{ step: 'any' }} value={form.targetValue} onChange={e => change('targetValue', e.target.value)} />
        <Action primary type="submit" disabled={!data.annualObjectives.length}>{op.busy ? "Saving KPI…" : "Save KPI plan"}</Action>
      </fieldset><Notice error={op.failed}>{op.message}</Notice>{committed && <Action onClick={() => op.run(async () => { if (!await reload()) throw new Error('Planning could not refresh.'); setForm(fresh()); setCommitted(false); })}>Refresh planning</Action>}
    </Panel><Panel><h4>Display preview · illustrative values only</h4><KpiChart metric={{ ...form, target: form.targetValue === '' ? null : { value: Number(form.targetValue), operator: form.targetOperator } }} series={[{ period: `${data.year}-01`, value: 20 }, { period: `${data.year}-02`, value: 35 }, { period: `${data.year}-03`, value: 50 }]} /></Panel>
  </>;
}
