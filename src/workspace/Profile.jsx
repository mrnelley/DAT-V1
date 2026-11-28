import { useState } from 'react';
import { useOperation, useResource, useUnsaved, useWorkspace, roleLabels, addDays } from './hooks.js';
import { Action, Choices, Field, Hero, Notice, Panel, ResourceState } from './ui.jsx';
import { ProfileAvatar } from './WorkspaceApp.jsx';
export async function photoFromFile(file) {
  if (!file || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) throw new Error('Choose a JPG, PNG or WebP image under 10 MB.');
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 320;
    const ctx = canvas.getContext('2d'), side = Math.min(bitmap.width, bitmap.height);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 320, 320);
    ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 320, 320);
    const photo = canvas.toDataURL('image/jpeg', 0.8);
    if (photo.length > 180000) throw new Error('Choose a smaller photo.');
    return photo;
  } finally { bitmap.close(); }
}
export default function Profile() {
  const { store } = useWorkspace();
  const resource = useResource(() => store.myWorkspace(), [store]);
  return <ResourceState resource={resource}>{data => <Workspace data={data} />}</ResourceState>;
}
function Workspace({ data }) {
  const { store, navigate, refreshIdentity } = useWorkspace(), { access } = data;
  const [section, setSection] = useState('dashboard'), [profile, setProfile] = useState(data.profile), [form, setForm] = useState(data.profile), [dirty, setDirty] = useState(false);
  const operation = useOperation({ target: '#profile-form' }), canLeave = useUnsaved(dirty, operation.busy);
  const record = data.weekly?.records.find(r => (r.userId || r.positionId) === (access.userId || access.positionId)), priorities = (record?.draft || record?.submitted)?.entries || [], tasks = priorities.flatMap(p => (p.tasks || []).map(t => ({ ...t, priority: p.title })));
  const change = key => event => { setForm(f => ({ ...f, [key]: event.target.value })); setDirty(true); };
  return <><Hero title={access.positionTitle}>{profile.displayName}</Hero><Choices label="My workspace" attribute="workspace-section" items={[["dashboard", "Working dashboard"], ["profile", "Profile"]]} value={section} onChange={next => { if (canLeave()) { setSection(next); setForm(profile); setDirty(false); } }} />
    {section === 'profile' ? <Panel component="form" id="profile-form" className="workspace-form" onSubmit={event => { event.preventDefault(); operation.run(async () => { const saved = await store.saveProfile({ displayName: form.displayName, bio: form.bio, photo: form.photo, expectedRevision: profile.revision }); setProfile(p => ({ ...p, ...saved })); setForm(p => ({ ...p, ...saved })); setDirty(false); await refreshIdentity(); }, 'Profile saved.'); }}>
      <h3>My profile</h3><ProfileAvatar photo={form.photo} name={form.displayName} /><Field label="Profile photo" name="photoFile" type="file" disabled={operation.busy} inputProps={{ accept: 'image/jpeg,image/png,image/webp' }} onChange={event => { const file = event.target.files[0]; if (file) operation.run(async () => { const photo = await photoFromFile(file); setForm(f => ({ ...f, photo })); setDirty(true); }, 'Photo ready to save.', { focus: false, pending: 'Preparing photo…' }); }} /><Action disabled={operation.busy} onClick={() => { setForm(f => ({ ...f, photo: null })); setDirty(true); }}>Remove photo</Action><Field label="Display name" name="displayName" required inputProps={{ maxLength: 150 }} value={form.displayName} onChange={change('displayName')} disabled={operation.busy} /><p>{profile.email}</p><Field label="About my work" name="bio" multiline inputProps={{ maxLength: 1000 }} value={form.bio || ''} onChange={change('bio')} disabled={operation.busy} /><p><strong>{access.positionTitle}</strong><br />{(access.roles || []).map(r => roleLabels[r] || r).join(' · ')}</p><Action primary type="submit" disabled={operation.busy}>Save profile</Action><Notice error={operation.failed}>{operation.message}</Notice>
    </Panel> : <><div className="workspace-grid"><Panel><h3>My weekly priorities</h3>{access.weekly ? <><p>{record?.firstAt ? 'Submitted' : 'Not yet submitted'} · Week of {data.weekly.week}</p>{priorities.map((p, i) => <section className="workspace-priority" key={p.id || i}><h4>{p.title}</h4><p>{p.desiredResult}</p><p>Due {p.due} · {p.status}</p></section>)}{!priorities.length && <p>No priorities entered for this week.</p>}{access.features?.weekly !== false && <Action onClick={() => navigate('weekly')}>Open weekly accountability</Action>}</> : <p>Weekly submission is not assigned to this position.</p>}</Panel><Panel><h3>My action items</h3>{tasks.map((t, i) => <p key={t.id || i}><strong>{t.title}</strong><br />{t.priority} · {t.status.replaceAll('_', ' ')} · Due {t.due}</p>)}{!tasks.length && <p>No action items in your current weekly priorities.</p>}{access.metrics && access.features?.metrics !== false && <Action onClick={() => navigate('metrics')}>Record progress</Action>}</Panel></div>{access.weekly && <Panel><h3>This week’s deadlines</h3><div className="deadline-calendar">{Array.from({ length: 7 }, (_, i) => addDays(data.weekly.week, i)).map(date => <article key={date}><h4><time dateTime={date}>{new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(date + 'T12:00:00Z'))}</time></h4>{[...priorities, ...tasks].filter(t => t.due === date).map((t, i) => <p key={t.id || i}>{t.title}</p>)}</article>)}</div></Panel>}<Panel><h3>Property locations</h3><div className="property-locations">{data.properties.map(p => { const address = [p.street, p.city, p.state, p.postal_code].filter(Boolean).join(', ') || p.location; return <article key={p.id || p.name}><h4>{p.name}</h4><p>{address}</p>{p.population && <p>{p.population}</p>}<a href={'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(address)} target="_blank" rel="noopener noreferrer">View in Google Maps<span className="sr-only"> for {p.name} (opens a new tab)</span></a></article>; })}{!data.properties.length && <p>No properties assigned.</p>}</div></Panel></>}
  </>;
}
