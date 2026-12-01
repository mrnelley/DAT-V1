import { useState } from 'react';
import { Dialog, DialogTitle, DialogContent, Drawer, IconButton } from '@mui/material';
import { useOperation, useResource, useUnsaved, useWorkspace, monthNow } from './hooks.js';
import { Action, Field, Hero, Notice, ResourceState } from './ui.jsx';
import MustGetDones from './MustGetDones.jsx';
import { KpiDetails } from './KpiScorecards.jsx';
import { scorecardMetrics } from '../features/scorecards/scorecardGroups.js';

export default function Quarterly() {
 const {store,canNavigate=()=>true}=useWorkspace();
 const [month,setMonth]=useState(monthNow),[selected,setSelected]=useState(''),[themeOpen,setThemeOpen]=useState(false);
 const resource=useResource(async()=>{const [board,scorecards]=await Promise.all([store.quarterly(month+'-01'),store.scorecards(month)]);return {...scorecards,...board};},[store,month]);
 return <ResourceState resource={resource}>{data=>{
  const metrics=scorecardMetrics(data,month),metric=metrics.find(m=>m.id===selected),edit=data.canEdit && store.workspaceSession?.()?.allowWrites!==false;
  return <><Hero title="Quarterly dashboard" aside={<Field label="Results through" type="month" value={month} onChange={e=>{if(e.target.value && canNavigate()){setMonth(e.target.value);setSelected('');}}}/>}>Quarterly commitments, connected to annual results.</Hero>
   <section className="elt-theme"><div><p className="eyebrow">Quarterly theme · {data.quarterLabel}</p><h3>{data.theme?.title || 'What matters most this quarter?'}</h3></div>{edit && <Action onClick={()=>setThemeOpen(true)}>{data.theme?.title?'Edit theme':'Set theme'}</Action>}</section>
   <MustGetDones month={month} metrics={metrics} onOpenMetric={id=>{if(canNavigate())setSelected(id);}}/>
   <Drawer anchor="right" open={!!metric} onClose={()=>{if(canNavigate())setSelected('');}} PaperProps={{className:'scorecard-drawer react-workspace',sx:{width:{xs:'100%',sm:660},maxWidth:'100%'}}}><div className="drawer-body"><IconButton aria-label="Close KPI details" onClick={()=>{if(canNavigate())setSelected('');}}>×</IconButton>{metric && <><h2>{metric.name}</h2><KpiDetails key={metric.id+month} metric={metric} observations={data.observations || []} month={month} showOwnership workContributions={data.workContributions || []} relationships={data.relationships || []} allMetrics={metrics} reload={resource.reload}/></>}</div></Drawer>
   {themeOpen && <ThemeEditor data={data} close={()=>setThemeOpen(false)} reload={resource.reload}/>}
  </>;
 }}</ResourceState>;
}
function ThemeEditor({data,close,reload}) {
 const {store}=useWorkspace(),[title,setTitle]=useState(data.theme?.title || ''),[dirty,setDirty]=useState(false),op=useOperation(),canLeave=useUnsaved(dirty,op.busy);
 const dismiss=()=>{if(canLeave())close();};
 return <Dialog open onClose={dismiss} fullWidth maxWidth="sm" PaperProps={{className:'react-workspace workspace-dialog'}}><DialogTitle>Theme · {data.quarterLabel}</DialogTitle><DialogContent><form className="workspace-form" onSubmit={e=>{e.preventDefault();op.run(async()=>{await store.saveQuarterly({quarterStart:data.quarterStart,title,expectedRevision:data.theme?.revision || 0});setDirty(false);if(!await reload())throw Error('Theme saved. Refresh to see the update.');close();},'Quarterly theme saved.',{focus:false});}}><Field autoFocus label="Quarterly theme" required value={title} onChange={e=>{setTitle(e.target.value);setDirty(true);}}/><Notice error={op.failed}>{op.message}</Notice><div className="workspace-actions"><Action type="submit" primary disabled={op.busy}>Save theme</Action><Action onClick={dismiss} disabled={op.busy}>Cancel</Action></div></form></DialogContent></Dialog>;
}
