import { ownerSignal } from './kpiSignals.js';
import { annualTargetAt, baselineAt, historicalMetric, methodAt } from './kpiMethods.js';
import { calculateResult, progressStatus } from './kpiProgress.js';
import { assessmentTarget } from './scorecardGroups.js';
import { groupStatus } from './rollups.js';

export function metricOnDate(metric,date,observations=[]) {
  const historical=historicalMetric(metric,date,observations);if(historical)return {...historical,...(metric.signals?{signals:metric.signals,signalOwners:metric.signalOwners,reporters:metric.reporters}:{})};
  const method=methodAt(metric,date);
  const configuration=method?.configuration || metric;
  const baseline=baselineAt(metric,date,configuration);
  const target=annualTargetAt(metric,date.slice(0,7),configuration.target), override=(metric.annualTargets || []).some(t=>t.effectiveMonth.slice(0,4)===date.slice(0,4) && t.effectiveMonth<=date);
  return {...metric,...configuration,methods:metric.methods,method,baseline,target,...(override?{goalStatus:target?'set':'tracking'}:{}),planned:metric.methods ? !!method && configuration.startsOn<=date && configuration.year===Number(date.slice(0,4)) : metric.planned};
}
export function readingOnDate(metric,observations,checkpoint) {
  const date=typeof checkpoint==='string'?checkpoint:checkpoint.date;
  const order=typeof checkpoint==='string'?'\uffff':checkpoint.order;
  const checkpointRows=observations.filter(e=>e.observedOn<date || (e.observedOn===date && (e.recordedAt || '')+':'+e.id<=order));
  const effective=metricOnDate(metric,date,checkpointRows), month=date.slice(0,7);
  if(metric.methods && !effective.planned)return {period:date,value:null,status:'pending',state:'not_started'};
  const candidates=observations.filter(e=>e.metricId===metric.id && e.kind!=='support' && e.observedOn<=date && (e.observedOn!==date || (e.recordedAt || '')+':'+e.id<=order) && e.period.slice(0,4)===date.slice(0,4) && (!effective.method || e.methodVersionId===effective.method.id) && (['cumulative'].includes(effective.aggregation) || effective.reportingMode==='snapshot' || e.period===month));
  const latest=[...candidates].sort((a,b)=>(a.observedOn+':'+(a.recordedAt || '')+':'+a.id).localeCompare(b.observedOn+':'+(b.recordedAt || '')+':'+b.id)).at(-1);
  const baseline=!latest && effective.baseline?.date<=date && (metric.baselines?.some(b=>b.date===effective.baseline?.date) || effective.baseline?.date.slice(0,4)===date.slice(0,4)) ? effective.baseline : null;
  const value=baseline ? baseline.value : calculateResult(effective,candidates);
  return {id:date+order,period:date,label:date.slice(5),value,status:ownerSignal(metric,date,progressStatus(baseline?null:value,assessmentTarget(effective))),target:effective.target,unit:effective.unit,methodId:effective.method?.id,version:effective.method?.version,observedOn:latest?.observedOn,baseline:!!baseline,carried:!!latest && latest.observedOn<date,state:value==null?'missing':'reported'};
}
export function rangeDates(metrics,observations,start,end) {
  const dates=new Set([start,end]);
  for(const e of observations)if(e.observedOn>=start && e.observedOn<=end)dates.add(e.observedOn);
  for(const metric of metrics){
    for(const signal of metric.signals || [])if(signal.official && signal.observedOn>=start && signal.observedOn<=end)dates.add(signal.observedOn);
    for(const method of metric.methods || [])if(method.effective_from>=start && method.effective_from<=end)dates.add(method.effective_from);
    for(const target of metric.annualTargets || [])if(target.effectiveMonth>=start && target.effectiveMonth<=end)dates.add(target.effectiveMonth);
    for(const baseline of metric.baselines || [])if(baseline.date>=start && baseline.date<=end)dates.add(baseline.date);
  }
  let month=start.slice(0,7)+'-01';
  while(month<=end){if(month>=start)dates.add(month);const d=new Date(month+'T12:00:00Z');d.setUTCMonth(d.getUTCMonth()+1);month=d.toISOString().slice(0,10);}
  const points=[...dates].map(date=>({date,order:'\uffff'}));
  points.push({date:start,order:''});
  for(const e of observations)if(e.observedOn>=start && e.observedOn<=end && e.kind!=='support')points.push({date:e.observedOn,order:(e.recordedAt || '')+':'+e.id});
  return points.sort((a,b)=>a.date.localeCompare(b.date) || (a.order<b.order?-1:a.order>b.order?1:0));
}
export function metricRange(metric,observations,start,end,dates=rangeDates([metric],observations,start,end)) {
  const series=dates.map(date=>readingOnDate(metric,observations,date));
  const history=series.filter((point,index)=>!index || point.status!==series[index-1].status || point.value!==series[index-1].value || point.methodId!==series[index-1].methodId || JSON.stringify(point.target)!==JSON.stringify(series[index-1].target) || point.period===end);
  const reading=series.at(-1);
  return {metric:metricOnDate(metric,end,observations),series:history,reading,status:reading?.status || 'pending',neededAttention:series.some(p=>['watch','risk'].includes(p.status)),history};
}
export function groupRange(items,observations,start,end) {
  const dates=rangeDates(items.map(i=>i.metric),observations,start,end);
  const history=dates.map(date=>{
    const readings=items.map(item=>readingOnDate(item.metric,observations,date));
    return {date:date.date,status:groupStatus(readings),attentionCount:readings.filter(r=>['watch','risk'].includes(r.status)).length,unknownCount:readings.filter(r=>r.status==='pending').length};
  }).filter((point,index,all)=>!index || point.status!==all[index-1].status || point.attentionCount!==all[index-1].attentionCount || point.unknownCount!==all[index-1].unknownCount || point.date===end);
  return {history,neededAttention:history.some(p=>p.attentionCount>0),status:history.at(-1)?.status || 'pending'};
}
