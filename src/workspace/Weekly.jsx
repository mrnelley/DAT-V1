import { useCallback, useEffect, useRef, useState } from 'react';
import { FormControlLabel, ListSubheader, MenuItem, Radio, RadioGroup } from '@mui/material';
import { addDays, instant, useOperation, useUnsaved, useWorkspace } from './hooks.js';
import { Action, Choices, Field, Notice, Panel, Status } from './ui.jsx';
const fresh = () => ({ capacity: '', note: '', entries: [] });
const typeOf = entry => entry.commitmentType || (entry.objectiveId ? 'enterprise' : 'department');
const actionLabel = status => status === 'blocked' ? 'Stuck' : status.replaceAll('_', ' ');
const maxPriorities = 12;
const draftFor = record => { const draft = structuredClone(record?.draft || fresh()); draft.entries.forEach(e => { e.commitmentType = typeOf(e); e.tasks ||= []; }); return draft; };
export default function Weekly() {
  const { store } = useWorkspace(), operation = useOperation();
  const [state, setState] = useState({ data: null, selected: '', draft: fresh(), revision: 0, dirty: false, loading: true, error: '', refreshed: '', correction: '', blocked: false });
  const latest = useRef(state), generation = useRef(0);
  const update = useCallback(change => { const next = { ...latest.current, ...(typeof change === 'function' ? change(latest.current) : change) }; latest.current = next; setState(next); }, []);
  const [view, setView] = useState('rollup'), [search, setSearch] = useState(''), [department, setDepartment] = useState('');
  const canLeave = useUnsaved(state.dirty, operation.busy);
  const load = useCallback(async (week, preserve = false) => {
    const id = ++generation.current;
    update({ loading: true, error: '' });
    try {
      const data = await store.weekly(week);
      if (id !== generation.current) return false;
      const old = latest.current;
      const selected = old.data?.positionId === data.positionId && data.positions.some(p => p.id === old.selected) ? old.selected : data.positions.find(p => p.id === data.positionId)?.id || data.positions.find(p => p.title === data.positionTitle)?.id || data.positions.find(p => p.canEdit)?.id || data.positions[0]?.id || '';
      const record = data.records.find(r => r.positionId === selected);
      const retain = preserve && old.dirty && old.data?.week === data.week && old.selected === selected && old.data?.positionId === data.positionId;
      update({ data, selected, ...(retain ? {} : { draft: draftFor(record), revision: record?.revision || 0, dirty: false, correction: '' }), refreshed: new Date().toISOString(), loading: false, blocked: false });
      return true;
    } catch (error) { if (id === generation.current) update({ error: error.message, loading: false }); return false; }
  }, [store, update]);
  useEffect(() => { load(); return () => { generation.current++; }; }, [load]);
  const { data, selected, draft } = state;
  const position = data?.positions.find(p => p.id === selected), record = data?.records.find(r => r.positionId === selected);
  const readOnly = store.workspaceSession?.()?.allowWrites === false;
  const editDraft = change => update(s => ({ draft: change(s.draft), dirty: true }));
  const editEntry = (index, change) => editDraft(d => ({ ...d, entries: d.entries.map((entry, i) => i === index ? { ...entry, ...change } : entry) }));
  const save = finalizing => {
    if (!position?.canEdit || readOnly || state.blocked || state.loading) return;
    const payload = { positionId: selected, week: data.week, expectedRevision: state.revision, draft: structuredClone(draft), correctionReason: state.correction };
    operation.run(async () => {
      await store.saveWeekly(payload, finalizing);
      update({ dirty: false, blocked: true });
      if (!await load(data.week)) throw new Error('Saved to Compass, but the latest data could not be loaded. Refresh before editing again.');
    }, finalizing ? 'Submitted to Compass.' : 'Draft saved to Compass.');
  };
  const carry = () => operation.run(async () => {
    const prior = await store.weekly(addDays(data.week, -7)), previous = prior.records.find(r => r.positionId === selected)?.submitted;
    if (!previous) throw new Error('No previous submission to bring forward.');
    const current = latest.current.draft, carried = new Set(current.entries.map(e => e.carriedFrom)), additions = previous.entries.filter(e => !carried.has(e.id));
    if (current.entries.length + additions.length > maxPriorities) throw new Error(`There are ${additions.length} priorities to bring forward. Remove enough current priorities to stay within the weekly limit of ${maxPriorities}.`);
    editDraft(d => ({ ...d, entries: [...d.entries, ...additions.map(e => ({ ...structuredClone(e), id: crypto.randomUUID(), carriedFrom: e.id, commitmentType: typeOf(e), due: addDays(data.week, 4), tasks: (e.tasks || []).filter(t => !['complete', 'cancelled'].includes(t.status)).map(t => ({ ...t, id: crypto.randomUUID(), carriedFrom: t.id, due: addDays(data.week, 4) })) }))] }));
  }, 'Previous priorities brought forward.');
  if (!data) return <><Notice error={!!state.error}>{state.error || 'Loading everyone’s priorities…'}</Notice>{state.error && <Action onClick={() => load()}>Try again</Action>}</>;
  return <div id="weekly-workspace"><div className="weekly-hero"><div><p className="weekly-eyebrow">Our week, together</p><h2>{view === 'rollup' ? 'Everyone’s priorities' : view === 'mine' ? 'Make room for what matters.' : 'Position scoreboard'}</h2><p>See the work. Find the connections. Move it forward.</p><span className="weekly-deadline">Commitments due {instant(data.boundaries.deadline_at)}</span></div><div className="weekly-hero-week"><span>Week of</span><strong>{data.week}</strong><span>through {addDays(data.week, 4)}</span></div></div>
    <div className="weekly-toolbar"><Choices label="Weekly views" value={view} onChange={next => { if (!operation.busy) { setView(next); load(data.week, true); } }} items={[["rollup", "Everyone’s priorities"], ["mine", "My priorities"], ["review", "Position scoreboard"]]} /><div className="weekly-freshness"><span role="status">{state.loading ? 'Refreshing…' : state.error ? 'Refresh failed · showing last loaded data' : 'Refreshed ' + instant(state.refreshed)}</span><Action data-refresh disabled={state.loading || operation.busy} onClick={() => load(data.week, !state.blocked)}>Refresh</Action></div></div>
    <div className="weekly-controls"><div className="week-picker"><Action aria-label="Previous week" disabled={operation.busy} onClick={() => { if (canLeave()) load(addDays(data.week, -7)); }}>←</Action><Field id="weekly-week" label="Week beginning" type="date" value={data.week} disabled={operation.busy} onChange={e => { if (e.target.value && canLeave()) load(e.target.value); }} /><Action aria-label="Next week" disabled={operation.busy} onClick={() => { if (canLeave()) load(addDays(data.week, 7)); }}>→</Action></div>{view === 'mine' && <Field id="weekly-position" label="Your position" value={selected} disabled={operation.busy || state.loading} onChange={e => { if (canLeave()) { const r = data.records.find(r => r.positionId === e.target.value); update({ selected: e.target.value, draft: draftFor(r), revision: r?.revision || 0, dirty: false, correction: '' }); } }}>{data.positions.filter(p => p.canEdit || p.id === selected).map(p => <option key={p.id} value={p.id}>{p.title}</option>)}</Field>}</div>
    <Notice error>{state.error}</Notice><Notice error={operation.failed}>{operation.message}</Notice>
    {view === 'rollup' ? <Board data={data} search={search} setSearch={setSearch} department={department} setDepartment={setDepartment} /> : view === 'review' ? <Panel><h3>{data.week.slice(0, 4)} position scoreboard</h3><div className="review-table"><table><thead><tr><th>Position</th><th>Points this year</th><th>Current points</th></tr></thead><tbody>{data.positions.filter(p => p.points != null).map(p => <tr key={p.id}><td>{p.title}</td><td>{data.events.filter(e => e.positionId === p.id).reduce((sum, e) => sum + e.points, 0)}</td><td>{p.points}</td></tr>)}</tbody></table></div><p>Annual totals follow the cycle’s Monday date. Points never reset automatically.</p></Panel> : !position?.canEdit ? <Notice>Select an assigned position to edit, or use Everyone’s priorities to review submissions.</Notice> : <div className="weekly-layout">
      <Panel component="form" id="weekly-form" onSubmit={event => { event.preventDefault(); save(true); }}>
        <fieldset disabled={operation.busy || state.blocked || readOnly} className="workspace-fieldset"><legend>Can you prioritize an enterprise initiative this week?</legend><RadioGroup name="capacity" value={draft.capacity} onChange={e => editDraft(d => ({ ...d, capacity: e.target.value }))}><FormControlLabel value="enterprise" control={<Radio />} label="Yes, I can make an enterprise commitment." /><FormControlLabel value="capacity" control={<Radio />} label="I can’t prioritize an enterprise initiative this week." /></RadioGroup>
          <Field label="Context (optional)" name="note" multiline inputProps={{ maxLength: 2000 }} value={draft.note} onChange={e => editDraft(d => ({ ...d, note: e.target.value }))} />
          {draft.entries.map((entry, index) => <PriorityEditor key={entry.id} entry={entry} index={index} data={data} position={position} disabled={operation.busy || state.blocked || readOnly} onChange={change => editEntry(index, change)} remove={() => editDraft(d => ({ ...d, entries: d.entries.filter((_, i) => i !== index) }))} />)}
          <Action data-add disabled={draft.entries.length >= maxPriorities} onClick={() => editDraft(d => ({ ...d, entries: [...d.entries, { id: crypto.randomUUID(), title: '', desiredResult: '', commitmentType: d.capacity === 'capacity' ? 'department' : 'enterprise', objectiveId: '', departmentPriorityId: '', projectReference: '', due: addDays(data.week, 4), status: 'good', support: '', tasks: [] }] }))}>Add priority</Action><p role="status">{draft.entries.length} of {maxPriorities} priorities{draft.entries.length >= maxPriorities ? ' · Weekly limit reached' : ''}</p>
          <Action data-carry onClick={carry}>Bring forward last week</Action><Field name="correctionReason" label="Correction note (optional)" inputProps={{ maxLength: 1000 }} value={state.correction} onChange={e => update({ correction: e.target.value, dirty: true })} /><p>{record?.firstAt ? `Submitted ${instant(record.firstAt)}. ${record.revision !== record.submittedRevision ? 'Unpublished draft changes.' : ''}` : 'Not yet submitted.'}</p>
          <div className="workspace-actions"><Action data-save-draft disabled={state.loading} onClick={() => save(false)}>Save draft</Action><Action primary type="submit" disabled={state.loading}>{record?.firstAt ? 'Update submission' : 'Submit this week'}</Action></div>
        </fieldset>{readOnly && <Notice>Viewing only. Return to Admin and enable saving to test changes.</Notice>}
      </Panel><aside className="weekly-side"><Panel><p className="eyebrow">Position points</p><div className="score-value">{position.points ?? '—'}</div><p>Starts at 100 and carries forward.</p><dl><dt>On-time enterprise priority</dt><dd>+5</dd><dt>On-time department workplan priority</dt><dd>+3</dd><dt>On-time opt-out without priorities</dt><dd>0</dd><dt>Submitted during grace</dt><dd>−3</dd><dt>Missed after grace</dt><dd>−10</dd></dl><p className="weekly-note">Grace ends {instant(data.boundaries.grace_at)}. One award per week: +5 for enterprise work, otherwise +3 for departmental work. Edits do not earn a second award.</p></Panel></aside>
    </div>}
  </div>;
}
function PriorityEditor({ entry, index, data, position, disabled, onChange, remove }) {
  const text = (key, label, multiline = false, type = 'text') => <Field label={label} type={type} multiline={multiline} value={entry[key] || ''} inputProps={{ maxLength: multiline ? 2000 : 250, 'data-entry': index, 'data-field': key }} onChange={e => onChange({ [key]: e.target.value })} />;
  const type = typeOf(entry), rows = (data.departmentalObjectives || []).filter(o => o.active !== false || o.id === entry.departmentPriorityId);
  const departments = [...new Set(rows.map(o => o.department))].sort((a, b) => a === position.department ? -1 : b === position.department ? 1 : a.localeCompare(b));
  return <section className="workspace-priority-editor"><div className="entry-heading"><h3>Priority {index + 1}</h3><Action data-remove={index} onClick={remove}>Remove priority</Action></div><div className="workspace-form">
    {text('title', 'Weekly priority')}{text('desiredResult', 'Desired result', true)}<Field label="Priority supports" value={type} inputProps={{ 'data-entry': index, 'data-field': 'commitmentType' }} onChange={e => onChange({ commitmentType: e.target.value, ...(e.target.value === 'department' ? { objectiveId: '' } : { departmentPriorityId: '' }) })}><option value="enterprise">Enterprise priority</option><option value="department">Department workplan priority</option></Field>
    {type === 'enterprise' ? <Field label="Enterprise objective" value={entry.objectiveId} inputProps={{ 'data-entry': index, 'data-field': 'objectiveId' }} onChange={e => onChange({ objectiveId: e.target.value })}><option value="">Choose an enterprise objective</option>{data.objectives.map(o => <option key={o.id} value={o.id}>{o.title} · {o.period}</option>)}</Field> : <Field
      label={`${data.week.slice(0, 4)} department workplan priority`}
      value={entry.departmentPriorityId}
      disabled={disabled}
      inputProps={{ 'data-entry': index, 'data-field': 'departmentPriorityId' }}
      onChange={e => onChange({ departmentPriorityId: e.target.value })}
      SelectProps={{
        native: false,
        displayEmpty: true,
        sx: { '& .MuiSelect-select.MuiSelect-select': { whiteSpace: 'normal', overflowWrap: 'anywhere', textOverflow: 'clip' } },
        MenuProps: {
          PaperProps: {
            sx: {
              maxWidth: { xs: 'calc(100% - 32px)', sm: 640 },
              '& .MuiMenuItem-root': { whiteSpace: 'normal', overflowWrap: 'anywhere', py: 1 },
              '& .MuiListSubheader-root': { whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.5, py: 1 },
            },
          },
        },
      }}
    >
      <MenuItem value="">Choose a department workplan priority</MenuItem>
      {departments.flatMap(dep => [
        <ListSubheader key={`department-${dep}`}>{dep}</ListSubheader>,
        ...rows.filter(o => o.department === dep).sort((a, b) => a.title.localeCompare(b.title)).map(o => (
          <MenuItem key={o.id} value={o.id}>{o.title}{o.active === false ? ' (retired)' : ''}</MenuItem>
        )),
      ])}
    </Field>}
    {text('projectReference', 'Project or workplan reference (optional)')}{text('due', 'Due date', false, 'date')}<Field label="Progress" value={entry.status} onChange={e => onChange({ status: e.target.value })}>{[['good', 'On track'], ['watch', 'Watch'], ['risk', 'Off track']].map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Field>{text('support', 'Support or risk', true)}
    <h4>Action items</h4>{entry.tasks.map((task, taskIndex) => { const change = (key, value) => onChange({ tasks: entry.tasks.map((t, i) => i === taskIndex ? { ...t, [key]: value } : t) }); return <Panel key={task.id} className="workspace-form"><Field label="Action item" value={task.title} inputProps={{ maxLength: 250, 'data-entry': index, 'data-task': taskIndex, 'data-field': 'title' }} onChange={e => change('title', e.target.value)} /><Field label="Responsible position" value={task.owner} onChange={e => change('owner', e.target.value)}>{data.positions.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}</Field><Field label="Due date" type="date" value={task.due} onChange={e => change('due', e.target.value)} /><Field label="Status" value={task.status} onChange={e => change('status', e.target.value)}>{['open', 'in_progress', 'complete', 'blocked', 'cancelled'].map(status => <option key={status} value={status}>{actionLabel(status)}</option>)}</Field><Action data-remove-task={taskIndex} onClick={() => onChange({ tasks: entry.tasks.filter((_, i) => i !== taskIndex) })}>Remove action item</Action></Panel>; })}
    <Action data-add-task={index} onClick={() => onChange({ tasks: [...entry.tasks, { id: crypto.randomUUID(), title: '', owner: position.id, due: addDays(data.week, 4), status: 'open' }] })}>Add action item</Action>
  </div></section>;
}
function Board({ data, search, setSearch, department, setDepartment }) {
  const docs = data.records.map(r => r.submitted).filter(Boolean), entries = docs.flatMap(s => s.entries || []), tasks = entries.flatMap(e => e.tasks || []);
  const rows = data.positions.filter(p => !department || (p.department || 'Organization-wide') === department).map(p => ({ p, r: data.records.find(r => r.positionId === p.id) })).filter(({ p, r }) => `${p.title} ${p.department || ''} ${JSON.stringify(r?.submitted || {})}`.toLowerCase().includes(search.toLowerCase())).sort((a, b) => Number(!!b.r?.submitted) - Number(!!a.r?.submitted) || a.p.title.localeCompare(b.p.title));
  const commitment = e => e.objectiveId ? data.objectives.find(o => o.id === e.objectiveId)?.title || 'Enterprise priority' : (() => { const work = data.departmentalObjectives?.find(o => o.id === e.departmentPriorityId); return work ? `${work.department} · ${work.title}` : 'Department work'; })();
  return <section className="weekly-board" aria-label="Everyone’s priorities"><div className="board-summary"><div><strong>{entries.length}</strong><span>Priorities in focus</span></div><div><strong>{docs.length}<small> / {data.positions.length}</small></strong><span>Positions sharing work</span></div><div><strong>{tasks.filter(t => t.status === 'complete').length}<small> / {tasks.length}</small></strong><span>Actions completed</span></div></div><div className="board-filterbar"><Field id="weekly-search" label="Find a priority or position" type="search" value={search} onChange={e => setSearch(e.target.value)} /><Field id="weekly-department" label="Department" value={department} onChange={e => setDepartment(e.target.value)}><option value="">All departments</option>{[...new Set(data.positions.map(p => p.department || 'Organization-wide'))].sort().map(d => <option key={d}>{d}</option>)}</Field></div>
    <div className="rollup-list" id="weekly-board-cards">{rows.map(({ p, r }) => { const submitted = r?.submitted, work = submitted?.entries || []; return <article className="rollup-card" key={p.id}><header className="rollup-head"><div className="rollup-owner"><p className="weekly-eyebrow">{p.department || 'Organization-wide'}</p><h3>{p.title}</h3></div><span className={`submission-tag ${submitted ? 'submitted' : 'waiting'}`}>{r?.exempt ? 'Exempt' : submitted ? submitted.capacity === 'capacity' && !work.length ? 'No enterprise capacity' : 'Submitted' : r?.expected ? 'Not submitted' : 'No priorities yet'}</span></header>{submitted?.note && <p className="rollup-context">{submitted.note}</p>}{work.map((e, i) => <section className="rollup-entry" key={e.id || i}><div className="priority-heading"><span className="priority-number">{i + 1}</span><h4>{e.title || 'Untitled priority'}</h4><Status value={e.status} /></div><p className="priority-result">{e.desiredResult || 'Desired result to follow.'}</p><p className="priority-alignment"><span>{typeOf(e) === 'enterprise' ? 'Enterprise' : 'Department'}</span>{commitment(e)}</p><div className="priority-meta"><span>Due {e.due || 'Not set'}</span><span>{(e.tasks || []).filter(t => t.status === 'complete').length} / {(e.tasks || []).length} action items complete</span></div>{e.projectReference && <p>Project or workplan: {e.projectReference}</p>}{!!e.tasks?.length && <details><summary>View action items</summary><ul>{e.tasks.map((t, j) => <li key={t.id || j}><strong>{t.title}</strong><p>{data.positions.find(p => p.id === t.owner)?.title || t.owner} · Due {t.due} · {actionLabel(t.status)}</p></li>)}</ul></details>}{e.support && <p className="priority-support"><strong>Support needed</strong> {e.support}</p>}</section>)}{!work.length && <p className="board-empty-owner">{submitted ? 'No priority commitments recorded for this week.' : 'Their priorities will appear here when submitted.'}</p>}<footer className="rollup-footer">{r?.lastAt ? 'Updated ' + instant(r.lastAt) : r?.firstAt ? 'Submitted ' + instant(r.firstAt) : 'Awaiting an update'}</footer></article>; })}{!rows.length && <Notice>No matching priorities. Try another department or search term.</Notice>}</div>
  </section>;
}

