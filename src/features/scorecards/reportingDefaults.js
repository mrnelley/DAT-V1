// Reporting presets approved for direct entry; operational records stay in source systems.
const groups = [
  ['Finance','USD',['finance-3','finance-5','finance-6','finance-7','finance-9','finance-parent-noi','asset-management-fees','property-management-5','finance-technology-cost-savings']],
  ['Finance','days',['finance-1','strategic-metric-10']],
  ['Finance','ratio',['finance-4']],
  ['Finance','percent',['finance-2','finance-8','finance-10','finance-13']],
  ['Finance','count',['finance-12']],
  ['Real Estate Development','units',['real-estate-development-2','real-estate-development-4','real-estate-development-5','real-estate-development-6','real-estate-development-7','annual-new-units-acquired-placed','annual-units-under-development','strategic-metric-2']],
  ['Real Estate Development','count',['real-estate-development-3']],
  ['Real Estate Development','percent',['real-estate-development-1','real-estate-development-9','strategic-metric-1']],
  ['Real Estate Development','USD',['real-estate-development-8']],
  ['Property Management','USD',['property-management-2','property-management-13']],
  ['Property Management','percent',['property-management-3','property-management-4','property-management-14','property-management-17']],
  ['Property Management','count',['property-management-1','property-management-7','property-management-9']],
  ['Property Management','days',['property-management-12','property-management-15']],
  ['Property Management','score',['property-management-8','property-management-16']],
  ['Human Resources','percent',['human-resources-1','human-resources-2','human-resources-3','human-resources-11','human-resources-13','hr-retention-12-month','strategic-metric-5','strategic-metric-7']],
  ['Human Resources','count',['human-resources-4','human-resources-5','human-resources-6','human-resources-9']],
  ['Human Resources','score',['human-resources-7','human-resources-12','strategic-metric-6']],
  ['Human Resources','days',['human-resources-10']],
  ['Community Relations','USD',['community-relations-1','community-relations-2','community-relations-3','community-relations-4','community-relations-5','community-relations-8','community-relations-11']],
  ['Community Relations','percent',['community-relations-6','community-relations-7','community-relations-9','community-relations-10','community-relations-12','community-relations-15']],
  ['Community Relations','count',['community-relations-14','community-relations-16','community-relations-17','annual-resident-stories','annual-positive-news','annual-policy-engagements','annual-testimonies-op-eds']],
];
export const reportingDefaults = Object.fromEntries(groups.flatMap(([department,unit,ids]) => ids.map(id=>[id,{
  reportingMode:'snapshot', formula:'reported', aggregation:'latest', unit,
  relatedDepartment:department, ownerDepartments:[department], visualization:['count','units'].includes(unit)?'bar':'line',
  sourceNote:'Report the current figure when an update is available. Compass retains the value, reporting date, author and update history.',
  inputLabels:{value:unit==='USD'?'Current reported amount (USD)':unit==='percent'?'Current reported percentage':unit==='days'?'Current reported days':unit==='ratio'?'Current reported ratio':'Current reported value'},
  ...(id==='finance-3'?{name:'Accounts receivable',inputLabels:{value:'Current accounts receivable balance (USD)'},baseline:{value:1800000,date:'2026-11-28',label:'Assumed opening balance'},definition:'Current accounts receivable balance, compared with an assumed opening balance of $1,800,000.'}:{}),
  ...(id==='property-management-2'?{name:'Rent collected',definition:'Reported rent collection amount in dollars.'}:{}),
  ...(['human-resources-2','hr-retention-12-month'].includes(id)?{definition:'Reported employee retention percentage across the entire organization.'}:{}),
}])));
for(const id of ['operations-5','operations-6','operations-7','real-estate-development-1','property-management-14']) reportingDefaults[id]={
  ...reportingDefaults[id],
  reportingMode:'snapshot',formula:'reported',aggregation:'latest',unit:'percent',visualization:'line',
  inputLabels:{value:'Reported project percentage'},sourceNote:'Report the current percentage using the latest submitted deadline. Project tracking remains outside Compass.',
};
export function definitionReviewReason(metric) {
  if(reportingDefaults[metric.id])return '';
  if(metric.department==='Resident Services'||metric.id.startsWith('resident-services-')||metric.id.startsWith('annual-rs-')||metric.id.startsWith('rs-')||metric.id==='annual-service-partner-connection-rate')return 'Resident Services — reserved for your definition.';
  if(metric.id==='finance-11')return 'Economic occupancy — definition still to be decided.';
  return 'Confirm the meaning, unit or score before setup.';
}
