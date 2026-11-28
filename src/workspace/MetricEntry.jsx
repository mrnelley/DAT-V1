import { useRef, useState } from 'react';
import { useOperation, useResource, useUnsaved, useWorkspace, monthNow } from './hooks.js';
import { focusContent } from './focus.js';
import { Action, Field, Hero, Notice, Panel, ResourceState } from './ui.jsx';
export default function MetricEntry({ linkedPriority, allowedMetricIds }) {
  const { store } = useWorkspace();
  const resource = useResource(() => store.context(), [store]);
  return <ResourceState resource={resource}>{access => <MetricForm access={access} linkedPriority={linkedPriority} allowedMetricIds={allowedMetricIds} />}</ResourceState>;
}
function MetricForm({ access, linkedPriority, allowedMetricIds }) {
  const { store } = useWorkspace(), operation = useOperation({ target: linkedPriority ? '#weekly-kpi-entry' : '#metric-entry' });
  const [department, setDepartment] = useState(access.departments.find(d => access.metricPermissions?.some(p => p.department === d && p.canWrite)) || access.writableDepartments?.[0] || access.departments[0] || '');
  const permitted = (id, dep, write = false) => access.metricPermissions ? access.metricPermissions.some(p => p.metricId === id && p.department === dep && (!write || p.canWrite)) : !write || access.writableDepartments?.includes(dep);
  const choices = dep => access.metricDefinitions.filter(m => (!allowedMetricIds || allowedMetricIds.includes(m.id)) && permitted(m.id, dep)).sort((a,b) => Number(b.department === dep) - Number(a.department === dep));
  const [metric, setMetric] = useState(choices(department)[0]?.id || ''), [period, setPeriod] = useState(monthNow), [value, setValue] = useState(''), [description, setDescription] = useState('');
  const [category, setCategory] = useState(access.contributionCategories[0]?.id || ''), [editing, setEditing] = useState(null), [dirty, setDirty] = useState(false);
  const [kind, setKind] = useState('result'), [numerator, setNumerator] = useState(''), [denominator, setDenominator] = useState(''), [observedOn, setObservedOn] = useState(monthNow() + '-01');
  const [property, setProperty] = useState(''), [region, setRegion] = useState(''), [blocked, setBlocked] = useState(false);
  const definition = access.metricDefinitions.find(m => m.id === metric), weighted = definition?.aggregation === 'weighted_rate';
  const retry = useRef(null), canLeave = useUnsaved(dirty, operation.busy);
  const history = useResource(() => department ? store.list(department) : Promise.resolve([]), [department, store]);
  const viewingOnly = store.workspaceSession?.()?.allowWrites === false;
  const writable = !viewingOnly && !!metric && permitted(metric, department, true), revenue = metric === 'community-relations-1';
  const clear = () => { setEditing(null); retry.current = null; setValue(''); setNumerator(''); setDenominator(''); setDescription(''); setKind('result'); setProperty(''); setRegion(''); setCategory(access.contributionCategories[0]?.id || ''); setDirty(false); };
  const submit = event => {
    event.preventDefault();
    if (!writable || operation.busy || blocked) return;
    const amount = Number(value);
    if (!description.trim() || (kind === 'result' && !weighted && (!String(value).trim() || !Number.isFinite(amount)))) { operation.reject('Enter a value and description.'); return; }
    if (kind === 'result' && weighted && (numerator === '' || denominator === '' || !Number.isFinite(Number(numerator)) || !Number.isFinite(Number(denominator)) || Number(numerator) < 0 || Number(denominator) <= 0 || Number(numerator) > Number(denominator))) { operation.reject('Enter valid numerator and denominator counts.'); return; }
    if (revenue && (amount < 0 || !category)) { operation.reject('Choose a category and enter a non-negative contribution.'); return; }
    if (!observedOn || observedOn.slice(0, 7) !== period) { operation.reject('Choose an observation date within the reporting month.'); return; }
    if (kind === 'result' && definition?.unit === 'percent' && !weighted && (amount < 0 || amount > 100)) { operation.reject('Enter a percentage between 0 and 100.'); return; }
    const link = editing ? { weeklyUserId: editing.weeklyUserId || undefined, weeklyWeek: editing.weeklyWeek || undefined, priorityId: editing.priorityId || undefined } : linkedPriority || {};
    const payload = { metricId: metric, department, period, observedOn, value: kind === 'support' ? 0 : amount, categoryId: revenue ? category : null, description: description.trim(), contributionKind: kind, numerator: weighted && kind === 'result' ? Number(numerator) : null, denominator: weighted && kind === 'result' ? Number(denominator) : null, propertyId: property || null, regionId: region || null, ...link };
    const signature = JSON.stringify(payload);
    if (editing) { payload.id = editing.id; payload.expectedRevision = editing.revision; }
    else { if (retry.current?.signature !== signature) retry.current = { id: crypto.randomUUID(), signature }; payload.id = retry.current.id; }
    operation.run(async () => {
      await store.save(payload);
      clear(); setBlocked(true);
      if (!await history.reload()) throw new Error('Saved to Compass, but the latest entries could not be loaded. Refresh the list before correcting an entry.');
      setBlocked(false);
    }, 'Saved to Compass. Ready for another entry.');
  };
  const change = setter => e => { setter(e.target.value); setDirty(true); };
  return <><Hero title={linkedPriority ? "Weekly KPI progress" : "Record progress"}>{access.positionTitle} · Connected to Compass</Hero><Notice>Choose a reporting month and measure. Corrections retain the previous entry in the record history.</Notice>
    <Panel component="form" id={linkedPriority ? "weekly-kpi-entry" : "metric-entry"} onSubmit={submit} className="workspace-form">
      <fieldset className="workspace-fieldset workspace-form" disabled={operation.busy || blocked || viewingOnly}>
      <Field name="department" label="Contributing department" value={department} disabled={operation.busy || !!editing} onChange={e => { if (canLeave()) { clear(); setDepartment(e.target.value); setMetric(choices(e.target.value)[0]?.id || ''); } }}>{access.departments.map(d => <option key={d}>{d}</option>)}</Field>
      <Field name="metric" label="Measure" value={metric} disabled={operation.busy || !!editing} onChange={e => { if (canLeave()) { clear(); setMetric(e.target.value); } }}>{choices(department).map(m => <option key={m.id} value={m.id}>{m.name}{!m.department ? ' · cross-department' : ''}</option>)}</Field>
      {revenue && <Field name="category" label="Contribution category" value={category} disabled={operation.busy || blocked} onChange={change(setCategory)}>{access.contributionCategories.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</Field>}
      <p>{revenue ? 'Record each contribution once, with its category. It contributes to Contributed revenue total.' : metric === 'finance-5' ? 'Finance · 2026 Financial resiliency' : 'Enter the value from your source.'}</p>
      <Field name="period" label="Reporting month" type="month" required value={period} onChange={e => {setPeriod(e.target.value);setObservedOn(e.target.value+"-01");setDirty(true);}} disabled={operation.busy || blocked} />
      <Field label="Update type" value={kind} onChange={change(setKind)}><option value="result">Measured result</option><option value="support">Supporting work</option></Field>
<Field name="observedOn" label="Date observed" type="date" value={observedOn} onChange={change(setObservedOn)} required />
{kind === "support" && <p>Describe the work contributing to this KPI. It does not change the numeric result.</p>}
{kind === "result" && weighted && <><Field label="Numerator (successful or participating count)" name="numerator" inputProps={{ min: 0, step: 1, "data-entry-start": true }} required type="number" value={numerator} onChange={change(setNumerator)} /><Field label="Denominator (eligible total)" name="denominator" inputProps={{ min: 1, step: 1 }} required type="number" value={denominator} onChange={change(setDenominator)} /></>}
{kind === "result" && !weighted && <Field name="value" label={revenue ? 'Contribution amount (USD)' : 'Recorded value'} type="number" inputProps={{ 'data-entry-start': true, step: 'any', min: revenue || definition?.unit === 'percent' ? 0 : undefined, max: definition?.unit === 'percent' ? 100 : undefined }} required value={value} onChange={change(setValue)} disabled={operation.busy || blocked} />}
      <Field name="description" label="Description / source" multiline required inputProps={{ maxLength: 4000, "data-entry-start": kind === "support" ? true : undefined }} value={description} onChange={change(setDescription)} disabled={operation.busy || blocked} />
      <details><summary>Property or region (optional)</summary><Field label="Property" value={property} onChange={e => {setProperty(e.target.value);setRegion(access.properties?.find(p=>p.id===e.target.value)?.regionId || "");setDirty(true);}}><option value="">No property</option>{(access.properties || []).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</Field><Field label="Region" value={region} disabled={!!property} onChange={change(setRegion)}><option value="">Organization-wide</option>{(access.regions || []).map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</Field></details>
{editing && <p>Correcting a saved entry. The previous version will be retained.</p>}
      {!writable && <Notice>{viewingOnly ? 'Viewing only. Return to Admin and enable saving to test changes.' : 'Read-only access for this department.'}</Notice>}
      <div className="workspace-actions"><Action primary type="submit" disabled={!writable || operation.busy || blocked}>{operation.busy ? 'Saving…' : editing ? 'Save correction' : 'Save entry'}</Action>{editing && <Action id="cancel-edit" disabled={operation.busy || blocked} onClick={() => { if (canLeave()) clear(); }}>Cancel correction</Action>}</div></fieldset><Notice error={operation.failed}>{operation.message}</Notice><Action disabled={operation.busy || history.loading} onClick={() => operation.run(async () => {if (!await history.reload()) throw new Error("Could not refresh entries.");setBlocked(false);}, "Entries refreshed.", { focus: blocked, pending: 'Refreshing entries…' })}>Refresh entries</Action>
    </Panel>
    <h3>Saved entries</h3>{!choices(department).length && <Notice>No KPIs are available for this selection. Choose another department or ask an administrator to plan the affected KPI.</Notice>}<div id="entry-history"><ResourceState resource={history}>{entries => entries.filter(entry => !allowedMetricIds || allowedMetricIds.includes(entry.metricId)).length ? entries.filter(entry => !allowedMetricIds || allowedMetricIds.includes(entry.metricId)).map(entry => <Panel key={entry.id}><strong>{entry.label}</strong><p>{entry.period} · {entry.contributionKind === "support" ? "Supporting work" : entry.value}{entry.categoryId ? ' USD' : ''} · Revision {entry.revision}</p><p>{entry.description}</p>{!viewingOnly && permitted(entry.metricId, department, true) && (!entry.created_by || entry.created_by === access.userId || access.admin) && <Action data-correct={entry.id} disabled={operation.busy || blocked || history.loading || !!history.error} onClick={() => { if (!canLeave()) return; setEditing(entry); retry.current = null; setMetric(entry.metricId); setPeriod(entry.period); setObservedOn(entry.observedOn || entry.period+'-01'); setKind(entry.contributionKind || 'result'); setNumerator(entry.numerator ?? ''); setDenominator(entry.denominator ?? ''); setProperty(entry.propertyId || ''); setRegion(entry.regionId || ''); setValue(String(entry.value)); setDescription(entry.description); setCategory(entry.categoryId || access.contributionCategories[0]?.id || ''); setDirty(false); focusContent(linkedPriority ? "#weekly-kpi-entry" : "#metric-entry", { firstField: true }); }}>Correct entry</Action>}</Panel>) : <p>No saved entries for this selection yet.</p>}</ResourceState></div>
  </>;
}
