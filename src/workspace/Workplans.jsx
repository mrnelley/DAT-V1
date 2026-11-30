import { useState } from 'react';
import { Dialog, DialogTitle, DialogContent, Drawer, IconButton } from '@mui/material';
import { useOperation, useResource, useUnsaved, useWorkspace } from './hooks.js';
import { Action, Check, Field, Hero, Notice, ResourceState } from './ui.jsx';
import { scorecardMetrics } from '../features/scorecards/scorecardGroups.js';
import { KpiDetails } from './KpiScorecards.jsx';

export default function Workplans() {
 const {store,canNavigate=()=>true}=useWorkspace();
 const [year,setYear]=useState(2027),[department,setDepartment]=useState(''),[search,setSearch]=useState(''),[editing,setEditing]=useState(null),[selected,setSelected]=useState('');
 const resource=useResource(async()=>{const [plans,scorecards]=await Promise.all([store.workplans(year),store.scorecards(year+'-12')]);return {...scorecards,...plans};},[store,year]);
 const save=async payload=>{await store.saveWorkplan(payload);if(!await resource.reload())throw new Error('Saved, but the workplan could not reload. Refresh before editing again.');};
 return <><Hero title="Department workplans" aside={<Field label="Plan year" type="number" value={year} inputProps={{min:2026,max:2100}} onChange={e=>{const n=Number(e.target.value);if(n>=2026 && n<=2100 && canNavigate()){setYear(n);setSelected('');}}}/>}>Objectives, tactics, and the work that moves them forward.</Hero><ResourceState resource={resource}>{data=>{
  const metrics=scorecardMetrics(data,year+'-12'),metric=metrics.find(m=>m.id===selected);
  const shown=data.tactics.filter(t=>(!department || t.department===department) && [t.title,t.objectiveTitle,t.content.ownerText,t.content.collaboratorText,...t.kpis.map(k=>k.sourceLabel)].join(' ').toLowerCase().includes(search.toLowerCase()));
  const groups=[...new Set(shown.map(t=>t.department+'|'+(t.objectiveId || 'unassigned')))];
  return <><div className="workplan-filters"><Field label="Department" value={department} onChange={e=>setDepartment(e.target.value)}><option value="">All departments</option>{[...new Set(data.tactics.map(t=>t.department))].sort().map(d=><option key={d}>{d}</option>)}</Field><Field type="search" label="Find an objective, tactic, owner or KPI" value={search} onChange={e=>setSearch(e.target.value)}/></div>
   <p>{shown.length} tactics · {year}</p>
   {groups.map(group=>{const rows=shown.filter(t=>t.department+'|'+(t.objectiveId || 'unassigned')===group),first=rows[0];return <section key={group} className="workplan-objective"><p className="eyebrow">{first.department}</p><h3>{first.objectiveTitle || 'Objective not supplied'}</h3>{first.objectiveContent?.sourceDescriptions?.map((d,i)=><p key={i}>{d}</p>)}
    {rows.map(t=><details key={t.id} className="workplan-tactic" data-tactic={t.id}><summary><span>{t.content.navigationCaption || t.title}</span><span>{t.status || 'Status not supplied'}</span></summary><div className="workplan-tactic-body"><h4>Tactic</h4><p className="preserve-lines">{t.title}</p><p><strong>Owner:</strong> {t.content.ownerText || 'Not supplied'}{t.content.collaboratorText && <><br/><strong>Collaborators:</strong> {t.content.collaboratorText}</>}</p><p><strong>Start:</strong> {t.content.startText || 'Not supplied'} · <strong>End:</strong> {t.content.endText || 'Not supplied'}</p>
    {t.kpis.length ? <div className="workplan-kpis">{t.kpis.map(k=><section key={k.id}><strong>{k.sourceLabel}</strong><p>Annual goal: {k.annualGoalText || 'Not supplied'}</p><div className="workspace-actions">{k.existingMetricIds.map(id=><Action key={id} onClick={()=>setSelected(id)}>{metrics.find(m=>m.id===id)?.name || 'View KPI'}</Action>)}</div></section>)}</div> : <p><strong>Annual goal:</strong> {t.content.annualGoalText || 'Not supplied'}</p>}
    <div className="workplan-milestones">{Object.entries(t.content.milestones).map(([q,text])=><section key={q}><h4>{q}{t.completedMilestones.includes(q)?' · Complete':''}</h4><p className="preserve-lines">{text || 'No milestone supplied.'}</p></section>)}</div>
    {t.content.riskExplanation && <p className="preserve-lines"><strong>Source standing / risk:</strong> {t.content.riskExplanation}</p>}{t.note && <p className="preserve-lines"><strong>Progress note:</strong> {t.note}</p>}
    {t.canEdit && store.workspaceSession?.()?.allowWrites!==false && <Action onClick={()=>setEditing(t)}>Update tactic progress</Action>}
    </div></details>)}
   </section>})}
   {!shown.length && <Notice>No workplan tactics for this selection.</Notice>}
   <Drawer anchor="right" open={!!metric} onClose={()=>setSelected('')} PaperProps={{className:'scorecard-drawer react-workspace',sx:{width:{xs:'100%',sm:660},maxWidth:'100%'}}}><div className="drawer-body"><IconButton aria-label="Close KPI details" onClick={()=>setSelected('')}>×</IconButton>{metric && <><h2>{metric.name}</h2><KpiDetails metric={metric} observations={data.observations || []} month={year+'-12'} showOwnership workContributions={data.workContributions || []} relationships={data.relationships || []} allMetrics={metrics}/></>}</div></Drawer>
   {editing && <ProgressEditor key={editing.id} tactic={editing} save={save} close={()=>setEditing(null)}/>}
  </>;
 }}</ResourceState></>;
}
function ProgressEditor({tactic,save,close}) {
 const [status,setStatus]=useState(tactic.status || 'Not Started'),[note,setNote]=useState(tactic.note),[completed,setCompleted]=useState(tactic.completedMilestones),[dirty,setDirty]=useState(false),op=useOperation();
 const canLeave=useUnsaved(dirty,op.busy),dismiss=()=>{if(canLeave())close();};
 return <Dialog open onClose={dismiss} fullWidth maxWidth="sm" PaperProps={{className:'react-workspace workspace-dialog'}} aria-labelledby="workplan-progress-title"><DialogTitle id="workplan-progress-title">Update tactic progress</DialogTitle><DialogContent><form className="workspace-form" onSubmit={e=>{e.preventDefault();op.run(async()=>{await save({id:tactic.id,expectedRevision:tactic.revision,status,note,completedMilestones:completed});setDirty(false);close();},'Tactic progress saved.',{focus:false});}}><p>{tactic.content.navigationCaption}</p><Field label="Status" value={status} onChange={e=>{setStatus(e.target.value);setDirty(true);}}>{['Not Started','On track','At risk','Behind','Complete'].map(s=><option key={s}>{s}</option>)}</Field><Field multiline label="Progress note" value={note} inputProps={{maxLength:6000}} onChange={e=>{setNote(e.target.value);setDirty(true);}}/><fieldset><legend>Completed quarterly milestones</legend>{Object.entries(tactic.content.milestones).filter(([,text])=>text.trim()).map(([q])=><Check key={q} label={q+' complete'} checked={completed.includes(q)} onChange={checked=>{setCompleted(checked?[...completed,q]:completed.filter(c=>c!==q));setDirty(true);}}/>)}</fieldset><Notice error={op.failed}>{op.message}</Notice><div className="workspace-actions"><Action primary type="submit" disabled={op.busy}>Save progress</Action><Action disabled={op.busy} onClick={dismiss}>Cancel</Action></div></form></DialogContent></Dialog>;
}
