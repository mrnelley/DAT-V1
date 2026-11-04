import { useRef, useState } from 'react';
import { useOperation, useUnsaved, useWorkspace } from './hooks.js';
import { Action, Check, Field, Notice, Panel } from './ui.jsx';
export const accountCaption = member => `${member.positionTitle || 'Needs assignment'} · ${member.email}`;
export default function AdminUsers({ roster, refreshRoster }) {
  const { store, canNavigate } = useWorkspace();
  const [selected, setSelected] = useState(''), [search, setSearch] = useState('');
  const member = roster.members.find(m => m.userId === selected);
  return <><p className="admin-stats">{roster.members.length} accounts · {roster.members.filter(m => m.active).length} active · {roster.departments.length} departments</p><Field id="admin-search" label="Find an account" type="search" value={search} onChange={e => setSearch(e.target.value)} /><ConnectPerson roster={roster} onCreated={async id => { await refreshRoster(); setSelected(id); }} /><Field id="admin-user" label="Account" value={selected} onChange={e => { if (canNavigate()) setSelected(e.target.value); }}><option value="">Choose an account</option>{roster.members.filter(m => m.userId === selected || `${accountCaption(m)} ${(m.departments || []).join(' ')}`.toLowerCase().includes(search.toLowerCase())).map(m => <option key={m.userId} value={m.userId}>{accountCaption(m)}</option>)}</Field>{member && <><MemberEditor key={member.userId + ':' + JSON.stringify(member)} member={member} roster={roster} refreshRoster={refreshRoster} /><AccountActions key={member.userId} member={member} store={store} /></>}</>;
}
function ConnectPerson({ roster, onCreated }) {
  const { store } = useWorkspace(), op = useOperation(), attempt = useRef(null);
  const [email, setEmail] = useState(''), [positions, setPositions] = useState([]), [dirty, setDirty] = useState(false);
  useUnsaved(dirty, op.busy);
  const submit = event => { event.preventDefault(); op.run(async () => {
    if (!positions.length) throw new Error('Select at least one position.');
    const payload = { action: 'create', email, positionIds: positions }, signature = JSON.stringify(payload);
    if (attempt.current?.signature !== signature) attempt.current = { signature, id: crypto.randomUUID() };
    const result = await store.manageUser({ ...payload, requestId: attempt.current.id });
    setDirty(false);
    await onCreated(result.userId);
    attempt.current = null; setEmail(''); setPositions([]);
  }, 'Person connected.'); };
  return <details className="workspace-panel"><summary>Connect a person</summary><form className="workspace-form" id="create-user-form" onSubmit={submit}><fieldset className="workspace-fieldset" disabled={op.busy}><p>Create and configure positions in Positions first. Add a work email when you are ready to connect a person.</p><Field name="email" label="Work email" type="email" required autoComplete="off" inputProps={{ maxLength: 254 }} value={email} onChange={e => { setEmail(e.target.value); setDirty(true); }} /><fieldset><legend>Assigned positions</legend>{roster.positions.map(p => <Check name="positionIds" value={p.id} key={p.id} label={p.title} checked={positions.includes(p.id)} onChange={checked => { setPositions(current => checked ? [...current, p.id] : current.filter(id => id !== p.id)); setDirty(true); }} />)}{!roster.positions.length && <p>Create a position before connecting a person.</p>}</fieldset><p>The person will sign in with Microsoft. No email is sent by this action.</p><Action primary type="submit">Connect person</Action></fieldset><Notice error={op.failed}>{op.message}</Notice></form></details>;
}
function MemberEditor({ member, roster, refreshRoster }) {
  const { store, refreshIdentity } = useWorkspace(), op = useOperation();
  const [form, setForm] = useState(() => ({ userId: member.userId, active: member.active, roles: member.roles, positions: member.positions, primaryPositionId: member.primaryPositionId || member.positions[0] || '', ...Object.fromEntries(['readMetrics', 'writeMetrics', 'readWeekly', 'writeWeekly'].map(key => [key, member[key] === false ? false : null])) }));
  const [dirty, setDirty] = useState(false), [committed, setCommitted] = useState(false);
  useUnsaved(dirty, op.busy);
  const change = (key, value) => { setForm(f => ({ ...f, [key]: value })); setDirty(true); };
  return <Panel component="form" id="admin-form" className="workspace-form" onSubmit={e => { e.preventDefault(); op.run(async () => { await store.saveMember(form); setDirty(false); setCommitted(true); await refreshRoster(); await refreshIdentity(); setCommitted(false); }, 'Access saved.'); }}><fieldset className="workspace-fieldset" disabled={op.busy || committed}><Check label="Account active" name="active" checked={form.active} onChange={checked => change('active', checked)} /><Check label="System Admin" name="roles" value="admin" checked={form.roles.includes('admin')} onChange={checked => change('roles', checked ? [...form.roles.filter(r => r !== 'admin'), 'admin'] : form.roles.filter(r => r !== 'admin'))} /><fieldset><legend>Assigned positions</legend>{roster.positions.map(p => <Check key={p.id} label={p.title} name="positions" value={p.id} checked={form.positions.includes(p.id)} onChange={checked => { const positions = checked ? [...form.positions, p.id] : form.positions.filter(id => id !== p.id); setForm(f => ({ ...f, positions, primaryPositionId: positions.includes(f.primaryPositionId) ? f.primaryPositionId : positions[0] || '' })); setDirty(true); }} />)}</fieldset><Field label="Default position" name="primaryPositionId" value={form.primaryPositionId} onChange={e => change('primaryPositionId', e.target.value)}>{!form.positions.length && <option value="">Unassigned</option>}{roster.positions.filter(p => form.positions.includes(p.id)).map(p => <option key={p.id} value={p.id}>{p.title}</option>)}</Field><fieldset className="workspace-form"><legend>Individual restrictions</legend><p>Position settings supply access. A restriction removes it for this person.</p>{[['readMetrics', 'Read metrics and scorecards'], ['writeMetrics', 'Record metric updates'], ['readWeekly', 'Read weekly accountability'], ['writeWeekly', 'Submit weekly priorities']].map(([key, label]) => <Field key={key} label={label} name={key} value={form[key] === false ? 'false' : ''} onChange={e => change(key, e.target.value === 'false' ? false : null)}><option value="">Follow position</option><option value="false">Deny</option></Field>)}</fieldset><Action primary type="submit">Save access</Action></fieldset><Notice error={op.failed}>{op.message}</Notice></Panel>;
}
function AccountActions({ member, store }) {
  const op = useOperation(), { canNavigate } = useWorkspace();
  const [allowWrites, setAllowWrites] = useState(false);
  useUnsaved(false, op.busy);
  return <><Panel><p>{member.confirmed ? 'Email verified.' : 'Email verification pending.'}</p>{!member.confirmed && <Action id="send-invitation" disabled={op.busy} onClick={() => op.run(() => store.manageUser({ action: 'invite', email: member.email }), 'Invitation sent.')}>Send invitation</Action>}</Panel><Panel><h3>Open this person’s workspace</h3><p>Test their current permissions and navigation without their Microsoft account. Access lasts up to one hour.</p><Check id="workspace-allow-writes" label="Allow saving as this user" checked={allowWrites} onChange={setAllowWrites} disabled={op.busy} /><p>When enabled, saves change real records and are logged under your Admin identity as well.</p><Action primary id="open-workspace" disabled={!member.active || op.busy} onClick={() => { if (canNavigate()) op.run(() => store.startWorkspace(member.userId, allowWrites), 'Workspace opened.'); }}>View as user</Action>{!member.active && <p>Activate this account before opening its workspace.</p>}</Panel><Notice error={op.failed}>{op.message}</Notice></>;
}

