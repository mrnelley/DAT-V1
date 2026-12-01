import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Drawer, IconButton, SvgIcon } from '@mui/material';
import { WorkspaceContext, useOperation, useResource, useUnsaved, useWorkspace, visible } from './hooks.js';
import { Action, Choices, Field, Help, Notice, Panel, ResourceState } from './ui.jsx';
import { MetricForm } from './MetricEntry.jsx';
import { metricForMonth } from '../features/scorecards/kpiMethods.js';
import { reminderActions, reminderPages, reminderPage, actionKey } from './reminders.js';
import { formatKpi } from '../features/scorecards/kpiProgress.js';
const NotificationsNoneIcon=()=> <SvgIcon><path d="M5 17h14l-2-3V9a5 5 0 0 0-10 0v5zm5 3h4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></SvgIcon>;

export default function NeedsAttention() {
 const workspace=useWorkspace(),{store}=workspace;
 const panelGuards=useRef(new Set());
 const registerGuard=useCallback(guard=>{panelGuards.current.add(guard);const unregister=workspace.registerGuard?.(guard);return()=>{panelGuards.current.delete(guard);unregister?.();};},[workspace.registerGuard]);
 const canNavigate=useCallback(()=>[...panelGuards.current].every(guard=>guard()),[]);
 const resource=useResource(()=>store.attention(),[store]);
 const [open,setOpen]=useState(false),[tab,setTab]=useState('alerts'),[selected,setSelected]=useState(null),[action,setAction]=useState(null),[actionSearch,setActionSearch]=useState(''),[includeDone,setIncludeDone]=useState(false);
 const shown=useRef(false),op=useOperation();
 useEffect(()=>{if(resource.data && !shown.current){shown.current=true;if(resource.data.alerts.length)setOpen(true);}},[resource.data]);
 useEffect(()=>{const showActions=event=>{if(canNavigate()){setOpen(true);setTab('actions');setSelected(null);setActionSearch(event.detail?.title || '');}};window.addEventListener('compass-open-actions',showActions);return()=>window.removeEventListener('compass-open-actions',showActions);},[canNavigate]);
 const complete=async alert=>{await store.completeAlert({id:alert.id,occurrenceOn:alert.occurrenceOn});await resource.reload();setSelected(null);};
 const openReminder=alert=>{
  if(alert.destination==='page'){if(workspace.navigate(reminderPage(alert.pageKey))!==false)setOpen(false);return;}
  if(canNavigate()){setAction(null);setActionSearch('');setIncludeDone(false);setSelected(alert);if(alert.destination==='actions')setTab('actions');}
 };
 const close=()=>{if(canNavigate()){setOpen(false);setSelected(null);setAction(null);}};
 const readOnly=store.workspaceSession?.()?.allowWrites===false;
 return <><IconButton aria-label="Needs attention" title="Needs attention" onClick={()=>setOpen(true)}><Badge badgeContent={resource.data?.alerts.length || 0} color="error"><NotificationsNoneIcon/></Badge></IconButton>
 <WorkspaceContext.Provider value={{...workspace,registerGuard,canNavigate}}><Drawer anchor="right" open={open} onClose={close} PaperProps={{className:'scorecard-drawer react-workspace',sx:{width:{xs:'100%',sm:560},minHeight:0,maxWidth:'100%',background:'var(--hdc-canvas)'}}}><div className="drawer-top"><h2>Needs attention</h2><IconButton aria-label="Close needs attention" onClick={close}>×</IconButton></div><div className="drawer-body">
 <Choices label="Attention panel" items={[["alerts","Reminders"],["actions","My action items"]]} value={tab} onChange={value=>{if(canNavigate()){setTab(value);setSelected(null);setAction(null);}}}/><Notice error={op.failed}>{op.message}</Notice>
 <ResourceState resource={resource}>{data=>{
 const relevantActions=reminderActions(data.actions,selected);
 const shownActions=relevantActions.filter(a=>(includeDone || !['complete','cancelled'].includes(a.status)) && (a.title+' '+a.priorityTitle+' '+a.week).toLowerCase().includes(actionSearch.toLowerCase()));
 return tab==='alerts' ? selected ? <>
  <Action onClick={()=>{if(canNavigate())setSelected(null);}}>Back to reminders</Action><h3>{selected.title}</h3>
  {selected.message && <p style={{whiteSpace:'pre-wrap'}}>{selected.message}</p>}
  {selected.destination==='baseline'?<BaselineEditor alert={selected} readOnly={readOnly} onSaved={()=>complete(selected)}/>:<ProgressReminder alert={selected} readOnly={readOnly} onSaved={()=>complete(selected)}/>}
 </> : <>{!data.alerts.length && <p>You’re caught up.</p>}{data.alerts.map(alert=>{
  const pageLabel=reminderPages.find(([key])=>key===reminderPage(alert.pageKey))?.[1];
  const pageDenied=alert.destination==='page' && !visible(workspace.access,reminderPage(alert.pageKey));
  return <Panel key={alert.id}><h3>{alert.title}</h3>{alert.message && <p style={{whiteSpace:'pre-wrap'}}>{alert.message}</p>}<p>Available {alert.occurrenceOn}</p>
  {pageDenied && <Notice>This screen is not available with your current access. Contact Compass admin.</Notice>}
  <div className="workspace-actions">
   {alert.destination!=='note' && <Action primary disabled={pageDenied} onClick={()=>openReminder(alert)}>{alert.destination==='baseline'?'Set baseline':alert.destination==='progress'?'Record progress':alert.destination==='page'?'Open '+pageLabel:alert.actionScope==='selected'?'Review selected action items':'Open my action items'}</Action>}
   <Action primary={alert.destination==='note'} disabled={op.busy || readOnly} onClick={()=>op.run(()=>complete(alert),'Reminder dismissed.',{focus:false})}>{alert.destination==='note'?'Acknowledge':'Dismiss reminder'}</Action>
  </div></Panel>;
 })}</> : <>
  {selected?.destination==='actions' && <Panel><strong>{selected.title}</strong>{selected.message && <p style={{whiteSpace:'pre-wrap'}}>{selected.message}</p>}<div className="workspace-actions"><Action disabled={readOnly || op.busy} onClick={()=>op.run(()=>complete(selected),'Reminder dismissed.',{focus:false})}>Done reviewing</Action><Action onClick={()=>{if(canNavigate()){setSelected(null);setAction(null);setActionSearch('');}}}>Show all my action items</Action></div></Panel>}
  <Field type="search" label="Find an action item or priority" value={actionSearch} onChange={e=>{if(canNavigate())setActionSearch(e.target.value);}}/><Action aria-pressed={includeDone} onClick={()=>{if(canNavigate())setIncludeDone(v=>!v);}}>{includeDone?'Hide completed items':'Show completed items'}</Action>
  {shownActions.map(a=><Panel key={actionKey(a)}><h3>{a.title}</h3><p>{a.priorityTitle} · Week of {a.week}</p>{action && actionKey(action)===actionKey(a) ? <ActionEditor key={actionKey(a)} action={action} onCancel={()=>setAction(null)} onSaved={async()=>{setAction(null);await resource.reload();window.dispatchEvent(new Event('compass-action-updated'));}}/> : <><p>Status: {a.status.replaceAll('_',' ')}</p>{a.note && <p>{a.note}</p>}<Action disabled={readOnly} onClick={()=>{if(canNavigate())setAction(a);}}>Update progress</Action></>}</Panel>)}
  {!shownActions.length && <p>{relevantActions.length?'No action items match these filters. Try showing completed items or clearing your search.':selected?.actionScope==='selected'?'These selected items are no longer available to you. Contact Compass admin if you still need to act on this reminder.':'No submitted action items are assigned to you yet.'}</p>}
 </>;
 }}</ResourceState></div></Drawer></WorkspaceContext.Provider></>;
}

function ActionEditor({action,onSaved,onCancel}) {
 const {store}=useWorkspace(),op=useOperation(),[status,setStatus]=useState(action.status),[note,setNote]=useState(action.note || ''),[dirty,setDirty]=useState(false);
 const canLeave=useUnsaved(dirty,op.busy);
 return <form className="workspace-form" onSubmit={e=>{e.preventDefault();op.run(async()=>{await store.saveActionProgress({...action,status,note});setDirty(false);await onSaved();},'Action progress saved.',{focus:false});}}><fieldset className="workspace-fieldset workspace-form" disabled={op.busy}><Field label="Status" value={status} onChange={e=>{setStatus(e.target.value);setDirty(true);}}>{[['open','Open'],['in_progress','In progress'],['complete','Complete'],['blocked','Stuck'],['cancelled','Cancelled']].map(([value,label])=><option key={value} value={value}>{label}</option>)}</Field><Field label="Progress or decision note" multiline inputProps={{maxLength:2000}} value={note} onChange={e=>{setNote(e.target.value);setDirty(true);}}/><Notice error={op.failed}>{op.message}</Notice><div className="workspace-actions"><Action primary type="submit" disabled={op.busy}>Save progress</Action><Action disabled={op.busy} onClick={()=>{if(canLeave())onCancel();}}>Cancel</Action></div></fieldset></form>;
}
function ProgressReminder({alert,readOnly,onSaved}) {
 const {store}=useWorkspace();
 const resource=useResource(()=>store.context(),[store]);
 return <ResourceState resource={resource}>{context=>{
  const metric=context.metricDefinitions.map(m=>metricForMonth(m,alert.reportingMonth)).find(m=>m.id===alert.metricId);
  const departments=context.metricPermissions?.filter(p=>p.metricId===alert.metricId && p.canWrite).map(p=>p.department) || context.writableDepartments || [];
  if(readOnly || !departments.length)return <Notice>Reporting access is required. Contact Compass admin.</Notice>;
  const department=metric?.ownerDepartments?.find(d=>departments.includes(d)) || departments[0];
  const lastDate=new Date(Date.UTC(Number(alert.reportingMonth.slice(0,4)),Number(alert.reportingMonth.slice(5)),0)).toISOString().slice(0,10);
  return <><p>{metric?.name} · {alert.reportingMonth}</p><MetricForm access={context} allowedMetricIds={[alert.metricId]} scorecard={{formId:'reminder-progress-form',month:alert.reportingMonth,date:alert.reportingMonth===new Date().toISOString().slice(0,7)?new Date().toISOString().slice(0,10):lastDate,lastDate,department,departments}} onSaved={async()=>{await onSaved();return true;}}/></>;
 }}</ResourceState>;
}
function BaselineEditor({alert,readOnly,onSaved}) {
 const {store}=useWorkspace();
 const resource=useResource(async()=>{const [baseline,catalog]=await Promise.all([store.baselineContext(alert.metricId),store.kpiCatalog(Number(alert.reportingMonth.slice(0,4)))]);return {...baseline,metric:catalog.metrics.find(m=>m.id===alert.metricId)};},[store,alert.metricId]);
 return <ResourceState resource={resource}>{data=><BaselineForm key={alert.id} data={data} alert={alert} readOnly={readOnly} onSaved={onSaved}/>}</ResourceState>;
}
function BaselineForm({data,alert,readOnly,onSaved}) {
 const {store}=useWorkspace(),op=useOperation(),[date,setDate]=useState(alert.occurrenceOn),[value,setValue]=useState(''),[note,setNote]=useState(''),[dirty,setDirty]=useState(false),[expectedRevision,setExpectedRevision]=useState(data.baselines.find(b=>b.effective_on===alert.occurrenceOn)?.revision || 0);
 useUnsaved(dirty,op.busy);
 return <form className="workspace-form" onSubmit={e=>{e.preventDefault();op.run(async()=>{await store.saveBaseline({metricId:alert.metricId,date,value:Number(value),note,expectedRevision});setDirty(false);await onSaved();},'Baseline saved.',{focus:false});}}><fieldset className="workspace-fieldset workspace-form" disabled={op.busy || readOnly || !data.canWrite}><h4>{data.metric?.name}</h4><Help label="Baseline">A baseline is a dated starting reference. It does not change the target or rewrite measurement rules. Earlier baselines remain in history.</Help>{!data.canWrite && <Notice>Reporting access is required. Contact Compass admin.</Notice>}<Field required label="Baseline date" type="date" value={date} onChange={e=>{setDate(e.target.value);setExpectedRevision(data.baselines.find(b=>b.effective_on===e.target.value)?.revision || 0);setDirty(true);}}/><Field required label={'Baseline ('+(data.metric?.unit || 'value')+')'} type="number" inputProps={{step:'any'}} value={value} onChange={e=>{setValue(e.target.value);setDirty(true);}}/><Field label="Context (optional)" multiline inputProps={{maxLength:2000}} value={note} onChange={e=>{setNote(e.target.value);setDirty(true);}}/>{data.baselines.map(b=><p key={b.effective_on}>{b.effective_on}: {formatKpi(b.value,data.metric?.unit)}</p>)}<Notice error={op.failed}>{op.message}</Notice><Action primary type="submit" disabled={op.busy || readOnly || !data.canWrite}>Save baseline</Action></fieldset></form>;
}
