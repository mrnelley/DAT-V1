import { useEffect, useState } from 'react';
import { Dialog, DialogTitle, DialogContent } from '@mui/material';
import { useOperation, useResource, useUnsaved, useWorkspace, instant } from './hooks.js';
import { Action, Check, Field, Notice, ResourceState } from './ui.jsx';

export default function MustGetDones({ month, metrics, onOpenMetric, table=false, theme }) {
 const {store}=useWorkspace(), resource=useResource(()=>store.commitments(month+'-01'),[store,month]);
 useEffect(()=>{if(!table)return;const timer=setInterval(()=>{if(document.visibilityState!=='hidden')resource.reload();},15000);return()=>clearInterval(timer);},[table,resource.reload]);
 const op=useOperation(),[editing,setEditing]=useState(null),[creating,setCreating]=useState(false);
 const year=month.slice(0,4),quarter='Q'+Math.ceil(Number(month.slice(5,7))/3),quarterStart=year+'-'+String((Math.ceil(Number(month.slice(5,7))/3)-1)*3+1).padStart(2,'0')+'-01';
 const editable=resource.data?.canEdit && store.workspaceSession?.()?.allowWrites!==false;
 const save=async payload=>{await store.saveCommitment(payload);if(!await resource.reload())throw new Error('Saved, but the latest commitments could not reload. Refresh before editing again.');};
 return <ResourceState resource={resource}>{data=><section className="must-get-dones" aria-labelledby="must-get-dones-title">
  <header className="commitments-heading"><div><p className="eyebrow">{year} must get dones</p><h2 id="must-get-dones-title">{table?`${quarter}, ${year} Must Get Dones — ${theme || 'No quarterly theme set'}`:year==='2026' && quarter==='Q4'?'Bringing it Home in Q4':quarter+' must get dones'}</h2></div><strong aria-live="polite">{data.items.filter(i=>i.completed).length} / {data.items.length} complete</strong></header>
  {editable && <Action onClick={()=>setCreating(true)}>Add must get done</Action>}{!data.items.length && <Notice>No commitments for {quarter} {year} yet.</Notice>}
  <Notice error={op.failed}>{op.message}</Notice>
  {table ? <div className="agenda-table-wrap agenda-commitments"><table><thead><tr>{['Priority','Goal','Current Status','Owner','Support'].map(h=><th key={h} scope="col">{h}</th>)}</tr></thead>{data.items.map(item=><tbody key={item.id}><tr data-commitment={item.id} className={item.completed?'is-complete':''}><td><strong>{item.title}</strong></td><td className="preserve-lines" data-label="Goal">{item.goal}</td><td data-label="Current status"><strong>{item.completed?'Complete':'Open'}</strong><p className="preserve-lines">{item.standing || 'No standing note.'}</p>{editable && <><Action onClick={()=>setEditing(item)} disabled={op.busy}>Edit standing</Action><Action disabled={op.busy} onClick={()=>op.run(()=>save({id:item.id,expectedRevision:item.revision,action:'complete',completed:!item.completed}),'Commitment updated.',{focus:false})}>{item.completed?'Reopen':'Mark complete'}</Action></>}</td><td data-label="Owner">{item.owner}</td><td data-label="Support">{item.support}</td></tr>
   {item.metricIds.length>0 && <tr className="agenda-linked-row"><td colSpan={5}><div role="group" aria-label={`Linked KPIs for ${item.title}`}>
    <strong>Linked KPIs</strong><div className="commitment-links">{item.metricIds.map(id=><Action key={id} onClick={()=>onOpenMetric(id)}>{metrics.find(m=>m.id===id)?.name || 'View linked KPI'}</Action>)}</div>
   </div></td></tr>}
  </tbody>)}</table></div> : <>
  {[...new Set(data.items.map(i=>i.category))].map(category=><section key={category} className="commitment-group"><h3>{category}</h3>{data.items.filter(i=>i.category===category).map(item=><article key={item.id} className={'commitment-item'+(item.completed?' is-complete':'')} data-commitment={item.id}>
   <div><h4>{item.title}</h4><p>{item.goal}</p><p className="commitment-ownership"><strong>Owner:</strong> {item.owner}{item.support && <><br/><strong>Support:</strong> {item.support}</>}</p></div>
   <div><strong>Current standing</strong><p className="preserve-lines">{item.standing || 'No standing note.'}</p>{item.standing!==item.sourceStanding && <details><summary>Standing at launch</summary><p className="preserve-lines">{item.sourceStanding}</p></details>}{editable && <Action onClick={()=>setEditing(item)} disabled={op.busy}>Edit standing</Action>}</div>
   <div className="commitment-controls"><span className={'commitment-state '+(item.completed?'complete':'open')}>{item.completed?'Complete':'Open'}</span>{item.completedAt && <small>Completed {instant(item.completedAt)}</small>}
    {editable && <div className="workspace-actions" role="group" aria-label={'Completion for '+item.title}><Action primary={!item.completed} aria-pressed={!item.completed} disabled={op.busy || !item.completed} onClick={()=>op.run(()=>save({id:item.id,expectedRevision:item.revision,action:'complete',completed:false}),'Commitment reopened.',{focus:false})}>Reopen</Action><Action primary={item.completed} aria-pressed={item.completed} disabled={op.busy || item.completed} onClick={()=>op.run(()=>save({id:item.id,expectedRevision:item.revision,action:'complete',completed:true}),'Commitment marked complete.',{focus:false})}>Mark complete</Action></div>}
    <div className="commitment-links">{item.metricIds.map(id=><Action key={id} onClick={()=>onOpenMetric(id)}>{metrics.find(m=>m.id===id)?.name || 'View linked KPI'}</Action>)}</div>
   </div>
  </article>)}</section>)}
  </>}
  {creating && <CommitmentEditor quarterStart={quarterStart} metrics={metrics} save={save} close={()=>setCreating(false)}/>}
  {editing && <StandingEditor key={editing.id} item={editing} save={save} close={()=>setEditing(null)}/>}
 </section>}</ResourceState>;
}
function StandingEditor({item,save,close}) {
 const [standing,setStanding]=useState(item.standing),[dirty,setDirty]=useState(false),op=useOperation();
 const canLeave=useUnsaved(dirty,op.busy),dismiss=()=>{if(canLeave())close();};
 return <Dialog open onClose={dismiss} fullWidth maxWidth="sm" PaperProps={{className:'react-workspace workspace-dialog'}} aria-labelledby="standing-title"><DialogTitle id="standing-title">{item.title}</DialogTitle><DialogContent><form className="workspace-form" onSubmit={e=>{e.preventDefault();op.run(async()=>{await save({id:item.id,expectedRevision:item.revision,action:'standing',standing});setDirty(false);close();},'Standing updated.',{focus:false});}}><Field autoFocus multiline label="Current standing" value={standing} inputProps={{maxLength:6000}} onChange={e=>{setStanding(e.target.value);setDirty(true);}}/><Notice error={op.failed}>{op.message}</Notice><div className="workspace-actions"><Action primary type="submit" disabled={op.busy}>Save standing</Action><Action disabled={op.busy} onClick={dismiss}>Cancel</Action></div></form></DialogContent></Dialog>;
}

function CommitmentEditor({quarterStart,metrics,save,close}) {
 const [form,setForm]=useState(()=>({id:'commitment-'+crypto.randomUUID(),action:'create',quarterStart,category:'Quarterly priorities',title:'',goal:'',owner:'',support:'',metricIds:[]})),[dirty,setDirty]=useState(false),op=useOperation(),canLeave=useUnsaved(dirty,op.busy);
 const change=(key,value)=>{setForm(f=>({...f,[key]:value}));setDirty(true);},dismiss=()=>{if(canLeave())close();};
 return <Dialog open onClose={dismiss} fullWidth maxWidth="sm" PaperProps={{className:'react-workspace workspace-dialog'}}><DialogTitle>Add must get done</DialogTitle><DialogContent><form className="workspace-form" onSubmit={e=>{e.preventDefault();op.run(async()=>{await save(form);setDirty(false);close();},'Quarterly commitment created.',{focus:false});}}>{[['title','Must get done'],['category','Category'],['goal','Goal'],['owner','Owner'],['support','Support']].map(([key,label])=><Field key={key} label={label} required={['title','category','owner'].includes(key)} multiline={key==='goal'} value={form[key]} onChange={e=>change(key,e.target.value)}/>)}<details><summary>Link KPIs ({form.metricIds.length})</summary>{metrics.filter(m=>m.planned).map(m=><Check key={m.id} label={m.name} checked={form.metricIds.includes(m.id)} onChange={yes=>change('metricIds',yes?[...form.metricIds,m.id]:form.metricIds.filter(id=>id!==m.id))}/>)}</details><Notice error={op.failed}>{op.message}</Notice><div className="workspace-actions"><Action primary type="submit" disabled={op.busy}>Create commitment</Action><Action onClick={dismiss} disabled={op.busy}>Cancel</Action></div></form></DialogContent></Dialog>;
}
