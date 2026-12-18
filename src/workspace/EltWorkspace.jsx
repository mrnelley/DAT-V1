import { useState } from 'react';
import { Dialog, DialogContent, DialogTitle, Drawer, IconButton } from '@mui/material';
import { useOperation, useResource, useUnsaved, useWorkspace, monthNow } from './hooks.js';
import { Action, Field, Hero, Notice, ResourceState, Help, statusLabels } from './ui.jsx';
import { KpiDetails, MeasureRow } from './KpiScorecards.jsx';
import WorkspaceDragHandle from './WorkspaceDragHandle.jsx';
import ConfirmWorkspaceDelete, { TrashButton } from './ConfirmWorkspaceDelete.jsx';
import MustGetDones from './MustGetDones.jsx';
import KpiPicker from './KpiPicker.jsx';
import { metricReading, scorecardMetrics } from '../features/scorecards/scorecardGroups.js';
import { groupStatus } from '../features/scorecards/rollups.js';

export default function EltWorkspace({kind='leadership',embedded=false,reportMonth,onWorkspaceSaved,sharedWorkspaces=[]}) {
  const personal=kind==='olt', label=personal?'OLT':'ELT';
  const { store, canNavigate = () => true } = useWorkspace();
  const [month, setMonth] = useState(reportMonth || monthNow), [dialog, setDialog] = useState(null), [selected, setSelected] = useState('');
  const [dropTarget, setDropTarget] = useState('');
  const resource = useResource(async () => {
    const [scorecard, board] = await Promise.all([store.scorecards(month), personal ? store.oltWorkspace(month+'-01') : store.eltWorkspace(month+'-01')]);
    return { ...scorecard, ...board };
  }, [store, month, personal]);
  const op = useOperation();
  const edit = resource.data?.canEdit && store.workspaceSession?.()?.allowWrites !== false;
  const save = async payload => {
    await (personal ? store.saveOltWorkspace(payload) : store.saveEltWorkspace(payload));
    onWorkspaceSaved?.();
    if (!await resource.reload()) throw new Error('Saved, but the workspace could not reload. Please try again.');
  };
  const addMetric = (workspaceId, metricId) => {if(resource.data?.workspaces.find(w=>w.id===workspaceId)?.metricIds.includes(metricId)){op.setMessage('This KPI is already in that workspace.');return;}return op.run(() => save({action:'addMetric',workspaceId,metricId}), 'KPI added.', {focus:false});};
  return <ResourceState resource={resource}>{data => {
    const allMetrics = scorecardMetrics(data, month), metrics = allMetrics.filter(m=>m.planned);
    const metric = allMetrics.find(m=>m.id===selected);
    const quarterStart = month.slice(0,4)+'-'+String(Math.floor((Number(month.slice(5))-1)/3)*3+1).padStart(2,'0');
    return <>
      {!embedded && <Hero title={label} aside={<div className="workspace-actions"><Field label="Results through" type="month" value={month} onChange={e=>{if(e.target.value && canNavigate()){setMonth(e.target.value);setSelected('');}}}/></div>}/>}
      {!embedded && store.commitments && <MustGetDones month={month} metrics={allMetrics} onOpenMetric={setSelected}/>}
      {!embedded && <section className="elt-theme"><div><p className="eyebrow">Quarterly theme · {data.quarterLabel}</p><h3>{data.theme?.title || 'What matters most right now?'}</h3></div>{edit && <Action onClick={()=>setDialog({type:'theme',title:data.theme?.title || '',revision:data.theme?.revision || 0})}>{data.theme?.title ? 'Edit theme' : 'Set theme'}</Action>}</section>}
      <Notice error={op.failed}>{op.message}</Notice>
      <header className="elt-workspaces-heading"><h3 id="elt-workspaces-title">{embedded?'My workspaces':'Workspaces'}</h3>{edit && <IconButton className="elt-add" aria-label="Create workspace" title="Create workspace" disabled={op.busy} onClick={()=>{if(canNavigate())setDialog({type:'workspace'});}}>+</IconButton>}</header>
      {edit && <Help label="Organize workspaces">Drag a KPI by its grip to include it in another workspace. Its result history stays shared. You can also use Add to workspace.</Help>}
      <div className="cards annual elt-workspaces" aria-labelledby="elt-workspaces-title">{data.workspaces.map(workspace=>{
        const items=workspace.metricIds.map(id=>metrics.find(m=>m.id===id)).filter(Boolean).map(m=>metricReading(m,data.observations || [],month));
        const status=groupStatus(items);
        return <article key={workspace.id} data-workspace-id={workspace.id} className={'card elt-workspace'+(dropTarget===workspace.id?' drop-target':'')}>
        <header className="elt-workspace-heading"><WorkspaceTitle workspace={workspace} editable={edit} onSave={save}/>{edit && <div className="workspace-actions"><IconButton aria-label={'Add KPI to '+workspace.title} onClick={()=>setDialog({type:'metric',workspaceId:workspace.id,title:workspace.title})}>+</IconButton><TrashButton disabled={op.busy} label={'Delete '+workspace.title+' workspace'} onClick={()=>{if(canNavigate())setDialog({type:'delete',workspaceId:workspace.id,title:workspace.title,revision:workspace.revision,summary:[workspace.title,...items.map(i=>i.metric.name)].join('\n')});}}/></div>}</header>
        <p className={'scorecard-status '+status} title="Reflects the most urgent nested KPI signal. Open a KPI to complete missing results, targets or reporting setup."><span className="dot"/>{statusLabels[status]} · {items.length} KPIs</p>
        <div className="metrics">{workspace.metricIds.map(id=>metrics.find(m=>m.id===id)).filter(Boolean).map(m=>{
          const item=metricReading(m,data.observations || [],month);
          return <div className="elt-kpi" key={m.id}>
            <div className="elt-kpi-row">{edit && <WorkspaceDragHandle metric={m} sourceId={workspace.id} disabled={op.busy} onTarget={setDropTarget} onDrop={addMetric} onChoose={()=>setDialog({type:'copy',metricId:m.id,title:m.name,sourceId:workspace.id})}/>}<MeasureRow item={{...item,series:item.series.filter(p=>p.period>=quarterStart)}} select={()=>setSelected(m.id)}/></div>
            {edit && <div className="elt-kpi-actions"><Action className="elt-copy" onClick={()=>setDialog({type:'copy',metricId:m.id,title:m.name,sourceId:workspace.id})}>Add to workspace</Action><TrashButton disabled={op.busy} label={'Remove '+m.name+' from '+workspace.title} onClick={()=>{if(canNavigate())setDialog({type:'removeMetric',workspaceId:workspace.id,metricId:m.id,title:m.name,summary:workspace.title+'\n'+m.name});}}/></div>}
          </div>;
        })}{!workspace.metricIds.some(id=>metrics.some(m=>m.id===id)) && <p className="elt-empty">{edit ? 'Add a KPI or drop one here.' : 'No KPIs for this period yet.'}</p>}</div>
      </article>;})}</div>
      <Drawer anchor="right" open={!!metric} onClose={()=>{if(canNavigate())setSelected('');}} PaperProps={{className:'scorecard-drawer react-workspace',sx:{width:{xs:'100%',sm:660},minHeight:0,maxWidth:'100%',background:'var(--hdc-canvas)',color:'var(--hdc-indigo)'}}}><div className="drawer-body"><IconButton aria-label="Close KPI details" onClick={()=>{if(canNavigate())setSelected('');}}>×</IconButton>{metric && <><h2>{metric.name}</h2><KpiDetails key={metric.id+month} metric={metric} observations={data.observations || []} month={month} showOwnership workContributions={data.workContributions || []} relationships={data.relationships || []} allMetrics={allMetrics} reload={resource.reload}/></>}</div></Drawer>
      {!data.workspaces.length && <p className="elt-empty">{edit ? 'No workspaces yet. Use + beside Workspaces to create one, then add its KPIs.' : 'No workspaces for this period yet.'}</p>}
      {!!sharedWorkspaces?.length && <details className="workspace-panel shared-workspaces">
        <summary>Shared workspaces</summary>
        {sharedWorkspaces.map(shared=><section key={shared.id}>
          <h4>{shared.title}</h4>
          <div className="workspace-actions">{shared.metricIds.map(id=>{
            const kpi=allMetrics.find(m=>m.id===id);
            return <span key={id} className="workplan-kpi-link">
              <Action onClick={()=>{if(canNavigate())setSelected(id);}}>{kpi?.name || 'View KPI'}</Action>
              {edit && kpi && data.workspaces.some(w=>!w.metricIds.includes(id)) &&
                <Action aria-label={'Add '+kpi.name+' to workspace'} onClick={()=>{if(canNavigate())setDialog({type:'copy',metricId:id,title:kpi.name});}}>Add to workspace</Action>}
            </span>;
          })}</div>
        </section>)}
      </details>}
      {dialog && ['delete','removeMetric'].includes(dialog.type) ? <ConfirmWorkspaceDelete title={dialog.title} summary={dialog.summary} metricOnly={dialog.type==='removeMetric'} onClose={()=>setDialog(null)} onConfirm={()=>save({action:dialog.type,workspaceId:dialog.workspaceId,metricId:dialog.metricId,expectedRevision:dialog.revision})}/> : dialog && <WorkspaceDialog key={dialog.type+(dialog.workspaceId || '')} dialog={dialog} data={data} metrics={metrics} onClose={()=>setDialog(null)} onSave={save}/>}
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
