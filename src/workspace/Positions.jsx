import { useEffect, useState } from 'react';
import { Autocomplete, TextField, createFilterOptions } from '@mui/material';
import { useOperation, useResource, useUnsaved, useWorkspace, navigation, roleLabels } from './hooks.js';
import { Action, Check, Field, Notice, Panel, ResourceState } from './ui.jsx';
export const positionFeatures = [...navigation.filter(([key]) => key !== 'admin'), ['metrics', 'KPI reporting'], ['myDashboard', 'Profile and working dashboard (off by default)']];
const tri = value => value == null ? '' : String(value);
const parseTri = value => value === '' ? null : value === 'true';
export function Positions({ roster, refreshRoster }) {
  const { store, canNavigate } = useWorkspace();
  const resource = useResource(() => store.positions(), [store]);
  const [selected, setSelected] = useState(undefined), [showArchived, setShowArchived] = useState(false), [message, setMessage] = useState('');
  return <ResourceState resource={resource}>{data => <><h3>Positions</h3><p>Set up a workspace now. Connect a person when ready.</p>{selected !== null && <Action primary id="new-position" onClick={() => { if (canNavigate()) setSelected(null); }}>Create position</Action>}{selected !== undefined && <Action onClick={()=>{if(canNavigate())setSelected(undefined);}}>Close editor</Action>}<Check label="Show archived positions" checked={showArchived} onChange={value => { if (canNavigate()) { setShowArchived(value); setSelected(undefined); } }} /><Notice>{message}</Notice><div className="admin-grid">{data.positions.filter(p => showArchived || p.active).map(p => <Action key={p.id} data-position={p.id} onClick={() => { if (canNavigate()) setSelected(p); }}><strong>{p.title}</strong> · {p.occupants.length ? `${p.occupants.length} assigned` : 'Vacant'} · {p.department || 'Organization'} · {p.active ? 'Active' : 'Archived'}</Action>)}</div>{selected !== undefined && <PositionEditor key={selected ? selected.id + ':' + selected.revision : 'new'} position={selected} departments={roster.departments} onSaved={async (id, archived) => { const data = await resource.reload(); if (!data) throw new Error('Position saved, but the latest list could not be loaded. Reload before continuing.'); await refreshRoster(); setSelected(undefined); setMessage(archived ? 'Position deleted from active positions.' : 'Position saved.'); }} />}</>}</ResourceState>;
}
function PositionEditor({ position, departments, onSaved }) {
  const { store } = useWorkspace(), op = useOperation({ target: '#position-form' });
  const [form, setForm] = useState(() => ({ title: position?.title || '', department: position?.department || '', positionKind: position?.position_kind || 'standard', roles: position?.roles || ['staff'], features: position?.features || {}, readScorecards: tri(position?.read_scorecards), active: position?.active !== false }));
  const [dirty, setDirty] = useState(false), [committed, setCommitted] = useState(false);
  useUnsaved(dirty, op.busy);
  const change = (key, value) => { setForm(f => ({ ...f, [key]: value })); setDirty(true); };
  const save = archived => op.run(async () => {
    if (!form.roles.length && !archived) throw new Error('Choose at least one position role.');
    const payload = archived ? { id: position.id, title: position.title, department: position.department, positionKind: position.position_kind || 'standard', roles: position.roles, features: position.features || {}, readScorecards: position.read_scorecards ?? null, active: false, expectedRevision: position.revision } : { ...form, id: position?.id, readScorecards: parseTri(form.readScorecards), expectedRevision: position?.revision ?? null };
    const saved = await store.savePosition(payload); setDirty(false); setCommitted(true);
    await onSaved(saved.id || position?.id, archived);
  }, archived ? 'Position archived.' : 'Position saved.');
  return <Panel component="form" id="position-form" className="workspace-form" onSubmit={e => { e.preventDefault(); save(false); }}><h3>{position ? 'Edit position' : 'New position'}</h3><fieldset className="workspace-fieldset" disabled={op.busy || committed}><Field name="title" label="Position title" required inputProps={{ maxLength: 150 }} value={form.title} onChange={e => change('title', e.target.value)} /><Field name="department" label="Department" value={form.department} onChange={e => change('department', e.target.value)}><option value="">Organization-wide</option>{departments.map(d => <option key={d}>{d}</option>)}</Field><Field label="Position type" name="positionKind" value={form.positionKind} onChange={e => change('positionKind', e.target.value)}>{[['standard','Leadership / other position'],['property_manager','Property Manager (no MVP workspace)'],['regional_manager','Regional Manager'],['property_management_director','Director of Property Management']].map(([key,label])=><option key={key} value={key}>{label}</option>)}</Field><fieldset><legend>Position roles</legend>{Object.entries(roleLabels).filter(([key]) => key !== 'admin').map(([key, label]) => <Check key={key} label={label} name="roles" value={key} checked={form.roles.includes(key)} onChange={checked => change('roles', checked ? [...form.roles, key] : form.roles.filter(r => r !== key))} />)}</fieldset><Field name="readScorecards" label="Scorecard access" value={form.readScorecards} onChange={e => change('readScorecards', e.target.value)}><option value="">Role default</option><option value="true">Allow</option><option value="false">Deny</option></Field><fieldset className="workspace-form"><legend>Workspace features</legend>{positionFeatures.map(([key, label]) => <Field key={key} label={label} name={'feature-' + key} value={tri(form.features[key])} onChange={e => { const features = { ...form.features }; if (e.target.value === '') delete features[key]; else features[key] = e.target.value === 'true'; change('features', features); }}><option value="">Role default</option><option value="true">Show</option><option value="false">Hide</option></Field>)}</fieldset><Check name="active" label="Active position" checked={form.active} onChange={checked => change('active', checked)} /><p>Assign metric access in Metric governance. Connect people in Users.</p><div className="workspace-actions"><Action primary type="submit">Save position</Action>{position?.active && <Action id="delete-position" onClick={() => { if (window.confirm(`Delete “${position.title}”? This archives the position and preserves its records and points. You can restore it from archived positions.${dirty ? ' Unsaved edits will be discarded.' : ''}`)) save(true); }}>Delete position</Action>}</div></fieldset><Notice error={op.failed}>{op.message}</Notice>{committed && <Action onClick={() => op.run(() => onSaved(position?.id, false), "Positions refreshed.")}>Try again</Action>}</Panel>;
}
export function MetricGovernance({ roster }) {
  const { store, canNavigate } = useWorkspace();
  const resource = useResource(() => store.positions(), [store]);
  const [selected, setSelected] = useState(''), [department, setDepartment] = useState(roster.departments[0] || '');
  return <ResourceState resource={resource}>{data => {
    const metric = data.metrics.find(m => m.id === selected) || data.metrics[0];
    if (!metric) return <Notice>No metric definitions available.</Notice>;
    const dep = department;
    return <><h3>Metric governance</h3><p>Grant additional contributing departments to leadership positions. KPI ownership is managed in KPI planning.</p><div className="workspace-form"><GovernanceMeasurePicker metrics={data.metrics} metric={metric} onSelect={id => { if (!canNavigate()) return false; setSelected(id); return true; }} /><Field id="governance-department" label="Reporting department" value={dep}  onChange={e => { if (canNavigate()) setDepartment(e.target.value); }}>{roster.departments.map(d => <option key={d}>{d}</option>)}</Field></div><GrantEditor key={`${metric.id}:${dep}:${metric.governance_revision}`} data={data} metric={metric} department={dep} reload={resource.reload} /></>;
  }}</ResourceState>;
}

const measureDepartment = metric => metric.department?.trim() || 'Enterprise / cross-department';
const filterMeasures = createFilterOptions({ stringify: metric => metric.name + ' ' + measureDepartment(metric) });
function GovernanceMeasurePicker({ metrics, metric, onSelect }) {
  const [input, setInput] = useState(metric.name);
  useEffect(() => { setInput(metric.name); }, [metric.id, metric.name]);
  const options = [...metrics].sort((a,b) => measureDepartment(a).localeCompare(measureDepartment(b)) || a.name.localeCompare(b.name));
  return <Autocomplete id="governance-metric" fullWidth size="small" disableClearable selectOnFocus openOnFocus
    options={options} groupBy={measureDepartment} filterOptions={filterMeasures}
    getOptionLabel={option => option.name} isOptionEqualToValue={(a,b) => a.id === b.id}
    value={metric} inputValue={input} onInputChange={(_,value) => setInput(value)}
    onChange={(_,next) => { if (next && onSelect(next.id)) setInput(next.name); else setInput(metric.name); }}
    noOptionsText="No measures match. Try a measure name or department."
    ListboxProps={{ style: { maxHeight:'40vh' } }}
    renderOption={(props,option) => <li {...props} key={option.id} style={{whiteSpace:'normal',overflowWrap:'anywhere',minHeight:44}}>{option.name}</li>}
    renderInput={params => <TextField {...params} label="Measure" placeholder="Search measures or departments" helperText={'Selected: ' + metric.name + ' · ' + measureDepartment(metric) + '. Type a name or department to narrow the list.'} InputLabelProps={{shrink:true}} />}
  />;
}

function GrantEditor({ data, metric, department, reload }) {
  const { store } = useWorkspace(), op = useOperation({ target: '#governance-form' });
  const [grants, setGrants] = useState(() => Object.fromEntries(data.grants.filter(g => g.metric_id === metric.id && g.department === department).map(g => [g.position_id, !!g.can_write]))), [dirty, setDirty] = useState(false), [committed, setCommitted] = useState(false);
  useUnsaved(dirty, op.busy);
  const change = (id, write, checked) => { const next = { ...grants }; if (write) next[id] = checked; else if (checked) next[id] = next[id] || false; else delete next[id]; setGrants(next); setDirty(true); };
  return <Panel component="form" id="governance-form" onSubmit={e => { e.preventDefault(); op.run(async () => { await store.setMetricPositions({ metricId: metric.id, department, expectedRevision: metric.governance_revision, positions: Object.entries(grants).map(([positionId, canWrite]) => ({ positionId, canWrite })) }); setDirty(false); setCommitted(true); if (!await reload()) throw new Error('Assignments saved, but the latest revision could not be loaded. Reload before continuing.'); }, 'Metric assignments saved.'); }}><fieldset className="workspace-fieldset" disabled={op.busy || committed}><div className="admin-table-wrap"><table><thead><tr><th>Position</th><th>View</th><th>Record updates</th></tr></thead><tbody>{data.positions.filter(p => p.active).map(p => <tr key={p.id}><th>{p.title}</th><td><Check label="View" name="read" value={p.id} inputProps={{ 'aria-label': `${p.title}: view` }} checked={Object.hasOwn(grants, p.id)} onChange={checked => change(p.id, false, checked)} /></td><td><Check label="Record updates" name="write" value={p.id} inputProps={{ 'aria-label': `${p.title}: record updates` }} checked={grants[p.id]} onChange={checked => change(p.id, true, checked)} /></td></tr>)}</tbody></table></div><p>OLT and ELT can read KPIs and record contributions for their own departments. These assignments allow contributions for an additional department; they do not restrict KPI ownership. System Admin retains full access.</p><Action primary type="submit">Save metric assignments</Action></fieldset><Notice error={op.failed}>{op.message}</Notice></Panel>;
}

