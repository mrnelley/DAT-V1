// Department heads and explicitly scoped reporters publish official KPI assessments.
export const signalOptions = [['pending','Details needed'],['good','On track'],['watch','Watch'],['risk','Off track']];
export function latestSignal(metric, date, {official=true,userId,scope}={}) {
  return (metric.signals || []).filter(s=>s.official===official && (!scope || (s.scope && scopeKey(s.scope)===scopeKey(scope))) && (!userId || s.userId===userId) && s.observedOn<=date && s.observedOn.slice(0,4)===date.slice(0,4))
    .sort((a,b)=>a.observedOn.localeCompare(b.observedOn) || (a.recordedAt || '').localeCompare(b.recordedAt || '') || a.id.localeCompare(b.id)).at(-1);
}
export function ownerSignal(metric,date,fallback='pending') {
  // Compatibility for saved pre-release data. The signal API always supplies an array.
  return Array.isArray(metric.signals) ? latestSignal(metric,date)?.status || 'pending' : fallback;
}
export function scopeKey(scope) { return scope.kind==='workplan' ? 'workplan:'+scope.workplanId : ['action',scope.weeklyUserId,scope.week,scope.priorityId,scope.actionId].join(':'); }

export function domainSignal(group,domains,date) {
 const domain=domains?.find(d=>d.name===group.name);
 const override=(domain?.signals || []).filter(s=>s.observedOn<=date).sort((a,b)=>a.observedOn.localeCompare(b.observedOn) || a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id)).at(-1);
 return {...group,calculatedStatus:group.status,status:override?.status || group.status,override:override?.status?override:null};
}
