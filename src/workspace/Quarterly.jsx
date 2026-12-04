import { useEffect, useState } from 'react';
import { Dialog, DialogTitle, DialogContent, Drawer, IconButton } from '@mui/material';
import { useOperation, useResource, useUnsaved, useWorkspace, monthNow } from './hooks.js';
import { Action, Field, Hero, Notice, ResourceState } from './ui.jsx';
import MustGetDones from './MustGetDones.jsx';
import { KpiDetails } from './KpiScorecards.jsx';
import { scorecardMetrics } from '../features/scorecards/scorecardGroups.js';

export default function Quarterly({agenda=false,week}) {
 const {store,canNavigate=()=>true}=useWorkspace();
 const [period,setPeriod]=useState(()=>{const now=week?.slice(0,7) || monthNow();return {year:Number(now.slice(0,4)),quarter:Math.ceil(Number(now.slice(5))/3)};}),[selected,setSelected]=useState(''),[themeOpen,setThemeOpen]=useState(false);
 const month=period.year+'-'+String(period.quarter*3).padStart(2,'0'),quarterStart=period.year+'-'+String((period.quarter-1)*3+1).padStart(2,'0')+'-01';
 const choosePeriod=(key,value)=>{if(canNavigate()){setPeriod(p=>({...p,[key]:Number(value)}));setSelected('');setThemeOpen(false);}};
 const resource=useResource(async()=>{const [board,scorecards]=await Promise.all([store.quarterly(quarterStart),store.scorecards(month)]);return {...scorecards,...board};},[store,month,quarterStart]);
 useEffect(()=>{if(!agenda)return;const timer=setInterval(()=>{if(document.visibilityState!=='hidden')resource.reload();},15000);return()=>clearInterval(timer);},[agenda,resource.reload]);
 return <ResourceState resource={resource}>{data=>{
  const metrics=scorecardMetrics(data,month),metric=metrics.find(m=>m.id===selected),edit=!resource.loading && data.canEdit && store.workspaceSession?.()?.allowWrites!==false;
  return <>{!agenda && <Hero title="Quarterly dashboard" aside={<div className="quarter-picker"><Field label="Quarter" value={period.quarter} onChange={e=>choosePeriod('quarter',e.target.value)}>{[1,2,3,4].map(q=><option key={q} value={q}>Q{q}</option>)}</Field><Field label="Year" value={period.year} onChange={e=>choosePeriod('year',e.target.value)}>{Array.from({length:75},(_,i)=>2026+i).map(y=><option key={y} value={y}>{y}</option>)}</Field></div>}/>}
   {(!agenda && data.theme?.title || edit) && <section className="elt-theme"><div>{data.theme?.title ? <><p className="eyebrow">Quarterly theme</p><h3>{data.theme.title}</h3></> : <h3>Quarterly theme</h3>}</div>{edit && <Action onClick={()=>setThemeOpen(true)}>{data.theme?.title?'Edit theme':'Set theme'}</Action>}</section>}
   <MustGetDones table={agenda} theme={data.theme?.title} key={quarterStart} month={quarterStart.slice(0,7)} metrics={metrics} onOpenMetric={id=>{if(!resource.loading && canNavigate())setSelected(id);}}/>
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
