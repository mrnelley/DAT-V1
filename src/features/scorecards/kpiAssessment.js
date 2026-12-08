// A neutral signal should name the information needed to assess this KPI.
export function assessmentNeeds(metric, reading = {}) {
  if (metric.planned === false || reading.state === 'not_started') return [{type:'planning', label:'Reporting setup needed', action:'Complete reporting setup'}];
  const needs = [];
  if (['review','provisional','baseline'].includes(metric.goalStatus)) {
    needs.push({type:'target', label:metric.goalStatus === 'baseline' ? 'Assessment target needed' : 'Target needs confirmation', action:'Confirm target'});
  } else if (metric.target?.value == null && metric.goalStatus !== 'tracking') {
    needs.push({type:'target', label:'Target not set', action:'Set target'});
  }
  if (Array.isArray(metric.signals) && !metric.signals.some(s=>s.official)) needs.push({type:'signal',label:'KPI signal not reported',action:'Record KPI signal'});
  if (reading.value == null || reading.baseline) needs.push({type:'progress', label:reading.baseline ? 'Only a baseline recorded' : 'Result not reported', action:'Record progress'});
  return needs;
}
export function assessmentLabel(metric, reading) {
  return assessmentNeeds(metric, reading).map(need => need.label).join(' · ') || 'Tracking only';
}
