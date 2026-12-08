import {useState} from 'react';
import {useWorkspace,useOperation,useUnsaved} from './hooks.js';
import {Action,Field,Notice} from './ui.jsx';
import {signalOptions} from '../features/scorecards/kpiSignals.js';
export default function DomainSignals({data,reload}) {
 const {canNavigate}=useWorkspace(),[selected,setSelected]=useState('');
 const domains=(data.domainSignals || []).filter(d=>d.canManage),domain=domains.find(d=>d.name===selected);
 return <><p>Domains normally reflect their nested KPI signals. Any head of a represented department can override the domain without changing individual KPIs.</p><Field label="Scorecard domain" value={selected} onChange={e=>{if(canNavigate())setSelected(e.target.value);}}><option value="">Choose a domain</option>{domains.map(d=><option key={d.name}>{d.name}</option>)}</Field>{domain && <DomainEditor key={domain.name+data.year+domain.latestId} domain={domain} year={data.year} reload={reload}/>} {!domains.length && <Notice>No domains are available to your departments for this year.</Notice>}</>;
}
function DomainEditor({domain,year,reload}) {
 const {store,canNavigate}=useWorkspace(),op=useOperation(),[id]=useState(()=>crypto.randomUUID()),[status,setStatus]=useState(()=>domain.signals?.at(-1)?.status || 'auto'),[note,setNote]=useState(''),[dirty,setDirty]=useState(false),[saved,setSaved]=useState(false);
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const [date,setDate]=useState(year===Number(today.slice(0,4))?today:year+'-12-31');
 const readonly=store.workspaceSession?.()?.allowWrites===false || date>today;
 useUnsaved(dirty,op.busy);
 const refresh=async()=>{if(!await reload())throw Error('Saved, but domain signals could not refresh. Try again.');};
 return <form className="workspace-form" onSubmit={e=>{e.preventDefault();op.run(async()=>{if(!saved){await store.saveDomainSignal({id,domain:domain.name,year,observedOn:date,status:status==='auto'?null:status,note,expectedId:domain.latestId});setSaved(true);setDirty(false);}await refresh();},'Domain signal saved.');}}><fieldset disabled={readonly || op.busy || saved}><Field label="Domain signal" value={status} onChange={e=>{setStatus(e.target.value);setDirty(true);}}><option value="auto">Use calculated signal</option>{signalOptions.map(([v,l])=><option key={v} value={v}>{l}</option>)}</Field><Field label="Effective date" type="date" required inputProps={{min:year+'-01-01',max:year===Number(today.slice(0,4))?today:year+'-12-31'}} value={date} onChange={e=>{setDate(e.target.value);setDirty(true);}}/><Field label="Reason" multiline required inputProps={{maxLength:4000}} value={note} onChange={e=>{setNote(e.target.value);setDirty(true);}}/><Action primary type="submit">Save domain signal</Action></fieldset><Notice error={op.failed}>{op.message}</Notice>{op.failed && !saved && <Action onClick={()=>{if(canNavigate())op.run(refresh);}}>Reload domain</Action>}{saved && <Action onClick={()=>op.run(refresh)}>Refresh domains</Action>}</form>;
}
