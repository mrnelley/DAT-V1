import KpiSignalEditor from './KpiSignalEditor.jsx';
import { useState, useEffect } from 'react';
import { assessmentNeeds } from '../features/scorecards/kpiAssessment.js';
import { useResource, useWorkspace, monthNow } from './hooks.js';
import { Action, Notice } from './ui.jsx';
import { focusContent } from './focus.js';
import { MetricForm } from './MetricEntry.jsx';
import AnnualTargetForm from './AnnualTargetForm.jsx';
import KpiPlanning from './KpiPlanning.jsx';

export default function KpiRepairActions({metric, reading, month, dateRange, reload, reportingAccess, showProgress=true, onEditorChange}) {
  const {store, access, canNavigate=()=>true} = useWorkspace();
  const [editor,setEditor] = useState(null);
  useEffect(()=>{onEditorChange?.(!!editor);return()=>onEditorChange?.(false);},[editor,onEditorChange]);
  const context = useResource(() => reportingAccess ? Promise.resolve(reportingAccess) : store.context ? store.context() : Promise.resolve({}), [store, reportingAccess]);
  const permissions = reportingAccess || context.data;
  const writable = permissions?.metricPermissions?.filter(p=>p.metricId===metric.id && p.canWrite).map(p=>p.department) || [];
  const readOnly = store.workspaceSession?.()?.allowWrites === false;
  const manager = (permissions?.managedMetricIds || access?.managedMetricIds || []).includes(metric.id);
  const canRecord = !readOnly && metric.planned !== false && writable.length>0 && (manager || month===monthNow());
  const canPlan = !readOnly && manager && !!store.kpiCatalog;
  const canTarget = !readOnly && manager && !!store.saveAnnualTarget && metric.planned !== false;
  const needs = assessmentNeeds(metric,reading).filter(need=>showProgress || need.type!=='progress');
  const canSignal=!readOnly && manager && !!store.saveKpiSignal;
  const allowed = {signal:canSignal || (canRecord && showProgress),progress:canRecord && showProgress,target:canTarget,planning:canPlan};
  const open = requested => {const type=requested==='signal' && !canSignal?'progress':requested;if(canNavigate()){setEditor(type);focusContent(type==='signal'?'#kpi-signal-form':type==='progress'?'#scorecard-progress-form':type==='target'?'#annual-target-form':'#kpi-repair-planning',{firstField:type!=='planning'});}};
  const finish = () => {setEditor(null);focusContent('#kpi-repair-'+metric.id);};
  const close = () => {if(canNavigate())finish();};
  const refresh = async () => {const result=await reload();if(!result)return false;await context.reload();return result;};
  const today = new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const lastDate = new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).toISOString().slice(0,10);
  const date = dateRange?.end || (month===monthNow()?today:month>monthNow()?month+'-01':lastDate);
  return <section className="kpi-repair" id={'kpi-repair-'+metric.id} tabIndex={-1} aria-label="Complete KPI details">
    {!!needs.length && <><h4>Needed for {month.slice(0,4)} reporting</h4><ul className="kpi-repair-needs">{needs.map(need=><li key={need.type}><span>{need.label}</span>{allowed[need.type] ? <Action onClick={()=>open(need.type)}>{need.action}</Action> : <small>{readOnly ? 'Viewing only. Enable saving in Admin to make changes.' : need.type==='progress' ? (!manager && month!==monthNow() ? 'The department head must update historical results.' : 'An assigned KPI owner must record this result.') : 'The owning department head must complete this detail.'}</small>}</li>)}</ul></>}
    <Notice error>{context.error}</Notice>
    {context.error && <Action onClick={context.reload}>Retry reporting access</Action>}
    {editor==='signal' && canSignal ? <KpiSignalEditor metric={metric} date={date} onCancel={close} onSaved={async()=>{const result=await refresh();if(result)finish();return result;}}/> : editor==='progress' && canRecord ? <MetricForm key={metric.id+date} access={permissions} allowedMetricIds={[metric.id]} scorecard={{month,date,lastDate,dateRange,department:metric.ownerDepartments?.find(d=>writable.includes(d)) || writable[0],departments:writable}} onCancel={close} onSaved={async()=>{const result=await refresh();if(result)finish();return result;}}/> : editor==='target' && canTarget ? <AnnualTargetForm key={metric.id+month} metric={metric} month={month} reload={refresh} close={finish} onCancel={close}/> : editor==='planning' && canPlan ? <div id="kpi-repair-planning" tabIndex={-1}><Action onClick={async()=>{if(canNavigate() && await refresh())finish();}}>Return to KPI details</Action><KpiPlanning initialYear={Number(month.slice(0,4))} initialMetricId={metric.id}/></div> : <div className="workspace-actions">
      {canSignal && !needs.some(n=>n.type==='signal') && <Action onClick={()=>open('signal')}>Update KPI signal</Action>}
      {canRecord && showProgress && !needs.some(n=>n.type==='progress') && <Action primary onClick={()=>open('progress')}>Record progress</Action>}
      {canTarget && !needs.some(n=>n.type==='target') && <Action onClick={()=>open('target')}>{metric.target?'Change target':'Set target'}</Action>}
      {canPlan && !needs.some(n=>n.type==='planning') && <Action onClick={()=>open('planning')}>Edit {month.slice(0,4)} KPI setup</Action>}
    </div>}
  </section>;
}
