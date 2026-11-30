import { useState } from 'react';
import { Dialog, DialogContent, DialogTitle, Drawer, IconButton } from '@mui/material';
import { useOperation, useResource, useUnsaved, useWorkspace, monthNow } from './hooks.js';
import { Action, Field, Hero, Notice, ResourceState, Help, statusLabels } from './ui.jsx';
import { KpiDetails, MeasureRow } from './KpiScorecards.jsx';
import KpiPicker from './KpiPicker.jsx';
import MustGetDones from './MustGetDones.jsx';
import { metricReading, scorecardMetrics } from '../features/scorecards/scorecardGroups.js';
import { groupStatus } from '../features/scorecards/rollups.js';

export default function EltWorkspace({kind='leadership'}) {
  const personal=kind==='olt', label=personal?'OLT':'ELT';
  const { store, canNavigate = () => true } = useWorkspace();
  const [month, setMonth] = useState(monthNow), [dialog, setDialog] = useState(null), [selected, setSelected] = useState('');
  const [dropTarget, setDropTarget] = useState('');
  const resource = useResource(async () => {
    const [scorecard, board] = await Promise.all([store.scorecards(month), personal ? store.oltWorkspace(month+'-01') : store.eltWorkspace(month+'-01')]);
    return { ...scorecard, ...board };
  }, [store, month, personal]);
  const op = useOperation();
  const edit = resource.data?.canEdit && store.workspaceSession?.()?.allowWrites !== false;
  const save = async payload => {
    await (personal ? store.saveOltWorkspace(payload) : store.saveEltWorkspace(payload));
    if (!await resource.reload()) throw new Error('Saved, but the workspace could not reload. Please try again.');
  };
  const addMetric = (workspaceId, metricId) => op.run(() => save({action:'addMetric',workspaceId,metricId}), 'KPI added. Its shared result history is unchanged.', {focus:false});
  return <ResourceState resource={resource}>{data => {
    const allMetrics = scorecardMetrics(data, month), metrics = allMetrics.filter(m=>m.planned);
    const metric = allMetrics.find(m=>m.id===selected);
    const quarterStart = month.slice(0,4)+'-'+String(Math.floor((Number(month.slice(5))-1)/3)*3+1).padStart(2,'0');
    return <>
      <Hero title={label} aside={<div className="workspace-actions"><Field label="Results through" type="month" value={month} onChange={e=>{if(e.target.value && canNavigate()){setMonth(e.target.value);setSelected('');}}}/>{edit && <IconButton className="elt-add" aria-label="Create workspace" title="Create workspace" onClick={()=>setDialog({type:'workspace'})}>+</IconButton>}</div>}>{personal?'Your priorities, connected to results.':'Our focus, connected to results.'}</Hero>
      {store.commitments && <MustGetDones month={month} metrics={allMetrics} onOpenMetric={setSelected}/>}
      {personal && !data.workspaces.length && <p>Create a workspace to organize your priorities and KPIs.</p>}
      <section className="elt-theme"><div><p className="eyebrow">Quarterly theme · {data.quarterLabel}</p><h3>{data.theme?.title || 'What matters most right now?'}</h3></div>{edit && <Action onClick={()=>setDialog({type:'theme',title:data.theme?.title || '',revision:data.theme?.revision || 0})}>{data.theme?.title ? 'Edit theme' : 'Set theme'}</Action>}</section>
      <Notice error={op.failed}>{op.message}</Notice>
      {edit && <Help label="Organize workspaces">Drag a KPI by its grip to include it in another workspace. Its result history stays shared. You can also use Add to workspace.</Help>}
      <div className="cards annual elt-workspaces">{data.workspaces.map(workspace=>{
        const items=workspace.metricIds.map(id=>metrics.find(m=>m.id===id)).filter(Boolean).map(m=>metricReading(m,data.observations || [],month));
        const status=groupStatus(items);
        return <article key={workspace.id} className={'card elt-workspace'+(dropTarget===workspace.id?' drop-target':'')} onDragOver={event=>{if(edit && !op.busy && event.dataTransfer.types.includes('application/compass-kpi')){event.preventDefault();event.dataTransfer.dropEffect='copy';setDropTarget(workspace.id);}}} onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget))setDropTarget('');}} onDrop={event=>{event.preventDefault();setDropTarget('');const id=event.dataTransfer.getData('application/compass-kpi');if(edit && !op.busy && metrics.some(m=>m.id===id))addMetric(workspace.id,id);}}>
        <header className="elt-workspace-heading"><WorkspaceTitle workspace={workspace} editable={edit} onSave={save}/>{edit && <IconButton aria-label={'Add KPI to '+workspace.title} onClick={()=>setDialog({type:'metric',workspaceId:workspace.id,title:workspace.title})}>+</IconButton>}</header>
        <p className={'scorecard-status '+status} title="Reflects the most urgent nested KPI signal. Unreported KPIs keep the workspace awaiting assessment unless another KPI needs attention."><span className="dot"/>{statusLabels[status]} · {items.length} KPIs</p>
        <div className="metrics">{workspace.metricIds.map(id=>metrics.find(m=>m.id===id)).filter(Boolean).map(m=>{
          const item=metricReading(m,data.observations || [],month);
          return <div className="elt-kpi" key={m.id}>
            <div className="elt-kpi-row">{edit && <IconButton className="kpi-drag-handle" aria-label={'Drag '+m.name} title="Drag to another workspace" draggable={!op.busy} onDragStart={event=>{event.dataTransfer.setData('application/compass-kpi',m.id);event.dataTransfer.effectAllowed='copy';const preview=document.createElement('div');preview.className='kpi-drag-preview';preview.textContent=m.name;document.body.appendChild(preview);event.dataTransfer.setDragImage(preview,18,18);window.setTimeout(()=>preview.remove(),0);}} onDragEnd={()=>setDropTarget('')}>⠿</IconButton>}<MeasureRow item={{...item,series:item.series.filter(p=>p.period>=quarterStart)}} select={()=>setSelected(m.id)}/></div>
            {edit && <div className="elt-kpi-actions"><Action className="elt-copy" onClick={()=>setDialog({type:'copy',metricId:m.id,title:m.name,sourceId:workspace.id})}>Add to workspace</Action><IconButton disabled={op.busy} aria-label={'Remove '+m.name+' from '+workspace.title} title="Remove from this workspace only" onClick={()=>op.run(()=>save({action:'removeMetric',workspaceId:workspace.id,metricId:m.id}),'KPI removed from this workspace.',{focus:false})}>×</IconButton></div>}
          </div>;
        })}{!workspace.metricIds.some(id=>metrics.some(m=>m.id===id)) && <p className="elt-empty">{edit ? 'Add a KPI or drop one here.' : 'No KPIs for this period yet.'}</p>}</div>
      </article>;})}</div>
      <Drawer anchor="right" open={!!metric} onClose={()=>setSelected('')} PaperProps={{className:'scorecard-drawer react-workspace',sx:{width:{xs:'100%',sm:660},minHeight:0,maxWidth:'100%',background:'var(--hdc-canvas)',color:'var(--hdc-indigo)'}}}><div className="drawer-body"><IconButton aria-label="Close KPI details" onClick={()=>setSelected('')}>×</IconButton>{metric && <><h2>{metric.name}</h2><KpiDetails metric={metric} observations={data.observations || []} month={month} showOwnership workContributions={data.workContributions || []} relationships={data.relationships || []} allMetrics={allMetrics}/></>}</div></Drawer>
      {dialog && <WorkspaceDialog key={dialog.type+(dialog.workspaceId || '')} dialog={dialog} data={data} metrics={metrics} onClose={()=>setDialog(null)} onSave={save}/>}
    </>;
  }}</ResourceState>;
}

function WorkspaceTitle({workspace,editable,onSave}) {
  const [editing,setEditing]=useState(false), [title,setTitle]=useState(workspace.title), [revision,setRevision]=useState(workspace.revision);
  const op=useOperation(), canLeave=useUnsaved(editing && title!==workspace.title,op.busy);
  if(!editing)return <h3>{editable ? <button className="elt-title-button" title="Click to edit workspace title" onClick={()=>{setTitle(workspace.title);setRevision(workspace.revision);setEditing(true);}}>{workspace.title}<span aria-hidden="true"> ✎</span></button> : workspace.title}</h3>;
  return <form className="workspace-form elt-title-editor" onSubmit={e=>{e.preventDefault();op.run(async()=>{await onSave({action:'rename',workspaceId:workspace.id,title,expectedRevision:revision});setEditing(false);},'Workspace renamed.',{focus:false});}} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();if(canLeave())setEditing(false);}}}>
    <Field autoFocus required label="Workspace title" inputProps={{maxLength:250}} value={title} disabled={op.busy} onChange={e=>setTitle(e.target.value)}/><div className="workspace-actions"><Action primary type="submit" disabled={op.busy || !title.trim()}>Save</Action><Action disabled={op.busy} onClick={()=>{if(canLeave())setEditing(false);}}>Cancel</Action></div><Notice error={op.failed}>{op.message}</Notice>
  </form>;
}

function WorkspaceDialog({dialog,data,metrics,onClose,onSave}) {
  const [title,setTitle]=useState(dialog.type==='theme'?dialog.title:''), [metricId,setMetricId]=useState(''), [workspaceId,setWorkspaceId]=useState(''), [dirty,setDirty]=useState(false);
  const op=useOperation(), canLeave=useUnsaved(dirty,op.busy);
  const close=()=>{if(canLeave())onClose();};
  const submit=event=>{event.preventDefault();op.run(async()=>{
    const payload=dialog.type==='workspace'?{action:'create',id:requestId,title}:dialog.type==='theme'?{action:'theme',quarterStart:data.quarterStart,title,expectedRevision:dialog.revision}:{action:'addMetric',workspaceId:dialog.workspaceId || workspaceId,metricId:dialog.metricId || metricId};
    await onSave(payload);setDirty(false);onClose();
  },'Saved to Compass.',{focus:false});};
  const [requestId]=useState(()=>crypto.randomUUID());
  return <Dialog open PaperProps={{className:"react-workspace workspace-dialog"}} onClose={close} fullWidth maxWidth="sm" aria-labelledby="elt-dialog-title"><DialogTitle id="elt-dialog-title">{{workspace:'New workspace',theme:'Quarterly theme',metric:'Add a KPI',copy:'Add to another workspace'}[dialog.type]}</DialogTitle><DialogContent><form onSubmit={submit} className="workspace-form">
    {['workspace','theme'].includes(dialog.type) ? <Field autoFocus required label={dialog.type==='theme'?'Theme':'Workspace title'} inputProps={{maxLength:250}} value={title} onChange={e=>{setTitle(e.target.value);setDirty(true);}}/> : dialog.type==='metric' ? <KpiPicker metrics={metrics.filter(m=>!data.workspaces.find(w=>w.id===dialog.workspaceId)?.metricIds.includes(m.id))} value={metricId} onChange={id=>{setMetricId(id);setDirty(true);}}/> : <><p>{dialog.title}</p><Field required label="Workspace" value={workspaceId} onChange={e=>{setWorkspaceId(e.target.value);setDirty(true);}}><option value="">Choose a workspace</option>{data.workspaces.filter(w=>!w.metricIds.includes(dialog.metricId)).map(w=><option key={w.id} value={w.id}>{w.title}</option>)}</Field></>}
    <Notice error={op.failed}>{op.message}</Notice><div className="workspace-actions"><Action primary type="submit" disabled={op.busy || (['workspace','theme'].includes(dialog.type)?!title.trim():dialog.type==='metric'?!metricId:!workspaceId)}>{op.busy?'Saving…':dialog.type==='workspace'?'Create workspace':'Save'}</Action><Action disabled={op.busy} onClick={close}>Cancel</Action></div>
  </form></DialogContent></Dialog>;
}
