import { assessmentLabel } from '../features/scorecards/kpiAssessment.js';
import KpiRepairActions from './KpiRepairActions.jsx';
import { useState } from 'react';
import { useResource, useWorkspace } from './hooks.js';
import { Action, Check, Choices, Field, Help, Notice, Panel, ResourceState, Status } from './ui.jsx';
import QuickBaseline from './QuickBaseline.jsx';
import { MetricForm } from './MetricEntry.jsx';
import { entryMethod } from '../features/scorecards/kpiMethods.js';
import { metricOnDate, readingOnDate } from '../features/scorecards/reportingRange.js';
import { scorecardMetrics } from '../features/scorecards/scorecardGroups.js';
import { formatKpi } from '../features/scorecards/kpiProgress.js';
import { focusContent } from './focus.js';

const today = () => new Intl.DateTimeFormat('en-CA', {timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export default function KpiUpdates() {
  const {store,canNavigate} = useWorkspace();
  const [date,setDate] = useState(today), [search,setSearch] = useState(''), [department,setDepartment] = useState(''), [filter,setFilter] = useState('');
  const [repairOpen,setRepairOpen] = useState(false);
  const [selected,setSelected] = useState(''), [advance,setAdvance] = useState(true), [saved,setSaved] = useState(''), [mode,setMode] = useState('result');
  const month = date.slice(0,7);
  const resource = useResource(async()=>{const [data,access] = await Promise.all([store.scorecards(month),store.context()]);return {...data,access};},[store,month]);
  const change = (setter,value) => {if(canNavigate()){setter(value);setSelected('');}};
  return <><h3>Update scorecards <Help label="Quick KPI updates">Record a dated result using the KPI’s published measurement rules. Its signal is calculated from the result and goal. Shared KPIs update everywhere they appear.</Help></h3>
    <p>Find a KPI, record a result or starting baseline, and keep moving.</p>
    <Choices label="Entry type" items={[["result","Result"],["baseline","Baseline"]]} value={mode} onChange={next=>{if(canNavigate())setMode(next);}}/>
    <div className="kpi-update-filters"><Field label={mode==='baseline' ? 'Baseline date' : 'Date observed'} type="date" required value={date} onChange={e=>{if(e.target.value)change(setDate,e.target.value);}}/><Field label="Search KPIs" type="search" value={search} onChange={e=>change(setSearch,e.target.value)}/></div>
    <ResourceState resource={resource}>{data=>{
      const items=(data.access.managedMetricIds?.length ? data.access.metricDefinitions.map(m=>({...m,...entryMethod(m,date)?.configuration,id:m.id,methods:m.methods,planned:true})) : scorecardMetrics(data,month).map(m=>metricOnDate(m,date)).filter(m=>m.planned)).map(metric=>{const reading=readingOnDate(metric,data.observations || [],date);return {metric,reading,status:reading.status};});
      const departments=[...new Set(items.flatMap(i=>i.metric.ownerDepartments || []))].sort();
      const matches=items.filter(i=>(!department || i.metric.ownerDepartments?.includes(department)) && (!filter || i.status===filter) && [i.metric.name,i.metric.domain,...(i.metric.ownerDepartments || [])].join(' ').toLowerCase().includes(search.toLowerCase())).sort((a,b)=>a.metric.name.localeCompare(b.metric.name));
      const item=items.find(i=>i.metric.id===selected);
      const writable=item ? data.access.metricPermissions?.filter(p=>p.metricId===selected && p.canWrite).map(p=>p.department) || data.access.writableDepartments || [] : [];
      const owner=item?.metric.ownerDepartments?.find(d=>writable.includes(d)) || writable[0];
      const lastDate=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).toISOString().slice(0,10);
      const onSaved=async({corrected=false}={})=>{
        const next=matches[matches.findIndex(i=>i.metric.id===selected)+1]?.metric.id;
        const updated=await resource.reload();if(!updated)return false;
        setSaved(item.metric.name+(mode==='baseline' ? ' baseline saved.' : ' updated. Scorecards now reflect the saved result.'));
        setSelected(corrected ? selected : advance ? next || '' : '');
        focusContent(corrected ? '#quick-kpi-editor' : advance && next ? '#quick-kpi-editor' : '.kpi-update-list',{firstField:!!(advance && next)});return true;
      };
      return <><div className="kpi-update-filters"><Field label="Owning department" value={department} onChange={e=>change(setDepartment,e.target.value)}><option value="">All departments</option>{departments.map(d=><option key={d}>{d}</option>)}</Field><Field label="Signal" value={filter} onChange={e=>change(setFilter,e.target.value)}><option value="">All signals</option><option value="pending">Details needed</option><option value="watch">Watch</option><option value="risk">Off track</option><option value="good">On track</option></Field></div>
        <Notice>{saved}</Notice><p>{matches.length} KPIs · Results through {date}</p>
        <div className="kpi-update-layout"><div className="kpi-update-list" aria-label="KPIs to update">{matches.map(row=><button type="button" key={row.metric.id} className={'kpi-update-row'+(selected===row.metric.id?' selected':'')} aria-pressed={selected===row.metric.id} onClick={()=>{if(canNavigate()){setSelected(row.metric.id);focusContent('#quick-kpi-editor',{firstField:true});}}}><span><strong>{row.metric.name}</strong><small>{row.metric.ownerDepartments?.join(' · ')}</small></span><span><strong>{formatKpi(row.reading?.value,row.metric.unit)}</strong><Status value={row.status} label={row.status==='pending'?assessmentLabel(row.metric,row.reading):undefined}/></span></button>)}{!matches.length && <Notice>No KPIs match. Try another date, department, or search.</Notice>}</div>
          <div id="quick-kpi-editor" tabIndex={-1}>{item ? <Panel><div className="kpi-card-heading"><h4>{item.metric.name}</h4><Action onClick={()=>{if(canNavigate())setSelected('');}}>Close</Action></div><p>{item.reading?.baseline ? 'Opening baseline' : 'Current result'}: <strong>{formatKpi(item.reading?.value,item.metric.unit)}</strong></p><p>{item.metric.target?.value!=null ? 'Goal: '+({gte:'At least ',gt:'Greater than ',lte:'At most ',lt:'Less than '}[item.metric.target.operator] || '')+formatKpi(item.metric.target.value,item.metric.unit) : 'No numeric goal set'}</p>{item.metric.baseline && <p>Baseline: <strong>{formatKpi(item.metric.baseline.value,item.metric.unit)}</strong> · {item.metric.baseline.date}</p>}<KpiRepairActions key={selected+date} metric={item.metric} reading={item.reading} month={month} dateRange={{end:date}} reload={resource.reload} reportingAccess={data.access} showProgress={false} onEditorChange={setRepairOpen}/>{!repairOpen && <><Check label="Continue to the next KPI after saving" checked={advance} onChange={setAdvance}/>{mode==='baseline' ? <QuickBaseline key={selected+date} metric={item.metric} date={date} onSaved={onSaved}/> : writable.length ? <MetricForm key={selected+date} access={data.access} allowedMetricIds={[selected]} scorecard={{formId:'quick-kpi-form',adminHistory:data.access.managedMetricIds?.includes(selected),month,date,lastDate,department:owner,departments:writable}} onSaved={onSaved}/> : <Notice>Reporting access is required for this KPI.</Notice>}</>}</Panel> : <Panel><h4>Select a KPI to update</h4><p>The entry form opens here. Your date and filters stay in place as you work through the list.</p></Panel>}</div>
        </div></>;
    }}</ResourceState></>;
}
