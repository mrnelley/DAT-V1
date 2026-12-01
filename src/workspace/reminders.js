export const actionKey = item => JSON.stringify([item.userId,item.week,item.priorityId,item.taskId]);
export const reminderPages = [['quarterly','Quarterly'],['workplans','Workplans'],['weekly','Weekly accountability'],['annual','Annual scorecard'],['strategic','2030 scorecard'],['profile','My workspace'],['learn','Learn'],['admin','Admin']];
export const audienceLabel = (alert,people) => ({everyone:'Everyone',elt:'ELT',olt:'OLT'})[alert.audience] || alert.recipient_ids.map(id=>{const person=people.find(p=>p.userId===id);return person?.displayName || person?.email || 'Inactive account';}).join(', ');
export const reminderActions = (actions,alert) => alert?.destination==='actions' && alert.actionScope==='selected' ? actions.filter(item=>alert.actionRefs?.some(ref=>actionKey(ref)===actionKey(item))) : actions;

export const reminderPage = key => ['leadership','olt'].includes(key) ? 'quarterly' : key;
