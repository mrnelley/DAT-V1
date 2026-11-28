import { methodAt, formulaResult, methodDescription } from '../features/scorecards/kpiMethods.js';
import { useRef, useState } from 'react';
import { useOperation, useResource, useUnsaved, useWorkspace, monthNow } from './hooks.js';
import { focusContent } from './focus.js';
import { Action, Field, Hero, Notice, Panel, ResourceState } from './ui.jsx';
export default function MetricEntry({ linkedPriority, allowedMetricIds }) {
  const { store } = useWorkspace();
  const resource = useResource(() => store.context(), [store]);
  return <ResourceState resource={resource}>{access => <MetricForm access={access} linkedPriority={linkedPriority} allowedMetricIds={allowedMetricIds} />}</ResourceState>;
}
export function MetricForm({ access, linkedPriority, allowedMetricIds, scorecard, onSaved, onCancel }) {
  const { store } = useWorkspace(), operation = useOperation({ target: scorecard ? '#scorecard-progress-form' : linkedPriority ? '#weekly-kpi-entry' : '#metric-entry' });
  const [department, setDepartment] = useState(scorecard?.department || access.departments.find(d => access.metricPermissions?.some(p => p.department === d && p.canWrite)) || access.writableDepartments?.[0] || access.departments[0] || '');
  const permitted = (id, dep, write = false) => access.metricPermissions ? access.metricPermissions.some(p => p.metricId === id && p.department === dep && (!write || p.canWrite)) : !write || access.writableDepartments?.includes(dep);
  const choices = dep => access.metricDefinitions.filter(m => (!allowedMetricIds || allowedMetricIds.includes(m.id)) && permitted(m.id, dep)).sort((a,b) => Number(b.department === dep) - Number(a.department === dep));
  const [metric, setMetric] = useState(choices(department)[0]?.id || ''), [period, setPeriod] = useState(scorecard?.month || monthNow()), [value, setValue] = useState(''), [description, setDescription] = useState('');
  const [category, setCategory] = useState(access.contributionCategories[0]?.id || ''), [editing, setEditing] = useState(null), [dirty, setDirty] = useState(false);
  const [kind, setKind] = useState('result'), [numerator, setNumerator] = useState(''), [denominator, setDenominator] = useState(''), [observedOn, setObservedOn] = useState(() => scorecard?.date || new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()));
  const [property, setProperty] = useState(''), [region, setRegion] = useState(''), [blocked, setBlocked] = useState(false);
  const baseDefinition = access.metricDefinitions.find(m => m.id === metric), method = baseDefinition && methodAt(baseDefinition, observedOn);
  const definition = method ? {...baseDefinition,...method.configuration} : baseDefinition;
  const snapshot = definition?.reportingMode === 'snapshot';
  const formula = definition?.formula || (definition?.aggregation === 'weighted_rate' ? 'percentage' : 'reported'), weighted = formula !== 'reported';
  const configured = !baseDefinition?.methods || (!!method && observedOn >= method.configuration.startsOn && method.configuration.year === Number(period.slice(0,4)));
  const computed = formulaResult({...definition,formula},{value,numerator,denominator});
  const retry = useRef(null), canLeave = useUnsaved(dirty, operation.busy);
  const history = useResource(() => !scorecard && department ? store.list(department) : Promise.resolve([]), [department, store]);
  const viewingOnly = store.workspaceSession?.()?.allowWrites === false;
  const writable = configured && !viewingOnly && !!metric && permitted(metric, department, true), revenue = metric === 'community-relations-1' && !snapshot;
  const clear = () => { setEditing(null); retry.current = null; setValue(''); setNumerator(''); setDenominator(''); setDescription(''); setKind('result'); setProperty(''); setRegion(''); setCategory(access.contributionCategories[0]?.id || ''); setDirty(false); };
  const submit = event => {
    event.preventDefault();
    if (!writable || operation.busy || blocked) return;
    const amount = weighted ? computed : Number(value);
    if ((!description.trim() && (!snapshot || kind === 'support')) || (kind === 'result' && !weighted && (!String(value).trim() || !Number.isFinite(amount)))) { operation.reject('Enter a value and description.'); return; }
    if (kind === 'result' && weighted && (computed == null || (formula === 'percentage' && (Number(numerator)<0 || Number(denominator)<=0)))) { operation.reject('Enter valid values for both named inputs. The comparison amount must allow the calculation.'); return; }
    if (revenue && (amount < 0 || !category)) { operation.reject('Choose a category and enter a non-negative contribution.'); return; }
    if (!observedOn || observedOn.slice(0, 7) !== period) { operation.reject('Choose an observation date within the reporting month.'); return; }
    if (kind === 'result' && definition?.unit === 'percent' && formula !== 'growth' && !definition.allowAbove100 && (amount < 0 || amount > 100)) { operation.reject('Enter a percentage between 0 and 100.'); return; }
    const link = editing ? { weeklyUserId: editing.weeklyUserId || undefined, weeklyWeek: editing.weeklyWeek || undefined, priorityId: editing.priorityId || undefined } : linkedPriority || {};
    const payload = { metricId: metric, department, period, observedOn, value: kind === 'support' ? 0 : amount, categoryId: revenue ? category : null, description: description.trim() || (snapshot && kind === 'result' ? 'Reported KPI update' : ''), contributionKind: kind, numerator: weighted && kind === 'result' ? Number(numerator) : null, denominator: weighted && kind === 'result' ? Number(denominator) : null, propertyId: property || null, regionId: region || null, ...link };
    const signature = JSON.stringify(payload);
    if (editing) { payload.id = editing.id; payload.expectedRevision = editing.revision; }
    else { if (retry.current?.signature !== signature) retry.current = { id: crypto.randomUUID(), signature }; payload.id = retry.current.id; }
    operation.run(async () => {
      await store.save(payload);
      clear(); setBlocked(true);
      if (!await (onSaved ? onSaved() : history.reload())) throw new Error('Saved to Compass, but the latest entries could not be loaded. Refresh the list before correcting an entry.');
      setBlocked(false);
    }, 'Saved to Compass. Ready for another entry.', { focus: !scorecard });
  };
  const change = setter => e => { setter(e.target.value); setDirty(true); };
  return <>{!scorecard && <><Hero title={linkedPriority ? "Weekly KPI progress" : "Record progress"}>{access.positionTitle} · Connected to Compass</Hero><Notice>Choose a reporting month and measure. Corrections retain the previous entry in the record history.</Notice></>}
    <Panel component="form" id={scorecard ? "scorecard-progress-form" : linkedPriority ? "weekly-kpi-entry" : "metric-entry"} onSubmit={submit} className="workspace-form">
      <fieldset className="workspace-fieldset workspace-form" disabled={operation.busy || blocked || viewingOnly}>
      {(!scorecard || scorecard.departments.length > 1) && <Field name="department" label="Contributing department" value={department} disabled={operation.busy || !!editing} onChange={e => { if (canLeave()) { clear(); setDepartment(e.target.value); setMetric(choices(e.target.value)[0]?.id || ''); } }}>{(scorecard?.departments || access.departments).map(d => <option key={d}>{d}</option>)}</Field>}
      {!scorecard && <Field name="metric" label="Measure" value={metric} disabled={operation.busy || !!editing} onChange={e => { if (canLeave()) { clear(); setMetric(e.target.value); } }}>{choices(department).map(m => <option key={m.id} value={m.id}>{m.name}{!m.department ? ' · cross-department' : ''}</option>)}</Field>}
      {revenue && <Field name="category" label="Contribution category" value={category} disabled={operation.busy || blocked} onChange={change(setCategory)}>{access.contributionCategories.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</Field>}
      {!scorecard && <p>{snapshot ? 'Enter the current reported figure. The latest dated update is shown on the scorecard; updates are not added together.' : revenue ? 'Record each contribution once, with its category. It contributes to Contributed revenue total.' : metric === 'finance-5' ? 'Finance · 2026 Financial resiliency' : 'Enter the value from your source.'}</p>}
      {!scorecard && <Field name="period" label="Reporting month" type="month" required value={period} onChange={e => {setPeriod(e.target.value);setObservedOn(e.target.value+"-01");setDirty(true);}} disabled={operation.busy || blocked} />}
      {!scorecard && <Field label="Update type" value={kind} onChange={change(setKind)}><option value="result">Measured result</option><option value="support">Supporting work</option></Field>}
{kind === "support" && <p>Describe the work contributing to this KPI. It does not change the numeric result.</p>}
{kind === "result" && weighted && <><Field label={definition?.inputLabels?.numerator || 'Numerator (successful or participating count)'} name="numerator" inputProps={{ min: formula === "percentage" ? 0 : undefined, step: "any", "data-entry-start": true }} required type="number" value={numerator} onChange={change(setNumerator)} /><Field label={definition?.inputLabels?.denominator || 'Denominator (eligible total)'} name="denominator" inputProps={{ min: formula === "percentage" ? 0 : undefined, step: "any" }} required type="number" value={denominator} onChange={change(setDenominator)} /></>}
{kind === "result" && !weighted && <Field name="value" label={revenue ? 'Contribution amount (USD)' : definition?.inputLabels?.value || 'Recorded value'} type="number" inputProps={{ 'data-entry-start': true, step: 'any', min: revenue || (definition?.unit === 'percent' && !definition.allowAbove100) ? 0 : undefined, max: definition?.unit === 'percent' && !definition.allowAbove100 ? 100 : undefined }} required value={value} onChange={change(setValue)} disabled={operation.busy || blocked} />}
      <Field name="observedOn" label="Date observed" type="date" inputProps={scorecard ? {min:period+"-01",max:scorecard.lastDate} : undefined} value={observedOn} onChange={change(setObservedOn)} required />
      {definition?.baseline && <p>{definition.baseline.label}: {new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0}).format(definition.baseline.value)}. Enter the current balance above.</p>}
      {method && !scorecard && <p>Locked rules · Version {method.version} · {methodDescription(definition)}<br />{definition.sourceNote}</p>}
      {weighted && kind === 'result' && computed != null && <p aria-live="polite">Calculated result: {Number(computed.toFixed(4))}{definition?.unit === 'percent' ? '%' : ' ' + (definition?.unit || '')}</p>}
      <Field name="description" label={snapshot && kind === "result" ? "Note (optional)" : "Description / source"} multiline required={!snapshot || kind === "support"} inputProps={{ maxLength: 4000, "data-entry-start": kind === "support" ? true : undefined }} value={description} onChange={change(setDescription)} disabled={operation.busy || blocked} />
      <details><summary>Property or region (optional)</summary><Field label="Property" value={property} onChange={e => {setProperty(e.target.value);setRegion(access.properties?.find(p=>p.id===e.target.value)?.regionId || "");setDirty(true);}}><option value="">No property</option>{(access.properties || []).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</Field><Field label="Region" value={region} disabled={!!property} onChange={change(setRegion)}><option value="">Organization-wide</option>{(access.regions || []).map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</Field></details>
{editing && <p>Correcting a saved entry. The previous version will be retained.</p>}
      {!writable && <Notice>{viewingOnly ? 'Viewing only. Return to Admin and enable saving to test changes.' : !configured ? 'This KPI is not ready for reporting on this date. Choose a date within its published plan or ask Admin to publish its rules for this year.' : 'Read-only access for this department.'}</Notice>}
      <div className="workspace-actions"><Action primary type="submit" disabled={!writable || operation.busy || blocked}>{operation.busy ? 'Saving…' : editing ? 'Save correction' : 'Save entry'}</Action>{scorecard && <Action disabled={operation.busy} onClick={onCancel}>Cancel</Action>}{editing && <Action id="cancel-edit" disabled={operation.busy || blocked} onClick={() => { if (canLeave()) clear(); }}>Cancel correction</Action>}</div></fieldset><Notice error={operation.failed}>{operation.message}</Notice>{(!scorecard || blocked) && <Action disabled={operation.busy || history.loading} onClick={() => operation.run(async () => {if (!await (onSaved ? onSaved() : history.reload())) throw new Error("Could not refresh entries.");setBlocked(false);}, "Entries refreshed.", { focus: blocked, pending: 'Refreshing entries…' })}>Refresh entries</Action>}
    </Panel>
    {!scorecard && <><h3>Saved entries</h3>{!choices(department).length && <Notice>No KPIs are available for this selection. Choose another department or ask an administrator to plan the affected KPI.</Notice>}<div id="entry-history"><ResourceState resource={history}>{entries => entries.filter(entry => !allowedMetricIds || allowedMetricIds.includes(entry.metricId)).length ? entries.filter(entry => !allowedMetricIds || allowedMetricIds.includes(entry.metricId)).map(entry => <Panel key={entry.id}><strong>{entry.label}</strong><p>{entry.period} · {entry.contributionKind === "support" ? "Supporting work" : entry.value}{entry.categoryId ? ' USD' : ''} · Revision {entry.revision}</p><p>{entry.description}</p>{!viewingOnly && permitted(entry.metricId, department, true) && (!entry.created_by || entry.created_by === access.userId || access.admin) && <Action data-correct={entry.id} disabled={operation.busy || blocked || history.loading || !!history.error} onClick={() => { if (!canLeave()) return; setEditing(entry); retry.current = null; setMetric(entry.metricId); setPeriod(entry.period); setObservedOn(entry.observedOn || entry.period+'-01'); setKind(entry.contributionKind || 'result'); setNumerator(entry.numerator ?? ''); setDenominator(entry.denominator ?? ''); setProperty(entry.propertyId || ''); setRegion(entry.regionId || ''); setValue(String(entry.value)); setDescription(entry.description); setCategory(entry.categoryId || access.contributionCategories[0]?.id || ''); setDirty(false); focusContent(linkedPriority ? "#weekly-kpi-entry" : "#metric-entry", { firstField: true }); }}>Correct entry</Action>}</Panel>) : <p>No saved entries for this selection yet.</p>}</ResourceState></div></>}
  </>;
}
