import { useState } from 'react';
import { Autocomplete, TextField } from '@mui/material';
import { useOperation, useResource, useUnsaved, useWorkspace, monthNow } from './hooks.js';
import { Action, Check, Choices, Field, Help, Notice, Panel, ResourceState } from './ui.jsx';
import { MetricGovernance } from './Positions.jsx';
import KpiPicker from './KpiPicker.jsx';
import { actionKey, reminderPages, audienceLabel } from './reminders.js';
const zones=['America/New_York','America/Chicago','America/Denver','America/Los_Angeles','UTC'];
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export default function ReportingControls({roster}) {
 const {store,canNavigate}=useWorkspace(),[tab,setTab]=useState('access');
 const resource=useResource(async()=>{const [controls,catalog]=await Promise.all([store.reportingControls(),store.kpiCatalog(Math.max(2027,Number(monthNow().slice(0,4))))]);return {...controls,metrics:catalog.metrics};},[store]);
 const [editing,setEditing]=useState(null),[timing,setTiming]=useState(false);
 const reload=async()=>{if(!await resource.reload())throw Error('Saved, but the latest settings could not load. Please reopen this screen.');};
 return <><Choices label="Metric governance" items={[["access","KPI access"],["timing","Timing & alerts"]]} value={tab} onChange={next=>{if(canNavigate())setTab(next);}}/>{tab==='access'?<MetricGovernance roster={roster}/>:<ResourceState resource={resource}>{data=><>
  <h3>Timing & alerts <Help label="Reporting time">Compass uses database timestamps. Deadline rules use their saved timezone, including daylight saving changes. Reminders are checked at login and when the app reconnects; no browser countdown is required.</Help></h3>
  <Panel><h4>Weekly submission timing</h4>{!timing && <Action onClick={()=>{if(canNavigate())setTiming(true);}}>Set future timing</Action>}<Help label="Historical deadlines">New timing applies from the week you choose. Earlier policy versions and already-awarded submission points remain unchanged.</Help>
   <details><summary>Saved timing policies</summary>{data.policies.map(p=><p key={p.effective_week}>From week of {p.effective_week}: {['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'][p.deadline_offset+7]} before, {p.deadline_time.slice(0,5)} · {p.timezone}. Grace: {['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'][p.grace_offset]} {p.grace_time.slice(0,5)}.</p>)}</details>
   <details><summary>Scheduler health</summary><p>{data.scheduler?.active?'Scheduled evaluator enabled':'Scheduled evaluator needs administrator attention'} · Last run: {data.scheduler?.lastRun || 'No run recorded'} · {data.scheduler?.lastStatus || 'No result recorded'}</p></details>
  </Panel>
  {timing && <TimingEditor policies={data.policies} onSaved={async()=>{await reload();setTiming(false);}} onCancel={()=>setTiming(false)}/>}
  <h4>Login reminders <Help label="Recipients and recurrence">Choose people, a leadership team, or everyone. Team reminders follow current membership. Each person acknowledges their own reminder. A completed reminder stays completed for that occurrence; recurring reminders return on their next scheduled date. Month-end dates adjust to the last day of shorter months.</Help></h4>{!editing && <Action primary onClick={()=>{if(canNavigate())setEditing({id:crypto.randomUUID()});}}>Create reminder</Action>}
  {editing && <AlertEditor key={editing.id} alert={editing} roster={roster} metrics={data.metrics} onSaved={async()=>{await reload();setEditing(null);}} onCancel={()=>setEditing(null)}/>}
  {data.alerts.map(alert=><Panel key={alert.id}><h4>{alert.title}</h4>{alert.message && <p style={{whiteSpace:"pre-wrap"}}>{alert.message}</p>}<p>{alert.active?'Active':'Paused'} · {alert.recurrence} · {alert.local_time.slice(0,5)} {alert.timezone}</p><p>{audienceLabel(alert,roster.members)}</p><Action onClick={()=>{if(canNavigate())setEditing(alert);}}>Edit reminder</Action></Panel>)}
 </>}</ResourceState>}</>;
}
function TimingEditor({policies,onSaved,onCancel}) {
 const {store}=useWorkspace(),op=useOperation();
 const [form,setForm]=useState({effective_week:'',timezone:'America/New_York',deadline_offset:-3,deadline_time:'17:00',grace_offset:0,grace_time:'09:00',expectedRevision:0}),[dirty,setDirty]=useState(false);
 const canLeave=useUnsaved(dirty,op.busy),change=(key,value)=>{setForm(f=>({...f,[key]:value}));setDirty(true);};
 return <Panel component="form" className="workspace-form" onSubmit={e=>{e.preventDefault();op.run(async()=>{await store.saveReportingControls({...form,kind:'policy',expectedRevision:form.expectedRevision});setDirty(false);await onSaved();},'Timing saved.');}}><fieldset className="workspace-fieldset workspace-form" disabled={op.busy}><h4>Set future timing</h4><Field required label="Applies from week beginning (Monday)" type="date" inputProps={{min:today()}} value={form.effective_week} onChange={e=>{change('effective_week',e.target.value);change('expectedRevision',policies.find(p=>p.effective_week===e.target.value)?.revision || 0);}}/><Field label="Timezone" value={form.timezone} onChange={e=>change('timezone',e.target.value)}>{zones.map(z=><option key={z}>{z}</option>)}</Field><Field label="Deadline day before the work week" value={form.deadline_offset} onChange={e=>change('deadline_offset',Number(e.target.value))}>{['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'].map((day,i)=><option key={day} value={i-7}>{day} before</option>)}</Field><Field required label="Deadline time" type="time" value={form.deadline_time} onChange={e=>change('deadline_time',e.target.value)}/><Field label="Grace ends on" value={form.grace_offset} onChange={e=>change('grace_offset',Number(e.target.value))}>{['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'].map((day,i)=><option key={day} value={i}>{day} of the work week</option>)}</Field><Field required label="Grace ends at" type="time" value={form.grace_time} onChange={e=>change('grace_time',e.target.value)}/><Notice error={op.failed}>{op.message}</Notice><div className="workspace-actions"><Action primary type="submit" disabled={op.busy}>Save timing</Action><Action disabled={op.busy} onClick={()=>{if(canLeave())onCancel();}}>Cancel</Action></div></fieldset></Panel>;
}
function AlertEditor({alert,roster,metrics,onSaved,onCancel}) {
 const {store}=useWorkspace(),op=useOperation();
 const [form,setForm]=useState({title:'',message:'',audience:'people',recipient_ids:[],destination:'note',page_key:'leadership',action_scope:'all',action_refs:[],metric_id:'',starts_on:today(),local_time:'09:00',timezone:'America/New_York',recurrence:'once',reporting_offset:0,active:true,...alert,ends_on:alert.ends_on || ''}),[dirty,setDirty]=useState(false);
 const canLeave=useUnsaved(dirty,op.busy);
 const change=(key,value)=>{setForm(f=>({...f,[key]:value,...(['audience','recipient_ids'].includes(key)?{action_refs:[]}:{} )}));setDirty(true);};
 const people=roster.members.filter(m=>m.active);
 const needsMetric=['baseline','progress'].includes(form.destination);
 const selectedActions=form.destination==='actions' && form.action_scope==='selected';
 const choices=useResource(()=>selectedActions && (form.audience!=='people' || form.recipient_ids.length)?store.reminderActionChoices({audience:form.audience,recipient_ids:form.recipient_ids}):Promise.resolve([]),[store,selectedActions,form.audience,form.recipient_ids.join(',')]);
 const selectedOptions=form.action_refs.map(ref=>choices.data?.find(item=>actionKey(item)===actionKey(ref)) || {...ref,title:'Previously selected item (no longer available)',priorityTitle:'',unavailable:true});
 const invalidSelection=selectedActions && (choices.loading || !!choices.error || !form.action_refs.length || selectedOptions.some(item=>item.unavailable));
 return <Panel component="form" className="workspace-form" onSubmit={e=>{e.preventDefault();op.run(async()=>{
  await store.saveReportingControls({...form,kind:'alert',expectedRevision:alert.revision || 0,metric_id:needsMetric?form.metric_id:null,page_key:form.destination==='page'?(form.page_key || 'leadership'):null,action_scope:form.destination==='actions'?form.action_scope:'all',action_refs:selectedActions?form.action_refs:[]});
  setDirty(false);await onSaved();
 },'Reminder saved.');}}><fieldset className="workspace-fieldset workspace-form" disabled={op.busy}>
 <h4>{alert.revision?'Edit reminder':'New reminder'}</h4>
 <Field required label="Reminder title" inputProps={{maxLength:250}} value={form.title} onChange={e=>change('title',e.target.value)}/>
 <Field label="Message (optional)" multiline inputProps={{maxLength:4000}} value={form.message} onChange={e=>change('message',e.target.value)}/>
 <Field label="Recipients" value={form.audience} onChange={e=>change('audience',e.target.value)}><option value="people">Choose people</option><option value="elt">ELT</option><option value="olt">OLT</option><option value="everyone">Everyone</option></Field>
 {form.audience==='people' && <Autocomplete disabled={op.busy} multiple options={people} value={people.filter(p=>form.recipient_ids.includes(p.userId))} getOptionLabel={p=>[p.displayName || p.email,p.positionTitle].filter(Boolean).join(' · ')} isOptionEqualToValue={(a,b)=>a.userId===b.userId} onChange={(_,selected)=>change('recipient_ids',selected.map(p=>p.userId))} renderInput={params=><TextField {...params} label="People" required={!form.recipient_ids.length}/>}/>}
 <Field label="Open when clicked" value={form.destination} onChange={e=>change('destination',e.target.value)}><option value="note">Message only</option><option value="page">A Compass screen</option><option value="progress">Record KPI progress</option><option value="baseline">Set a KPI baseline</option><option value="actions">My action items</option></Field>
 {form.destination==='page' && <Field label="Compass screen" value={form.page_key || 'leadership'} onChange={e=>change('page_key',e.target.value)}>{reminderPages.map(([value,label])=><option key={value} value={value}>{label}</option>)}</Field>}
 {needsMetric && <KpiPicker metrics={metrics} value={form.metric_id} onChange={id=>change('metric_id',id)}/>}
 {form.destination==='actions' && <Field label="Action items to show" value={form.action_scope} onChange={e=>change('action_scope',e.target.value)}><option value="all">Each recipient’s action items</option><option value="selected">Choose specific action items</option></Field>}
 {selectedActions && <ResourceState resource={choices}>{items=><>
  <Autocomplete disabled={op.busy} multiple options={items} value={selectedOptions} getOptionLabel={item=>[item.title,item.priorityTitle,'Week of '+item.week,item.recipientIds?.map(id=>{const person=people.find(p=>p.userId===id);return person?.displayName || person?.email;}).filter(Boolean).join(', ')].filter(Boolean).join(' · ')} isOptionEqualToValue={(a,b)=>actionKey(a)===actionKey(b)} onChange={(_,selected)=>change('action_refs',selected.map(({userId,week,priorityId,taskId})=>({userId,week,priorityId,taskId})))} renderInput={params=><TextField {...params} label="Find action items for these recipients" required={!form.action_refs.length}/>}/>
  {!items.length && <Notice>No submitted action items are available for these recipients.</Notice>}
  {selectedOptions.some(item=>item.unavailable) && <Notice error>Remove unavailable items before saving.</Notice>}
  <Help label="Selected action items">Only items belonging to or assigned to these recipients appear. Each person sees only their own relevant items. Changing recipients clears the selection.</Help>
 </>}</ResourceState>}
 <div className="planning-columns"><Field required label="First reminder date" type="date" value={form.starts_on} onChange={e=>change('starts_on',e.target.value)}/><Field required label="Available from" type="time" value={form.local_time.slice(0,5)} onChange={e=>change('local_time',e.target.value)}/><Field label="Repeat" value={form.recurrence} onChange={e=>change('recurrence',e.target.value)}>{[['once','Once'],['weekly','Weekly'],['monthly','Monthly'],['quarterly','Every three months'],['yearly','Yearly']].map(([value,label])=><option key={value} value={value}>{label}</option>)}</Field><Field label="Timezone" value={form.timezone} onChange={e=>change('timezone',e.target.value)}>{zones.map(z=><option key={z}>{z}</option>)}</Field><Field label="Stop after (optional)" type="date" value={form.ends_on} onChange={e=>change('ends_on',e.target.value)}/>{form.destination==='progress' && <Field label="Reporting period" value={form.reporting_offset} onChange={e=>change('reporting_offset',Number(e.target.value))}><option value="0">Month of reminder</option><option value="-1">Previous month</option><option value="-3">Three months before reminder</option></Field>}</div>
 <Check label="Active reminder" checked={form.active} onChange={value=>change('active',value)}/>
 <Help label="Reminder access">A reminder does not grant access to a screen or KPI. Opening a link leaves the reminder available until the recipient dismisses it or saves the requested KPI update.</Help>
 <Notice error={op.failed}>{op.message}</Notice><div className="workspace-actions"><Action primary type="submit" disabled={op.busy || (form.audience==='people'&&!form.recipient_ids.length) || (needsMetric&&!form.metric_id) || invalidSelection}>Save reminder</Action><Action disabled={op.busy} onClick={()=>{if(canLeave())onCancel();}}>Cancel</Action></div>
 </fieldset></Panel>;
}
