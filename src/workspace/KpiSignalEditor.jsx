import {useState} from 'react';
import {useWorkspace,useOperation,useUnsaved} from './hooks.js';
import {Field,Action,Notice} from './ui.jsx';
import {latestSignal,signalOptions} from '../features/scorecards/kpiSignals.js';
export default function KpiSignalEditor({metric,date,onSaved,onCancel}) {
 const {store}=useWorkspace(),op=useOperation(),prior=latestSignal(metric,date);
 const [status,setStatus]=useState(prior?.status || 'pending'),[note,setNote]=useState(''),[dirty,setDirty]=useState(false),[id]=useState(()=>crypto.randomUUID()),[committed,setCommitted]=useState(false);
 useUnsaved(dirty,op.busy);
 const refresh=async()=>{if(await onSaved()===false)throw Error('Saved, but the KPI could not refresh. Try again.');};
 return <form id="kpi-signal-form" className="workspace-form" onSubmit={e=>{e.preventDefault();op.run(async()=>{if(!committed){await store.saveKpiSignal({id,metricId:metric.id,observedOn:date,status,note});setDirty(false);setCommitted(true);}await refresh();},'KPI signal saved.');}}><fieldset disabled={op.busy || committed}><Field label="KPI signal" value={status} onChange={e=>{setStatus(e.target.value);setDirty(true);}}>{signalOptions.map(([v,l])=><option key={v} value={v}>{l}</option>)}</Field><Field label="Progress note" required multiline value={note} inputProps={{maxLength:4000}} onChange={e=>{setNote(e.target.value);setDirty(true);}}/><p>As of {date}</p><Action primary type="submit">Save KPI signal</Action><Action onClick={onCancel}>Cancel</Action></fieldset><Notice error={op.failed}>{op.message}</Notice>{committed && <Action onClick={()=>op.run(refresh)}>Refresh KPI</Action>}</form>;
}
