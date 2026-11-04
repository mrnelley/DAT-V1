import { useRef, useState } from 'react';
import { useOperation, useResource, useUnsaved, useWorkspace, monthNow } from './hooks.js';
import { Action, Field, Hero, Notice, Panel, ResourceState } from './ui.jsx';
export default function MetricEntry() {
  const { store } = useWorkspace();
  const resource = useResource(() => store.context(), [store]);
  return <ResourceState resource={resource}>{access => <MetricForm access={access} />}</ResourceState>;
}
function MetricForm({ access }) {
  const { store } = useWorkspace(), operation = useOperation();
  const [department, setDepartment] = useState(access.departments[0] || '');
  const permitted = (id, dep, write = false) => access.metricPermissions ? access.metricPermissions.some(p => p.metricId === id && p.department === dep && (!write || p.canWrite)) : !write || access.writableDepartments.includes(dep);
  const choices = dep => access.metricDefinitions.filter(m => (!m.department || m.department === dep) && permitted(m.id, dep));
  const [metric, setMetric] = useState(choices(department)[0]?.id || ''), [period, setPeriod] = useState(monthNow), [value, setValue] = useState(''), [description, setDescription] = useState('');
  const [category, setCategory] = useState(access.contributionCategories[0]?.id || ''), [editing, setEditing] = useState(null), [dirty, setDirty] = useState(false);
  const retry = useRef(null), canLeave = useUnsaved(dirty, operation.busy);
  const history = useResource(() => department ? store.list(department) : Promise.resolve([]), [department, store]);
  const viewingOnly = store.workspaceSession?.()?.allowWrites === false;
  const writable = !viewingOnly && !!metric && permitted(metric, department, true), revenue = metric === 'community-relations-1';
  const clear = () => { setEditing(null); retry.current = null; setValue(''); setDescription(''); setDirty(false); };
  const submit = event => {
    event.preventDefault();
    if (!writable || operation.busy) return;
    const amount = Number(value);
    if (!String(value).trim() || !Number.isFinite(amount) || !description.trim()) { operation.setMessage('Enter a value and description.'); return; }
    if (revenue && (amount < 0 || !category)) { operation.setMessage('Choose a category and enter a non-negative contribution.'); return; }
    const payload = { metricId: metric, department, period, value: amount, categoryId: revenue ? category : null, description: description.trim() };
    const signature = JSON.stringify(payload);
    if (editing) { payload.id = editing.id; payload.expectedRevision = editing.revision; }
    else { if (retry.current?.signature !== signature) retry.current = { id: crypto.randomUUID(), signature }; payload.id = retry.current.id; }
    operation.run(async () => {
      try { await store.save(payload); } catch (error) { if (error.message.includes('one_metric_period')) throw new Error('This measure already has an update for that month. Use Correct entry below.'); throw error; }
      clear();
      if (!await history.reload()) throw new Error('Saved to Compass, but the latest entries could not be loaded. Refresh the list before correcting an entry.');
    }, 'Saved to Compass.');
  };
  const change = setter => e => { setter(e.target.value); setDirty(true); };
  return <><Hero title="Record progress">{access.positionTitle} · Connected to Compass</Hero><Notice>Choose a reporting month and measure. Corrections retain the previous entry in the record history.</Notice>
    <Panel component="form" id="metric-entry" onSubmit={submit} className="workspace-form">
      <Field name="department" label="Department" value={department} disabled={operation.busy || !!editing} onChange={e => { if (canLeave()) { clear(); setDepartment(e.target.value); setMetric(choices(e.target.value)[0]?.id || ''); } }}>{access.departments.map(d => <option key={d}>{d}</option>)}</Field>
      <Field name="metric" label="Measure" value={metric} disabled={operation.busy || !!editing} onChange={change(setMetric)}>{choices(department).map(m => <option key={m.id} value={m.id}>{m.name}{!m.department ? ' · cross-department' : ''}</option>)}</Field>
      {revenue && <Field name="category" label="Contribution category" value={category} disabled={operation.busy} onChange={change(setCategory)}>{access.contributionCategories.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</Field>}
      <p>{revenue ? 'Record each contribution once, with its category. It contributes to Contributed revenue total.' : metric === 'finance-5' ? 'Finance · 2026 Financial resiliency' : 'Enter the value from your source.'}</p>
      <Field name="period" label="Reporting month" type="month" required value={period} onChange={change(setPeriod)} disabled={operation.busy} />
      <Field name="value" label={revenue ? 'Contribution amount (USD)' : 'Recorded value'} type="number" inputProps={{ step: 'any', min: revenue ? 0 : undefined }} required value={value} onChange={change(setValue)} disabled={operation.busy} />
      <Field name="description" label="Description / source" multiline required value={description} onChange={change(setDescription)} disabled={operation.busy} />
      {editing && <p>Correcting a saved entry. The previous version will be retained.</p>}
      {!writable && <Notice>{viewingOnly ? 'Viewing only. Return to Admin and enable saving to test changes.' : 'Read-only access for this department.'}</Notice>}
      <div className="workspace-actions"><Action primary type="submit" disabled={!writable || operation.busy}>{editing ? 'Save correction' : 'Save entry'}</Action>{editing && <Action id="cancel-edit" disabled={operation.busy} onClick={() => { if (canLeave()) clear(); }}>Cancel correction</Action>}</div><Notice error={operation.failed}>{operation.message}</Notice>
    </Panel>
    <h3>Saved entries</h3><div id="entry-history"><ResourceState resource={history}>{entries => entries.length ? entries.map(entry => <Panel key={entry.id}><strong>{entry.label}</strong><p>{entry.period} · {entry.value}{entry.categoryId ? ' USD' : ''} · Revision {entry.revision}</p><p>{entry.description}</p>{!viewingOnly && permitted(entry.metricId, department, true) && <Action data-correct={entry.id} disabled={operation.busy || history.loading || !!history.error} onClick={() => { if (!canLeave()) return; setEditing(entry); retry.current = null; setMetric(entry.metricId); setPeriod(entry.period); setValue(String(entry.value)); setDescription(entry.description); setCategory(entry.categoryId || access.contributionCategories[0]?.id || ''); setDirty(false); }}>Correct entry</Action>}</Panel>) : <p>No entries for this department yet.</p>}</ResourceState></div>
  </>;
}
