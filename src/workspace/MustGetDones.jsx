import { useState } from 'react';
import { Dialog, DialogTitle, DialogContent } from '@mui/material';
import { useOperation, useResource, useUnsaved, useWorkspace, instant } from './hooks.js';
import { Action, Field, Notice, ResourceState } from './ui.jsx';

export default function MustGetDones({ month, metrics, onOpenMetric }) {
 const {store}=useWorkspace(), resource=useResource(()=>store.commitments(month+'-01'),[store,month]);
 const op=useOperation(),[editing,setEditing]=useState(null);
 const editable=resource.data?.canEdit && store.workspaceSession?.()?.allowWrites!==false;
 const save=async payload=>{await store.saveCommitment(payload);if(!await resource.reload())throw new Error('Saved, but the latest commitments could not reload. Refresh before editing again.');};
 return <ResourceState resource={resource}>{data=>data.items.length>0 && <section className="must-get-dones" aria-labelledby="must-get-dones-title">
  <header className="commitments-heading"><div><p className="eyebrow">2026 must get dones</p><h2 id="must-get-dones-title">Bringing it Home in Q4</h2></div><strong aria-live="polite">{data.items.filter(i=>i.completed).length} / {data.items.length} complete</strong></header>
  <Notice error={op.failed}>{op.message}</Notice>
  {[...new Set(data.items.map(i=>i.category))].map(category=><section key={category} className="commitment-group"><h3>{category}</h3>{data.items.filter(i=>i.category===category).map(item=><article key={item.id} className={'commitment-item'+(item.completed?' is-complete':'')} data-commitment={item.id}>
   <div><h4>{item.title}</h4><p>{item.goal}</p><p className="commitment-ownership"><strong>Owner:</strong> {item.owner}{item.support && <><br/><strong>Support:</strong> {item.support}</>}</p></div>
   <div><strong>Current standing</strong><p className="preserve-lines">{item.standing || 'No standing note.'}</p>{item.standing!==item.sourceStanding && <details><summary>Standing at launch</summary><p className="preserve-lines">{item.sourceStanding}</p></details>}{editable && <Action onClick={()=>setEditing(item)} disabled={op.busy}>Edit standing</Action>}</div>
   <div className="commitment-controls"><span className={'commitment-state '+(item.completed?'complete':'open')}>{item.completed?'Complete':'Open'}</span>{item.completedAt && <small>Completed {instant(item.completedAt)}</small>}
    {editable && <div className="workspace-actions" role="group" aria-label={'Completion for '+item.title}><Action primary={!item.completed} aria-pressed={!item.completed} disabled={op.busy || !item.completed} onClick={()=>op.run(()=>save({id:item.id,expectedRevision:item.revision,action:'complete',completed:false}),'Commitment reopened.',{focus:false})}>Reopen</Action><Action primary={item.completed} aria-pressed={item.completed} disabled={op.busy || item.completed} onClick={()=>op.run(()=>save({id:item.id,expectedRevision:item.revision,action:'complete',completed:true}),'Commitment marked complete.',{focus:false})}>Mark complete</Action></div>}
    <div className="commitment-links">{item.metricIds.map(id=><Action key={id} onClick={()=>onOpenMetric(id)}>{metrics.find(m=>m.id===id)?.name || 'View linked KPI'}</Action>)}</div>
   </div>
  </article>)}</section>)}
  {editing && <StandingEditor key={editing.id} item={editing} save={save} close={()=>setEditing(null)}/>}
 </section>}</ResourceState>;
}
function StandingEditor({item,save,close}) {
 const [standing,setStanding]=useState(item.standing),[dirty,setDirty]=useState(false),op=useOperation();
 const canLeave=useUnsaved(dirty,op.busy),dismiss=()=>{if(canLeave())close();};
 return <Dialog open onClose={dismiss} fullWidth maxWidth="sm" PaperProps={{className:'react-workspace workspace-dialog'}} aria-labelledby="standing-title"><DialogTitle id="standing-title">{item.title}</DialogTitle><DialogContent><form className="workspace-form" onSubmit={e=>{e.preventDefault();op.run(async()=>{await save({id:item.id,expectedRevision:item.revision,action:'standing',standing});setDirty(false);close();},'Standing updated.',{focus:false});}}><Field autoFocus multiline label="Current standing" value={standing} inputProps={{maxLength:6000}} onChange={e=>{setStanding(e.target.value);setDirty(true);}}/><Notice error={op.failed}>{op.message}</Notice><div className="workspace-actions"><Action primary type="submit" disabled={op.busy}>Save standing</Action><Action disabled={op.busy} onClick={dismiss}>Cancel</Action></div></form></DialogContent></Dialog>;
}
