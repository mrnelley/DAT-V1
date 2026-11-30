import { useState } from 'react';
import { useOperation, useResource, useUnsaved, useWorkspace } from './hooks.js';
import { Action, Field, Notice, ResourceState } from './ui.jsx';

export default function QuickBaseline({metric,date,onSaved}) {
  const {store}=useWorkspace();
  const resource=useResource(()=>store.baselineContext(metric.id),[store,metric.id,date]);
  return <ResourceState resource={resource}>{data=><BaselineForm metric={metric} date={date} data={data} onSaved={onSaved}/>}</ResourceState>;
}

function BaselineForm({metric,date,data,onSaved}) {
  const {store}=useWorkspace(),op=useOperation({target:'#quick-baseline-form'});
  // Keep the revision paired with the loaded value while the user is editing.
  const [prior]=useState(()=>data.baselines.find(b=>b.effective_on===date));
  const [value,setValue]=useState(prior?.value ?? ''),[note,setNote]=useState(prior?.note || '');
  const [dirty,setDirty]=useState(false),[committed,setCommitted]=useState(false);
  useUnsaved(dirty,op.busy);
  const refresh=async()=>{if(!await onSaved())throw Error('Baseline saved, but the scorecard could not refresh. Try refreshing again.');};
  return <form id="quick-baseline-form" className="workspace-form" onSubmit={e=>{
    e.preventDefault();
    if(committed || !data.canWrite)return;
    if(value==='' || !Number.isFinite(Number(value))){op.reject('Enter a numeric baseline.');return;}
    op.run(async()=>{
      await store.saveBaseline({metricId:metric.id,date,value:Number(value),note,expectedRevision:prior?.revision || 0});
      setDirty(false);setCommitted(true);await refresh();
    },'Baseline saved.',{focus:false});
  }}>
    <p>Starting reference for {date}. Progress updates are recorded separately.</p>
    {prior && <p>A baseline already exists for this date. Saving updates it and retains its history.</p>}
    {!data.canWrite && <Notice>Reporting access is required for this KPI.</Notice>}
    <fieldset className="workspace-fieldset workspace-form" disabled={op.busy || committed || !data.canWrite}>
      <Field name="baselineValue" label={'Baseline ('+(metric.unit || 'value')+')'} type="number" required inputProps={{step:'any','data-entry-start':true}} value={value} onChange={e=>{setValue(e.target.value);setDirty(true);}}/>
      <Field name="baselineNote" label="Note (optional)" multiline inputProps={{maxLength:2000}} value={note} onChange={e=>{setNote(e.target.value);setDirty(true);}}/>
      <Action primary type="submit">{op.busy ? 'Saving…' : 'Save baseline'}</Action>
    </fieldset>
    <Notice error={op.failed}>{op.message}</Notice>
    {committed && <Action disabled={op.busy} onClick={()=>op.run(refresh,'Scorecard refreshed.',{focus:false})}>Refresh scorecard</Action>}
  </form>;
}
